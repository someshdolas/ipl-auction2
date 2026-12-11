# IPL Auction Game (2026 squad)
Multiplayer or solo IPL auction: login, room codes, AI rivals, pause (host only), emoji chat + push-to-talk mic, pacer/spinner tags.

## Run
    npm install
    npm start
Open http://localhost:3000 (not by double-clicking index.html). Mic needs https or localhost.

## What changed
- **Players**: only the 250 players in `ipl_2026_players_with_photo_links.xlsx` (`data/players.json`). Old players and their photos were removed. Stats/ratings come from that file.
- **Photos**: 227 of 250 players now have a photo (`public/photos/<id>.jpg`, 140x140). 135 were cropped from the squad images; the server picks up any `public/photos/<id>.jpg` automatically, so just drop a file in to add or replace one. Players without a photo get a coloured initials avatar and a "find photo" link. Direct image URLs can still be listed in `data/photo_urls.json` as `{"player-id":"https://...jpg"}`.
- **Leave / exit**: the lobby has a "Back to home" button, and during the auction there is an "Exit game" button (top bar and sidebar). Both open a confirmation dialog first (Esc or "Stay" cancels). "End game" (host) uses the same dialog.
- **Bowlers**: every bowler / all-rounder is tagged ⚡ Pacer (right/left-arm fast, fast-medium, medium) or 🌀 Spinner (off-spin, leg-spin, left-arm orthodox, wrist-spin). Filter by it in the Auction tab or search "pacer"/"spinner".
- **Evaluation**: points = best-XI rating from player stats + squad-balance bonuses (keeper, batters, all-rounders, 5+ bowling options, 2 pacers, 1 spinner) + bench depth. Budget is ignored.
- **Purses**: every team's remaining purse is visible to everyone (Team purses panel, Standings).
- **Accounts**: username + password (scrypt-hashed) in `data/users.json`; last 15 games are saved per account (History tab / home page). Keep `data/` on persistent storage when hosting.
- **Pause**: only the room creator can Pause / Resume.
- **Chat**: 💬 button — emoji chat (tap an emoji with an empty box to send it instantly) and 🎙️ hold-to-talk voice clips (≤15 s, relayed through the server, not stored).
- Roles for players not in the old dataset, and all bowler types, were assigned by hand — edit `data/players.json` (`r`: B/W/A/O, `ov`, `bt`: P/S, `bd`) to correct any.
