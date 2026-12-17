# Fantasy Fan — Project Map (v1.0 Complete)

## v1.0 Shipped ($0, Local-First + Cloudflare Worker)
- **32-Team Wire & Waiver Triage:** Live ESPN news, Sleeper trending adds, private ESPN `TAKEN / FREE AGENT` tags, and Hide-Taken backfill.
- **League Teams & In-Place Player Inspector:** Full synced rosters (`Starters / Bench / IR`), clickable floating modal overlay, exact **ESPN vs. Sleeper** scoring engine (`QB / RB / WR / TE / K / D/ST`), missing-week `BYE / Active / DNP` rows, and official `nflverse` weekly NFL injury reports (`/api/injuries`).
- **Draft Film Room (`gemma3:4b` Local Ollama):** Official 16-round ESPN draft loader (`/api/espn-draft`), universal Paste Draft Recap parser, Pre-Season vs. End-of-Season Retrospective personas, `W1-W14` weekly logs + second-half breakout detection, verified ground-truth stats summary table, and `✓ / ✕` roster confirmation bar.
- **Turbo Mock Draft Simulator (`Mock Draft` tab):** Live snake drafts (`8-16` teams) with positional-need AI bots and one-click **Grade in Film Room**.
- **Win-Win Trade Matchmaker (`Trade Finder` tab):** Scans every synced league roster against 2026 PPG to surface complementary 1-for-1 and 2-for-1 deals + optional local Ollama trade pitch writer.

## v2.0 Backlog (Intentionally Parked for Later)
- **Live August Draft Pick-by-Pick Tracker:** Best built & tested during live preseason drafts.
- **Mobile App Wrapper (Capacitor) + Push Alerts:** Wrap existing web folder when ready for phone notifications and in-app ESPN login.
- **Optional Local Model Swap:** Swap `gemma3:4b` -> `gemma4:e4b` anytime in Ollama without changing app code.