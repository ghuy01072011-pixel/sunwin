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

app.register_blueprint(b52.bp)
app.register_blueprint(hit.bp)
app.register_blueprint(club789.bp)

_started = False
_start_lock = threading.Lock()

def start_workers():
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
    for module, label in ((b52, "B52Club"), (hit, "HitClub"), (club789, "789Club")):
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
        "games": ["B52Club", "HitClub", "789Club"]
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
        ]
    })

if __name__ == "__main__":
    start_workers()
    port = int(os.environ.get("PORT", "3003"))
    app.run(host="0.0.0.0", port=port, threaded=True, use_reloader=False)
