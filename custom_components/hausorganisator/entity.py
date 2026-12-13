"""Gemeinsame Basisklasse und Hilfen für alle Entitäten."""
from __future__ import annotations

from collections.abc import Callable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import HausCoordinator


class HausEntity(CoordinatorEntity[HausCoordinator]):
    """Basis: ein gemeinsames Gerät 'Hausorganisator' für alle Entitäten."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: HausCoordinator, key: str) -> None:
        super().__init__(coordinator)
        entry_id = coordinator.config_entry.entry_id
        self._attr_unique_id = f"{entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)},
            name="Hausorganisator",
            manufacturer="Hausorganisator",
            model="Haushaltsorganisation",
            entry_type=DeviceEntryType.SERVICE,
        )


def setup_person_entities(
    coordinator: HausCoordinator,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
    factory: Callable[[HausCoordinator, str], HausEntity],
) -> None:
    """Legt für jede Person dynamisch Entitäten an (auch für später hinzugefügte Personen)."""
    known: set[str] = set()

    @callback
    def _sync() -> None:
        known.intersection_update(coordinator.persons)
        new = [factory(coordinator, pid) for pid in coordinator.persons if pid not in known]
        known.update(coordinator.persons)
        if new:
            async_add_entities(new)

    _sync()
    entry.async_on_unload(coordinator.async_add_listener(_sync))
