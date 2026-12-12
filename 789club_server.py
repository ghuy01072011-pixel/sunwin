import os
import threading
from flask import Flask, jsonify
import importlib.util

ROOT = os.path.dirname(os.path.abspath(__file__))
MODULE_PATH = os.path.join(ROOT, "789club.py")

spec = importlib.util.spec_from_file_location("club789_module", MODULE_PATH)
club = importlib.util.module_from_spec(spec)
spec.loader.exec_module(club)

app = Flask(__name__)
app.register_blueprint(club.bp)

_started = False
@app.before_request
def ensure_workers():
    global _started
    if not _started:
        _started = True
        club.start_background()

@app.get("/")
def home():
    return jsonify({"service": "789Club", "status": "ok", "endpoints": [
        "/api/789club/taixiu", "/api/789club/sicbo",
        "/789/api/tx", "/789/api/tx/history",
        "/789/api/sicbo", "/789/api/sicbo/history",
        "/789/api/notifications"
    ]})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "3003")), threaded=True)
