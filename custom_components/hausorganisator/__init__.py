"""Hausorganisator – digitaler Haushaltsorganisator für Home Assistant."""
from __future__ import annotations

import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.components import panel_custom
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.typing import ConfigType

from . import manage, websocket
from .const import DEFAULT_SETTINGS, DOMAIN, ENERGY_LEVELS, MODES, VERSION
from .coordinator import HausCoordinator
from .storage import HausStore

_LOGGER = logging.getLogger(__name__)

CARDS_URL = f"/{DOMAIN}_frontend/hausorganisator-cards.js"
CARDS_FILE = Path(__file__).parent / "frontend" / "hausorganisator-cards.js"
PANEL_URL = f"/{DOMAIN}_frontend/hausorganisator-panel.js"
PANEL_FILE = Path(__file__).parent / "frontend" / "hausorganisator-panel.js"

PLATFORMS: list[Platform] = [
    Platform.TODO,
    Platform.SENSOR,
    Platform.SWITCH,
    Platform.SELECT,
    Platform.CALENDAR,
]

type HausConfigEntry = ConfigEntry[HausCoordinator]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

# ---------------------------------------------------------------- Service-Schemas
_TASK = {vol.Required("task"): cv.string}
SCHEMAS: dict[str, vol.Schema] = {
    "complete_task": vol.Schema({**_TASK, vol.Optional("person"): cv.string}),
    "complete_subtask": vol.Schema({
        **_TASK, vol.Required("subtask"): cv.string,
        vol.Optional("done", default=True): cv.boolean,
        vol.Optional("complete_task_when_all_done", default=True): cv.boolean,
        vol.Optional("person"): cv.string}),
    "snooze_task": vol.Schema({**_TASK, vol.Optional("days", default=1): vol.All(vol.Coerce(int), vol.Range(min=1, max=365))}),
    "remind_later": vol.Schema({
        **_TASK, vol.Optional("time"): cv.time,
        vol.Optional("minutes"): vol.All(vol.Coerce(int), vol.Range(min=1, max=1440))}),
    "assign_task": vol.Schema({**_TASK, vol.Optional("person"): vol.Any(None, cv.string)}),
    "swap_task": vol.Schema({
        **_TASK, vol.Required("to_person"): cv.string, vol.Optional("from_person"): cv.string,
        vol.Optional("swap_with_task"): cv.string,
        vol.Optional("points_compensation", default=False): cv.boolean,
        vol.Optional("compensation_points"): vol.All(vol.Coerce(int), vol.Range(min=0, max=100))}),
    "request_task": vol.Schema({**_TASK, vol.Optional("wanted", default=True): cv.boolean,
                                vol.Optional("date"): cv.date}),
    "set_energy_level": vol.Schema({vol.Required("level"): vol.In(ENERGY_LEVELS)}),
    "request_supply": vol.Schema({**_TASK, vol.Optional("item"): cv.string}),
    "restock_supply": vol.Schema({**_TASK, vol.Required("item"): cv.string,
                                  vol.Required("stock"): vol.All(vol.Coerce(int), vol.Range(min=0))}),
    "set_mode": vol.Schema({
        vol.Required("mode"): vol.In(MODES), vol.Required("enabled"): cv.boolean,
        vol.Optional("person"): cv.string}),
    "export_data": vol.Schema({
        vol.Optional("format", default="json"): vol.In(["json", "yaml"]),
        vol.Optional("path"): cv.string, vol.Optional("include_history", default=False): cv.boolean}),
    "import_data": vol.Schema({
        vol.Optional("data"): dict, vol.Optional("content"): cv.string, vol.Optional("path"): cv.string,
        vol.Optional("mode", default="merge"): vol.In(["merge", "replace"])}),
    "get_guest_checklist": vol.Schema({}),
}


def _coordinator(hass: HomeAssistant) -> HausCoordinator:
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry.runtime_data
    raise ServiceValidationError("Der Hausorganisator ist nicht eingerichtet oder nicht geladen.")


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Registriert Services und Lovelace-Karten einmalig (unabhängig von der Config-Entry)."""
    websocket.async_register(hass)
    manage.async_register(hass)
    await hass.http.async_register_static_paths([
        StaticPathConfig(CARDS_URL, str(CARDS_FILE), False),
        StaticPathConfig(PANEL_URL, str(PANEL_FILE), False),
    ])
    add_extra_js_url(hass, f"{CARDS_URL}?v={VERSION}")
    # Eintrag in der Seitenleiste, bewusst auch für Benutzer ohne Admin-Rechte
    await panel_custom.async_register_panel(
        hass, frontend_url_path=DOMAIN, webcomponent_name="hausorganisator-panel",
        module_url=f"{PANEL_URL}?v={VERSION}", sidebar_title="Haushalt", sidebar_icon="mdi:broom",
        require_admin=False, config={},
    )

    async def complete_task(call: ServiceCall) -> None:
        await _coordinator(hass).async_complete_task(call.data["task"], call.data.get("person"))

    async def complete_subtask(call: ServiceCall) -> None:
        d = call.data
        await _coordinator(hass).async_complete_subtask(
            d["task"], d["subtask"], d["done"], d["complete_task_when_all_done"], d.get("person"))

    async def request_task(call: ServiceCall) -> None:
        await _coordinator(hass).async_request_task(call.data["task"], call.data["wanted"], call.data.get("date"))

    async def snooze_task(call: ServiceCall) -> None:
        await _coordinator(hass).async_snooze_task(call.data["task"], call.data["days"])

    async def remind_later(call: ServiceCall) -> None:
        await _coordinator(hass).async_remind_later(call.data["task"], call.data.get("time"), call.data.get("minutes"))

    async def assign_task(call: ServiceCall) -> None:
        await _coordinator(hass).async_assign_task(call.data["task"], call.data.get("person"))

    async def swap_task(call: ServiceCall) -> None:
        d = call.data
        await _coordinator(hass).async_swap_task(
            d["task"], d["to_person"], d.get("from_person"), d.get("swap_with_task"),
            d["points_compensation"], d.get("compensation_points"))

    async def set_energy_level(call: ServiceCall) -> None:
        await _coordinator(hass).async_set_energy_level(call.data["level"])

    async def request_supply(call: ServiceCall) -> None:
        await _coordinator(hass).async_request_supply(call.data["task"], call.data.get("item"))

    async def restock_supply(call: ServiceCall) -> None:
        await _coordinator(hass).async_restock_supply(call.data["task"], call.data["item"], call.data["stock"])

    async def set_mode(call: ServiceCall) -> None:
        await _coordinator(hass).async_set_mode(call.data["mode"], call.data["enabled"], call.data.get("person"))

    async def export_data(call: ServiceCall) -> dict:
        return await _coordinator(hass).async_export(
            call.data["format"], call.data.get("path"), call.data["include_history"])

    async def import_data(call: ServiceCall) -> dict:
        d = call.data
        if not any(k in d for k in ("data", "content", "path")):
            raise ServiceValidationError("Bitte 'data', 'content' oder 'path' angeben.")
        return await _coordinator(hass).async_import(d.get("data"), d.get("content"), d.get("path"), d["mode"])

    async def get_guest_checklist(call: ServiceCall) -> dict:
        return {"checklist": _coordinator(hass).guest_checklist()}

    plain = {
        "complete_task": complete_task, "complete_subtask": complete_subtask, "snooze_task": snooze_task,
        "remind_later": remind_later, "assign_task": assign_task, "swap_task": swap_task,
        "set_energy_level": set_energy_level, "request_supply": request_supply,
        "restock_supply": restock_supply, "set_mode": set_mode, "request_task": request_task,
    }
    for name, handler in plain.items():
        hass.services.async_register(DOMAIN, name, handler, schema=SCHEMAS[name])
    hass.services.async_register(DOMAIN, "export_data", export_data, schema=SCHEMAS["export_data"],
                                 supports_response=SupportsResponse.OPTIONAL)
    hass.services.async_register(DOMAIN, "import_data", import_data, schema=SCHEMAS["import_data"],
                                 supports_response=SupportsResponse.OPTIONAL)
    hass.services.async_register(DOMAIN, "get_guest_checklist", get_guest_checklist,
                                 schema=SCHEMAS["get_guest_checklist"], supports_response=SupportsResponse.ONLY)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry) -> bool:
    store = HausStore(hass)
    await store.async_load()
    if not store.data["meta"].get("settings_initialized"):
        store.data["settings"].update({k: v for k, v in entry.data.items() if k in DEFAULT_SETTINGS})
        store.data["meta"]["settings_initialized"] = True
        store.schedule_save()

    coordinator = HausCoordinator(hass, entry, store)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    @callback
    def _notify_cards() -> None:
        async_dispatcher_send(hass, websocket.SIGNAL_UPDATED)

    entry.async_on_unload(coordinator.async_add_listener(_notify_cards))
    _notify_cards()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: HausConfigEntry) -> bool:
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.store.async_save()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: HausConfigEntry) -> None:
    """Beim Entfernen der Integration werden auch die gespeicherten Daten gelöscht (vorher exportieren!)."""
    await HausStore(hass).async_remove()
