/* Lovelace-Karten des Hausorganisators. Werden von der Integration automatisch geladen. */
(() => {
"use strict";

// Erst registrieren, wenn die Oberfläche steht: Home Assistant ersetzt beim Start die
// Element-Registrierung, zu früh definierte Karten wären danach "unbekannt".
function register() {
if (customElements.get("hausorganisator-overview-card")) return;

const DOMAIN = "hausorganisator";
const HIDDEN = ["disabled", "paused", "emergency_hidden", "off_season", "unscheduled"];
const ACTIONABLE = ["due", "overdue"];
const STATE_TEXT = { blocked: "wartet", later: "später", waiting_window: "wartet auf Zeitfenster" };

/* ---------------------------------------------------------- gemeinsame Datenquelle */
// Ein Abonnement pro Verbindung, egal wie viele Karten auf der Seite liegen.
const stores = new WeakMap();

function watch(connection, listener) {
  let store = stores.get(connection);
  if (!store) {
    store = { listeners: new Set(), data: null, error: null, unsub: null };
    stores.set(connection, store);
  }
  store.listeners.add(listener);
  if (store.data || store.error) listener(store.data, store.error);
  if (!store.unsub) {
    const emit = () => store.listeners.forEach((l) => l(store.data, store.error));
    store.unsub = connection.subscribeMessage(
      (data) => { store.data = data; store.error = null; emit(); },
      { type: `${DOMAIN}/subscribe` },
    );
    store.unsub.catch((err) => { store.error = err; store.unsub = null; emit(); });
  }
  return () => {
    store.listeners.delete(listener);
    if (!store.listeners.size && store.unsub) {
      store.unsub.then((u) => u(), () => {});
      store.unsub = null;
      store.data = null;
    }
  };
}

/* ---------------------------------------------------------- Hilfen */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const icon = (name) => `<ha-icon icon="${esc(name)}"></ha-icon>`;
const fmtDate = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

function dueText(task, today) {
  if (!task.due) return "";
  const diff = dayDiff(task.due, today);
  if (diff === 0) return "heute";
  if (diff === 1) return "morgen";
  if (diff === -1) return "seit gestern";
  if (diff < 0) return `seit ${-diff} Tagen`;
  return `am ${fmtDate(task.due)}`;
}

const sortTasks = (list) => list.sort((a, b) =>
  (a.due || "9999").localeCompare(b.due || "9999") || b.critical - a.critical || a.name.localeCompare(b.name, "de"));

const active = (data) => data.tasks.filter((t) => !HIDDEN.includes(t.state) && t.due);

const STYLE = `
  :host { display: block; }
  ha-card { overflow: hidden; height: 100%; }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 16px 16px 8px; }
  .title { font-size: var(--ha-card-header-font-size, 20px); line-height: 1.3; }
  .sub, .meta, .empty { color: var(--secondary-text-color); font-size: 13px; }
  .body { padding: 0 16px 16px; }
  .empty { padding: 8px 0; }
  ha-icon { --mdc-icon-size: 20px; flex: none; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  button[disabled] { opacity: .4; cursor: default; }

  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .tile { background: var(--secondary-background-color); border-radius: 12px; padding: 10px 8px; text-align: center; }
  .big { font-size: 28px; font-weight: 600; line-height: 1.2; }
  .warn { color: var(--error-color); }
  .banner { display: flex; gap: 8px; align-items: center; margin-top: 8px; padding: 10px 12px; border-radius: 12px;
    background: var(--secondary-background-color); border-left: 4px solid var(--error-color); }

  .row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  .row:first-child { border-top: 0; }
  .grow { flex: 1; min-width: 0; text-align: left; overflow-wrap: anywhere; }
  .check { width: 40px; height: 40px; border-radius: 50%; border: 2px solid var(--primary-color);
    color: var(--primary-color); display: flex; align-items: center; justify-content: center; flex: none; }
  .check.done { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .row.over .meta .when { color: var(--error-color); font-weight: 600; }
  .row.done .name { text-decoration: line-through; color: var(--secondary-text-color); }
  .iconbtn { width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; flex: none;
    color: var(--secondary-text-color); border-radius: 50%; }
  .details { padding: 0 0 8px 50px; font-size: 14px; }
  .details label { display: flex; gap: 8px; align-items: center; padding: 4px 0; cursor: pointer; }
  .details input { width: 18px; height: 18px; accent-color: var(--primary-color); }
  .details .note { color: var(--secondary-text-color); white-space: pre-wrap; padding: 2px 0; }

  .bar { height: 8px; border-radius: 4px; background: var(--secondary-background-color); overflow: hidden; margin: 6px 0; }
  .bar > div { height: 100%; background: var(--primary-color); }
  .person { padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .person:first-child { border-top: 0; }
  .line { display: flex; justify-content: space-between; align-items: center; gap: 8px; }

  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 14px; border-radius: 20px;
    border: 1px solid var(--divider-color); }
  .chip.on { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  h4 { margin: 14px 0 4px; font-size: 14px; font-weight: 600; }
  h4:first-child { margin-top: 0; }
`;

/* ---------------------------------------------------------- Basisklasse */
class HausCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._open = new Set();
    this._busy = false;
    this.shadowRoot.addEventListener("click", (ev) => {
      const el = ev.target.closest("[data-do]");
      if (el && !el.disabled) this._action(el.dataset, el);
    });
  }

  setConfig(config) { this._config = { ...config }; this._render(); }

  set hass(hass) {
    const changedConnection = this._hass?.connection !== hass.connection;
    this._hass = hass;
    if (changedConnection) this._unsubscribe();
    this._subscribe();
  }

  connectedCallback() { this._subscribe(); }
  disconnectedCallback() { this._unsubscribe(); }

  _subscribe() {
    if (this._off || !this._hass || !this.isConnected) return;
    this._off = watch(this._hass.connection, (data, error) => {
      this._data = data;
      this._error = error;
      this._render();
    });
  }

  _unsubscribe() { this._off?.(); this._off = null; }

  getCardSize() { return 4; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  async _call(service, data) {
    if (this._busy) return;           // verhindert doppeltes Abhaken bei Doppeltipp
    this._busy = true;
    try {
      await this._hass.callService(DOMAIN, service, data);
    } catch (err) {
      this.dispatchEvent(new CustomEvent("hass-notification",
        { detail: { message: `Fehler: ${err.message || err}` }, bubbles: true, composed: true }));
      this._render();
    } finally {
      this._busy = false;
    }
  }

  _action(d) {
    switch (d.do) {
      case "toggle":
        this._open.has(d.id) ? this._open.delete(d.id) : this._open.add(d.id);
        this._render();
        break;
      case "complete": this._call("complete_task", { task: d.id }); break;
      case "snooze": this._call("snooze_task", { task: d.id, days: 1 }); break;
      case "mode": this._call("set_mode", { mode: d.mode, enabled: d.on !== "1" }); break;
      case "vacation": this._call("set_mode", { mode: "vacation", enabled: d.on !== "1", person: d.id }); break;
      case "energy": this._call("set_energy_level", { level: d.level }); break;
    }
  }

  _taskRow(task, { snooze = true, done = false } = {}) {
    const today = this._data.today;
    const open = this._open.has(task.id);
    const over = !done && task.due && task.due < today;
    const meta = [task.area, task.person, `${task.minutes} Min`, `${task.points} P`,
      task.blocked_by ? `wartet auf ${task.blocked_by}` : STATE_TEXT[task.state]].filter(Boolean).map(esc);
    if (!done && task.due) meta.unshift(`<span class="when">${esc(dueText(task, today))}</span>`);
    const check = done
      ? `<div class="check done">${icon("mdi:check")}</div>`
      : `<button class="check" data-do="complete" data-id="${esc(task.id)}" title="Erledigt"
           aria-label="${esc(task.name)} erledigt" ${task.state === "blocked" ? "disabled" : ""}>${icon("mdi:check")}</button>`;
    let details = "";
    if (open) {
      details = `<div class="details">${task.subtasks.map((s) => `
          <label><input type="checkbox" data-sub="${esc(s.id)}" data-id="${esc(task.id)}" ${s.done ? "checked" : ""}>
          ${esc(s.name)}</label>`).join("")}
        ${task.notes ? `<div class="note">${esc(task.notes)}</div>` : ""}
        ${task.maintenance_note ? `<div class="note">Wartung: ${esc(task.maintenance_note)}</div>` : ""}</div>`;
    }
    const more = task.subtasks.length || task.notes || task.maintenance_note;
    const count = task.subtasks.length ? ` (${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length})` : "";
    return `<div class="row ${over ? "over" : ""} ${done ? "done" : ""}">
        ${check}
        <${more ? `button data-do="toggle" data-id="${esc(task.id)}" aria-expanded="${open}"` : "div"} class="grow">
          <div class="name">${task.critical ? "❗ " : ""}${esc(task.name)}${count}</div>
          <div class="meta">${meta.join(" · ")}</div>
        </${more ? "button" : "div"}>
        ${snooze && !done ? `<button class="iconbtn" data-do="snooze" data-id="${esc(task.id)}"
           title="Auf morgen verschieben" aria-label="${esc(task.name)} verschieben">${icon("mdi:clock-plus-outline")}</button>` : ""}
      </div>${details}`;
  }

  _render() {
    let title = this._config.title ?? this.constructor.title;
    let sub = "";
    let body;
    if (this._error) {
      body = `<div class="empty">Keine Verbindung zum Hausorganisator. Home Assistant neu starten und Seite neu laden.</div>`;
    } else if (!this._data) {
      body = `<div class="empty">Lädt …</div>`;
    } else if (!this._data.ready) {
      body = `<div class="empty">Der Hausorganisator ist nicht geladen.</div>`;
    } else {
      const out = this._content(this._data);
      ({ body } = out);
      sub = out.sub || "";
      title = this._config.title || out.title || title;
    }
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card>
      <div class="head"><div class="title">${esc(title)}</div><div class="sub">${esc(sub)}</div></div>
      <div class="body">${body}</div></ha-card>`;
    this.shadowRoot.querySelectorAll("input[data-sub]").forEach((box) => box.addEventListener("change", () =>
      this._call("complete_subtask", { task: box.dataset.id, subtask: box.dataset.sub, done: box.checked })));
  }

  static getStubConfig() { return {}; }
}

/* ---------------------------------------------------------- 1) Übersicht */
class OverviewCard extends HausCard {
  static title = "Haushalt";

  _content(data) {
    const tasks = active(data);
    const tile = (label, end, done) => {
      const list = tasks.filter((t) => t.due <= end && t.state !== "blocked");
      const over = list.filter((t) => t.due < data.today).length;
      const minutes = list.reduce((s, t) => s + t.minutes, 0);
      return `<div class="tile"><div class="sub">${label}</div><div class="big">${list.length}</div>
        <div class="sub">offen · ${minutes} Min</div>
        <div class="sub">${done} erledigt</div>
        ${over ? `<div class="sub warn">${over} überfällig</div>` : ""}</div>`;
    };
    const critical = tasks.filter((t) => t.critical && ACTIONABLE.includes(t.state));
    const escalated = tasks.filter((t) => t.escalation >= 2);
    const banner = (text) => `<div class="banner">${icon("mdi:alert-circle")}<div class="grow">${text}</div></div>`;
    return {
      sub: data.modes.vacation ? "Urlaubsmodus" : data.modes.emergency ? "Notfallmodus" : data.modes.guest ? "Gästemodus" : "",
      body: `<div class="tiles">
          ${tile("Heute", data.today, data.done.day)}
          ${tile("Woche", data.week_end, data.done.week)}
          ${tile("Monat", data.month_end, data.done.month)}</div>
        ${critical.length ? banner(`Kritisch offen: ${critical.map((t) => esc(t.name)).join(", ")}`) : ""}
        ${escalated.length ? banner(`${escalated.length} Aufgabe(n) deutlich überfällig`) : ""}`,
    };
  }
}

/* ---------------------------------------------------------- 2) Aufgaben */
class TasksCard extends HausCard {
  static title = "Aufgaben";

  _personFilter(data) {
    const wanted = this._config.person;
    if (!wanted) return null;
    if (wanted === "me") {
      const me = data.persons.find((p) =>
        this._hass.states[p.person_entity]?.attributes?.user_id === this._hass.user?.id);
      return me || { id: "?", name: "Meine" };
    }
    const low = String(wanted).toLowerCase();
    return data.persons.find((p) => p.id === wanted || p.name.toLowerCase() === low) || { id: "?", name: wanted };
  }

  _content(data) {
    const { period = "today", area, show_completed = true, max = 0 } = this._config;
    const person = this._personFilter(data);
    const low = String(area || "").toLowerCase();
    const wantedArea = area && data.areas.find((a) => a.id === area || a.name.toLowerCase() === low);
    const match = (t) => (!person || t.person_id === person.id) && (!area || t.area_id === wantedArea?.id);
    const end = { today: data.today, week: data.week_end, month: data.month_end }[period];

    const open = sortTasks(active(data).filter((t) => match(t) && (!end || t.due <= end)));
    const done = show_completed ? data.tasks.filter((t) => match(t) && t.completed_today && !open.includes(t)) : [];
    const shown = max > 0 ? open.slice(0, max) : open;
    const label = { today: "Heute", week: "Diese Woche", month: "Dieser Monat", all: "Alle Aufgaben" }[period] || "Aufgaben";
    const rows = shown.map((t) => this._taskRow(t)).join("") +
      done.map((t) => this._taskRow(t, { done: true })).join("");
    return {
      title: [label, person?.name || wantedArea?.name].filter(Boolean).join(" · "),
      sub: `${open.length} offen`,
      body: (rows || `<div class="empty">Alles erledigt. 🎉</div>`) +
        (shown.length < open.length ? `<div class="empty">+ ${open.length - shown.length} weitere</div>` : ""),
    };
  }

  static getConfigElement() { return document.createElement("hausorganisator-tasks-card-editor"); }
  static getStubConfig() { return { period: "today" }; }
}

/* ---------------------------------------------------------- 3) Räume */
class RoomsCard extends HausCard {
  static title = "Räume";

  _content(data) {
    const tasks = active(data);
    const areas = [...data.areas, { id: null, name: "Ohne Raum", icon: "mdi:help-circle-outline" }];
    const rows = areas.map((area) => {
      const all = sortTasks(tasks.filter((t) => (t.area_id || null) === area.id));
      if (area.id === null && !all.length) return "";
      const due = all.filter((t) => t.due <= data.today);
      const over = due.filter((t) => t.due < data.today).length;
      const key = `area:${area.id}`;
      const open = this._open.has(key);
      const next = all.find((t) => t.due > data.today);
      const status = due.length ? `${due.length} fällig${over ? `, ${over} überfällig` : ""}`
        : next ? `nächste ${dueText(next, data.today)}` : "nichts geplant";
      return `<div class="row">${icon(area.icon || "mdi:home-outline")}
          <button class="grow" data-do="toggle" data-id="${esc(key)}" aria-expanded="${open}">
            <div>${esc(area.name)}</div><div class="meta ${over ? "warn" : ""}">${esc(status)}</div></button>
          ${icon(open ? "mdi:chevron-up" : due.length ? "mdi:chevron-down" : "mdi:check-circle-outline")}
        </div>
        ${open ? `<div>${all.map((t) => this._taskRow(t)).join("") || `<div class="empty">Keine Aufgaben.</div>`}</div>` : ""}`;
    }).join("");
    return { body: data.areas.length || tasks.length ? rows : `<div class="empty">Noch keine Räume angelegt.</div>` };
  }
}

/* ---------------------------------------------------------- 4) Personen */
class PersonsCard extends HausCard {
  static title = "Personen";

  _content(data) {
    const rows = data.persons.map((p) => `<div class="person">
        <div class="line"><strong>${esc(p.name)}</strong>
          <button class="chip ${p.vacation ? "on" : ""}" data-do="vacation" data-id="${esc(p.id)}"
            data-on="${p.vacation ? 1 : 0}" aria-pressed="${p.vacation}">${icon("mdi:beach")}Urlaub</button></div>
        <div class="meta">${p.open_assigned} offen · Woche: ${p.week.done} erledigt, ${p.week.points} P ·
          Serie: ${p.streak_days} Tage</div>
        ${p.goal ? `<div class="bar" role="progressbar" aria-label="Monatsziel" aria-valuenow="${p.month.points}"
            aria-valuemax="${p.goal}"><div style="width:${Math.min(100, Math.max(0, p.goal_progress))}%"></div></div>
          <div class="meta">${p.month.points} von ${p.goal} P im Monat${p.goal_reached ? " · Ziel erreicht 🏆" : ""}
            ${p.reward ? ` · Belohnung: ${esc(p.reward)}` : ""}</div>` : ""}
      </div>`).join("");
    return {
      sub: data.fairness_score === null ? "" : `Fairness ${data.fairness_score} %`,
      body: rows || `<div class="empty">Noch keine Personen angelegt.</div>`,
    };
  }
}

/* ---------------------------------------------------------- 5) Hinweise */
class AlertsCard extends HausCard {
  static title = "Hinweise";

  _content(data) {
    const late = sortTasks(active(data).filter((t) => t.due < data.today));
    const warranty = data.tasks.filter((t) =>
      t.warranty_days_left !== null && t.warranty_days_left <= t.warranty_warning_days);
    const service = data.tasks.filter((t) => t.maintenance_note && ACTIONABLE.includes(t.state));
    const supplies = data.tasks.flatMap((t) => t.supplies
      .filter((s) => s.requested || (s.stock !== null && s.stock !== undefined && s.stock <= (s.min || 0)))
      .map((s) => ({ ...s, task: t.name })));
    const line = (ic, name, meta, warn) => `<div class="row">${icon(ic)}<div class="grow"><div>${esc(name)}</div>
      <div class="meta ${warn ? "warn" : ""}">${esc(meta)}</div></div></div>`;
    const block = (heading, html) => (html ? `<h4>${heading}</h4>${html}` : "");
    const body =
      block("Überfällig", late.map((t) => this._taskRow(t)).join("")) +
      block("Vorräte", supplies.map((s) => line("mdi:cart-outline", s.name,
        `${s.task}${s.stock === null || s.stock === undefined ? "" : ` · Bestand ${s.stock}`}`)).join("")) +
      block("Wartung", service.map((t) => line("mdi:wrench-outline", t.name, t.maintenance_note)).join("")) +
      block("Garantie", warranty.map((t) => line("mdi:shield-alert-outline", t.name,
        t.warranty_days_left < 0 ? `abgelaufen am ${fmtDate(t.warranty_until)}`
          : `läuft in ${t.warranty_days_left} Tagen ab`, true)).join(""));
    return { body: body || `<div class="empty">Keine Hinweise.</div>` };
  }
}

/* ---------------------------------------------------------- 6) Modi & Energie */
class ModesCard extends HausCard {
  static title = "Modi & Energie";

  _content(data) {
    const chip = (attrs, on, ic, label) =>
      `<button class="chip ${on ? "on" : ""}" aria-pressed="${on}" ${attrs}>${ic ? icon(ic) : ""}${label}</button>`;
    const modes = [["vacation", "mdi:beach", "Urlaub"], ["emergency", "mdi:medical-bag", "Notfall"],
      ["guest", "mdi:account-group", "Gäste"]].map(([m, ic, label]) =>
      chip(`data-do="mode" data-mode="${m}" data-on="${data.modes[m] ? 1 : 0}"`, !!data.modes[m], ic, label)).join("");
    const energy = [["low", "Niedrig"], ["normal", "Normal"], ["high", "Hoch"]].map(([l, label]) =>
      chip(`data-do="energy" data-level="${l}"`, data.modes.energy_level === l, "", label)).join("");
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    const tips = data.recommended.map((id) => byId.get(id)).filter(Boolean).slice(0, 3);
    return {
      body: `<div class="chips">${modes}</div><h4>Mein Energielevel</h4><div class="chips">${energy}</div>
        <h4>Passt jetzt</h4>${tips.map((t) => this._taskRow(t, { snooze: false })).join("")
          || `<div class="empty">Gerade nichts fällig.</div>`}`,
    };
  }
}

/* ---------------------------------------------------------- Editor der Aufgabenkarte */
class TasksCardEditor extends HTMLElement {
  setConfig(config) { this._config = { ...config }; this._render(); }

  set hass(hass) {
    this._hass = hass;
    if (!this._off) this._off = watch(hass.connection, (data) => { this._data = data; this._render(); });
    this._render();
  }

  disconnectedCallback() { this._off?.(); this._off = null; }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const config = { ...ev.detail.value };
        for (const key of ["title", "person", "area"]) if (!config[key]) delete config[key];
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    const select = (name, options) => ({ name, selector: { select: { mode: "dropdown", options } } });
    const names = (list) => (list || []).map((x) => ({ value: x.name, label: x.name }));
    const labels = { title: "Titel (leer = automatisch)", period: "Zeitraum", person: "Person", area: "Raum",
      show_completed: "Heute Erledigtes anzeigen", max: "Höchstens anzeigen (0 = alle)" };
    this._form.hass = this._hass;
    this._form.computeLabel = (s) => labels[s.name];
    this._form.schema = [
      { name: "title", selector: { text: {} } },
      select("period", [{ value: "today", label: "Heute" }, { value: "week", label: "Woche" },
        { value: "month", label: "Monat" }, { value: "all", label: "Alle" }]),
      select("person", [{ value: "me", label: "Angemeldeter Benutzer" }, ...names(this._data?.persons)]),
      select("area", names(this._data?.areas)),
      { name: "show_completed", selector: { boolean: {} } },
      { name: "max", selector: { number: { min: 0, max: 100, mode: "box" } } },
    ];
    this._form.data = { period: "today", show_completed: true, max: 0, ...this._config };
  }
}
customElements.define("hausorganisator-tasks-card-editor", TasksCardEditor);

/* ---------------------------------------------------------- Registrierung */
window.customCards = window.customCards || [];
for (const [type, cls, name, description] of [
  ["overview", OverviewCard, "Übersicht", "Heute, Woche und Monat auf einen Blick"],
  ["tasks", TasksCard, "Aufgaben", "Aufgaben abhaken, filterbar nach Person, Raum und Zeitraum"],
  ["rooms", RoomsCard, "Räume", "Stand jedes Raums, zum Aufklappen"],
  ["persons", PersonsCard, "Personen", "Punkte, Monatsziel, Serie und Urlaub"],
  ["alerts", AlertsCard, "Hinweise", "Überfälliges, Vorräte, Wartung und Garantie"],
  ["modes", ModesCard, "Modi & Energie", "Urlaub, Notfall, Gäste und Energielevel"],
]) {
  customElements.define(`hausorganisator-${type}-card`, cls);
  window.customCards.push({ type: `hausorganisator-${type}-card`, name: `Hausorganisator: ${name}`, description, preview: true });
}
}

(function whenReady() {
  if (customElements.get("home-assistant")) register();
  else setTimeout(whenReady, 50);
})();
})();
