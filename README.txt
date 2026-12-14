HUY API HUB v3.0 — MERGED EDITION

Merged from both supplied archives. Includes 12 game systems:
- LC79 (Node)
- BetVIP (Node)
- 789Club (Python)
- B52Club (Python)
- HitClub (Python)
- Rikvip (Python)
- Xocdia88 (Python)
- Luck8 (Python; includes additional lottery/keno channels)
- Son789 (Python)
- Max789 (Python)
- Sao789 (Python)
- Sumclub (Python)

Run locally:
  npm install
  python3 -m pip install -r requirements.txt
  npm start

Render:
  Build: yarn install && python3 -m pip install --upgrade pip && python3 -m pip install -r requirements.txt
  Start: yarn start

The Node gateway supervises BetVIP, LC79 and the Python service and restarts
child processes if they exit. Registered routes are proxied on one public origin.

Health and discovery:
  /health
  /api/hub/status
  /api/hub/endpoints
  /api/python/endpoints

STANDARD JSON CONTRACT
Dice-result endpoints for Tài Xỉu, MD5 and Sicbo return a JSON array directly.
Each array item has exactly these seven keys:
  phien, ket_qua, xuc_xac_1, xuc_xac_2, xuc_xac_3, tong, cap_nhat_luc

- ket_qua uses TAI/XIU uppercase where the source is a Tài/Xỉu result.
- Dice and total values are numbers when numeric source values are available.
- Empty/unavailable values are null.
- cap_nhat_luc is an ISO-8601 timestamp.
- History endpoints return the same direct-array shape (not {history,total}).
- Health, status, notifications, verification and non-dice lottery endpoints keep
  their own response formats.

The unified schema adapter applies to Python game endpoints. LC79 and BetVIP
already emit direct arrays using the same seven-field contract for Tài Xỉu/MD5.
Some providers may be temporarily empty or unavailable; missing source data is
not fabricated.

AUTO_PING=true enables a self-health ping every five minutes when
RENDER_EXTERNAL_URL is available. This does not guarantee 24/7 availability or
bypass hosting-provider sleep/instance policies. For always-on service, use an
always-on hosting plan and an external uptime monitor.
