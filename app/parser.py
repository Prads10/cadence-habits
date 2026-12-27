"""Natural-language phrase parser for effortless habit and activity logging."""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timedelta
from difflib import SequenceMatcher
from typing import Any

# Split compound phrases on `;`, ` and `, ` & `, or `, ` (not inside numbers like 8,500)
SPLIT_RE = re.compile(r"\s*(?:;|\band\b|&|,(?!\d))\s*", re.IGNORECASE)

TAG_RE = re.compile(r"#([a-zA-Z0-9_-]+)")
TIME_12H_RE = re.compile(r"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", re.IGNORECASE)
TIME_24H_RE = re.compile(r"\bat\s+(\d{1,2}):(\d{2})\b", re.IGNORECASE)
DAYS_AGO_RE = re.compile(r"\b(\d+)\s+days?\s+ago\b", re.IGNORECASE)
WEEKDAY_RE = re.compile(
    r"\b(?:last|on)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b",
    re.IGNORECASE,
)

# Clock-style duration like "27:30" or "1:05:20"
PACE_DURATION_RE = re.compile(r"\bin\s+(?:(\d+):)?(\d{1,2}):(\d{2})\b", re.IGNORECASE)
# Compound duration like "1h 20m", "1hr 30min", "2 hours 15 mins"
HM_DURATION_RE = re.compile(
    r"(?:\bin\s+|\bfor\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes))?\b",
    re.IGNORECASE,
)
# Explicit "in 28m" / "for 45 min"
IN_MIN_RE = re.compile(r"\b(?:in|for)\s+(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b", re.IGNORECASE)

CAL_RE = re.compile(r"\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:kcal|cal|cals|calories)\b", re.IGNORECASE)
HR_RE = re.compile(r"\b(?:hr|avg\s*hr|heart\s*rate)\s*[:=]?\s*(\d{2,3})\s*(?:bpm)?\b|\b(\d{2,3})\s*bpm\b", re.IGNORECASE)
RPE_RE = re.compile(r"\brpe\s*[:=]?\s*(\d+(?:\.\d+)?)\b", re.IGNORECASE)
MOOD_NUM_RE = re.compile(r"\bmood\s*[:=]?\s*([1-5](?:\.\d+)?)\b", re.IGNORECASE)
ENERGY_NUM_RE = re.compile(r"\benergy\s*[:=]?\s*([1-5](?:\.\d+)?)\b", re.IGNORECASE)
ELEV_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*m\s*(?:elev|elevation|gain|climb)\b", re.IGNORECASE)

NUM_UNIT_RE = re.compile(
    r"(\d+(?:,\d{3})*(?:\.\d+)?)\s*(km|kms|kilometer|kilometers|mi|mile|miles|k|m|meter|meters|min|mins|minute|minutes|h|hr|hrs|hour|hours|ml|l|liter|liters|litre|litres|oz|glass|glasses|cup|cups|pages|page|pg|chapters|chapter|reps|rep|sets|set|steps|step|ms|times)?\b",
    re.IGNORECASE,
)

UNIT_ALIASES: dict[str, str] = {
    "k": "km",
    "km": "km",
    "kms": "km",
    "kilometer": "km",
    "kilometers": "km",
    "mi": "mi",
    "mile": "mi",
    "miles": "mi",
    "m": "min_or_m",
    "meter": "m",
    "meters": "m",
    "min": "min",
    "mins": "min",
    "minute": "min",
    "minutes": "min",
    "h": "hrs",
    "hr": "hrs",
    "hrs": "hrs",
    "hour": "hrs",
    "hours": "hrs",
    "ml": "ml",
    "l": "l",
    "liter": "l",
    "liters": "l",
    "litre": "l",
    "litres": "l",
    "oz": "oz",
    "glass": "glasses",
    "glasses": "glasses",
    "cup": "cups",
    "cups": "cups",
    "page": "pages",
    "pages": "pages",
    "pg": "pages",
    "chapter": "chapters",
    "chapters": "chapters",
    "rep": "reps",
    "reps": "reps",
    "set": "sets",
    "sets": "sets",
    "step": "steps",
    "steps": "steps",
    "ms": "ms",
    "time": "times",
    "times": "times",
}

MOOD_KEYWORDS: list[tuple[str, float, float]] = [
    ("amazing", 5.0, 5.0),
    ("fantastic", 5.0, 5.0),
    ("awesome", 5.0, 4.5),
    ("incredible", 5.0, 5.0),
    ("crushed it", 5.0, 5.0),
    ("energized", 4.5, 5.0),
    ("great", 4.5, 4.5),
    ("refreshed", 4.5, 4.5),
    ("strong", 4.5, 4.5),
    ("happy", 4.5, 4.0),
    ("focused", 4.0, 4.2),
    ("good", 4.0, 4.0),
    ("calm", 4.2, 3.6),
    ("solid", 4.0, 4.0),
    ("okay", 3.0, 3.0),
    ("fine", 3.0, 3.0),
    ("meh", 2.5, 2.5),
    ("sluggish", 2.3, 1.8),
    ("tired", 2.2, 1.8),
    ("exhausted", 2.0, 1.3),
    ("drained", 2.0, 1.5),
    ("sore", 2.8, 2.4),
    ("stressed", 2.0, 2.5),
    ("anxious", 2.0, 2.8),
    ("rough", 2.0, 2.0),
]

WEEKDAY_MAP = {
    "monday": 0, "mon": 0,
    "tuesday": 1, "tue": 1,
    "wednesday": 2, "wed": 2,
    "thursday": 3, "thu": 3,
    "friday": 4, "fri": 4,
    "saturday": 5, "sat": 5,
    "sunday": 6, "sun": 6,
}

STOPWORDS = {
    "i", "my", "the", "a", "an", "for", "in", "at", "on", "to", "of", "with", "today",
    "yesterday", "tonight", "this", "morning", "afternoon", "evening", "night",
    "feeling", "felt", "did", "had", "got", "went", "was", "very", "really", "just",
    "about", "around", "some", "after", "before", "and", "or",
}

COLOR_PALETTE = [
    "#1F7A5C", "#3E5C8A", "#C85A32", "#7B61A6", "#B8860B", "#2578A6", "#5A8A62", "#A34F63",
]


def load_habits(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY id ASC").fetchall()
    habits = []
    for r in rows:
        habits.append({
            "id": int(r["id"]),
            "slug": r["slug"],
            "name": r["name"],
            "category": r["category"],
            "icon": r["icon"],
            "color": r["color"],
            "unit": r["unit"],
            "target_value": float(r["target_value"]),
            "target_period": r["target_period"],
            "frequency_per_week": int(r["frequency_per_week"]),
            "kind": r["kind"],
            "synonyms": json.loads(r["synonyms_json"] or "[]"),
        })
    return habits


def _convert_value(value: float, from_unit: str, to_unit: str) -> tuple[float, str]:
    if from_unit == to_unit or not to_unit:
        return value, from_unit
    fu, tu = from_unit.lower(), to_unit.lower()
    # Volume conversions
    if fu == "l" and tu == "ml":
        return value * 1000.0, "ml"
    if fu == "oz" and tu == "ml":
        return round(value * 29.5735), "ml"
    if fu == "glasses" and tu == "ml":
        return round(value * 250.0), "ml"
    if fu == "cups" and tu == "ml":
        return round(value * 240.0), "ml"
    if fu == "ml" and tu == "l":
        return round(value / 1000.0, 2), "l"
    # Distance conversions
    if fu == "mi" and tu == "km":
        return round(value * 1.60934, 2), "km"
    if fu == "km" and tu == "mi":
        return round(value * 0.621371, 2), "mi"
    if fu == "m" and tu == "km":
        return round(value / 1000.0, 2), "km"
    # Time conversions
    if fu == "hrs" and tu == "min":
        return round(value * 60.0, 1), "min"
    if fu == "min" and tu == "hrs":
        return round(value / 60.0, 2), "hrs"
    if fu == "chapters" and tu == "pages":
        return round(value * 18.0), "pages"
    return value, from_unit


def _extract_datetime(text: str, now: datetime) -> tuple[datetime, str, bool]:
    dt = now
    date_changed = False
    cleaned = text

    if re.search(r"\byesterday\b", cleaned, re.IGNORECASE):
        dt = dt - timedelta(days=1)
        cleaned = re.sub(r"\byesterday\b", " ", cleaned, flags=re.IGNORECASE)
        date_changed = True
    elif re.search(r"\btoday\b", cleaned, re.IGNORECASE):
        cleaned = re.sub(r"\btoday\b", " ", cleaned, flags=re.IGNORECASE)
    elif m := DAYS_AGO_RE.search(cleaned):
        days = min(365, int(m.group(1)))
        dt = dt - timedelta(days=days)
        cleaned = cleaned[:m.start()] + " " + cleaned[m.end():]
        date_changed = True
    elif m := WEEKDAY_RE.search(cleaned):
        target_dow = WEEKDAY_MAP[m.group(1).lower()]
        diff = (dt.weekday() - target_dow) % 7
        if diff == 0:
            diff = 7
        dt = dt - timedelta(days=diff)
        cleaned = cleaned[:m.start()] + " " + cleaned[m.end():]
        date_changed = True

    # Time extraction
    if m := TIME_12H_RE.search(cleaned):
        hour = int(m.group(1))
        minute = int(m.group(2) or 0)
        ampm = m.group(3).lower()
        if ampm == "pm" and hour < 12:
            hour += 12
        if ampm == "am" and hour == 12:
            hour = 0
        dt = dt.replace(hour=hour, minute=minute, second=0)
        cleaned = cleaned[:m.start()] + " " + cleaned[m.end():]
    elif m := TIME_24H_RE.search(cleaned):
        hour = min(23, int(m.group(1)))
        minute = min(59, int(m.group(2)))
        dt = dt.replace(hour=hour, minute=minute, second=0)
        cleaned = cleaned[:m.start()] + " " + cleaned[m.end():]
    elif re.search(r"\b(?:this\s+)?morning\b", cleaned, re.IGNORECASE):
        dt = dt.replace(hour=7, minute=30, second=0)
        cleaned = re.sub(r"\b(?:this\s+)?morning\b", " ", cleaned, flags=re.IGNORECASE)
    elif re.search(r"\bafternoon\b", cleaned, re.IGNORECASE):
        dt = dt.replace(hour=14, minute=30, second=0)
        cleaned = re.sub(r"\bafternoon\b", " ", cleaned, flags=re.IGNORECASE)
    elif re.search(r"\bevening\b", cleaned, re.IGNORECASE):
        dt = dt.replace(hour=19, minute=0, second=0)
        cleaned = re.sub(r"\bevening\b", " ", cleaned, flags=re.IGNORECASE)
    elif re.search(r"\b(?:tonight|night)\b", cleaned, re.IGNORECASE):
        dt = dt.replace(hour=21, minute=15, second=0)
        cleaned = re.sub(r"\b(?:tonight|night)\b", " ", cleaned, flags=re.IGNORECASE)

    return dt, cleaned, date_changed


def _match_habit(text: str, habits: list[dict[str, Any]]) -> tuple[dict[str, Any] | None, float, str]:
    lower = text.lower()
    tokens = re.findall(r"[a-z0-9]+", lower)
    token_set = set(tokens)

    best_habit: dict[str, Any] | None = None
    best_score = 0.0
    matched_term = ""

    for h in habits:
        candidates = [h["name"].lower(), h["slug"].replace("_", " ")] + [s.lower() for s in h["synonyms"]]
        score = 0.0
        local_term = ""
        for cand in candidates:
            if not cand:
                continue
            if " " in cand:
                if cand in lower:
                    s = 0.96 + min(0.03, len(cand) * 0.002)
                    if s > score:
                        score, local_term = s, cand
            else:
                if cand in token_set:
                    s = 0.93 + min(0.04, len(cand) * 0.003)
                    if s > score:
                        score, local_term = s, cand
                else:
                    for tok in tokens:
                        if len(tok) >= 4 and len(cand) >= 4:
                            ratio = SequenceMatcher(None, tok, cand).ratio()
                            if ratio >= 0.80 and ratio * 0.9 > score:
                                score, local_term = ratio * 0.9, cand
        if score > best_score:
            best_score = score
            best_habit = h
            matched_term = local_term

    if best_score < 0.72:
        return None, 0.0, ""
    return best_habit, round(best_score, 2), matched_term


def _suggest_habit_name(cleaned_text: str) -> str:
    words = re.findall(r"[a-zA-Z][a-zA-Z'-]*", cleaned_text)
    filtered = [w for w in words if w.lower() not in STOPWORDS and w.lower() not in UNIT_ALIASES]
    if not filtered:
        return "Custom Activity"
    return " ".join(filtered[:3]).title()


def _parse_single_clause(clause: str, habits: list[dict[str, Any]], base_dt: datetime) -> dict[str, Any] | None:
    raw = clause.strip()
    if not raw:
        return None

    tags = [f"#{t.lower()}" for t in TAG_RE.findall(raw)]
    work = TAG_RE.sub(" ", raw)

    # Mood / Energy / RPE
    mood: float | None = None
    energy: float | None = None
    rpe: float | None = None
    if m := MOOD_NUM_RE.search(work):
        mood = float(m.group(1))
        work = work[:m.start()] + " " + work[m.end():]
    if m := ENERGY_NUM_RE.search(work):
        energy = float(m.group(1))
        work = work[:m.start()] + " " + work[m.end():]
    if m := RPE_RE.search(work):
        rpe = max(1.0, min(10.0, float(m.group(1))))
        work = work[:m.start()] + " " + work[m.end():]

    work_lower = work.lower()
    if mood is None:
        for kw, m_val, e_val in MOOD_KEYWORDS:
            if re.search(rf"\b{re.escape(kw)}\b", work_lower):
                mood = m_val
                if energy is None:
                    energy = e_val
                work = re.sub(rf"\b(?:feeling\s+)?{re.escape(kw)}\b", " ", work, flags=re.IGNORECASE)
                break

    # Calories, HR, Elevation
    calories: float | None = None
    if m := CAL_RE.search(work):
        calories = float(m.group(1).replace(",", ""))
        work = work[:m.start()] + " " + work[m.end():]

    avg_hr: float | None = None
    if m := HR_RE.search(work):
        avg_hr = float(m.group(1) or m.group(2))
        work = work[:m.start()] + " " + work[m.end():]

    elevation_m: float | None = None
    if m := ELEV_RE.search(work):
        elevation_m = float(m.group(1))
        work = work[:m.start()] + " " + work[m.end():]

    # Date & time
    dt, work, _ = _extract_datetime(work, base_dt)

    # Match habit first so we know its expected unit
    habit, confidence, matched_term = _match_habit(work, habits)

    # Extract explicit duration (e.g. "in 28m", "in 27:30", "1h 20m")
    duration_min: float | None = None
    if m := PACE_DURATION_RE.search(work):
        hrs = int(m.group(1) or 0)
        mins = int(m.group(2))
        secs = int(m.group(3))
        duration_min = round(hrs * 60 + mins + secs / 60.0, 2)
        work = work[:m.start()] + " " + work[m.end():]
    elif m := HM_DURATION_RE.search(work):
        # If the habit itself is Sleep (hrs), let the main quantity parser handle it instead of consuming
        if not (habit and habit["slug"] == "sleep"):
            hrs = float(m.group(1))
            mins = float(m.group(2) or 0)
            duration_min = round(hrs * 60 + mins, 1)
            work = work[:m.start()] + " " + work[m.end():]
    elif m := IN_MIN_RE.search(work):
        duration_min = float(m.group(1))
        work = work[:m.start()] + " " + work[m.end():]

    # Special case: Sleep "7h 30m" / "7.5 hours"
    sleep_value: float | None = None
    if habit and habit["slug"] == "sleep":
        if m := re.search(r"(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(\d+)?\s*(?:m|min|mins|minute|minutes)?", work, re.IGNORECASE):
            hrs = float(m.group(1))
            mins = float(m.group(2) or 0)
            sleep_value = round(hrs + mins / 60.0, 2)
            duration_min = round(sleep_value * 60.0, 1)

    # Special shorthand like "5k" or "10k"
    distance_km: float | None = None
    value: float | None = sleep_value
    unit: str = habit["unit"] if habit else "times"

    if value is None:
        # Handle "half marathon" / "marathon"
        if re.search(r"\bhalf\s+marathon\b", work, re.IGNORECASE):
            value, unit, distance_km = 21.1, "km", 21.1
        elif re.search(r"\bmarathon\b", work, re.IGNORECASE):
            value, unit, distance_km = 42.2, "km", 42.2
        else:
            matches = list(NUM_UNIT_RE.finditer(work))
            parsed_nums: list[tuple[float, str]] = []
            for m in matches:
                num = float(m.group(1).replace(",", ""))
                raw_u = (m.group(2) or "").lower()
                # Skip stray year-like numbers or words like "in"
                norm_u = UNIT_ALIASES.get(raw_u, "")
                if norm_u == "min_or_m":
                    if habit and habit["unit"] in ("min", "hrs"):
                        norm_u = "min"
                    elif habit and habit["unit"] in ("km", "mi") and num >= 100:
                        norm_u = "m"
                    else:
                        norm_u = "min"
                parsed_nums.append((num, norm_u))

            if parsed_nums:
                # Prefer a number that matches habit's unit or has an explicit unit
                chosen = None
                if habit:
                    for n, u in parsed_nums:
                        if u == habit["unit"] or (habit["unit"] == "ml" and u in ("l", "oz", "glasses")) or (habit["unit"] == "km" and u in ("mi", "m")):
                            chosen = (n, u)
                            break
                if chosen is None:
                    for n, u in parsed_nums:
                        if u:
                            chosen = (n, u)
                            break
                if chosen is None:
                    chosen = parsed_nums[0]

                num, u = chosen
                if u:
                    if habit:
                        value, unit = _convert_value(num, u, habit["unit"])
                    else:
                        value, unit = num, u
                else:
                    value = num
                    unit = habit["unit"] if habit else "times"

                if unit == "km":
                    distance_km = value
                elif unit == "mi":
                    distance_km = round(value * 1.60934, 2)
                elif unit == "min" and duration_min is None:
                    duration_min = value

    # Handle case where habit was e.g. Running and user only said "ran for 30m"
    if value is None and duration_min is not None:
        if habit and habit["unit"] == "min":
            value, unit = duration_min, "min"
        elif habit and habit["unit"] == "hrs":
            value, unit = round(duration_min / 60.0, 2), "hrs"
        elif habit and habit["unit"] == "km":
            # Estimate distance or record duration cleanly in min
            value, unit = duration_min, "min"
        else:
            value, unit = duration_min, "min"

    if value is None:
        if habit and habit["kind"] == "avoidance":
            value, unit = 1.0, habit["unit"]
        elif habit:
            value, unit = 1.0 if habit["unit"] == "times" else habit["target_value"], habit["unit"]
        else:
            value, unit = 1.0, "times"

    if habit and habit["slug"] in ("running", "cycling", "walking") and unit == "km":
        distance_km = value

    pace_min_km: float | None = None
    if distance_km and distance_km > 0 and duration_min and duration_min > 0:
        pace_min_km = round(duration_min / distance_km, 2)

    hrv_ms: float | None = None
    if habit and habit["slug"] == "hrv":
        hrv_ms = value

    suggested_name = habit["name"] if habit else _suggest_habit_name(work)

    return {
        "raw_phrase": raw,
        "habit_id": habit["id"] if habit else None,
        "habit_slug": habit["slug"] if habit else None,
        "habit_name": suggested_name,
        "habit_color": habit["color"] if habit else COLOR_PALETTE[abs(hash(suggested_name)) % len(COLOR_PALETTE)],
        "habit_icon": habit["icon"] if habit else "sparkles",
        "habit_category": habit["category"] if habit else "Custom",
        "is_new_habit": habit is None,
        "confidence": confidence if habit else 0.45,
        "matched_term": matched_term,
        "value": round(float(value), 2),
        "unit": unit,
        "duration_min": round(float(duration_min), 1) if duration_min is not None else None,
        "distance_km": round(float(distance_km), 2) if distance_km is not None else None,
        "pace_min_km": pace_min_km,
        "calories": round(float(calories), 0) if calories is not None else None,
        "avg_hr": round(float(avg_hr), 0) if avg_hr is not None else None,
        "hrv_ms": round(float(hrv_ms), 0) if hrv_ms is not None else None,
        "elevation_m": round(float(elevation_m), 0) if elevation_m is not None else None,
        "rpe": rpe,
        "mood": mood,
        "energy": energy,
        "tags": tags,
        "logged_at": dt.strftime("%Y-%m-%dT%H:%M:%S"),
        "logged_date": dt.strftime("%Y-%m-%d"),
    }


def parse_phrase(conn: sqlite3.Connection, phrase: str, now: datetime | None = None) -> list[dict[str, Any]]:
    text = (phrase or "").strip()
    if not text:
        return []
    habits = load_habits(conn)
    base_dt = now or datetime.now()

    # Check if the whole phrase has a trailing date/mood applying to all sub-clauses
    parts = [p.strip() for p in SPLIT_RE.split(text) if p.strip()]
    results: list[dict[str, Any]] = []
    inherited_dt: datetime | None = None

    for part in parts:
        parsed = _parse_single_clause(part, habits, inherited_dt or base_dt)
        if parsed:
            # Propagate explicit date from first clause if subsequent clauses have no date words
            if inherited_dt is None and parsed["logged_date"] != base_dt.strftime("%Y-%m-%d"):
                inherited_dt = datetime.fromisoformat(parsed["logged_at"])
            results.append(parsed)
    return results


def ensure_habit_for_parsed(conn: sqlite3.Connection, parsed: dict[str, Any]) -> int:
    if parsed.get("habit_id"):
        return int(parsed["habit_id"])
    name = (parsed.get("habit_name") or "Custom Activity").strip()
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "custom"
    row = conn.execute("SELECT id FROM habits WHERE slug = ?", (slug,)).fetchone()
    if row:
        return int(row[0])
    synonyms = list({name.lower(), slug.replace("_", " ")})
    ts = datetime.utcnow().replace(microsecond=0).isoformat() + "+00:00"
    cur = conn.execute(
        """
        INSERT INTO habits
        (slug, name, category, icon, color, unit, target_value, target_period, frequency_per_week, kind, synonyms_json, archived, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'daily', 5, 'positive', ?, 0, ?)
        """,
        (
            slug,
            name,
            parsed.get("habit_category") or "Custom",
            parsed.get("habit_icon") or "sparkles",
            parsed.get("habit_color") or "#5A8A62",
            parsed.get("unit") or "times",
            max(1.0, float(parsed.get("value") or 1.0)),
            json.dumps(synonyms),
            ts,
        ),
    )
    return int(cur.lastrowid)


def commit_phrase(
    conn: sqlite3.Connection,
    phrase: str,
    source: str = "manual",
    external_id: str | None = None,
    auto_create: bool = True,
) -> list[dict[str, Any]]:
    items = parse_phrase(conn, phrase)
    created: list[dict[str, Any]] = []
    ts = datetime.utcnow().replace(microsecond=0).isoformat() + "+00:00"
    for idx, item in enumerate(items):
        if item["is_new_habit"] and not auto_create:
            continue
        habit_id = ensure_habit_for_parsed(conn, item)
        ext = f"{external_id}_{idx}" if (external_id and len(items) > 1) else external_id
        cur = conn.execute(
            """
            INSERT INTO logs (
                habit_id, raw_phrase, value, unit, duration_min, distance_km,
                calories, avg_hr, hrv_ms, elevation_m, rpe, mood, energy,
                notes, tags_json, logged_at, logged_date, source, external_id, meta_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                habit_id,
                item["raw_phrase"],
                item["value"],
                item["unit"],
                item["duration_min"],
                item["distance_km"],
                item["calories"],
                item["avg_hr"],
                item["hrv_ms"],
                item["elevation_m"],
                item["rpe"],
                item["mood"],
                item["energy"],
                "",
                json.dumps(item["tags"]),
                item["logged_at"],
                item["logged_date"],
                source,
                ext,
                json.dumps({"pace_min_km": item.get("pace_min_km"), "matched_term": item.get("matched_term")}),
                ts,
            ),
        )
        item["id"] = int(cur.lastrowid)
        item["habit_id"] = habit_id
        item["source"] = source
        created.append(item)
    return created
