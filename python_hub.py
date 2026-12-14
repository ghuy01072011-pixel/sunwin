import os
import sys
import importlib.util
import threading
from flask import Flask, jsonify, request, make_response
from datetime import datetime, timezone
import json
from flask_cors import CORS

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

app = Flask(__name__)
CORS(app)

def load_module(name, filename):
    path = os.path.join(ROOT, filename)
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load {filename}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

# Load the original game modules without rewriting their data logic.
b52 = load_module("huy_b52club", "b52club.py")
hit = load_module("huy_hitclub", "hitclub.py")
club789 = load_module("huy_789club", "789club.py")

app.register_blueprint(b52.bp)
app.register_blueprint(hit.bp)
app.register_blueprint(club789.bp)

# Added game systems from the first archive.
rikvip = load_module("huy_rikvip", "rikvip.py")
xocdia88 = load_module("huy_xocdia88", "xocdia88.py")
luck8 = load_module("huy_luck8", "luck8.py")
son789 = load_module("huy_son789", "son789.py")
max789 = load_module("huy_max789", "max789.py")
sao789 = load_module("huy_sao789", "sao789.py")
sumclub = load_module("huy_sumclub", "sumclub.py")
for module in (rikvip, xocdia88, luck8, son789, max789, sao789, sumclub):
    app.register_blueprint(module.bp)


def _number(value):
    if value is None or value == "":
        return None
    try:
        number = float(value)
        return int(number) if number.is_integer() else number
    except (TypeError, ValueError):
        return value


def _standard_row(row):
    if not isinstance(row, dict):
        return None
    dice = row.get("xuc_xac") or row.get("dice")
    if isinstance(dice, str):
        dice = dice.replace(",", "-").split("-")
    if not isinstance(dice, (list, tuple)):
        dice = []
    d1 = row.get("xuc_xac_1", row.get("dice1", dice[0] if len(dice) > 0 else None))
    d2 = row.get("xuc_xac_2", row.get("dice2", dice[1] if len(dice) > 1 else None))
    d3 = row.get("xuc_xac_3", row.get("dice3", dice[2] if len(dice) > 2 else None))
    result = row.get("ket_qua", row.get("result"))
    if result is not None:
        value = str(result).strip().upper()
        if "TÀI" in value or "TAI" in value:
            result = "TAI"
        elif "XỈU" in value or "XIU" in value:
            result = "XIU"
        else:
            result = value
    stamp = row.get("cap_nhat_luc") or row.get("last_update") or row.get("timestamp")
    if not stamp:
        stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    else:
        stamp = str(stamp)
        if not stamp.endswith("Z") and "+" not in stamp[10:]:
            try:
                dt = datetime.fromisoformat(stamp)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                stamp = dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            except Exception:
                pass
    return {"phien": _number(row.get("phien", row.get("session"))),
            "ket_qua": result, "xuc_xac_1": _number(d1),
            "xuc_xac_2": _number(d2), "xuc_xac_3": _number(d3),
            "tong": _number(row.get("tong", row.get("total"))), "cap_nhat_luc": stamp}


@app.after_request
def normalize_game_json(response):
    # Keep health/status/notification and non-dice endpoints untouched.
    path = request.path.lower()
    is_dice_endpoint = any(token in path for token in ("/api/tx", "/api/md5", "/api/sicbo", "/api/taixiu", "/api/taixiumd5"))
    if not is_dice_endpoint or not response.is_json or response.status_code >= 400 or "verify" in path:
        return response
    try:
        payload = response.get_json(silent=True)
        if isinstance(payload, list):
            rows = payload
        elif isinstance(payload, dict):
            rows = next((payload[k] for k in ("history", "list", "data", "results") if isinstance(payload.get(k), list)), None)
            if rows is None:
                rows = [payload]
        else:
            rows = []
        response.set_data(json.dumps([r for r in (_standard_row(x) for x in rows) if r is not None], ensure_ascii=False))
        response.mimetype = "application/json"
    except Exception as exc:
        print(f"[schema] normalize {path}: {exc}", flush=True)
    return response

_started = False
_start_lock = threading.Lock()

def start_workers():
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
    for module, label in ((b52, "B52Club"), (hit, "HitClub"), (club789, "789Club"), (rikvip, "Rikvip"), (xocdia88, "Xocdia88"), (luck8, "Luck8"), (son789, "Son789"), (max789, "Max789"), (sao789, "Sao789"), (sumclub, "Sumclub")):
        try:
            module.start_background()
            print(f"[{label}] background workers started", flush=True)
        except Exception as exc:
            print(f"[{label}] worker startup error: {exc}", flush=True)

@app.get("/health")
def health():
    return jsonify({
        "service": "HUY Python Game Hub",
        "status": "ok",
        "games": ["B52Club", "HitClub", "789Club", "Rikvip", "Xocdia88", "Luck8", "Son789", "Max789", "Sao789", "Sumclub"]
    })

@app.get("/api/python/endpoints")
def endpoint_index():
    return jsonify({
        "B52Club": [
            "/api/b52club/taixiu", "/api/b52club/taixiumd5",
            "/api/b52club/sicbo", "/api/b52club/all",
            "/api/b52club/taixiu/history", "/api/b52club/taixiumd5/history",
            "/api/b52club/sicbo/history"
        ],
        "HitClub": [
            "/api/hitclub/taixiu", "/api/hitclub/taixiumd5",
            "/api/hitclub/sicbo", "/hitclub/api/tx",
            "/hitclub/api/md5", "/hitclub/api/sicbo",
            "/hitclub/api/tx/history", "/hitclub/api/md5/history",
            "/hitclub/api/sicbo/history"
        ],
        "789Club": [
            "/api/789club/taixiu", "/api/789club/sicbo",
            "/789/api/tx", "/789/api/sicbo",
            "/789/api/tx/history", "/789/api/sicbo/history",
            "/789/api/notifications"
        ],
        "Rikvip": ["/rikvip/api/tx", "/rikvip/api/md5", "/rikvip/api/sicbo", "/rikvip/api/tx/history", "/rikvip/api/md5/history", "/rikvip/api/sicbo/history"],
        "Xocdia88": ["/xocdia88/api/tx", "/xocdia88/api/md5", "/xocdia88/api/tx/history", "/xocdia88/api/md5/history"],
        "Luck8": ["/luck8/api/taixiu", "/luck8/api/taixiumd3", "/luck8/api/taixiumd5", "/luck8/api/txmd5", "/luck8/api/sicbo20", "/luck8/api/sicbo30", "/luck8/api/sicbo40", "/luck8/api/sicbo50", "/luck8/api/sicbo1m", "/luck8/api/sicbo1_5m"],
        "Son789": ["/son789/api/tx", "/son789/api/tx/history", "/son789/api/tx/verify"],
        "Max789": ["/max789/api/tx", "/max789/api/md5", "/max789/api/tx/history", "/max789/api/md5/history"],
        "Sao789": ["/sao789/api/tx", "/sao789/api/md5", "/sao789/api/tx/history", "/sao789/api/md5/history"],
        "Sumclub": ["/sumclub/api/tx", "/sumclub/api/md5", "/sumclub/api/tx/history", "/sumclub/api/md5/history"]
    })

if __name__ == "__main__":
    start_workers()
    port = int(os.environ.get("PORT", "3003"))
    app.run(host="0.0.0.0", port=port, threaded=True, use_reloader=False)
