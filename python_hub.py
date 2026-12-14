import os
import sys
import importlib.util
import threading
from flask import Flask, jsonify
from flask_cors import CORS
from standard_api import attach_standard_routes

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


# All Python providers from both source archives are loaded independently.
MODULE_FILES = {
    "b52club": ("huy_b52club", "b52club.py"),
    "hitclub": ("huy_hitclub", "hitclub.py"),
    "789club": ("huy_789club", "789club.py"),
    "luck8": ("huy_luck8", "luck8.py"),
    "max789": ("huy_max789", "max789.py"),
    "rikvip": ("huy_rikvip", "rikvip.py"),
    "sao789": ("huy_sao789", "sao789.py"),
    "son789": ("huy_son789", "son789.py"),
    "sumclub": ("huy_sumclub", "sumclub.py"),
    "xocdia88": ("huy_xocdia88", "xocdia88.py"),
}

modules = {}
for key, (module_name, filename) in MODULE_FILES.items():
    mod = load_module(module_name, filename)
    modules[key] = mod
    if getattr(mod, "bp", None) is not None:
        app.register_blueprint(mod.bp)

attach_standard_routes(app, modules)

_started = False
_start_lock = threading.Lock()


def start_workers():
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
    for label, module in modules.items():
        try:
            starter = getattr(module, "start_background", None)
            if callable(starter):
                starter()
                print(f"[{label}] background workers started", flush=True)
            else:
                print(f"[{label}] no background worker defined", flush=True)
        except Exception as exc:
            # One provider failing to initialize must not prevent other games.
            print(f"[{label}] worker startup error: {exc}", flush=True)


@app.get("/health")
def health():
    return jsonify({"service": "HUY API HUB Python", "status": "ok", "games": list(modules)})


@app.get("/api/python/endpoints")
def endpoint_index():
    return jsonify({
        "providers": {
            name: sorted(rule.rule for rule in app.url_map.iter_rules() if rule.rule.startswith(prefix))
            for name, prefix in {
                "B52Club": "/b52", "HitClub": "/hitclub", "789Club": "/789",
                "Luck8": "/luck8", "Max789": "/max789", "Rikvip": "/rikvip",
                "Sao789": "/sao789", "Son789": "/son789", "SumClub": "/sumclub",
                "XocDia88": "/xocdia88"
            }.items()
        },
        "standard": "/api/standard",
    })


if __name__ == "__main__":
    start_workers()
    port = int(os.environ.get("PY_PORT", os.environ.get("PORT", "3003")))
    app.run(host="0.0.0.0", port=port, threaded=True, use_reloader=False)
