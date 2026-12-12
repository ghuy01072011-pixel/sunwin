import asyncio
import json
import os
import websockets
import time
import requests
from datetime import datetime
from flask import Blueprint, Flask, jsonify, request


CAU_LEN = 15


# ==================== Helpers chung ====================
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
    """Trả về chuỗi cau (dài tối đa CAU_LEN, mới nhất ở cuối) từ history mới->cũ."""
    seq = "".join(to_tx(e.get("ket_qua")) for e in (history or [])[:CAU_LEN])
    return seq[::-1]


def _st(v):
    return None if v is None else str(v)


def _to_int_or_raw(v):
    """Cố gắng ép về int, nếu fail thì giữ nguyên."""
    try:
        return int(v)
    except (TypeError, ValueError):
        return v


def _normalize_ket_qua(kq):
    """Chuẩn hoá 'Tài'/'Xỉu' → 'TAI'/'XIU' (bỏ dấu, viết hoa)."""
    if kq is None:
        return None
    s = str(kq).strip().upper()
    if "TÀ" in s or "TAI" in s:
        return "TAI"
    if "XỈ" in s or "XIU" in s:
        return "XIU"
    return s


def _format_xuc_xac(faces):
    """Đưa list mặt xúc xắc về chuỗi kiểu '[3-1-1]'."""
    if not faces:
        return None
    parts = ["?" if v is None else str(v) for v in faces]
    return "[" + "-".join(parts) + "]"


def format_game_block(ket_qua, phien, xuc_list, tong, pattern):
    """Khối JSON cho 1 game: phien / ket_qua / xuc_xac / tong / pattern."""
    return {
        "phien": _to_int_or_raw(phien),
        "ket_qua": _normalize_ket_qua(ket_qua),
        "xuc_xac": _format_xuc_xac(xuc_list),
        "tong": _to_int_or_raw(tong),
        "pattern": pattern,
    }


def latest_payload(latest, cau):
    """Tạo payload kết quả mới nhất theo schema dice1/dice2/dice3/dice."""
    xuc = latest.get("xuc_xac") or []
    d1 = xuc[0] if len(xuc) > 0 else None
    d2 = xuc[1] if len(xuc) > 1 else None
    d3 = xuc[2] if len(xuc) > 2 else None
    dice = None if (d1 is None or d2 is None or d3 is None) else f"{d1}-{d2}-{d3}"
    return {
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


def decorate_history(history, limit=None):
    """Trả về bản copy history (mới->cũ) kèm 'cau' 15 phiên (mới nhất cuối)."""
    target = (history or [])[:limit] if limit else (history or [])
    result = []
    for i, e in enumerate(target):
        window = "".join(to_tx(x.get("ket_qua")) for x in (history or [])[i:i + CAU_LEN])
        xuc = e.get("xuc_xac") or []
        d1 = xuc[0] if len(xuc) > 0 else None
        d2 = xuc[1] if len(xuc) > 1 else None
        d3 = xuc[2] if len(xuc) > 2 else None

        def st(v):
            return None if v is None else str(v)

        dice = None if (d1 is None or d2 is None or d3 is None) else f"{d1}-{d2}-{d3}"
        row = {
            "phien": e.get("phien"),
            "dice1": st(d1),
            "dice2": st(d2),
            "dice3": st(d3),
            "dice": dice,
            "tong": st(e.get("tong")),
            "ket_qua": e.get("ket_qua"),
            "cau": window[::-1],
            "pattern": window[::-1],
        }
        if e.get("last_update") is not None:
            row["last_update"] = e.get("last_update")
        result.append(row)
    return result


# ==================== save/load fallback (xoá nếu app.py đã có) ====================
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
        print(f"❌ Lỗi save {key}: {e}")


def load(key, default=None):
    try:
        path = os.path.join(_DATA_DIR, f'{key}.json')
        if os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as f:
                return json.load(f)
    except Exception as e:
        print(f"❌ Lỗi load {key}: {e}")
    return default if default is not None else []


# ==================== Console UTF-8 ====================
import threading
import sys
import io

if sys.platform == 'win32':
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')


bp = Blueprint('game789', __name__)


# ==================== State: Tài Xỉu 789 ====================
tx_data = {
    "phien": None,
    "xuc_xac_1": None,
    "xuc_xac_2": None,
    "xuc_xac_3": None,
    "tong": None,
    "ket_qua": None,
    "so_nguoi_cuoc_tai": None,
    "so_tien_cuoc_tai": None,
    "so_nguoi_cuoc_xiu": None,
    "so_tien_cuoc_xiu": None,
    "lich_su_cuoc": [],
    "thong_bao": [],
    "last_update": None
}


def parse_tx_data(message):
    """Parse dữ liệu từ message nhận được."""
    try:
        data = json.loads(message)

        if len(data) >= 2 and isinstance(data[1], dict):
            msg_data = data[1]
            cmd = msg_data.get('cmd')

            # --- cmd 2106: dữ liệu tài xỉu ---
            if cmd == 2106 and 'bs' in msg_data:
                bs_array = msg_data['bs']
                tai_data = bs_array[0] if len(bs_array) > 0 else {}
                xiu_data = bs_array[1] if len(bs_array) > 1 else {}

                tx_data["so_nguoi_cuoc_tai"] = tai_data.get('bc')
                tx_data["so_tien_cuoc_tai"] = tai_data.get('v')
                tx_data["so_nguoi_cuoc_xiu"] = xiu_data.get('bc')
                tx_data["so_tien_cuoc_xiu"] = xiu_data.get('v')

                if 'd1' in msg_data:
                    tx_data["xuc_xac_1"] = msg_data['d1']
                if 'd2' in msg_data:
                    tx_data["xuc_xac_2"] = msg_data['d2']
                if 'd3' in msg_data:
                    tx_data["xuc_xac_3"] = msg_data['d3']

                if tx_data["xuc_xac_1"] is not None and tx_data["xuc_xac_2"] is not None and tx_data["xuc_xac_3"] is not None:
                    tong = tx_data["xuc_xac_1"] + tx_data["xuc_xac_2"] + tx_data["xuc_xac_3"]
                    tx_data["tong"] = tong

                    if tong >= 11 or (tx_data["xuc_xac_1"] == 3 and tx_data["xuc_xac_2"] == 3 and tx_data["xuc_xac_3"] == 3):
                        tx_data["ket_qua"] = "Tài"
                    else:
                        tx_data["ket_qua"] = "Xỉu"

                if 'sid' in msg_data:
                    tx_data["phien"] = msg_data['sid']

                history = {
                    "phien": tx_data["phien"],
                    "xuc_xac": [tx_data["xuc_xac_1"], tx_data["xuc_xac_2"], tx_data["xuc_xac_3"]],
                    "tong": tx_data["tong"],
                    "ket_qua": tx_data["ket_qua"],
                    "timestamp": datetime.now().isoformat()
                }
                tx_data["lich_su_cuoc"].insert(0, history)
                tx_data["lich_su_cuoc"] = tx_data["lich_su_cuoc"][:100]
                save('789-tx', tx_data["lich_su_cuoc"])

                tx_data["last_update"] = datetime.now().isoformat()

                print(f"[🎲✅] phiên {tx_data['phien']} - "
                      f"{'-'.join(str(x) if x is not None else '?' for x in [tx_data['xuc_xac_1'], tx_data['xuc_xac_2'], tx_data['xuc_xac_3']])} "
                      f"➜ tổng: {tx_data['tong']}, kết quả: {tx_data['ket_qua']} | "
                      f"cau={build_cau(tx_data['lich_su_cuoc'])} | "
                      f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")

            # --- cmd 2108: thông báo ---
            elif cmd == 2108:
                mgs = msg_data.get('mgs', '')
                c = msg_data.get('c', 0)
                tst = msg_data.get('tst', 0)
                fu = msg_data.get('fu', '')

                notification = {
                    "timestamp": datetime.now().isoformat(),
                    "time": tst,
                    "message": mgs,
                    "code": c,
                    "fu": fu
                }
                tx_data["thong_bao"].insert(0, notification)
                tx_data["thong_bao"] = tx_data["thong_bao"][:20]

    except json.JSONDecodeError as e:
        print(f"❌ Lỗi parse JSON: {e}")
    except Exception as e:
        print(f"❌ Lỗi xử lý dữ liệu: {e}")
        import traceback
        traceback.print_exc()


# ==================== WebSocket ====================
async def send_messages(websocket):
    """Gửi các message định kỳ."""
    try:
        init_message = [1, "MiniGame", "quapitjz1", "Hung2010a", {
            "info": json.dumps({
                "ipAddress": "2405:4802:4e51:e130:4caf:e983:fa23:e5ee",
                "wsToken": "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJnZW5kZXIiOjAsImNhblZpZXdTdGF0IjpmYWxzZSwiZGlzcGxheU5hbWUiOiJkc2pqdTE0OGMiLCJib3QiOjAsImlzTWVyY2hhbnQiOmZhbHNlLCJ2ZXJpZmllZEJhbmtBY2NvdW50IjpmYWxzZSwicGxheUV2ZW50TG9iYnkiOmZhbHNlLCJjdXN0b21lcklkIjo2ODc2Nzg0OCwiYWZmSWQiOiJzdW4ud2luIiwiYmFubmVkIjpmYWxzZSwiYnJhbmQiOiI3ODkuY2x1YiIsImVtYWlsIjoiIiwidGltZXN0YW1wIjoxNzc4NzU0MTI0OTEwLCJsb2NrR2FtZXMiOltdLCJhbW91bnQiOjAsImxvY2tDaGF0IjpmYWxzZSwicGhvbmVWZXJpZmllZCI6ZmFsc2UsImlwQWRkcmVzcyI6IjI0MDU6NDgwMjo0ZTUxOmUxMzA6NGNhZjplOTgzOmZhMjM6ZTVlZSIsIm11dGUiOmZhbHNlLCJhdmF0YXIiOiJodHRwczovL2FwaS54ZXVpLmlvL2ltYWdlcy9hdmF0YXIvYXZhdGFyXzA2LnBuZyIsInBsYXRmb3JtSWQiOjQsInVzZXJJZCI6ImE3MDY4ZTI1LWVkMjQtNDlhZC1iNGRiLTJhMDdjMTMyZmMzMSIsImVtYWlsVmVyaWZpZWQiOm51bGwsInJlZ1RpbWUiOjE3Nzg3NTQxMDYzMjEsInBob25lIjoiIiwiZGVwb3NpdCI6ZmFsc2UsInVzZXJuYW1lIjoiUzhfcXVhcGl0anoxIn0.2Q3jEHgeR8kSlfpejCcy9ui7HDn8SwcvrcKxNNWjycU",
                "locale": "vi",
                "userId": "a7068e25-ed24-49ad-b4db-2a07c132fc31",
                "username": "S8_quapitjz1",
                "timestamp": 1778754124921,
                "refreshToken": "debf5309d7ea447ba2db47e2a86e7467.4aa5c4314aad4e5baf273eaa14e66207"
            }),
            "signature": "65DBF77A74171E1065B3E6AAD6EDD1F42BD3AB550DF07A9048D95BE5008000869416E3BCB85562ECC68B1517D8690DDC4C1ACEFE652BBAD8DBD933564C757C05A7A1E2B907AB4FC31A09ACBF49B0AEDF467E58E8DF12BAAF91629E31C61CEDD98249DF0E64944C70AA68CD3F6C74E7A23482A793339664C410817157E8186B76"
        }]

        await websocket.send(json.dumps(init_message))
        await asyncio.sleep(1)

        tx_cmd = [6, "MiniGame", "taixiuCommonPlugin", {"cmd": 2100}]
        await websocket.send(json.dumps(tx_cmd))
        await asyncio.sleep(1)

        lobby_cmd = [6, "MiniGame", "lobbyPlugin", {"cmd": 10001}]
        await websocket.send(json.dumps(lobby_cmd))

        while True:
            await asyncio.sleep(5)

            simms_msg = [7, "Simms", 2, 0, {"id": 0}]
            await websocket.send(json.dumps(simms_msg))

            tx_cmd = [6, "MiniGame", "taixiuCommonPlugin", {"cmd": 2100}]
            await websocket.send(json.dumps(tx_cmd))

    except Exception as e:
        print(f"❌ Lỗi khi gửi message: {e}")
        import traceback
        traceback.print_exc()


async def websocket_client():
    """Kết nối WebSocket và xử lý message."""
    uri = "wss://websocket.atpman.net/websocket"

    while True:
        try:
            print(f"\n{'='*60}")
            print(f"🔌 ĐANG KẾT NỐI ĐẾN {uri}")
            print(f"{'='*60}")

            async with websockets.connect(uri) as websocket:
                print(f"✅ Đã kết nối thành công!")

                send_task = asyncio.create_task(send_messages(websocket))

                try:
                    async for message in websocket:
                        parse_tx_data(message)
                except websockets.exceptions.ConnectionClosed as e:
                    print(f"\n⚠️ Kết nối đã đóng: {e}")
                    print("🔄 Đang thử kết nối lại sau 5 giây...")
                    send_task.cancel()
                    await asyncio.sleep(5)

        except Exception as e:
            print(f"\n❌ Lỗi kết nối: {e}")
            print("🔄 Đang thử kết nối lại sau 5 giây...")
            await asyncio.sleep(5)


# ==================== Endpoints TX (giữ nguyên) ====================
@bp.route('/789/api/tx', methods=['GET'])
def get_tx_data():
    return jsonify(latest_payload({
        "ket_qua": tx_data["ket_qua"],
        "last_update": tx_data["last_update"],
        "phien": tx_data["phien"],
        "tong": tx_data["tong"],
        "xuc_xac": [tx_data["xuc_xac_1"], tx_data["xuc_xac_2"], tx_data["xuc_xac_3"]],
    }, build_cau(tx_data["lich_su_cuoc"])))


@bp.route('/789/api/tx/history', methods=['GET'])
def get_tx_history():
    limit = request.args.get('limit', 100, type=int)
    return jsonify({
        "history": decorate_history(tx_data["lich_su_cuoc"], limit),
        "total": len(tx_data["lich_su_cuoc"])
    })


@bp.route('/789/api/tx/history/<int:n>', methods=['GET'])
def get_tx_history_n(n):
    if n <= 0:
        n = 1
    return jsonify({
        "history": decorate_history(tx_data["lich_su_cuoc"], n),
        "total": len(tx_data["lich_su_cuoc"])
    })


@bp.route('/789/api/notifications', methods=['GET'])
def get_notifications():
    limit = request.args.get('limit', 10, type=int)
    return jsonify({
        "notifications": tx_data["thong_bao"][:limit],
        "total": len(tx_data["thong_bao"])
    })


# ==================== SICBO (nguồn: api.xeuigogo.info) ====================
SICBO_BASE_URL = 'https://api.xeuigogo.info/v2/history/getLastResult'
SICBO_PARAMS = {
    'gameId': 'ktrng_3986',
    'tableId': '39861215743193',
    'size': 100,
    'curPage': 1
}

sicbo_data = {
    "ket_qua": None,
    "last_update": None,
    "phien": None,
    "tong": None,
    "xuc_xac_1": None,
    "xuc_xac_2": None,
    "xuc_xac_3": None
}
sicbo_history = []


def fetch_sicbo():
    """Lấy lịch sử sicbo từ API (mới nhất trước)."""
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
        print(f"❌ Lỗi fetch sicbo: {e}")
        return None


def sicbo_poll_loop():
    """Poll sicbo định kỳ."""
    while True:
        try:
            result_list = fetch_sicbo()
            if result_list:
                latest = result_list[0]
                faces = latest.get('facesList') if isinstance(latest.get('facesList'), list) else []
                scores = latest.get('score') or 0
                sicbo_data["ket_qua"] = 'Tài' if scores >= 11 else 'Xỉu'
                sicbo_data["last_update"] = datetime.now().isoformat()
                sicbo_data["phien"] = latest.get('gameNum', '')
                sicbo_data["tong"] = scores
                sicbo_data["xuc_xac_1"] = faces[0] if len(faces) > 0 else None
                sicbo_data["xuc_xac_2"] = faces[1] if len(faces) > 1 else None
                sicbo_data["xuc_xac_3"] = faces[2] if len(faces) > 2 else None

                sicbo_history.clear()
                for r in result_list:
                    fs = r.get('facesList') if isinstance(r.get('facesList'), list) else []
                    sc = r.get('score') or 0
                    sicbo_history.append({
                        "phien": r.get('gameNum', ''),
                        "xuc_xac": fs + [None] * (3 - len(fs)),
                        "tong": sc,
                        "ket_qua": 'Tài' if sc >= 11 else 'Xỉu',
                        "timestamp": datetime.now().isoformat()
                    })
                save('789-sicbo', sicbo_history)
                print(f"[🎲🧨] SICBO phiên {sicbo_data['phien']} - "
                      f"{sicbo_data['xuc_xac_1']}-{sicbo_data['xuc_xac_2']}-{sicbo_data['xuc_xac_3']} "
                      f"➜ tổng: {sicbo_data['tong']}, kết quả: {sicbo_data['ket_qua']} | "
                      f"cau={build_cau(sicbo_history)} | "
                      f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
        except Exception as e:
            print(f"❌ Lỗi trong sicbo_poll_loop: {e}")
        time.sleep(5)


@bp.route('/789/api/sicbo', methods=['GET'])
def get_sicbo_data():
    return jsonify(latest_payload({
        "ket_qua": sicbo_data["ket_qua"],
        "last_update": sicbo_data["last_update"],
        "phien": sicbo_data["phien"],
        "tong": sicbo_data["tong"],
        "xuc_xac": [sicbo_data["xuc_xac_1"], sicbo_data["xuc_xac_2"], sicbo_data["xuc_xac_3"]],
    }, build_cau(sicbo_history)))


@bp.route('/789/api/sicbo/history', methods=['GET'])
def get_sicbo_history():
    limit = request.args.get('limit', 100, type=int)
    return jsonify({
        "history": decorate_history(sicbo_history, limit),
        "total": len(sicbo_history)
    })


@bp.route('/789/api/sicbo/history/<int:n>', methods=['GET'])
def get_sicbo_history_n(n):
    if n <= 0:
        n = 1
    return jsonify({
        "history": decorate_history(sicbo_history, n),
        "total": len(sicbo_history)
    })


# ==================== 2 ENDPOINT MỚI (schema gọn) ====================
@bp.route('/api/789club/taixiu', methods=['GET'])
def api_789club_taixiu():
    """
    Trả JSON:
    {
      "tx": {"phien":..., "ket_qua":"TAI"/"XIU", "xuc_xac":"[a-b-c]", "tong":..., "pattern":"..."},
      "time": "YYYY-MM-DDTHH:MM:SS.000Z"
    }
    """
    tx_block = format_game_block(
        tx_data["ket_qua"],
        tx_data["phien"],
        [tx_data["xuc_xac_1"], tx_data["xuc_xac_2"], tx_data["xuc_xac_3"]],
        tx_data["tong"],
        build_cau(tx_data["lich_su_cuoc"]),
    )
    return jsonify({
        "tx": tx_block,
        "time": datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S.000Z'),
    })


@bp.route('/api/789club/sicbo', methods=['GET'])
def api_789club_sicbo():
    """
    Trả JSON:
    {
      "txmd5": {"phien":..., "ket_qua":"TAI"/"XIU", "xuc_xac":"[a-b-c]", "tong":..., "pattern":"..."},
      "time": "YYYY-MM-DDTHH:MM:SS.000Z"
    }
    """
    sicbo_block = format_game_block(
        sicbo_data["ket_qua"],
        sicbo_data["phien"],
        [sicbo_data["xuc_xac_1"], sicbo_data["xuc_xac_2"], sicbo_data["xuc_xac_3"]],
        sicbo_data["tong"],
        build_cau(sicbo_history),
    )
    return jsonify({
        "txmd5": sicbo_block,
        "time": datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S.000Z'),
    })


# ==================== Bootstrap worker ====================
def start_background():
    """Kích hoạt các worker thread nền (gọi từ app.py router)."""
    global sicbo_history
    tx_data["lich_su_cuoc"] = load('789-tx')
    sicbo_history = load('789-sicbo')
    threading.Thread(target=sicbo_poll_loop, daemon=True).start()
    threading.Thread(target=lambda: asyncio.run(websocket_client()), daemon=True).start()

# ==================== Chạy độc lập trực tiếp ====================
# Khi được gọi từ index.js bằng `python 789club.py`, file tự tạo Flask app
# và đăng ký chính Blueprint hiện có; không cần file server trung gian.
app = Flask(__name__)
app.register_blueprint(bp)

@app.route('/', methods=['GET'])
def service_status():
    return jsonify({
        "service": "789Club",
        "status": "ok",
        "endpoints": [
            "/api/789club/taixiu",
            "/api/789club/sicbo",
            "/789/api/tx",
            "/789/api/tx/history",
            "/789/api/sicbo",
            "/789/api/sicbo/history",
            "/789/api/notifications"
        ]
    })

if __name__ == '__main__':
    start_background()
    app.run(
        host='0.0.0.0',
        port=int(os.environ.get('PORT', '3003')),
        threaded=True,
        use_reloader=False
    )
