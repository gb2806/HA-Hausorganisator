"""Diagnosedaten (Namen, Notizen und Entitäts-IDs werden geschwärzt)."""
from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.core import HomeAssistant

from . import HausConfigEntry

TO_REDACT = {
    "name", "notes", "person_entity", "notify_service", "weather_entity", "shopping_list_entity",
    "energy_entity", "maintenance_note", "task_name", "last_done_by",
}


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: HausConfigEntry) -> dict[str, Any]:
    coordinator = entry.runtime_data
    data = coordinator.data or {}
    states: dict[str, int] = {}
    for view in data.get("views", {}).values():
        states[view["state"]] = states.get(view["state"], 0) + 1
    return {
        "counts": {
            "areas": len(coordinator.areas),
            "persons": len(coordinator.persons),
            "tasks": len(coordinator.tasks),
            "history_entries": len(coordinator.history),
        },
        "task_states": states,
        "modes": coordinator.modes,
        "settings": async_redact_data(coordinator.settings, TO_REDACT),
        "summaries": {k: {i: v for i, v in data[k].items() if i != "items"} for k in ("day", "week", "month")} if data else {},
        "areas": async_redact_data(coordinator.areas, TO_REDACT),
        "persons": async_redact_data(coordinator.persons, TO_REDACT),
        "tasks": async_redact_data(coordinator.tasks, TO_REDACT),
        "last_update_success": coordinator.last_update_success,
    }
