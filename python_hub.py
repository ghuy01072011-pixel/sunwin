import os
import sys
import importlib.util
import threading
from flask import Flask, jsonify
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
rikvip = load_module("huy_rikvip", "rikvip.py")
xocdia88 = load_module("huy_xocdia88", "xocdia88.py")
luck8 = load_module("huy_luck8", "luck8.py")
son789 = load_module("huy_son789", "son789.py")
max789 = load_module("huy_max789", "max789.py")
sumclub = load_module("huy_sumclub", "sumclub.py")
sao789 = load_module("huy_sao789", "sao789.py")

_modules = [
    (b52, "B52Club"), (hit, "HitClub"), (club789, "789Club"),
    (rikvip, "RikVIP"), (xocdia88, "XocDia88"), (luck8, "Luck8"),
    (son789, "Son789"), (max789, "Max789"), (sumclub, "SumClub"),
    (sao789, "Sao789")
]
for module, _label in _modules:
    app.register_blueprint(module.bp)

_started = False
_start_lock = threading.Lock()

def start_workers():
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
    for module, label in _modules:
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
        "games": [label for _module, label in _modules]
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
        "RikVIP": ["/rikvip/api/tx", "/rikvip/api/md5", "/rikvip/api/tx/history",
                   "/rikvip/api/tx/history/<n>", "/rikvip/api/md5/history",
                   "/rikvip/api/md5/history/<n>", "/rikvip/api/sicbo",
                   "/rikvip/api/sicbo/history", "/rikvip/api/sicbo/history/<n>"],
        "XocDia88": ["/xocdia88/api/tx", "/xocdia88/api/md5",
                     "/xocdia88/api/tx/history", "/xocdia88/api/tx/history/<n>",
                     "/xocdia88/api/md5/history", "/xocdia88/api/md5/history/<n>"],
        "Luck8": ["/luck8/api/txmd5", "/luck8/api/txmd5/history"],
        "Son789": ["/son789/api/tx", "/son789/api/tx/history", "/son789/api/tx/verify"],
        "Max789": ["/max789/api/tx", "/max789/api/md5", "/max789/api/tx/history",
                   "/max789/api/tx/history/<n>", "/max789/api/md5/history",
                   "/max789/api/md5/history/<n>"],
        "SumClub": ["/sumclub/api/tx", "/sumclub/api/md5", "/sumclub/api/tx/history",
                    "/sumclub/api/tx/history/<n>", "/sumclub/api/md5/history",
                    "/sumclub/api/md5/history/<n>"],
        "Sao789": ["/sao789/api/tx", "/sao789/api/md5", "/sao789/api/tx/history",
                   "/sao789/api/tx/history/<n>", "/sao789/api/md5/history",
                   "/sao789/api/md5/history/<n>"]
    })

if __name__ == "__main__":
    start_workers()
    port = int(os.environ.get("PORT", "3003"))
    app.run(host="0.0.0.0", port=port, threaded=True, use_reloader=False)
