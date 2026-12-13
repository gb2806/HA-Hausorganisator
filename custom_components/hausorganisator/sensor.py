"""Sensoren: Tages-/Wochen-/Monatsübersicht, Fairness, Wochen-Review, Energie-Empfehlungen u. a."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HausConfigEntry
from .coordinator import HausCoordinator
from .entity import HausEntity, setup_person_entities


def _persons_view(data: dict) -> dict[str, Any]:
    return {f["name"]: {k: v for k, v in f.items() if k != "name"} for f in data["fairness"].values()}


# key: (Wert, Attribute, Icon, Einheit)
DESCRIPTIONS: dict[str, tuple[Callable, Callable, str, str | None]] = {
    "day_summary": (lambda d: d["day"]["open"], lambda d: d["day"], "mdi:calendar-today", None),
    "week_summary": (lambda d: d["week"]["open"], lambda d: d["week"], "mdi:calendar-week", None),
    "month_summary": (lambda d: d["month"]["open"], lambda d: d["month"], "mdi:calendar-month", None),
    "fairness": (
        lambda d: d["fairness_score"],
        lambda d: {"persons": _persons_view(d), "hint": "100 % = alle Personen haben gleich viele Punkte diese Woche"},
        "mdi:scale-balance", "%"),
    "week_review": (lambda d: d["review"]["done_count"], lambda d: d["review"], "mdi:clipboard-text-clock", None),
    "energy_recommendations": (
        lambda d: len(d["energy"]["recommended"]), lambda d: d["energy"], "mdi:lightning-bolt", None),
    "escalations": (
        lambda d: len(d["escalations"]), lambda d: {"items": d["escalations"][:25]}, "mdi:alert-circle", None),
    "maintenance": (
        lambda d: len(d["maintenance"]), lambda d: {"items": d["maintenance"][:25]}, "mdi:wrench-clock", None),
}


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    async_add_entities(HausDataSensor(coordinator, key) for key in DESCRIPTIONS)
    setup_person_entities(coordinator, entry, async_add_entities, HausPersonSensor)


class HausDataSensor(HausEntity, SensorEntity):
    """Generischer Sensor, der Wert und Attribute aus dem Koordinator-Snapshot ableitet."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: HausCoordinator, key: str) -> None:
        super().__init__(coordinator, key)
        self._key = key
        self._attr_translation_key = key
        self._attr_icon = DESCRIPTIONS[key][2]
        self._attr_native_unit_of_measurement = DESCRIPTIONS[key][3]

    @property
    def native_value(self):
        return DESCRIPTIONS[self._key][0](self.coordinator.data) if self.coordinator.data else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        return DESCRIPTIONS[self._key][1](self.coordinator.data) if self.coordinator.data else None


class HausPersonSensor(HausEntity, SensorEntity):
    """Wochenpunkte einer Person inkl. Streaks, Monatsziel und Belohnung."""

    _attr_icon = "mdi:trophy"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: HausCoordinator, person_id: str) -> None:
        super().__init__(coordinator, f"points_{person_id}")
        self._person_id = person_id

    @property
    def name(self) -> str | None:  # type: ignore[override]
        return f"Punkte {self.coordinator.person_name(self._person_id) or ''} (Woche)".replace("  ", " ")

    @property
    def _row(self) -> dict | None:
        return (self.coordinator.data or {}).get("fairness", {}).get(self._person_id)

    @property
    def native_value(self):
        return self._row["week"]["points"] if self._row else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        row = self._row
        if not row:
            return None
        return {
            "week_done": row["week"]["done"], "week_minutes": row["week"]["minutes"],
            "month_points": row["month"]["points"], "month_done": row["month"]["done"],
            "streak_days": row["streak_days"], "streak_weeks": row["streak_weeks"],
            "monthly_goal": row["goal"], "goal_progress_percent": row["goal_progress"],
            "goal_reached": row["goal_reached"], "reward": row["reward"],
            "open_assigned": row["open_assigned"], "vacation": row["vacation"],
        }
