"""Anlegen, Ändern und Löschen über das Panel – für alle angemeldeten Benutzer (ohne Admin)."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.util import dt as dt_util

from .const import AREA_KINDS, BASE_MODES, DOMAIN, ENERGY_LEVELS, REPEAT_TYPES, SEASONS, WEEKDAYS
from .coordinator import HausCoordinator
from .scheduler import parse_date, parse_subtasks_text, parse_supplies_text

KINDS = ["area", "person", "task"]


def _text(value: Any) -> str:
    return str(value or "").strip()


def _optional(value: Any) -> str | None:
    return _text(value) or None


def _date(value: Any) -> str | None:
    if value in (None, ""):
        return None
    parsed = parse_date(value)
    if parsed is None:
        raise vol.Invalid("Ungültiges Datum")
    return parsed.isoformat()


def _clock(value: Any) -> str | None:
    return None if value in (None, "") else cv.time(value).isoformat()


def _int(minimum: int, maximum: int) -> vol.All:
    return vol.All(vol.Coerce(int), vol.Range(min=minimum, max=maximum))


def _int_or_none(minimum: int, maximum: int) -> vol.Any:
    return vol.Any(vol.All(vol.Any(None, ""), lambda _: None), _int(minimum, maximum))


NAME = vol.All(_text, vol.Length(min=1, max=120))

# Nur übergebene Felder werden geändert; alles andere bleibt erhalten.
SCHEMAS: dict[str, vol.Schema] = {
    "area": vol.Schema({
        vol.Optional("name"): NAME,
        vol.Optional("kind"): vol.In(AREA_KINDS),
        vol.Optional("guest_visible"): cv.boolean,
        vol.Optional("icon"): _optional,
    }),
    "person": vol.Schema({
        vol.Optional("name"): NAME,
        vol.Optional("person_entity"): _optional,
        vol.Optional("notify_service"): _optional,
        vol.Optional("monthly_goal"): _int_or_none(0, 1000),
        vol.Optional("reward"): _text,
    }),
    "task": vol.Schema({
        vol.Optional("name"): NAME,
        vol.Optional("area_id"): _optional,
        vol.Optional("person_id"): _optional,
        vol.Optional("rotation"): [cv.string],
        vol.Optional("repeat_type"): vol.In(REPEAT_TYPES),
        vol.Optional("interval"): _int(1, 365),
        vol.Optional("weekdays"): [vol.In(WEEKDAYS)],
        vol.Optional("day_of_month"): _int_or_none(1, 31),
        vol.Optional("next_due"): _date,
        vol.Optional("base"): vol.In(BASE_MODES),
        vol.Optional("deadline_days"): _int_or_none(0, 365),
        vol.Optional("temp"): cv.boolean,
        vol.Optional("duration_min"): _int(1, 600),
        vol.Optional("points"): _int(1, 10),
        vol.Optional("energy"): vol.In(ENERGY_LEVELS),
        vol.Optional("critical"): cv.boolean,
        vol.Optional("enabled"): cv.boolean,
        vol.Optional("notes"): _text,
        vol.Optional("window_start"): _clock,
        vol.Optional("window_end"): _clock,
        vol.Optional("weekend_pref"): cv.boolean,
        vol.Optional("depends_on"): _optional,
        vol.Optional("subtasks_text"): _text,
        vol.Optional("supplies_text"): _text,
        vol.Optional("seasons"): [vol.In(SEASONS)],
        vol.Optional("weather_dependent"): cv.boolean,
        vol.Optional("maintenance_note"): _text,
        vol.Optional("warranty_until"): _date,
    }),
}


def _coordinator(hass: HomeAssistant) -> HausCoordinator:
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry.runtime_data
    raise ServiceValidationError("Der Hausorganisator ist nicht geladen.")


def _check_refs(coordinator: HausCoordinator, values: dict, task_id: str | None) -> None:
    if values.get("area_id") and values["area_id"] not in coordinator.areas:
        raise ServiceValidationError("Dieser Raum existiert nicht mehr.")
    for pid in [values.get("person_id"), *values.get("rotation", [])]:
        if pid and pid not in coordinator.persons:
            raise ServiceValidationError("Diese Person existiert nicht mehr.")
    if dep := values.get("depends_on"):
        if dep not in coordinator.tasks:
            raise ServiceValidationError("Die vorausgesetzte Aufgabe existiert nicht mehr.")
        if coordinator.store.would_cycle(task_id, dep):
            raise ServiceValidationError("Die Aufgaben würden sich gegenseitig voraussetzen.")


async def async_save(coordinator: HausCoordinator, kind: str, item_id: str | None, data: dict) -> str:
    try:
        values = SCHEMAS[kind](data)
    except vol.Invalid as err:
        field = ".".join(str(p) for p in err.path)
        raise ServiceValidationError(f"Ungültige Eingabe ({field}): {err.error_message}") from err

    table = {"area": coordinator.areas, "person": coordinator.persons, "task": coordinator.tasks}[kind]
    if item_id and item_id not in table:
        raise ServiceValidationError("Der Eintrag wurde inzwischen gelöscht.")
    if not item_id and "name" not in values:
        raise ServiceValidationError("Bitte einen Namen eingeben.")
    if name := values.get("name"):
        area_of = (values.get("area_id") if "area_id" in values else table.get(item_id, {}).get("area_id")) \
            if kind == "task" else None
        if any(k != item_id and v["name"].lower() == name.lower()
               and (kind != "task" or v.get("area_id") == area_of) for k, v in table.items()):
            raise ServiceValidationError(f"„{name}“ gibt es schon" + (" in diesem Raum." if kind == "task" else "."))

    if kind == "task":
        _check_refs(coordinator, values, item_id)
        existing = table.get(item_id, {}) if item_id else {}
        if "subtasks_text" in values:
            values["subtasks"] = parse_subtasks_text(values.pop("subtasks_text"), existing.get("subtasks"))
        if "supplies_text" in values:
            values["supplies"] = parse_supplies_text(values.pop("supplies_text"), existing.get("supplies"))
        today = dt_util.now().date().isoformat()
        repeat = values.get("repeat_type") or existing.get("repeat_type") or "once"
        if repeat == "on_demand":
            # Ohne Termin; eine bereits angeforderte Aufgabe bleibt auf der Liste
            values.pop("next_due", None)
            if existing.get("repeat_type") != "on_demand":
                values["next_due"] = None
        elif not item_id or existing.get("repeat_type") == "on_demand":
            values["next_due"] = values.get("next_due") or today
        if not item_id:
            values.setdefault("repeat_type", "once")

    if item_id:
        await getattr(coordinator, f"async_update_{kind}")(item_id, values)
        return item_id
    return await getattr(coordinator, f"async_add_{kind}")(values)


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/save",
    vol.Required("kind"): vol.In(KINDS),
    vol.Optional("item_id"): cv.string,
    vol.Required("data"): dict,
})
@websocket_api.async_response
async def ws_save(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    try:
        item_id = await async_save(_coordinator(hass), msg["kind"], msg.get("item_id"), msg["data"])
    except HomeAssistantError as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"], {"item_id": item_id})


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/remove",
    vol.Required("kind"): vol.In(KINDS),
    vol.Required("item_id"): cv.string,
})
@websocket_api.async_response
async def ws_remove(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    try:
        coordinator = _coordinator(hass)
        await getattr(coordinator, f"async_remove_{msg['kind']}")(msg["item_id"])
    except HomeAssistantError as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/undo",
    vol.Required("history_id"): cv.string,
})
@websocket_api.async_response
async def ws_undo(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    try:
        await _coordinator(hass).async_undo(msg["history_id"])
    except HomeAssistantError as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"])


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_save)
    websocket_api.async_register_command(hass, ws_remove)
    websocket_api.async_register_command(hass, ws_undo)
