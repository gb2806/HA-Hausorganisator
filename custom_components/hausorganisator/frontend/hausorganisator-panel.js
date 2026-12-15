/* Seitenleisten-Panel "Haushalt": Aufgaben, Räume und Personen verwalten – ohne Admin-Rechte. */

const DOMAIN = "hausorganisator";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const icon = (name) => `<ha-icon icon="${esc(name)}"></ha-icon>`;

const REPEATS = [
  ["on_demand", "Bei Bedarf (ohne Termin)", { repeat_type: "on_demand" }],
  ["once", "Einmalig", { repeat_type: "once" }],
  ["daily", "Täglich", { repeat_type: "daily" }],
  ["weekly", "Jede Woche", { repeat_type: "weekly", interval: 1 }],
  ["w2", "Alle 2 Wochen", { repeat_type: "every_x_weeks", interval: 2 }],
  ["monthly", "Jeden Monat", { repeat_type: "monthly", interval: 1 }],
  ["m3", "Alle 3 Monate", { repeat_type: "every_x_months", interval: 3 }],
];
const REPEAT_TYPES = [["on_demand", "Bei Bedarf (ohne Termin)"], ["once", "Einmalig"], ["daily", "Täglich"], ["every_x_days", "Alle X Tage"],
  ["weekly", "Jede Woche"], ["every_x_weeks", "Alle X Wochen"], ["monthly", "Jeden Monat"],
  ["every_x_months", "Alle X Monate"]];
const WEEKDAYS = [["mon", "Mo"], ["tue", "Di"], ["wed", "Mi"], ["thu", "Do"], ["fri", "Fr"], ["sat", "Sa"], ["sun", "So"]];
const SEASONS = [["spring", "Frühling"], ["summer", "Sommer"], ["autumn", "Herbst"], ["winter", "Winter"]];
const KINDS = [["room", "Raum"], ["pets", "Haustiere"], ["plants", "Pflanzen"], ["outdoor", "Außen"], ["other", "Sonstiges"]];
const ICONS = ["mdi:silverware-fork-knife", "mdi:shower", "mdi:toilet", "mdi:sofa", "mdi:bed", "mdi:teddy-bear",
  "mdi:desk", "mdi:washing-machine", "mdi:coat-rack", "mdi:stairs", "mdi:garage", "mdi:tree", "mdi:flower", "mdi:paw"];

// Raum-Vorschläge: Name, Art, Symbol
const ROOMS = [["Küche", "room", "mdi:silverware-fork-knife"], ["Bad", "room", "mdi:shower"],
  ["Wohnzimmer", "room", "mdi:sofa"], ["Schlafzimmer", "room", "mdi:bed"], ["Kinderzimmer", "room", "mdi:teddy-bear"],
  ["Flur", "room", "mdi:coat-rack"], ["Büro", "room", "mdi:desk"], ["Waschküche", "room", "mdi:washing-machine"],
  ["Garten", "outdoor", "mdi:tree"], ["Haustiere", "pets", "mdi:paw"], ["Pflanzen", "plants", "mdi:flower"]];

const KIND_LABEL = { room: "Räume", outdoor: "Draußen", pets: "Haustiere", plants: "Pflanzen", other: "Sonstiges" };
const KIND_ICON = { room: "mdi:home-outline", outdoor: "mdi:tree-outline", pets: "mdi:paw", plants: "mdi:flower-outline",
  other: "mdi:shape-outline" };

// Aufgaben-Vorschläge: [Name, Wiederholung (Kürzel aus REPEATS), Minuten]
const IDEAS = {
  küche: [["Spülmaschine ausräumen", "on_demand", 10], ["Spülmaschine einräumen", "on_demand", 5], ["Arbeitsflächen wischen", "daily", 5], ["Müll rausbringen", "on_demand", 5],
    ["Herd reinigen", "weekly", 15], ["Kühlschrank auswischen", "monthly", 20]],
  bad: [["Toilette putzen", "weekly", 10], ["Waschbecken und Spiegel", "weekly", 10], ["Dusche reinigen", "weekly", 15],
    ["Handtücher wechseln", "weekly", 5]],
  wohnzimmer: [["Staubsaugen", "weekly", 15], ["Staub wischen", "w2", 15], ["Fenster putzen", "m3", 30]],
  schlafzimmer: [["Bettwäsche wechseln", "w2", 15], ["Staubsaugen", "weekly", 10], ["Lüften", "daily", 5]],
  kinderzimmer: [["Aufräumen", "daily", 10], ["Staubsaugen", "weekly", 10], ["Bettwäsche wechseln", "w2", 15]],
  flur: [["Boden wischen", "weekly", 10], ["Schuhe aufräumen", "weekly", 5]],
  waschküche: [["Wäsche waschen", "on_demand", 10], ["Wäsche aufhängen", "on_demand", 10], ["Wäsche zusammenlegen", "on_demand", 15], ["Flusensieb reinigen", "monthly", 5]],
  garten: [["Rasen mähen", "weekly", 45], ["Unkraut jäten", "w2", 30], ["Gartenabfall wegbringen", "monthly", 20]],
  pflanzen: [["Blumen gießen", "weekly", 10], ["Pflanzen düngen", "monthly", 10]],
  haustiere: [["Tier füttern", "daily", 5], ["Käfig oder Klo reinigen", "weekly", 15]],
  büro: [["Schreibtisch aufräumen", "weekly", 10], ["Papierkorb leeren", "weekly", 5]],
};

const STYLE = `
  :host { display: block; height: 100%; overflow-y: auto; background: var(--primary-background-color);
    color: var(--primary-text-color); font-family: var(--ha-font-family-body, Roboto, sans-serif); }
  * { box-sizing: border-box; }
  header { position: sticky; top: 0; z-index: 2; background: var(--app-header-background-color, var(--primary-color));
    color: var(--app-header-text-color, var(--text-primary-color, #fff)); }
  .bar { display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 12px; font-size: 20px; }
  .tabs { display: flex; max-width: 900px; margin: 0 auto; }
  .tabs button { flex: 1; min-height: 46px; border-bottom: 3px solid transparent; opacity: .75; }
  .tabs button.on { border-color: currentColor; opacity: 1; font-weight: 600; }
  main { max-width: 900px; margin: 0 auto; padding: 16px 12px 96px; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  ha-icon { --mdc-icon-size: 22px; flex: none; }
  input, select, textarea { font: inherit; width: 100%; min-height: 44px; padding: 8px 12px; border-radius: 10px;
    color: var(--primary-text-color); background: var(--card-background-color, #fff); border: 1px solid var(--divider-color); }
  input[type=checkbox] { width: 20px; min-height: 20px; height: 20px; padding: 0; accent-color: var(--primary-color); }
  .box { background: var(--card-background-color, #fff); border-radius: 16px; padding: 14px; margin-bottom: 14px;
    box-shadow: 0 1px 3px rgba(0,0,0,.14); }
  .quickline { display: flex; gap: 8px; }
  .opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-top: 8px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 0 18px;
    border-radius: 22px; background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight: 600; flex: none; }
  .btn.plain { background: transparent; color: var(--primary-text-color); border: 1px solid var(--divider-color); }
  .btn.danger { background: transparent; color: var(--error-color); border: 1px solid var(--error-color); }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 14px; border-radius: 18px;
    border: 1px solid var(--divider-color); background: var(--card-background-color, #fff); font-size: 14px; }
  .chip.on { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  .label { margin: 4px 2px 8px; font-size: 13px; font-weight: 600; color: var(--secondary-text-color); }
  .row { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 12px 14px; margin-bottom: 8px;
    border-radius: 14px; background: var(--card-background-color, #fff); box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  .row.off { opacity: .55; }
  .grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .name { font-weight: 600; }
  .meta { font-size: 13px; color: var(--secondary-text-color); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .tile { position: relative; background: var(--card-background-color, #fff); border-radius: 16px;
    box-shadow: 0 1px 3px rgba(0,0,0,.14); }
  .tile .open { display: block; width: 100%; padding: 18px 12px; text-align: center; }
  .tile .open > ha-icon { --mdc-icon-size: 36px; color: var(--primary-color); }
  .tile .edit { position: absolute; top: 4px; right: 4px; width: 40px; height: 40px; color: var(--secondary-text-color); }
  .blank { text-align: center; padding: 28px 12px; color: var(--secondary-text-color); }
  .backdrop { position: fixed; inset: 0; z-index: 10; display: flex; align-items: flex-end; justify-content: center;
    background: rgba(0,0,0,.5); }
  .sheet { width: 100%; max-width: 560px; max-height: 92%; overflow-y: auto; padding: 18px 16px calc(16px + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0; background: var(--card-background-color, #fff); }
  @media (min-width: 700px) { .backdrop { align-items: center; } .sheet { border-radius: 20px; } }
  .sheet h2 { margin: 0 0 12px; font-size: 20px; }
  .field { display: block; margin-bottom: 12px; }
  .field > span { display: block; margin-bottom: 4px; font-size: 13px; color: var(--secondary-text-color); }
  .check { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; margin-right: 14px; }
  details { margin-bottom: 12px; }
  summary { cursor: pointer; min-height: 40px; line-height: 40px; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
  .actions .danger { margin-right: auto; }
  .error { color: var(--error-color); margin: 0 0 10px; }
  .toast { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 11; width: max-content;
    max-width: calc(100% - 24px); padding: 12px 18px; border-radius: 14px; font-size: 14px;
    background: var(--primary-text-color); color: var(--primary-background-color, #fff); }
  [hidden] { display: none !important; }
`;

const options = (list, selected, empty) =>
  (empty === undefined ? "" : `<option value="">${esc(empty)}</option>`) +
  list.map(([v, l]) => `<option value="${esc(v)}" ${String(selected ?? "") === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("");

class HausPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tab = "today";
    this._room = null;   // Raumfilter im Tab Aufgaben ("" = ohne Raum, null = alle)
    this._search = "";
  }

  set hass(hass) {
    const reconnect = this._hass?.connection !== hass.connection;
    this._hass = hass;
    if (!this.shadowRoot.firstChild) this._build();
    this.shadowRoot.querySelector("ha-menu-button").hass = hass;
    if (this._card) this._card.hass = hass;
    if (reconnect) { this._stop(); this._start(); }
  }

  set narrow(value) {
    this._narrow = value;
    const button = this.shadowRoot.querySelector("ha-menu-button");
    if (button) button.narrow = value;
  }

  connectedCallback() { this._start(); }
  disconnectedCallback() { this._stop(); }

  _start() {
    if (this._unsub || !this._hass || !this.isConnected) return;
    this._unsub = this._hass.connection.subscribeMessage((data) => this._update(data), { type: `${DOMAIN}/subscribe` });
  }

  _stop() {
    this._unsub?.then((u) => u(), () => {});
    this._unsub = null;
  }

  /* ------------------------------------------------ Grundgerüst (wird nur einmal gebaut) */
  _build() {
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <header><div class="bar"><ha-menu-button></ha-menu-button><div>Haushalt</div></div>
        <div class="tabs">${[["today", "Heute"], ["tasks", "Aufgaben"], ["rooms", "Bereiche"], ["people", "Personen"]]
          .map(([id, label]) => `<button data-do="tab" data-id="${id}">${label}</button>`).join("")}</div></header>
      <main>
        <div id="today"></div>
        <form id="quick" class="box" hidden>
          <div class="quickline"><input name="name" placeholder="Neue Aufgabe eintippen …" autocomplete="off" aria-label="Neue Aufgabe">
            <button class="btn" type="submit">${icon("mdi:plus")}Anlegen</button></div>
          <div class="opts"><select name="area_id" aria-label="Raum"></select><select name="person_id" aria-label="Person"></select>
            <select name="when" aria-label="Fällig">${options([["0", "Ab heute"], ["1", "Ab morgen"], ["7", "In einer Woche"]], "0")}</select>
            <select name="repeat" aria-label="Wiederholung">${options(REPEATS.map((r) => [r[0], r[1]]), "weekly")}</select></div>
        </form>
        <div id="content"></div>
      </main>
      <div id="dialog"></div><div id="toast" class="toast" role="status" hidden></div>`;
    const root = this.shadowRoot;
    root.querySelector("ha-menu-button").narrow = this._narrow;
    root.addEventListener("click", (ev) => {
      const el = ev.target.closest("[data-do]");
      if (el) this._action(el.dataset);
      else if (ev.target.classList.contains("backdrop")) this._close();
    });
    const { repeat, when } = root.getElementById("quick").elements;
    repeat.addEventListener("change", () => { when.disabled = repeat.value === "on_demand"; });
    root.getElementById("quick").addEventListener("submit", (ev) => { ev.preventDefault(); this._quickAdd(); });
    customElements.whenDefined("hausorganisator-app-card").then(() => {
      this._card = document.createElement("hausorganisator-app-card");
      this._card.setConfig({ transparent: true });
      this._card.hass = this._hass;
      root.getElementById("today").appendChild(this._card);
    });
    this._render();
  }

  _update(data) {
    this._data = data;
    if (data.ready) {
      const quick = this.shadowRoot.getElementById("quick");
      // Auswahllisten nur anfassen, wenn sich Räume/Personen geändert haben
      const signature = JSON.stringify([data.areas.map((a) => [a.id, a.name]), data.persons.map((p) => [p.id, p.name])]);
      if (signature !== this._signature) {
        this._signature = signature;
        const { area_id: area, person_id: person } = quick.elements;
        area.innerHTML = options(data.areas.map((a) => [a.id, a.name]), area.value, "Ohne Raum");
        person.innerHTML = options(data.persons.map((p) => [p.id, p.name]), person.value, "Wer? – egal");
      }
    }
    this._render();
  }

  /* ------------------------------------------------ Listen */
  _render() {
    const root = this.shadowRoot;
    if (!root.firstChild) return;
    root.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.id === this._tab));
    root.getElementById("today").hidden = this._tab !== "today";
    root.getElementById("quick").hidden = this._tab !== "tasks" || !this._data?.ready;
    const content = root.getElementById("content");
    content.hidden = this._tab === "today";
    if (content.hidden) return;
    if (!this._data?.ready) { content.innerHTML = `<div class="blank">Lädt …</div>`; return; }

    // Suchfeld behält beim Neuzeichnen den Cursor
    const focused = root.activeElement?.id === "search";
    const cursor = focused ? root.activeElement.selectionStart : null;
    content.innerHTML = { tasks: () => this._tasks(), rooms: () => this._rooms(), people: () => this._people() }[this._tab]();
    const search = root.getElementById("search");
    search?.addEventListener("input", () => { this._search = search.value; this._render(); });
    if (focused && search) { search.focus(); search.setSelectionRange(cursor, cursor); }
  }

  _ideas() {
    const area = this._data.areas.find((a) => a.id === this._room);
    if (!area) return "";
    const low = area.name.toLowerCase();
    const key = Object.keys(IDEAS).find((k) => low.includes(k));
    if (!key) return "";
    const taken = new Set(this._data.tasks.filter((t) => t.area_id === area.id)
      .map((t) => t.name.toLowerCase().replace(` (${low})`, "")));
    const chips = IDEAS[key].map((idea, i) => taken.has(idea[0].toLowerCase()) ? "" :
      `<button class="chip" data-do="idea" data-id="${key}" data-index="${i}">${icon("mdi:plus")}${esc(idea[0])}</button>`).join("");
    return chips ? `<div class="label">Vorschläge für ${esc(area.name)} – antippen zum Anlegen</div>
      <div class="chips" style="margin-bottom:14px">${chips}</div>` : "";
  }

  _taskRow(t) {
    const raw = t.raw;
    let repeat = (REPEAT_TYPES.find((r) => r[0] === raw.repeat_type) || ["", ""])[1].replace(" X ", ` ${raw.interval} `);
    const demand = raw.repeat_type === "on_demand";
    const due = !raw.enabled ? "deaktiviert" : demand ? (t.due ? "steht auf der Liste" : "ohne Termin") : t.due ? `fällig ${t.due.slice(8, 10)}.${t.due.slice(5, 7)}.` : "erledigt";
    return `<button class="row ${raw.enabled ? "" : "off"}" data-do="edit-task" data-id="${esc(t.id)}">
      <div class="grow"><div class="name">${t.critical ? "❗ " : ""}${esc(t.name)}</div>
        <div class="meta">${esc([demand ? "Bei Bedarf" : repeat, due, t.person || "niemand zugeteilt", `${t.minutes} Min`].join(" · "))}</div></div>
      ${icon("mdi:pencil-outline")}</button>`;
  }

  _tasks() {
    const d = this._data;
    const chips = [[null, "Alle"], ...d.areas.map((a) => [a.id, a.name]), ["", "Ohne Raum"]].map(([id, label]) =>
      `<button class="chip ${this._room === id ? "on" : ""}" data-do="room" data-id="${id === null ? "*" : esc(id)}">${esc(label)}</button>`).join("");
    const search = this._search.trim().toLowerCase();
    const list = d.tasks.filter((t) => (this._room === null || (t.area_id || "") === this._room) &&
      (!search || t.name.toLowerCase().includes(search)))
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
    const groups = [...d.areas, { id: "", name: "Ohne Raum" }].map((a) => {
      const rows = list.filter((t) => (t.area_id || "") === a.id);
      return rows.length ? `<div class="label">${esc(a.name)} (${rows.length})</div>${rows.map((t) => this._taskRow(t)).join("")}` : "";
    }).join("");
    return `<div class="chips" style="margin-bottom:12px">${chips}</div>${this._ideas()}
      <input id="search" type="search" placeholder="Aufgaben suchen …" value="${esc(this._search)}" style="margin-bottom:8px">
      ${groups || `<div class="blank">Keine Aufgaben. Oben eintippen und auf „Anlegen“ drücken.</div>`}`;
  }

  _rooms() {
    const d = this._data;
    const tile = (a) => {
      const own = d.tasks.filter((t) => t.area_id === a.id);
      const due = own.filter((t) => t.due && t.due <= d.today && t.raw.enabled).length;
      return `<div class="tile"><button class="open" data-do="open-room" data-id="${esc(a.id)}">
          ${icon(a.icon || KIND_ICON[a.kind] || "mdi:home-outline")}<div class="name">${esc(a.name)}</div>
          <div class="meta">${own.length} Aufgaben${due ? ` · ${due} fällig` : ""}</div></button>
        <button class="edit" data-do="edit-area" data-id="${esc(a.id)}" aria-label="${esc(a.name)} bearbeiten">${icon("mdi:pencil-outline")}</button></div>`;
    };
    const kinds = Object.keys(KIND_LABEL);
    const tiles = kinds.map((kind) => {
      const own = d.areas.filter((a) => (a.kind || "room") === kind || (kind === "other" && !kinds.includes(a.kind)));
      return own.length ? `<div class="label">${KIND_LABEL[kind]}</div><div class="grid">${own.map(tile).join("")}</div>` : "";
    }).join("");
    const have = new Set(d.areas.map((a) => a.name.toLowerCase()));
    const chip = (r, i) => have.has(r[0].toLowerCase()) ? "" :
      `<button class="chip" data-do="add-room" data-index="${i}">${icon(r[2])}${r[0]}</button>`;
    const rooms = ROOMS.map((r, i) => r[1] === "room" ? chip(r, i) : "").join("");
    const more = ROOMS.map((r, i) => r[1] !== "room" ? chip(r, i) : "").join("");
    return `${tiles || `<div class="blank">Noch nichts angelegt.</div>`}
      ${rooms ? `<div class="label">Raum mit einem Tipp anlegen</div><div class="chips" style="margin-bottom:12px">${rooms}</div>` : ""}
      ${more ? `<div class="label">Garten, Haustiere, Pflanzen</div><div class="chips" style="margin-bottom:16px">${more}</div>` : ""}
      <button class="btn" data-do="edit-area" data-id="">${icon("mdi:plus")}Eigener Bereich</button>`;
  }

  _people() {
    const rows = this._data.persons.map((p) => `<button class="row" data-do="edit-person" data-id="${esc(p.id)}">
      ${icon("mdi:account-circle")}<div class="grow"><div class="name">${esc(p.name)}</div>
        <div class="meta">${p.open_assigned} offen · diese Woche ${p.week.done} erledigt${p.vacation ? " · im Urlaub" : ""}</div></div>
      ${icon("mdi:pencil-outline")}</button>`).join("");
    return `${rows || `<div class="blank">Noch keine Personen.</div>`}
      <button class="btn" data-do="edit-person" data-id="">${icon("mdi:plus")}Person anlegen</button>`;
  }

  /* ------------------------------------------------ Aktionen */
  _toast(text) {
    const el = this.shadowRoot.getElementById("toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { el.hidden = true; }, 4000);
  }

  _save(kind, data, id) {
    return this._hass.callWS({ type: `${DOMAIN}/save`, kind, data, ...(id ? { item_id: id } : {}) });
  }

  async _quickAdd() {
    const form = this.shadowRoot.getElementById("quick");
    const f = form.elements;
    const name = f.name.value.trim();
    if (!name) { f.name.focus(); return; }
    const day = new Date(`${this._data.today}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + Number(f.when.value));
    const data = { name, area_id: f.area_id.value, person_id: f.person_id.value,
      next_due: day.toISOString().slice(0, 10), ...REPEATS.find((r) => r[0] === f.repeat.value)[2] };
    // Gleicher Name in einem anderen Raum: Raum anhängen statt abzulehnen
    const same = this._data.tasks.find((t) => t.name.toLowerCase() === name.toLowerCase());
    const area = this._data.areas.find((a) => a.id === data.area_id);
    if (same && area && same.area_id !== area.id) data.name = `${name} (${area.name})`;
    if (this._busy) return;
    this._busy = true;
    try {
      await this._save("task", data);
      f.name.value = "";            // Raum, Person usw. bleiben für die nächste Aufgabe stehen
      this._toast(`✔ „${data.name}“ angelegt`);
      f.name.focus();
    } catch (err) {
      this._toast(err.message || "Das hat nicht geklappt.");
    } finally {
      this._busy = false;
    }
  }

  async _once(kind, data, message) {
    if (this._busy) return;
    this._busy = true;
    try {
      await this._save(kind, data);
      this._toast(message);
    } catch (err) {
      this._toast(err.message || "Das hat nicht geklappt.");
    } finally {
      this._busy = false;
    }
  }

  _setRoom(id) {
    this._room = id;
    if (id !== null) this.shadowRoot.getElementById("quick").elements.area_id.value = id;
    this._render();
  }

  _action(d) {
    switch (d.do) {
      case "tab": this._tab = d.id; this._render(); this.scrollTop = 0; break;
      case "room": this._setRoom(d.id === "*" ? null : d.id); break;
      case "open-room": this._tab = "tasks"; this._setRoom(d.id); this.scrollTop = 0; break;
      case "add-room": {
        const [name, kind, ic] = ROOMS[d.index];
        this._once("area", { name, kind, icon: ic }, `✔ ${name} angelegt`);
        break;
      }
      case "idea": {
        const [name, repeat, minutes] = IDEAS[d.id][d.index];
        const area = this._data.areas.find((a) => a.id === this._room);
        const taken = this._data.tasks.some((t) => t.name.toLowerCase() === name.toLowerCase());
        this._once("task", { name: taken ? `${name} (${area.name})` : name, area_id: area.id, duration_min: minutes,
          ...REPEATS.find((r) => r[0] === repeat)[2] }, `✔ „${name}“ angelegt`);
        break;
      }
      case "edit-task": this._editTask(d.id); break;
      case "edit-area": this._editArea(d.id); break;
      case "edit-person": this._editPerson(d.id); break;
      case "icon": this.shadowRoot.querySelector("#dialog [name=icon]").value = d.id;
        this.shadowRoot.querySelectorAll("#dialog [data-do=icon]").forEach((b) => b.classList.toggle("on", b.dataset.id === d.id));
        break;
      case "close": this._close(); break;
      case "delete": this._delete(); break;
    }
  }

  /* ------------------------------------------------ Bearbeiten (Dialog bleibt bei Datenupdates unverändert) */
  _open(kind, id, title, fields, collect) {
    this._edit = { kind, id, collect, armed: false };
    this.shadowRoot.getElementById("toast").hidden = true;
    this.shadowRoot.getElementById("dialog").innerHTML = `<div class="backdrop">
      <form class="sheet" role="dialog" aria-label="${esc(title)}"><h2>${esc(title)}</h2>${fields}
        <p class="error" hidden></p>
        <div class="actions">${id ? `<button type="button" class="btn danger" data-do="delete">Löschen</button>` : ""}
          <button type="button" class="btn plain" data-do="close">Abbrechen</button>
          <button type="submit" class="btn">Speichern</button></div></form></div>`;
    this.shadowRoot.querySelector("#dialog form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (this._busy) return;
      this._busy = true;
      try {
        const data = this._edit.collect(ev.target);
        await this._save(kind, data, id);
        this._close();
        this._toast("✔ Gespeichert");
      } catch (err) {
        this._error(err);
      } finally {
        this._busy = false;
      }
    });
  }

  _error(err) {
    const el = this.shadowRoot.querySelector("#dialog .error");
    if (!el) return;
    el.textContent = err.message || "Das hat nicht geklappt.";
    el.hidden = false;
    el.scrollIntoView({ block: "nearest" });
  }

  _close() { this.shadowRoot.getElementById("dialog").innerHTML = ""; this._edit = null; }

  async _delete() {
    const button = this.shadowRoot.querySelector("#dialog [data-do=delete]");
    if (!this._edit.armed) { this._edit.armed = true; button.textContent = "Wirklich löschen?"; return; }
    try {
      await this._hass.callWS({ type: `${DOMAIN}/remove`, kind: this._edit.kind, item_id: this._edit.id });
      this._close();
      this._toast("Gelöscht");
    } catch (err) {
      this._error(err);
    }
  }

  _field(label, control) { return `<label class="field"><span>${esc(label)}</span>${control}</label>`; }
  _input(name, value, type = "text", extra = "") {
    return `<input name="${name}" type="${type}" value="${esc(value ?? "")}" ${extra}>`;
  }
  _checks(name, list, selected) {
    return list.map(([v, l]) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(v)}"
      ${(selected || []).includes(v) ? "checked" : ""}>${esc(l)}</label>`).join("");
  }
  _toggle(name, label, on) {
    return `<label class="check"><input type="checkbox" name="${name}" ${on ? "checked" : ""}>${esc(label)}</label>`;
  }

  _editArea(id) {
    const a = this._data.areas.find((x) => x.id === id) || { name: "", kind: "room", icon: "", guest_visible: false };
    this._open("area", id, id ? "Raum bearbeiten" : "Neuer Raum",
      this._field("Name", this._input("name", a.name, "text", "required")) +
      this._field("Art", `<select name="kind">${options(KINDS, a.kind)}</select>`) +
      `<div class="field"><div class="label">Symbol</div><div class="chips">${ICONS.map((i) =>
        `<button type="button" class="chip ${a.icon === i ? "on" : ""}" data-do="icon" data-id="${i}" aria-label="${i.slice(4)}">${icon(i)}</button>`).join("")}</div>
        <input type="hidden" name="icon" value="${esc(a.icon || "")}"></div>` +
      this._toggle("guest_visible", "Für Gäste sichtbar (Gäste-Checkliste)", a.guest_visible),
      (f) => ({ name: f.elements.name.value, kind: f.elements.kind.value, icon: f.elements.icon.value,
        guest_visible: f.elements.guest_visible.checked }));
  }

  _editPerson(id) {
    const p = this._data.persons.find((x) => x.id === id)?.raw || {};
    const entities = Object.values(this._hass.states).filter((s) => s.entity_id.startsWith("person."))
      .map((s) => [s.entity_id, s.attributes.friendly_name || s.entity_id]);
    this._open("person", id, id ? "Person bearbeiten" : "Neue Person",
      this._field("Name", this._input("name", p.name, "text", "required")) +
      this._field("Home-Assistant-Person (für „meine Aufgaben“)",
        `<select name="person_entity">${options(entities, p.person_entity, "Keine")}</select>`) +
      this._field("Monatsziel in Punkten (leer = Standard)", this._input("monthly_goal", p.monthly_goal, "number", 'min="0" max="1000"')) +
      this._field("Belohnung", this._input("reward", p.reward)) +
      this._field("Benachrichtigungsdienst (optional)", this._input("notify_service", p.notify_service)),
      (f) => Object.fromEntries(["name", "person_entity", "monthly_goal", "reward", "notify_service"]
        .map((k) => [k, f.elements[k].value])));
  }

  _editTask(id) {
    const task = this._data.tasks.find((t) => t.id === id);
    if (!task) return;
    const r = task.raw;
    const areas = this._data.areas.map((a) => [a.id, a.name]);
    const people = this._data.persons.map((p) => [p.id, p.name]);
    const others = this._data.tasks.filter((t) => t.id !== id).map((t) => [t.id, t.name]);
    this._open("task", id, "Aufgabe bearbeiten",
      this._field("Name", this._input("name", r.name, "text", "required")) +
      `<div class="opts">${this._field("Raum", `<select name="area_id">${options(areas, r.area_id, "Ohne Raum")}</select>`)}
        ${this._field("Zuständig", `<select name="person_id">${options(people, r.person_id, "Niemand")}</select>`)}
        ${this._field("Wiederholung", `<select name="repeat_type">${options(REPEAT_TYPES, r.repeat_type)}</select>`)}
        <div data-for="every">${this._field("Abstand", this._input("interval", r.interval, "number", 'min="1" max="365"'))}</div>
        <div data-for="month">${this._field("Tag im Monat", this._input("day_of_month", r.day_of_month, "number", 'min="1" max="31"'))}</div>
        <div data-for="date">${this._field("Nächste Fälligkeit", this._input("next_due", r.next_due, "date"))}</div>
        ${this._field("Dauer (Minuten)", this._input("duration_min", r.duration_min, "number", 'min="1" max="600"'))}
        ${this._field("Punkte", this._input("points", r.points, "number", 'min="1" max="10"'))}</div>
      <div class="field" data-for="week"><div class="label">Wochentage</div>${this._checks("weekdays", WEEKDAYS, r.weekdays)}</div>` +
      this._field("Unteraufgaben (eine pro Zeile)", `<textarea name="subtasks_text" rows="3">${esc(r.subtasks_text)}</textarea>`) +
      `<details><summary>Weitere Einstellungen</summary>
        <div class="field"><div class="label">Abwechselnd (mindestens zwei wählen)</div>${this._checks("rotation", people, r.rotation) || "–"}</div>
        ${this._field("Notiz", `<textarea name="notes" rows="2">${esc(r.notes)}</textarea>`)}
        ${this._field("Erst möglich nach", `<select name="depends_on">${options(others, r.depends_on, "Keine Voraussetzung")}</select>`)}
        ${this._field("Aufwand", `<select name="energy">${options([["low", "Leicht"], ["normal", "Normal"], ["high", "Anstrengend"]], r.energy)}</select>`)}
        <div class="opts">${this._field("Zeitfenster von", this._input("window_start", r.window_start?.slice(0, 5), "time"))}
          ${this._field("bis", this._input("window_end", r.window_end?.slice(0, 5), "time"))}</div>
        <div class="field"><div class="label">Nur in diesen Jahreszeiten</div>${this._checks("seasons", SEASONS, r.seasons)}</div>
        ${this._field("Vorräte (je Zeile: Name; Bestand; Mindestbestand; Verbrauch)", `<textarea name="supplies_text" rows="2">${esc(r.supplies_text)}</textarea>`)}
        ${this._field("Wartungshinweis", this._input("maintenance_note", r.maintenance_note))}
        ${this._field("Garantie bis", this._input("warranty_until", r.warranty_until, "date"))}
        ${this._toggle("weekend_pref", "Am liebsten am Wochenende", r.weekend_pref)}
        ${this._toggle("weather_dependent", "Wetterabhängig", r.weather_dependent)}
      </details>
      <div class="field">${this._toggle("critical", "Kritisch (wichtig)", r.critical)}${this._toggle("enabled", "Aktiv", r.enabled)}</div>`,
      (f) => {
        const el = f.elements;
        const data = {};
        for (const k of ["name", "area_id", "person_id", "repeat_type", "day_of_month", "next_due", "notes", "depends_on",
          "energy", "window_start", "window_end", "maintenance_note", "warranty_until"]) data[k] = el[k].value;
        for (const k of ["interval", "duration_min", "points"]) if (el[k].value) data[k] = el[k].value;
        for (const k of ["critical", "enabled", "weekend_pref", "weather_dependent"]) data[k] = el[k].checked;
        for (const k of ["weekdays", "rotation", "seasons"]) {
          data[k] = [...f.querySelectorAll(`input[name=${k}]:checked`)].map((c) => c.value);
        }
        // Nur bei echter Änderung senden, damit abgehakte Unteraufgaben erhalten bleiben
        for (const k of ["subtasks_text", "supplies_text"]) {
          if (el[k].value.trim() !== (r[k] || "").trim()) data[k] = el[k].value;
        }
        return data;
      });
    // Nur die Felder zeigen, die zur Wiederholung passen
    const form = this.shadowRoot.querySelector("#dialog form");
    const show = () => {
      const type = form.elements.repeat_type.value;
      form.querySelector("[data-for=date]").hidden = type === "on_demand";
      form.querySelector("[data-for=every]").hidden = !type.startsWith("every_");
      form.querySelector("[data-for=week]").hidden = !["weekly", "every_x_weeks"].includes(type);
      form.querySelector("[data-for=month]").hidden = !["monthly", "every_x_months"].includes(type);
    };
    form.elements.repeat_type.addEventListener("change", show);
    show();
  }
}

if (!customElements.get("hausorganisator-panel")) customElements.define("hausorganisator-panel", HausPanel);
