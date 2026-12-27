# Cadence — Simple Phrase Habit Tracker & Fitness Analytics

Cadence is a calm, local-first habit and fitness tracking web app (installable PWA) with **zero external dependencies** (pure Python 3 stdlib + SQLite backend, vanilla ES-module frontend + SVG interactive charts).

## Quick Start

```powershell
python server.py
```

Then open **http://127.0.0.1:8787** in your browser.

On first launch, Cadence initializes `data/cadence.db` with a coherent 120-day sample dataset so you can immediately explore heatmaps, moving averages, Pearson correlations, lag-1 recovery effects, and connected app sync logs. You can wipe it to a fresh slate anytime under **Settings → Clear All Logs**.

## What You Can Type (Simple Phrases)

- **Single logs**: `drank 500ml water`, `meditated 15 min`, `read 30 pages`
- **Compound logs**: `ran 5km in 28m and drank 0.5L water` (splits into 2 logs + auto-computes pace `5:36/km`)
- **Dates & times**: `slept 7h 45m yesterday morning`, `cycled 20 miles last sunday`, `walked 40m at 6:30pm`
- **Feelings & biometrics**: `strength workout 45m rpe 8 avg hr 134 feeling energized #gym`
- **Auto-created habits**: `practiced guitar 30 min` automatically creates and tracks a new habit

Keyboard shortcuts: `/` focus phrase bar · `Ctrl/Cmd+K` quick-log modal · `1–5` switch views · `Esc` close drawer/modal.

## In-Depth Analytics

- **Consistency Score (0–100)** combining completion rate, active-day stability, and 7-day momentum.
- **Trend & Moving Averages**: Daily completion bars overlaid with 7-day and 30-day rolling curves.
- **365-Day Contribution Heatmap**: Click any day to inspect or add entries for that exact date.
- **Day-of-Week & Time-of-Day Rhythm Matrix**: Spots your strongest days and slump windows.
- **Correlation Matrix & Scatter Explorer**: Real Pearson `r` across all habits + Mood & Energy with **Same Day** and **Next Day (Lag-1)** toggles. Click any cell to plot the scatter + regression line.
- **Per-Habit Deep Dive**: Current/longest streaks, volume trend, pace efficiency delta, mood impact (with vs without habit), co-occurrence lift multipliers, and personal bests.

## Fitness App Sync & Importers

Supported under **Sync & Apps**:
- **Apple Health** (`export.xml`, Health Auto Export JSON, CSV, iOS Shortcuts webhook)
- **Strava** (`.gpx`, `.tcx`, `.csv`, OAuth2 config, sandbox feed)
- **Oura Ring** (`.json`, `.csv`, Personal Access Token / OAuth2 config)
- **Health Connect / Google Fit** (`.json`, `.csv`, OAuth2 config)
- **Garmin Connect** (`.tcx`, `.gpx`, `.csv`)
- **Fitbit** (`.json`, `.csv`, OAuth2 config)
- **WHOOP** (`.json`, `.csv`, OAuth2 config)
- **Webhook & Shortcuts API** (`POST /api/webhooks/<provider>` authenticated with `X-Cadence-Key`)

Every synced or imported record is deduplicated on `(source, external_id)` and audited in Sync History.

## Environment Variables

- `CADENCE_HOST` (default `127.0.0.1`)
- `CADENCE_PORT` (default `8787`)
- `CADENCE_DB_PATH` (default `data/cadence.db`)
- `CADENCE_SEED_DEMO` (set `0` to start with an empty database)
