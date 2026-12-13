"""Kalender-Entität: fällige Aufgaben (inkl. Vorschau wiederkehrender Termine) in der HA-Kalenderansicht."""
from __future__ import annotations

from datetime import date, datetime, timedelta

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HausConfigEntry
from .const import CONF_CALENDAR_ENABLED, HIDDEN_STATES
from .coordinator import HausCoordinator
from .entity import HausEntity
from .scheduler import project_dates


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    if coordinator.settings.get(CONF_CALENDAR_ENABLED, True):
        async_add_entities([HausCalendar(coordinator)])


class HausCalendar(HausEntity, CalendarEntity):
    """Zeigt Aufgaben als Ganztagstermine."""

    _attr_translation_key = "tasks"
    _attr_icon = "mdi:calendar-check"

    def __init__(self, coordinator: HausCoordinator) -> None:
        super().__init__(coordinator, "calendar")

    def _event(self, tid: str, d: date, overdue: bool = False) -> CalendarEvent:
        view = self.coordinator.data["views"][tid]
        label = self.coordinator._label(view)  # noqa: SLF001
        return CalendarEvent(
            start=d,
            end=d + timedelta(days=1),
            summary=f"{label} (überfällig)" if overdue else label,
            description=self.coordinator._describe(tid, view),  # noqa: SLF001
            uid=f"{tid}-{d.isoformat()}",
        )

    @property
    def event(self) -> CalendarEvent | None:
        data = self.coordinator.data
        if not data:
            return None
        candidates = [v for v in data["views"].values() if v["state"] not in HIDDEN_STATES and v["due"]]
        if not candidates:
            return None
        best = min(candidates, key=lambda v: (max(v["due"], data["today"]), not v["critical"]))
        return self._event(best["id"], max(best["due"], data["today"]), best["due"] < data["today"])

    async def async_get_events(self, hass: HomeAssistant, start_date: datetime, end_date: datetime) -> list[CalendarEvent]:
        data = self.coordinator.data
        if not data:
            return []
        start = start_date.date()
        end_excl = (end_date - timedelta(seconds=1)).date() + timedelta(days=1)
        today: date = data["today"]
        events: list[CalendarEvent] = []
        for tid, task in self.coordinator.tasks.items():
            view = data["views"][tid]
            if view["state"] in HIDDEN_STATES:
                continue
            for d in project_dates(task, start, end_excl):
                events.append(self._event(tid, d))
            if view["due"] and view["due"] < today and start <= today < end_excl:
                events.append(self._event(tid, today, overdue=True))
        events.sort(key=lambda e: e.start)
        return events
