"""Select-Entität: Energie-Level (niedrig / normal / hoch)."""
from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HausConfigEntry
from .const import ENERGY_LEVELS
from .entity import HausEntity


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([HausEnergySelect(entry.runtime_data)])


class HausEnergySelect(HausEntity, SelectEntity):
    """Aktueller Energie-Level – hebt bei 'niedrig' leichte Aufgaben hervor."""

    _attr_translation_key = "energy_level"
    _attr_options = ENERGY_LEVELS
    _attr_icon = "mdi:battery-heart-variant"

    def __init__(self, coordinator) -> None:
        super().__init__(coordinator, "energy_level")

    @property
    def current_option(self) -> str:
        return self.coordinator.modes.get("energy_level", "normal")

    async def async_select_option(self, option: str) -> None:
        await self.coordinator.async_set_energy_level(option)
