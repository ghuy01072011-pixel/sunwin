HUY API HUB - MERGED ALL SOURCES

Included systems:
- LC79 (Node)
- BetVIP (Node)
- 789Club (Python)
- B52Club (Python)
- HitClub (Python)
- RikVIP (Python)
- XocDia88 (Python)
- Luck8 (Python)
- Son789 (Python)
- Max789 (Python)
- SumClub (Python)
- Sao789 (Python)

All Python game modules are loaded by python_hub.py and their API routes are
proxied through index.js on the main gateway. The original source files are
preserved. macOS __MACOSX metadata files were excluded.

Run locally:
  npm install
  python3 -m pip install -r requirements.txt
  npm start

Render:
  Build: yarn install && python3 -m pip install --upgrade pip && python3 -m pip install -r requirements.txt
  Start: yarn start

Health:
  /health
  /api/hub/status
  /api/hub/endpoints
  /api/python/endpoints

Notes:
- The gateway supervises child processes and restarts a child if it exits.
- AUTO_PING=true enables an optional self-health ping when RENDER_EXTERNAL_URL is available.
- Hosting providers may still sleep or stop instances depending on the selected plan.
- Existing source data logic has been preserved; this merge wires the additional
  Python modules into the shared hub and gateway. It does not certify that every
  upstream third-party API is currently reachable.
