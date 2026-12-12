HUY API HUB - RENDER DEPLOY

Files required in the same directory:
- index.js
- betvip.js
- lc79.js
- 789club.py
- package.json
- requirements.txt
- render.yaml

Render Build Command:
  yarn install && python3 -m pip install --upgrade pip && python3 -m pip install -r requirements.txt

Render Start Command:
  yarn start

Local run:
  npm install
  python3 -m pip install -r requirements.txt
  npm start

index.js starts LC79, BetVIP, and 789club.py directly.
789club.py creates its Flask app, registers its Blueprint, starts its background workers,
and listens on the internal port supplied by index.js.

Requires Node.js 18+ and Python 3.10+. The hosting environment must allow both runtimes.
