"""Native todo-Entitäten: Heute, Woche, Monat, Quick-Wins, Gäste-Checkliste und je Person."""
from __future__ import annotations

from homeassistant.components.todo import TodoItem, TodoItemStatus, TodoListEntity, TodoListEntityFeature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import HausConfigEntry
from .coordinator import HausCoordinator
from .entity import HausEntity, setup_person_entities

# (Schlüssel/translation_key, Bereich)
STATIC_LISTS = [
    ("today", "today"),
    ("week", "week"),
    ("month", "month"),
    ("quick_wins", "quick"),
    ("guests", "guests"),
]


class HausTodoList(HausEntity, TodoListEntity):
    """Eine todo-Liste, deren Einträge der Koordinator berechnet."""

    _attr_supported_features = TodoListEntityFeature.UPDATE_TODO_ITEM

    def __init__(self, coordinator: HausCoordinator, key: str, scope: str, person_id: str | None = None) -> None:
        super().__init__(coordinator, key if not person_id else f"todo_{key}_{person_id}")
        self._scope = scope
        self._person_id = person_id
        if not person_id:
            self._attr_translation_key = key

    @property
    def name(self) -> str | None:  # type: ignore[override]
        if self._person_id:
            return f"Aufgaben {self.coordinator.person_name(self._person_id) or ''} (heute)".replace("  ", " ")
        return super().name

    @property
    def todo_items(self) -> list[TodoItem]:
        return [
            TodoItem(
                summary=i["summary"],
                uid=i["uid"],
                status=TodoItemStatus.COMPLETED if i["completed"] else TodoItemStatus.NEEDS_ACTION,
                due=i["due"],
                description=i["description"],
            )
            for i in self.coordinator.list_items(self._scope, self._person_id)
        ]

    async def async_update_todo_item(self, item: TodoItem) -> None:
        """Abhaken in der UI/Companion-App/per Sprache erledigt die Aufgabe im Hausorganisator."""
        if item.status == TodoItemStatus.COMPLETED and item.uid:
            await self.coordinator.async_complete_task(item.uid, self._person_id)


async def async_setup_entry(hass: HomeAssistant, entry: HausConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    async_add_entities(HausTodoList(coordinator, key, scope) for key, scope in STATIC_LISTS)
    setup_person_entities(
        coordinator, entry, async_add_entities,
        lambda c, pid: HausTodoList(c, "person", "person", pid),
    )
