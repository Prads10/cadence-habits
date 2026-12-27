"""SQLite database layer, schema migrations, and realistic demo seeding."""

from __future__ import annotations

import json
import math
import os
import random
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("CADENCE_DB_PATH", str(DATA_DIR / "cadence.db")))


def now_utc_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def get_connection() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS habits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Wellness',
    icon TEXT NOT NULL DEFAULT 'check',
    color TEXT NOT NULL DEFAULT '#1F7A5C',
    unit TEXT NOT NULL DEFAULT 'times',
    target_value REAL NOT NULL DEFAULT 1,
    target_period TEXT NOT NULL DEFAULT 'daily', -- daily | weekly
    frequency_per_week INTEGER NOT NULL DEFAULT 7,
    kind TEXT NOT NULL DEFAULT 'positive', -- positive | avoidance | metric
    synonyms_json TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL,
    raw_phrase TEXT NOT NULL DEFAULT '',
    value REAL NOT NULL DEFAULT 1,
    unit TEXT NOT NULL DEFAULT 'times',
    duration_min REAL,
    distance_km REAL,
    calories REAL,
    avg_hr REAL,
    hrv_ms REAL,
    elevation_m REAL,
    rpe REAL,
    mood REAL,          -- 1..5
    energy REAL,        -- 1..5
    notes TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    logged_at TEXT NOT NULL,      -- local ISO YYYY-MM-DDTHH:MM:SS
    logged_date TEXT NOT NULL,    -- YYYY-MM-DD for fast grouping
    source TEXT NOT NULL DEFAULT 'manual', -- manual | apple_health | strava | garmin | fitbit | oura | whoop | health_connect | import | webhook
    external_id TEXT,
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_logs_source_external
    ON logs(source, external_id)
    WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_logs_date ON logs(logged_date);
CREATE INDEX IF NOT EXISTS idx_logs_habit_date ON logs(habit_id, logged_date);
CREATE INDEX IF NOT EXISTS idx_logs_source ON logs(source);

CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    connected INTEGER NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'sandbox', -- sandbox | api | import_only
    config_json TEXT NOT NULL DEFAULT '{}',
    rules_json TEXT NOT NULL DEFAULT '{}',
    last_sync_at TEXT,
    last_sync_status TEXT,
    last_sync_summary TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id TEXT NOT NULL,
    trigger TEXT NOT NULL DEFAULT 'manual', -- manual | import | webhook | scheduled
    status TEXT NOT NULL, -- success | partial | error
    fetched INTEGER NOT NULL DEFAULT 0,
    imported INTEGER NOT NULL DEFAULT 0,
    skipped_duplicates INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    details TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    FOREIGN KEY (provider_id) REFERENCES integrations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activity_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id TEXT NOT NULL,
    external_type TEXT NOT NULL,
    habit_id INTEGER NOT NULL,
    unit_override TEXT,
    UNIQUE(provider_id, external_type),
    FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
);
"""


DEFAULT_HABITS: list[dict[str, Any]] = [
    {
        "slug": "running",
        "name": "Running",
        "category": "Fitness",
        "icon": "run",
        "color": "#1F7A5C",
        "unit": "km",
        "target_value": 5.0,
        "target_period": "daily",
        "frequency_per_week": 4,
        "kind": "positive",
        "synonyms": ["run", "ran", "running", "jog", "jogged", "jogging", "sprint", "sprinted", "treadmill", "5k", "10k"],
    },
    {
        "slug": "walking",
        "name": "Steps & Walking",
        "category": "Fitness",
        "icon": "walk",
        "color": "#2E8B7A",
        "unit": "steps",
        "target_value": 8000,
        "target_period": "daily",
        "frequency_per_week": 7,
        "kind": "positive",
        "synonyms": ["walk", "walked", "walking", "steps", "step", "stroll", "hike", "hiked"],
    },
    {
        "slug": "strength",
        "name": "Strength Training",
        "category": "Fitness",
        "icon": "dumbbell",
        "color": "#C85A32",
        "unit": "min",
        "target_value": 45,
        "target_period": "daily",
        "frequency_per_week": 3,
        "kind": "positive",
        "synonyms": ["strength", "gym", "lift", "lifted", "lifting", "weights", "workout", "pushups", "pullups", "squats", "deadlift", "bench", "training"],
    },
    {
        "slug": "cycling",
        "name": "Cycling",
        "category": "Fitness",
        "icon": "bike",
        "color": "#3E5C8A",
        "unit": "km",
        "target_value": 15,
        "target_period": "daily",
        "frequency_per_week": 2,
        "kind": "positive",
        "synonyms": ["cycle", "cycled", "cycling", "bike", "biked", "biking", "ride", "rode", "peloton", "spin"],
    },
    {
        "slug": "sleep",
        "name": "Sleep",
        "category": "Recovery",
        "icon": "moon",
        "color": "#4F4D8C",
        "unit": "hrs",
        "target_value": 7.5,
        "target_period": "daily",
        "frequency_per_week": 7,
        "kind": "metric",
        "synonyms": ["sleep", "slept", "nap", "napped", "rest", "bed"],
    },
    {
        "slug": "water",
        "name": "Hydration",
        "category": "Health",
        "icon": "drop",
        "color": "#2578A6",
        "unit": "ml",
        "target_value": 2500,
        "target_period": "daily",
        "frequency_per_week": 7,
        "kind": "positive",
        "synonyms": ["water", "drank", "drink", "hydrate", "hydrated", "hydration", "h2o", "glass", "glasses"],
    },
    {
        "slug": "meditation",
        "name": "Meditation",
        "category": "Mind",
        "icon": "lotus",
        "color": "#7B61A6",
        "unit": "min",
        "target_value": 15,
        "target_period": "daily",
        "frequency_per_week": 6,
        "kind": "positive",
        "synonyms": ["meditate", "meditated", "meditation", "breathwork", "breathe", "mindfulness", "calm"],
    },
    {
        "slug": "reading",
        "name": "Reading",
        "category": "Mind",
        "icon": "book",
        "color": "#B8860B",
        "unit": "pages",
        "target_value": 25,
        "target_period": "daily",
        "frequency_per_week": 6,
        "kind": "positive",
        "synonyms": ["read", "reading", "book", "pages", "page", "chapter", "chapters", "audiobook"],
    },
    {
        "slug": "mobility",
        "name": "Yoga & Mobility",
        "category": "Recovery",
        "icon": "stretch",
        "color": "#5A8A62",
        "unit": "min",
        "target_value": 20,
        "target_period": "daily",
        "frequency_per_week": 4,
        "kind": "positive",
        "synonyms": ["yoga", "stretch", "stretched", "stretching", "mobility", "foam roll", "pilates"],
    },
    {
        "slug": "caffeine",
        "name": "Caffeine",
        "category": "Health",
        "icon": "cup",
        "color": "#8C583A",
        "unit": "cups",
        "target_value": 2,
        "target_period": "daily",
        "frequency_per_week": 7,
        "kind": "metric",
        "synonyms": ["coffee", "caffeine", "espresso", "latte", "matcha", "tea", "americano"],
    },
    {
        "slug": "no_sugar",
        "name": "No Added Sugar",
        "category": "Health",
        "icon": "shield",
        "color": "#A34F63",
        "unit": "times",
        "target_value": 1,
        "target_period": "daily",
        "frequency_per_week": 6,
        "kind": "avoidance",
        "synonyms": ["no sugar", "sugar free", "avoided sugar", "skipped sugar", "no sweets", "no dessert"],
    },
    {
        "slug": "hrv",
        "name": "HRV / Recovery",
        "category": "Recovery",
        "icon": "heart",
        "color": "#B34B4B",
        "unit": "ms",
        "target_value": 60,
        "target_period": "daily",
        "frequency_per_week": 7,
        "kind": "metric",
        "synonyms": ["hrv", "recovery", "readiness", "resting heart rate", "rhr"],
    },
]


DEFAULT_INTEGRATIONS: list[dict[str, Any]] = [
    {
        "id": "apple_health",
        "name": "Apple Health",
        "category": "OS Health Hub",
        "connected": 1,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_steps": True,
            "sync_sleep": True,
            "sync_hydration": True,
            "sync_hrv": True,
            "min_duration_min": 5,
            "auto_dedupe": True,
        },
        "summary": "Synced steps, sleep, hydration & workouts via export/shortcut bridge.",
    },
    {
        "id": "strava",
        "name": "Strava",
        "category": "Endurance & GPS",
        "connected": 1,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_distance": True,
            "sync_hr": True,
            "min_duration_min": 10,
            "auto_dedupe": True,
        },
        "summary": "Synced runs and rides with pace, elevation & heart rate.",
    },
    {
        "id": "oura",
        "name": "Oura Ring",
        "category": "Wearable Recovery",
        "connected": 1,
        "mode": "sandbox",
        "rules": {
            "sync_sleep": True,
            "sync_hrv": True,
            "sync_steps": True,
            "auto_dedupe": True,
        },
        "summary": "Synced nightly sleep duration, HRV & readiness scores.",
    },
    {
        "id": "health_connect",
        "name": "Health Connect / Google Fit",
        "category": "OS Health Hub",
        "connected": 0,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_steps": True,
            "sync_sleep": True,
            "sync_hydration": True,
            "auto_dedupe": True,
        },
        "summary": "Ready to import JSON/CSV exports or connect OAuth webhook.",
    },
    {
        "id": "garmin",
        "name": "Garmin Connect",
        "category": "Wearable & GPS",
        "connected": 0,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_steps": True,
            "sync_sleep": True,
            "sync_hrv": True,
            "min_duration_min": 5,
            "auto_dedupe": True,
        },
        "summary": "Supports TCX/GPX/CSV file imports and OAuth sync config.",
    },
    {
        "id": "fitbit",
        "name": "Fitbit",
        "category": "Wearable & Fitness",
        "connected": 0,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_steps": True,
            "sync_sleep": True,
            "auto_dedupe": True,
        },
        "summary": "Supports Fitbit JSON/CSV export import & OAuth2 configuration.",
    },
    {
        "id": "whoop",
        "name": "WHOOP",
        "category": "Wearable Recovery",
        "connected": 0,
        "mode": "sandbox",
        "rules": {
            "sync_workouts": True,
            "sync_sleep": True,
            "sync_hrv": True,
            "auto_dedupe": True,
        },
        "summary": "Supports strain, recovery & sleep JSON/CSV imports and OAuth2.",
    },
    {
        "id": "webhook",
        "name": "Webhook & Shortcuts API",
        "category": "Developer / Automation",
        "connected": 1,
        "mode": "api",
        "rules": {
            "accept_natural_phrases": True,
            "auto_create_habits": True,
            "auto_dedupe": True,
        },
        "summary": "Send plain English phrases from iOS Shortcuts, Zapier, or curl.",
    },
]


def init_db(seed_demo: bool = True) -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)

        ts = now_utc_iso()
        # Ensure API key exists
        row = conn.execute("SELECT value FROM settings WHERE key = 'webhook_api_key'").fetchone()
        if not row:
            conn.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
                ("webhook_api_key", f"cad_{secrets.token_urlsafe(18)}", ts),
            )
        for key, default in [
            ("display_name", "Athlete"),
            ("unit_system", "metric"),
            ("demo_seeded", "0"),
            ("theme", "light"),
        ]:
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
                (key, default, ts),
            )

        # Ensure default habits exist if DB is empty
        habit_count = conn.execute("SELECT COUNT(*) FROM habits").fetchone()[0]
        if habit_count == 0:
            insert_default_habits(conn)

        # Ensure integrations exist
        for item in DEFAULT_INTEGRATIONS:
            conn.execute(
                """
                INSERT OR IGNORE INTO integrations
                (id, name, category, connected, mode, config_json, rules_json, last_sync_at, last_sync_status, last_sync_summary, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item["id"],
                    item["name"],
                    item["category"],
                    item["connected"],
                    item["mode"],
                    json.dumps({}),
                    json.dumps(item["rules"]),
                    ts if item["connected"] else None,
                    "success" if item["connected"] else None,
                    item["summary"],
                    ts,
                ),
            )

        seeded_flag = conn.execute("SELECT value FROM settings WHERE key = 'demo_seeded'").fetchone()
        log_count = conn.execute("SELECT COUNT(*) FROM logs").fetchone()[0]
        if seed_demo and log_count == 0 and (not seeded_flag or seeded_flag[0] == "0"):
            seed_demo_data(conn, days=120)
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('demo_seeded', '1', ?)",
                (ts,),
            )


def insert_default_habits(conn: sqlite3.Connection) -> dict[str, int]:
    ts = now_utc_iso()
    mapping: dict[str, int] = {}
    for h in DEFAULT_HABITS:
        conn.execute(
            """
            INSERT OR IGNORE INTO habits
            (slug, name, category, icon, color, unit, target_value, target_period, frequency_per_week, kind, synonyms_json, archived, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (
                h["slug"],
                h["name"],
                h["category"],
                h["icon"],
                h["color"],
                h["unit"],
                h["target_value"],
                h["target_period"],
                h["frequency_per_week"],
                h["kind"],
                json.dumps(h["synonyms"]),
                ts,
            ),
        )
        row = conn.execute("SELECT id FROM habits WHERE slug = ?", (h["slug"],)).fetchone()
        if row:
            mapping[h["slug"]] = int(row[0])
    return mapping


def get_habit_id_map(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute("SELECT id, slug FROM habits").fetchall()
    return {row["slug"]: int(row["id"]) for row in rows}


def seed_demo_data(conn: sqlite3.Connection, days: int = 120) -> int:
    """Seed 120 days of coherent, correlated habit & wearable data for rich analytics."""
    rng = random.Random(42)
    hmap = get_habit_id_map(conn)
    if not hmap:
        hmap = insert_default_habits(conn)

    today = datetime.now().date()
    ts_now = now_utc_iso()
    inserted = 0
    prev_sleep = 7.4
    prev_workout = False

    def add_log(
        slug: str,
        raw_phrase: str,
        value: float,
        unit: str,
        dt: datetime,
        source: str = "manual",
        ext_id: str | None = None,
        duration_min: float | None = None,
        distance_km: float | None = None,
        calories: float | None = None,
        avg_hr: float | None = None,
        hrv_ms: float | None = None,
        elevation_m: float | None = None,
        rpe: float | None = None,
        mood: float | None = None,
        energy: float | None = None,
        tags: list[str] | None = None,
        notes: str = "",
    ) -> None:
        nonlocal inserted
        hid = hmap.get(slug)
        if not hid:
            return
        conn.execute(
            """
            INSERT OR IGNORE INTO logs (
                habit_id, raw_phrase, value, unit, duration_min, distance_km,
                calories, avg_hr, hrv_ms, elevation_m, rpe, mood, energy,
                notes, tags_json, logged_at, logged_date, source, external_id, meta_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                hid,
                raw_phrase,
                round(value, 2),
                unit,
                round(duration_min, 1) if duration_min is not None else None,
                round(distance_km, 2) if distance_km is not None else None,
                round(calories, 0) if calories is not None else None,
                round(avg_hr, 0) if avg_hr is not None else None,
                round(hrv_ms, 0) if hrv_ms is not None else None,
                round(elevation_m, 0) if elevation_m is not None else None,
                round(rpe, 1) if rpe is not None else None,
                round(mood, 1) if mood is not None else None,
                round(energy, 1) if energy is not None else None,
                notes,
                json.dumps(tags or []),
                dt.strftime("%Y-%m-%dT%H:%M:%S"),
                dt.strftime("%Y-%m-%d"),
                source,
                ext_id,
                json.dumps({"demo": True}),
                ts_now,
            ),
        )
        inserted += 1

    # Progressive improvement trend over the 120 days
    for offset in range(days - 1, -1, -1):
        d = today - timedelta(days=offset)
        progress = 1.0 - (offset / max(days, 1))  # 0 -> 1
        dow = d.weekday()  # 0=Mon .. 6=Sun
        is_weekend = dow >= 5
        d_str = d.strftime("%Y-%m-%d")

        # Day-level latent energy driven by previous sleep + slight weekday effect
        mood_base = 3.2 + 0.55 * (prev_sleep - 7.0) + (0.25 if prev_workout else -0.05) + 0.25 * progress
        # Add subtle Friday fatigue
        if dow == 4:
            mood_base -= 0.2

        # Caffeine (2 cups baseline, occasionally 3-4)
        caffeine_cups = 1 if rng.random() < 0.22 else (2 if rng.random() < 0.72 else rng.choice([3, 4]))
        caffeine_hour = 8 if caffeine_cups <= 2 else 15
        add_log(
            "caffeine",
            f"had {caffeine_cups} {'cup' if caffeine_cups == 1 else 'cups'} coffee",
            caffeine_cups,
            "cups",
            datetime(d.year, d.month, d.day, caffeine_hour, rng.randint(5, 50)),
            source="manual",
            tags=["#morning"] if caffeine_hour < 12 else ["#afternoon"],
        )

        # Sleep (recorded in the morning, affected by caffeine & prior workout)
        sleep_hrs = (
            7.05
            + 0.45 * progress
            + (0.35 if is_weekend else 0.0)
            + (0.28 if prev_workout else 0.0)
            - 0.28 * max(0, caffeine_cups - 2)
            + rng.gauss(0, 0.55)
        )
        sleep_hrs = max(4.8, min(9.4, round(sleep_hrs * 4) / 4))
        hrv_val = max(34, min(92, 52 + 8.5 * (sleep_hrs - 7.0) + 6.0 * progress + rng.gauss(0, 5.5)))

        add_log(
            "sleep",
            f"slept {sleep_hrs:.2f} hours",
            sleep_hrs,
            "hrs",
            datetime(d.year, d.month, d.day, 7, rng.randint(0, 35)),
            source="oura" if offset % 3 != 0 else "apple_health",
            ext_id=f"demo_sleep_{d_str}",
            duration_min=sleep_hrs * 60,
            hrv_ms=hrv_val,
            mood=max(1, min(5, round(mood_base + rng.gauss(0, 0.35), 1))),
            energy=max(1, min(5, round(mood_base + 0.1 + rng.gauss(0, 0.35), 1))),
        )

        add_log(
            "hrv",
            f"hrv {int(round(hrv_val))}ms",
            round(hrv_val),
            "ms",
            datetime(d.year, d.month, d.day, 7, 15),
            source="oura",
            ext_id=f"demo_hrv_{d_str}",
            hrv_ms=hrv_val,
            avg_hr=round(58 - 4 * progress - 0.12 * (hrv_val - 55) + rng.gauss(0, 1.8)),
        )

        # Running (Mon, Wed, Fri, Sun with boost when well slept)
        run_prob = (0.72 if dow in (0, 2, 4, 6) else 0.16) + 0.08 * (sleep_hrs - 7.0) + 0.08 * progress
        did_run = rng.random() < run_prob and offset != 0 or (offset == 0 and True)
        if offset == 0:
            did_run = False  # leave room for user to log today, or keep 1 morning log
        if did_run:
            if dow == 6:
                dist = round(rng.uniform(7.5, 12.0) + 1.5 * progress, 1)
            else:
                dist = round(rng.uniform(4.0, 6.8) + 0.9 * progress, 1)
            pace_min_per_km = max(4.55, 5.85 - 0.48 * progress - 0.08 * (sleep_hrs - 7.0) + rng.gauss(0, 0.18))
            dur = dist * pace_min_per_km
            avg_hr = 148 + (5.7 - pace_min_per_km) * 14 + rng.gauss(0, 4)
            run_hour = rng.choice([6, 7, 17, 18]) if not is_weekend else rng.choice([7, 8, 9])
            add_log(
                "running",
                f"ran {dist}km in {int(round(dur))}m",
                dist,
                "km",
                datetime(d.year, d.month, d.day, run_hour, rng.randint(5, 55)),
                source="strava",
                ext_id=f"demo_strava_run_{d_str}",
                duration_min=dur,
                distance_km=dist,
                calories=dist * 64 + rng.uniform(-15, 25),
                avg_hr=avg_hr,
                elevation_m=max(10, dist * rng.uniform(5, 22)),
                rpe=max(4, min(9.5, round(6.2 + (dist - 5) * 0.35 + rng.gauss(0, 0.6), 1))),
                mood=max(1, min(5, round(mood_base + 0.55 + rng.gauss(0, 0.3), 1))),
                energy=max(1, min(5, round(mood_base + 0.4 + rng.gauss(0, 0.3), 1))),
                tags=["#outdoor", "#cardio"],
            )

        # Strength training (Tue, Thu, Sat)
        str_prob = (0.74 if dow in (1, 3, 5) else 0.12) + 0.07 * (sleep_hrs - 7.0)
        did_strength = rng.random() < str_prob and offset != 0
        if did_strength:
            dur = round(rng.uniform(38, 58) + 6 * progress)
            hr = rng.uniform(118, 138)
            add_log(
                "strength",
                f"strength workout {dur}m",
                dur,
                "min",
                datetime(d.year, d.month, d.day, rng.choice([7, 12, 18]), rng.randint(0, 45)),
                source="manual" if rng.random() < 0.6 else "apple_health",
                ext_id=f"demo_str_{d_str}" if rng.random() < 0.4 else None,
                duration_min=dur,
                calories=dur * 6.8,
                avg_hr=hr,
                rpe=round(rng.uniform(6.5, 8.8), 1),
                mood=max(1, min(5, round(mood_base + 0.45 + rng.gauss(0, 0.3), 1))),
                energy=max(1, min(5, round(mood_base + 0.3 + rng.gauss(0, 0.3), 1))),
                tags=["#gym"],
            )

        # Cycling (occasionally on weekends)
        if dow == 5 and rng.random() < 0.45 and offset != 0:
            dist = round(rng.uniform(16, 32) + 5 * progress, 1)
            dur = dist * rng.uniform(2.3, 2.8)
            add_log(
                "cycling",
                f"cycled {dist}km in {int(round(dur))}m",
                dist,
                "km",
                datetime(d.year, d.month, d.day, 9, rng.randint(0, 40)),
                source="strava",
                ext_id=f"demo_strava_ride_{d_str}",
                duration_min=dur,
                distance_km=dist,
                calories=dur * 8.5,
                avg_hr=rng.uniform(132, 150),
                elevation_m=dist * rng.uniform(8, 24),
                tags=["#outdoor"],
            )

        # Steps & Walking (synced from Apple Health every day)
        base_steps = 5800 + (3400 if did_run else 0) + (1100 if did_strength else 0) + 900 * progress + rng.gauss(0, 1200)
        steps = int(max(2400, round(base_steps / 50) * 50))
        add_log(
            "walking",
            f"walked {steps} steps",
            steps,
            "steps",
            datetime(d.year, d.month, d.day, 21, 5),
            source="apple_health",
            ext_id=f"demo_steps_{d_str}",
            distance_km=round(steps * 0.00078, 2),
            calories=round(steps * 0.04, 0),
        )

        # Hydration (2-3 manual entries per day, boosted on workout days)
        total_water = 1750 + (750 if (did_run or did_strength) else 0) + 320 * progress + rng.gauss(0, 320)
        total_water = max(900, min(3800, total_water))
        if offset == 0:
            # Today's partial water log
            add_log(
                "water",
                "drank 500ml water",
                500,
                "ml",
                datetime(d.year, d.month, d.day, 8, 15),
                source="manual",
                tags=["#morning"],
            )
            add_log(
                "water",
                "drank 600ml water",
                600,
                "ml",
                datetime(d.year, d.month, d.day, 12, 40),
                source="manual",
            )
        else:
            morning_ml = round((total_water * 0.35) / 50) * 50
            afternoon_ml = round((total_water * 0.40) / 50) * 50
            evening_ml = max(250, round((total_water - morning_ml - afternoon_ml) / 50) * 50)
            add_log("water", f"drank {morning_ml}ml water", morning_ml, "ml", datetime(d.year, d.month, d.day, 8, rng.randint(5, 45)), source="manual", tags=["#morning"])
            add_log("water", f"drank {afternoon_ml}ml water", afternoon_ml, "ml", datetime(d.year, d.month, d.day, 13, rng.randint(0, 50)), source="manual")
            if rng.random() < 0.85:
                add_log("water", f"drank {evening_ml}ml water", evening_ml, "ml", datetime(d.year, d.month, d.day, 19, rng.randint(0, 50)), source="manual")

        # Meditation (correlates with reading & morning mood)
        med_prob = 0.56 + 0.18 * progress + (0.12 if sleep_hrs >= 7.2 else -0.05)
        did_med = (rng.random() < med_prob) if offset > 0 else True
        if did_med:
            mins = rng.choice([10, 12, 15, 15, 20, 25])
            med_hour = rng.choice([7, 8, 21]) if offset > 0 else 7
            add_log(
                "meditation",
                f"meditated {mins} min",
                mins,
                "min",
                datetime(d.year, d.month, d.day, med_hour, rng.randint(10, 45)),
                source="manual",
                duration_min=mins,
                mood=max(1, min(5, round(mood_base + 0.42 + rng.gauss(0, 0.3), 1))),
                energy=max(1, min(5, round(mood_base + 0.25 + rng.gauss(0, 0.3), 1))),
                tags=["#mindfulness"],
            )

        # Reading (strong co-occurrence with meditation)
        read_prob = (0.72 if did_med else 0.36) + 0.10 * progress
        if offset > 0 and rng.random() < read_prob:
            pages = rng.choice([15, 20, 25, 30, 35, 40, 45])
            add_log(
                "reading",
                f"read {pages} pages",
                pages,
                "pages",
                datetime(d.year, d.month, d.day, 21, rng.randint(20, 55)),
                source="manual",
                duration_min=round(pages * 1.6),
                tags=["#evening"],
            )

        # Yoga & Mobility
        if offset > 0 and rng.random() < (0.48 if (did_run or did_strength) else 0.22):
            mins = rng.choice([15, 20, 25, 30])
            add_log(
                "mobility",
                f"stretched {mins} min",
                mins,
                "min",
                datetime(d.year, d.month, d.day, 20, rng.randint(0, 40)),
                source="manual",
                duration_min=mins,
                tags=["#recovery"],
            )

        # No Added Sugar
        sugar_prob = 0.60 + 0.16 * progress - (0.14 if is_weekend else 0.0)
        if offset > 0 and rng.random() < sugar_prob:
            add_log(
                "no_sugar",
                "no added sugar today",
                1,
                "times",
                datetime(d.year, d.month, d.day, 21, 30),
                source="manual",
            )

        prev_sleep = sleep_hrs
        prev_workout = did_run or did_strength

    # Seed initial sync runs so sync history looks informative
    for prov_id, fetched, imported, skipped, msg, hrs_ago in [
        ("strava", 14, 14, 0, "Initial backfill of runs and rides with GPS metrics.", 6),
        ("apple_health", 42, 39, 3, "Imported daily steps, workouts, and sleep records.", 2),
        ("oura", 30, 30, 0, "Imported nightly sleep duration and HRV recovery.", 1),
    ]:
        t = (datetime.now(timezone.utc) - timedelta(hours=hrs_ago)).replace(microsecond=0).isoformat()
        conn.execute(
            """
            INSERT INTO sync_runs (provider_id, trigger, status, fetched, imported, skipped_duplicates, errors, details, started_at, finished_at)
            VALUES (?, 'scheduled', 'success', ?, ?, ?, 0, ?, ?, ?)
            """,
            (prov_id, fetched, imported, skipped, msg, t, t),
        )
        conn.execute(
            "UPDATE integrations SET last_sync_at = ?, last_sync_status = 'success' WHERE id = ?",
            (t, prov_id),
        )

    return inserted


def clear_all_logs(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM logs")
    conn.execute("DELETE FROM sync_runs")
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('demo_seeded', '0', ?)",
        (now_utc_iso(),),
    )


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
        (key, value, now_utc_iso()),
    )
