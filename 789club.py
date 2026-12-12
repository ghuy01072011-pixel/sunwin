# -*- coding: utf-8 -*-
"""789Club API bridge.

All history endpoints return the shared schema:
[{
  "phien": 123,
  "ket_qua": "TAI" | "XIU",
  "xuc_xac_1": 1,
  "xuc_xac_2": 2,
  "xuc_xac_3": 3,
  "tong": 6,
  "cap_nhat_luc": "2026-01-01T00:00:00.000Z"
}]

Credentials are intentionally read from environment variables. Never commit tokens.
"""

import asyncio
import json
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any

import requests
import websockets
from flask import Flask, Blueprint, jsonify, request

# -------------------- Configuration --------------------
WS_URL = os.getenv("789_WS_URL", "wss://websocket.atpman.net/websocket")
WS_LOGIN_ID = os.getenv("789_WS_LOGIN_ID", "")
WS_LOGIN_PASSWORD = os.getenv("789_WS_LOGIN_PASSWORD", "")
WS_TOKEN = os.getenv("789_WS_TOKEN", "")
WS_SIGNATURE = os.getenv("789_WS_SIGNATURE", "")
WS_USER_ID = os.getenv("789_WS_USER_ID", "")
WS_USERNAME = os.getenv("789_WS_USERNAME", "")
WS_REFRESH_TOKEN = os.getenv("789_WS_REFRESH_TOKEN", "")
WS_IP_ADDRESS = os.getenv("789_WS_IP_ADDRESS", "")
WS_DISPLAY_NAME = os.getenv("789_WS_DISPLAY_NAME", WS_USERNAME)
WS_BRAND = os.getenv("789_WS_BRAND", "789.club")
WS_PLATFORM_ID = int(os.getenv("789_WS_PLATFORM_ID", "4"))
WS_POLL_SECONDS = max(3, int(os.getenv("789_WS_POLL_SECONDS", "5")))
HISTORY_LIMIT = max(10, min(1000, int(os.getenv("789_HISTORY_LIMIT", "200"))))
DATA_DIR = os.getenv("DATA_DIR", "data")

SICBO_BASE_URL = os.getenv(
    "789_SICBO_URL", "https://api.xeuigogo.info/v2/history/getLastResult"
)
SICBO_PARAMS = {
    "gameId": os.getenv("789_SICBO_GAME_ID", "ktrng_3986"),
    "tableId": os.getenv("789_SICBO_TABLE_ID", "39861215743193"),
    "size": 100,
    "curPage": 1,
}

os.makedirs(DATA_DIR, exist_ok=True)
bp = Blueprint("game789", __name__)

# -------------------- Shared helpers --------------------
def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def as_int(value: Any):
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def normalize_result(value: Any, dice=None):
    if value is not None:
        s = str(value).strip().casefold()
        if "tài" in s or "tai" in s or s == "t":
            return "TAI"
        if "xỉu" in s or "xiu" in s or "x" == s:
            return "XIU"
    if dice and len(dice) == 3 and all(v is not None for v in dice):
        total = sum(dice)
        # Preserve the original 789 rule: triple 3 is also TAI.
        return "TAI" if total >= 11 or dice == [3, 3, 3] else "XIU"
    return None


def normalized_row(phien, ket_qua, dice, tong=None, updated=None):
    dice = list(dice or [])[:3]
    dice += [None] * (3 - len(dice))
    d1, d2, d3 = (as_int(v) for v in dice)
    total = as_int(tong)
    if total is None and None not in (d1, d2, d3):
        total = d1 + d2 + d3
    result = normalize_result(ket_qua, [d1, d2, d3])
    return {
        "phien": as_int(phien) if as_int(phien) is not None else phien,
        "ket_qua": result,
        "xuc_xac_1": d1,
        "xuc_xac_2": d2,
        "xuc_xac_3": d3,
        "tong": total,
        "cap_nhat_luc": updated or utc_now(),
    }


def valid_result(row):
    return (
        row.get("phien") is not None
        and row.get("ket_qua") in ("TAI", "XIU")
        and all(isinstance(row.get(k), int) and 1 <= row[k] <= 6
                for k in ("xuc_xac_1", "xuc_xac_2", "xuc_xac_3"))
        and row.get("tong") is not None
    )


def load_history(name):
    path = os.path.join(DATA_DIR, f"{name}.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            raw = json.load(f)
        if not isinstance(raw, list):
            return []
        rows = []
        for item in raw:
            if not isinstance(item, dict):
                continue
            dice = item.get("xuc_xac") or [
                item.get("xuc_xac_1"), item.get("xuc_xac_2"), item.get("xuc_xac_3")
            ]
            row = normalized_row(
                item.get("phien"), item.get("ket_qua"), dice,
                item.get("tong"), item.get("cap_nhat_luc") or item.get("last_update") or item.get("timestamp")
            )
            if valid_result(row):
                rows.append(row)
        return rows[:HISTORY_LIMIT]
    except FileNotFoundError:
        return []
    except Exception as exc:
        print(f"[789Club] load {name} error: {exc}", flush=True)
        return []


def save_history(name, rows):
    path = os.path.join(DATA_DIR, f"{name}.json")
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(rows[:HISTORY_LIMIT], f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, path)
    except Exception as exc:
        print(f"[789Club] save {name} error: {exc}", flush=True)


def upsert_history(history, row):
    """Insert/update by session ID; never add a duplicate every polling tick."""
    if not valid_result(row):
        return False
    key = str(row["phien"])
    for index, old in enumerate(history):
        if str(old.get("phien")) == key:
            changed = any(old.get(k) != row.get(k) for k in (
                "ket_qua", "xuc_xac_1", "xuc_xac_2", "xuc_xac_3", "tong"
            ))
            if changed:
                history[index] = row
            return changed
    history.insert(0, row)
    del history[HISTORY_LIMIT:]
    return True


def clamp_limit(value, default=10):
    try:
        n = int(value)
    except (TypeError, ValueError):
        n = default
    return max(1, min(n, HISTORY_LIMIT))


# -------------------- Runtime state --------------------
tx_history = load_history("789-tx")
sicbo_history = load_history("789-sicbo")
notifications = []
state_lock = threading.RLock()
worker_started = False
worker_lock = threading.Lock()
connection_state = {"connected": False, "last_message": None, "last_error": None, "last_cmd": None}


def _walk_dicts(value):
    """Yield dicts from list/dict WebSocket envelopes, including nested payloads."""
    if isinstance(value, dict):
        yield value
        for child in value.values():
            if isinstance(child, (dict, list)):
                yield from _walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            if isinstance(child, (dict, list)):
                yield from _walk_dicts(child)


def parse_tx_data(message):
    """Parse cmd 2106 even when the optional betting-statistics `bs` is absent."""
    try:
        payload = json.loads(message) if isinstance(message, (str, bytes, bytearray)) else message
        if isinstance(payload, str):
            payload = json.loads(payload)
        found = False
        for msg in _walk_dicts(payload):
            cmd = as_int(msg.get("cmd"))
            if cmd == 2108:
                note = {
                    "cap_nhat_luc": utc_now(),
                    "time": msg.get("tst", 0),
                    "message": msg.get("mgs", ""),
                    "code": msg.get("c", 0),
                    "fu": msg.get("fu", ""),
                }
                with state_lock:
                    notifications.insert(0, note)
                    del notifications[20:]
                continue

            if cmd != 2106:
                continue

            # bs is optional. It only contains bet totals, not the dice result.
            bs = msg.get("bs") if isinstance(msg.get("bs"), list) else []
            with state_lock:
                if len(bs) > 0 and isinstance(bs[0], dict):
                    tx_state["so_nguoi_cuoc_tai"] = bs[0].get("bc")
                    tx_state["so_tien_cuoc_tai"] = bs[0].get("v")
                if len(bs) > 1 and isinstance(bs[1], dict):
                    tx_state["so_nguoi_cuoc_xiu"] = bs[1].get("bc")
                    tx_state["so_tien_cuoc_xiu"] = bs[1].get("v")

                # Only overwrite dice fields that actually occur in this message.
                for source, target in (("d1", "d1"), ("d2", "d2"), ("d3", "d3")):
                    if source in msg:
                        tx_state[target] = as_int(msg.get(source))
                if "sid" in msg:
                    tx_state["sid"] = msg.get("sid")

                dice = [tx_state["d1"], tx_state["d2"], tx_state["d3"]]
                if all(v is not None and 1 <= v <= 6 for v in dice) and tx_state["sid"] is not None:
                    total = sum(dice)
                    row = normalized_row(tx_state["sid"], None, dice, total, utc_now())
                    changed = upsert_history(tx_history, row)
                    if changed:
                        save_history("789-tx", tx_history)
                        print(
                            f"[789Club TX] session={row['phien']} dice={dice} "
                            f"total={total} result={row['ket_qua']} history={len(tx_history)}",
                            flush=True,
                        )
                    tx_state["last_update"] = row["cap_nhat_luc"]
                connection_state["last_message"] = utc_now()
                connection_state["last_cmd"] = cmd
            found = True
        return found
    except Exception as exc:
        print(f"[789Club] parse message error: {exc}", flush=True)
        return False


tx_state = {
    "sid": None, "d1": None, "d2": None, "d3": None,
    "last_update": None,
    "so_nguoi_cuoc_tai": None, "so_tien_cuoc_tai": None,
    "so_nguoi_cuoc_xiu": None, "so_tien_cuoc_xiu": None,
}


# -------------------- WebSocket connection --------------------
def build_init_message():
    missing = [name for name, value in (
        ("789_WS_LOGIN_ID", WS_LOGIN_ID),
        ("789_WS_LOGIN_PASSWORD", WS_LOGIN_PASSWORD),
        ("789_WS_TOKEN", WS_TOKEN),
        ("789_WS_SIGNATURE", WS_SIGNATURE),
        ("789_WS_USER_ID", WS_USER_ID),
        ("789_WS_USERNAME", WS_USERNAME),
        ("789_WS_REFRESH_TOKEN", WS_REFRESH_TOKEN),
    ) if not value]
    if missing:
        raise RuntimeError("Missing Render environment variables: " + ", ".join(missing))

    now_ms = int(time.time() * 1000)
    info = {
        "ipAddress": WS_IP_ADDRESS,
        "wsToken": WS_TOKEN,
        "locale": "vi",
        "userId": WS_USER_ID,
        "username": WS_USERNAME,
        "timestamp": now_ms,
        "refreshToken": WS_REFRESH_TOKEN,
        "displayName": WS_DISPLAY_NAME,
        "brand": WS_BRAND,
        "platformId": WS_PLATFORM_ID,
    }
    return [1, "MiniGame", WS_LOGIN_ID, WS_LOGIN_PASSWORD, {
        "info": json.dumps(info, ensure_ascii=False),
        "signature": WS_SIGNATURE,
    }]


async def send_messages(websocket):
    init = build_init_message()
    await websocket.send(json.dumps(init, ensure_ascii=False))
    await asyncio.sleep(1)
    await websocket.send(json.dumps([6, "MiniGame", "taixiuCommonPlugin", {"cmd": 2100}]))
    await asyncio.sleep(1)
    await websocket.send(json.dumps([6, "MiniGame", "lobbyPlugin", {"cmd": 10001}]))
    while True:
        await asyncio.sleep(WS_POLL_SECONDS)
        await websocket.send(json.dumps([7, "Simms", 2, 0, {"id": 0}]))
        await websocket.send(json.dumps([6, "MiniGame", "taixiuCommonPlugin", {"cmd": 2100}]))


async def websocket_client():
    while True:
        try:
            # Validate credentials before attempting a connection; don't log secret values.
            build_init_message()
            print(f"[789Club] connecting WebSocket: {WS_URL}", flush=True)
            async with websockets.connect(
                WS_URL,
                ping_interval=20,
                ping_timeout=20,
                close_timeout=10,
                max_size=2**20,
            ) as websocket:
                connection_state.update({"connected": True, "last_error": None})
                print("[789Club] WebSocket connected", flush=True)
                sender = asyncio.create_task(send_messages(websocket))
                try:
                    async for message in websocket:
                        parse_tx_data(message)
                finally:
                    sender.cancel()
                    try:
                        await sender
                    except asyncio.CancelledError:
                        pass
        except Exception as exc:
            connection_state.update({"connected": False, "last_error": str(exc)[:300]})
            print(f"[789Club] WebSocket error: {exc}; retry in 5s", flush=True)
            await asyncio.sleep(5)
        finally:
            connection_state["connected"] = False


# -------------------- Sicbo polling --------------------
def fetch_sicbo():
    try:
        response = requests.get(SICBO_BASE_URL, params=SICBO_PARAMS, timeout=12)
        response.raise_for_status()
        body = response.json()
        data = body.get("data") if isinstance(body, dict) else None
        if isinstance(data, dict):
            rows = data.get("resultList", [])
        elif isinstance(data, list):
            rows = data
        else:
            rows = body.get("resultList", []) if isinstance(body, dict) else []
        return rows[:100] if isinstance(rows, list) else []
    except Exception as exc:
        print(f"[789Club] Sicbo fetch error: {exc}", flush=True)
        return []


def sicbo_poll_loop():
    while True:
        try:
            source_rows = fetch_sicbo()
            converted = []
            for item in source_rows:
                if not isinstance(item, dict):
                    continue
                faces = item.get("facesList")
                if not isinstance(faces, list) or len(faces) < 3:
                    continue
                score = as_int(item.get("score"))
                dice = [as_int(x) for x in faces[:3]]
                if score is None:
                    score = sum(x for x in dice if x is not None)
                row = normalized_row(item.get("gameNum"), None, dice, score, utc_now())
                if valid_result(row):
                    converted.append(row)
            if converted:
                with state_lock:
                    # Source is newest-first. Replace snapshot while preserving the common schema.
                    sicbo_history[:] = converted[:HISTORY_LIMIT]
                    save_history("789-sicbo", sicbo_history)
                latest = converted[0]
                print(
                    f"[789Club Sicbo] session={latest['phien']} "
                    f"dice={latest['xuc_xac_1']}-{latest['xuc_xac_2']}-{latest['xuc_xac_3']} "
                    f"total={latest['tong']} result={latest['ket_qua']} rows={len(converted)}",
                    flush=True,
                )
        except Exception as exc:
            print(f"[789Club] Sicbo worker error: {exc}", flush=True)
        time.sleep(5)


# -------------------- API endpoints --------------------
def history_response(rows, limit):
    with state_lock:
        return jsonify(rows[:clamp_limit(limit)])


@bp.get("/api/789club/taixiu")
def api_789_taixiu():
    return history_response(tx_history, request.args.get("limit", 10))


@bp.get("/api/789club/sicbo")
def api_789_sicbo():
    return history_response(sicbo_history, request.args.get("limit", 10))


@bp.get("/789/api/tx")
def legacy_tx():
    return history_response(tx_history, request.args.get("limit", 10))


@bp.get("/789/api/tx/history")
def tx_history_api():
    return history_response(tx_history, request.args.get("limit", 100))


@bp.get("/789/api/tx/history/<int:n>")
def tx_history_n_api(n):
    return history_response(tx_history, n)


@bp.get("/789/api/sicbo")
def legacy_sicbo():
    return history_response(sicbo_history, request.args.get("limit", 10))


@bp.get("/789/api/sicbo/history")
def sicbo_history_api():
    return history_response(sicbo_history, request.args.get("limit", 100))


@bp.get("/789/api/sicbo/history/<int:n>")
def sicbo_history_n_api(n):
    return history_response(sicbo_history, n)


@bp.get("/789/api/notifications")
def notifications_api():
    limit = clamp_limit(request.args.get("limit", 10), 10)
    with state_lock:
        return jsonify({"notifications": notifications[:limit], "total": len(notifications)})


@bp.get("/api/789club/status")
def api_789_status():
    with state_lock:
        return jsonify({
            "service": "789Club",
            "websocket_connected": connection_state["connected"],
            "last_message": connection_state["last_message"],
            "last_cmd": connection_state["last_cmd"],
            "last_error": connection_state["last_error"],
            "taixiu_history": len(tx_history),
            "sicbo_history": len(sicbo_history),
            "credentials_configured": all((WS_LOGIN_ID, WS_LOGIN_PASSWORD, WS_TOKEN, WS_SIGNATURE, WS_USER_ID, WS_USERNAME, WS_REFRESH_TOKEN)),
        })


# -------------------- Worker bootstrap / standalone --------------------
def start_background():
    global worker_started
    with worker_lock:
        if worker_started:
            return
        worker_started = True
    threading.Thread(target=sicbo_poll_loop, daemon=True, name="789-sicbo-worker").start()
    threading.Thread(target=lambda: asyncio.run(websocket_client()), daemon=True, name="789-tx-websocket").start()
    print("[789Club] background workers started", flush=True)


app = Flask(__name__)
app.register_blueprint(bp)


@app.get("/health")
@app.get("/")
def service_status():
    return jsonify({"service": "789Club", "status": "ok", "status_endpoint": "/api/789club/status"})


if __name__ == "__main__":
    start_background()
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "3003")), threaded=True, use_reloader=False)
