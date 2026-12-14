"""Config-Flow (Ersteinrichtung) und Options-Flow (Bereiche, Personen, Aufgaben, Einstellungen verwalten)."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers import selector as sel
from homeassistant.util import dt as dt_util

from .const import (
    AREA_KINDS,
    CONF_CALENDAR_ENABLED,
    CONF_ESC_DAYS_2,
    CONF_ESC_DAYS_3,
    CONF_MONTHLY_GOAL,
    CONF_QUICK_WIN_MINUTES,
    CONF_QUIET_END,
    CONF_QUIET_START,
    CONF_SHOPPING_LIST_ENTITY,
    CONF_SPREAD_DAYS,
    CONF_WEATHER_ENTITY,
    DEFAULT_SETTINGS,
    DOMAIN,
    ENERGY_LEVELS,
    ENERGY_MODES,
    REPEAT_TYPES,
    SEASONS,
    WEEKDAYS,
)
from .scheduler import parse_subtasks_text, parse_supplies_text, subtasks_to_text, supplies_to_text

ENTITY_KEYS = (CONF_WEATHER_ENTITY, CONF_SHOPPING_LIST_ENTITY)
INT_KEYS = (CONF_QUICK_WIN_MINUTES, CONF_SPREAD_DAYS, CONF_ESC_DAYS_2, CONF_ESC_DAYS_3, CONF_MONTHLY_GOAL)


# ---------------------------------------------------------------- Selektor-Helfer
def _sv(data: dict, key: str) -> dict:
    """suggested_value nur setzen, wenn es einen Wert gibt."""
    value = data.get(key)
    return {"description": {"suggested_value": value}} if value not in (None, "", []) else {}


def _num(minimum: float, maximum: float, step: float = 1, mode: str = "box") -> sel.NumberSelector:
    return sel.NumberSelector(sel.NumberSelectorConfig(
        min=minimum, max=maximum, step=step, mode=sel.NumberSelectorMode(mode)))


def _select(options: list, key: str | None = None, multiple: bool = False, mode: str = "dropdown") -> sel.SelectSelector:
    config = sel.SelectSelectorConfig(options=options, multiple=multiple, mode=sel.SelectSelectorMode(mode))
    if key:  # Home Assistant lehnt translation_key=None ab
        config["translation_key"] = key
    return sel.SelectSelector(config)


def _labelled(table: dict[str, dict]) -> list[dict[str, str]]:
    return [{"value": k, "label": v["name"]} for k, v in table.items()]


def settings_schema(values: dict) -> vol.Schema:
    return vol.Schema({
        vol.Optional(CONF_WEATHER_ENTITY, **_sv(values, CONF_WEATHER_ENTITY)):
            sel.EntitySelector(sel.EntitySelectorConfig(domain="weather")),
        vol.Optional(CONF_SHOPPING_LIST_ENTITY, **_sv(values, CONF_SHOPPING_LIST_ENTITY)):
            sel.EntitySelector(sel.EntitySelectorConfig(domain="todo")),
        vol.Required(CONF_QUIET_START, default=values[CONF_QUIET_START]): sel.TimeSelector(),
        vol.Required(CONF_QUIET_END, default=values[CONF_QUIET_END]): sel.TimeSelector(),
        vol.Required(CONF_QUICK_WIN_MINUTES, default=values[CONF_QUICK_WIN_MINUTES]): _num(1, 60),
        vol.Required(CONF_SPREAD_DAYS, default=values[CONF_SPREAD_DAYS]): _num(1, 14),
        vol.Required(CONF_ESC_DAYS_2, default=values[CONF_ESC_DAYS_2]): _num(1, 30),
        vol.Required(CONF_ESC_DAYS_3, default=values[CONF_ESC_DAYS_3]): _num(1, 60),
        vol.Required(CONF_MONTHLY_GOAL, default=values[CONF_MONTHLY_GOAL]): _num(0, 1000),
        vol.Required(CONF_CALENDAR_ENABLED, default=values[CONF_CALENDAR_ENABLED]): sel.BooleanSelector(),
    })


def clean_settings(user_input: dict) -> dict:
    out = dict(user_input)
    for key in ENTITY_KEYS:
        out[key] = user_input.get(key) or None
    for key in INT_KEYS:
        out[key] = int(user_input.get(key, DEFAULT_SETTINGS[key]))
    return out


# ================================================================ Ersteinrichtung
class HausConfigFlow(ConfigFlow, domain=DOMAIN):
    """Eine einzige Instanz; startet vollständig leer."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        if user_input is not None:
            return self.async_create_entry(title="Hausorganisator", data=clean_settings(user_input))
        return self.async_show_form(step_id="user", data_schema=settings_schema(DEFAULT_SETTINGS))

    @staticmethod
    @callback
    def async_get_options_flow(config_entry) -> OptionsFlow:
        return HausOptionsFlow()


# ================================================================ Verwaltung
class HausOptionsFlow(OptionsFlow):
    """Menügeführte Verwaltung von Bereichen, Personen, Aufgaben und Einstellungen."""

    def __init__(self) -> None:
        self._edit_id: str | None = None
        self._draft: dict[str, Any] = {}

    @property
    def coordinator(self):
        return self.config_entry.runtime_data

    # ------------------------------------------------------------ Hauptmenü
    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        self._edit_id = None
        self._draft = {}
        return self.async_show_menu(step_id="init", menu_options=["areas", "persons", "tasks", "settings", "finish"])

    async def async_step_finish(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        return self.async_create_entry(title="", data={})

    # ------------------------------------------------------------ generische Menüs
    def _menu(self, step_id: str, kind: str, table: dict) -> ConfigFlowResult:
        options = [f"{kind}_add"]
        if table:
            options += [f"{kind}_pick", f"{kind}_remove"]
        options.append("init")
        return self.async_show_menu(step_id=step_id, menu_options=options)

    async def async_step_areas(self, user_input=None) -> ConfigFlowResult:
        return self._menu("areas", "area", self.coordinator.areas)

    async def async_step_persons(self, user_input=None) -> ConfigFlowResult:
        return self._menu("persons", "person", self.coordinator.persons)

    async def async_step_tasks(self, user_input=None) -> ConfigFlowResult:
        return self._menu("tasks", "task", self.coordinator.tasks)

    async def _pick(self, kind: str, table: dict, next_step: str, back, user_input) -> ConfigFlowResult:
        if not table:
            return await back()
        if user_input is not None:
            self._edit_id = user_input["item"]
            return await getattr(self, f"async_step_{next_step}")()
        schema = vol.Schema({vol.Required("item"): _select(_labelled(table))})
        return self.async_show_form(step_id=f"{kind}_pick", data_schema=schema)

    async def _remove(self, kind: str, table: dict, remover, back, user_input) -> ConfigFlowResult:
        if not table:
            return await back()
        errors: dict[str, str] = {}
        if user_input is not None:
            if not user_input.get("confirm"):
                errors["confirm"] = "confirm_required"
            else:
                await remover(user_input["item"])
                return await back()
        schema = vol.Schema({
            vol.Required("item"): _select(_labelled(table)),
            vol.Required("confirm", default=False): sel.BooleanSelector(),
        })
        return self.async_show_form(step_id=f"{kind}_remove", data_schema=schema, errors=errors)

    @staticmethod
    def _name_taken(table: dict, name: str, ignore: str | None = None) -> bool:
        low = name.strip().lower()
        return any(k != ignore and v["name"].lower() == low for k, v in table.items())

    # ============================================================ Bereiche
    def _area_schema(self, a: dict) -> vol.Schema:
        return vol.Schema({
            vol.Required("name", **_sv(a, "name")): sel.TextSelector(),
            vol.Required("kind", default=a.get("kind", "room")): _select(AREA_KINDS, "area_kind"),
            vol.Required("guest_visible", default=a.get("guest_visible", False)): sel.BooleanSelector(),
            vol.Optional("icon", **_sv(a, "icon")): sel.IconSelector(),
        })

    @staticmethod
    def _area_values(ui: dict) -> dict:
        return {"name": ui["name"].strip(), "kind": ui["kind"], "guest_visible": bool(ui["guest_visible"]),
                "icon": ui.get("icon") or None}

    async def async_step_area_add(self, user_input=None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            if self._name_taken(self.coordinator.areas, user_input["name"]):
                errors["name"] = "name_exists"
            else:
                await self.coordinator.async_add_area(self._area_values(user_input))
                return await self.async_step_areas()
        return self.async_show_form(step_id="area_add", data_schema=self._area_schema(user_input or {}), errors=errors)

    async def async_step_area_pick(self, user_input=None) -> ConfigFlowResult:
        return await self._pick("area", self.coordinator.areas, "area_edit", self.async_step_areas, user_input)

    async def async_step_area_edit(self, user_input=None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        current = self.coordinator.areas[self._edit_id]
        if user_input is not None:
            if self._name_taken(self.coordinator.areas, user_input["name"], self._edit_id):
                errors["name"] = "name_exists"
            else:
                await self.coordinator.async_update_area(self._edit_id, self._area_values(user_input))
                return await self.async_step_areas()
        return self.async_show_form(step_id="area_edit", data_schema=self._area_schema(user_input or current), errors=errors)

    async def async_step_area_remove(self, user_input=None) -> ConfigFlowResult:
        return await self._remove("area", self.coordinator.areas, self.coordinator.async_remove_area,
                                  self.async_step_areas, user_input)

    # ============================================================ Personen
    def _person_schema(self, p: dict) -> vol.Schema:
        return vol.Schema({
            vol.Required("name", **_sv(p, "name")): sel.TextSelector(),
            vol.Optional("person_entity", **_sv(p, "person_entity")):
                sel.EntitySelector(sel.EntitySelectorConfig(domain="person")),
            vol.Optional("notify_service", **_sv(p, "notify_service")): sel.TextSelector(),
            vol.Optional("monthly_goal", **_sv(p, "monthly_goal")): _num(0, 1000),
            vol.Optional("reward", **_sv(p, "reward")): sel.TextSelector(),
        })

    @staticmethod
    def _person_values(ui: dict) -> dict:
        goal = ui.get("monthly_goal")
        return {"name": ui["name"].strip(), "person_entity": ui.get("person_entity") or None,
                "notify_service": (ui.get("notify_service") or "").strip() or None,
                "monthly_goal": int(goal) if goal else None, "reward": ui.get("reward") or ""}

    async def async_step_person_add(self, user_input=None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            if self._name_taken(self.coordinator.persons, user_input["name"]):
                errors["name"] = "name_exists"
            else:
                await self.coordinator.async_add_person(self._person_values(user_input))
                return await self.async_step_persons()
        return self.async_show_form(step_id="person_add", data_schema=self._person_schema(user_input or {}), errors=errors)

    async def async_step_person_pick(self, user_input=None) -> ConfigFlowResult:
        return await self._pick("person", self.coordinator.persons, "person_edit", self.async_step_persons, user_input)

    async def async_step_person_edit(self, user_input=None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        current = self.coordinator.persons[self._edit_id]
        if user_input is not None:
            if self._name_taken(self.coordinator.persons, user_input["name"], self._edit_id):
                errors["name"] = "name_exists"
            else:
                await self.coordinator.async_update_person(self._edit_id, self._person_values(user_input))
                return await self.async_step_persons()
        return self.async_show_form(step_id="person_edit", data_schema=self._person_schema(user_input or current),
                                    errors=errors)

    async def async_step_person_remove(self, user_input=None) -> ConfigFlowResult:
        return await self._remove("person", self.coordinator.persons, self.coordinator.async_remove_person,
                                  self.async_step_persons, user_input)

    # ============================================================ Aufgaben (zweistufig)
    def _task_basic_schema(self, t: dict) -> vol.Schema:
        c = self.coordinator
        fields: dict[Any, Any] = {vol.Required("name", **_sv(t, "name")): sel.TextSelector()}
        if c.areas:
            fields[vol.Optional("area_id", **_sv(t, "area_id"))] = _select(_labelled(c.areas))
        if c.persons:
            fields[vol.Optional("person_id", **_sv(t, "person_id"))] = _select(_labelled(c.persons))
            fields[vol.Optional("rotation", **_sv(t, "rotation"))] = _select(_labelled(c.persons), multiple=True)
        fields.update({
            vol.Required("repeat_type", default=t.get("repeat_type", "weekly")): _select(REPEAT_TYPES, "repeat_type"),
            vol.Required("interval", default=t.get("interval", 1)): _num(1, 365),
            vol.Optional("weekdays", **_sv(t, "weekdays")): _select(WEEKDAYS, "weekday", multiple=True, mode="list"),
            vol.Optional("day_of_month", **_sv(t, "day_of_month")): _num(1, 31),
            vol.Optional("next_due", **_sv(t, "next_due")): sel.DateSelector(),
            vol.Required("duration_min", default=t.get("duration_min", 10)): _num(1, 600),
            vol.Required("points", default=t.get("points", 1)): _num(1, 10, 1, "slider"),
            vol.Required("energy", default=t.get("energy", "normal")): _select(ENERGY_LEVELS, "energy"),
            vol.Required("critical", default=t.get("critical", False)): sel.BooleanSelector(),
            vol.Optional("notes", **_sv(t, "notes")): sel.TextSelector(sel.TextSelectorConfig(multiline=True)),
        })
        return vol.Schema(fields)

    def _task_advanced_schema(self, t: dict) -> vol.Schema:
        c = self.coordinator
        others = {k: v for k, v in c.tasks.items() if k != self._edit_id}
        fields: dict[Any, Any] = {
            vol.Optional("window_start", **_sv(t, "window_start")): sel.TimeSelector(),
            vol.Optional("window_end", **_sv(t, "window_end")): sel.TimeSelector(),
            vol.Required("weekend_pref", default=t.get("weekend_pref", False)): sel.BooleanSelector(),
        }
        if others:
            fields[vol.Optional("depends_on", **_sv(t, "depends_on"))] = _select(_labelled(others))
        fields.update({
            vol.Optional("subtasks", description={"suggested_value": subtasks_to_text(t.get("subtasks", []))}):
                sel.TextSelector(sel.TextSelectorConfig(multiline=True)),
            vol.Optional("seasons", **_sv(t, "seasons")): _select(SEASONS, "season", multiple=True, mode="list"),
            vol.Optional("months", **_sv(t, "months")):
                _select([str(m) for m in range(1, 13)], "month", multiple=True),
            vol.Required("weather_dependent", default=t.get("weather_dependent", False)): sel.BooleanSelector(),
            vol.Optional("energy_entity", **_sv(t, "energy_entity")):
                sel.EntitySelector(sel.EntitySelectorConfig(domain=["sensor", "input_number", "number"])),
            vol.Required("energy_mode", default=t.get("energy_mode", "above")): _select(ENERGY_MODES, "energy_mode"),
            vol.Required("energy_threshold", default=t.get("energy_threshold", 0)): _num(-100000, 100000, 0.01),
            vol.Optional("supplies", description={"suggested_value": supplies_to_text(t.get("supplies", []))}):
                sel.TextSelector(sel.TextSelectorConfig(multiline=True)),
            vol.Optional("maintenance_note", **_sv(t, "maintenance_note")): sel.TextSelector(),
            vol.Optional("warranty_until", **_sv(t, "warranty_until")): sel.DateSelector(),
            vol.Required("warranty_warning_days", default=t.get("warranty_warning_days", 30)): _num(1, 365),
        })
        return vol.Schema(fields)

    def _basic_values(self, ui: dict) -> dict:
        editing = self.coordinator.tasks.get(self._edit_id or "", {})
        due = ui.get("next_due") or editing.get("next_due") or dt_util.now().date().isoformat()
        if ui["repeat_type"] == "on_demand":
            due = editing.get("next_due") if editing.get("repeat_type") == "on_demand" else None
        dom = ui.get("day_of_month")
        return {
            "name": ui["name"].strip(), "area_id": ui.get("area_id") or None,
            "person_id": ui.get("person_id") or None, "rotation": list(ui.get("rotation") or []),
            "repeat_type": ui["repeat_type"], "interval": int(ui["interval"]),
            "weekdays": list(ui.get("weekdays") or []), "day_of_month": int(dom) if dom else None,
            "next_due": due,
            "duration_min": int(ui["duration_min"]), "points": int(ui["points"]), "energy": ui["energy"],
            "critical": bool(ui["critical"]), "notes": ui.get("notes") or "",
        }

    async def async_step_task_add(self, user_input=None) -> ConfigFlowResult:
        self._edit_id = None
        return await self._task_basic("task_add", user_input, {})

    async def async_step_task_pick(self, user_input=None) -> ConfigFlowResult:
        return await self._pick("task", self.coordinator.tasks, "task_edit", self.async_step_tasks, user_input)

    async def async_step_task_edit(self, user_input=None) -> ConfigFlowResult:
        return await self._task_basic("task_edit", user_input, self.coordinator.tasks[self._edit_id])

    async def _task_basic(self, step_id: str, user_input, current: dict) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            taken = self._name_taken(self.coordinator.tasks, user_input["name"], self._edit_id)
            if taken:
                errors["name"] = "name_exists"
            else:
                self._draft = self._basic_values(user_input)
                return await self.async_step_task_advanced()
        return self.async_show_form(step_id=step_id, data_schema=self._task_basic_schema(user_input or current),
                                    errors=errors)

    async def async_step_task_advanced(self, user_input=None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        existing = self.coordinator.tasks.get(self._edit_id or "", {})
        if user_input is not None:
            dep = user_input.get("depends_on") or None
            if dep and self.coordinator.store.would_cycle(self._edit_id, dep):
                errors["depends_on"] = "dependency_cycle"
            else:
                values = {
                    **self._draft,
                    "window_start": user_input.get("window_start") or None,
                    "window_end": user_input.get("window_end") or None,
                    "weekend_pref": bool(user_input["weekend_pref"]),
                    "depends_on": dep,
                    "subtasks": parse_subtasks_text(user_input.get("subtasks"), existing.get("subtasks")),
                    "seasons": list(user_input.get("seasons") or []),
                    "months": list(user_input.get("months") or []),
                    "weather_dependent": bool(user_input["weather_dependent"]),
                    "energy_entity": user_input.get("energy_entity") or None,
                    "energy_mode": user_input["energy_mode"],
                    "energy_threshold": float(user_input["energy_threshold"]),
                    "supplies": parse_supplies_text(user_input.get("supplies"), existing.get("supplies")),
                    "maintenance_note": user_input.get("maintenance_note") or "",
                    "warranty_until": user_input.get("warranty_until") or None,
                    "warranty_warning_days": int(user_input["warranty_warning_days"]),
                }
                if self._edit_id:
                    await self.coordinator.async_update_task(self._edit_id, values)
                else:
                    await self.coordinator.async_add_task(values)
                return await self.async_step_tasks()
        return self.async_show_form(step_id="task_advanced",
                                    data_schema=self._task_advanced_schema(user_input or existing), errors=errors)

    async def async_step_task_remove(self, user_input=None) -> ConfigFlowResult:
        return await self._remove("task", self.coordinator.tasks, self.coordinator.async_remove_task,
                                  self.async_step_tasks, user_input)

    # ============================================================ Einstellungen
    async def async_step_settings(self, user_input=None) -> ConfigFlowResult:
        if user_input is not None:
            old_calendar = self.coordinator.settings.get(CONF_CALENDAR_ENABLED)
            new = clean_settings(user_input)
            await self.coordinator.async_update_settings(new)
            if old_calendar != new[CONF_CALENDAR_ENABLED]:
                self.hass.config_entries.async_schedule_reload(self.config_entry.entry_id)
            return await self.async_step_init()
        return self.async_show_form(step_id="settings", data_schema=settings_schema(self.coordinator.settings))
