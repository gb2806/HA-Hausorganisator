"""Persistente Speicherung (.storage/hausorganisator.data) über den Home-Assistant-Store."""
from __future__ import annotations

import copy
import uuid
from datetime import datetime
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import Store

from .const import (
    AREA_DEFAULTS,
    DEFAULT_DATA,
    DEFAULT_SETTINGS,
    HISTORY_LIMIT,
    PERSON_DEFAULTS,
    STORAGE_KEY,
    STORAGE_VERSION,
    TASK_DEFAULTS,
)


def _with_defaults(defaults: dict, raw: dict | None) -> dict:
    """Mischt gespeicherte Werte mit den Standardwerten (neue Felder bleiben abwärtskompatibel)."""
    merged = copy.deepcopy(defaults)
    if raw:
        merged.update(copy.deepcopy(raw))
    return merged


class HausStore:
    """Hält alle Daten im Speicher und schreibt sie verzögert auf die Platte."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self.data: dict[str, Any] = copy.deepcopy(DEFAULT_DATA)
        self.data["settings"] = copy.deepcopy(DEFAULT_SETTINGS)

    # ------------------------------------------------------------ Laden / Speichern
    async def async_load(self) -> None:
        loaded = await self._store.async_load()
        if not loaded:
            return
        for key in ("areas", "persons", "tasks"):
            self.data[key] = loaded.get(key, {})
        self.data["history"] = loaded.get("history", [])
        self.data["settings"] = _with_defaults(DEFAULT_SETTINGS, loaded.get("settings"))
        self.data["modes"] = _with_defaults(DEFAULT_DATA["modes"], loaded.get("modes"))
        self.data["meta"] = loaded.get("meta", {})
        for aid, a in list(self.data["areas"].items()):
            self.data["areas"][aid] = _with_defaults(AREA_DEFAULTS, a)
        for pid, p in list(self.data["persons"].items()):
            self.data["persons"][pid] = _with_defaults(PERSON_DEFAULTS, p)
        for tid, t in list(self.data["tasks"].items()):
            self.data["tasks"][tid] = _with_defaults(TASK_DEFAULTS, t)

    @callback
    def schedule_save(self) -> None:
        self._store.async_delay_save(lambda: self.data, 2)

    async def async_save(self) -> None:
        await self._store.async_save(self.data)

    async def async_remove(self) -> None:
        await self._store.async_remove()

    # ------------------------------------------------------------ Hilfen
    @staticmethod
    def new_id(prefix: str) -> str:
        return f"{prefix}_{uuid.uuid4().hex[:8]}"

    @property
    def areas(self) -> dict[str, dict]:
        return self.data["areas"]

    @property
    def persons(self) -> dict[str, dict]:
        return self.data["persons"]

    @property
    def tasks(self) -> dict[str, dict]:
        return self.data["tasks"]

    # ------------------------------------------------------------ Bereiche
    def add_area(self, values: dict, area_id: str | None = None) -> str:
        area_id = area_id or self.new_id("area")
        self.areas[area_id] = _with_defaults(AREA_DEFAULTS, values)
        self.schedule_save()
        return area_id

    def update_area(self, area_id: str, values: dict) -> None:
        self.areas[area_id].update(values)
        self.schedule_save()

    def remove_area(self, area_id: str) -> None:
        self.areas.pop(area_id, None)
        for task in self.tasks.values():
            if task.get("area_id") == area_id:
                task["area_id"] = None
        self.schedule_save()

    # ------------------------------------------------------------ Personen
    def add_person(self, values: dict, person_id: str | None = None) -> str:
        person_id = person_id or self.new_id("person")
        self.persons[person_id] = _with_defaults(PERSON_DEFAULTS, values)
        self.schedule_save()
        return person_id

    def update_person(self, person_id: str, values: dict) -> None:
        self.persons[person_id].update(values)
        self.schedule_save()

    def remove_person(self, person_id: str) -> None:
        self.persons.pop(person_id, None)
        for task in self.tasks.values():
            if task.get("person_id") == person_id:
                task["person_id"] = None
            task["rotation"] = [p for p in task.get("rotation", []) if p != person_id]
        self.schedule_save()

    # ------------------------------------------------------------ Aufgaben
    def add_task(self, values: dict, task_id: str | None = None) -> str:
        task_id = task_id or self.new_id("task")
        task = _with_defaults(TASK_DEFAULTS, values)
        task["created"] = task.get("created") or datetime.now().isoformat(timespec="seconds")
        self.tasks[task_id] = task
        self.schedule_save()
        return task_id

    def update_task(self, task_id: str, values: dict) -> None:
        self.tasks[task_id].update(values)
        self.schedule_save()

    def remove_task(self, task_id: str) -> None:
        self.tasks.pop(task_id, None)
        for task in self.tasks.values():
            if task.get("depends_on") == task_id:
                task["depends_on"] = None
        self.schedule_save()

    def would_cycle(self, task_id: str | None, depends_on: str | None) -> bool:
        """Prüft, ob eine Abhängigkeit einen Kreis erzeugen würde."""
        seen: set[str] = set()
        cur = depends_on
        while cur:
            if cur == task_id or cur in seen:
                return True
            seen.add(cur)
            cur = self.tasks.get(cur, {}).get("depends_on")
        return False

    # ------------------------------------------------------------ Verlauf
    def add_history(self, entry: dict) -> None:
        self.data["history"].append(entry)
        if len(self.data["history"]) > HISTORY_LIMIT:
            self.data["history"] = self.data["history"][-HISTORY_LIMIT:]
        self.schedule_save()
