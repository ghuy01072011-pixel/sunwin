import json
import os
import threading
import time
import logging
from datetime import datetime, timezone

import requests
from flask import Blueprint, jsonify, request
from flask_cors import CORS


# ==================== Logging ====================
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


# ==================== Constants ====================
CAU_LEN = 15
MAX_HISTORY = 100
POLL_INTERVAL = 5


# ==================== Helpers ====================
def to_tx(ket_qua):
    """Chuyển ket_qua sang ký tự T/X/? (nếu không có tài/xỉu)."""
    if not ket_qua:
        return "?"
    k = str(ket_qua).strip().lower()
    if "tà" in k or "tai" in k:
        return "T"
    if "xỉ" in k or "xiu" in k or "bão" in k or "bao" in k:
        return "X"
    return "?"


def build_cau(history):
    """Chuỗi cau (tối đa CAU_LEN, mới nhất ở cuối)."""
    seq = "".join(to_tx(e.get("ket_qua")) for e in (history or [])[:CAU_LEN])
    return seq[::-1]


def _st(v):
    return None if v is None else str(v)


def _to_int_or_raw(v):
    """Ép về int nếu được, không thì trả nguyên."""
    if v is None or v == '':
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return v


def _normalize_ket_qua(kq):
    """Chuẩn hoá 'Tài'/'Xỉu' → 'TAI'/'XIU'."""
    if kq is None:
        return None
    s = str(kq).strip().upper()
    if "TÀ" in s or "TAI" in s:
        return "TAI"
    if "XỈ" in s or "XIU" in s:
        return "XIU"
    return s


def now_utc_iso():
    """ISO UTC dạng '2026-12-12T04:29:22.338Z'."""
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _ensure_iso_z(s):
    """Chuẩn hoá 1 chuỗi timestamp bất kỳ về ISO UTC Z format."""
    if not s:
        return now_utc_iso()
    s = str(s)
    if s.endswith('Z'):
        return s
    try:
        dt = datetime.fromisoformat(s.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    except Exception:
        return now_utc_iso()


# --- Schema cũ (dice1/dice2/dice3) ---
def latest_payload(latest, cau):
    """Payload mới nhất schema dice1/dice2/dice3/dice — cho endpoint cũ."""
    xuc = latest.get("xuc_xac") or []
    d1 = xuc[0] if len(xuc) > 0 else None
    d2 = xuc[1] if len(xuc) > 1 else None
    d3 = xuc[2] if len(xuc) > 2 else None
    dice = None if (d1 is None or d2 is None or d3 is None) else f"{d1}-{d2}-{d3}"
    payload = {
        "phien": latest.get("phien"),
        "dice1": _st(d1),
        "dice2": _st(d2),
        "dice3": _st(d3),
        "dice": dice,
        "tong": _st(latest.get("tong")),
        "ket_qua": latest.get("ket_qua"),
        "cau": cau,
        "pattern": cau,
        "last_update": latest.get("last_update"),
    }
    if latest.get("md5_enc") is not None:
        payload["md5_enc"] = latest.get("md5_enc")
    if latest.get("md5_dec") is not None:
        payload["md5_dec"] = latest.get("md5_dec")
    return payload


# --- Schema mới (khớp sample user) ---
def format_history_item(entry):
    """1 item history: {phien, ket_qua, xuc_xac_1/2/3, tong, cap_nhat_luc}."""
    xuc = entry.get("xuc_xac") or []
    d1 = xuc[0] if len(xuc) > 0 else None
    d2 = xuc[1] if len(xuc) > 1 else None
    d3 = xuc[2] if len(xuc) > 2 else None
    cap_nhat = entry.get("last_update") or entry.get("timestamp")
    return {
        "phien": _to_int_or_raw(entry.get("phien")),
        "ket_qua": _normalize_ket_qua(entry.get("ket_qua")),
        "xuc_xac_1": _to_int_or_raw(d1),
        "xuc_xac_2": _to_int_or_raw(d2),
        "xuc_xac_3": _to_int_or_raw(d3),
        "tong": _to_int_or_raw(entry.get("tong")),
        "cap_nhat_luc": _ensure_iso_z(cap_nhat),
    }


def decorate_history(history, limit=None):
    """Trả về array history theo schema mới."""
    target = (history or [])[:limit] if limit else (history or [])
    return [format_history_item(e) for e in target]


def format_latest_simple(latest, pattern, extra=None):
    """Block mới nhất dùng cùng field như history + pattern."""
    xuc = latest.get("xuc_xac") or []
    d1 = xuc[0] if len(xuc) > 0 else None
    d2 = xuc[1] if len(xuc) > 1 else None
    d3 = xuc[2] if len(xuc) > 2 else None
    block = {
        "phien": _to_int_or_raw(latest.get("phien")),
        "ket_qua": _normalize_ket_qua(latest.get("ket_qua")),
        "xuc_xac_1": _to_int_or_raw(d1),
        "xuc_xac_2": _to_int_or_raw(d2),
        "xuc_xac_3": _to_int_or_raw(d3),
        "tong": _to_int_or_raw(latest.get("tong")),
        "pattern": pattern,
        "cap_nhat_luc": _ensure_iso_z(latest.get("last_update")),
    }
    if extra:
        block.update(extra)
    return block


# ==================== save/load fallback ====================
_DATA_DIR = os.environ.get('DATA_DIR', 'data')
try:
    os.makedirs(_DATA_DIR, exist_ok=True)
except Exception:
    pass


def save(key, value):
    try:
        with open(os.path.join(_DATA_DIR, f'{key}.json'), 'w', encoding='utf-8') as f:
            json.dump(value, f, ensure_ascii=False, indent=2)
    except Exception as e:
        logger.error(f"❌ lỗi save {key}: {e}")


def load(key, default=None):
    try:
        path = os.path.join(_DATA_DIR, f'{key}.json')
        if os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as f:
                return json.load(f)
    except Exception as e:
        logger.error(f"❌ lỗi load {key}: {e}")
    return default if default is not None else []


# ==================== Blueprint ====================
bp = Blueprint('gameb52', __name__)


# ==================== State ====================
latest_result = {
    "ket_qua": None,
    "last_update": None,
    "phien": None,
    "tong": None,
    "xuc_xac": [None, None, None]
}

latest_result_md5 = {
    "ket_qua": None,
    "last_update": None,
    "phien": None,
    "tong": None,
    "xuc_xac": [None, None, None],
    "md5_enc": "",
    "md5_dec": ""
}

history100 = []
history101 = []

last_sid100 = None
last_sid101 = None
sid_for_tx = None

API_BASE_URL = 'https://jakpotgwab.geightdors.net/glms/v1/notify/taixiu?platform_id=b5&gid=vgmn_{}'


def get_tai_xiu(d1, d2, d3):
    return 'Xỉu' if (d1 + d2 + d3) <= 10 else 'Tài'


def update_result(store, history, game_data, is_md5=False):
    sid = game_data.get("sid")
    d1 = game_data.get("d1")
    d2 = game_data.get("d2")
    d3 = game_data.get("d3")
    md5 = game_data.get("md5", "")
    rs = game_data.get("rs", "")

    if sid is None or d1 is None or d2 is None or d3 is None:
        logger.warning(f"⚠️ dữ liệu không hợp lệ: sid={sid}, d1={d1}, d2={d2}, d3={d3}")
        return

    total = d1 + d2 + d3
    result = get_tai_xiu(d1, d2, d3)
    last_update = now_utc_iso()  # ← UTC Z format

    store.clear()
    store.update({
        "ket_qua": result,
        "last_update": last_update,
        "phien": sid,
        "tong": total,
        "xuc_xac": [d1, d2, d3]
    })

    if is_md5:
        store["md5_enc"] = md5 if md5 else ""
        store["md5_dec"] = rs if rs else ""

    history.insert(0, {
        "phien": sid,
        "xuc_xac": [d1, d2, d3],
        "tong": total,
        "ket_qua": result,
        "timestamp": last_update
    })
    if len(history) > MAX_HISTORY:
        history.pop()

    save('b52-md5' if is_md5 else 'b52-tx', history)

    tag = '[MD5]' if is_md5 else '[TX]'
    time_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    logger.info(f"[🎲✅] {tag} phiên {sid} - {d1}-{d2}-{d3} ➜ tổng: {total}, kết quả: {result} "
                f"| cau={build_cau(history)} | {time_str}")


def fetch_game_data(gid, store, history, is_md5):
    global sid_for_tx, last_sid100, last_sid101
    api_url = API_BASE_URL.format(gid)
    try:
        response = requests.get(api_url, timeout=10)
        response.raise_for_status()
        data = response.json()

        if data.get("status") == "OK" and isinstance(data.get("data"), list):
            if not is_md5:
                for game in data["data"]:
                    if game.get("cmd") == 1008:
                        sid_for_tx = game.get("sid")

            for game in data["data"]:
                cmd = game.get("cmd")
                sid = game.get("sid")
                d1 = game.get("d1")
                d2 = game.get("d2")
                d3 = game.get("d3")

                if is_md5 and cmd == 2006:
                    if sid and sid != last_sid101 and d1 is not None and d2 is not None and d3 is not None:
                        last_sid101 = sid
                        update_result(store, history, game, is_md5=True)

                elif not is_md5 and cmd == 1003:
                    active_sid = sid_for_tx
                    if active_sid and active_sid != last_sid100 and d1 is not None and d2 is not None and d3 is not None:
                        last_sid100 = active_sid
                        game["sid"] = active_sid
                        update_result(store, history, game, is_md5=False)
                        sid_for_tx = None

    except requests.exceptions.RequestException as e:
        logger.error(f"❌ lỗi khi lấy dữ liệu từ api get {gid}: {e}")
    except Exception as e:
        logger.error(f"❌ lỗi xử lý dữ liệu {gid}: {e}")


# ==================== SICBO ====================
SICBO_BASE_URL = 'https://api.wsmt8g.cc/v2/history/getLastResult'
SICBO_PARAMS = {
    'gameId': 'ktrng_3996',
    'tableId': '39961215743193',
    'size': 100,
    'curPage': 1
}

latest_sicbo = {
    "ket_qua": None,
    "last_update": None,
    "phien": None,
    "tong": None,
    "xuc_xac": [None, None, None]
}
sicbo_history = []


def fetch_sicbo():
    try:
        response = requests.get(SICBO_BASE_URL, params=SICBO_PARAMS, timeout=10)
        response.raise_for_status()
        data = response.json()
        result_list = []
        if isinstance(data, dict):
            d = data.get('data')
            if isinstance(d, dict):
                result_list = d.get('resultList', [])
            elif isinstance(d, list):
                result_list = d
        return result_list[:100] if isinstance(result_list, list) else []
    except Exception as e:
        logger.error(f"❌ lỗi fetch sicbo: {e}")
        return None


def to_sicbo_entry(item):
    faces = item.get('facesList') if isinstance(item.get('facesList'), list) else []
    score = item.get('score') or 0
    faces = (list(faces[:3]) + [None] * 3)[:3]
    return {
        "phien": item.get('gameNum', ''),
        "xuc_xac": faces,
        "tong": score,
        "ket_qua": 'Tài' if score >= 11 else 'Xỉu'
    }


def sicbo_poll_loop():
    while True:
        try:
            result_list = fetch_sicbo()
            if result_list:
                now = now_utc_iso()  # ← UTC Z format
                latest_sicbo.clear()
                latest_sicbo.update(to_sicbo_entry(result_list[0]))
                latest_sicbo["last_update"] = now
                sicbo_history.clear()
                for r in result_list:
                    entry = to_sicbo_entry(r)
                    entry["timestamp"] = now
                    sicbo_history.append(entry)
                save('b52-sicbo', sicbo_history)
                e = latest_sicbo
                logger.info(
                    f"[🎲🧨] SICBO phiên {e['phien']} - "
                    f"{'-'.join(str(x) if x is not None else '?' for x in e['xuc_xac'])} "
                    f"➜ tổng: {e['tong']}, kết quả: {e['ket_qua']} | "
                    f"cau={build_cau(sicbo_history)} | {now}"
                )
        except Exception as e:
            logger.error(f"❌ lỗi trong sicbo_poll_loop: {e}")
        time.sleep(POLL_INTERVAL)


# ==================== ENDPOINT CŨ (giữ nguyên route) ====================
@bp.route("/b52/api/tx", methods=['GET'])
def get_tx():
    return jsonify(decorate_history(history100, 10))


@bp.route("/b52/api/md5", methods=['GET'])
def get_md5():
    return jsonify(decorate_history(history101, 10))


@bp.route("/b52/api/tx/history", methods=['GET'])
def get_tx_history():
    # → schema mới (array)
    return jsonify(decorate_history(history100))


@bp.route("/b52/api/tx/history/<int:n>", methods=['GET'])
def get_tx_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(history100, n))


@bp.route("/b52/api/md5/history", methods=['GET'])
def get_md5_history():
    return jsonify(decorate_history(history101))


@bp.route("/b52/api/md5/history/<int:n>", methods=['GET'])
def get_md5_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(history101, n))


@bp.route("/b52/api/sicbo", methods=['GET'])
def get_sicbo():
    return jsonify(decorate_history(sicbo_history, 10))


@bp.route("/b52/api/sicbo/history", methods=['GET'])
def get_sicbo_history():
    return jsonify(decorate_history(sicbo_history))


@bp.route("/b52/api/sicbo/history/<int:n>", methods=['GET'])
def get_sicbo_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(sicbo_history, n))


# ==================== ENDPOINT MỚI /api/b52club/* ====================
@bp.route("/api/b52club/taixiu", methods=['GET'])
def api_b52club_taixiu():
    """
    Latest TX:
    {
      "tx": {"phien":..., "ket_qua":"TAI", "xuc_xac_1":3, "xuc_xac_2":6,
             "xuc_xac_3":5, "tong":14, "pattern":"...", "cap_nhat_luc":"...Z"},
      "time": "2026-12-12T00:00:00.000Z"
    }
    """
    return jsonify(decorate_history(history100, 10))


@bp.route("/api/b52club/taixiu/history", methods=['GET'])
def api_b52club_taixiu_history():
    limit = request.args.get('limit', 100, type=int)
    return jsonify(decorate_history(history100, limit))


@bp.route("/api/b52club/taixiu/history/<int:n>", methods=['GET'])
def api_b52club_taixiu_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(history100, n))


@bp.route("/api/b52club/taixiumd5", methods=['GET'])
def api_b52club_taixiumd5():
    """
    Latest MD5 (extra md5_enc/md5_dec):
    {
      "txmd5": {"phien":..., "ket_qua":"XIU", "xuc_xac_1":3, "xuc_xac_2":1,
                "xuc_xac_3":1, "tong":5, "pattern":"...", "cap_nhat_luc":"...Z",
                "md5_enc":"...", "md5_dec":"..."},
      "time": "..."
    }
    """
    return jsonify(decorate_history(history101, 10))


@bp.route("/api/b52club/taixiumd5/history", methods=['GET'])
def api_b52club_taixiumd5_history():
    limit = request.args.get('limit', 100, type=int)
    return jsonify(decorate_history(history101, limit))


@bp.route("/api/b52club/taixiumd5/history/<int:n>", methods=['GET'])
def api_b52club_taixiumd5_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(history101, n))


@bp.route("/api/b52club/sicbo", methods=['GET'])
def api_b52club_sicbo():
    """
    Latest sicbo:
    {
      "sicbo": {"phien":..., "ket_qua":"TAI", "xuc_xac_1":5, "xuc_xac_2":3,
                "xuc_xac_3":3, "tong":11, "pattern":"...", "cap_nhat_luc":"...Z"},
      "time": "..."
    }
    """
    return jsonify(decorate_history(sicbo_history, 10))


@bp.route("/api/b52club/sicbo/history", methods=['GET'])
def api_b52club_sicbo_history():
    limit = request.args.get('limit', 100, type=int)
    return jsonify(decorate_history(sicbo_history, limit))


@bp.route("/api/b52club/sicbo/history/<int:n>", methods=['GET'])
def api_b52club_sicbo_history_n(n):
    if n <= 0:
        n = 1
    return jsonify(decorate_history(sicbo_history, n))


@bp.route("/api/b52club/all", methods=['GET'])
def api_b52club_all():
    return jsonify(decorate_history(history100, 10))


# ==================== Background ====================
def start_fetching():
    global history100, history101, sicbo_history
    history100 = load('b52-tx')
    history101 = load('b52-md5')
    sicbo_history = load('b52-sicbo')

    def poll_loop(gid, store, history, is_md5):
        while True:
            try:
                fetch_game_data(gid, store, history, is_md5)
            except Exception as e:
                logger.error(f"❌ lỗi trong poll_loop {gid}: {e}")
            time.sleep(POLL_INTERVAL)

    thread100 = threading.Thread(target=poll_loop, args=('100', latest_result, history100, False), daemon=True)
    thread100.start()
    thread101 = threading.Thread(target=poll_loop, args=('101', latest_result_md5, history101, True), daemon=True)
    thread101.start()

    threading.Thread(target=sicbo_poll_loop, daemon=True).start()


def start_background():
    start_fetching()