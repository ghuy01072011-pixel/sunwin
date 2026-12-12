HUY API HUB v2.0

Included game systems:
- LC79 (Node)
- BetVIP (Node)
- 789Club (Python)
- B52Club (Python)
- HitClub (Python)

Run locally:
  npm install
  python3 -m pip install -r requirements.txt
  npm start

Render:
  Build: yarn install && python3 -m pip install --upgrade pip && python3 -m pip install -r requirements.txt
  Start: yarn start

All public endpoints are served through the main Render domain.
Health:
  /health
  /api/hub/status
  /api/hub/endpoints

The Node gateway supervises child processes and restarts a child if it exits.
AUTO_PING=true enables a self-health ping every five minutes when RENDER_EXTERNAL_URL is available.
It can help keep a web endpoint active on some hosts, but does not guarantee 24/7 availability
or bypass hosting-provider sleep/instance policies.
For guaranteed always-on service, use an always-on hosting plan and an external uptime monitor.

Python modules are kept as their original source files; python_hub.py registers their Blueprints
and starts their background workers in one Python process.


JSON OUTPUT CHUAN (ALL GAMES)
Tat ca endpoint du lieu TX/MD5/Sicbo tra ve mang JSON truc tiep, khong boc trong tx, txmd5, sicbo, history, list hay total.
Moi phan tu co cac truong: phien, ket_qua, xuc_xac_1, xuc_xac_2, xuc_xac_3, tong, cap_nhat_luc.
Ket qua TAI/XIU viet hoa. Xuc xac va tong la number khi nguon cung cap du lieu.
