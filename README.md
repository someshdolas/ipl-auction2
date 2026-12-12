# IPL Auction Game
Multiplayer or solo IPL auction (1-10 human players, optional AI rivals, room codes, fixed budget, voice commentary, chat, ranking).

## Run
    npm install
    npm start
Open http://localhost:3000 (not by double-clicking index.html).

## What's new in this version
- **Login**: create an account (username + password) and log in. Your username is your name in every room. Logging back in resumes a running auction.
- **Game history**: every finished game (or one you leave early) is saved to your account - last game shown on Home, last 20 under "History" (squad, prices, bowler types, final standings).
- **Chat with emoji**: floating 💬 button - text chat, emoji picker and one-tap reactions that float up on everyone's screen.
- **Mic (voice chat)**: floating 🎙️ button - join with mic, mute/unmute, leave. Peer-to-peer WebRTC; needs https:// (or http://localhost) for microphone access.
- **Skip**: each player can skip the current player; when every human has skipped (the top bidder counts as done) the player closes and the next one comes.
- **Pause / resume**: only the room creator (host). All timers freeze, bids are blocked, deadlines shift on resume.
- **Spinner vs pacer**: every bowler / all-rounder who bowls is tagged 🌀 Spinner (off-spin, leg-spin, left-arm orthodox, wrist-spin) or ⚡ Pacer (fast, fast-medium, medium-fast, medium). Filter by Spinners / Pacers on the Auction page, or search "spinner" / "pacer".
- **Evaluation = player stats + squad balance only** (no budget): best-XI average rating + depth + 5 pts each for keeper, 3+ batters, 2+ all-rounders, 3+ bowlers, 1+ spinner, 2+ pacers.
- **Everyone sees every franchise's purse** ("Team purses" panel + Standings).
- **Back** button in the lobby (leaves the room; host passes to the next player).

- **Glassmorphism UI**: frosted-glass panels over a night-stadium backdrop, gold accents, pill buttons; works on mobile too.

## Data / hosting
- data/players.json: 150 players (now with `bt`/`bd` bowling type). public/photos/<id>.jpg, public/logos/<TEAM>.png.
- Accounts and history are stored in `data/users.json` (passwords are scrypt-hashed). Set `DATA_DIR` to a persistent disk/volume when hosting, or accounts are lost on redeploy.
- Host on any Node host with WebSocket support; run one instance only. Voice uses Google STUN; players behind very strict networks may need a TURN server.
