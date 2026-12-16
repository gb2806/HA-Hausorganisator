"""Koordinator: Fachlogik, Berechnung der Tages-/Wochen-/Monatsübersichten und alle Aktionen."""
from __future__ import annotations

import copy
import json
import logging
import uuid
from datetime import date, datetime, time, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util
from homeassistant.util.yaml import dump as yaml_dump
from homeassistant.util.yaml import parse_yaml

from .const import (
    AREA_DEFAULTS,
    BAD_WEATHER,
    CONF_ESC_DAYS_2,
    CONF_ESC_DAYS_3,
    CONF_MONTHLY_GOAL,
    CONF_QUICK_WIN_MINUTES,
    CONF_QUIET_END,
    CONF_QUIET_START,
    CONF_SHOPPING_LIST_ENTITY,
    CONF_SPREAD_DAYS,
    CONF_WEATHER_ENTITY,
    DOMAIN,
    EVENT_MODE_CHANGED,
    EVENT_SUPPLY_LOW,
    EVENT_TASK_COMPLETED,
    EVENT_TASK_ESCALATED,
    EVENT_TASK_REMINDER,
    EVENT_TASK_SNOOZED,
    EVENT_TASK_SWAPPED,
    EVENT_TASK_WEATHER_POSTPONED,
    EVENT_WARRANTY_EXPIRING,
    HIDDEN_STATES,
    PERSON_DEFAULTS,
    TASK_DEFAULTS,
    UPDATE_INTERVAL_SECONDS,
)
from .scheduler import (
    escalation_level,
    finalize_due,
    in_quiet_hours,
    in_window,
    month_bounds,
    next_due_after,
    parse_date,
    parse_time,
    period_stats,
    season_active,
    shift_to_season,
    streaks,
    uses_completion_base,
    week_start,
)
from .storage import HausStore

_LOGGER = logging.getLogger(__name__)

ACTIONABLE = ("due", "overdue")


class HausCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Berechnet Zustände aller Aufgaben und stellt sie den Entitäten bereit."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, store: HausStore) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=timedelta(seconds=UPDATE_INTERVAL_SECONDS),
        )
        self.store = store

    # ================================================================ Zugriffe
    @property
    def areas(self) -> dict[str, dict]:
        return self.store.areas

    @property
    def persons(self) -> dict[str, dict]:
        return self.store.persons

    @property
    def tasks(self) -> dict[str, dict]:
        return self.store.tasks

    @property
    def modes(self) -> dict[str, Any]:
        return self.store.data["modes"]

    @property
    def settings(self) -> dict[str, Any]:
        return self.store.data["settings"]

    @property
    def history(self) -> list[dict]:
        return self.store.data["history"]

    def area_name(self, area_id: str | None) -> str | None:
        return self.areas.get(area_id, {}).get("name") if area_id else None

    def person_name(self, person_id: str | None) -> str | None:
        return self.persons.get(person_id, {}).get("name") if person_id else None

    # ================================================================ Auflösung von Referenzen
    def resolve_person(self, ref: Any, required: bool = True) -> str | None:
        if ref in (None, ""):
            if required:
                raise ServiceValidationError("Es wurde keine Person angegeben.")
            return None
        text = str(ref).strip()
        if text in self.persons:
            return text
        low = text.lower()
        for pid, p in self.persons.items():
            if p["name"].lower() == low or (p.get("person_entity") or "").lower() == low:
                return pid
        raise ServiceValidationError(f"Person '{ref}' wurde nicht gefunden.")

    def resolve_task(self, ref: Any) -> str:
        if ref in (None, ""):
            raise ServiceValidationError("Es wurde keine Aufgabe angegeben.")
        text = str(ref).strip()
        if text in self.tasks:
            return text
        low = text.lower()
        matches = [tid for tid, t in self.tasks.items() if t["name"].lower() == low]
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            raise ServiceValidationError(f"Aufgabenname '{ref}' ist mehrdeutig – bitte die ID verwenden.")
        raise ServiceValidationError(f"Aufgabe '{ref}' wurde nicht gefunden.")

    # ================================================================ Bewertung einzelner Aufgaben
    def _paused(self, task: dict) -> bool:
        if self.modes.get("vacation"):
            return True
        pid = task.get("person_id")
        return bool(pid and self.persons.get(pid, {}).get("vacation"))

    def _pending(self, tid: str, today: date) -> bool:
        """Ist die (Vorgänger-)Aufgabe aktiv und heute oder früher fällig?"""
        t = self.tasks.get(tid)
        if not t or not t["enabled"] or self._paused(t):
            return False
        if self.modes.get("emergency") and not t["critical"]:
            return False
        if not season_active(t, today):
            return False
        due = parse_date(t["next_due"])
        return due is not None and due <= today

    def _optimal_now(self, task: dict) -> bool | None:
        entity = task.get("energy_entity")
        if not entity:
            return None
        state = self.hass.states.get(entity)
        if state is None:
            return None
        try:
            value = float(state.state)
        except (TypeError, ValueError):
            return None
        threshold = float(task.get("energy_threshold") or 0)
        return value >= threshold if task.get("energy_mode", "above") == "above" else value <= threshold

    def _evaluate(self, tid: str, task: dict, today: date, now: datetime) -> dict:
        due = parse_date(task["next_due"])
        if task.get("repeat_type") == "on_demand" and due and due < today:
            due = today  # "Bei Bedarf" bleibt offen, wird aber nie überfällig
        grace = task.get("deadline_days")
        deadline = due + timedelta(days=int(grace)) if due and grace not in (None, "") else due
        if not task["enabled"]:
            state = "disabled"
        elif self._paused(task):
            state = "paused"
        elif self.modes.get("emergency") and not task["critical"]:
            state = "emergency_hidden"
        elif not season_active(task, today):
            state = "off_season"
        elif due is None:
            state = "unscheduled"
        elif due > today:
            state = "upcoming"
        else:
            remind = dt_util.parse_datetime(task["remind_at"]) if task.get("remind_at") else None
            dep = task.get("depends_on")
            if dep and self._pending(dep, today):
                state = "blocked"
            elif remind and now < remind:
                state = "later"
            elif not in_window(task, now.time()):
                state = "waiting_window"
            else:
                state = "overdue" if deadline < today else "due"
        overdue_days = (today - deadline).days if due and deadline and deadline < today else 0
        level = 0
        if state in ACTIONABLE:
            level = escalation_level(
                task, today, int(self.settings[CONF_ESC_DAYS_2]), int(self.settings[CONF_ESC_DAYS_3])
            )
        dep_task = self.tasks.get(task.get("depends_on") or "")
        return {
            "id": tid,
            "name": task["name"],
            "area_id": task.get("area_id"),
            "area": self.area_name(task.get("area_id")),
            "person_id": task.get("person_id"),
            "person": self.person_name(task.get("person_id")),
            "due": due,
            "deadline": deadline if grace not in (None, "") else None,
            "state": state,
            "overdue_days": overdue_days,
            "escalation": level,
            "minutes": int(task.get("duration_min") or 0),
            "points": int(task.get("points") or 0),
            "critical": bool(task.get("critical")),
            "energy": task.get("energy", "normal"),
            "blocked_by": dep_task["name"] if dep_task and state == "blocked" else None,
            "optimal_now": self._optimal_now(task),
            "completed_today": task.get("last_done") == today.isoformat(),
        }

    # ================================================================ Wartung (läuft bei jedem Refresh)
    def _weather_bad(self) -> bool:
        entity = self.settings.get(CONF_WEATHER_ENTITY)
        if not entity:
            return False
        state = self.hass.states.get(entity)
        return bool(state and state.state in BAD_WEATHER)

    def _is_home(self, person: dict) -> bool | None:
        entity = person.get("person_entity")
        if not entity:
            return None
        state = self.hass.states.get(entity)
        return None if state is None else state.state == "home"

    def _anyone_home(self) -> bool | None:
        known = [h for h in (self._is_home(p) for p in self.persons.values()) if h is not None]
        return any(known) if known else None

    def _notify_context(self, task: dict, level: int, now: datetime) -> dict:
        pid = task.get("person_id")
        person = self.persons.get(pid) if pid else None
        home = self._is_home(person) if person else self._anyone_home()
        quiet = in_quiet_hours(now.time(), self.settings[CONF_QUIET_START], self.settings[CONF_QUIET_END])
        bypass = bool(task.get("critical")) and level >= 3
        return {
            "person_home": home,
            "quiet_hours": quiet,
            "should_notify": home is not False and (not quiet or bypass),
            "notify_service": person.get("notify_service") if person else None,
        }

    def _event_data(self, tid: str, task: dict) -> dict:
        due = parse_date(task["next_due"])
        return {
            "task_id": tid,
            "task": task["name"],
            "area_id": task.get("area_id"),
            "area": self.area_name(task.get("area_id")),
            "person_id": task.get("person_id"),
            "person": self.person_name(task.get("person_id")),
            "due": due.isoformat() if due else None,
            "critical": bool(task.get("critical")),
        }

    def _maintenance(self, now: datetime) -> bool:
        """Tageswechsel, Wetter-Verschiebung, Wiedervorlagen. True, wenn Daten geändert wurden."""
        today = now.date()
        changed = False
        meta = self.store.data["meta"]

        if meta.get("last_rollover") != today.isoformat():
            meta["last_rollover"] = today.isoformat()
            changed = True
            for task in self.tasks.values():
                due = parse_date(task["next_due"])
                if due and due <= today and not season_active(task, today):
                    task["next_due"] = shift_to_season(task, today).isoformat()
                remind = dt_util.parse_datetime(task["remind_at"]) if task.get("remind_at") else None
                if remind and remind.date() < today:
                    task["remind_at"] = None
            self._check_warranties(today)

        if self._weather_bad():
            for tid, task in self.tasks.items():
                due = parse_date(task["next_due"])
                if task["weather_dependent"] and task["enabled"] and due and due <= today and not self._paused(task):
                    task["next_due"] = (today + timedelta(days=1)).isoformat()
                    changed = True
                    self.hass.bus.async_fire(EVENT_TASK_WEATHER_POSTPONED, self._event_data(tid, task))

        for tid, task in self.tasks.items():
            remind = dt_util.parse_datetime(task["remind_at"]) if task.get("remind_at") else None
            if remind and now >= remind:
                task["remind_at"] = None
                changed = True
                self.hass.bus.async_fire(EVENT_TASK_REMINDER, self._event_data(tid, task))
        return changed

    def _check_warranties(self, today: date) -> None:
        notified = self.store.data["meta"].setdefault("warranty_notified", {})
        for tid, task in self.tasks.items():
            until = parse_date(task.get("warranty_until"))
            if not until:
                continue
            days_left = (until - today).days
            if 0 <= days_left <= int(task.get("warranty_warning_days") or 30) and notified.get(tid) != until.isoformat():
                notified[tid] = until.isoformat()
                data = self._event_data(tid, task)
                data.update({"warranty_until": until.isoformat(), "days_left": days_left,
                             "note": task.get("maintenance_note")})
                self.hass.bus.async_fire(EVENT_WARRANTY_EXPIRING, data)

    def _process_escalations(self, views: dict[str, dict], now: datetime) -> bool:
        changed = False
        for tid, view in views.items():
            task = self.tasks[tid]
            if view["state"] not in ACTIONABLE:
                if task["escalation_notified"] and view["state"] in ("upcoming", "unscheduled", "disabled"):
                    task["escalation_notified"] = 0
                    changed = True
                continue
            level = view["escalation"]
            if level > task["escalation_notified"]:
                ctx = self._notify_context(task, level, now)
                if ctx["should_notify"]:
                    task["escalation_notified"] = level
                    changed = True
                    data = self._event_data(tid, task)
                    data.update(ctx)
                    data.update({"level": level, "overdue_days": view["overdue_days"]})
                    self.hass.bus.async_fire(EVENT_TASK_ESCALATED, data)
        return changed

    # ================================================================ Snapshot
    async def _async_update_data(self) -> dict[str, Any]:
        try:
            now = dt_util.now()
            changed = self._maintenance(now)
            snapshot = self._build_snapshot(now)
            if self._process_escalations(snapshot["views"], now):
                changed = True
            if changed:
                self.store.schedule_save()
            return snapshot
        except Exception as err:  # noqa: BLE001
            raise UpdateFailed(f"Berechnung fehlgeschlagen: {err}") from err

    @staticmethod
    def _item(v: dict) -> dict:
        return {
            "id": v["id"], "name": v["name"], "area": v["area"], "person": v["person"],
            "due": v["due"].isoformat() if v["due"] else None, "minutes": v["minutes"],
            "points": v["points"], "state": v["state"], "critical": v["critical"],
        }

    def _summary(self, views: dict[str, dict], start: date, end: date, today: date) -> dict:
        items = [v for v in views.values() if v["state"] not in HIDDEN_STATES and v["due"] and v["due"] <= end]
        open_items = [v for v in items if v["state"] != "blocked"]
        stats = period_stats(self.history, start, min(end, today))
        per_person = {
            pid: {"name": self.person_name(pid), **row} for pid, row in stats.items() if pid in self.persons
        }
        ordered = sorted(items, key=lambda v: (v["due"], not v["critical"], v["name"].lower()))
        return {
            "start": start.isoformat(),
            "end": end.isoformat(),
            "open": len(open_items),
            "done": sum(r["done"] for r in stats.values()),
            "overdue": sum(1 for v in items if v["state"] == "overdue"),
            "blocked": sum(1 for v in items if v["state"] == "blocked"),
            "critical_open": sum(1 for v in open_items if v["critical"]),
            "total_minutes": sum(v["minutes"] for v in open_items),
            "open_points": sum(v["points"] for v in open_items),
            "points_done": sum(r["points"] for r in stats.values()),
            "per_person": per_person,
            "items": [self._item(v) for v in ordered[:25]],
        }

    def _build_snapshot(self, now: datetime) -> dict[str, Any]:
        today = now.date()
        views = {tid: self._evaluate(tid, t, today, now) for tid, t in self.tasks.items()}
        w_start = week_start(today)
        w_end = w_start + timedelta(days=6)
        m_start, m_end = month_bounds(today)

        day = self._summary(views, today, today, today)
        week = self._summary(views, w_start, w_end, today)
        month = self._summary(views, m_start, m_end, today)

        week_stats = period_stats(self.history, w_start, today)
        month_stats = period_stats(self.history, m_start, today)
        default_goal = int(self.settings[CONF_MONTHLY_GOAL] or 0)
        fairness: dict[str, dict] = {}
        for pid, person in self.persons.items():
            d_streak, w_streak = streaks(self.history, pid, today)
            goal = int(person.get("monthly_goal") or default_goal)
            m_points = month_stats.get(pid, {}).get("points", 0)
            fairness[pid] = {
                "name": person["name"],
                "week": week_stats.get(pid, {"done": 0, "points": 0, "minutes": 0, "on_time": 0}),
                "month": month_stats.get(pid, {"done": 0, "points": 0, "minutes": 0, "on_time": 0}),
                "streak_days": d_streak,
                "streak_weeks": w_streak,
                "goal": goal,
                "goal_progress": round(100 * m_points / goal) if goal else None,
                "goal_reached": bool(goal) and m_points >= goal,
                "reward": person.get("reward") or "",
                "open_assigned": sum(1 for v in views.values()
                                     if v["person_id"] == pid and v["state"] in ACTIONABLE),
                "vacation": bool(person.get("vacation")),
            }
        points = [f["week"]["points"] for f in fairness.values()]
        score = round(100 * min(points) / max(points)) if len(points) >= 2 and max(points) > 0 else None

        return {
            "today": today,
            "now": now,
            "views": views,
            "day": day,
            "week": week,
            "month": month,
            "fairness": fairness,
            "fairness_score": score,
            "review": self._build_review(views, today, w_start),
            "energy": self._build_energy(views),
            "maintenance": self._build_maintenance(views, today),
            "escalations": [self._item(v) | {"level": v["escalation"]}
                            for v in views.values() if v["escalation"] >= 2],
            "modes": dict(self.modes),
        }

    def _build_review(self, views: dict[str, dict], today: date, w_start: date) -> dict:
        w_end = w_start + timedelta(days=6)
        last_start = w_start - timedelta(days=7)
        done_this = [h for h in self.history if h.get("type", "done") == "done"
                     and w_start.isoformat() <= h["date"] <= today.isoformat()]
        last_stats = period_stats(self.history, last_start, w_start - timedelta(days=1))
        visible = [v for v in views.values() if v["state"] not in HIDDEN_STATES and v["due"]]
        return {
            "week_start": w_start.isoformat(),
            "week_end": w_end.isoformat(),
            "done_count": len(done_this),
            "done": [{"task": h["task_name"], "person": self.person_name(h.get("person_id")),
                      "date": h["date"], "on_time": h.get("on_time")} for h in done_this[-30:]],
            "points": sum(h.get("points", 0) for h in done_this),
            "still_open": [self._item(v) for v in visible if v["due"] < w_start][:20],
            "this_week_open": [self._item(v) for v in visible if w_start <= v["due"] <= w_end][:25],
            "next_week": [self._item(v) for v in visible
                          if w_end < v["due"] <= w_end + timedelta(days=7)][:25],
            "last_week": {
                "done": sum(r["done"] for r in last_stats.values()),
                "points": sum(r["points"] for r in last_stats.values()),
                "per_person": {self.person_name(p) or p: r for p, r in last_stats.items()},
            },
        }

    def _build_energy(self, views: dict[str, dict]) -> dict:
        level = self.modes.get("energy_level", "normal")
        quick = int(self.settings[CONF_QUICK_WIN_MINUTES])
        pool = [v for v in views.values() if v["state"] in ACTIONABLE]
        if level == "low":
            pool = [v for v in pool if v["energy"] == "low" or (v["minutes"] <= quick and v["points"] <= 2)]
            pool.sort(key=lambda v: (not v["critical"], v["minutes"]))
        elif level == "normal":
            pool = [v for v in pool if v["energy"] in ("low", "normal")]
            pool.sort(key=lambda v: (not v["critical"], -v["overdue_days"], v["minutes"]))
        else:
            pool.sort(key=lambda v: (not v["critical"], -v["points"], -v["overdue_days"]))
        optimal = [v for v in views.values() if v["optimal_now"] and v["state"] in ACTIONABLE]
        return {
            "level": level,
            "recommended": [self._item(v) for v in pool[:10]],
            "optimal_now": [self._item(v) for v in optimal[:10]],
        }

    def _build_maintenance(self, views: dict[str, dict], today: date) -> list[dict]:
        out = []
        for tid, task in self.tasks.items():
            until = parse_date(task.get("warranty_until"))
            note = task.get("maintenance_note")
            if not until and not note:
                continue
            days_left = (until - today).days if until else None
            soon = days_left is not None and days_left <= int(task.get("warranty_warning_days") or 30)
            if soon or (note and views[tid]["state"] in ACTIONABLE):
                out.append({"id": tid, "name": task["name"], "note": note,
                            "warranty_until": until.isoformat() if until else None,
                            "days_left": days_left, "state": views[tid]["state"]})
        return out

    # ================================================================ Listen (todo / Kalender)
    def _label(self, v: dict) -> str:
        text = f"{v['area']}: {v['name']}" if v["area"] else v["name"]
        if v["blocked_by"]:
            text += f" (wartet auf {v['blocked_by']})"
        return text

    def _describe(self, tid: str, v: dict) -> str:
        task = self.tasks[tid]
        lines = []
        if task.get("notes"):
            lines.append(task["notes"])
        meta = [f"{v['minutes']} Min", f"{v['points']} Pkt", f"Energie: {v['energy']}"]
        if v["person"]:
            meta.append(f"Zuständig: {v['person']}")
        if v["critical"]:
            meta.append("kritisch")
        lines.append(" · ".join(meta))
        for s in task.get("subtasks") or []:
            lines.append(f"{'☑' if s.get('done') else '☐'} {s['name']}")
        if task.get("maintenance_note"):
            lines.append(f"Wartung: {task['maintenance_note']}")
        return "\n".join(lines)

    def _dep_depth(self, tid: str) -> int:
        depth, seen, cur = 0, set(), self.tasks[tid].get("depends_on")
        while cur and cur in self.tasks and cur not in seen:
            depth += 1
            seen.add(cur)
            cur = self.tasks[cur].get("depends_on")
        return depth

    def list_items(self, scope: str, person_id: str | None = None) -> list[dict]:
        """Liefert Einträge für die todo-Entitäten: {uid, summary, due, completed, description}."""
        data = self.data
        if not data:
            return []
        views: dict[str, dict] = data["views"]
        today: date = data["today"]
        quick = int(self.settings[CONF_QUICK_WIN_MINUTES])
        w_end = week_start(today) + timedelta(days=6)
        m_end = month_bounds(today)[1]
        open_views: list[dict] = []
        done_views: list[dict] = []

        if scope in ("today", "person"):
            open_views = [v for v in views.values() if v["state"] in ACTIONABLE
                          and (scope == "today" or v["person_id"] == person_id)]
            done_views = [v for v in views.values() if v["completed_today"] and v["state"] != "disabled"
                          and (scope == "today" or v["person_id"] == person_id)]
        elif scope in ("week", "month"):
            end = w_end if scope == "week" else m_end
            open_views = [v for v in views.values()
                          if v["state"] not in HIDDEN_STATES and v["due"] and v["due"] <= end]
        elif scope == "quick":
            open_views = sorted((v for v in views.values()
                                 if v["state"] in ACTIONABLE and 0 < v["minutes"] <= quick),
                                key=lambda v: (v["minutes"], not v["critical"]))
        elif scope == "guests":
            guest_mode = bool(self.modes.get("guest"))
            for v in views.values():
                area = self.areas.get(v["area_id"] or "")
                if not area or not area.get("guest_visible"):
                    continue
                if v["state"] in ("disabled", "off_season", "unscheduled"):
                    continue
                if v["completed_today"] and guest_mode:
                    done_views.append(v)
                elif guest_mode or v["state"] in ACTIONABLE:
                    open_views.append(v)
            open_views.sort(key=lambda v: (self._dep_depth(v["id"]), not v["critical"],
                                           -v["overdue_days"], v["minutes"]))
        if scope not in ("quick", "guests"):
            open_views.sort(key=lambda v: (v["due"] or today, not v["critical"], v["name"].lower()))

        out = [{"uid": v["id"], "summary": self._label(v), "due": v["due"], "completed": False,
                "description": self._describe(v["id"], v)} for v in open_views]
        out += [{"uid": v["id"], "summary": self._label(v), "due": today, "completed": True,
                 "description": self._describe(v["id"], v)} for v in done_views
                if v["id"] not in {o["uid"] for o in out}]
        return out

    # ================================================================ Aktionen
    async def _add_to_shopping_list(self, task: dict, supply: dict) -> None:
        self.hass.bus.async_fire(EVENT_SUPPLY_LOW, {
            "task": task["name"], "item": supply["name"], "stock": supply.get("stock")})
        entity = self.settings.get(CONF_SHOPPING_LIST_ENTITY)
        supply["requested"] = True
        if not entity:
            _LOGGER.warning("Keine Einkaufsliste konfiguriert – '%s' nicht eingetragen", supply["name"])
            return
        try:
            await self.hass.services.async_call(
                "todo", "add_item",
                {"entity_id": entity, "item": supply["name"], "description": f"Für: {task['name']}"},
                blocking=True,
            )
        except HomeAssistantError as err:
            supply["requested"] = False
            _LOGGER.error("Einkaufsliste konnte nicht aktualisiert werden: %s", err)

    async def async_complete_task(self, task_ref: Any, person_ref: Any = None) -> None:
        tid = self.resolve_task(task_ref)
        task = self.tasks[tid]
        now = dt_util.now()
        today = now.date()
        pid = self.resolve_person(person_ref, required=False) or task.get("person_id")
        due = parse_date(task["next_due"])
        on_time = due is None or due >= today

        # Stand vor dem Abhaken merken, damit es rückgängig gemacht werden kann (nur die letzte Erledigung)
        for old in self.history:
            if old.get("task_id") == tid:
                old.pop("undo", None)
        before = {key: copy.deepcopy(task.get(key)) for key in (
            "next_due", "person_id", "last_done", "last_done_by", "remind_at", "escalation_notified",
            "subtasks", "supplies")}

        self.store.add_history({
            "undo": before,
            "id": uuid.uuid4().hex[:10], "type": "done", "task_id": tid, "task_name": task["name"],
            "person_id": pid, "area_id": task.get("area_id"), "date": today.isoformat(),
            "ts": now.isoformat(timespec="seconds"), "points": int(task["points"]),
            "minutes": int(task["duration_min"]), "on_time": on_time,
        })

        for sub in task.get("subtasks") or []:
            sub["done"] = False
        if uses_completion_base(task):
            nxt = next_due_after(task, today)
        else:
            nxt = next_due_after(task, due or today)
            for _ in range(400):   # fester Tag: den Rhythmus beibehalten, aber nie in der Vergangenheit
                if nxt is None or nxt > today:
                    break
                nxt = next_due_after(task, nxt)
        nxt = finalize_due(task, nxt, today)
        task["next_due"] = nxt.isoformat() if nxt else None
        task["last_done"] = today.isoformat()
        task["last_done_by"] = pid
        task["remind_at"] = None
        task["escalation_notified"] = 0

        rotation = [p for p in task.get("rotation", []) if p in self.persons]
        if len(rotation) >= 2:
            current = task["person_id"] if task.get("person_id") in rotation else pid
            idx = rotation.index(current) if current in rotation else -1
            task["person_id"] = rotation[(idx + 1) % len(rotation)]

        for supply in task.get("supplies") or []:
            if supply.get("stock") is None:
                continue
            supply["stock"] = max(0, int(supply["stock"]) - int(supply.get("use", 1)))
            if supply["stock"] <= int(supply.get("min", 0)) and not supply.get("requested"):
                await self._add_to_shopping_list(task, supply)

        data = self._event_data(tid, task)
        data.update({"completed_by_id": pid, "completed_by": self.person_name(pid),
                     "on_time": on_time, "points": int(task["points"]),
                     "next_due": task["next_due"], "next_person": self.person_name(task.get("person_id"))})
        self.hass.bus.async_fire(EVENT_TASK_COMPLETED, data)
        if task.get("temp"):   # einmaliger Termin: komplett entfernen
            for old in self.history:
                if old.get("task_id") == tid:
                    old.pop("undo", None)
            self.store.remove_task(tid)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_undo(self, history_id: str) -> None:
        """Nimmt eine heutige Erledigung zurück."""
        entry = next((e for e in self.history if e.get("id") == history_id), None)
        today = dt_util.now().date().isoformat()
        task = self.tasks.get(entry.get("task_id")) if entry else None
        if not entry or not task or "undo" not in entry or entry["date"] != today:
            raise ServiceValidationError("Das lässt sich nicht mehr rückgängig machen.")
        task.update(copy.deepcopy(entry["undo"]))
        self.history.remove(entry)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_request_task(self, task_ref: Any, wanted: bool = True, day: Any = None) -> None:
        """Setzt eine "Bei Bedarf"-Aufgabe auf die Liste oder nimmt sie wieder herunter."""
        tid = self.resolve_task(task_ref)
        task = self.tasks[tid]
        if task.get("repeat_type") != "on_demand":
            raise ServiceValidationError("Das geht nur bei Aufgaben vom Typ 'Bei Bedarf'.")
        today = dt_util.now().date()
        if wanted and day is not None and day < today:
            raise ServiceValidationError("Das Datum liegt in der Vergangenheit.")
        task["next_due"] = (day or today).isoformat() if wanted else None
        task["remind_at"] = None
        task["escalation_notified"] = 0
        self.store.schedule_save()
        await self.async_refresh()

    async def async_complete_subtask(self, task_ref: Any, subtask_ref: Any, done: bool = True,
                                     auto_complete: bool = True, person_ref: Any = None) -> None:
        tid = self.resolve_task(task_ref)
        task = self.tasks[tid]
        subs = task.get("subtasks") or []
        text = str(subtask_ref).strip()
        target = next((s for s in subs if s["id"] == text or s["name"].lower() == text.lower()), None)
        if target is None and text.isdigit() and 1 <= int(text) <= len(subs):
            target = subs[int(text) - 1]
        if target is None:
            raise ServiceValidationError(f"Unteraufgabe '{subtask_ref}' nicht gefunden.")
        target["done"] = bool(done)
        self.store.schedule_save()
        if auto_complete and done and all(s["done"] for s in subs):
            await self.async_complete_task(tid, person_ref)
        else:
            await self.async_refresh()

    async def async_snooze_task(self, task_ref: Any, days: int = 1) -> None:
        tid = self.resolve_task(task_ref)
        task = self.tasks[tid]
        today = dt_util.now().date()
        base = max(parse_date(task["next_due"]) or today, today)
        new_due = base + timedelta(days=max(1, int(days)))
        if not season_active(task, new_due):
            new_due = shift_to_season(task, new_due)
        task["next_due"] = new_due.isoformat()
        task["remind_at"] = None
        task["escalation_notified"] = 0
        data = self._event_data(tid, task)
        data["days"] = int(days)
        self.hass.bus.async_fire(EVENT_TASK_SNOOZED, data)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_remind_later(self, task_ref: Any, at_time: Any = None, minutes: int | None = None) -> None:
        tid = self.resolve_task(task_ref)
        now = dt_util.now()
        if minutes:
            at = now + timedelta(minutes=int(minutes))
        else:
            t = parse_time(at_time) or time(19, 0)
            at = now.replace(hour=t.hour, minute=t.minute, second=0, microsecond=0)
        if at <= now:
            raise ServiceValidationError("Der Zeitpunkt der Wiedervorlage liegt in der Vergangenheit.")
        self.tasks[tid]["remind_at"] = at.isoformat()
        self.store.schedule_save()
        await self.async_refresh()

    async def async_assign_task(self, task_ref: Any, person_ref: Any = None) -> None:
        tid = self.resolve_task(task_ref)
        self.tasks[tid]["person_id"] = self.resolve_person(person_ref, required=False)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_swap_task(self, task_ref: Any, to_ref: Any, from_ref: Any = None, swap_with: Any = None,
                              compensation: bool = False, compensation_points: int | None = None) -> None:
        tid = self.resolve_task(task_ref)
        task = self.tasks[tid]
        to_pid = self.resolve_person(to_ref)
        from_pid = self.resolve_person(from_ref, required=False) or task.get("person_id")
        transfer = 0  # Punkte, die der Abgebende an den Übernehmenden zahlt (kann negativ sein)
        task["person_id"] = to_pid
        if swap_with:
            other_id = self.resolve_task(swap_with)
            other = self.tasks[other_id]
            other["person_id"] = from_pid
            transfer = int(task["points"]) - int(other["points"])
        else:
            transfer = int(task["points"])
        if compensation_points is not None:
            transfer = int(compensation_points)
        if compensation and transfer and from_pid and from_pid != to_pid:
            now = dt_util.now()
            for person, pts in ((from_pid, -transfer), (to_pid, transfer)):
                self.store.add_history({
                    "id": uuid.uuid4().hex[:10], "type": "adjustment", "task_id": tid,
                    "task_name": task["name"], "person_id": person, "date": now.date().isoformat(),
                    "ts": now.isoformat(timespec="seconds"), "points": pts, "note": "Tausch/Abgabe"})
        data = self._event_data(tid, task)
        data.update({"from_id": from_pid, "from": self.person_name(from_pid),
                     "to_id": to_pid, "to": self.person_name(to_pid), "transfer_points": transfer if compensation else 0})
        self.hass.bus.async_fire(EVENT_TASK_SWAPPED, data)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_request_supply(self, task_ref: Any, item: str | None = None) -> None:
        task = self.tasks[self.resolve_task(task_ref)]
        matched = [s for s in task.get("supplies") or []
                   if not item or s["name"].lower() == str(item).lower()]
        if not matched:
            raise ServiceValidationError("Kein passender Artikel bei dieser Aufgabe hinterlegt.")
        for supply in matched:
            await self._add_to_shopping_list(task, supply)
        self.store.schedule_save()
        await self.async_refresh()

    async def async_restock_supply(self, task_ref: Any, item: str, stock: int) -> None:
        task = self.tasks[self.resolve_task(task_ref)]
        supply = next((s for s in task.get("supplies") or [] if s["name"].lower() == str(item).lower()), None)
        if supply is None:
            raise ServiceValidationError(f"Artikel '{item}' ist bei dieser Aufgabe nicht hinterlegt.")
        supply["stock"] = int(stock)
        supply["requested"] = False
        self.store.schedule_save()
        await self.async_refresh()

    async def async_set_energy_level(self, level: str) -> None:
        self.modes["energy_level"] = level
        self.store.schedule_save()
        await self.async_refresh()

    async def async_set_mode(self, mode: str, enabled: bool, person_ref: Any = None) -> None:
        """Urlaub (Haushalt/Person), Notfall-/Krankheitsmodus, Gästemodus."""
        pid = self.resolve_person(person_ref, required=False) if mode == "vacation" else None
        if mode == "vacation" and pid:
            was = bool(self.persons[pid].get("vacation"))
            self.persons[pid]["vacation"] = bool(enabled)
            if was and not enabled:
                self._reschedule_overdue(lambda t: t.get("person_id") == pid)
        else:
            was = bool(self.modes.get(mode))
            self.modes[mode] = bool(enabled)
            if mode == "vacation" and was and not enabled:
                self._reschedule_overdue(lambda t: True)
        self.hass.bus.async_fire(EVENT_MODE_CHANGED, {
            "mode": mode, "enabled": bool(enabled), "person": self.person_name(pid)})
        self.store.schedule_save()
        await self.async_refresh()

    def _reschedule_overdue(self, predicate) -> None:
        """Verteilt nach der Pause überfällige Aufgaben auf die nächsten Tage (kein Aufgabenberg)."""
        today = dt_util.now().date()
        spread = max(1, int(self.settings[CONF_SPREAD_DAYS]))
        overdue = [(tid, t) for tid, t in self.tasks.items()
                   if t["enabled"] and predicate(t) and (d := parse_date(t["next_due"])) and d < today]
        overdue.sort(key=lambda x: (not x[1]["critical"], parse_date(x[1]["next_due"])))
        for i, (_, task) in enumerate(overdue):
            new_due = today + timedelta(days=(i * spread) // len(overdue))
            task["next_due"] = (new_due if season_active(task, new_due) else shift_to_season(task, new_due)).isoformat()
            task["escalation_notified"] = 0

    # ================================================================ Verwaltung (Options-Flow)
    async def async_add_area(self, values: dict) -> str:
        area_id = self.store.add_area(values)
        await self.async_refresh()
        return area_id

    async def async_update_area(self, area_id: str, values: dict) -> None:
        self.store.update_area(area_id, values)
        await self.async_refresh()

    async def async_remove_area(self, area_id: str) -> None:
        self.store.remove_area(area_id)
        await self.async_refresh()

    async def async_add_person(self, values: dict) -> str:
        person_id = self.store.add_person(values)
        await self.async_refresh()
        return person_id

    async def async_update_person(self, person_id: str, values: dict) -> None:
        self.store.update_person(person_id, values)
        await self.async_refresh()

    async def async_remove_person(self, person_id: str) -> None:
        self.store.remove_person(person_id)
        registry = er.async_get(self.hass)
        for entry in er.async_entries_for_config_entry(registry, self.config_entry.entry_id):
            if entry.unique_id.endswith(f"_{person_id}"):
                registry.async_remove(entry.entity_id)
        await self.async_refresh()

    async def async_add_task(self, values: dict) -> str:
        task_id = self.store.add_task(values)
        await self.async_refresh()
        return task_id

    async def async_update_task(self, task_id: str, values: dict) -> None:
        self.store.update_task(task_id, values)
        await self.async_refresh()

    async def async_remove_task(self, task_id: str) -> None:
        self.store.remove_task(task_id)
        await self.async_refresh()

    async def async_update_settings(self, values: dict) -> None:
        self.settings.update(values)
        self.store.schedule_save()
        await self.async_refresh()

    # ================================================================ Export / Import
    def build_export(self, include_history: bool = False, include_settings: bool = True) -> dict:
        tasks = []
        skip = {"area_id", "person_id", "rotation", "depends_on", "escalation_notified", "created"}
        for tid, t in self.tasks.items():
            entry = {k: copy.deepcopy(v) for k, v in t.items() if k not in skip}
            entry.update({
                "id": tid,
                "area": self.area_name(t.get("area_id")),
                "person": self.person_name(t.get("person_id")),
                "rotation": [self.person_name(p) for p in t.get("rotation", []) if p in self.persons],
                "depends_on": self.tasks.get(t.get("depends_on") or "", {}).get("name"),
            })
            tasks.append(entry)
        export: dict[str, Any] = {
            "version": 1,
            "exported_at": dt_util.now().isoformat(timespec="seconds"),
            "areas": [{"id": i, **a} for i, a in self.areas.items()],
            "persons": [{"id": i, **p} for i, p in self.persons.items()],
            "tasks": tasks,
        }
        if include_settings:
            export["settings"] = copy.deepcopy(self.settings)
            export["modes"] = copy.deepcopy(self.modes)
        if include_history:
            export["history"] = copy.deepcopy(self.history)
        return json.loads(json.dumps(export, default=str))

    async def async_export(self, fmt: str = "json", path: str | None = None, include_history: bool = False) -> dict:
        data = self.build_export(include_history)
        text = json.dumps(data, ensure_ascii=False, indent=2) if fmt == "json" else yaml_dump(data)
        result: dict[str, Any] = {"format": fmt, "counts": {
            "areas": len(data["areas"]), "persons": len(data["persons"]), "tasks": len(data["tasks"])}}
        if path:
            full = path if path.startswith("/") else self.hass.config.path(path)
            if not self.hass.config.is_allowed_path(full):
                raise ServiceValidationError(
                    f"Pfad '{full}' ist nicht erlaubt (siehe allowlist_external_dirs in der configuration.yaml).")
            await self.hass.async_add_executor_job(self._write_file, full, text)
            result["path"] = full
        else:
            result["content"] = text
        return result

    @staticmethod
    def _write_file(path: str, text: str) -> None:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    @staticmethod
    def _read_file(path: str) -> str:
        with open(path, encoding="utf-8") as fh:
            return fh.read()

    async def async_import(self, data: Any = None, content: str | None = None, path: str | None = None,
                           mode: str = "merge") -> dict:
        if path:
            full = path if path.startswith("/") else self.hass.config.path(path)
            if not self.hass.config.is_allowed_path(full):
                raise ServiceValidationError(f"Pfad '{full}' ist nicht erlaubt.")
            try:
                content = await self.hass.async_add_executor_job(self._read_file, full)
            except OSError as err:
                raise ServiceValidationError(f"Datei konnte nicht gelesen werden: {err}") from err
        if content:
            try:
                data = json.loads(content)
            except ValueError:
                try:
                    data = parse_yaml(content)
                except Exception as err:  # noqa: BLE001
                    raise ServiceValidationError(f"Inhalt ist weder gültiges JSON noch YAML: {err}") from err
        if not isinstance(data, dict):
            raise ServiceValidationError("Importdaten müssen ein Objekt mit areas/persons/tasks sein.")
        counts = self._apply_import(data, mode)
        self.store.schedule_save()
        await self.async_refresh()
        return counts

    @staticmethod
    def _as_list(value: Any) -> list[dict]:
        if isinstance(value, dict):
            return [{**v, "id": k} for k, v in value.items() if isinstance(v, dict)]
        return [v if isinstance(v, dict) else {"name": str(v)} for v in (value or []) if isinstance(v, (dict, str))]

    @staticmethod
    def _match(table: dict[str, dict], obj_id: Any, name: Any) -> str | None:
        if obj_id and obj_id in table:
            return obj_id
        low = str(name or "").strip().lower()
        if low:
            for key, row in table.items():
                if row["name"].lower() == low:
                    return key
        return None

    def _apply_import(self, data: dict, mode: str) -> dict:
        store = self.store
        today = dt_util.now().date()
        counts = {"areas": 0, "persons": 0, "tasks": 0}
        if mode == "replace":
            store.data["areas"].clear()
            store.data["persons"].clear()
            store.data["tasks"].clear()
            if "history" in data:
                store.data["history"] = list(data["history"])
            if isinstance(data.get("settings"), dict):
                store.data["settings"].update(data["settings"])
            if isinstance(data.get("modes"), dict):
                store.data["modes"].update(data["modes"])

        def free_id(table: dict, wanted: Any) -> str | None:
            return wanted if wanted and wanted not in table else None

        for a in self._as_list(data.get("areas")):
            values = {k: a[k] for k in AREA_DEFAULTS if k in a}
            key = self._match(store.areas, a.get("id"), a.get("name"))
            if key:
                store.update_area(key, values)
            else:
                store.add_area(values, free_id(store.areas, a.get("id")))
            counts["areas"] += 1

        for p in self._as_list(data.get("persons")):
            values = {k: p[k] for k in PERSON_DEFAULTS if k in p}
            key = self._match(store.persons, p.get("id"), p.get("name"))
            if key:
                store.update_person(key, values)
            else:
                store.add_person(values, free_id(store.persons, p.get("id")))
            counts["persons"] += 1

        def area_ref(ref: Any) -> str | None:
            if not ref:
                return None
            key = self._match(store.areas, ref, ref)
            return key or store.add_area({"name": str(ref)})

        def person_ref(ref: Any) -> str | None:
            return self._match(store.persons, ref, ref) if ref else None

        deps: list[tuple[str, Any]] = []
        task_rows = self._as_list(data.get("tasks"))
        for e in self._as_list(data.get("events")):   # einmalige Termine: verschwinden nach dem Erledigen
            day = parse_date(e.get("date") or e.get("next_due"))
            if day is None and e.get("in_days") is not None:
                day = today + timedelta(days=int(e["in_days"]))
            until = parse_date(e.get("until"))
            row = {k: v for k, v in e.items() if k not in ("date", "in_days", "until")}
            row.update({"repeat_type": "once", "temp": True, "next_due": (day or today).isoformat()})
            if until and until >= (day or today):
                row["deadline_days"] = (until - (day or today)).days
            task_rows.append(row)
        for t in task_rows:
            values = {k: copy.deepcopy(t[k]) for k in TASK_DEFAULTS if k in t
                      and k not in ("area_id", "person_id", "rotation", "depends_on", "created")}
            for key in ("interval", "duration_min", "points", "warranty_warning_days", "deadline_days"):
                if values.get(key) not in (None, ""):
                    values[key] = int(float(values[key]))
            if "area" in t or "area_id" in t:
                values["area_id"] = area_ref(t.get("area") or t.get("area_id"))
            if "person" in t or "person_id" in t:
                values["person_id"] = person_ref(t.get("person") or t.get("person_id"))
            values["rotation"] = [pid for pid in (person_ref(r) for r in t.get("rotation") or []) if pid]
            values["subtasks"] = [
                s if isinstance(s, dict) else {"name": str(s), "done": False}
                for s in values.get("subtasks", [])]
            for i, s in enumerate(values["subtasks"], 1):
                s.setdefault("id", f"s{i}")
                s.setdefault("done", False)
            values["supplies"] = [
                {"name": s, "stock": None, "min": 0, "use": 1, "requested": False} if isinstance(s, str)
                else {"stock": None, "min": 0, "use": 1, "requested": False, **s}
                for s in values.get("supplies", [])]
            due = parse_date(t.get("next_due"))
            if due is None and t.get("start_in_days") is not None:
                due = today + timedelta(days=int(t["start_in_days"]))
            if due is None and "next_due" not in t:
                due = today
            values["next_due"] = due.isoformat() if due else None
            key = self._match(store.tasks, t.get("id"), t.get("name"))
            if key:
                store.update_task(key, values)
            else:
                key = store.add_task(values, free_id(store.tasks, t.get("id")))
            if t.get("depends_on"):
                deps.append((key, t["depends_on"]))
            counts["tasks"] += 1

        for key, ref in deps:
            dep = self._match(store.tasks, ref, ref)
            if dep and dep != key and not store.would_cycle(key, dep):
                store.tasks[key]["depends_on"] = dep
        return counts

    def guest_checklist(self) -> list[dict]:
        """Priorisierte Schnell-Checkliste der Gästebereiche (auch als Service-Antwort)."""
        return [{"id": i["uid"], "task": i["summary"], "done": i["completed"],
                 "due": i["due"].isoformat() if i["due"] else None}
                for i in self.list_items("guests")]
