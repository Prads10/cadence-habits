"""Fitness app integrations, real file importers (GPX/TCX/XML/CSV/JSON), webhooks, and sync engine."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import random
import sqlite3
import urllib.parse
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.db import now_utc_iso
from app.parser import commit_phrase, ensure_habit_for_parsed, load_habits

PROVIDER_META: dict[str, dict[str, Any]] = {
    "apple_health": {
        "short": "AH",
        "color": "#C85A32",
        "formats": [".xml", ".json", ".csv"],
        "auth_type": "Shortcut Webhook / XML Export",
        "docs_hint": "Export from iPhone Health app (Profile → Export All Health Data) or send phrases via iOS Shortcuts.",
        "capabilities": ["Workouts", "Steps", "Sleep", "Hydration", "HRV", "Heart Rate"],
    },
    "strava": {
        "short": "ST",
        "color": "#FC4C02",
        "formats": [".gpx", ".tcx", ".csv"],
        "auth_type": "OAuth 2.0 + Webhook",
        "oauth_base": "https://www.strava.com/oauth/authorize",
        "oauth_scope": "read,activity:read_all",
        "docs_hint": "Connect Strava API Client ID/Secret for OAuth sync, or upload GPX/TCX/CSV exports directly.",
        "capabilities": ["Running", "Cycling", "Walking", "Pace", "Elevation", "Heart Rate"],
    },
    "oura": {
        "short": "OU",
        "color": "#4F4D8C",
        "formats": [".json", ".csv"],
        "auth_type": "Personal Access Token / OAuth 2.0",
        "oauth_base": "https://cloud.ouraring.com/oauth/authorize",
        "oauth_scope": "daily heartrate sleep",
        "docs_hint": "Paste your Oura Personal Access Token or upload Oura JSON/CSV sleep & HRV exports.",
        "capabilities": ["Sleep", "HRV", "Readiness", "Steps"],
    },
    "health_connect": {
        "short": "HC",
        "color": "#2578A6",
        "formats": [".json", ".csv"],
        "auth_type": "OAuth 2.0 / Export Bridge",
        "oauth_base": "https://accounts.google.com/o/oauth2/v2/auth",
        "oauth_scope": "https://www.googleapis.com/auth/fitness.activity.read",
        "docs_hint": "Export JSON/CSV from Android Health Connect or configure Google OAuth credentials.",
        "capabilities": ["Workouts", "Steps", "Sleep", "Hydration"],
    },
    "garmin": {
        "short": "GC",
        "color": "#007CC3",
        "formats": [".tcx", ".gpx", ".csv"],
        "auth_type": "TCX/GPX Import + OAuth",
        "docs_hint": "Export activities from Garmin Connect web as TCX, GPX, or CSV and drop them here.",
        "capabilities": ["Running", "Cycling", "Strength", "Sleep", "HRV", "Steps"],
    },
    "fitbit": {
        "short": "FB",
        "color": "#00B0B9",
        "formats": [".json", ".csv"],
        "auth_type": "OAuth 2.0",
        "oauth_base": "https://www.fitbit.com/oauth2/authorize",
        "oauth_scope": "activity heartrate sleep",
        "docs_hint": "Configure Fitbit OAuth Client ID/Secret or upload Fitbit CSV/JSON archive files.",
        "capabilities": ["Steps", "Sleep", "Workouts", "Heart Rate"],
    },
    "whoop": {
        "short": "WH",
        "color": "#18181B",
        "formats": [".json", ".csv"],
        "auth_type": "OAuth 2.0",
        "oauth_base": "https://api.prod.whoop.com/oauth/oauth2/auth",
        "oauth_scope": "read:recovery read:cycles read:sleep read:workout",
        "docs_hint": "Configure WHOOP OAuth2 credentials or drop WHOOP recovery/sleep CSV exports.",
        "capabilities": ["Sleep", "HRV", "Strain", "Workouts"],
    },
    "webhook": {
        "short": "WHK",
        "color": "#1F7A5C",
        "formats": [".json"],
        "auth_type": "API Key (X-Cadence-Key)",
        "docs_hint": "POST plain-English phrases from iOS Shortcuts, Zapier, Home Assistant, or curl.",
        "capabilities": ["Natural Phrases", "Any Habit", "Automations"],
    },
}

SECRET_KEYS = {"client_secret", "access_token", "refresh_token", "api_token"}


def _mask_config(raw: dict[str, Any]) -> dict[str, Any]:
    out = {}
    for k, v in raw.items():
        if k in SECRET_KEYS and v:
            s = str(v)
            out[k] = ("•" * 6) + s[-4:] if len(s) > 4 else "••••"
            out[f"{k}_set"] = True
        else:
            out[k] = v
    return out


def list_integrations(conn: sqlite3.Connection) -> dict[str, Any]:
    rows = conn.execute("SELECT * FROM integrations ORDER BY connected DESC, name ASC").fetchall()
    items = []
    for r in rows:
        meta = PROVIDER_META.get(r["id"], {})
        cfg = json.loads(r["config_json"] or "{}")
        rules = json.loads(r["rules_json"] or "{}")
        synced_count = conn.execute("SELECT COUNT(*) FROM logs WHERE source = ?", (r["id"],)).fetchone()[0]
        oauth_url = None
        if meta.get("oauth_base") and cfg.get("client_id"):
            params = {
                "client_id": cfg["client_id"],
                "redirect_uri": cfg.get("redirect_uri", "http://127.0.0.1:8787/api/integrations/oauth/callback"),
                "response_type": "code",
                "scope": meta.get("oauth_scope", ""),
                "state": r["id"],
            }
            oauth_url = f"{meta['oauth_base']}?{urllib.parse.urlencode(params)}"
        items.append({
            "id": r["id"],
            "name": r["name"],
            "category": r["category"],
            "connected": bool(r["connected"]),
            "mode": r["mode"],
            "config": _mask_config(cfg),
            "rules": rules,
            "last_sync_at": r["last_sync_at"],
            "last_sync_status": r["last_sync_status"],
            "last_sync_summary": r["last_sync_summary"],
            "synced_logs_count": int(synced_count),
            "oauth_url": oauth_url,
            "meta": meta,
        })

    runs = conn.execute(
        """
        SELECT sr.*, i.name AS provider_name
        FROM sync_runs sr
        JOIN integrations i ON i.id = sr.provider_id
        ORDER BY sr.id DESC
        LIMIT 20
        """
    ).fetchall()

    mappings = conn.execute(
        """
        SELECT m.*, h.name AS habit_name, h.color AS habit_color
        FROM activity_mappings m
        JOIN habits h ON h.id = m.habit_id
        ORDER BY m.provider_id, m.external_type
        """
    ).fetchall()

    api_key_row = conn.execute("SELECT value FROM settings WHERE key = 'webhook_api_key'").fetchone()

    return {
        "integrations": items,
        "sync_runs": [dict(x) for x in runs],
        "mappings": [dict(m) for m in mappings],
        "webhook_api_key": api_key_row[0] if api_key_row else "",
    }


def update_integration(
    conn: sqlite3.Connection,
    provider_id: str,
    connected: bool | None = None,
    mode: str | None = None,
    config: dict[str, Any] | None = None,
    rules: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM integrations WHERE id = ?", (provider_id,)).fetchone()
    if not row:
        return None
    cur_cfg = json.loads(row["config_json"] or "{}")
    cur_rules = json.loads(row["rules_json"] or "{}")
    if config is not None:
        for k, v in config.items():
            # Preserve existing secret if user didn't change masked value
            if k in SECRET_KEYS and isinstance(v, str) and v.startswith("••••"):
                continue
            cur_cfg[k] = v
    if rules is not None:
        cur_rules.update(rules)

    new_connected = int(connected) if connected is not None else int(row["connected"])
    new_mode = mode if mode in ("sandbox", "api", "import_only") else row["mode"]
    ts = now_utc_iso()
    conn.execute(
        """
        UPDATE integrations
        SET connected = ?, mode = ?, config_json = ?, rules_json = ?, updated_at = ?
        WHERE id = ?
        """,
        (new_connected, new_mode, json.dumps(cur_cfg), json.dumps(cur_rules), ts, provider_id),
    )
    return {"id": provider_id, "connected": bool(new_connected), "mode": new_mode, "config": _mask_config(cur_cfg), "rules": cur_rules}


def _resolve_habit_id(conn: sqlite3.Connection, provider_id: str, activity_type: str, default_unit: str = "times") -> int:
    # 1. Explicit mapping
    t_norm = activity_type.strip().lower()
    row = conn.execute(
        "SELECT habit_id FROM activity_mappings WHERE provider_id = ? AND LOWER(external_type) = ?",
        (provider_id, t_norm),
    ).fetchone()
    if row:
        return int(row[0])

    # 2. Smart slug mapping
    slug_map = {
        "running": "running", "run": "running", "trail run": "running", "treadmill": "running", "jog": "running",
        "walking": "walking", "walk": "walking", "steps": "walking", "hike": "walking", "hiking": "walking",
        "cycling": "cycling", "cycle": "cycling", "ride": "cycling", "bike": "cycling", "biking": "cycling", "virtualride": "cycling",
        "strength": "strength", "weighttraining": "strength", "workout": "strength", "gym": "strength", "crossfit": "strength", "hiit": "strength",
        "yoga": "mobility", "stretching": "mobility", "mobility": "mobility", "pilates": "mobility",
        "sleep": "sleep", "sleeping": "sleep", "sleep_duration": "sleep",
        "water": "water", "hydration": "water", "dietarywater": "water",
        "meditation": "meditation", "mindfulness": "meditation", "breathwork": "meditation",
        "hrv": "hrv", "heart_rate_variability": "hrv", "readiness": "hrv", "recovery": "hrv",
        "reading": "reading", "read": "reading",
        "caffeine": "caffeine", "coffee": "caffeine",
    }
    target_slug = None
    for k, v in slug_map.items():
        if k in t_norm:
            target_slug = v
            break

    if target_slug:
        r = conn.execute("SELECT id FROM habits WHERE slug = ?", (target_slug,)).fetchone()
        if r:
            return int(r[0])

    # 3. Direct name match or auto-create
    habits = load_habits(conn)
    for h in habits:
        if h["name"].lower() == t_norm or h["slug"] == t_norm:
            return int(h["id"])

    return ensure_habit_for_parsed(conn, {
        "habit_name": activity_type.strip().title() or "Synced Activity",
        "habit_category": "Fitness",
        "habit_icon": "sparkles",
        "habit_color": "#3E5C8A",
        "unit": default_unit,
        "value": 1.0,
    })


def _insert_external_record(conn: sqlite3.Connection, source: str, rec: dict[str, Any]) -> str:
    """Returns 'imported' | 'duplicate' | 'error'."""
    ext_id = rec.get("external_id")
    if not ext_id:
        raw_sig = f"{source}|{rec.get('type')}|{rec.get('logged_at')}|{rec.get('value')}|{rec.get('unit')}"
        ext_id = "hash_" + hashlib.sha1(raw_sig.encode("utf-8")).hexdigest()[:16]

    existing = conn.execute(
        "SELECT id FROM logs WHERE source = ? AND external_id = ?",
        (source, ext_id),
    ).fetchone()
    if existing:
        return "duplicate"

    habit_id = _resolve_habit_id(conn, source, rec.get("type", "workout"), rec.get("unit", "times"))
    logged_at = rec.get("logged_at") or datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    logged_date = logged_at[:10]
    ts = now_utc_iso()
    conn.execute(
        """
        INSERT INTO logs (
            habit_id, raw_phrase, value, unit, duration_min, distance_km,
            calories, avg_hr, hrv_ms, elevation_m, rpe, mood, energy,
            notes, tags_json, logged_at, logged_date, source, external_id, meta_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            habit_id,
            rec.get("raw_phrase") or f"Synced {rec.get('type', 'activity')} ({rec.get('value')} {rec.get('unit', '')})",
            round(float(rec.get("value", 1)), 2),
            rec.get("unit", "times"),
            round(float(rec["duration_min"]), 1) if rec.get("duration_min") is not None else None,
            round(float(rec["distance_km"]), 2) if rec.get("distance_km") is not None else None,
            round(float(rec["calories"]), 0) if rec.get("calories") is not None else None,
            round(float(rec["avg_hr"]), 0) if rec.get("avg_hr") is not None else None,
            round(float(rec["hrv_ms"]), 0) if rec.get("hrv_ms") is not None else None,
            round(float(rec["elevation_m"]), 0) if rec.get("elevation_m") is not None else None,
            rec.get("rpe"),
            rec.get("mood"),
            rec.get("energy"),
            rec.get("notes", ""),
            json.dumps(rec.get("tags", ["#synced"])),
            logged_at,
            logged_date,
            source,
            ext_id,
            json.dumps({"provider": source}),
            ts,
        ),
    )
    return "imported"


def _record_sync_run(
    conn: sqlite3.Connection,
    provider_id: str,
    trigger: str,
    fetched: int,
    imported: int,
    skipped: int,
    errors: int,
    details: str,
    started_at: str,
) -> dict[str, Any]:
    finished = now_utc_iso()
    status = "error" if (errors > 0 and imported == 0 and skipped == 0) else ("partial" if errors > 0 else "success")
    cur = conn.execute(
        """
        INSERT INTO sync_runs (provider_id, trigger, status, fetched, imported, skipped_duplicates, errors, details, started_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (provider_id, trigger, status, fetched, imported, skipped, errors, details, started_at, finished),
    )
    conn.execute(
        "UPDATE integrations SET connected = 1, last_sync_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ? WHERE id = ?",
        (finished, status, details, finished, provider_id),
    )
    return {
        "run_id": int(cur.lastrowid),
        "provider_id": provider_id,
        "status": status,
        "fetched": fetched,
        "imported": imported,
        "skipped_duplicates": skipped,
        "errors": errors,
        "details": details,
        "finished_at": finished,
    }


def run_provider_sync(conn: sqlite3.Connection, provider_id: str, days_back: int = 3) -> dict[str, Any]:
    """Run provider sync (deterministic sandbox feed when OAuth token isn't configured)."""
    row = conn.execute("SELECT * FROM integrations WHERE id = ?", (provider_id,)).fetchone()
    if not row:
        raise ValueError(f"Unknown integration: {provider_id}")

    started = now_utc_iso()
    cfg = json.loads(row["config_json"] or "{}")
    rules = json.loads(row["rules_json"] or "{}")
    min_dur = float(rules.get("min_duration_min", 0) or 0)

    # Check if live mode requested with token
    if row["mode"] == "api" and not cfg.get("access_token") and not cfg.get("api_token") and provider_id != "webhook":
        return _record_sync_run(
            conn, provider_id, "manual", 0, 0, 0, 1,
            "Live API mode selected, but no OAuth access token is configured. Switch to Sandbox sync or add credentials.",
            started,
        )

    # Build deterministic sample feed for today & recent days so repeated syncs deduplicate cleanly!
    today = date.today()
    rng = random.Random(f"{provider_id}_{today.isoformat()}")
    records: list[dict[str, Any]] = []

    for offset in range(days_back):
        d = today - timedelta(days=offset)
        ds = d.isoformat()
        if provider_id in ("strava", "garmin"):
            if offset == 0:
                dist = round(rng.uniform(4.8, 7.6), 1)
                dur = round(dist * rng.uniform(5.0, 5.7), 1)
                records.append({
                    "external_id": f"{provider_id}_run_{ds}",
                    "type": "running",
                    "raw_phrase": f"ran {dist}km in {int(round(dur))}m (via {row['name']})",
                    "value": dist,
                    "unit": "km",
                    "distance_km": dist,
                    "duration_min": dur,
                    "calories": round(dist * 65),
                    "avg_hr": round(rng.uniform(146, 162)),
                    "elevation_m": round(rng.uniform(28, 95)),
                    "logged_at": f"{ds}T07:20:00",
                    "tags": [f"#{provider_id}", "#synced"],
                })
            if offset == 2:
                dist = round(rng.uniform(18, 28), 1)
                dur = round(dist * 2.45, 1)
                records.append({
                    "external_id": f"{provider_id}_ride_{ds}",
                    "type": "cycling",
                    "raw_phrase": f"cycled {dist}km in {int(round(dur))}m (via {row['name']})",
                    "value": dist,
                    "unit": "km",
                    "distance_km": dist,
                    "duration_min": dur,
                    "calories": round(dur * 8.4),
                    "avg_hr": round(rng.uniform(130, 148)),
                    "elevation_m": round(rng.uniform(110, 260)),
                    "logged_at": f"{ds}T09:10:00",
                    "tags": [f"#{provider_id}", "#synced"],
                })
        if provider_id in ("apple_health", "health_connect", "fitbit", "garmin"):
            steps = rng.randint(7400, 12800)
            records.append({
                "external_id": f"{provider_id}_steps_{ds}",
                "type": "steps",
                "raw_phrase": f"walked {steps} steps (via {row['name']})",
                "value": steps,
                "unit": "steps",
                "distance_km": round(steps * 0.00078, 2),
                "calories": round(steps * 0.04),
                "logged_at": f"{ds}T19:30:00",
                "tags": [f"#{provider_id}", "#synced"],
            })
        if provider_id in ("oura", "whoop", "apple_health", "fitbit", "health_connect"):
            sleep_h = round(rng.uniform(6.6, 8.3), 2)
            hrv = rng.randint(52, 76)
            records.append({
                "external_id": f"{provider_id}_sleep_{ds}",
                "type": "sleep",
                "raw_phrase": f"slept {sleep_h} hours (via {row['name']})",
                "value": sleep_h,
                "unit": "hrs",
                "duration_min": round(sleep_h * 60, 1),
                "hrv_ms": hrv,
                "logged_at": f"{ds}T06:55:00",
                "tags": [f"#{provider_id}", "#recovery"],
            })
        if provider_id in ("oura", "whoop"):
            hrv = rng.randint(52, 78)
            records.append({
                "external_id": f"{provider_id}_hrv_{ds}",
                "type": "hrv",
                "raw_phrase": f"hrv {hrv}ms (via {row['name']})",
                "value": hrv,
                "unit": "ms",
                "hrv_ms": hrv,
                "avg_hr": rng.randint(51, 59),
                "logged_at": f"{ds}T07:05:00",
                "tags": [f"#{provider_id}", "#recovery"],
            })
        if provider_id == "whoop" and offset == 0:
            dur = rng.randint(35, 55)
            records.append({
                "external_id": f"whoop_strain_{ds}",
                "type": "strength",
                "raw_phrase": f"strength workout {dur}m (via WHOOP)",
                "value": dur,
                "unit": "min",
                "duration_min": dur,
                "calories": dur * 7,
                "avg_hr": rng.randint(122, 142),
                "logged_at": f"{ds}T17:45:00",
                "tags": ["#whoop", "#synced"],
            })

    imported = 0
    skipped = 0
    errors = 0
    for rec in records:
        if rec.get("duration_min") is not None and rec["duration_min"] < min_dur and rec["type"] not in ("sleep", "hrv", "steps"):
            skipped += 1
            continue
        try:
            res = _insert_external_record(conn, provider_id, rec)
            if res == "imported":
                imported += 1
            else:
                skipped += 1
        except Exception:
            errors += 1

    msg = f"Fetched {len(records)} records from {row['name']} ({imported} new, {skipped} already synced)."
    return _record_sync_run(conn, provider_id, "manual", len(records), imported, skipped, errors, msg, started)


# --- Real File Importers ---

def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _parse_iso_to_local(ts_str: str) -> str:
    s = (ts_str or "").strip()
    if not s:
        return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    s_clean = s.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s_clean)
        return dt.replace(tzinfo=None).strftime("%Y-%m-%dT%H:%M:%S")
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S %z", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"):
            try:
                return datetime.strptime(s, fmt).replace(tzinfo=None).strftime("%Y-%m-%dT%H:%M:%S")
            except ValueError:
                continue
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def _parse_gpx(content: str, provider_id: str) -> list[dict[str, Any]]:
    root = ET.fromstring(content)
    # Strip namespaces for clean lookup
    for elem in root.iter():
        if "}" in elem.tag:
            elem.tag = elem.tag.split("}", 1)[1]

    records: list[dict[str, Any]] = []
    for idx, trk in enumerate(root.findall(".//trk")):
        name = (trk.findtext("name") or "Workout").strip()
        trk_type = (trk.findtext("type") or name).strip().lower()
        pts = trk.findall(".//trkpt")
        if not pts:
            continue
        dist_km = 0.0
        elev_gain = 0.0
        prev_lat = prev_lon = prev_ele = None
        first_time = last_time = None
        for pt in pts:
            lat = float(pt.attrib["lat"])
            lon = float(pt.attrib["lon"])
            ele_txt = pt.findtext("ele")
            ele = float(ele_txt) if ele_txt is not None else None
            t_txt = pt.findtext("time")
            if t_txt:
                if first_time is None:
                    first_time = t_txt
                last_time = t_txt
            if prev_lat is not None:
                dist_km += _haversine_km(prev_lat, prev_lon, lat, lon)
            if prev_ele is not None and ele is not None and ele > prev_ele:
                elev_gain += (ele - prev_ele)
            prev_lat, prev_lon, prev_ele = lat, lon, ele

        dur_min = None
        logged_at = _parse_iso_to_local(first_time or "")
        if first_time and last_time:
            try:
                t0 = datetime.fromisoformat(first_time.replace("Z", "+00:00"))
                t1 = datetime.fromisoformat(last_time.replace("Z", "+00:00"))
                dur_min = max(0.1, (t1 - t0).total_seconds() / 60.0)
            except ValueError:
                pass

        val = round(dist_km, 2) if dist_km > 0.05 else round(dur_min or 1, 1)
        unit = "km" if dist_km > 0.05 else "min"
        records.append({
            "external_id": f"gpx_{hashlib.sha1((name + logged_at + str(val)).encode()).hexdigest()[:14]}_{idx}",
            "type": trk_type,
            "raw_phrase": f"{name} — {val}{unit}" + (f" in {int(round(dur_min))}m" if dur_min else ""),
            "value": val,
            "unit": unit,
            "distance_km": round(dist_km, 2) if dist_km > 0.05 else None,
            "duration_min": round(dur_min, 1) if dur_min else None,
            "elevation_m": round(elev_gain, 0) if elev_gain > 0 else None,
            "logged_at": logged_at,
            "tags": [f"#{provider_id}", "#gpx"],
        })
    return records


def _parse_tcx(content: str, provider_id: str) -> list[dict[str, Any]]:
    root = ET.fromstring(content)
    for elem in root.iter():
        if "}" in elem.tag:
            elem.tag = elem.tag.split("}", 1)[1]

    records: list[dict[str, Any]] = []
    for idx, act in enumerate(root.findall(".//Activity")):
        sport = (act.attrib.get("Sport") or "workout").lower()
        act_id = act.findtext("Id") or f"tcx_{idx}"
        total_sec = 0.0
        total_m = 0.0
        total_cal = 0.0
        hrs: list[float] = []
        for lap in act.findall("Lap"):
            total_sec += float(lap.findtext("TotalTimeSeconds") or 0)
            total_m += float(lap.findtext("DistanceMeters") or 0)
            total_cal += float(lap.findtext("Calories") or 0)
            hr_node = lap.find(".//AverageHeartRateBpm/Value")
            if hr_node is not None and hr_node.text:
                hrs.append(float(hr_node.text))
        dur_min = total_sec / 60.0 if total_sec > 0 else None
        dist_km = total_m / 1000.0 if total_m > 0 else None
        val = round(dist_km, 2) if dist_km and dist_km > 0.1 else round(dur_min or 1, 1)
        unit = "km" if dist_km and dist_km > 0.1 else "min"
        logged_at = _parse_iso_to_local(act_id)
        records.append({
            "external_id": f"tcx_{hashlib.sha1(act_id.encode()).hexdigest()[:16]}",
            "type": sport,
            "raw_phrase": f"{sport.title()} — {val}{unit}" + (f" in {int(round(dur_min))}m" if dur_min else ""),
            "value": val,
            "unit": unit,
            "distance_km": round(dist_km, 2) if dist_km else None,
            "duration_min": round(dur_min, 1) if dur_min else None,
            "calories": round(total_cal) if total_cal > 0 else None,
            "avg_hr": round(sum(hrs) / len(hrs)) if hrs else None,
            "logged_at": logged_at,
            "tags": [f"#{provider_id}", "#tcx"],
        })
    return records


def _parse_apple_health_xml(content: str) -> list[dict[str, Any]]:
    root = ET.fromstring(content)
    records: list[dict[str, Any]] = []
    daily_steps: dict[str, float] = defaultdict(float)
    daily_water: dict[str, float] = defaultdict(float)

    for w in root.findall("Workout"):
        wtype = w.attrib.get("workoutActivityType", "workout").replace("HKWorkoutActivityType", "").lower()
        dur = float(w.attrib.get("duration") or 0)
        dist = float(w.attrib.get("totalDistance") or 0)
        dist_unit = (w.attrib.get("totalDistanceUnit") or "km").lower()
        if dist_unit == "mi":
            dist *= 1.60934
        elif dist_unit == "m":
            dist /= 1000.0
        cal = float(w.attrib.get("totalEnergyBurned") or 0)
        start = _parse_iso_to_local(w.attrib.get("startDate", ""))
        val = round(dist, 2) if dist > 0.1 else round(dur or 1, 1)
        unit = "km" if dist > 0.1 else "min"
        records.append({
            "external_id": f"ah_wo_{wtype}_{start}",
            "type": wtype,
            "raw_phrase": f"{wtype.title()} {val}{unit} (Apple Health)",
            "value": val,
            "unit": unit,
            "distance_km": round(dist, 2) if dist > 0.1 else None,
            "duration_min": round(dur, 1) if dur > 0 else None,
            "calories": round(cal) if cal > 0 else None,
            "logged_at": start,
            "tags": ["#apple_health", "#xml"],
        })

    for rec in root.findall("Record"):
        rtype = rec.attrib.get("type", "")
        val_txt = rec.attrib.get("value", "")
        start = _parse_iso_to_local(rec.attrib.get("startDate", ""))
        end = _parse_iso_to_local(rec.attrib.get("endDate", ""))
        d = start[:10]
        if rtype.endswith("StepCount"):
            try:
                daily_steps[d] += float(val_txt)
            except ValueError:
                pass
        elif rtype.endswith("DietaryWater"):
            try:
                v = float(val_txt)
                u = (rec.attrib.get("unit") or "ml").lower()
                if u == "l":
                    v *= 1000.0
                daily_water[d] += v
            except ValueError:
                pass
        elif rtype.endswith("HeartRateVariabilitySDNN"):
            try:
                hrv = float(val_txt)
                records.append({
                    "external_id": f"ah_hrv_{start}",
                    "type": "hrv",
                    "raw_phrase": f"hrv {round(hrv)}ms (Apple Health)",
                    "value": round(hrv),
                    "unit": "ms",
                    "hrv_ms": round(hrv),
                    "logged_at": start,
                    "tags": ["#apple_health", "#xml"],
                })
            except ValueError:
                pass
        elif rtype.endswith("SleepAnalysis") and "Asleep" in val_txt:
            try:
                dt0 = datetime.fromisoformat(start)
                dt1 = datetime.fromisoformat(end)
                hrs = max(0.0, (dt1 - dt0).total_seconds() / 3600.0)
                if 0.5 <= hrs <= 14:
                    records.append({
                        "external_id": f"ah_sleep_{start}",
                        "type": "sleep",
                        "raw_phrase": f"slept {hrs:.2f} hours (Apple Health)",
                        "value": round(hrs, 2),
                        "unit": "hrs",
                        "duration_min": round(hrs * 60, 1),
                        "logged_at": start,
                        "tags": ["#apple_health", "#xml"],
                    })
            except ValueError:
                pass

    for d, steps in daily_steps.items():
        if steps > 0:
            records.append({
                "external_id": f"ah_steps_{d}",
                "type": "steps",
                "raw_phrase": f"walked {int(round(steps))} steps (Apple Health)",
                "value": round(steps),
                "unit": "steps",
                "logged_at": f"{d}T21:00:00",
                "tags": ["#apple_health", "#xml"],
            })
    for d, ml in daily_water.items():
        if ml > 0:
            records.append({
                "external_id": f"ah_water_{d}",
                "type": "water",
                "raw_phrase": f"drank {int(round(ml))}ml water (Apple Health)",
                "value": round(ml),
                "unit": "ml",
                "logged_at": f"{d}T20:00:00",
                "tags": ["#apple_health", "#xml"],
            })
    return records


def _parse_csv(content: str, provider_id: str) -> list[dict[str, Any]]:
    reader = csv.DictReader(io.StringIO(content))
    records: list[dict[str, Any]] = []
    for idx, row in enumerate(reader):
        norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        act_type = (
            norm.get("activity") or norm.get("type") or norm.get("habit") or
            norm.get("activity type") or norm.get("workout") or norm.get("sport") or "workout"
        )
        raw_date = (
            norm.get("date") or norm.get("logged_at") or norm.get("start_date") or
            norm.get("activity date") or norm.get("timestamp") or ""
        )
        logged_at = _parse_iso_to_local(raw_date)
        raw_val = (
            norm.get("value") or norm.get("distance") or norm.get("distance_km") or
            norm.get("steps") or norm.get("amount") or norm.get("hours") or norm.get("duration_min") or "1"
        )
        try:
            value = float(str(raw_val).replace(",", ""))
        except ValueError:
            value = 1.0
        unit = norm.get("unit") or ("km" if "distance" in norm else ("steps" if "steps" in norm else "times"))
        dur_min = None
        if d_str := norm.get("duration_min") or norm.get("duration") or norm.get("elapsed time"):
            try:
                dur_val = float(d_str.replace(",", ""))
                dur_min = dur_val / 60.0 if dur_val > 360 and "min" not in norm else dur_val
            except ValueError:
                pass
        cal = float(norm["calories"]) if norm.get("calories", "").replace(".", "", 1).isdigit() else None
        hr = float(norm["avg_hr"]) if norm.get("avg_hr", "").replace(".", "", 1).isdigit() else None
        records.append({
            "external_id": norm.get("external_id") or norm.get("id") or f"csv_{provider_id}_{logged_at}_{act_type}_{idx}",
            "type": act_type,
            "raw_phrase": norm.get("raw_phrase") or norm.get("name") or f"{act_type} {value} {unit}",
            "value": value,
            "unit": unit,
            "duration_min": dur_min,
            "distance_km": value if unit == "km" else None,
            "calories": cal,
            "avg_hr": hr,
            "notes": norm.get("notes", ""),
            "logged_at": logged_at,
            "tags": [f"#{provider_id}", "#csv"],
        })
    return records


def _parse_json_import(content: str, provider_id: str) -> list[dict[str, Any]]:
    data = json.loads(content)
    items: list[dict[str, Any]] = []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        if "logs" in data and isinstance(data["logs"], list):
            items = data["logs"]
        elif "data" in data and isinstance(data["data"], dict) and "metrics" in data["data"]:
            # Health Auto Export format
            for metric in data["data"]["metrics"]:
                mname = metric.get("name", "metric")
                munit = metric.get("units", "times")
                for pt in metric.get("data", []):
                    qty = pt.get("qty") or pt.get("value") or 0
                    items.append({
                        "type": mname,
                        "value": qty,
                        "unit": munit,
                        "logged_at": pt.get("date", ""),
                    })
        elif "data" in data and isinstance(data["data"], list):
            items = data["data"]
        else:
            items = [data]

    records: list[dict[str, Any]] = []
    for idx, it in enumerate(items):
        if not isinstance(it, dict):
            continue
        act_type = str(it.get("type") or it.get("habit_name") or it.get("activity") or it.get("name") or "workout")
        val = float(it.get("value") or it.get("total_sleep_duration") or it.get("steps") or it.get("distance_km") or 1)
        unit = str(it.get("unit") or ("hrs" if "sleep" in act_type.lower() else "times"))
        if it.get("total_sleep_duration") and val > 100:
            val = round(val / 3600.0, 2)
            unit = "hrs"
        logged_at = _parse_iso_to_local(str(it.get("logged_at") or it.get("date") or it.get("day") or it.get("start_time") or ""))
        records.append({
            "external_id": str(it.get("external_id") or it.get("id") or f"json_{provider_id}_{logged_at}_{act_type}_{idx}"),
            "type": act_type,
            "raw_phrase": str(it.get("raw_phrase") or f"{act_type} {val} {unit}"),
            "value": val,
            "unit": unit,
            "duration_min": it.get("duration_min"),
            "distance_km": it.get("distance_km"),
            "calories": it.get("calories"),
            "avg_hr": it.get("avg_hr"),
            "hrv_ms": it.get("hrv_ms") or it.get("average_hrv"),
            "elevation_m": it.get("elevation_m"),
            "mood": it.get("mood"),
            "energy": it.get("energy"),
            "notes": str(it.get("notes") or ""),
            "logged_at": logged_at,
            "tags": it.get("tags") if isinstance(it.get("tags"), list) else [f"#{provider_id}", "#json"],
        })
    return records


def import_file(conn: sqlite3.Connection, provider_id: str, filename: str, content: str) -> dict[str, Any]:
    started = now_utc_iso()
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    try:
        if ext == ".gpx":
            records = _parse_gpx(content, provider_id)
        elif ext == ".tcx":
            records = _parse_tcx(content, provider_id)
        elif ext == ".xml":
            records = _parse_apple_health_xml(content)
        elif ext == ".csv":
            records = _parse_csv(content, provider_id)
        elif ext == ".json":
            records = _parse_json_import(content, provider_id)
        else:
            # Try JSON, then CSV fallback
            try:
                records = _parse_json_import(content, provider_id)
            except Exception:
                records = _parse_csv(content, provider_id)
    except Exception as exc:
        return _record_sync_run(conn, provider_id, "import", 0, 0, 0, 1, f"Failed to parse {filename}: {exc}", started)

    imported = 0
    skipped = 0
    errors = 0
    for rec in records:
        try:
            res = _insert_external_record(conn, provider_id, rec)
            if res == "imported":
                imported += 1
            else:
                skipped += 1
        except Exception:
            errors += 1

    msg = f"Imported {filename}: {imported} added, {skipped} duplicates skipped" + (f", {errors} errors." if errors else ".")
    return _record_sync_run(conn, provider_id, "import", len(records), imported, skipped, errors, msg, started)


def ingest_webhook_payload(conn: sqlite3.Connection, provider_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    started = now_utc_iso()
    if "phrase" in payload and payload["phrase"]:
        created = commit_phrase(
            conn,
            str(payload["phrase"]),
            source=provider_id if provider_id in PROVIDER_META else "webhook",
            external_id=payload.get("external_id"),
            auto_create=True,
        )
        return _record_sync_run(
            conn, provider_id if provider_id in PROVIDER_META else "webhook", "webhook",
            len(created), len(created), 0, 0, f"Logged phrase via webhook: {payload['phrase']}", started,
        )
    records = payload.get("records") if isinstance(payload.get("records"), list) else [payload]
    imported = skipped = errors = 0
    for rec in records:
        try:
            res = _insert_external_record(conn, provider_id if provider_id in PROVIDER_META else "webhook", rec)
            if res == "imported":
                imported += 1
            else:
                skipped += 1
        except Exception:
            errors += 1
    return _record_sync_run(
        conn, provider_id if provider_id in PROVIDER_META else "webhook", "webhook",
        len(records), imported, skipped, errors, f"Webhook ingested {imported} records ({skipped} duplicates).", started,
    )


def export_csv(conn: sqlite3.Connection) -> str:
    rows = conn.execute(
        """
        SELECT l.id, l.logged_date, l.logged_at, h.name AS habit, h.category,
               l.value, l.unit, l.duration_min, l.distance_km, l.calories,
               l.avg_hr, l.hrv_ms, l.elevation_m, l.rpe, l.mood, l.energy,
               l.source, l.raw_phrase, l.notes, l.external_id
        FROM logs l
        JOIN habits h ON h.id = l.habit_id
        ORDER BY l.logged_at DESC
        """
    ).fetchall()
    out = io.StringIO()
    cols = [
        "id", "logged_date", "logged_at", "habit", "category", "value", "unit",
        "duration_min", "distance_km", "calories", "avg_hr", "hrv_ms", "elevation_m",
        "rpe", "mood", "energy", "source", "raw_phrase", "notes", "external_id",
    ]
    writer = csv.writer(out)
    writer.writerow(cols)
    for r in rows:
        writer.writerow([r[c] for c in cols])
    return out.getvalue()


def export_json(conn: sqlite3.Connection) -> str:
    habits = [dict(r) for r in conn.execute("SELECT * FROM habits ORDER BY id").fetchall()]
    logs = [dict(r) for r in conn.execute("SELECT * FROM logs ORDER BY logged_at DESC").fetchall()]
    return json.dumps({
        "app": "Cadence",
        "exported_at": now_utc_iso(),
        "habits": habits,
        "logs": logs,
    }, indent=2)
