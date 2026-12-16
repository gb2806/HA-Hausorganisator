"""Reine Zeit-/Planungslogik des Hausorganisators (keine Home-Assistant-Abhängigkeit)."""
from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta
from typing import Any

from .const import SEASON_MONTHS, WEEKDAYS


# ---------------------------------------------------------------- Parser
def parse_date(value: Any) -> date | None:
    """ISO-Datum (oder datetime) -> date."""
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def parse_time(value: Any) -> time | None:
    """'HH:MM' oder 'HH:MM:SS' -> time."""
    if value in (None, ""):
        return None
    if isinstance(value, time):
        return value
    try:
        parts = [int(p) for p in str(value).split(":")]
        while len(parts) < 3:
            parts.append(0)
        return time(parts[0], parts[1], parts[2])
    except (ValueError, IndexError):
        return None


def week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


def month_bounds(d: date) -> tuple[date, date]:
    last = calendar.monthrange(d.year, d.month)[1]
    return d.replace(day=1), d.replace(day=last)


def add_months(d: date, months: int, day: int | None = None) -> date:
    """Addiert Monate; der Tag wird auf die Monatslänge begrenzt."""
    idx = d.year * 12 + (d.month - 1) + months
    year, month = divmod(idx, 12)
    month += 1
    target_day = day or d.day
    return date(year, month, min(target_day, calendar.monthrange(year, month)[1]))


# ---------------------------------------------------------------- Wiederholung
def _weekday_indexes(task: dict) -> list[int]:
    return sorted({WEEKDAYS.index(w) for w in task.get("weekdays") or [] if w in WEEKDAYS})


def uses_completion_base(task: dict) -> bool:
    """Flexible Rhythmen zählen ab Erledigung, feste (Wochentage/Monatstag) ab Fälligkeit."""
    rep = task.get("repeat_type", "once")
    base = task.get("base") or "auto"
    if base == "completion":
        return True
    if base == "fixed":
        return False
    if rep in ("daily", "every_x_days"):
        return True
    if rep in ("weekly", "every_x_weeks") and not task.get("weekdays"):
        return True
    return False


def next_due_after(task: dict, base: date) -> date | None:
    """Nächste Fälligkeit nach dem Basisdatum (None bei einmaligen Aufgaben)."""
    rep = task.get("repeat_type", "once")
    interval = max(1, int(task.get("interval") or 1))
    if rep == "once":
        return None
    if rep == "daily":
        return base + timedelta(days=1)
    if rep == "every_x_days":
        return base + timedelta(days=interval)
    if rep in ("weekly", "every_x_weeks"):
        weeks = 1 if rep == "weekly" else interval
        wds = _weekday_indexes(task)
        if not wds:
            return base + timedelta(weeks=weeks)
        monday = week_start(base)
        for w in wds:
            cand = monday + timedelta(days=w)
            if cand > base:
                return cand
        return monday + timedelta(weeks=weeks, days=wds[0])
    if rep in ("monthly", "every_x_months"):
        months = 1 if rep == "monthly" else interval
        dom = int(task.get("day_of_month") or 0) or base.day
        return add_months(base.replace(day=1), months, dom)
    return None


# ---------------------------------------------------------------- Präferenzen
def _weekend_applicable(task: dict) -> bool:
    rep = task.get("repeat_type", "once")
    if rep in ("daily",):
        return False
    if rep == "every_x_days" and int(task.get("interval") or 1) < 7:
        return False
    return True


def apply_weekend_pref(d: date, today: date) -> date:
    """Schiebt ein Werktagsdatum auf das nächstgelegene Wochenende (nie in die Vergangenheit)."""
    if d.weekday() >= 5:
        return d
    next_sat = d + timedelta(days=5 - d.weekday())
    prev_sun = d - timedelta(days=d.weekday() + 1)
    best = prev_sun if (d - prev_sun) < (next_sat - d) else next_sat
    return best if best >= today else next_sat


def active_months(task: dict) -> set[int]:
    months: set[int] = set()
    for s in task.get("seasons") or []:
        months.update(SEASON_MONTHS.get(s, []))
    for m in task.get("months") or []:
        try:
            months.add(int(m))
        except (TypeError, ValueError):
            pass
    return months


def season_active(task: dict, d: date) -> bool:
    months = active_months(task)
    return not months or d.month in months


def shift_to_season(task: dict, d: date) -> date:
    """Erster Tag des nächsten aktiven Monats (falls d außerhalb der Saison liegt)."""
    if season_active(task, d):
        return d
    cur = d
    for _ in range(14):
        cur = add_months(cur.replace(day=1), 1, 1)
        if season_active(task, cur):
            return cur
    return d


def finalize_due(task: dict, d: date | None, today: date) -> date | None:
    """Wendet Wochenend- und Saisonpräferenz auf ein berechnetes Datum an."""
    if d is None:
        return None
    if task.get("weekend_pref") and _weekend_applicable(task):
        d = apply_weekend_pref(d, today)
    if not season_active(task, d):
        d = shift_to_season(task, d)
    return d


def project_dates(task: dict, start: date, end: date, limit: int = 400) -> list[date]:
    """Voraussichtliche Fälligkeiten im Bereich [start, end) – für den Kalender."""
    d = parse_date(task.get("next_due"))
    out: list[date] = []
    count = 0
    while d is not None and d < end and count < limit:
        if d >= start:
            out.append(d)
        nxt = next_due_after(task, d)
        if nxt is None or nxt <= d:
            break
        d = finalize_due(task, nxt, d)
        count += 1
    return out


# ---------------------------------------------------------------- Zeitfenster / Ruhezeiten
def in_window(task: dict, now_t: time) -> bool:
    start, end = parse_time(task.get("window_start")), parse_time(task.get("window_end"))
    if not start and not end:
        return True
    if start and end:
        return start <= now_t <= end if start <= end else (now_t >= start or now_t <= end)
    if start:
        return now_t >= start
    return now_t <= end  # type: ignore[operator]


def in_quiet_hours(now_t: time, start: Any, end: Any) -> bool:
    s, e = parse_time(start), parse_time(end)
    if not s or not e or s == e:
        return False
    return s <= now_t < e if s < e else (now_t >= s or now_t < e)


# ---------------------------------------------------------------- Eskalation
def escalation_level(task: dict, today: date, days2: int, days3: int) -> int:
    """0 = nicht fällig, 1 = fällig, 2 = Erinnerung, 3 = kritisch/überfällig."""
    due = parse_date(task.get("next_due"))
    if due is None or due > today:
        return 0
    overdue = (today - due).days
    if overdue >= days3 or (task.get("critical") and overdue >= days2):
        return 3
    if overdue >= days2:
        return 2
    return 1


# ---------------------------------------------------------------- Statistik
def period_stats(history: list[dict], start: date, end: date) -> dict[str, dict]:
    """Erledigte Aufgaben/Punkte/Minuten je Person im Zeitraum (inkl. Punkte-Ausgleich)."""
    s, e = start.isoformat(), end.isoformat()
    out: dict[str, dict] = {}
    for h in history:
        d = h.get("date") or ""
        if not (s <= d <= e):
            continue
        pid = h.get("person_id")
        if not pid:
            continue
        row = out.setdefault(pid, {"done": 0, "points": 0, "minutes": 0, "on_time": 0})
        row["points"] += h.get("points", 0)
        if h.get("type", "done") == "done":
            row["done"] += 1
            row["minutes"] += h.get("minutes", 0)
            row["on_time"] += 1 if h.get("on_time") else 0
    return out


def streaks(history: list[dict], person_id: str, today: date) -> tuple[int, int]:
    """(Tages-Streak, Wochen-Streak) ununterbrochen pünktlich erledigter Tage/Wochen."""
    days = {h["date"] for h in history
            if h.get("type", "done") == "done" and h.get("person_id") == person_id and h.get("on_time")}
    d = today if today.isoformat() in days else today - timedelta(days=1)
    day_streak = 0
    while d.isoformat() in days:
        day_streak += 1
        d -= timedelta(days=1)
    weeks = {week_start(parse_date(x)).isoformat() for x in days if parse_date(x)}
    w = week_start(today)
    if w.isoformat() not in weeks:
        w -= timedelta(weeks=1)
    week_streak = 0
    while w.isoformat() in weeks:
        week_streak += 1
        w -= timedelta(weeks=1)
    return day_streak, week_streak


# ---------------------------------------------------------------- Text <-> Struktur
def parse_subtasks_text(text: str | None, existing: list[dict] | None = None) -> list[dict]:
    done = {s["name"]: s.get("done", False) for s in existing or []}
    out: list[dict] = []
    for line in (text or "").splitlines():
        name = line.strip()
        if name:
            out.append({"id": f"s{len(out) + 1}", "name": name, "done": done.get(name, False)})
    return out


def subtasks_to_text(subtasks: list[dict]) -> str:
    return "\n".join(s["name"] for s in subtasks or [])


def _to_int(value: str, default: int | None) -> int | None:
    try:
        return int(float(value.strip().replace(",", ".")))
    except (ValueError, AttributeError):
        return default


def parse_supplies_text(text: str | None, existing: list[dict] | None = None) -> list[dict]:
    """Zeilenformat: Name;Bestand;Mindestbestand;Verbrauch pro Erledigung (alles außer Name optional)."""
    old = {s["name"]: s for s in existing or []}
    out: list[dict] = []
    for line in (text or "").splitlines():
        parts = [p.strip() for p in line.split(";")]
        if not parts or not parts[0]:
            continue
        name = parts[0]
        stock = _to_int(parts[1], None) if len(parts) > 1 and parts[1] else None
        minimum = _to_int(parts[2], 0) if len(parts) > 2 and parts[2] else 0
        use = _to_int(parts[3], 1) if len(parts) > 3 and parts[3] else 1
        out.append({"name": name, "stock": stock, "min": minimum or 0, "use": use or 1,
                    "requested": old.get(name, {}).get("requested", False)})
    return out


def supplies_to_text(supplies: list[dict]) -> str:
    lines = []
    for s in supplies or []:
        stock = "" if s.get("stock") is None else s["stock"]
        lines.append(f"{s['name']};{stock};{s.get('min', 0)};{s.get('use', 1)}")
    return "\n".join(lines)
