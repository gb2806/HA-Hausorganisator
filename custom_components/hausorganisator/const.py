"""Konstanten des Hausorganisators (bewusst ohne Home-Assistant-Imports, damit testbar)."""
from __future__ import annotations

DOMAIN = "hausorganisator"
VERSION = "1.7.0"
STORAGE_KEY = f"{DOMAIN}.data"
STORAGE_VERSION = 1
UPDATE_INTERVAL_SECONDS = 60
HISTORY_LIMIT = 3000

# ---------------------------------------------------------------- Events
EVENT_TASK_COMPLETED = f"{DOMAIN}_task_completed"
EVENT_TASK_ESCALATED = f"{DOMAIN}_task_escalated"
EVENT_TASK_REMINDER = f"{DOMAIN}_task_reminder"
EVENT_TASK_SNOOZED = f"{DOMAIN}_task_snoozed"
EVENT_TASK_SWAPPED = f"{DOMAIN}_task_swapped"
EVENT_TASK_WEATHER_POSTPONED = f"{DOMAIN}_task_weather_postponed"
EVENT_SUPPLY_LOW = f"{DOMAIN}_supply_low"
EVENT_WARRANTY_EXPIRING = f"{DOMAIN}_warranty_expiring"
EVENT_MODE_CHANGED = f"{DOMAIN}_mode_changed"

# ---------------------------------------------------------------- Einstellungen
CONF_WEATHER_ENTITY = "weather_entity"
CONF_SHOPPING_LIST_ENTITY = "shopping_list_entity"
CONF_QUIET_START = "quiet_start"
CONF_QUIET_END = "quiet_end"
CONF_QUICK_WIN_MINUTES = "quick_win_minutes"
CONF_SPREAD_DAYS = "spread_days"
CONF_ESC_DAYS_2 = "escalation_days_2"
CONF_ESC_DAYS_3 = "escalation_days_3"
CONF_MONTHLY_GOAL = "monthly_goal_points"
CONF_CALENDAR_ENABLED = "calendar_enabled"

DEFAULT_SETTINGS: dict = {
    CONF_WEATHER_ENTITY: None,
    CONF_SHOPPING_LIST_ENTITY: None,
    CONF_QUIET_START: "22:00:00",
    CONF_QUIET_END: "07:00:00",
    CONF_QUICK_WIN_MINUTES: 15,
    CONF_SPREAD_DAYS: 3,
    CONF_ESC_DAYS_2: 1,
    CONF_ESC_DAYS_3: 3,
    CONF_MONTHLY_GOAL: 30,
    CONF_CALENDAR_ENABLED: True,
}

# ---------------------------------------------------------------- Auswahllisten
BASE_MODES = ["auto", "completion", "fixed"]
REPEAT_TYPES = ["once", "daily", "every_x_days", "weekly", "every_x_weeks", "monthly", "every_x_months", "on_demand"]
WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
ENERGY_LEVELS = ["low", "normal", "high"]
SEASONS = ["spring", "summer", "autumn", "winter"]
SEASON_MONTHS = {
    "spring": [3, 4, 5],
    "summer": [6, 7, 8],
    "autumn": [9, 10, 11],
    "winter": [12, 1, 2],
}
AREA_KINDS = ["room", "pets", "plants", "outdoor", "other"]
ENERGY_MODES = ["above", "below"]
MODES = ["vacation", "emergency", "guest"]

# Wetterzustände, bei denen wetterabhängige Aufgaben verschoben werden
BAD_WEATHER = {"rainy", "pouring", "lightning-rainy", "lightning", "snowy", "snowy-rainy", "hail"}

# Aufgabenzustände, die in keiner Liste/Summe auftauchen
HIDDEN_STATES = {"disabled", "paused", "emergency_hidden", "off_season", "unscheduled"}

# ---------------------------------------------------------------- Datenmodell (Standardwerte)
AREA_DEFAULTS: dict = {
    "name": "",
    "kind": "room",
    "guest_visible": False,
    "icon": None,
}

PERSON_DEFAULTS: dict = {
    "name": "",
    "person_entity": None,   # optional: person.xyz
    "notify_service": None,  # optional: z. B. notify.mobile_app_xyz (nur Info im Event)
    "monthly_goal": None,    # überschreibt Standard-Monatsziel
    "reward": "",
    "vacation": False,
}

TASK_DEFAULTS: dict = {
    "name": "",
    "area_id": None,
    "person_id": None,
    "rotation": [],
    "repeat_type": "once",
    "interval": 1,
    "weekdays": [],
    "day_of_month": None,
    "next_due": None,
    "maintenance_note": "",
    "warranty_until": None,
    "warranty_warning_days": 30,
    "notes": "",
    "window_start": None,
    "window_end": None,
    "weekend_pref": False,
    "depends_on": None,
    "base": "auto",          # auto | completion (ab Erledigung) | fixed (fester Tag)
    "deadline_days": None,   # "erledigen bis": so viele Tage nach dem Starttermin
    "temp": False,           # einmaliger Termin: verschwindet nach dem Erledigen
    "duration_min": 10,
    "energy": "normal",
    "points": 1,
    "critical": False,
    "subtasks": [],
    "seasons": [],
    "months": [],
    "weather_dependent": False,
    "energy_entity": None,
    "energy_mode": "above",
    "energy_threshold": 0,
    "supplies": [],
    "enabled": True,
    "last_done": None,
    "last_done_by": None,
    "remind_at": None,
    "escalation_notified": 0,
    "created": None,
}

DEFAULT_DATA: dict = {
    "areas": {},
    "persons": {},
    "tasks": {},
    "history": [],
    "settings": {},
    "modes": {"vacation": False, "emergency": False, "guest": False, "energy_level": "normal"},
    "meta": {},
}
