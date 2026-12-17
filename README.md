# Fantasy Fan (v1.0)

A **$0-cost, local-first Fantasy Football GM & Draft Suite** built with Vanilla HTML/CSS/JS, a Cloudflare Worker proxy, open NFL data APIs, and local AI via [Ollama](https://ollama.com). Designed as a read-only co-pilot that pairs real league and weekly NFL stats with private, zero-subscription AI analysis.

**Live App:** [fantasy-fan.jjhanflink.workers.dev](https://fantasy-fan.jjhanflink.workers.dev)

---

## Features (v1.0)

### 32-Team Wire & Private League Sync
- **Live News & Waiver Trends:** Combines ESPN's public 32-team NFL news feed with Sleeper's 24-hour trending waiver adds.
- **Private ESPN Ownership Tagging:** Tags trending players as `FREE AGENT` or `TAKEN (Owner)` and tracks recent waiver/trade moves from your synced ESPN league.
- **Hide-Taken Backfill:** Toggle to hide rostered players and automatically backfill open slots with available ESPN free agents.
- **ESPN vs. Sleeper Rules Switcher:** Switches scoring calculations between ESPN rules (stacked PA + YA D/ST tiers, -2 INT, 6-pt 60+ yd FG, PPR default) and Sleeper rules (7-band PA D/ST, -1 INT, 5-pt 60+ yd FG, Half-PPR default).

### League Teams & In-Place Player Inspector
- **Full League Rosters:** View every team's record, sorted starters (`QB → RB → WR → TE → FLEX → D/ST → K`), bench, and IR with live team/player search.
- **Floating Modal Inspector:** Clicking any player inside **League Teams** opens their week-by-week box scores and scoring breakdown as an overlay without leaving the tab or losing your scroll position.
- **Explicit Missing Weeks & Official Injury Context:** Marks missing weeks as `BYE`, `Active · No recorded stats`, `Free Agent`, or `DNP`, enriched with official weekly regular-season injury reports from `nflverse` via `/api/injuries`.

### Draft Film Room (Local AI via Ollama)
- **Official Draft Board & Recap Import:** Load completed 16-round ESPN draft boards via `/api/espn-draft`, paste draft recap text for mock/non-ESPN drafts, or drop in a screenshot/PDF draft board.
- **Pre-Season vs. End-of-Season Retrospective Modes:**
  - *Pre-Season:* Evaluates draft-day balance, positional scarcity, and round value using your clean position-grouped roster.
  - *Retrospective:* Feeds `gemma3:4b` actual week-by-week scores, `DNP` weeks, `1H → 2H` trends, and Sleeper-detected second-half breakout players for an honest, data-backed season review.
- **Ground-Truth Stats Table:** Renders a collapsible JS-calculated summary table (`GP | Total | PPG | Best | Worst | 1H → 2H`) right above the AI critique.
- **Roster Verification & Fact-Check Scanner:** Confirms extracted rosters with a lockable `✓ / ✕` bar and checks AI replies against the active Sleeper player directory.

### Turbo Mock Draft Simulator (`Mock Draft` tab)
- Snake draft simulator supporting **8–16 teams**, **PPR / Half-PPR / Standard**, **10 / 12 / 16 rounds**, and random or chosen draft slots.
- Positional-need AI bots built on Sleeper's live season pool plus all 32 NFL D/STs.
- Includes **Auto-Pick My Turn**, **Sim Rest of Draft**, and one-click **Grade in Film Room →** handoff.

### Win-Win Trade Matchmaker (`Trade Finder` tab)
- Scans synced league rosters against current PPG to flag each team's positional **Surplus** and **Need** (`QB`, `RB`, `WR`, `TE`) relative to league average.
- Surfaces complementary **1-for-1** and **2-for-1** trade proposals with an optional local Ollama critique and DM pitch generator.

### Offense Softness & D/ST Matchup Radar (`D/ST Radar` tab)
- Ranks all 32 NFL offenses by **D/ST fantasy points allowed per game** (with Last 4G trend, Off PPG, Yds/G, Sacks/G, TO/G, and `SMASH` / `SOFT` / `NEUTRAL` / `AVOID` tiers).
- Highlights **`TRAP`** teams (poor win-loss record with a relatively safe offense) alongside **`SOFT TARGET`** offenses.
- **Weekly D/ST Streamers:** Ranks upcoming defenses by opponent softness, filters to **Free Agents Only** using your synced league, shows clickable offense game logs, and offers a quick Ollama streamer recommendation.

---

## Tech Stack

- **Frontend:** Vanilla HTML, CSS, JavaScript (no build step)
- **Backend / Proxy:** Cloudflare Worker (`worker.js` + `wrangler.jsonc`) serving static assets and proxying ESPN / `nflverse` requests
- **Local AI:** [Ollama](https://ollama.com) running `gemma3:4b` locally at `http://localhost:11434/api/chat` (`16384` context length)
- **Data Sources (Keyless / Open):**
  - [Sleeper API](https://docs.sleeper.com/) — player directory, trending adds/drops, and weekly/season NFL stats
  - ESPN Public APIs — 32-team NFL news, scoreboard, and schedules
  - ESPN Fantasy Read API (via Worker) — private league rosters, transactions, draft boards, and official D/ST scoring
  - [`nflverse-data`](https://github.com/nflverse/nflverse-data) — weekly NFL injury report CSVs

---

## Project Structure

```text
fantasy-fan/
├── index.html          # Main app shell and tab layout
├── style.css           # Dark UI theme and table/card styles
├── app.js              # Core Wire, Player Inspector, Film Room, Ollama streaming & fact-checker
├── espn-sync.js        # Private ESPN sync UI, League Teams grid, modal overlay & missing-week rows
├── ff-v1.js            # Standalone v1.0 module (nflverse injuries, stats table, Mock Draft, Trade Finder)
├── ff-matchups.js      # Standalone D/ST Radar tab (offense softness & weekly streamers)
├── worker.js           # Cloudflare Worker proxy + static asset server
├── wrangler.jsonc      # Cloudflare Worker deployment config
├── PROJECT_ROADMAP.md  # v1.0 milestone summary & v2.0 backlog
└── README.md
```

### Cloudflare Worker Routes (`worker.js`)

| Route | Purpose |
| :--- | :--- |
| `/api/espn` | Fetches private/public ESPN league rosters, transactions, and available free agents |
| `/api/espn-draft` | Pulls official completed draft board picks for the Film Room |
| `/api/espn-dst` | Returns official weekly D/ST scoring breakdowns |
| `/api/injuries` | Proxies and caches `nflverse` weekly NFL injury CSVs (`injuries_{season}.csv`) |

---

## Setup & Usage

### 1. Local AI Setup (Ollama)

Install [Ollama](https://ollama.com), pull `gemma3:4b`, and configure CORS + context length so your browser can talk to localhost:

```powershell
ollama pull gemma3:4b
setx OLLAMA_CONTEXT_LENGTH "16384"
setx OLLAMA_ORIGINS "*"
```

Restart Ollama from the system tray so the new environment variables take effect. *(Optional: you can also test newer local models such as `gemma4:e4b` without changing the app's data pipeline.)*

### 2. Connect Your Private ESPN League (Optional)

Open the **League & Rules** tab and enter:
1. **ESPN League ID** (from your league URL)
2. **SWID** cookie (`{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}`)
3. **`espn_s2`** cookie

These values are stored locally in your browser (`localStorage`) and forwarded per request through your Worker—never commit personal session cookies to GitHub.

### 3. Browser Notes

- **Chrome or Edge** work best when calling local Ollama (`http://localhost:11434`) from the HTTPS Cloudflare Worker URL. Other browsers (such as Brave or Safari) may block localhost/mixed requests unless explicitly permitted in site settings.
- The **Wire**, **League Teams**, **Mock Draft**, **Trade Finder**, and **D/ST Radar** tables all work even when Ollama is offline; Ollama is only required for the AI critique/pitch buttons and **Draft Film Room** analysis.

### 4. Deploying Updates

Push to `main` on GitHub—Cloudflare Workers automatically runs `npx wrangler deploy` using `wrangler.jsonc` and publishes updates in ~30 seconds.

---

## Security & Read-Only Design

- **Strictly read-only:** Fantasy Fan never submits roster moves, waiver claims, trades, or draft picks to ESPN or Sleeper.
- **No paid API keys:** All AI inference runs locally through Ollama, and all NFL stats/injury feeds use open endpoints.
- **Keep cookies private:** If you test locally with scripts containing `espn_s2` or `SWID`, keep those files listed in `.gitignore`. Signing out of `espn.com` rotates your `espn_s2` token immediately.

---

## Roadmap (v2.0 Backlog)

See `PROJECT_ROADMAP.md` for details:
- **Live Pick-by-Pick Draft Tracker** (pre-season testable via Sleeper solo AI mock, local replay mode, or an ESPN mock draft dress rehearsal)
- **Mobile App Wrapper (Capacitor) & Push Alerts** for roster injury/news notifications and in-app ESPN login
- **Optional Local Model Upgrade** (`gemma3:4b` → `gemma4:e4b`)
