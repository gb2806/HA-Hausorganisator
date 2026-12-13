"""Schalter: Urlaub/Pause, Notfall-/Krankheitsmodus, Gäste-Modus und Urlaub je Person."""
from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HausConfigEntry
from .coordinator import HausCoordinator
from .entity import HausEntity, setup_person_entities

MODE_ICONS = {"vacation": "mdi:beach", "emergency": "mdi:medical-bag", "guest": "mdi:account-group"}


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    async_add_entities(HausModeSwitch(coordinator, mode) for mode in MODE_ICONS)
    setup_person_entities(coordinator, entry, async_add_entities, HausPersonVacationSwitch)


class HausModeSwitch(HausEntity, SwitchEntity):
    """Haushaltsweite Modi."""

    def __init__(self, coordinator: HausCoordinator, mode: str) -> None:
        super().__init__(coordinator, f"mode_{mode}")
        self._mode = mode
        self._attr_translation_key = f"mode_{mode}"
        self._attr_icon = MODE_ICONS[mode]

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.modes.get(self._mode))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mode(self._mode, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mode(self._mode, False)


class HausPersonVacationSwitch(HausEntity, SwitchEntity):
    """Urlaub/Pause für eine einzelne Person."""

    _attr_icon = "mdi:account-clock"

    def __init__(self, coordinator: HausCoordinator, person_id: str) -> None:
        super().__init__(coordinator, f"vacation_{person_id}")
        self._person_id = person_id

    @property
    def name(self) -> str | None:  # type: ignore[override]
        return f"Urlaub {self.coordinator.person_name(self._person_id) or ''}".strip()

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.persons.get(self._person_id, {}).get("vacation"))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mode("vacation", True, self._person_id)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mode("vacation", False, self._person_id)
