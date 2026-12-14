# HUY API HUB – Full Merge + LC79 JSON Adapter

Bản hợp nhất nội dung của hai ZIP nguồn:
- `Lưu trữ 2.zip`: LC79, BetVIP, 789Club, B52Club, HitClub và gateway gốc.
- `Lưu trữ.zip`: Luck8, Max789, Rikvip, Sao789, Son789, SumClub, XocDia88.

## Điểm quan trọng về JSON

Không ép các API upstream dùng chung tên trường. Mỗi module vẫn tự parse đúng cấu trúc gốc của nhà cung cấp (ví dụ XocDia88/Max789 dùng `SessionId`, `FirstDice`, `SecondDice`, `ThirdDice`, `DiceSum`, `BetSide`; Rikvip dùng các message `cmd`/`sid`/`d1`/`d2`/`d3`; Son789 đọc WebSocket `rS` và các trường dice; Luck8 đọc `Expect`/`OpenCode`). Các endpoint cũ được giữ nguyên.

Ngoài endpoint gốc, bổ sung lớp JSON chuẩn tương thích LC79:

```json
{
  "phien": 2601623,
  "ket_qua": "TAI",
  "xuc_xac_1": 3,
  "xuc_xac_2": 4,
  "xuc_xac_3": 6,
  "tong": 13,
  "cap_nhat_luc": "2026-12-14T14:54:10.880Z"
}
```

Các trường được lấy từ dữ liệu đã parse theo từng provider; không dùng `.get("phien")`/`.get("tong")` trực tiếp trên payload upstream không cùng schema. Nếu nguồn chưa có dữ liệu thì endpoint trả `503 no_data_yet`, không giả lập giá trị.

### Endpoint chuẩn hóa

- `GET /api/standard` – danh sách route/schema.
- `GET /api/standard/xocdia88/tx`
- `GET /api/standard/xocdia88/tx/history?limit=100`
- `GET /api/standard/max789/tx`
- `GET /api/standard/rikvip/tx`
- `GET /api/standard/rikvip/md5`
- `GET /api/standard/rikvip/sicbo`
- `GET /api/standard/sao789/tx`
- `GET /api/standard/son789/tx`
- `GET /api/standard/sumclub/tx`
- `GET /api/standard/b52club/tx`
- `GET /api/standard/hitclub/tx`
- `GET /api/standard/789club/tx`
- `GET /api/standard/luck8/Taixiu`

Các biến thể/history còn lại được liệt kê tại `/api/standard`. Với Luck8, `{gid}` là game ID gốc như `Taixiu`, `TaixiuMd3`, `Sicbo20`, `KenoVip20`...

## Chạy local

```bash
npm install
python -m pip install -r requirements.txt
npm start
```

Mặc định:
- Gateway Node: `http://localhost:3000`
- Python Hub: `http://localhost:3003`
- LC79: `http://localhost:3002`
- BetVIP: `http://localhost:3001`

Có thể đặt `PORT`, `PY_PORT`, `LC_PORT`, `BETVIP_PORT`, `DATA_DIR` qua environment.

## Kiểm tra

- `GET /health`
- `GET /api/hub/status`
- `GET /api/python/endpoints` (trên Python port)
- `GET /api/standard`

## Ghi chú vận hành

- Dữ liệu live phụ thuộc endpoint upstream, WebSocket, mạng và thông tin xác thực của từng provider.
- `Son789` và `789Club` dùng WebSocket; các module có thể cần thông tin đăng nhập/token hợp lệ theo nhà cung cấp.
- `Luck8` có cả Tài Xỉu, Sicbo, Keno và xổ số. Schema bảy trường LC79 chủ yếu phù hợp dữ liệu xúc xắc; với Keno/xổ số nên dùng endpoint gốc để không làm mất cấu trúc kết quả đặc thù.
- Các endpoint nguyên bản không bị thay đổi bởi lớp adapter mới.
