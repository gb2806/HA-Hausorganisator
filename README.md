# 🏠 Hausorganisator – Home Assistant Custom Integration

Digitaler Haushaltsorganisator mit Tages-, Wochen- und Monatsübersichten, Rotation, Fairness-Statistik,
nativen `todo`-Listen, Kalender, Smart-Home-Triggern, Verbrauchsmaterial, Modi und Backup.
**Startet komplett leer** – es sind keine Personen, Räume oder Aufgaben vorbelegt.

---

## 1. Architektur im Überblick

```
custom_components/hausorganisator/
├── __init__.py        Setup, Plattformen, Service-Registrierung
├── const.py           Konstanten, Standardwerte, Event-Namen (ohne HA-Imports)
├── scheduler.py       Reine Planungslogik: Wiederholung, Saison, Zeitfenster, Eskalation, Streaks
├── storage.py         Store (.storage/hausorganisator.data): Bereiche, Personen, Aufgaben, Verlauf
├── coordinator.py     Fachlogik, Zustände je Aufgabe, Übersichten, alle Aktionen, Export/Import
├── config_flow.py     Ersteinrichtung + Options-Flow (Verwaltung von Bereichen/Personen/Aufgaben)
├── entity.py          Basisklasse + dynamische Personen-Entitäten
├── todo.py  sensor.py  switch.py  select.py  calendar.py
├── diagnostics.py     Diagnosedaten (Namen/Notizen/Entitäten geschwärzt)
├── services.yaml  strings.json  translations/{de,en}.json
```

**Datenmodell** (alles in einer Store-Datei, Version 1): `areas`, `persons`, `tasks`, `history`
(letzte 3000 Erledigungen/Punkte-Ausgleiche), `settings`, `modes`, `meta`.

**Aufgabenzustände** (pro Aufgabe berechnet, jede Minute): `due`, `overdue`, `blocked` (Vorgänger offen),
`later` („Später heute“), `waiting_window` (außerhalb Zeitfenster), `upcoming`, sowie versteckt:
`paused` (Urlaub), `emergency_hidden` (Krankheitsmodus), `off_season`, `disabled`, `unscheduled`.

**Entitäten**

| Plattform | Entitäten |
|---|---|
| `todo` | Heute · Diese Woche · Dieser Monat · Quick-Wins · Gäste-Checkliste · je Person „Aufgaben <Name> (heute)“ |
| `calendar` | Aufgaben (Ganztagstermine inkl. Vorschau wiederkehrender Fälligkeiten; in den Einstellungen abschaltbar) |
| `sensor` | Tages-/Wochen-/Monatsübersicht · Fairness · Wochen-Review · Energie-Empfehlungen · Eskalationen · Wartung & Garantie · je Person „Punkte (Woche)“ |
| `switch` | Urlaub/Pause · Notfall-/Krankheitsmodus · Gäste kommen · je Person „Urlaub <Name>“ |
| `select` | Energie-Level (niedrig / normal / hoch) |

**Services** (`hausorganisator.*`): `complete_task`, `complete_subtask`, `snooze_task`, `remind_later`,
`assign_task`, `swap_task`, `set_energy_level`, `request_supply`, `restock_supply`, `set_mode`,
`export_data`, `import_data`, `get_guest_checklist`. Aufgaben und Personen werden per **Name oder ID** angegeben.

**Events** (alle mit `task_id`, `task`, `area`, `person`, `due`, `critical` …)

| Event | Wann |
|---|---|
| `hausorganisator_task_completed` | Aufgabe erledigt (`completed_by`, `on_time`, `points`, `next_due`, `next_person`) |
| `hausorganisator_task_escalated` | Eskalationsstufe gestiegen (`level` 2/3, `person_home`, `quiet_hours`, **`should_notify`**, `notify_service`) |
| `hausorganisator_task_reminder` | „Später heute“-Zeitpunkt erreicht |
| `hausorganisator_task_snoozed` / `_swapped` / `_weather_postponed` | verschoben / getauscht / wegen Regen verschoben |
| `hausorganisator_supply_low` | Vorrat aufgebraucht bzw. Nachkauf ausgelöst |
| `hausorganisator_warranty_expiring` | Garantie-/Ablaufdatum in Warnfrist |
| `hausorganisator_mode_changed` | Urlaub/Notfall/Gäste umgeschaltet |

### Wichtige Logikregeln
- **Rhythmus:** `daily`, `every_x_days` (ab Erledigung), `weekly`/`every_x_weeks` mit Wochentagen und `monthly`/`every_x_months` mit Monatstag (ab Fälligkeit, Tag wird auf Monatslänge gekappt), `once`.
- **Rotation:** Ab 2 Personen in der Rotationsgruppe wechselt die Zuständigkeit beim Abhaken zur nächsten Person.
- **Pünktlichkeit/Streaks:** Eine Erledigung zählt als pünktlich, wenn sie am Fälligkeitstag oder früher erfolgt. Tages-Streak = aufeinanderfolgende Tage mit ≥ 1 pünktlicher Erledigung, Wochen-Streak analog.
- **Abhängigkeiten:** Eine Folgeaufgabe ist `blocked`, solange die Vorgänger-Aufgabe heute oder früher fällig und noch nicht erledigt ist. Zyklen werden beim Anlegen abgelehnt.
- **Eskalation:** Stufe 1 = heute fällig · Stufe 2 = ab *X* Tagen überfällig (Standard 1) · Stufe 3 = ab *Y* Tagen (Standard 3) oder kritische Aufgabe ab Stufe-2-Grenze. Das Event feuert nur, wenn die Person nicht nachweislich abwesend ist und keine Ruhezeit herrscht (kritische Stufe 3 ignoriert die Ruhezeit); sonst wird es nachgeholt.
- **Wetter:** Wetterabhängige Aufgaben, die fällig sind, werden bei Regen/Schnee/Hagel/Gewitter automatisch auf morgen verschoben (Zustand der konfigurierten `weather`-Entität).
- **Solar/Strompreis:** Ist ein Sensor verknüpft, steht die Aufgabe im Attribut `optimal_now` des Sensors „Energie-Empfehlungen“, sobald der Wert ≥ bzw. ≤ Schwellwert ist.
- **Urlaub:** Pausierte Aufgaben sind unsichtbar und stauen sich nicht auf; beim Beenden werden überfällige Aufgaben auf die nächsten *N* Tage verteilt (kritische zuerst).
- **Nach dem Abhaken** werden Unteraufgaben zurückgesetzt, Vorräte reduziert (bei Bestand ≤ Mindestbestand → Einkaufsliste) und die nächste Fälligkeit inkl. Wochenend-/Saison-Präferenz berechnet.

---

## 2. Installation

**Über HACS (empfohlen)**
1. Dieses Repository auf GitHub hochladen (Ordner `custom_components/` und `hacs.json` im Wurzelverzeichnis) und in `manifest.json` die URLs anpassen.
2. HACS → ⋮ → *Benutzerdefinierte Repositories* → URL einfügen, Kategorie **Integration**.
3. „Hausorganisator“ installieren, Home Assistant **neu starten**.

**Manuell:** `custom_components/hausorganisator` nach `/config/custom_components/` kopieren, neu starten.

**Einrichten:** *Einstellungen → Geräte & Dienste → Integration hinzufügen → Hausorganisator*.
Im ersten Dialog optional Wetter-Entität, Einkaufsliste (`todo.*`), Ruhezeiten, Eskalationsgrenzen und Monatsziel wählen.

> Beim **Entfernen** der Integration werden auch die gespeicherten Daten gelöscht – vorher `export_data` ausführen.

## 3. Leer starten & Daten anlegen

*Einstellungen → Geräte & Dienste → Hausorganisator → Konfigurieren*:

1. **Bereiche / Räume** → *Bereich hinzufügen*: Name, Art (Raum, Haustiere, Pflanzen, Außenbereich, Sonstiges), „Sichtbarer Gästebereich“.
2. **Personen** → optional `person`-Entität (Anwesenheit), Notify-Dienst (nur Info im Event), Monatsziel, Belohnung.
3. **Aufgaben** → zweistufiges Formular: (1) Name, Bereich, Person/Rotation, Rhythmus, Fälligkeit, Dauer, Punkte, Energie, kritisch, Notizen; (2) Zeitfenster, Wochenende, Vorgänger, Unteraufgaben, Saison, Wetter, Solar-Kopplung, Verbrauchsmaterial, Wartung/Garantie.
   - *Unteraufgaben*: eine pro Zeile.
   - *Verbrauchsmaterial*: eine Zeile je Artikel im Format `Name;Bestand;Mindestbestand;Verbrauch` (z. B. `Entkalker;2;0;1`; Bestand leer = kein Zähler).
4. **Einstellungen**: Wetter, Einkaufsliste, Ruhezeiten, Quick-Win-Grenze, Eskalation, Monatsziel, Kalender an/aus.

### Schnell Termine per YAML anlegen
Unter *Entwicklerwerkzeuge → Aktionen* `hausorganisator.import_data` mit `content`. Einmalige Termine (`events`) verschwinden nach dem Erledigen komplett; `until` ist die Frist („kann schon früher, muss aber nicht“). Aufgaben dürfen auch nur ein Name sein:

```yaml
events:
  - {name: Balkon streichen, date: "2026-12-24", until: "2026-12-30", area: Balkon}
  - {name: Sperrmüll anmelden, in_days: 2}
tasks:
  - Gießen
  - {name: Saugen, area: Küche, repeat_type: weekly, base: completion, deadline_days: 2}   # nach dem Erledigen erst in 7 Tagen
  - {name: Saugen, area: Flur, repeat_type: every_x_weeks, interval: 2, base: fixed}       # fester Rhythmus
```

`base`: `completion` = Rhythmus ab Erledigung, `fixed` = fester Tag/Rhythmus, `auto` = Standard. `deadline_days`: Tage nach dem Starttermin, bis die Aufgabe als überfällig gilt. Gleicher Name in verschiedenen Bereichen ist erlaubt.

### Vorlagen importieren (Beispiel)
Service `hausorganisator.import_data` mit `content` (YAML oder JSON); Bereiche/Personen werden per Name zugeordnet, fehlende Bereiche automatisch angelegt:

```yaml
areas:
  - {name: Wohnzimmer, guest_visible: true}
  - {name: Bad, guest_visible: true}
tasks:
  - {name: Aufräumen, area: Wohnzimmer, repeat_type: daily, duration_min: 10}
  - {name: Saugen, area: Wohnzimmer, repeat_type: weekly, weekdays: [sat], depends_on: Aufräumen, duration_min: 20, points: 3}
  - {name: Wischen, area: Wohnzimmer, repeat_type: weekly, weekdays: [sat], depends_on: Saugen, duration_min: 20, points: 3}
  - {name: Kalkfilter wechseln, area: Bad, repeat_type: every_x_months, interval: 3, start_in_days: 7,
     maintenance_note: Filter Typ X, supplies: [{name: Ersatzfilter, stock: 1, min: 0}]}
```

## 4. Dashboard (Beispiel, Entity-IDs ggf. anpassen)

Entity-IDs entstehen aus Gerätename + Entitätsname (z. B. `todo.hausorganisator_heute`, `sensor.hausorganisator_wochen_review`) – in *Einstellungen → Entitäten* nachsehen.

```yaml
type: sections   # oder vertical-stack in älteren Dashboards
sections:
  - type: grid
    cards:
      - type: heading
        heading: Heute
      - type: todo-list
        entity: todo.hausorganisator_heute
      - type: todo-list
        entity: todo.hausorganisator_quick_wins
        title: Quick-Wins
  - type: grid
    cards:
      - type: heading
        heading: Woche & Monat
      - type: todo-list
        entity: todo.hausorganisator_diese_woche
      - type: todo-list
        entity: todo.hausorganisator_dieser_monat
      - type: calendar
        entities: [calendar.hausorganisator_aufgaben]
  - type: grid
    cards:
      - type: heading
        heading: Fairness & Review
      - type: entities
        entities:
          - sensor.hausorganisator_fairness
          - sensor.hausorganisator_punkte_anna_woche   # je Person
          - sensor.hausorganisator_eskalationen
          - sensor.hausorganisator_wartung_garantie
      - type: markdown
        title: Wochen-Review
        content: >
          {% set r = states.sensor.hausorganisator_wochen_review.attributes %}
          **Erledigt:** {{ r.done_count }} ({{ r.points }} Punkte) ·
          **Letzte Woche:** {{ r.last_week.done }}

          **Offen aus Vorwochen:**
          {% for i in r.still_open %}- {{ i.name }} ({{ i.due }})
          {% else %}– nichts –{% endfor %}

          **Nächste Woche:**
          {% for i in r.next_week %}- {{ i.name }} ({{ i.due }})
          {% endfor %}
  - type: grid
    cards:
      - type: heading
        heading: Modi
      - type: entities
        entities:
          - select.hausorganisator_energie_level
          - switch.hausorganisator_urlaub_pause
          - switch.hausorganisator_notfall_krankheitsmodus
          - switch.hausorganisator_gaste_kommen
          - todo.hausorganisator_gaste_checkliste
```

## 5. Typische Automationen

**NFC-Tag → Aufgabe erledigt**
```yaml
alias: NFC – Müll rausgebracht
trigger:
  - platform: tag
    tag_id: DEINE-TAG-ID
action:
  - action: hausorganisator.complete_task
    data: {task: Müll rausbringen, person: Anna}
```

**Saugroboter fertig → Saugen abhaken**
```yaml
trigger:
  - platform: state
    entity_id: vacuum.roboter
    from: cleaning
    to: docked
action:
  - action: hausorganisator.complete_task
    data: {task: Saugen}
```

**Waschmaschine fertig → „Später heute“ ans Aufhängen erinnern**
```yaml
trigger:
  - platform: state
    entity_id: sensor.waschmaschine_status
    to: "Fertig"
action:
  - action: hausorganisator.remind_later
    data: {task: Wäsche aufhängen, minutes: 30}
```

**Regen-Verschiebung:** Aufgabe mit „Nur bei trockenem Wetter“ anlegen und in den Einstellungen die `weather`-Entität wählen – das Verschieben passiert automatisch. Optionale Info:
```yaml
trigger:
  - platform: event
    event_type: hausorganisator_task_weather_postponed
action:
  - action: notify.notify
    data: {message: "{{ trigger.event.data.task }} wegen Regen auf morgen verschoben."}
```

**Solar-Hinweis**
```yaml
trigger:
  - platform: template
    value_template: >
      {{ state_attr('sensor.hausorganisator_energie_empfehlungen', 'optimal_now') | length > 0 }}
action:
  - action: notify.notify
    data:
      message: >
        Jetzt optimal: {{ state_attr('sensor.hausorganisator_energie_empfehlungen','optimal_now')
        | map(attribute='name') | join(', ') }}
```

**Eskalations-Alarm** (nur wenn Anwesenheit/Ruhezeit passen)
```yaml
trigger:
  - platform: event
    event_type: hausorganisator_task_escalated
condition:
  - "{{ trigger.event.data.should_notify }}"
action:
  - action: notify.notify
    data:
      title: "Stufe {{ trigger.event.data.level }}: {{ trigger.event.data.task }}"
      message: "{{ trigger.event.data.person or 'Jemand' }} – seit {{ trigger.event.data.overdue_days }} Tag(en) fällig"
```

**Gäste-Modus** (Schalter oder Service)
```yaml
action:
  - action: hausorganisator.set_mode
    data: {mode: guest, enabled: true}
  - action: hausorganisator.get_guest_checklist
    response_variable: guests
  - action: notify.notify
    data:
      message: "{{ guests.checklist | map(attribute='task') | join(', ') }}"
```
Die Liste `todo.hausorganisator_gaste_checkliste` enthält dann **alle** Aufgaben der Gästebereiche (Vorgänger zuerst, kritische und überfällige vorn).

**Krankheits-Modus**
```yaml
action:
  - action: hausorganisator.set_mode
    data: {mode: emergency, enabled: true}
```
Alle nicht „kritischen“ Aufgaben verschwinden aus Listen, Summen und Kalender, bis der Modus wieder aus ist.

**Backup per Automation**
```yaml
action:
  - action: hausorganisator.export_data
    data: {format: yaml, path: backups/hausorganisator.yaml, include_history: true}
```
(Pfad relativ zu `/config`; außerhalb muss er in `allowlist_external_dirs` stehen.)

## Aufgaben „Bei Bedarf“
Für Dinge ohne festen Tag (Spülmaschine, Wäsche): Wiederholung **Bei Bedarf**. Auf der Startseite antippen →
„Habe ich erledigt“ oder „Auf die Liste“. Per Automation: Dienst `hausorganisator.request_task`
(z. B. wenn die Spülmaschine fertig ist).

## Panel „Haushalt“ in der Seitenleiste
Für **alle Benutzer**, auch ohne Admin-Rechte: Heute, Aufgaben (Schnelleingabe und Vorschläge), Räume und Personen.
Die Einstellungen der Integration bleiben Administratoren vorbehalten.
Hinweis: Wer angemeldet ist, kann Aufgaben, Räume und Personen auch löschen.

## Lovelace-Karten
Die Integration lädt die Karten selbst – keine Ressource und kein Dashboard-Import nötig.
Dashboard bearbeiten → **Karte hinzufügen** → nach „Hausorganisator“ suchen.

**Alles in einer Karte** (empfohlen): `type: custom:hausorganisator-app-card`
Optionen: `height` (Pixel, Standard 640), `transparent` (Standard `true`), `title`.
Die Karte zeigt oben klickbare Kennzahlen (Zu tun, Überfällig, Bei Bedarf, Erledigt, Alle, Bereiche, Hinweise, Team). Jede öffnet ein Pop-up über allem; „Alle“ ist die Gesamtübersicht mit Suche und Filter. Haustiere und Pflanzen erscheinen getrennt von den Räumen. `layout: page` wird nicht mehr gebraucht.

```yaml
type: custom:hausorganisator-overview-card   # Heute / Woche / Monat
type: custom:hausorganisator-tasks-card      # Aufgaben zum Abhaken
type: custom:hausorganisator-rooms-card      # Räume
type: custom:hausorganisator-persons-card    # Punkte, Ziele, Urlaub
type: custom:hausorganisator-alerts-card     # Überfällig, Vorräte, Wartung, Garantie
type: custom:hausorganisator-modes-card      # Modi und Energielevel
```
Jede Karte versteht `title`. Die Aufgabenkarte zusätzlich:
`period` (`today`, `week`, `month`, `all`), `person` (Name oder `me`), `area` (Name), `show_completed`, `max`.

## 6. Hinweise
- Ein Aufgabenobjekt erscheint in Wochen-/Monatsübersichten mit seiner **nächsten** Fälligkeit; der Kalender zeigt zusätzlich Folgetermine.
- „Freie Tage“ werden als Samstag/Sonntag interpretiert.
- Hausorganisator-Sensoren liefern Listen (max. 25 Einträge) als Attribute – für längere Listen die todo-Entitäten nutzen.
- Entwickelt gegen Home Assistant ≥ 2025.1 (Python 3.13). Bitte nach der Installation einmal die Logs prüfen und Fehler melden.
