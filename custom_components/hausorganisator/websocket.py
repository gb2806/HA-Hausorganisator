"""WebSocket-Schnittstelle für die Lovelace-Karten: liefert den Gesamtstand und meldet Änderungen."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, TASK_DEFAULTS
from .coordinator import HausCoordinator
from .scheduler import parse_date, subtasks_to_text, supplies_to_text

SIGNAL_UPDATED = f"{DOMAIN}_updated"


def build_payload(coordinator: HausCoordinator) -> dict[str, Any]:
    """Alle Daten, die die Karten brauchen (ohne die 25er-Begrenzung der Sensor-Attribute)."""
    data = coordinator.data
    if not data:
        return {"ready": False}
    today = data["today"]

    tasks = []
    for tid, view in data["views"].items():
        task = coordinator.tasks.get(tid)
        if task is None:
            continue
        until = parse_date(task.get("warranty_until"))
        tasks.append({
            **view,
            # Rohwerte für das Bearbeiten im Panel
            "raw": {
                **{key: task.get(key) for key in TASK_DEFAULTS},
                "subtasks_text": subtasks_to_text(task.get("subtasks") or []),
                "supplies_text": supplies_to_text(task.get("supplies") or []),
            },
            "due": view["due"].isoformat() if view["due"] else None,
            "deadline": view["deadline"].isoformat() if view.get("deadline") else None,
            "notes": task.get("notes") or "",
            "subtasks": [dict(s) for s in task.get("subtasks") or []],
            "supplies": [dict(s) for s in task.get("supplies") or []],
            "maintenance_note": task.get("maintenance_note") or "",
            "warranty_until": task.get("warranty_until"),
            "warranty_days_left": (until - today).days if until else None,
            "warranty_warning_days": int(task.get("warranty_warning_days") or 30),
        })

    persons = [
        {**row, "id": pid, "person_entity": coordinator.persons.get(pid, {}).get("person_entity"),
         "raw": dict(coordinator.persons.get(pid, {}))}
        for pid, row in data["fairness"].items()
    ]
    areas = [
        {"id": aid, "name": area["name"], "icon": area.get("icon"), "kind": area.get("kind"),
         "guest_visible": bool(area.get("guest_visible"))}
        for aid, area in coordinator.areas.items()
    ]
    history = [
        {
            "id": entry.get("id"), "undo": "undo" in entry and entry["date"] == today.isoformat(),
            "task_id": entry.get("task_id"), "task": entry.get("task_name"),
            "person_id": entry.get("person_id"),
            "person": coordinator.person_name(entry.get("person_id")), "date": entry["date"],
            "ts": entry.get("ts"), "points": entry.get("points", 0),
        }
        for entry in reversed(coordinator.history) if entry.get("type", "done") == "done"
    ][:60]
    return {
        "ready": True,
        "history": history,
        "today": today.isoformat(),
        "week_end": data["week"]["end"],
        "month_end": data["month"]["end"],
        "tasks": tasks,
        "persons": persons,
        "areas": areas,
        "modes": data["modes"],
        "fairness_score": data["fairness_score"],
        "recommended": [item["id"] for item in data["energy"]["recommended"]],
        "done": {key: data[key]["done"] for key in ("day", "week", "month")},
    }


def _payload(hass: HomeAssistant) -> dict[str, Any]:
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state in (ConfigEntryState.LOADED, ConfigEntryState.SETUP_IN_PROGRESS):
            if coordinator := getattr(entry, "runtime_data", None):
                return build_payload(coordinator)
    return {"ready": False}


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def ws_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Abonnement: übersteht auch ein Neuladen der Integration."""

    @callback
    def _forward() -> None:
        connection.send_message(websocket_api.event_message(msg["id"], _payload(hass)))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, _forward)
    connection.send_result(msg["id"])
    _forward()


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_subscribe)
