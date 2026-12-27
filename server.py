"""Cadence HTTP server: REST API + zero-dependency static PWA frontend."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sqlite3
import sys
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

from app.analytics import (
    get_correlations,
    get_habit_detail,
    get_overview_analytics,
    get_today_summary,
)
from app.db import (
    clear_all_logs,
    db_session,
    get_setting,
    init_db,
    now_utc_iso,
    seed_demo_data,
    set_setting,
)
from app.integrations import (
    export_csv,
    export_json,
    import_file,
    ingest_webhook_payload,
    list_integrations,
    run_provider_sync,
    update_integration,
)
from app.parser import commit_phrase, parse_phrase

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".webmanifest")


class CadenceHandler(BaseHTTPRequestHandler):
    server_version = "Cadence/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        if os.environ.get("CADENCE_QUIET") != "1":
            super().log_message(fmt, *args)

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Cadence-Key, X-Cadence-Sync-Email")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def _send_json(self, payload: Any, status: int = 200) -> None:
        raw = json.dumps(payload, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(raw)

    def _send_text(self, text: str, content_type: str, filename: str | None = None, status: int = 200) -> None:
        raw = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        if length > 25 * 1024 * 1024:
            raise ValueError("Payload too large (max 25MB)")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_static(self, rel_path: str) -> None:
        clean = rel_path.lstrip("/").split("?", 1)[0]
        if not clean:
            clean = "index.html"
        target = (STATIC_DIR / clean).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            target = STATIC_DIR / "index.html"
        mime, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = urllib.parse.parse_qs(parsed.query)

        if not path.startswith("/api"):
            self._serve_static(path)
            return

        try:
            with db_session() as conn:
                if path == "/api/health":
                    self._send_json({"ok": True, "app": "Cadence", "time": now_utc_iso()})
                    return

                if path == "/api/today":
                    d = qs.get("date", [None])[0]
                    self._send_json(get_today_summary(conn, d))
                    return

                if path == "/api/parse":
                    phrase = qs.get("phrase", [""])[0]
                    self._send_json({"items": parse_phrase(conn, phrase)})
                    return

                if path == "/api/habits":
                    rows = conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY category, id").fetchall()
                    habits = []
                    for r in rows:
                        cnt = conn.execute("SELECT COUNT(*) FROM logs WHERE habit_id = ?", (r["id"],)).fetchone()[0]
                        d = dict(r)
                        d["synonyms"] = json.loads(d.pop("synonyms_json") or "[]")
                        d["total_logs"] = int(cnt)
                        habits.append(d)
                    self._send_json({"habits": habits})
                    return

                if m := re.fullmatch(r"/api/habits/(\d+)/analytics", path):
                    hid = int(m.group(1))
                    days = int(qs.get("days", ["90"])[0])
                    detail = get_habit_detail(conn, hid, days=days)
                    if not detail:
                        self._send_json({"error": "Habit not found"}, 404)
                        return
                    self._send_json(detail)
                    return

                if path == "/api/logs":
                    limit = min(500, max(1, int(qs.get("limit", ["100"])[0])))
                    offset = max(0, int(qs.get("offset", ["0"])[0]))
                    date_f = qs.get("date", [None])[0]
                    habit_f = qs.get("habit_id", [None])[0]
                    source_f = qs.get("source", [None])[0]
                    q_f = qs.get("q", [None])[0]
                    clauses = ["1=1"]
                    params: list[Any] = []
                    if date_f:
                        clauses.append("l.logged_date = ?")
                        params.append(date_f)
                    if habit_f:
                        clauses.append("l.habit_id = ?")
                        params.append(int(habit_f))
                    if source_f:
                        clauses.append("l.source = ?")
                        params.append(source_f)
                    if q_f:
                        clauses.append("(l.raw_phrase LIKE ? OR l.notes LIKE ? OR h.name LIKE ?)")
                        like = f"%{q_f}%"
                        params.extend([like, like, like])
                    where = " AND ".join(clauses)
                    total = conn.execute(
                        f"SELECT COUNT(*) FROM logs l JOIN habits h ON h.id = l.habit_id WHERE {where}",
                        params,
                    ).fetchone()[0]
                    rows = conn.execute(
                        f"""
                        SELECT l.*, h.name AS habit_name, h.color AS habit_color,
                               h.icon AS habit_icon, h.category AS habit_category, h.slug AS habit_slug
                        FROM logs l
                        JOIN habits h ON h.id = l.habit_id
                        WHERE {where}
                        ORDER BY l.logged_at DESC, l.id DESC
                        LIMIT ? OFFSET ?
                        """,
                        params + [limit, offset],
                    ).fetchall()
                    out = []
                    for r in rows:
                        d = dict(r)
                        d["tags"] = json.loads(d.pop("tags_json") or "[]")
                        d["meta"] = json.loads(d.pop("meta_json") or "{}")
                        out.append(d)
                    self._send_json({"logs": out, "total": int(total)})
                    return

                if path == "/api/analytics/overview":
                    days = int(qs.get("days", ["30"])[0])
                    hid_raw = qs.get("habit_id", [None])[0]
                    hid = int(hid_raw) if hid_raw else None
                    self._send_json(get_overview_analytics(conn, days=days, habit_id=hid))
                    return

                if path == "/api/analytics/correlations":
                    days = int(qs.get("days", ["90"])[0])
                    lag = int(qs.get("lag", ["0"])[0])
                    pair_a = qs.get("a", [None])[0]
                    pair_b = qs.get("b", [None])[0]
                    self._send_json(get_correlations(conn, days=days, lag=lag, pair_a=pair_a, pair_b=pair_b))
                    return

                if path == "/api/integrations":
                    self._send_json(list_integrations(conn))
                    return

                if path == "/api/export/csv":
                    self._send_text(export_csv(conn), "text/csv; charset=utf-8", "cadence-logs.csv")
                    return

                if path == "/api/export/json":
                    self._send_text(export_json(conn), "application/json; charset=utf-8", "cadence-backup.json")
                    return

                if path == "/api/cloud/export":
                    habits = [dict(r) for r in conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY id").fetchall()]
                    hmap = {h["id"]: h["slug"] for h in habits}
                    for h in habits:
                        h["synonyms"] = json.loads(h.pop("synonyms_json", "[]") or "[]")
                    logs = []
                    for r in conn.execute("SELECT * FROM logs ORDER BY logged_at DESC").fetchall():
                        d = dict(r)
                        d["tags"] = json.loads(d.pop("tags_json", "[]") or "[]")
                        d["meta"] = json.loads(d.pop("meta_json", "{}") or "{}")
                        d["habit_slug"] = hmap.get(d["habit_id"], "custom")
                        logs.append(d)
                    self._send_json({"app": "Cadence", "format": "cadence-sync-v1", "exported_at": now_utc_iso(), "habits": habits, "logs": logs})
                    return

                if path == "/api/settings":
                    self._send_json({
                        "display_name": get_setting(conn, "display_name", "Athlete"),
                        "unit_system": get_setting(conn, "unit_system", "metric"),
                        "theme": get_setting(conn, "theme", "light"),
                        "demo_seeded": get_setting(conn, "demo_seeded", "0") == "1",
                        "webhook_api_key": get_setting(conn, "webhook_api_key", ""),
                        "log_count": conn.execute("SELECT COUNT(*) FROM logs").fetchone()[0],
                        "habit_count": conn.execute("SELECT COUNT(*) FROM habits WHERE archived = 0").fetchone()[0],
                    })
                    return

            self._send_json({"error": "Not found"}, 404)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"

        try:
            body = self._read_json()
            with db_session() as conn:
                if path == "/api/parse":
                    items = parse_phrase(conn, str(body.get("phrase", "")))
                    self._send_json({"items": items})
                    return

                if path == "/api/log":
                    phrase = str(body.get("phrase", "")).strip()
                    if not phrase:
                        self._send_json({"error": "Please enter a phrase to log."}, 400)
                        return
                    created = commit_phrase(conn, phrase, source=str(body.get("source") or "manual"))
                    self._send_json({"created": created, "count": len(created)}, 201)
                    return

                if path == "/api/habits":
                    name = str(body.get("name", "")).strip()
                    if not name:
                        self._send_json({"error": "Habit name is required."}, 400)
                        return
                    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "habit"
                    syns = body.get("synonyms")
                    if isinstance(syns, str):
                        syns = [s.strip().lower() for s in syns.split(",") if s.strip()]
                    if not isinstance(syns, list):
                        syns = [name.lower()]
                    ts = now_utc_iso()
                    # Ensure unique slug
                    base_slug = slug
                    i = 2
                    while conn.execute("SELECT 1 FROM habits WHERE slug = ?", (slug,)).fetchone():
                        slug = f"{base_slug}_{i}"
                        i += 1
                    cur = conn.execute(
                        """
                        INSERT INTO habits (slug, name, category, icon, color, unit, target_value, target_period, frequency_per_week, kind, synonyms_json, archived, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                        """,
                        (
                            slug,
                            name,
                            str(body.get("category") or "Wellness"),
                            str(body.get("icon") or "sparkles"),
                            str(body.get("color") or "#1F7A5C"),
                            str(body.get("unit") or "times"),
                            float(body.get("target_value") or 1),
                            str(body.get("target_period") or "daily"),
                            int(body.get("frequency_per_week") or 7),
                            str(body.get("kind") or "positive"),
                            json.dumps(list(dict.fromkeys([name.lower()] + syns))),
                            ts,
                        ),
                    )
                    self._send_json({"id": int(cur.lastrowid), "slug": slug, "name": name}, 201)
                    return

                if m := re.fullmatch(r"/api/integrations/([a-z0-9_]+)/sync", path):
                    pid = m.group(1)
                    days_back = int(body.get("days_back") or 3)
                    result = run_provider_sync(conn, pid, days_back=days_back)
                    self._send_json(result)
                    return

                if path == "/api/integrations/import":
                    pid = str(body.get("provider_id") or "import")
                    filename = str(body.get("filename") or "export.csv")
                    content = str(body.get("content") or "")
                    if not content.strip():
                        self._send_json({"error": "File content is empty."}, 400)
                        return
                    if pid != "import" and not conn.execute("SELECT 1 FROM integrations WHERE id = ?", (pid,)).fetchone():
                        pid = "apple_health"
                    result = import_file(conn, pid, filename, content)
                    self._send_json(result)
                    return

                if path == "/api/integrations/mappings":
                    pid = str(body.get("provider_id") or "").strip()
                    ext_type = str(body.get("external_type") or "").strip().lower()
                    hid = int(body.get("habit_id") or 0)
                    if not pid or not ext_type or not hid:
                        self._send_json({"error": "provider_id, external_type, and habit_id are required."}, 400)
                        return
                    conn.execute(
                        "INSERT OR REPLACE INTO activity_mappings (provider_id, external_type, habit_id) VALUES (?, ?, ?)",
                        (pid, ext_type, hid),
                    )
                    self._send_json({"ok": True})
                    return

                if m := re.fullmatch(r"/api/webhooks/([a-z0-9_-]+)", path):
                    pid = m.group(1).replace("-", "_")
                    expected_key = get_setting(conn, "webhook_api_key", "")
                    provided_key = self.headers.get("X-Cadence-Key", "") or str(body.get("api_key", ""))
                    if expected_key and provided_key != expected_key:
                        self._send_json({"error": "Invalid or missing X-Cadence-Key header."}, 401)
                        return
                    res = ingest_webhook_payload(conn, pid, body)
                    self._send_json(res, 201)
                    return

                if path == "/api/settings/clear-data":
                    clear_all_logs(conn)
                    self._send_json({"ok": True})
                    return

                if path == "/api/settings/seed-demo":
                    cnt = seed_demo_data(conn, days=120)
                    set_setting(conn, "demo_seeded", "1")
                    self._send_json({"ok": True, "inserted": cnt})
                    return

                if path == "/api/cloud/sync":
                    bundle = body.get("bundle") if isinstance(body.get("bundle"), dict) else {}
                    in_habits = bundle.get("habits") if isinstance(bundle.get("habits"), list) else []
                    in_logs = bundle.get("logs") if isinstance(bundle.get("logs"), list) else []
                    existing_h = {r["slug"]: int(r["id"]) for r in conn.execute("SELECT id, slug FROM habits").fetchall()}
                    habits_added = 0
                    in_id_to_slug = {}
                    ts = now_utc_iso()
                    for ih in in_habits:
                        slug = str(ih.get("slug") or "").strip()
                        if not slug:
                            continue
                        if ih.get("id") is not None:
                            in_id_to_slug[ih["id"]] = slug
                        if slug not in existing_h:
                            syns = ih.get("synonyms") if isinstance(ih.get("synonyms"), list) else [slug.replace("_", " ")]
                            cur = conn.execute(
                                "INSERT INTO habits (slug, name, category, icon, color, unit, target_value, target_period, frequency_per_week, kind, synonyms_json, archived, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                (slug, ih.get("name") or slug.title(), ih.get("category") or "Custom", ih.get("icon") or "sparkles", ih.get("color") or "#1F7A5C", ih.get("unit") or "times", float(ih.get("target_value") or 1), ih.get("target_period") or "daily", int(ih.get("frequency_per_week") or 7), ih.get("kind") or "positive", json.dumps(syns), 0, ts),
                            )
                            existing_h[slug] = int(cur.lastrowid)
                            habits_added += 1
                    existing_sigs = set()
                    for r in conn.execute("SELECT l.source, l.external_id, l.logged_at, l.value, l.unit, h.slug FROM logs l JOIN habits h ON h.id = l.habit_id").fetchall():
                        if r["external_id"]:
                            existing_sigs.add(f"ext:{r['source']}:{r['external_id']}")
                        else:
                            existing_sigs.add(f"sig:{r['slug']}|{r['logged_at']}|{round(float(r['value']),2)}|{r['unit']}")
                    logs_added = 0
                    skipped = 0
                    for il in in_logs:
                        slug = str(il.get("habit_slug") or in_id_to_slug.get(il.get("habit_id")) or "custom")
                        hid = existing_h.get(slug)
                        if not hid:
                            continue
                        ext_id = il.get("external_id")
                        src = str(il.get("source") or "manual")
                        val = round(float(il.get("value") or 1), 2)
                        unit = str(il.get("unit") or "times")
                        la = str(il.get("logged_at") or "")
                        sig = f"ext:{src}:{ext_id}" if ext_id else f"sig:{slug}|{la}|{val}|{unit}"
                        if sig in existing_sigs:
                            skipped += 1
                            continue
                        existing_sigs.add(sig)
                        conn.execute(
                            "INSERT OR IGNORE INTO logs (habit_id, raw_phrase, value, unit, duration_min, distance_km, calories, avg_hr, hrv_ms, elevation_m, rpe, mood, energy, notes, tags_json, logged_at, logged_date, source, external_id, meta_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (hid, str(il.get("raw_phrase") or ""), val, unit, il.get("duration_min"), il.get("distance_km"), il.get("calories"), il.get("avg_hr"), il.get("hrv_ms"), il.get("elevation_m"), il.get("rpe"), il.get("mood"), il.get("energy"), str(il.get("notes") or ""), json.dumps(il.get("tags") or []), la, str(il.get("logged_date") or la[:10]), src, ext_id, json.dumps(il.get("meta") or {}), ts),
                        )
                        logs_added += 1
                    # Return canonical merged bundle
                    out_habits = [dict(r) for r in conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY id").fetchall()]
                    hmap = {h["id"]: h["slug"] for h in out_habits}
                    for h in out_habits:
                        h["synonyms"] = json.loads(h.pop("synonyms_json", "[]") or "[]")
                    out_logs = []
                    for r in conn.execute("SELECT * FROM logs ORDER BY logged_at DESC").fetchall():
                        d = dict(r)
                        d["tags"] = json.loads(d.pop("tags_json", "[]") or "[]")
                        d["meta"] = json.loads(d.pop("meta_json", "{}") or "{}")
                        d["habit_slug"] = hmap.get(d["habit_id"], "custom")
                        out_logs.append(d)
                    self._send_json({"ok": True, "habitsAdded": habits_added, "logsAdded": logs_added, "skipped": skipped, "bundle": {"app": "Cadence", "format": "cadence-sync-v1", "exported_at": ts, "habits": out_habits, "logs": out_logs}})
                    return

            self._send_json({"error": "Not found"}, 404)
        except ValueError as exc:
            self._send_json({"error": str(exc)}, 400)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)

    def do_PATCH(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            body = self._read_json()
            with db_session() as conn:
                if m := re.fullmatch(r"/api/logs/(\d+)", path):
                    lid = int(m.group(1))
                    allowed = ["value", "unit", "duration_min", "distance_km", "calories", "avg_hr", "hrv_ms", "rpe", "mood", "energy", "notes", "raw_phrase"]
                    sets = []
                    params: list[Any] = []
                    for k in allowed:
                        if k in body:
                            sets.append(f"{k} = ?")
                            params.append(body[k])
                    if not sets:
                        self._send_json({"error": "No fields to update"}, 400)
                        return
                    params.append(lid)
                    conn.execute(f"UPDATE logs SET {', '.join(sets)} WHERE id = ?", params)
                    self._send_json({"ok": True, "id": lid})
                    return

                if m := re.fullmatch(r"/api/habits/(\d+)", path):
                    hid = int(m.group(1))
                    sets = []
                    params = []
                    for k in ["name", "category", "icon", "color", "unit", "target_value", "frequency_per_week", "kind", "archived"]:
                        if k in body:
                            sets.append(f"{k} = ?")
                            params.append(body[k])
                    if "synonyms" in body:
                        syns = body["synonyms"]
                        if isinstance(syns, str):
                            syns = [s.strip().lower() for s in syns.split(",") if s.strip()]
                        sets.append("synonyms_json = ?")
                        params.append(json.dumps(syns))
                    if sets:
                        params.append(hid)
                        conn.execute(f"UPDATE habits SET {', '.join(sets)} WHERE id = ?", params)
                    self._send_json({"ok": True, "id": hid})
                    return

                if m := re.fullmatch(r"/api/integrations/([a-z0-9_]+)", path):
                    pid = m.group(1)
                    res = update_integration(
                        conn,
                        pid,
                        connected=body.get("connected"),
                        mode=body.get("mode"),
                        config=body.get("config"),
                        rules=body.get("rules"),
                    )
                    if not res:
                        self._send_json({"error": "Integration not found"}, 404)
                        return
                    self._send_json(res)
                    return

                if path == "/api/settings":
                    for k in ["display_name", "unit_system", "theme"]:
                        if k in body:
                            set_setting(conn, k, str(body[k]))
                    self._send_json({"ok": True})
                    return

            self._send_json({"error": "Not found"}, 404)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            with db_session() as conn:
                if m := re.fullmatch(r"/api/logs/(\d+)", path):
                    lid = int(m.group(1))
                    row = conn.execute("SELECT * FROM logs WHERE id = ?", (lid,)).fetchone()
                    conn.execute("DELETE FROM logs WHERE id = ?", (lid,))
                    self._send_json({"ok": True, "deleted": dict(row) if row else None})
                    return
                if m := re.fullmatch(r"/api/habits/(\d+)", path):
                    hid = int(m.group(1))
                    conn.execute("UPDATE habits SET archived = 1 WHERE id = ?", (hid,))
                    self._send_json({"ok": True})
                    return
                if m := re.fullmatch(r"/api/integrations/mappings/(\d+)", path):
                    conn.execute("DELETE FROM activity_mappings WHERE id = ?", (int(m.group(1)),))
                    self._send_json({"ok": True})
                    return
            self._send_json({"error": "Not found"}, 404)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)


def main() -> None:
    host = os.environ.get("CADENCE_HOST", "127.0.0.1")
    port = int(os.environ.get("CADENCE_PORT", "8787"))
    seed_flag = os.environ.get("CADENCE_SEED_DEMO", "1") != "0"
    init_db(seed_demo=seed_flag)
    server = ThreadingHTTPServer((host, port), CadenceHandler)
    print(f"Cadence running at http://{host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Cadence...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
