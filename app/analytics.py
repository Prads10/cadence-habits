"""Deep statistical analytics engine for habits, fitness trends, and correlations."""

from __future__ import annotations

import json
import math
import sqlite3
from collections import defaultdict
from datetime import date, datetime, timedelta
from statistics import mean
from typing import Any


def _safe_pearson(xs: list[float], ys: list[float]) -> tuple[float | None, int]:
    n = len(xs)
    if n < 6:
        return None, n
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = sum((x - mx) ** 2 for x in xs)
    dy = sum((y - my) ** 2 for y in ys)
    if dx <= 1e-12 or dy <= 1e-12:
        return None, n
    return round(num / math.sqrt(dx * dy), 3), n


def _rolling_avg(values: list[float], window: int) -> list[float]:
    out: list[float] = []
    acc = 0.0
    for i, v in enumerate(values):
        acc += v
        if i >= window:
            acc -= values[i - window]
            out.append(round(acc / window, 1))
        else:
            out.append(round(acc / (i + 1), 1))
    return out


def _compute_streaks(logged_dates: set[str], today: date) -> tuple[int, int]:
    if not logged_dates:
        return 0, 0
    sorted_dates = sorted(date.fromisoformat(d) for d in logged_dates)
    longest = 1
    run = 1
    for i in range(1, len(sorted_dates)):
        if (sorted_dates[i] - sorted_dates[i - 1]).days == 1:
            run += 1
            if run > longest:
                longest = run
        else:
            run = 1

    # Current streak: active if logged today or yesterday
    current = 0
    cursor = today if today.isoformat() in logged_dates else today - timedelta(days=1)
    while cursor.isoformat() in logged_dates:
        current += 1
        cursor -= timedelta(days=1)
    return current, longest


def _linear_slope(values: list[float]) -> float:
    n = len(values)
    if n < 3:
        return 0.0
    xm = (n - 1) / 2.0
    ym = sum(values) / n
    num = sum((i - xm) * (v - ym) for i, v in enumerate(values))
    den = sum((i - xm) ** 2 for i in range(n))
    return (num / den) if den > 1e-12 else 0.0


def _fmt_pace(pace: float) -> str:
    mins = int(pace)
    secs = int(round((pace - mins) * 60))
    if secs == 60:
        mins += 1
        secs = 0
    return f"{mins}:{secs:02d}"


def get_today_summary(conn: sqlite3.Connection, target_date: str | None = None) -> dict[str, Any]:
    today_dt = date.fromisoformat(target_date) if target_date else date.today()
    d_str = today_dt.isoformat()

    habits = conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY category, id").fetchall()
    logs_today = conn.execute(
        """
        SELECT l.*, h.name AS habit_name, h.color AS habit_color, h.icon AS habit_icon,
               h.category AS habit_category, h.slug AS habit_slug, h.target_value AS habit_target,
               h.kind AS habit_kind
        FROM logs l
        JOIN habits h ON h.id = l.habit_id
        WHERE l.logged_date = ?
        ORDER BY l.logged_at DESC, l.id DESC
        """,
        (d_str,),
    ).fetchall()

    totals_by_habit: dict[int, float] = defaultdict(float)
    logs_list: list[dict[str, Any]] = []
    for r in logs_today:
        totals_by_habit[int(r["habit_id"])] += float(r["value"])
        meta = json.loads(r["meta_json"] or "{}")
        dist = r["distance_km"]
        dur = r["duration_min"]
        pace = meta.get("pace_min_km")
        if pace is None and dist and dur and dist > 0:
            pace = round(dur / dist, 2)
        logs_list.append({
            "id": int(r["id"]),
            "habit_id": int(r["habit_id"]),
            "habit_name": r["habit_name"],
            "habit_slug": r["habit_slug"],
            "habit_color": r["habit_color"],
            "habit_icon": r["habit_icon"],
            "habit_category": r["habit_category"],
            "raw_phrase": r["raw_phrase"],
            "value": float(r["value"]),
            "unit": r["unit"],
            "duration_min": r["duration_min"],
            "distance_km": r["distance_km"],
            "pace_formatted": f"{_fmt_pace(pace)}/km" if pace else None,
            "calories": r["calories"],
            "avg_hr": r["avg_hr"],
            "hrv_ms": r["hrv_ms"],
            "elevation_m": r["elevation_m"],
            "rpe": r["rpe"],
            "mood": r["mood"],
            "energy": r["energy"],
            "notes": r["notes"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "logged_at": r["logged_at"],
            "logged_date": r["logged_date"],
            "source": r["source"],
        })

    # Compute current streaks quickly
    all_dates_rows = conn.execute("SELECT habit_id, logged_date FROM logs GROUP BY habit_id, logged_date").fetchall()
    dates_by_habit: dict[int, set[str]] = defaultdict(set)
    for row in all_dates_rows:
        dates_by_habit[int(row["habit_id"])].add(row["logged_date"])

    habit_progress: list[dict[str, Any]] = []
    completed_count = 0
    for h in habits:
        hid = int(h["id"])
        val = round(totals_by_habit.get(hid, 0.0), 2)
        target = float(h["target_value"])
        kind = h["kind"]
        if kind == "metric":
            done = val > 0
            pct = min(100, round((val / target) * 100)) if target > 0 else (100 if val > 0 else 0)
        elif kind == "avoidance":
            done = val >= 1
            pct = 100 if done else 0
        else:
            done = val >= target
            pct = min(100, round((val / target) * 100)) if target > 0 else 100
        if done:
            completed_count += 1
        cur_streak, longest_streak = _compute_streaks(dates_by_habit.get(hid, set()), today_dt)
        habit_progress.append({
            "id": hid,
            "slug": h["slug"],
            "name": h["name"],
            "category": h["category"],
            "icon": h["icon"],
            "color": h["color"],
            "unit": h["unit"],
            "kind": kind,
            "target_value": target,
            "today_value": val,
            "progress_pct": pct,
            "completed": done,
            "current_streak": cur_streak,
            "longest_streak": longest_streak,
            "synonyms": json.loads(h["synonyms_json"] or "[]"),
        })

    # Connected integrations snapshot
    integrations = conn.execute(
        "SELECT id, name, connected, last_sync_at, last_sync_status FROM integrations WHERE connected = 1 ORDER BY name"
    ).fetchall()

    return {
        "date": d_str,
        "completed_count": completed_count,
        "total_habits": len(habits),
        "completion_pct": round((completed_count / len(habits)) * 100) if habits else 0,
        "logs_count": len(logs_list),
        "logs": logs_list,
        "habits": habit_progress,
        "connected_integrations": [dict(i) for i in integrations],
    }


def get_overview_analytics(
    conn: sqlite3.Connection,
    days: int = 30,
    habit_id: int | None = None,
) -> dict[str, Any]:
    today = date.today()
    days = max(7, min(730, int(days)))
    start_dt = today - timedelta(days=days - 1)
    prior_start = start_dt - timedelta(days=days)
    heatmap_start = today - timedelta(days=364)

    habits_rows = conn.execute("SELECT * FROM habits WHERE archived = 0 ORDER BY id").fetchall()
    habits = {int(r["id"]): dict(r) for r in habits_rows}
    active_habit_count = max(1, len(habits))

    # Fetch logs for heatmap (365d) + requested window + prior comparison window
    query_start = min(prior_start, heatmap_start).isoformat()
    params: list[Any] = [query_start]
    where = "WHERE l.logged_date >= ?"
    if habit_id:
        where += " AND l.habit_id = ?"
        params.append(habit_id)

    rows = conn.execute(
        f"""
        SELECT l.id, l.habit_id, l.value, l.unit, l.duration_min, l.distance_km,
               l.calories, l.avg_hr, l.hrv_ms, l.mood, l.energy, l.logged_at,
               l.logged_date, l.source, h.category, h.name AS habit_name,
               h.color AS habit_color, h.target_value, h.kind
        FROM logs l
        JOIN habits h ON h.id = l.habit_id
        {where}
        ORDER BY l.logged_date ASC, l.logged_at ASC
        """,
        params,
    ).fetchall()

    # Group by date
    daily_habits_logged: dict[str, set[int]] = defaultdict(set)
    daily_logs_count: dict[str, int] = defaultdict(int)
    daily_duration: dict[str, float] = defaultdict(float)
    daily_distance: dict[str, float] = defaultdict(float)
    daily_calories: dict[str, float] = defaultdict(float)
    daily_value: dict[str, float] = defaultdict(float)
    daily_moods: dict[str, list[float]] = defaultdict(list)
    daily_energies: dict[str, list[float]] = defaultdict(list)
    by_habit_dates: dict[int, set[str]] = defaultdict(set)
    by_habit_values: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    source_counts: dict[str, int] = defaultdict(int)
    category_counts: dict[str, int] = defaultdict(int)
    rhythm = [[0 for _ in range(8)] for _ in range(7)]  # 7 days x 8 3-hour buckets
    rhythm_window_logs = 0

    prior_completed_sum = 0.0
    prior_logs_count = 0

    start_iso = start_dt.isoformat()
    prior_start_iso = prior_start.isoformat()

    for r in rows:
        d = r["logged_date"]
        hid = int(r["habit_id"])
        val = float(r["value"])
        by_habit_dates[hid].add(d)
        by_habit_values[hid][d] += val

        daily_habits_logged[d].add(hid)
        daily_logs_count[d] += 1
        if r["duration_min"]:
            daily_duration[d] += float(r["duration_min"])
        if r["distance_km"]:
            daily_distance[d] += float(r["distance_km"])
        if r["calories"]:
            daily_calories[d] += float(r["calories"])
        daily_value[d] += val
        if r["mood"] is not None:
            daily_moods[d].append(float(r["mood"]))
        if r["energy"] is not None:
            daily_energies[d].append(float(r["energy"]))

        if d >= start_iso:
            source_counts[r["source"]] += 1
            category_counts[r["category"]] += 1
            try:
                dt_obj = datetime.fromisoformat(r["logged_at"])
                rhythm[dt_obj.weekday()][dt_obj.hour // 3] += 1
                rhythm_window_logs += 1
            except ValueError:
                pass
        elif prior_start_iso <= d < start_iso:
            prior_logs_count += 1

    # Trend series for the selected window
    trend_dates: list[str] = []
    trend_scores: list[float] = []
    trend_values: list[float] = []
    trend_duration: list[float] = []
    trend_distance: list[float] = []
    trend_mood: list[float | None] = []
    trend_energy: list[float | None] = []

    denom = 1 if habit_id else active_habit_count
    window_logs_total = 0
    window_duration_total = 0.0
    window_distance_total = 0.0
    window_calories_total = 0.0
    dow_scores: dict[int, list[float]] = defaultdict(list)

    for i in range(days):
        cur = start_dt + timedelta(days=i)
        d = cur.isoformat()
        trend_dates.append(d)
        pct = min(100.0, round((len(daily_habits_logged[d]) / denom) * 100.0, 1))
        trend_scores.append(pct)
        trend_values.append(round(daily_value[d], 2))
        trend_duration.append(round(daily_duration[d], 1))
        trend_distance.append(round(daily_distance[d], 2))
        trend_mood.append(round(mean(daily_moods[d]), 2) if daily_moods[d] else None)
        trend_energy.append(round(mean(daily_energies[d]), 2) if daily_energies[d] else None)
        window_logs_total += daily_logs_count[d]
        window_duration_total += daily_duration[d]
        window_distance_total += daily_distance[d]
        window_calories_total += daily_calories[d]
        dow_scores[cur.weekday()].append(pct)

    # Prior period completion avg
    for i in range(days):
        d = (prior_start + timedelta(days=i)).isoformat()
        prior_completed_sum += min(100.0, (len(daily_habits_logged[d]) / denom) * 100.0)
    prior_avg_pct = prior_completed_sum / days if days else 0.0
    current_avg_pct = mean(trend_scores) if trend_scores else 0.0
    delta_pct = round(current_avg_pct - prior_avg_pct, 1)

    ma7 = _rolling_avg(trend_scores, 7)
    ma30 = _rolling_avg(trend_scores, min(30, days))

    # Consistency Score (0-100): 55% completion avg + 25% active-day stability + 20% recency (last 7d)
    recent_7_avg = mean(trend_scores[-7:]) if trend_scores else 0.0
    active_days = sum(1 for s in trend_scores if s > 0)
    stability = (active_days / days) * 100.0 if days else 0.0
    consistency_score = round(0.55 * current_avg_pct + 0.25 * stability + 0.20 * recent_7_avg)
    consistency_score = max(0, min(100, consistency_score))

    # Heatmap 365 days
    heatmap: list[dict[str, Any]] = []
    for i in range(365):
        cur = heatmap_start + timedelta(days=i)
        d = cur.isoformat()
        cnt = len(daily_habits_logged[d]) if not habit_id else (1 if daily_logs_count[d] > 0 else 0)
        pct = min(100, round((cnt / denom) * 100))
        if habit_id:
            val = daily_value[d]
            target = float(habits[habit_id]["target_value"]) if habit_id in habits else 1.0
            level = 0 if val <= 0 else (1 if val < target * 0.5 else (2 if val < target else (3 if val < target * 1.25 else 4)))
        else:
            level = 0 if pct == 0 else (1 if pct < 35 else (2 if pct < 60 else (3 if pct < 85 else 4)))
        heatmap.append({
            "date": d,
            "count": daily_logs_count[d],
            "habits_done": cnt,
            "pct": pct,
            "value": round(daily_value[d], 2),
            "level": level,
        })

    # Per-habit breakdown cards
    habit_rankings: list[dict[str, Any]] = []
    active_streaks_count = 0
    best_streak_ever = 0
    for hid, h in habits.items():
        if habit_id and hid != habit_id:
            continue
        cur_streak, longest_streak = _compute_streaks(by_habit_dates.get(hid, set()), today)
        if cur_streak > 0:
            active_streaks_count += 1
        best_streak_ever = max(best_streak_ever, longest_streak)

        window_days_done = sum(1 for d in trend_dates if d in by_habit_dates.get(hid, set()))
        rate = round((window_days_done / days) * 100.0, 1)
        prior_days_done = sum(
            1 for i in range(days)
            if (prior_start + timedelta(days=i)).isoformat() in by_habit_dates.get(hid, set())
        )
        prior_rate = (prior_days_done / days) * 100.0
        vol = round(sum(by_habit_values[hid].get(d, 0.0) for d in trend_dates), 2)
        spark = [round(by_habit_values[hid].get(d, 0.0), 2) for d in trend_dates[-14:]]

        habit_rankings.append({
            "id": hid,
            "name": h["name"],
            "slug": h["slug"],
            "color": h["color"],
            "icon": h["icon"],
            "category": h["category"],
            "unit": h["unit"],
            "kind": h["kind"],
            "target_value": float(h["target_value"]),
            "completion_rate": rate,
            "delta_rate": round(rate - prior_rate, 1),
            "current_streak": cur_streak,
            "longest_streak": longest_streak,
            "days_logged": window_days_done,
            "total_volume": vol,
            "sparkline": spark,
        })

    habit_rankings.sort(key=lambda x: (-x["completion_rate"], -x["current_streak"]))

    day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    day_of_week_profile = [
        {"day": day_names[i], "avg_pct": round(mean(dow_scores[i]), 1) if dow_scores[i] else 0.0}
        for i in range(7)
    ]
    best_day = max(day_of_week_profile, key=lambda x: x["avg_pct"]) if day_of_week_profile else {"day": "—", "avg_pct": 0}
    weakest_day = min(day_of_week_profile, key=lambda x: x["avg_pct"]) if day_of_week_profile else {"day": "—", "avg_pct": 0}

    # Automated statistical insights
    insights = generate_insights(conn, habits, habit_rankings, day_of_week_profile, delta_pct, consistency_score, days=min(90, max(30, days)))

    mood_vals = [m for m in trend_mood if m is not None]
    energy_vals = [e for e in trend_energy if e is not None]

    return {
        "range_days": days,
        "habit_id": habit_id,
        "kpis": {
            "consistency_score": consistency_score,
            "completion_rate": round(current_avg_pct, 1),
            "completion_delta": delta_pct,
            "total_logs": window_logs_total,
            "prior_logs": prior_logs_count,
            "active_streaks": active_streaks_count,
            "longest_streak": best_streak_ever,
            "total_duration_hrs": round(window_duration_total / 60.0, 1),
            "total_distance_km": round(window_distance_total, 1),
            "total_calories": round(window_calories_total),
            "avg_mood": round(mean(mood_vals), 2) if mood_vals else None,
            "avg_energy": round(mean(energy_vals), 2) if energy_vals else None,
            "best_day": best_day,
            "weakest_day": weakest_day,
        },
        "trend": {
            "dates": trend_dates,
            "scores": trend_scores,
            "ma7": ma7,
            "ma30": ma30,
            "values": trend_values,
            "duration_min": trend_duration,
            "distance_km": trend_distance,
            "mood": trend_mood,
            "energy": trend_energy,
        },
        "heatmap": heatmap,
        "rhythm": {
            "days": day_names,
            "buckets": ["0–3", "3–6", "6–9", "9–12", "12–15", "15–18", "18–21", "21–24"],
            "matrix": rhythm,
            "total": rhythm_window_logs,
        },
        "day_of_week": day_of_week_profile,
        "sources": [{"source": k, "count": v} for k, v in sorted(source_counts.items(), key=lambda x: -x[1])],
        "categories": [{"category": k, "count": v} for k, v in sorted(category_counts.items(), key=lambda x: -x[1])],
        "habit_rankings": habit_rankings,
        "insights": insights,
    }


def _build_daily_matrix(conn: sqlite3.Connection, days: int) -> tuple[list[str], list[dict[str, Any]], dict[str, dict[str, float]]]:
    today = date.today()
    start = today - timedelta(days=days - 1)
    dates = [(start + timedelta(days=i)).isoformat() for i in range(days)]

    habits = conn.execute("SELECT id, slug, name, color, unit, kind FROM habits WHERE archived = 0 ORDER BY id").fetchall()
    metrics: list[dict[str, Any]] = [
        {"key": f"h:{r['id']}", "habit_id": int(r["id"]), "slug": r["slug"], "label": r["name"], "color": r["color"], "unit": r["unit"]}
        for r in habits
    ]
    metrics.append({"key": "mood", "habit_id": None, "slug": "mood", "label": "Mood", "color": "#B8860B", "unit": "/5"})
    metrics.append({"key": "energy", "habit_id": None, "slug": "energy", "label": "Energy", "color": "#C85A32", "unit": "/5"})

    rows = conn.execute(
        "SELECT habit_id, logged_date, value, mood, energy FROM logs WHERE logged_date >= ?",
        (start.isoformat(),),
    ).fetchall()

    matrix: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    mood_lists: dict[str, list[float]] = defaultdict(list)
    energy_lists: dict[str, list[float]] = defaultdict(list)

    for r in rows:
        d = r["logged_date"]
        matrix[f"h:{r['habit_id']}"][d] += float(r["value"])
        if r["mood"] is not None:
            mood_lists[d].append(float(r["mood"]))
        if r["energy"] is not None:
            energy_lists[d].append(float(r["energy"]))

    for d, vals in mood_lists.items():
        matrix["mood"][d] = mean(vals)
    for d, vals in energy_lists.items():
        matrix["energy"][d] = mean(vals)

    return dates, metrics, matrix


def get_correlations(
    conn: sqlite3.Connection,
    days: int = 90,
    lag: int = 0,
    pair_a: str | None = None,
    pair_b: str | None = None,
) -> dict[str, Any]:
    days = max(14, min(365, int(days)))
    lag = 1 if int(lag) >= 1 else 0
    dates, metrics, matrix = _build_daily_matrix(conn, days)

    n_metrics = len(metrics)
    corr_grid: list[list[float | None]] = [[None for _ in range(n_metrics)] for _ in range(n_metrics)]
    sample_grid: list[list[int]] = [[0 for _ in range(n_metrics)] for _ in range(n_metrics)]
    top_pairs: list[dict[str, Any]] = []

    def get_series(m: dict[str, Any], d_slice: list[str]) -> list[float | None]:
        key = m["key"]
        if key in ("mood", "energy"):
            return [matrix[key].get(d) for d in d_slice]
        # For habits, 0 means not logged on that day unless metric (sleep/hrv/caffeine)
        is_continuous = m["slug"] in ("sleep", "hrv")
        if is_continuous:
            return [matrix[key].get(d) if d in matrix[key] else None for d in d_slice]
        return [matrix[key].get(d, 0.0) for d in d_slice]

    for i in range(n_metrics):
        for j in range(n_metrics):
            if i == j and lag == 0:
                corr_grid[i][j] = 1.0
                sample_grid[i][j] = days
                continue
            d_x = dates[: len(dates) - lag] if lag else dates
            d_y = dates[lag:] if lag else dates
            sx = get_series(metrics[i], d_x)
            sy = get_series(metrics[j], d_y)
            xs: list[float] = []
            ys: list[float] = []
            for x, y in zip(sx, sy):
                if x is not None and y is not None:
                    xs.append(x)
                    ys.append(y)
            r, n = _safe_pearson(xs, ys)
            corr_grid[i][j] = r
            sample_grid[i][j] = n

            if r is not None and i != j and (lag == 1 or i < j):
                abs_r = abs(r)
                strength = "Strong" if abs_r >= 0.5 else ("Moderate" if abs_r >= 0.3 else ("Mild" if abs_r >= 0.18 else "Weak"))
                if abs_r >= 0.18:
                    top_pairs.append({
                        "key_a": metrics[i]["key"],
                        "label_a": metrics[i]["label"],
                        "unit_a": metrics[i]["unit"],
                        "key_b": metrics[j]["key"],
                        "label_b": metrics[j]["label"],
                        "unit_b": metrics[j]["unit"],
                        "r": r,
                        "n": n,
                        "lag": lag,
                        "strength": strength,
                        "direction": "positive" if r > 0 else "negative",
                        "summary": (
                            f"Higher {metrics[i]['label']} tends to {'raise' if r > 0 else 'lower'} "
                            f"{'next-day ' if lag else ''}{metrics[j]['label']} (r={r:+.2f}, n={n}d)."
                        ),
                    })

    top_pairs.sort(key=lambda x: -abs(x["r"]))

    scatter = None
    if pair_a and pair_b:
        ma = next((m for m in metrics if m["key"] == pair_a), None)
        mb = next((m for m in metrics if m["key"] == pair_b), None)
        if ma and mb:
            d_x = dates[: len(dates) - lag] if lag else dates
            d_y = dates[lag:] if lag else dates
            sx = get_series(ma, d_x)
            sy = get_series(mb, d_y)
            pts = []
            xs, ys = [], []
            for d, x, y in zip(d_x, sx, sy):
                if x is not None and y is not None:
                    pts.append({"date": d, "x": round(x, 2), "y": round(y, 2)})
                    xs.append(x)
                    ys.append(y)
            r, n = _safe_pearson(xs, ys)
            scatter = {
                "a": ma,
                "b": mb,
                "r": r,
                "n": n,
                "lag": lag,
                "points": pts,
            }

    return {
        "days": days,
        "lag": lag,
        "metrics": metrics,
        "matrix": corr_grid,
        "samples": sample_grid,
        "top_pairs": top_pairs[:12],
        "scatter": scatter,
    }


def get_habit_detail(conn: sqlite3.Connection, habit_id: int, days: int = 90) -> dict[str, Any] | None:
    h = conn.execute("SELECT * FROM habits WHERE id = ?", (habit_id,)).fetchone()
    if not h:
        return None
    today = date.today()
    days = max(14, min(365, int(days)))
    start_dt = today - timedelta(days=days - 1)

    rows = conn.execute(
        """
        SELECT * FROM logs
        WHERE habit_id = ? AND logged_date >= ?
        ORDER BY logged_at ASC
        """,
        (habit_id, start_dt.isoformat()),
    ).fetchall()

    all_dates_rows = conn.execute(
        "SELECT DISTINCT logged_date FROM logs WHERE habit_id = ?",
        (habit_id,),
    ).fetchall()
    all_dates = {r["logged_date"] for r in all_dates_rows}
    cur_streak, longest_streak = _compute_streaks(all_dates, today)

    daily_val: dict[str, float] = defaultdict(float)
    daily_dur: dict[str, float] = defaultdict(float)
    daily_dist: dict[str, float] = defaultdict(float)
    paces: list[dict[str, Any]] = []
    dow_counts = [0] * 7
    hour_counts = [0] * 24
    best_log = None
    best_val = -1.0

    for r in rows:
        d = r["logged_date"]
        v = float(r["value"])
        daily_val[d] += v
        if r["duration_min"]:
            daily_dur[d] += float(r["duration_min"])
        if r["distance_km"]:
            daily_dist[d] += float(r["distance_km"])
        if v > best_val:
            best_val = v
            best_log = {"date": d, "value": v, "unit": r["unit"], "raw_phrase": r["raw_phrase"], "duration_min": r["duration_min"]}
        if r["distance_km"] and r["duration_min"] and r["distance_km"] > 0:
            p = round(float(r["duration_min"]) / float(r["distance_km"]), 2)
            if 2.0 <= p <= 15.0:
                paces.append({"date": d, "pace": p, "pace_fmt": _fmt_pace(p), "distance_km": float(r["distance_km"])})
        try:
            dt_obj = datetime.fromisoformat(r["logged_at"])
            dow_counts[dt_obj.weekday()] += 1
            hour_counts[dt_obj.hour] += 1
        except ValueError:
            pass

    dates = [(start_dt + timedelta(days=i)).isoformat() for i in range(days)]
    values = [round(daily_val.get(d, 0.0), 2) for d in dates]
    ma7 = _rolling_avg(values, 7)

    # Mood impact: avg mood on days WITH this habit vs days WITHOUT
    mood_rows = conn.execute(
        "SELECT logged_date, AVG(mood) AS avg_mood FROM logs WHERE mood IS NOT NULL AND logged_date >= ? GROUP BY logged_date",
        (start_dt.isoformat(),),
    ).fetchall()
    mood_with = [float(r["avg_mood"]) for r in mood_rows if r["logged_date"] in daily_val]
    mood_without = [float(r["avg_mood"]) for r in mood_rows if r["logged_date"] not in daily_val]
    mood_delta = None
    if len(mood_with) >= 3 and len(mood_without) >= 3:
        mood_delta = round(mean(mood_with) - mean(mood_without), 2)

    # Co-occurrence lift with other habits
    all_window = conn.execute(
        "SELECT habit_id, logged_date FROM logs WHERE logged_date >= ? GROUP BY habit_id, logged_date",
        (start_dt.isoformat(),),
    ).fetchall()
    other_dates: dict[int, set[str]] = defaultdict(set)
    for r in all_window:
        if int(r["habit_id"]) != habit_id:
            other_dates[int(r["habit_id"])].add(r["logged_date"])
    this_dates = set(daily_val.keys())
    other_names = {int(r["id"]): (r["name"], r["color"]) for r in conn.execute("SELECT id, name, color FROM habits WHERE archived = 0").fetchall()}
    lifts: list[dict[str, Any]] = []
    if len(this_dates) >= 5:
        for oid, odates in other_dates.items():
            if oid not in other_names or len(odates) < 5:
                continue
            both = len(this_dates & odates)
            p_b = len(odates) / days
            p_b_given_a = both / len(this_dates)
            lift = p_b_given_a / p_b if p_b > 0 else 1.0
            if lift >= 1.15 and both >= 4:
                lifts.append({
                    "habit_id": oid,
                    "name": other_names[oid][0],
                    "color": other_names[oid][1],
                    "lift": round(lift, 2),
                    "co_pct": round(p_b_given_a * 100),
                })
        lifts.sort(key=lambda x: -x["lift"])

    done_30 = sum(1 for d in dates[-30:] if d in daily_val)
    done_7 = sum(1 for d in dates[-7:] if d in daily_val)
    done_all = sum(1 for d in dates if d in daily_val)

    recent_logs = conn.execute(
        "SELECT id, raw_phrase, value, unit, duration_min, distance_km, calories, avg_hr, mood, source, logged_at, logged_date FROM logs WHERE habit_id = ? ORDER BY logged_at DESC LIMIT 20",
        (habit_id,),
    ).fetchall()

    day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    best_dow = day_names[dow_counts.index(max(dow_counts))] if max(dow_counts) > 0 else "—"
    peak_hour = hour_counts.index(max(hour_counts)) if max(hour_counts) > 0 else None

    pace_trend_pct = None
    if len(paces) >= 6:
        first_avg = mean(p["pace"] for p in paces[: len(paces) // 3])
        last_avg = mean(p["pace"] for p in paces[-len(paces) // 3 :])
        pace_trend_pct = round(((first_avg - last_avg) / first_avg) * 100.0, 1)  # positive = faster

    return {
        "habit": {
            "id": int(h["id"]),
            "slug": h["slug"],
            "name": h["name"],
            "category": h["category"],
            "icon": h["icon"],
            "color": h["color"],
            "unit": h["unit"],
            "kind": h["kind"],
            "target_value": float(h["target_value"]),
            "frequency_per_week": int(h["frequency_per_week"]),
            "synonyms": json.loads(h["synonyms_json"] or "[]"),
        },
        "stats": {
            "current_streak": cur_streak,
            "longest_streak": longest_streak,
            "rate_7d": round((done_7 / 7.0) * 100),
            "rate_30d": round((done_30 / 30.0) * 100),
            "rate_window": round((done_all / days) * 100),
            "total_volume": round(sum(values), 2),
            "avg_on_active_day": round(sum(values) / max(1, done_all), 2),
            "total_duration_hrs": round(sum(daily_dur.values()) / 60.0, 1),
            "total_distance_km": round(sum(daily_dist.values()), 1),
            "best_day_of_week": best_dow,
            "peak_hour": f"{peak_hour:02d}:00" if peak_hour is not None else "—",
            "mood_delta": mood_delta,
            "mood_with": round(mean(mood_with), 2) if mood_with else None,
            "mood_without": round(mean(mood_without), 2) if mood_without else None,
            "best_log": best_log,
            "pace_trend_pct": pace_trend_pct,
        },
        "trend": {
            "dates": dates,
            "values": values,
            "ma7": ma7,
            "target": float(h["target_value"]),
        },
        "paces": paces,
        "dow_counts": [{"day": day_names[i], "count": dow_counts[i]} for i in range(7)],
        "paired_habits": lifts[:5],
        "recent_logs": [dict(r) for r in recent_logs],
    }


def generate_insights(
    conn: sqlite3.Connection,
    habits: dict[int, dict[str, Any]],
    rankings: list[dict[str, Any]],
    dow_profile: list[dict[str, Any]],
    delta_pct: float,
    consistency_score: int,
    days: int = 90,
) -> list[dict[str, Any]]:
    insights: list[dict[str, Any]] = []

    # 1. Momentum shift
    if abs(delta_pct) >= 3.0:
        direction = "up" if delta_pct > 0 else "down"
        insights.append({
            "type": "positive" if delta_pct > 0 else "warning",
            "tag": "Momentum",
            "title": f"Consistency is {direction} {abs(delta_pct):.1f}% vs prior period",
            "detail": (
                "Your habit cadence is building strong momentum — lock it in by protecting your morning anchors."
                if delta_pct > 0
                else "A small dip compared to your previous window. Pick 2 core habits to restart tomorrow."
            ),
            "metric": f"{delta_pct:+.1f}%",
        })

    # 2. Lag-1 Sleep -> Mood / Workouts correlation
    lag_corr = get_correlations(conn, days=days, lag=1)
    best_lag = next(
        (p for p in lag_corr["top_pairs"] if p["direction"] in ("positive", "negative") and abs(p["r"]) >= 0.25),
        None,
    )
    if best_lag:
        insights.append({
            "type": "correlation",
            "tag": "Next-Day Effect",
            "title": f"{best_lag['label_a']} predicts next-day {best_lag['label_b']}",
            "detail": best_lag["summary"],
            "metric": f"r={best_lag['r']:+.2f}",
        })

    # 3. Same-day strongest correlation
    same_corr = get_correlations(conn, days=days, lag=0)
    top_same = next((p for p in same_corr["top_pairs"] if abs(p["r"]) >= 0.28), None)
    if top_same:
        insights.append({
            "type": "correlation",
            "tag": "Hidden Link",
            "title": f"{top_same['label_a']} & {top_same['label_b']} move together",
            "detail": top_same["summary"],
            "metric": f"r={top_same['r']:+.2f}",
        })

    # 4. Weakest day-of-week pattern
    if dow_profile:
        best_d = max(dow_profile, key=lambda x: x["avg_pct"])
        weak_d = min(dow_profile, key=lambda x: x["avg_pct"])
        if best_d["avg_pct"] - weak_d["avg_pct"] >= 10:
            insights.append({
                "type": "pattern",
                "tag": "Weekly Rhythm",
                "title": f"{weak_d['day']}s dip {best_d['avg_pct'] - weak_d['avg_pct']:.0f}% below {best_d['day']}s",
                "detail": f"Your peak consistency is on {best_d['day']} ({best_d['avg_pct']:.0f}%). Lower friction on {weak_d['day']}s with shorter minimum targets.",
                "metric": f"{weak_d['day']} {weak_d['avg_pct']:.0f}%",
            })

    # 5. Rising star habit
    rising = [h for h in rankings if h["delta_rate"] >= 8]
    if rising:
        top_r = max(rising, key=lambda x: x["delta_rate"])
        insights.append({
            "type": "positive",
            "tag": "Breakout Habit",
            "title": f"{top_r['name']} jumped +{top_r['delta_rate']:.0f}%",
            "detail": f"Now at {top_r['completion_rate']:.0f}% consistency with a {top_r['current_streak']}-day active streak.",
            "metric": f"+{top_r['delta_rate']:.0f}%",
        })

    # 6. Streak protection alert
    at_risk = [h for h in rankings if h["current_streak"] >= 5 and h["delta_rate"] < -4]
    if at_risk:
        r0 = at_risk[0]
        insights.append({
            "type": "warning",
            "tag": "Protect Streak",
            "title": f"Keep your {r0['current_streak']}-day {r0['name']} streak alive",
            "detail": "Even a quick minimum session logged with a short phrase keeps the chain unbroken.",
            "metric": f"{r0['current_streak']}d",
        })

    if not insights:
        insights.append({
            "type": "pattern",
            "tag": "Getting Started",
            "title": "Keep logging to unlock deep correlations",
            "detail": "Once you have 6+ days of entries, Cadence surfaces lag-1 recovery links, habit triggers, and pacing trends.",
            "metric": f"{consistency_score}/100",
        })

    return insights[:6]
