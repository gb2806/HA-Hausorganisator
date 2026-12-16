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
      case "complete":
        if (this._data.persons.length) { this._asking = d.id; this._render(); }
        else this._call("complete_task", { task: d.id });
        break;
      case "complete-by":
        this._asking = null;
        this._call("complete_task", d.person ? { task: d.id, person: d.person } : { task: d.id });
        break;
      case "complete-cancel": this._asking = null; this._render(); break;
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
      </div>${this._asking === task.id && !done ? `<div class="details"><div class="meta">Wer hat es erledigt?</div>
        <div class="chips">${this._data.persons.map((p) => `<button class="chip" data-do="complete-by" data-id="${esc(task.id)}"
          data-person="${esc(p.id)}">${esc(p.name)}</button>`).join("")}
          <button class="chip" data-do="complete-cancel">Abbrechen</button></div></div>` : ""}${details}`;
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

/* ---------------------------------------------------------- 7) Alles in einer Karte */
// Übersicht mit klickbaren Kennzahlen; Listen und Details öffnen als Pop-up über allem.
const HAS_POPOVER = typeof HTMLElement.prototype.showPopover === "function";
const KIND_ORDER = ["room", "outdoor", "pets", "plants", "other"];
const KIND_LABEL = { room: "Räume", outdoor: "Draußen", pets: "Haustiere", plants: "Pflanzen", other: "Sonstiges" };
const KIND_ICON = { room: "mdi:home-outline", outdoor: "mdi:tree-outline", pets: "mdi:paw",
  plants: "mdi:flower-outline", other: "mdi:shape-outline" };
const areaIcon = (a) => a.icon || KIND_ICON[a.kind] || "mdi:home-outline";
const REPEAT_TEXT = { once: "Einmalig", daily: "Täglich", every_x_days: "Alle {n} Tage", weekly: "Jede Woche",
  every_x_weeks: "Alle {n} Wochen", monthly: "Jeden Monat", every_x_months: "Alle {n} Monate", on_demand: "Bei Bedarf" };

const APP_STYLE = `
  ha-card.app { height: auto; overflow: visible; padding: 2px 0 10px; }
  ha-card.clear { background: transparent; border: none; box-shadow: none; }
  .apphead { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 8px 12px;
    padding: 12px 14px 8px; }
  .apphead .title { font-size: 22px; font-weight: 600; line-height: 1.2; }
  .summary { font-size: 14px; color: var(--secondary-text-color); margin-top: 2px; }
  .who { display: flex; flex-wrap: wrap; gap: 6px; }
  .who .chip, .toolbar .chip { min-height: 34px; padding: 0 12px; font-size: 13px; }

  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 8px; padding: 2px 12px 10px; }
  .kpi { display: flex; flex-direction: column; justify-content: space-between; gap: 6px; min-height: 84px; padding: 10px;
    text-align: left; border-radius: 16px; border: 2px solid transparent; box-shadow: 0 1px 3px rgba(0,0,0,.14);
    background: color-mix(in srgb, var(--card-background-color, #fff) 88%, transparent); }
  .kpi .top { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
  .kpi .num { font-size: 28px; font-weight: 700; line-height: 1; }
  .kpi .lab { font-size: 14px; font-weight: 600; line-height: 1.2; }
  .kpi .sub { font-size: 11px; color: var(--secondary-text-color); min-height: 14px; }
  .kpi.accent { border-color: var(--primary-color); }
  .kpi.accent .num, .kpi.accent ha-icon { color: var(--primary-color); }
  .kpi.warn { border-color: var(--error-color); }
  .kpi.warn .num, .kpi.warn ha-icon { color: var(--error-color); }
  .kpi.zero .num, .kpi.zero ha-icon { opacity: .45; }

  .columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr)); gap: 0 16px;
    padding: 0 12px; align-items: start; }
  .col { min-width: 0; }
  .group { margin: 10px 4px 6px; font-size: 13px; font-weight: 600; color: var(--secondary-text-color); }
  .more { display: block; width: 100%; min-height: 40px; text-align: center; color: var(--primary-color); font-weight: 600; }
  .strip { display: flex; align-items: center; gap: 8px; overflow-x: auto; padding: 2px 2px 8px;
    scrollbar-width: thin; -webkit-overflow-scrolling: touch; }
  .strip .chip { flex: none; background: color-mix(in srgb, var(--card-background-color, #fff) 88%, transparent); }
  .arow { width: 100%; text-align: left; min-height: 48px; border-left-color: var(--divider-color); }
  .sep { flex: none; width: 1px; height: 22px; background: var(--divider-color); }
  .count { min-width: 20px; height: 20px; padding: 0 5px; border-radius: 10px; font-size: 12px; font-weight: 700; line-height: 20px;
    text-align: center; background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .chips.wrap { flex-wrap: wrap; }

  .item { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; padding: 10px 10px 10px 12px;
    border-radius: 14px; border-left: 5px solid var(--primary-color); box-shadow: 0 1px 3px rgba(0,0,0,.12);
    background: color-mix(in srgb, var(--card-background-color, #fff) 88%, transparent); }
  .item.over { border-left-color: var(--error-color); }
  .item.muted { border-left-color: var(--divider-color); }
  .item .name { font-weight: 600; }
  .late { color: var(--error-color); font-weight: 600; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 0 16px;
    border-radius: 22px; background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight: 600; flex: none; }
  .btn.small { min-height: 38px; padding: 0 14px; font-size: 14px; }
  .btn.plain { background: transparent; color: var(--primary-text-color); border: 1px solid var(--divider-color); }
  .btn.wide { width: 100%; }
  .btn.big { min-height: 56px; font-size: 17px; }
  .btn[disabled] { opacity: .5; cursor: not-allowed; }
  .subs label { padding: 6px 12px; margin-bottom: 6px; border-radius: 12px; font-size: 16px; font-weight: 500;
    background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  .subs label.ticked { opacity: .6; text-decoration: line-through; }
  .dlgbody .subs input { width: 24px; height: 24px; }
  .bar { height: 8px; margin: 0 4px 8px; border-radius: 4px; background: var(--divider-color); overflow: hidden; }
  .bar > div { height: 100%; background: var(--primary-color); }
  .undo { min-height: 36px; padding: 0 12px; border-radius: 18px; border: 1px solid var(--divider-color); font-size: 13px; flex: none; }
  .blank { text-align: center; padding: 28px 16px; color: var(--secondary-text-color); }
  .blank ha-icon { --mdc-icon-size: 44px; color: var(--primary-color); }
  .demand { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: 8px; }
  .tile2 { display: block; min-height: 76px; padding: 10px; border-radius: 14px; text-align: left; border: 2px solid transparent;
    background: color-mix(in srgb, var(--card-background-color, #fff) 88%, transparent); box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  .tile2.wanted { border-color: var(--primary-color); }
  .tile2 .name { font-weight: 600; overflow-wrap: anywhere; }
  .tile2 ha-icon { color: var(--primary-color); }
  .tile2 .late { font-weight: 600; }

  dialog { padding: 0; border: 0; border-radius: 22px; width: min(640px, calc(100vw - 20px)); max-width: none; max-height: none;
    overflow: hidden; font: inherit; color: var(--primary-text-color); box-shadow: 0 12px 48px rgba(0,0,0,.5);
    background: linear-gradient(var(--card-background-color, #fff), var(--card-background-color, #fff)), var(--dlg-base, #1f1d24); }
  dialog:not([open]) { display: none; }
  dialog[open]:not(:modal) { position: fixed; inset: 0; margin: auto; height: fit-content; z-index: 2147483000; }
  dialog::backdrop { background: rgba(0,0,0,.55); }
  .dlgbox { display: flex; flex-direction: column; max-height: min(88vh, 780px); max-height: min(88dvh, 780px); }
  .dlghead { display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--divider-color); }
  .dlghead .grow { padding: 2px 0; }
  .dlgtitle { font-size: 18px; font-weight: 600; line-height: 1.25; }
  .hbtn { display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 50%; flex: none; }
  .hbtn ha-icon { --mdc-icon-size: 24px; }
  .dlgbody { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 8px 14px 18px; }
  .toolbar { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 6px; }
  .toolbar .chips { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 2px; }
  .toolbar .chip { flex: none; }
  .search { width: 100%; min-height: 44px; padding: 0 14px; border-radius: 22px; font: inherit; color: var(--primary-text-color);
    background: color-mix(in srgb, var(--primary-text-color) 8%, transparent); border: 1px solid var(--divider-color); }
  .dlgtoast { margin: 0 12px 12px; padding: 12px 16px; border-radius: 14px; font-size: 14px;
    background: var(--primary-text-color); color: var(--primary-background-color, #fff); }
  .facts { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin: 6px 0 10px; font-size: 14px; }
  .facts .k { color: var(--secondary-text-color); }
  .facts .note { grid-column: 1 / -1; white-space: pre-wrap; color: var(--secondary-text-color); }
  .stat { display: inline-block; margin: 2px 0 6px; padding: 4px 12px; border-radius: 14px; font-size: 13px; font-weight: 600;
    background: color-mix(in srgb, var(--primary-color) 20%, transparent); }
  .stat.over { background: color-mix(in srgb, var(--error-color) 22%, transparent); color: var(--error-color); }
  .subs label { display: flex; gap: 10px; align-items: center; min-height: 42px; cursor: pointer; }
  .subs input { width: 20px; height: 20px; accent-color: var(--primary-color); }
  .actions { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
  .askgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 8px 0 12px; }

  #toast { position: fixed; inset: auto; left: 50%; bottom: 20px; transform: translateX(-50%); margin: 0; width: max-content;
    max-width: min(520px, calc(100vw - 24px)); box-sizing: border-box; border: 0; padding: 12px 18px; border-radius: 14px;
    font-size: 14px; box-shadow: 0 4px 16px rgba(0,0,0,.35); z-index: 2147483001;
    background: var(--primary-text-color); color: var(--primary-background-color, #fff); }
  #toast[hidden] { display: none; }
`;

const fmtDay = (iso) => new Date(`${iso}T12:00:00`)
  .toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });

function dayName(iso, today) {
  const diff = dayDiff(iso, today);
  return diff === 0 ? "Heute" : diff === 1 ? "Morgen" : diff === -1 ? "Gestern" : fmtDay(iso);
}

// Kategorie einer Aufgabe: fällig, geplant, bei Bedarf (ohne Termin) oder pausiert
function catOf(t, today) {
  const blocked = ["disabled", "paused", "emergency_hidden", "off_season"];
  if (t.raw.repeat_type === "on_demand" && !t.due && !blocked.includes(t.state)) return "demand";
  if (HIDDEN.includes(t.state) || !t.due) return "paused";
  return t.due <= today ? "due" : "planned";
}

const stepsOpen = (t) => (t.subtasks || []).filter((x) => !x.done).length;
const isLate = (t) => t.state === "overdue";
const dayBis = (t, today) => t.deadline && t.deadline > t.due ? `bis ${dayName(t.deadline, today).replace("Morgen", "morgen")}` : "";
const openCount = (data, id) => {
  const today = data.today;
  return data.tasks.filter((t) => t.area_id === id && t.raw.enabled && catOf(t, today) === "due").length;
};
const byOpen = (data, list) => [...list].sort((a, b) => openCount(data, b.id) - openCount(data, a.id)
  || a.name.localeCompare(b.name, "de"));

// Ein deckender Grund hinter dem Pop-up, damit es in jedem Design lesbar bleibt
function solidBase(el) {
  const parse = (value) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#010203";
      ctx.fillStyle = value;
      if (ctx.fillStyle === "#010203" && value.toLowerCase() !== "#010203") return null;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    } catch (err) { return null; }
  };
  const style = getComputedStyle(el);
  const bg = parse(style.getPropertyValue("--primary-background-color").trim());
  if (bg && bg.a === 1) return `rgb(${bg.r}, ${bg.g}, ${bg.b})`;
  const text = parse(style.getPropertyValue("--primary-text-color").trim());
  const lightText = text ? 0.299 * text.r + 0.587 * text.g + 0.114 * text.b > 140 : false;
  return lightText ? "#25232b" : "#ffffff";
}

class AppCard extends HausCard {
  static title = "Haushalt";

  constructor() {
    super();
    this._who = "";        // Personenfilter
    this._stack = [];      // geöffnete Pop-up-Ansichten, oben liegt die sichtbare
    this._status = "all";  // Filter in der Gesamtliste
    this._search = "";
    this._pending = new Set();
    this._ev = { name: "", days: 0, date: "", until: "", area: "" };
    this._last = {};
    this.shadowRoot.addEventListener("change", (ev) => {
      const el = ev.target;
      if (el.dataset?.ev) { this._ev[el.dataset.ev] = el.value; if (el.dataset.ev === "date") { this._ev.days = null; this._render(); } }
      if (el.dataset?.check) {
        this._do(`sub:${el.dataset.id}:${el.dataset.check}`, () => this._hass.callService(DOMAIN, "complete_subtask",
          { task: el.dataset.id, subtask: el.dataset.check, done: el.checked, complete_task_when_all_done: false }));
      }
    });
    this.shadowRoot.addEventListener("input", (ev) => {
      if (ev.target.dataset?.search !== undefined) { this._search = ev.target.value; this._paintDialog(); }
      if (ev.target.dataset?.newdemand !== undefined) this._newName = ev.target.value;
      if (ev.target.dataset?.ev) this._ev[ev.target.dataset.ev] = ev.target.value;
    });
    this.shadowRoot.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target.dataset?.newdemand !== undefined) { ev.preventDefault(); this._createDemand(ev.target.value); }
    });
  }

  getCardSize() { return 6; }
  getGridOptions() { return { columns: "full" }; }

  disconnectedCallback() {
    clearTimeout(this._timer);
    this._toastText = null;
    this._stack = [];
    super.disconnectedCallback();
  }

  /* ------------------------------------------------ Gerüst */
  _ensure() {
    const root = this.shadowRoot;
    if (root.getElementById("main")) return;
    root.innerHTML = `<style>${STYLE}${APP_STYLE}</style><ha-card id="main" class="app"></ha-card>
      <dialog id="dlg"></dialog><div id="toast" role="status" ${HAS_POPOVER ? 'popover="manual"' : "hidden"}></div>`;
    const dlg = root.getElementById("dlg");
    dlg.addEventListener("click", (ev) => { if (ev.target === dlg) this._closeAll(); });   // Tipp neben das Fenster
    dlg.addEventListener("cancel", (ev) => { ev.preventDefault(); this._back(); });       // Esc / Zurück-Geste
    this._last = {};
  }

  _push(view) { this._stack.push(view); this._render(); }

  _back() { this._stack.pop(); this._render(); }

  _closeAll() { this._stack = []; this._render(); }

  // Schließt Detail- und Rückfrage-Fenster; die Liste darunter bleibt offen
  _popLeaf() {
    while (this._stack.length && ["ask", "task"].includes(this._stack[this._stack.length - 1].v)) this._stack.pop();
  }

  _toast(text) {
    this._toastText = text;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { this._toastText = null; this._render(); }, 5500);
    this._render();
  }

  // Aktion ausführen; blockiert nur die gleiche Aktion, nie die ganze Karte
  async _do(key, fn, okText) {
    if (this._pending.has(key)) return;
    this._pending.add(key);
    const release = setTimeout(() => this._pending.delete(key), 10000);
    try {
      await fn();
      const text = typeof okText === "function" ? okText() : okText;
      if (text) this._toast(text);
    } catch (err) {
      this._toast(`Das hat nicht geklappt: ${err.message || err}`);
    } finally {
      clearTimeout(release);
      this._pending.delete(key);
    }
  }

  _task(id) { return this._data.tasks.find((t) => t.id === id); }

  _complete(id, personId) {
    const task = this._task(id);
    const person = this._data.persons.find((p) => p.id === personId);
    if (!task) return;
    if (stepsOpen(task)) { this._toast("Erst alle Unteraufgaben abhaken."); return; }
    this._popLeaf();
    this._render();
    this._do(`done:${id}`, () => this._hass.callService(DOMAIN, "complete_task",
      person ? { task: id, person: person.id } : { task: id }), () => {
      const now = this._task(id);
      const next = now?.due && now.raw.repeat_type !== "on_demand"
        ? ` Nächstes Mal: ${dayName(now.due, this._data.today)}${now.person ? ` (${now.person})` : ""}.` : "";
      return `✔ „${task.name}“ erledigt${person ? ` von ${person.name}` : ""}.${next}`;
    });
  }

  // Einmaliger Termin: wird nach dem Erledigen komplett gelöscht
  _createEvent() {
    const ev = this._ev;
    const name = (ev.name || "").trim();
    if (!name) { this._toast("Bitte einen Namen eintippen."); return; }
    const base = new Date(`${this._data.today}T12:00:00`);
    let day = ev.date;
    if (!day) {
      base.setDate(base.getDate() + (ev.days || 0));
      day = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
    }
    if (day < this._data.today) { this._toast("Das Datum liegt in der Vergangenheit."); return; }
    let span = "";
    if (ev.until) {
      if (ev.until < day) { this._toast("„Bis“ darf nicht vor dem Starttag liegen."); return; }
      span = Math.round((new Date(`${ev.until}T12:00:00`) - new Date(`${day}T12:00:00`)) / 86400000);
    }
    const data = { name, repeat_type: "once", temp: true, next_due: day, deadline_days: span, area_id: ev.area || "" };
    this._do(`event:${name}`, async () => {
      await this._hass.callWS({ type: `${DOMAIN}/save`, kind: "task", data });
      this._ev = { name: "", days: 0, date: "", until: "", area: "" };
      this._stack = [];
      this._render();
    }, `„${name}“ steht ${day === this._data.today ? "für heute" : `am ${dayName(day, this._data.today).replace("Morgen", "morgen")}`} an – und verschwindet danach.`);
  }

  // Neuen Bedarf anlegen und gleich fragen, für wann
  _createDemand(raw) {
    const name = (raw || "").trim();
    if (!name) { this._toast("Bitte erst einen Namen eintippen."); return; }
    const same = this._data.tasks.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (same) { this._newName = ""; this._push({ v: "task", id: same.id }); return; }
    this._do(`create:${name}`, async () => {
      const res = await this._hass.callWS({ type: `${DOMAIN}/save`, kind: "task", data: { name, repeat_type: "on_demand" } });
      this._newName = "";
      this._openAfter = res?.item_id;
      this._render();
    });
  }

  _ask(id) {
    const persons = this._data.persons;
    const task = this._task(id);
    if (task && stepsOpen(task)) {
      if (this._stack[this._stack.length - 1]?.id !== id) this._push({ v: "task", id });
      this._toast("Erst alle Unteraufgaben abhaken.");
      return;
    }
    if (persons.length <= 1) this._complete(id, persons[0]?.id);
    else this._push({ v: "ask", id });
  }

  _action(d) {
    switch (d.do) {
      case "open":
        if (d.view === "list" && d.kind === "all" && !this._stack.length) { this._status = "all"; this._search = ""; }
        this._push({ v: d.view, kind: d.kind, id: d.id });
        break;
      case "back": this._back(); break;
      case "close-all": this._closeAll(); break;
      case "task": this._push({ v: "task", id: d.id }); break;
      case "ask": this._ask(d.id); break;
      case "by": this._complete(d.task, d.id); break;
      case "person-filter": this._who = d.id; this._render(); break;
      case "status": this._status = d.id; this._render(); break;
      case "request": {
        const task = this._task(d.id);
        const wanted = d.on === "1";
        let date;
        if (wanted && d.days !== undefined) {
          const base = new Date(`${this._data.today}T12:00:00`);
          base.setDate(base.getDate() + Number(d.days));
          date = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
        } else if (wanted && d.pick) {
          date = this.shadowRoot.querySelector("[data-date]")?.value;
          if (!date || date < this._data.today) { this._toast("Bitte ein Datum ab heute wählen."); break; }
        }
        this._popLeaf();
        this._render();
        const when = date && date !== this._data.today ? `für ${dayName(date, this._data.today).replace("Morgen", "morgen")}` : "für heute";
        this._do(`req:${d.id}`, () => this._hass.callService(DOMAIN, "request_task", { task: d.id, wanted, ...(date ? { date } : {}) }),
          `„${task.name}“ ${wanted ? `steht ${when} auf der Liste` : "von der Liste genommen"}.`);
        break;
      }
      case "later": {
        const task = this._task(d.id);
        this._popLeaf();
        this._render();
        this._do(`later:${d.id}`, () => this._hass.callService(DOMAIN, "snooze_task", { task: d.id, days: 1 }), () => {
          const due = this._task(d.id)?.due;
          return `„${task.name}“ verschoben${due ? ` auf ${dayName(due, this._data.today).replace("Morgen", "morgen")}` : ""}.`;
        });
        break;
      }
      case "assign": {
        const task = this._task(d.id);
        const person = this._data.persons.find((p) => p.id === d.person);
        this._do(`assign:${d.id}`, () => this._hass.callService(DOMAIN, "assign_task",
          person ? { task: d.id, person: person.id } : { task: d.id }),
        `„${task.name}“ ist jetzt ${person ? `${person.name} zugeteilt` : "niemandem zugeteilt"}.`);
        break;
      }
      case "undo":
        this._do("undo", () => this._hass.callWS({ type: `${DOMAIN}/undo`, history_id: d.id }),
          "Rückgängig gemacht – steht wieder wie vorher.");
        break;
      case "create": this._createDemand(d.name); break;
      case "ev-day": this._ev.days = Number(d.days); this._ev.date = ""; this._render(); break;
      case "ev-create": this._createEvent(); break;
      case "create-new": this._createDemand(this.shadowRoot.querySelector("[data-newdemand]")?.value); break;
      default: super._action(d);
    }
  }

  /* ------------------------------------------------ Bausteine */
  _mine(list) { return this._who ? list.filter((t) => t.person_id === this._who) : list; }

  _group(label, items) { return items ? `<div class="group">${esc(label)}</div>${items}` : ""; }

  _blank(ic, text) { return `<div class="blank">${icon(ic)}<div>${esc(text)}</div></div>`; }

  _row(t, { area = true } = {}) {
    const today = this._data.today;
    const cat = catOf(t, today);
    const over = cat === "due" && isLate(t);
    const bis = dayBis(t, today);
    const meta = [];
    if (cat === "due") meta.push(over ? `<span class="late">${esc(dueText(t, today))}</span>` : bis ? esc(bis) : "heute");
    else if (cat === "planned") meta.push(esc(dayName(t.due, today)) + (bis ? ` (${esc(bis)})` : ""));
    else if (cat === "demand") meta.push("bei Bedarf");
    else meta.push(t.state === "off_season" ? "außerhalb der Saison" : t.state === "paused" ? "pausiert" : "ohne Termin");
    if (cat === "due" && t.raw.repeat_type === "on_demand") meta.push("auf der Liste");
    if (area && t.area) meta.push(esc(t.area));
    if (t.person) meta.push(`dran: ${esc(t.person)}`);
    if (t.blocked_by) meta.push(`erst: ${esc(t.blocked_by)}`);
    else if (STATE_TEXT[t.state]) meta.push(STATE_TEXT[t.state]);
    const left = stepsOpen(t);
    if (t.subtasks.length) meta.push(`${t.subtasks.length - left}/${t.subtasks.length} Schritte`);
    const canDo = cat === "due" ? t.state !== "blocked" : cat === "demand";
    return `<div class="item ${over ? "over" : ""} ${cat === "due" || cat === "demand" ? "" : "muted"}">
      <button class="grow" data-do="task" data-id="${esc(t.id)}">
        <div class="name">${t.critical ? "❗ " : ""}${esc(t.name)}</div><div class="meta">${meta.join(" · ")}</div></button>
      ${canDo ? (left ? `<button class="btn small plain" data-do="task" data-id="${esc(t.id)}">${icon("mdi:format-list-checks")}${t.subtasks.length - left}/${t.subtasks.length}</button>`
        : `<button class="btn small" data-do="ask" data-id="${esc(t.id)}">${icon("mdi:check")}Erledigt</button>`) : ""}
    </div>`;
  }

  _doneRow(h) {
    const time = h.ts ? `${h.ts.slice(11, 16)} Uhr` : null;
    const meta = [h.person ? `✔ ${h.person}` : "✔ ohne Person", time, `${h.points} P`].filter(Boolean).join(" · ");
    return `<div class="item muted"><div class="grow"><div class="name">${esc(h.task)}</div>
      <div class="meta">${esc(meta)}</div></div>
      ${h.undo ? `<button class="undo" data-do="undo" data-id="${esc(h.id)}">Rückgängig</button>` : ""}</div>`;
  }

  _personChips(data) {
    if (data.persons.length < 2) return "";
    return [{ id: "", name: "Alle" }, ...data.persons].map((p) =>
      `<button class="chip ${this._who === p.id ? "on" : ""}" data-do="person-filter" data-id="${esc(p.id)}"
        aria-pressed="${this._who === p.id}">${esc(p.name)}</button>`).join("");
  }

  _hintList(data) {
    const hints = [];
    for (const t of data.tasks) {
      for (const s of t.supplies) {
        if (s.requested || (s.stock !== null && s.stock !== undefined && s.stock <= (s.min || 0))) {
          hints.push(["mdi:cart-outline", `${s.name} nachkaufen`, t.name]);
        }
      }
      if (t.warranty_days_left !== null && t.warranty_days_left <= t.warranty_warning_days) {
        hints.push(["mdi:shield-alert-outline",
          t.warranty_days_left < 0 ? "Garantie abgelaufen" : `Garantie endet in ${t.warranty_days_left} Tagen`, t.name]);
      }
    }
    return hints;
  }

  _team(data) {
    const people = data.persons.map((p) => `<div class="item muted"><div class="grow">
        <div class="name">${esc(p.name)}</div>
        <div class="meta">Diese Woche ${p.week.done} erledigt · ${p.week.points} Punkte · ${p.open_assigned} offen</div>
        ${p.goal ? `<div class="bar"><div style="width:${Math.min(100, Math.max(0, p.goal_progress))}%"></div></div>
          <div class="meta">Monatsziel: ${p.month.points} von ${p.goal} Punkten${p.reward ? ` · ${esc(p.reward)}` : ""}</div>` : ""}
      </div><button class="chip ${p.vacation ? "on" : ""}" data-do="vacation" data-id="${esc(p.id)}"
        data-on="${p.vacation ? 1 : 0}">${icon("mdi:beach")}${p.vacation ? "Im Urlaub" : "Da"}</button></div>`).join("");
    const modes = [["vacation", "Alle im Urlaub", "Alle Aufgaben pausieren"],
      ["emergency", "Notfall / krank", "Nur kritische Aufgaben zeigen"],
      ["guest", "Gäste kommen", "Checkliste für Gästebereiche"]].map(([m, label, text]) => `<div class="item muted">
        <div class="grow"><div class="name">${label}</div><div class="meta">${text}</div></div>
        <button class="chip ${data.modes[m] ? "on" : ""}" data-do="mode" data-mode="${m}"
          data-on="${data.modes[m] ? 1 : 0}">${data.modes[m] ? "An" : "Aus"}</button></div>`).join("");
    return this._group("Personen", people || this._blank("mdi:account-plus-outline", "Noch keine Personen angelegt.")) +
      this._group("Haushalt", modes);
  }

  /* ------------------------------------------------ Übersicht (die Karte selbst) */
  _mainHtml(data) {
    const today = data.today;
    const enabled = data.tasks.filter((t) => t.raw.enabled);
    const due = this._mine(sortTasks(enabled.filter((t) => catOf(t, today) === "due")));
    const over = due.filter(isLate);
    const demand = enabled.filter((t) => t.raw.repeat_type === "on_demand" && catOf(t, today) !== "paused");
    const wanted = demand.filter((t) => t.due);
    const doneToday = data.history.filter((h) => h.date === today && (!this._who || h.person_id === this._who));
    const hints = this._hintList(data);
    const date = new Date(`${today}T12:00:00`).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
    const mode = data.modes.vacation ? "Urlaubsmodus – Aufgaben pausieren" : data.modes.emergency
      ? "Notfallmodus – nur Kritisches" : data.modes.guest ? "Gästemodus" : "";
    const summary = mode || (due.length ? `${due.length} Aufgabe${due.length === 1 ? "" : "n"} offen`
      + (over.length ? `, ${over.length} überfällig` : "") : "Alles erledigt 🎉");

    const kpi = (view, ic, num, label, sub, cls, kind = "") => `<button class="kpi ${cls} ${num === 0 ? "zero" : ""}"
      data-do="open" data-view="${view}" ${kind ? `data-kind="${kind}"` : ""}>
      <div class="top">${icon(ic)}<span class="num">${num}</span></div>
      <div><div class="lab">${label}</div><div class="sub">${esc(sub) || "&nbsp;"}</div></div></button>`;
    const kpis = [
      kpi("list", "mdi:format-list-checks", due.length, "Zu tun", "offen", due.length ? "accent" : "", "due"),
      kpi("list", "mdi:alert-circle-outline", over.length, "Überfällig", over.length ? "zuerst!" : "keine",
        over.length ? "warn" : "", "over"),
      kpi("demand", "mdi:gesture-tap", demand.length, "Bei Bedarf", `${wanted.length} auf Liste`, wanted.length ? "accent" : ""),
      kpi("done", "mdi:check-all", doneToday.length, "Erledigt", "heute", ""),
      kpi("list", "mdi:clipboard-text-outline", enabled.length, "Alle", "Aufgaben", "", "all"),
      kpi("rooms", "mdi:floor-plan", data.areas.length, "Bereiche", "Räume & mehr", ""),
      kpi("hints", "mdi:bell-outline", hints.length, "Hinweise", "Vorrat, Garantie", ""),
      kpi("team", "mdi:account-group-outline", data.persons.length, "Team", mode ? "Modus aktiv" : "Punkte, Urlaub", mode ? "accent" : ""),
    ].join("");

    const next = due.slice(0, 5).map((t) => this._row(t)).join("");
    const nextBlock = this._group("Als Nächstes", next || this._blank("mdi:check-circle-outline", "Alles erledigt.")) +
      (due.length > 5 ? `<button class="more" data-do="open" data-view="list" data-kind="due">Alle ${due.length} anzeigen ›</button>` : "");

    const quickBlock = this._group("Bedarf & Termine", `<div class="actions" style="margin-top:0">
      <button class="btn wide" data-do="open" data-view="demand">${icon("mdi:gesture-tap")}Bedarf öffnen${demand.length ? ` (${demand.length})` : " & neu erstellen"}</button>
      <button class="btn plain wide" data-do="open" data-view="event">${icon("mdi:calendar-plus")}Einmaliger Termin</button></div>`);

    const rows = [];
    for (const kind of KIND_ORDER) {
      const own = byOpen(data, data.areas.filter((a) => (a.kind || "room") === kind || (kind === "other" && !KIND_ORDER.includes(a.kind))));
      if (!own.length) continue;
      rows.push(`<div class="group">${KIND_LABEL[kind]}</div>`);
      for (const a of own) {
        const mine = enabled.filter((t) => t.area_id === a.id);
        const n = mine.filter((t) => catOf(t, today) === "due").length;
        rows.push(`<button class="item arow" data-do="open" data-view="list" data-kind="room" data-id="${esc(a.id)}">
          ${icon(areaIcon(a))}<div class="grow name">${esc(a.name)}</div>
          ${n ? `<span class="count">${n}</span>` : `<span class="meta">${mine.length ? "✔" : "–"}</span>`}${icon("mdi:chevron-right")}</button>`);
      }
    }
    const areaBlock = data.areas.length ? `<div class="group">Bereiche</div>` + rows.join("") : "";

    return `<div class="apphead"><div><div class="title">${esc(this._config.title || date)}</div>
        <div class="summary">${esc(summary)}</div></div><div class="who">${this._personChips(data)}</div></div>
      <div class="kpis">${kpis}</div>
      <div class="columns"><div class="col">${nextBlock}</div><div class="col">${quickBlock}</div><div class="col">${areaBlock}</div></div>`;
  }

  /* ------------------------------------------------ Pop-up-Ansichten */
  _view(view, data) {
    switch (view.v) {
      case "list": return this._listView(view, data);
      case "rooms": return this._roomsView(data);
      case "demand": return this._demandView(data);
      case "event": return this._eventView(data);
      case "done": return this._doneView(data);
      case "hints": {
        const rows = this._hintList(data).map(([ic, text, name]) => `<div class="item muted">${icon(ic)}
          <div class="grow"><div>${esc(text)}</div><div class="meta">${esc(name)}</div></div></div>`).join("");
        return { title: "Hinweise", body: rows || this._blank("mdi:bell-check-outline", "Keine Hinweise.") };
      }
      case "team": return { title: "Team & Modi", body: this._team(data) };
      case "task": return this._taskView(view, data);
      case "ask": return this._askView(view, data);
      default: return { title: "", body: "" };
    }
  }

  _listView(view, data) {
    const today = data.today;
    const area = view.kind === "room" ? data.areas.find((a) => a.id === view.id) : null;
    let tasks = data.tasks.filter((t) => t.raw.enabled);
    let title = "Alle Aufgaben";
    if (view.kind === "due") { tasks = tasks.filter((t) => catOf(t, today) === "due"); title = "Zu tun"; }
    else if (view.kind === "over") { tasks = tasks.filter((t) => catOf(t, today) === "due" && isLate(t)); title = "Überfällig"; }
    else if (area) { tasks = tasks.filter((t) => t.area_id === area.id); title = area.name; }
    tasks = this._mine(tasks);

    const order = { due: 0, planned: 1, demand: 2, paused: 3 };
    tasks.sort((a, b) => order[catOf(a, today)] - order[catOf(b, today)]
      || (a.due || "9999").localeCompare(b.due || "9999") || b.critical - a.critical || a.name.localeCompare(b.name, "de"));

    const filterable = view.kind === "all" || view.kind === "room";
    const counts = { due: 0, planned: 0, demand: 0, paused: 0 };
    tasks.forEach((t) => { counts[catOf(t, today)] += 1; });
    let shown = tasks;
    if (filterable && this._status !== "all") shown = shown.filter((t) => catOf(t, today) === this._status);
    const search = this._search.trim().toLowerCase();
    if (view.kind === "all" && search) {
      shown = shown.filter((t) => `${t.name} ${t.area || ""} ${t.person || ""}`.toLowerCase().includes(search));
    }

    const chip = (id, label, n) => `<button class="chip ${this._status === id ? "on" : ""}" data-do="status" data-id="${id}"
      aria-pressed="${this._status === id}">${label} ${n}</button>`;
    const statusRow = filterable ? `<div class="chips">${chip("all", "Alle", tasks.length)}${chip("due", "Fällig", counts.due)}
      ${chip("planned", "Geplant", counts.planned)}${chip("demand", "Bei Bedarf", counts.demand)}
      ${counts.paused ? chip("paused", "Pausiert", counts.paused) : ""}</div>` : "";
    const persons = this._personChips(data);
    const toolbar = `<div class="toolbar">
      ${view.kind === "all" ? `<input class="search" type="search" data-search placeholder="Aufgaben suchen …"
        value="${esc(this._search)}" aria-label="Aufgaben suchen" autocomplete="off">` : ""}
      ${statusRow}${persons ? `<div class="chips">${persons}</div>` : ""}</div>`;

    let list;
    if (view.kind === "all" && !search && this._status === "all") {
      const groups = [...byOpen(data, data.areas), { id: null, name: "Ohne Bereich" }].map((a) => {
        const own = shown.filter((t) => (t.area_id || null) === a.id);
        return own.length ? this._group(`${a.name} (${own.length})`, own.map((t) => this._row(t, { area: false })).join("")) : "";
      }).join("");
      list = groups;
    } else {
      list = shown.map((t) => this._row(t, { area: !area })).join("");
    }
    const sub = `${shown.length} Aufgabe${shown.length === 1 ? "" : "n"}${this._who ? ` · ${this._personName(data)}` : ""}`;
    return { title, sub, icon: area ? areaIcon(area) : null,
      body: toolbar + (list || this._blank("mdi:check-circle-outline", view.kind === "due" || view.kind === "over"
        ? "Alles erledigt." : "Keine Aufgaben.")) };
  }

  _personName(data) { return data.persons.find((p) => p.id === this._who)?.name || ""; }

  _roomsView(data) {
    const today = data.today;
    const enabled = data.tasks.filter((t) => t.raw.enabled);
    const groups = KIND_ORDER.map((kind) => {
      const own = byOpen(data, data.areas.filter((a) => (a.kind || "room") === kind || (kind === "other" && !KIND_ORDER.includes(a.kind))));
      if (!own.length) return "";
      return this._group(KIND_LABEL[kind], `<div class="demand">${own.map((a) => {
        const mine = enabled.filter((t) => t.area_id === a.id);
        const n = mine.filter((t) => catOf(t, today) === "due").length;
        return `<button class="tile2" data-do="open" data-view="list" data-kind="room" data-id="${esc(a.id)}">
          ${icon(areaIcon(a))}<div class="name">${esc(a.name)}</div>
          <div class="meta">${n ? `<span class="late">${n} zu tun</span>` : mine.length ? "✔ fertig" : "keine Aufgaben"}</div></button>`;
      }).join("")}</div>`);
    }).join("");
    return { title: "Bereiche", sub: "Antippen für die Aufgaben",
      body: groups || this._blank("mdi:floor-plan", "Noch keine Bereiche angelegt.") };
  }

  _demandView(data) {
    const today = data.today;
    const tasks = data.tasks.filter((t) => t.raw.enabled && t.raw.repeat_type === "on_demand")
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
    const tiles = tasks.map((t) => {
      const last = data.history.find((h) => h.task_id === t.id);
      const status = t.due ? "steht auf der Liste" : last
        ? `zuletzt ${dayName(last.date, today).replace("Heute", "heute").replace("Gestern", "gestern")}${last.person ? `, ${last.person}` : ""}`
        : "noch nie erledigt";
      return `<button class="tile2 ${t.due ? "wanted" : ""}" data-do="task" data-id="${esc(t.id)}">
        <div class="name">${esc(t.name)}</div><div class="meta">${esc(status)}</div></button>`;
    }).join("");
    return { title: "Bei Bedarf", sub: "Antippen: erledigt oder auf die Liste setzen",
      body: (tiles ? `<div class="demand">${tiles}</div>` : this._blank("mdi:gesture-tap", "Noch nichts eingerichtet."))
        + this._group("Neuen Bedarf erstellen", `<div class="chips"><input class="search" type="text" data-newdemand
            placeholder="z. B. Bad lüften" value="${esc(this._newName || "")}" style="flex:1" aria-label="Name des neuen Bedarfs"
            autocomplete="off"><button class="btn small" data-do="create-new">${icon("mdi:plus")}Anlegen</button></div>`)
      };
  }

  _eventView(data) {
    const ev = this._ev;
    const chip = (n, label) => `<button class="chip ${ev.days === n && !ev.date ? "on" : ""}" data-do="ev-day" data-days="${n}">${label}</button>`;
    const areas = byOpen(data, data.areas).map((a) => `<option value="${esc(a.id)}" ${ev.area === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("");
    return { title: "Einmaliger Termin", sub: "Danach verschwindet er komplett",
      body: `<div class="group">Was ist zu tun?</div>
        <input class="search" type="text" data-ev="name" value="${esc(ev.name)}" placeholder="z. B. Balkon streichen" autocomplete="off" aria-label="Name">
        <div class="group">Ab wann?</div>
        <div class="chips wrap">${chip(0, "Heute")}${chip(1, "Morgen")}${chip(2, "Übermorgen")}</div>
        <input class="search" type="date" data-ev="date" min="${data.today}" value="${esc(ev.date)}" style="margin-top:8px" aria-label="Datum">
        <div class="group">Erledigen bis (optional – kann schon früher, muss aber nicht)</div>
        <input class="search" type="date" data-ev="until" min="${data.today}" value="${esc(ev.until)}" aria-label="Frist">
        <div class="group">Bereich (optional)</div>
        <select class="search" data-ev="area" aria-label="Bereich"><option value="">Ohne Bereich</option>${areas}</select>
        <div class="actions"><button class="btn big wide" data-do="ev-create">${icon("mdi:calendar-check")}Termin anlegen</button></div>` };
  }

  _doneView(data) {
    const groups = new Map();
    for (const h of data.history.filter((x) => !this._who || x.person_id === this._who)) {
      const key = dayName(h.date, data.today);
      groups.set(key, (groups.get(key) || "") + this._doneRow(h));
    }
    const persons = this._personChips(data);
    return { title: "Erledigt", sub: "Die letzten Erledigungen",
      body: (persons ? `<div class="toolbar"><div class="chips">${persons}</div></div>` : "")
        + ([...groups].map(([k, v]) => this._group(k, v)).join("") || this._blank("mdi:history", "Noch nichts erledigt.")) };
  }

  _taskView(view, data) {
    const t = this._task(view.id);
    const today = data.today;
    const cat = catOf(t, today);
    const demand = t.raw.repeat_type === "on_demand";
    const last = data.history.find((h) => h.task_id === t.id);
    const status = demand && t.due ? (t.due > today ? `Geplant für ${dayName(t.due, today).replace("Morgen", "morgen")}` : "Steht auf der Liste") : {
      due: isLate(t) ? `Überfällig – ${dueText(t, today)}` : (dayBis(t, today) ? `Offen – ${dayBis(t, today)}` : "Heute fällig"),
      planned: `Fällig: ${dayName(t.due || today, today)}`, demand: "Bei Bedarf – nicht auf der Liste",
      paused: t.state === "off_season" ? "Außerhalb der Saison" : t.state === "paused" ? "Pausiert" : "Ohne Termin",
    }[cat];
    const repeat = (REPEAT_TEXT[t.raw.repeat_type] || "").replace("{n}", t.raw.interval);
    const facts = [["Bereich", t.area || "–"], ["Wiederholung", repeat || "–"],
      ["Aufwand", `${t.minutes} Min · ${t.points} Punkte`],
      ["Zuletzt", last ? `${dayName(last.date, today)}${last.person ? ` von ${last.person}` : ""}` : "noch nie"]];
    if (t.deadline) facts.push(["Erledigen bis", dayName(t.deadline, today)]);
    if (t.raw.temp) facts.push(["Einmalig", "verschwindet nach dem Erledigen"]);
    if (t.blocked_by) facts.push(["Erst", t.blocked_by]);
    if (t.maintenance_note) facts.push(["Wartung", t.maintenance_note]);
    const assign = data.persons.length ? `<div class="group">Zuständig</div><div class="chips wrap">
      ${[{ id: "", name: "Niemand" }, ...data.persons].map((p) => `<button class="chip ${(t.person_id || "") === p.id ? "on" : ""}"
        data-do="assign" data-id="${esc(t.id)}" data-person="${esc(p.id)}">${esc(p.name)}</button>`).join("")}</div>` : "";
    const left = stepsOpen(t);
    const total = t.subtasks.length;
    const subs = total ? `<div class="group">Unteraufgaben – ${total - left} von ${total} erledigt</div>
      <div class="bar"><div style="width:${Math.round(100 * (total - left) / total)}%"></div></div>
      <div class="subs">${t.subtasks.map((x) =>
      `<label class="${x.done ? "ticked" : ""}"><input type="checkbox" data-check="${esc(x.id)}" data-id="${esc(t.id)}" ${x.done ? "checked" : ""}>${esc(x.name)}</label>`).join("")}</div>` : "";
    const primary = demand ? "Habe ich erledigt" : cat === "due" ? "Erledigt" : "Schon jetzt erledigt";
    const dayBtn = (n, label) => `<button class="chip" data-do="request" data-on="1" data-id="${esc(t.id)}" data-days="${n}">${label}</button>`;
    const plan = demand ? `<div class="group">${t.due ? "Auf anderen Tag legen" : "Wann willst du es machen?"}</div>
      <div class="chips wrap">${dayBtn(0, "Heute")}${dayBtn(1, "Morgen")}${dayBtn(2, "Übermorgen")}</div>
      <div class="chips" style="margin-top:8px"><input class="search" type="date" data-date min="${today}" value="${today}"
        style="flex:1" aria-label="Datum wählen"><button class="btn small" data-do="request" data-on="1" data-pick="1" data-id="${esc(t.id)}">Setzen</button></div>
      ${t.due ? `<button class="btn plain wide" style="margin-top:10px" data-do="request" data-on="0" data-id="${esc(t.id)}">Von der Liste nehmen</button>` : ""}` : "";
    const actions = `${plan}<div class="actions">
      ${t.state === "blocked" ? "" : left
        ? `<button class="btn big wide" disabled>${icon("mdi:lock-outline")}Erst alle Unteraufgaben abhaken (${total - left}/${total})</button>`
        : `<button class="btn big wide" data-do="ask" data-id="${esc(t.id)}">${icon("mdi:check")}${primary}</button>`}
      ${demand ? "" : cat === "due" || cat === "planned" ? `<button class="btn plain wide" data-do="later" data-id="${esc(t.id)}">Um einen Tag verschieben</button>` : ""}
    </div>`;
    return { title: t.name, sub: t.critical ? "❗ wichtig" : "",
      body: `<span class="stat ${cat === "due" && isLate(t) ? "over" : ""}">${esc(status)}</span>
        <div class="facts">${facts.map(([k, v]) => `<span class="k">${k}</span><span>${esc(v)}</span>`).join("")}
        ${t.notes ? `<div class="note">${esc(t.notes)}</div>` : ""}</div>${subs}${actions}${assign}` };
  }

  _askView(view, data) {
    const t = this._task(view.id);
    const me = data.persons.find((p) => this._hass.states[p.person_entity]?.attributes?.user_id === this._hass.user?.id);
    const first = t.person_id || me?.id;
    const people = [...data.persons].sort((a, b) => (b.id === first) - (a.id === first));
    return { title: "Wer hat es erledigt?", sub: t.name,
      body: `<div class="askgrid">${people.map((p) => `<button class="btn big ${p.id === first ? "" : "plain"}" data-do="by"
        data-task="${esc(t.id)}" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join("")}</div>
        <button class="btn plain wide" data-do="back">Abbrechen</button>` };
  }

  /* ------------------------------------------------ Zeichnen */
  _prune(data) {
    const gone = (v) => (v.v === "task" || v.v === "ask") && !this._task(v.id) ||
      v.v === "list" && v.kind === "room" && !data.areas.some((a) => a.id === v.id);
    while (this._stack.length && gone(this._stack[this._stack.length - 1])) this._stack.pop();
  }

  _paintMain(data) {
    const main = this.shadowRoot.getElementById("main");
    main.classList.toggle("clear", this._config.transparent !== false);
    const html = this._mainHtml(data);
    if (html === this._last.main) return;
    this._last.main = html;
    const strip = main.querySelector(".strip");
    const left = strip ? strip.scrollLeft : 0;
    main.innerHTML = html;
    const again = main.querySelector(".strip");
    if (again) again.scrollLeft = left;
  }

  _paintDialog() {
    const data = this._data;
    const dlg = this.shadowRoot.getElementById("dlg");
    if (!dlg || !data?.ready) return;
    this._prune(data);
    if (!this._stack.length) {
      if (dlg.open) dlg.close();
      this._last.dlg = null;
      return;
    }
    const top = this._stack[this._stack.length - 1];
    const view = this._view(top, data);
    const key = JSON.stringify(top);
    const html = `<div class="dlgbox"><div class="dlghead">
        ${this._stack.length > 1 ? `<button class="hbtn" data-do="back" aria-label="Zurück">${icon("mdi:arrow-left")}</button>` : ""}
        <div class="grow"><div class="dlgtitle">${esc(view.title)}</div>${view.sub ? `<div class="meta">${esc(view.sub)}</div>` : ""}</div>
        <button class="hbtn" data-do="close-all" aria-label="Schließen">${icon("mdi:close")}</button></div>
      <div class="dlgbody">${view.body}</div>
      ${this._toastText ? `<div class="dlgtoast" role="status">${esc(this._toastText)}</div>` : ""}</div>`;
    dlg.style.setProperty("--dlg-base", solidBase(this));
    dlg.setAttribute("aria-label", view.title);
    if (html !== this._last.dlg || !dlg.open) {
      const body = dlg.querySelector(".dlgbody");
      const scroll = body && this._last.key === key ? body.scrollTop : 0;
      const field = this.shadowRoot.activeElement?.dataset?.search !== undefined ? this.shadowRoot.activeElement : null;
      const caret = field ? field.selectionStart : 0;
      dlg.innerHTML = html;
      this._last.dlg = html;
      this._last.key = key;
      const fresh = dlg.querySelector(".dlgbody");
      if (fresh) fresh.scrollTop = scroll;
      if (field) {
        const box = dlg.querySelector("[data-search]");
        if (box) { box.focus(); box.setSelectionRange(caret, caret); }
      }
    }
    if (!dlg.open && this.isConnected) {
      try { dlg.showModal(); } catch (err) { dlg.setAttribute("open", ""); }
    }
  }

  _paintToast() {
    const el = this.shadowRoot.getElementById("toast");
    if (!el) return;
    const text = this._stack.length ? null : this._toastText;     // im Pop-up zeigt das Fenster selbst die Meldung
    const shown = HAS_POPOVER ? el.matches(":popover-open") : !el.hidden;
    if (!text) {
      if (shown) { if (HAS_POPOVER) { try { el.hidePopover(); } catch (err) { /* schon zu */ } } else el.hidden = true; }
      return;
    }
    if (el.textContent === text && shown) return;
    el.textContent = text;
    if (HAS_POPOVER) {
      try { el.hidePopover(); } catch (err) { /* war zu */ }
      try { el.showPopover(); } catch (err) { /* nicht verbunden */ }
    } else {
      el.hidden = false;
    }
  }

  _render() {
    const data = this._data;
    if (this._error || !data?.ready) { this._last = {}; super._render(); return; }
    if (this._who && !data.persons.some((p) => p.id === this._who)) this._who = "";
    this._ensure();
    if (this._openAfter && this._task(this._openAfter)) {
      this._stack.push({ v: "task", id: this._openAfter });
      this._openAfter = null;
    }
    this._paintMain(data);
    this._paintDialog();
    this._paintToast();
  }
}

/* ---------------------------------------------------------- Registrierung */
window.customCards = window.customCards || [];
for (const [type, cls, name, description] of [
  ["app", AppCard, "Komplett", "Alles in einer Karte: Zu tun, Geplant, Erledigt, Team"],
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
