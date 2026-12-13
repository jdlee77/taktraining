/** The Scenario Builder: where an Author builds, previews and checks a Scenario, then exports it as a zip. */
import L from "leaflet";
import { planPath, scenarioDuration, type PathPlan } from "../geo.ts";
import { formatOffset, parseOffset, parseScenario, PATH_ENDS, TEAM_COLORS, TEAM_ROLES, type LatLon, type PathEnd, type Scenario } from "../scenario.ts";
import { snapshotAt } from "../snapshot.ts";
import { readScenarioZip, writeScenarioZip } from "../zip.ts";
import sampleYaml from "../../scenarios/convoy-demo/scenario.yaml";
import {
  allIds, folderName, fromScenario, newDraft, randomId, toPreviewScenario, toYaml, uniqueId,
  type Draft, type DraftActor, type DraftMarker, type DraftOrbit, type DraftPoint,
} from "./draft.ts";
import { History } from "./history.ts";
import { NOT_YET, PUBLIC_SAFETY, searchPublicSafety } from "./public-safety.ts";
import { colorForType, iconFor, iconImage } from "./icons.ts";
import { findIssues, type Issue } from "./issues.ts";
import { closestOnSegment, simplify } from "./simplify.ts";
import {
  AFFILIATIONS, ATAK_MARKERS, CATALOGUE, DIMENSIONS, PINNED, affiliationOf, cotType, describeType, findSymbol,
  parseCotType, searchSymbols, withAffiliation, type Affiliation, type SymbolEntry,
} from "./symbols.ts";
import { currentDraftId, deleteDraft, loadDrafts, loadSettings, OSM_TILES, saveDraft, saveSettings } from "./store.ts";
import { defaultsFor, fromUnit, toUnit, type SpeedUnit } from "./units.ts";

// ---- Small DOM helpers ----------------------------------------------------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Child = Node | string | number | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = String(value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el && typeof value !== "string") (el as unknown as Record<string, unknown>)[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(typeof c === "number" ? String(c) : c);
  return el;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(message: string, error = false) {
  const t = $("toast");
  t.textContent = message;
  t.className = `toast${error ? " error" : ""}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), error ? 7000 : 4000);
}

/** "+01:30" for 90 seconds. */
const fmt = (seconds: number) => formatOffset(seconds);

/** Read "90", "1:30", "+01:30" or "1:02:03" as seconds, or null if it isn't a time. */
function readTime(text: string): number | null {
  const t = text.trim();
  if (/^\+?\d+(\.\d+)?$/.test(t)) return Number(t.replace("+", ""));
  if (/^\+?(\d+:)?\d{1,2}:\d{2}$/.test(t)) return parseOffset(t);
  return null;
}

// ---- State ----------------------------------------------------------------

type Selection = { kind: "actor" | "marker" | "cue"; id: string } | null;
type Tool = "select" | "draw" | "tap" | "marker" | "anchor";

let settings = loadSettings();
let draft: Draft = initialDraft();
const history = new History<Draft>();
let selection: Selection = null;
let tool: Tool = "select";
let playhead = 0;
let playing = false;
let preview: Scenario | null = null;
let plans = new Map<string, PathPlan>();
let issues: Issue[] = [];
let sideFilter = "all";
/** How closely a drawn Path follows the stroke: 1 is the default tolerance, smaller is closer. */
let detail = 1;
/** The waypoint being edited, of the selected Actor. */
let selectedPoint: number | null = null;

function initialDraft(): Draft {
  const drafts = loadDrafts();
  const id = currentDraftId();
  if (id && drafts[id]) return drafts[id];
  const newest = Object.values(drafts).sort((a, b) => b.updated - a.updated)[0];
  return newest ?? newDraft();
}

/** Change the draft (recording it for undo), save it and redraw. */
function change(mutate: (d: Draft) => void, record = true) {
  if (record) history.record(draft);
  mutate(draft);
  draft.updated = Date.now();
  persist();
  refresh();
}

function persist() {
  if (!saveDraft(draft)) toast("This browser's storage is full: export a zip to keep your work, and delete old drafts.", true);
}

function loadDraft(d: Draft, fit = true) {
  draft = d;
  history.clear();
  selection = null;
  playhead = 0;
  stopPlaying();
  persist();
  refresh();
  if (fit) fitDraft();
}

const actorById = (id: string) => draft.actors.find((a) => a.id === id);
const markerById = (id: string) => draft.markers.find((m) => m.id === id);
const FEET = 3.28084;
/** The Actor as it will run: Followers have their leader's Path and appear time. */
const previewActor = (id: string) => preview?.actors.find((x) => x.id === id);
/** Where an Actor starts, Followers included. */
function startOf(id: string): LatLon | undefined {
  const p = previewActor(id)?.path.points[0];
  return p && "lat" in p ? { lat: p.lat, lon: p.lon } : undefined;
}
const selectedActor = () => (selection?.kind === "actor" ? actorById(selection.id) : undefined);
const sideColor = (sideId?: string) => draft.sides.find((s) => s.id === sideId)?.color;
const itemColor = (item: { side?: string; type: string }) => sideColor(item.side) ?? colorForType(item.type);
const shownBySide = (item: { side?: string }) =>
  sideFilter === "all" || (sideFilter === "none" ? !item.side : item.side === sideFilter);

function unitFor(type: string): SpeedUnit {
  return settings.unit === "auto" ? defaultsFor(parseCotType(type)?.dimension).unit : settings.unit;
}

function select(sel: Selection, { showEditor = true, pan = false } = {}) {
  if (sel?.kind !== selection?.kind || sel?.id !== selection?.id) selectedPoint = null;
  selection = sel;
  if (tool !== "select" && !(sel?.kind === "actor" && (tool === "draw" || tool === "tap"))) setTool("select");
  if (showEditor && sel) showTab("selected");
  refresh();
  if (pan && sel) {
    const p = sel.kind === "actor" ? startOf(sel.id) : sel.kind === "marker" ? markerById(sel.id) : undefined;
    if (p && !map.getBounds().contains([p.lat, p.lon])) map.panTo([p.lat, p.lon]);
    if (sel.kind === "cue") {
      const cue = draft.cues.find((c) => c.id === sel.id);
      if (cue) setPlayhead(cue.at);
    }
  }
}

function refresh() {
  try {
    preview = toPreviewScenario(draft);
    plans = new Map(preview.actors.map((a) => [a.id, planPath(a, undefined)]));
  } catch {
    preview = null;
    plans = new Map();
  }
  issues = findIssues(draft);
  if (selection && !selectionExists(selection)) selection = null;
  renderHeader();
  renderScenarioTab();
  renderItems();
  renderEditor();
  renderMap();
  renderTimeline();
  renderIssues();
  renderHint();
}

function selectionExists(sel: NonNullable<Selection>) {
  if (sel.kind === "actor") return !!actorById(sel.id);
  if (sel.kind === "marker") return !!markerById(sel.id);
  return draft.cues.some((c) => c.id === sel.id);
}

function duration(): number {
  return preview ? scenarioDuration(preview) : 0;
}

// ---- Header ---------------------------------------------------------------

function renderHeader() {
  const name = $<HTMLInputElement>("scenario-name");
  if (document.activeElement !== name) name.value = draft.name;
  $<HTMLButtonElement>("undo").disabled = !history.canUndo;
  $<HTMLButtonElement>("redo").disabled = !history.canRedo;
  document.title = `${draft.name || "Untitled"} · Scenario Builder`;
}

$("scenario-name").addEventListener("change", (e) => {
  const value = (e.target as HTMLInputElement).value.trim();
  change((d) => (d.name = value));
});

function undo() {
  const previous = history.undo(draft);
  if (!previous) return;
  draft = previous;
  persist();
  refresh();
}
function redo() {
  const next = history.redo(draft);
  if (!next) return;
  draft = next;
  persist();
  refresh();
}
$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);
document.addEventListener("keydown", (e) => {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !typing) {
    e.preventDefault();
    redo();
  } else if (e.key === "Escape") {
    setTool("select");
    $("issues-panel").hidden = true;
  } else if (e.key === " " && !typing && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    togglePlay();
  }
});

// ---- Tabs -----------------------------------------------------------------

function showTab(name: string) {
  for (const b of document.querySelectorAll<HTMLButtonElement>(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const t of ["scenario", "items", "selected"]) $(`tab-${t}`).hidden = t !== name;
}
for (const b of document.querySelectorAll<HTMLButtonElement>(".tabs button")) b.addEventListener("click", () => showTab(b.dataset.tab!));

// ---- Scenario tab: description, placement, Sides, Cues -----------------------

const SIDE_COLORS = ["#3fa7ff", "#ff6b5a", "#55d68a", "#f2c84b", "#c27cff", "#ff9f43", "#4be3e0", "#ff7ac8"];

function renderScenarioTab() {
  const desc = $<HTMLTextAreaElement>("description");
  if (document.activeElement !== desc) desc.value = draft.description;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="placement"]')) r.checked = r.value === draft.placement;
  const relocatable = draft.placement === "relocatable";
  $("anchor-row").hidden = !relocatable;
  $("anchor-note").textContent = draft.anchor
    ? "Positions are saved relative to the Anchor (⌖). Drag it on the map to move it."
    : "Place the Anchor: the point the Presenter's chosen location stands for.";

  const sides = $("sides");
  sides.replaceChildren(
    ...draft.sides.map((s) =>
      h(
        "li",
        {},
        h("input", {
          type: "color",
          value: s.color,
          "aria-label": `${s.name} colour`,
          onchange: (e: Event) => change((d) => (d.sides.find((x) => x.id === s.id)!.color = (e.target as HTMLInputElement).value)),
        }),
        h("input", {
          value: s.name,
          "aria-label": "Side name",
          dataset: { key: `side-${s.id}` },
          onchange: (e: Event) => change((d) => (d.sides.find((x) => x.id === s.id)!.name = (e.target as HTMLInputElement).value.trim() || s.name)),
        }),
        h("button", {
          class: "secondary small danger",
          title: "Delete this Side (its items are kept)",
          "aria-label": `Delete ${s.name}`,
          onclick: () =>
            change((d) => {
              d.sides = d.sides.filter((x) => x.id !== s.id);
              for (const item of [...d.actors, ...d.markers]) if (item.side === s.id) delete item.side;
            }),
        }, "✕"),
      ),
    ),
  );

  const cues = $("cues");
  const sorted = [...draft.cues].sort((a, b) => a.at - b.at);
  cues.replaceChildren(
    ...sorted.map((c) =>
      h(
        "li",
        { "aria-selected": String(selection?.kind === "cue" && selection.id === c.id) },
        h("input", {
          value: c.name,
          "aria-label": "Cue name",
          dataset: { key: `cue-name-${c.id}` },
          onchange: (e: Event) => change((d) => (d.cues.find((x) => x.id === c.id)!.name = (e.target as HTMLInputElement).value.trim())),
        }),
        timeInput(c.at, `cue-at-${c.id}`, (t) => change((d) => (d.cues.find((x) => x.id === c.id)!.at = t))),
        h("button", { class: "secondary small", title: "Move the playhead here", onclick: () => setPlayhead(c.at) }, "▸"),
        h("button", {
          class: "secondary small danger",
          "aria-label": `Delete Cue ${c.name}`,
          onclick: () => change((d) => (d.cues = d.cues.filter((x) => x.id !== c.id))),
        }, "✕"),
      ),
    ),
  );
}

$("description").addEventListener("change", (e) => change((d) => (d.description = (e.target as HTMLTextAreaElement).value)));
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="placement"]')) {
  r.addEventListener("change", () => {
    change((d) => {
      d.placement = r.value as Draft["placement"];
      if (d.placement === "relocatable" && !d.anchor) d.anchor = centreOfDraft() ?? latLon(map.getCenter());
    });
    if (r.value === "relocatable") toast("Relocatable: the Anchor (⌖) is placed in the middle of your Scenario. Drag it where it makes sense.");
  });
}
$("place-anchor").addEventListener("click", () => setTool("anchor"));
$("add-side").addEventListener("click", () =>
  change((d) => d.sides.push({ id: uniqueId(`side-${d.sides.length + 1}`, d.sides.map((s) => s.id)), name: `Side ${d.sides.length + 1}`, color: SIDE_COLORS[d.sides.length % SIDE_COLORS.length] })),
);
$("add-cue").addEventListener("click", addCueAtPlayhead);
$("cue-here").addEventListener("click", addCueAtPlayhead);

function addCueAtPlayhead() {
  const id = randomId();
  const at = Math.round(playhead);
  change((d) => d.cues.push({ id, name: `Cue ${d.cues.length + 1}`, at }));
  select({ kind: "cue", id }, { showEditor: false });
  showTab("scenario");
  toast(`Cue added at ${fmt(at)}. Give it a name the Presenter will recognise.`);
}

function timeInput(value: number | undefined, key: string, onValue: (t: number) => void, { optional = false, placeholder = "" } = {}) {
  const input = h("input", {
    class: "time",
    value: value === undefined ? "" : fmt(value),
    placeholder,
    inputmode: "numeric",
    "aria-label": "Time",
    dataset: { key },
  });
  input.addEventListener("change", () => {
    const t = readTime(input.value);
    if (t === null && !(optional && !input.value.trim())) {
      input.classList.add("invalid");
      toast('Times look like "+02:30" (minutes:seconds) or "+1:05:00".', true);
      return;
    }
    onValue(t ?? Number.NaN);
  });
  return input;
}

// ---- Items tab --------------------------------------------------------------

function renderItems() {
  const filter = $<HTMLSelectElement>("side-filter");
  filter.replaceChildren(
    h("option", { value: "all" }, "Everything"),
    ...draft.sides.map((s) => h("option", { value: s.id }, s.name)),
    h("option", { value: "none" }, "No Side"),
  );
  if (![...filter.options].some((o) => o.value === sideFilter)) sideFilter = "all";
  filter.value = sideFilter;

  const row = (kind: "actor" | "marker", item: DraftActor | DraftMarker, meta: string) =>
    h(
      "li",
      {
        "aria-selected": String(selection?.kind === kind && selection.id === item.id),
        onclick: () => select({ kind, id: item.id }, { pan: true }),
      },
      iconImage(item.type, 22),
      h("div", {}, h("div", {}, item.callsign || "(no callsign)"), h("div", { class: "meta" }, meta)),
      item.side ? h("span", { class: "side-dot", style: `background:${sideColor(item.side)}`, title: draft.sides.find((s) => s.id === item.side)?.name }) : null,
    );
  const actors = draft.actors.filter(shownBySide);
  const markers = draft.markers.filter(shownBySide);
  $("items").replaceChildren(
    h("li", { class: "item-group" }, `Actors (${actors.length})`),
    ...actors.map((a) => row("actor", a, `${findSymbol(a.type)?.name ?? describeType(a.type)} · ${a.follow
      ? `follows ${actorById(a.follow.actor)?.callsign ?? "?"}, ${fmt(a.follow.delay)} behind`
      : `appears ${fmt(a.appear)} · ${a.path.points.length} waypoint${a.path.points.length === 1 ? "" : "s"}`}`)),
    h("li", { class: "item-group" }, `Markers (${markers.length})`),
    ...markers.map((m) => row("marker", m, `${describeType(m.type)} · ${fmt(m.at)}${m.until !== undefined ? ` to ${fmt(m.until)}` : ""}`)),
  );
}

$("side-filter").addEventListener("change", (e) => {
  sideFilter = (e.target as HTMLSelectElement).value;
  refresh();
});

$("add-actor").addEventListener("click", () =>
  openSymbolPicker({ title: "Choose the new Actor's symbol", current: "a-f-G-U-C" }, (type) => {
    const sym = findSymbol(type);
    const base = (sym?.name ?? ATAK_MARKERS.find((m) => m.type === type)?.name ?? "UNIT").split(/[\s(/]/)[0].toUpperCase();
    const callsigns = new Set([...draft.actors, ...draft.markers].map((x) => x.callsign));
    let n = 1;
    while (callsigns.has(`${base}-${n}`)) n++;
    const callsign = `${base}-${n}`;
    const id = uniqueId(callsign, allIds(draft));
    const { speed } = defaultsFor(parseCotType(type)?.dimension);
    change((d) =>
      d.actors.push({
        id,
        callsign,
        type,
        appear: 0,
        ...(sideFilter !== "all" && sideFilter !== "none" ? { side: sideFilter } : {}),
        path: { speed, end: "hold", points: [] },
      }),
    );
    select({ kind: "actor", id });
    setTool("draw");
  }),
);

$("add-marker").addEventListener("click", () => {
  selection = null;
  setTool("marker");
});

function addMarkerAt(p: LatLon) {
  const callsigns = new Set([...draft.actors, ...draft.markers].map((x) => x.callsign));
  let n = 1;
  while (callsigns.has(`MARKER-${n}`)) n++;
  const callsign = `MARKER-${n}`;
  const id = uniqueId(callsign, allIds(draft));
  change((d) =>
    d.markers.push({
      id,
      callsign,
      type: "b-m-p-s-m",
      lat: p.lat,
      lon: p.lon,
      at: Math.round(playhead),
      ...(sideFilter !== "all" && sideFilter !== "none" ? { side: sideFilter } : {}),
    }),
  );
  setTool("select");
  select({ kind: "marker", id });
}

// ---- Selected tab: the editor -------------------------------------------------

let editorPending = false;
function renderEditor() {
  // While a field in the editor has focus (say, Tab after an edit), redraw once the
  // browser has moved focus, then put it back on the same field.
  const editing = $("editor").contains(document.activeElement) || (window.event?.type === "change" && $("editor").contains(window.event.target as Node));
  if (editing) {
    if (!editorPending) {
      editorPending = true;
      setTimeout(() => {
        editorPending = false;
        drawEditor();
      });
    }
    return;
  }
  drawEditor();
}

function drawEditor() {
  const focusedKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
  const editor = $("editor");
  $("nothing-selected").hidden = !!selection;
  if (!selection) return editor.replaceChildren();
  const parts =
    selection.kind === "actor" ? actorEditor(actorById(selection.id)!)
    : selection.kind === "marker" ? markerEditor(markerById(selection.id)!)
    : cueEditor(selection.id);
  editor.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  if (focusedKey) editor.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
}

/** Change one Actor or marker. */
function changeItem<T extends DraftActor | DraftMarker>(kind: "actor" | "marker", id: string, mutate: (item: T) => void) {
  change((d) => {
    const item = (kind === "actor" ? d.actors : d.markers).find((x) => x.id === id) as T | undefined;
    if (item) mutate(item);
  });
}

function identityFields(kind: "actor" | "marker", item: DraftActor | DraftMarker): Child[] {
  const parsed = parseCotType(item.type);
  return [
    h("label", { class: "field" }, "Callsign", h("input", {
      value: item.callsign,
      dataset: { key: "callsign" },
      autocapitalize: "characters",
      onchange: (e: Event) => changeItem(kind, item.id, (x) => (x.callsign = (e.target as HTMLInputElement).value.trim())),
    })),
    h("div", { class: "field" }, "Symbol",
      h("button", {
        class: "secondary symbol-button",
        dataset: { key: "symbol" },
        onclick: () => openSymbolPicker({ title: `Symbol for ${item.callsign}`, current: item.type }, (type) => changeItem(kind, item.id, (x) => (x.type = type))),
      }, iconImage(item.type, 30), h("span", {}, describeType(item.type), h("br"), h("small", { class: "muted" }, item.type))),
    ),
    parsed
      ? h("div", { class: "field" }, "Affiliation", affiliationControl(parsed.affiliation, (a) => changeItem(kind, item.id, (x) => (x.type = withAffiliation(x.type, a)))))
      : null,
    h("label", { class: "field" }, "Side", h("select", {
      dataset: { key: "side" },
      onchange: (e: Event) => changeItem(kind, item.id, (x) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v) x.side = v;
        else delete x.side;
      }),
    }, h("option", { value: "" }, "None"), ...draft.sides.map((s) => h("option", { value: s.id, selected: item.side === s.id }, s.name)))),
    h("label", { class: "field" }, "Remarks (shown on TAK Clients)", h("textarea", {
      rows: 2,
      dataset: { key: "remarks" },
      value: item.remarks ?? "",
      onchange: (e: Event) => changeItem(kind, item.id, (x) => {
        const v = (e.target as HTMLTextAreaElement).value.trim();
        if (v) x.remarks = v;
        else delete x.remarks;
      }),
    })),
  ];
}

let affiliationGroup = 0;
function affiliationControl(current: string, onPick: (a: Affiliation) => void) {
  const name = `aff-${affiliationGroup++}`;
  return h("div", { class: "segmented", role: "radiogroup", "aria-label": "Affiliation" },
    ...AFFILIATIONS.map((a) =>
      h("label", {}, h("input", { type: "radio", name, value: a.code, checked: current === a.code, onchange: () => onPick(a.code) }), h("span", {}, a.name)),
    ),
  );
}


/** Actors `a` could follow: not itself, and none that (through others) follow it. */
function possibleLeaders(a: DraftActor): DraftActor[] {
  const followsA = (x: DraftActor): boolean => {
    const seen = new Set<string>();
    for (let y: DraftActor | undefined = x; y?.follow; y = actorById(y.follow.actor)) {
      if (y.follow.actor === a.id) return true;
      if (seen.has(y.id)) return false;
      seen.add(y.id);
    }
    return false;
  };
  return draft.actors.filter((x) => x.id !== a.id && !followsA(x));
}

function actorEditor(a: DraftActor): Child[] {
  const unit = unitFor(a.type);
  const speedValue = (ms: number) => String(Number(toUnit(ms, unit).toFixed(1)));
  const plan = plans.get(a.id);
  const leaders = possibleLeaders(a);

  const endHelp: Record<PathEnd, string> = {
    hold: "Stay at the last waypoint",
    disappear: "Disappear from TAK Clients",
    stale: "Stop reporting (TAK Clients grey it out)",
    loop: "Go back to the start and round again, forever",
    reverse: "Go back along the Path to the start, then stay",
  };

  const identity = h("section", {}, h("h2", {}, "Actor"), ...identityFields("actor", a),
    h("div", { class: "row" },
      h("label", { class: "field" }, "Team Role", h("select", {
        dataset: { key: "team-role" },
        onchange: (e: Event) => changeItem<DraftActor>("actor", a.id, (x) => {
          const role = (e.target as HTMLSelectElement).value;
          if (!role) delete x.team;
          else x.team = { role: role as (typeof TEAM_ROLES)[number], color: x.team?.color ?? "Cyan" };
        }),
      }, h("option", { value: "" }, "None"), ...TEAM_ROLES.map((r) => h("option", { value: r, selected: a.team?.role === r }, r)))),
      h("label", { class: "field" }, "Team colour", h("select", {
        disabled: !a.team,
        dataset: { key: "team-color" },
        onchange: (e: Event) => changeItem<DraftActor>("actor", a.id, (x) => x.team && (x.team.color = (e.target as HTMLSelectElement).value as (typeof TEAM_COLORS)[number])),
      }, ...TEAM_COLORS.map((c) => h("option", { value: c, selected: (a.team?.color ?? "Cyan") === c }, c)))),
    ),
    a.team ? h("p", { class: "muted" }, "Shows in ATAK like a person carrying a TAK device, in the team's colour.") : null,
  );

  const movement = h("section", {}, h("h2", {}, "Movement"),
    h("label", { class: "field" }, "Moves", h("select", {
      dataset: { key: "follow" },
      onchange: (e: Event) => {
        const leaderId = (e.target as HTMLSelectElement).value;
        changeItem<DraftActor>("actor", a.id, (x) => {
          if (!leaderId) {
            // Stop following: keep the leader's Path as its own, so nothing jumps.
            const own = previewActor(x.id);
            if (own) {
              x.appear = own.appear;
              x.path = { speed: own.path.speed, end: own.path.end, points: own.path.points.map((p) => ({ ...(p as DraftPoint) })) };
            }
            delete x.follow;
          } else {
            x.follow = { actor: leaderId, delay: x.follow?.delay ?? defaultDelay(actorById(leaderId)!, 50) };
            x.path.points = [];
          }
        });
      },
    }, h("option", { value: "" }, "Along its own Path"),
      ...leaders.map((l) => h("option", { value: l.id, selected: a.follow?.actor === l.id }, `Following ${l.callsign}`)))),
  );

  if (a.follow) {
    const leader = actorById(a.follow.actor);
    const speed = leader ? (plans.get(leader.id)?.legSpeeds[0] ?? leader.path.speed) : 0;
    movement.append(
      h("label", { class: "field" }, "Seconds behind its leader", h("input", {
        value: String(a.follow.delay),
        inputmode: "decimal",
        dataset: { key: "delay" },
        onchange: (e: Event) => {
          const n = Number((e.target as HTMLInputElement).value);
          if (!(n >= 0)) return toast("Enter a number of seconds.", true);
          changeItem<DraftActor>("actor", a.id, (x) => x.follow && (x.follow.delay = n));
        },
      })),
      h("p", { class: "muted" }, `About ${Math.round(a.follow.delay * speed)} m behind ${leader?.callsign ?? "its leader"} at the start. It drives the same Path, waits where its leader waits, and appears ${fmt(a.follow.delay)} after it.`),
    );
    return [identity, movement, actionsSection("actor", a.id)];
  }

  const arrivals = arrivalTimes(a.id);
  let inherited = a.path.speed;
  const pointRows = a.path.points.map((p, i) => {
    const speedHere = (inherited = p.speed ?? inherited);
    const leg = plan?.legSpeeds[i];
    const bits = [
      i < a.path.points.length - 1 ? `${speedValue(leg ?? speedHere)} ${unit}${p.arrive !== undefined || (leg !== undefined && Math.abs(leg - speedHere) > 0.01) ? " (to arrive on time)" : ""}` : "",
      p.wait ? `wait ${fmt(p.wait)}` : "",
      p.orbit ? `orbit ${Math.round(p.orbit.radius)} m for ${fmt(p.orbit.duration)}` : "",
      p.alt !== undefined ? `${Math.round(p.alt * FEET)} ft` : "",
    ].filter(Boolean);
    return h("tr", {
      class: selectedPoint === i ? "current" : "",
      onclick: () => selectPoint(i),
      tabindex: "0",
      onkeydown: (e: KeyboardEvent) => e.key === "Enter" && selectPoint(i),
    },
      h("td", { class: "num" }, i + 1),
      h("td", { class: "arrive" }, arrivals[i] !== undefined ? `${p.arrive !== undefined ? "📌 " : ""}${fmt(arrivals[i])}` : ""),
      h("td", {}, bits.join(" · ")),
    );
  });

  const path = h("section", {}, h("h2", {}, "Timing and Path"),
    h("div", { class: "row" },
      h("label", { class: "field" }, "Appears at", timeInput(a.appear, "appear", (t) => changeItem<DraftActor>("actor", a.id, (x) => (x.appear = Math.max(0, t))))),
      h("label", { class: "field" }, `Speed (${unit})`, h("input", {
        value: speedValue(a.path.speed),
        inputmode: "decimal",
        dataset: { key: "speed" },
        onchange: (e: Event) => {
          const n = Number((e.target as HTMLInputElement).value);
          if (!(n > 0)) return toast("Speeds must be more than 0.", true);
          changeItem<DraftActor>("actor", a.id, (x) => (x.path.speed = fromUnit(n, unit)));
        },
      })),
    ),
    h("label", { class: "field" }, "At the end of the Path", h("select", {
      dataset: { key: "end" },
      onchange: (e: Event) => changeItem<DraftActor>("actor", a.id, (x) => (x.path.end = (e.target as HTMLSelectElement).value as PathEnd)),
    }, ...PATH_ENDS.map((end) => h("option", { value: end, selected: a.path.end === end }, endHelp[end])))),
    h("div", { class: "row" },
      h("button", { class: "secondary", "aria-pressed": String(tool === "draw"), onclick: () => setTool(tool === "draw" ? "select" : "draw") }, "Draw"),
      h("button", { class: "secondary", "aria-pressed": String(tool === "tap"), onclick: () => setTool(tool === "tap" ? "select" : "tap") }, "Tap points"),
      h("button", {
        class: "secondary danger",
        disabled: !a.path.points.length,
        onclick: () => changeItem<DraftActor>("actor", a.id, (x) => (x.path.points = [])),
      }, "Clear Path"),
    ),
    h("label", { class: "field" }, `Drawing detail: waypoints within ${Math.round(toleranceFor(a))} m of your stroke`,
      h("input", {
        type: "range",
        min: "0.2",
        max: "4",
        step: "0.1",
        value: String(2.2 - detail),
        dataset: { key: "detail" },
        oninput: (e: Event) => {
          detail = 2.2 - Number((e.target as HTMLInputElement).value);
          (e.target as HTMLElement).parentElement!.firstChild!.textContent = `Drawing detail: waypoints within ${Math.round(toleranceFor(a))} m of your stroke`;
        },
      })),
    a.path.points.length
      ? h("table", { class: "points" },
          h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Arrives"), h("th", {}, "Leg"))),
          h("tbody", {}, ...pointRows),
        )
      : h("p", { class: "muted" }, "No Path yet. Draw it on the map, or use Tap points."),
    a.path.points.length
      ? h("p", { class: "muted" }, "Select a waypoint here or on the map to change its speed, wait, arrival time, altitude or orbit. Drag waypoints on the map; tap the Path to add one; long-press (or right-click) one to delete it.")
      : null,
  );

  const parts: Child[] = [identity, movement, path];
  if (selectedPoint !== null && a.path.points[selectedPoint]) parts.push(pointEditor(a, selectedPoint, arrivals[selectedPoint]));
  if (a.path.points.length > 1) parts.push(convoyTool(a));
  parts.push(actionsSection("actor", a.id));
  return parts;
}

function selectPoint(i: number | null) {
  selectedPoint = i;
  renderEditor();
  renderMap();
}

/** The selected waypoint: its speed, wait, pinned arrival, altitude and orbit. */
function pointEditor(a: DraftActor, i: number, arrival: number | undefined): HTMLElement {
  const p = a.path.points[i];
  const unit = unitFor(a.type);
  const air = parseCotType(a.type)?.dimension === "A";
  const inheritedSpeed = [...a.path.points.slice(0, i)].reverse().find((q) => q.speed !== undefined)?.speed ?? a.path.speed;
  const inheritedAlt = [...a.path.points.slice(0, i)].reverse().find((q) => q.alt !== undefined)?.alt;
  const set = (mutate: (q: DraftPoint) => void) => changeItem<DraftActor>("actor", a.id, (x) => x.path.points[i] && mutate(x.path.points[i]));
  const orbit = p.orbit;
  return h("section", { class: "point-editor" },
    h("div", { class: "row" },
      h("h2", {}, `Waypoint ${i + 1}`),
      h("button", { class: "secondary small", title: "Previous waypoint", disabled: i === 0, onclick: () => selectPoint(i - 1) }, "‹"),
      h("button", { class: "secondary small", title: "Next waypoint", disabled: i === a.path.points.length - 1, onclick: () => selectPoint(i + 1) }, "›"),
      h("button", { class: "secondary small", title: "Close", onclick: () => selectPoint(null) }, "✕"),
    ),
    h("div", { class: "row" },
      h("label", { class: "field" }, `Speed from here (${unit})`, h("input", {
        value: p.speed === undefined ? "" : String(Number(toUnit(p.speed, unit).toFixed(1))),
        placeholder: String(Number(toUnit(inheritedSpeed, unit).toFixed(1))),
        inputmode: "decimal",
        dataset: { key: `p-speed` },
        onchange: (e: Event) => {
          const v = (e.target as HTMLInputElement).value.trim();
          const n = Number(v);
          if (v && !(n > 0)) return toast("Speeds must be more than 0.", true);
          set((q) => (v ? (q.speed = fromUnit(n, unit)) : delete q.speed));
        },
      })),
      h("label", { class: "field" }, "Wait here", timeInput(p.wait, "p-wait", (t) => set((q) => (t > 0 ? (q.wait = t) : delete q.wait)), { optional: true, placeholder: "none" })),
    ),
    h("div", { class: "row" },
      i > 0
        ? h("label", { class: "field" }, "Arrive at (pin)", timeInput(p.arrive, "p-arrive", (t) => set((q) => (Number.isNaN(t) ? delete q.arrive : (q.arrive = t))), {
            optional: true,
            placeholder: arrival !== undefined ? fmt(arrival) : "",
          }))
        : h("span", {}),
      h("label", { class: "field" }, `Altitude (ft above sea level)`, h("input", {
        value: p.alt === undefined ? "" : String(Math.round(p.alt * FEET)),
        placeholder: inheritedAlt === undefined ? (air ? "unknown" : "ground") : String(Math.round(inheritedAlt * FEET)),
        inputmode: "numeric",
        dataset: { key: "p-alt" },
        onchange: (e: Event) => {
          const v = (e.target as HTMLInputElement).value.trim();
          if (v && !Number.isFinite(Number(v))) return toast("Enter the altitude in feet.", true);
          set((q) => (v ? (q.alt = Number(v) / FEET) : delete q.alt));
        },
      })),
    ),
    i > 0 ? h("p", { class: "muted" }, "Pin an arrival time and the Legs since the last pinned waypoint get the speed it takes. Clear it to go back to the set speed.") : null,
    h("label", { class: "radio" }, h("input", {
      type: "checkbox",
      checked: !!orbit,
      dataset: { key: "p-orbit" },
      onchange: (e: Event) => set((q) => {
        if ((e.target as HTMLInputElement).checked) q.orbit = { radius: air ? 500 : 100, duration: 120, direction: "clockwise" };
        else delete q.orbit;
      }),
    }), h("span", {}, "Orbit this waypoint, then carry on")),
    orbit
      ? h("div", { class: "row" },
          h("label", { class: "field" }, "Radius (m)", h("input", {
            value: String(Math.round(orbit.radius)),
            inputmode: "numeric",
            dataset: { key: "p-radius" },
            onchange: (e: Event) => {
              const n = Number((e.target as HTMLInputElement).value);
              if (!(n > 0)) return toast("The radius must be more than 0.", true);
              set((q) => q.orbit && (q.orbit.radius = n));
            },
          })),
          h("label", { class: "field" }, "For", timeInput(orbit.duration, "p-duration", (t) => set((q) => q.orbit && t > 0 && (q.orbit.duration = t)))),
          h("label", { class: "field" }, "Direction", h("select", {
            dataset: { key: "p-direction" },
            onchange: (e: Event) => set((q) => q.orbit && (q.orbit.direction = (e.target as HTMLSelectElement).value as DraftOrbit["direction"])),
          }, h("option", { value: "clockwise", selected: orbit.direction === "clockwise" }, "Clockwise"), h("option", { value: "counterclockwise", selected: orbit.direction === "counterclockwise" }, "Anticlockwise"))),
        )
      : null,
    h("button", {
      class: "secondary danger",
      onclick: () => {
        selectedPoint = null;
        deletePoint(a.id, i);
      },
    }, "Delete waypoint"),
  );
}

/** Seconds behind `leader` for `metres` of spacing at its starting speed. */
function defaultDelay(leader: DraftActor, metres: number): number {
  const speed = plans.get(leader.id)?.legSpeeds[0] ?? leader.path.speed;
  return Math.max(1, Math.round((metres / speed) * 10) / 10);
}

/** Add Followers behind an Actor: a convoy or a flight. */
function convoyTool(a: DraftActor): HTMLElement {
  const air = parseCotType(a.type)?.dimension === "A";
  const count = h("input", { value: "3", inputmode: "numeric", "aria-label": "How many", dataset: { key: "convoy-count" } });
  const spacing = h("input", { value: air ? "500" : "50", inputmode: "numeric", "aria-label": "Metres apart", dataset: { key: "convoy-spacing" } });
  return h("section", {}, h("h2", {}, air ? "Flight" : "Convoy"),
    h("p", { class: "muted" }, `Add Actors that follow ${a.callsign}'s Path, spaced out behind it. Moving ${a.callsign}'s Path moves them all.`),
    h("div", { class: "row" },
      h("label", { class: "field" }, "How many", count),
      h("label", { class: "field" }, "Metres apart", spacing),
    ),
    h("button", {
      class: "secondary",
      onclick: () => {
        const n = Math.round(Number(count.value));
        const gap = Number(spacing.value);
        if (!(n >= 1 && n <= 50) || !(gap > 0)) return toast("Add between 1 and 50, more than 0 m apart.", true);
        const existing = draft.actors.filter((x) => x.follow?.actor === a.id).length;
        const m = /^(.*?)(\d+)$/.exec(a.callsign);
        const [stem, first] = m ? [m[1], Number(m[2])] : [`${a.callsign}-`, 1];
        const callsigns = new Set([...draft.actors, ...draft.markers].map((x) => x.callsign));
        const added: string[] = [];
        change((d) => {
          let k = first;
          for (let j = 1; j <= n; j++) {
            do k++;
            while (callsigns.has(`${stem}${k}`));
            const callsign = `${stem}${k}`;
            callsigns.add(callsign);
            const id = uniqueId(callsign, allIds(d));
            d.actors.push({
              id,
              callsign,
              type: a.type,
              appear: 0,
              ...(a.side ? { side: a.side } : {}),
              ...(a.team ? { team: { ...a.team } } : {}),
              follow: { actor: a.id, delay: defaultDelay(a, gap * (existing + j)) },
              path: { speed: a.path.speed, end: a.path.end, points: [] },
            });
            added.push(callsign);
          }
        });
        toast(`Added ${added.join(", ")} behind ${a.callsign}.`);
      },
    }, `Add ${air ? "aircraft" : "vehicles"}`),
  );
}

function actionsSection(kind: "actor", id: string): HTMLElement {
  const followers = draft.actors.filter((x) => x.follow?.actor === id);
  return h("section", {}, h("div", { class: "row" },
    h("button", { class: "secondary", onclick: () => duplicate(kind, id) }, "Duplicate"),
    h("button", {
      class: "secondary danger",
      onclick: () => {
        if (followers.length && !confirm(`${followers.map((f) => f.callsign).join(", ")} follow${followers.length === 1 ? "s" : ""} this Actor. Delete ${followers.length === 1 ? "it" : "them"} too?`)) return;
        change((d) => (d.actors = d.actors.filter((x) => x.id !== id && x.follow?.actor !== id)));
      },
    }, "Delete Actor"),
  ));
}

/** When an Actor first reaches each waypoint of its Path, in seconds into the Run. */
function arrivalTimes(id: string): number[] {
  const actor = previewActor(id);
  const plan = plans.get(id);
  if (!actor || !plan) return [];
  const times: number[] = [actor.appear];
  const last = actor.path.points.length - 1;
  let reached = 0;
  for (const s of plan.stretches) {
    if (s.kind !== "drive") continue;
    if (reached >= last) break;
    reached = s.point + 1;
    times[reached] = actor.appear + s.end;
  }
  // Waypoints at the same spot as the one before get its time.
  for (let i = 1; i <= last; i++) if (times[i] === undefined) times[i] = times[i - 1];
  return times;
}

function markerEditor(m: DraftMarker): Child[] {
  return [
    h("section", {}, h("h2", {}, "Marker"), ...identityFields("marker", m)),
    h("section", {}, h("h2", {}, "Timing"),
      h("div", { class: "row" },
        h("label", { class: "field" }, "Appears at", timeInput(m.at, "at", (t) => changeItem<DraftMarker>("marker", m.id, (x) => (x.at = Math.max(0, t))))),
        h("label", { class: "field" }, "Removed at", timeInput(m.until, "until", (t) => changeItem<DraftMarker>("marker", m.id, (x) => {
          if (Number.isNaN(t)) delete x.until;
          else x.until = t;
        }), { optional: true, placeholder: "stays" })),
      ),
      h("p", { class: "muted" }, `At ${m.lat.toFixed(5)}, ${m.lon.toFixed(5)}. Drag it on the map to move it.`),
    ),
    h("section", {}, h("div", { class: "row" },
      h("button", { class: "secondary", onclick: () => duplicate("marker", m.id) }, "Duplicate"),
      h("button", { class: "secondary danger", onclick: () => change((d) => (d.markers = d.markers.filter((x) => x.id !== m.id))) }, "Delete marker"),
    )),
  ];
}

function cueEditor(id: string): Child[] {
  const c = draft.cues.find((x) => x.id === id)!;
  return [
    h("section", {}, h("h2", {}, "Cue"),
      h("label", { class: "field" }, "Name", h("input", {
        value: c.name,
        dataset: { key: "cue-name" },
        onchange: (e: Event) => change((d) => (d.cues.find((x) => x.id === id)!.name = (e.target as HTMLInputElement).value.trim())),
      })),
      h("label", { class: "field" }, "At", timeInput(c.at, "cue-at", (t) => change((d) => (d.cues.find((x) => x.id === id)!.at = Math.max(0, t))))),
      h("button", { class: "secondary danger", onclick: () => change((d) => (d.cues = d.cues.filter((x) => x.id !== id))) }, "Delete Cue"),
    ),
  ];
}

function duplicate(kind: "actor" | "marker", id: string) {
  const original = kind === "actor" ? actorById(id) : markerById(id);
  if (!original) return;
  const copy = structuredClone(original);
  copy.callsign = `${original.callsign} COPY`;
  copy.id = uniqueId(copy.callsign, allIds(draft));
  // A little to the north-east, so the copy can be seen.
  const shift = (p: LatLon) => {
    p.lat += 0.0005;
    p.lon += 0.0005;
  };
  if (kind === "actor") (copy as DraftActor).path.points.forEach(shift);
  else shift(copy as DraftMarker);
  change((d) => (kind === "actor" ? d.actors.push(copy as DraftActor) : d.markers.push(copy as DraftMarker)));
  select({ kind, id: copy.id });
}

// ---- Symbol picker ------------------------------------------------------------

const RECENT_KEY = "taktraining.builder.recent-symbols";
const VIEW_KEY = "taktraining.builder.symbol-view";
const recentSymbols = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
};

let pickHandler: ((type: string) => void) | null = null;
let pickAffiliation: Affiliation = "f";

function openSymbolPicker(opts: { title: string; current: string }, onPick: (type: string) => void) {
  pickHandler = onPick;
  pickAffiliation = (AFFILIATIONS.find((a) => a.code === affiliationOf(opts.current))?.code ?? "f") as Affiliation;
  $("symbol-title").textContent = opts.title;
  $("symbol-affiliation").replaceChildren(affiliationControl(pickAffiliation, (a) => {
    pickAffiliation = a;
    renderSymbolResults();
  }));
  const dim = $<HTMLSelectElement>("symbol-dimension");
  const psCount = PUBLIC_SAFETY.reduce((n, g) => n + g.entries.length, 0);
  dim.replaceChildren(
    h("option", { value: "pinned" }, "Most used and recent"),
    h("optgroup", { label: "Public safety" },
      h("option", { value: "ps" }, `All public safety (${psCount})`),
      ...PUBLIC_SAFETY.map((g) => h("option", { value: `ps:${g.id}` }, `${g.name} (${g.entries.length})`)),
    ),
    h("optgroup", { label: "Every 2525C symbol, by kind" },
      ...Object.entries(DIMENSIONS).map(([code, name]) => h("option", { value: code }, `${name} (${CATALOGUE.filter((s) => s.dimension === code).length})`)),
    ),
    h("option", { value: "atak" }, "ATAK markers"),
  );
  const lastView = localStorage.getItem(VIEW_KEY);
  dim.value = lastView && [...dim.querySelectorAll("option")].some((o) => o.value === lastView) ? lastView : "pinned";
  $<HTMLInputElement>("symbol-search").value = "";
  $<HTMLInputElement>("symbol-raw").value = "";
  renderSymbolResults();
  $<HTMLDialogElement>("symbol-dialog").showModal();
  $("symbol-search").focus();
}

function pick(type: string) {
  const recent = [type.replace(/^a-[a-z]-/, "a-?-"), ...recentSymbols().filter((t) => t !== type.replace(/^a-[a-z]-/, "a-?-"))].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  $<HTMLDialogElement>("symbol-dialog").close();
  pickHandler?.(type);
  pickHandler = null;
}

function renderSymbolResults() {
  const query = $<HTMLInputElement>("symbol-search").value;
  const dim = $<HTMLSelectElement>("symbol-dimension").value;
  const button = (type: string, name: string, detail: string) =>
    h("li", {}, h("button", { type: "button", onclick: () => pick(type), title: type }, iconImage(type, 28), h("span", {}, name, h("small", {}, detail))));
  const entry = (s: SymbolEntry) => button(cotType(pickAffiliation, s.dimension, s.fn), s.name, [DIMENSIONS[s.dimension], s.parents].filter(Boolean).join(" › "));
  // A public safety entry: its everyday name, with the 2525C name underneath.
  const psEntry = (x: { dimension: string; fn: string; label: string }) => {
    const s = CATALOGUE.find((c) => c.dimension === x.dimension && c.fn === x.fn);
    return button(cotType(pickAffiliation, x.dimension, x.fn), x.label, `${DIMENSIONS[x.dimension]} · 2525C ${s?.name ?? x.fn}`);
  };
  const items: HTMLElement[] = [];
  if (query.trim()) {
    const ps = searchPublicSafety(query);
    if (ps.length) {
      items.push(h("li", { class: "group" }, "Public safety"));
      items.push(...ps.map(({ entry: x }) => psEntry(x)));
    }
    if (NOT_YET.test(query)) {
      items.push(h("li", { class: "group note" }, "Fire, EOC, triage, incident and federal agency symbols aren't here yet: TAK Clients don't draw them from a CoT type, so they'll come with iconset support."));
    }
    const found = searchSymbols(query, 120);
    if (ps.length && found.length) items.push(h("li", { class: "group" }, "Every 2525C symbol"));
    items.push(...found.map(entry));
    const markers = ATAK_MARKERS.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));
    items.push(...markers.map((m) => button(m.type, m.name, "ATAK marker")));
    if (!items.length) items.push(h("li", { class: "group" }, "Nothing matches. Try another word, or browse by kind."));
  } else if (dim === "pinned") {
    const recent = recentSymbols();
    if (recent.length) {
      items.push(h("li", { class: "group" }, "Recent"));
      for (const r of recent) {
        if (r.startsWith("a-?-")) {
          const p = parseCotType(r.replace("a-?-", "a-f-"));
          const s = p && CATALOGUE.find((x) => x.dimension === p.dimension && x.fn === p.fn);
          if (s) items.push(entry(s));
        } else {
          const m = ATAK_MARKERS.find((x) => x.type === r);
          items.push(button(r, m?.name ?? r, m ? "ATAK marker" : "CoT type"));
        }
      }
    }
    items.push(h("li", { class: "group" }, "Most used"));
    for (const [d, fn] of PINNED) {
      const s = CATALOGUE.find((x) => x.dimension === d && x.fn === fn);
      if (s) items.push(entry(s));
    }
  } else if (dim === "ps" || dim.startsWith("ps:")) {
    for (const g of PUBLIC_SAFETY.filter((g) => dim === "ps" || dim === `ps:${g.id}`)) {
      items.push(h("li", { class: "group" }, g.name));
      items.push(...g.entries.map(psEntry));
    }
    items.push(h("li", { class: "group note" }, "Fire, EOC, triage, incident and federal agency symbols will come with iconset support: TAK Clients don't draw them from a CoT type."));
  } else if (dim === "atak") {
    items.push(...ATAK_MARKERS.map((m) => button(m.type, m.name, m.type)));
  } else {
    items.push(...CATALOGUE.filter((s) => s.dimension === dim).map(entry));
  }
  $("symbol-results").replaceChildren(...items);
}

$("symbol-search").addEventListener("input", renderSymbolResults);
$("symbol-dimension").addEventListener("change", () => {
  localStorage.setItem(VIEW_KEY, $<HTMLSelectElement>("symbol-dimension").value);
  $<HTMLInputElement>("symbol-search").value = "";
  renderSymbolResults();
});
$("symbol-raw").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const v = (e.target as HTMLInputElement).value.trim();
  if (!/^[a-z](-[A-Za-z0-9]+)*$/.test(v)) return toast("A CoT type looks like a-f-G-U-C.", true);
  pick(v);
});

// ---- Map ----------------------------------------------------------------------

const map = L.map("map", { zoomControl: true, attributionControl: true, doubleClickZoom: false }).setView([27.95, -82.46], 13);
let tiles: L.TileLayer | undefined;
function applyTiles() {
  tiles?.remove();
  tiles = L.tileLayer(settings.tileUrl || OSM_TILES, { maxZoom: 20, maxNativeZoom: 19, attribution: settings.tileAttribution || "" }).addTo(map);
}
applyTiles();
const pathsLayer = L.layerGroup().addTo(map);
const handlesLayer = L.layerGroup().addTo(map);
const itemsLayer = L.layerGroup().addTo(map);
let actorMarkers = new Map<string, L.Marker>();
let markerMarkers = new Map<string, L.Marker>();

const latLon = (ll: L.LatLng): LatLon => ({ lat: ll.lat, lon: ll.lng });

function symbolIcon(type: string, classes = "") {
  const icon = iconFor(type, 24);
  return L.divIcon({
    html: icon.svg,
    className: `symbol-icon ${classes}`,
    iconSize: [icon.width, icon.height],
    iconAnchor: [icon.anchor.x, icon.anchor.y],
  });
}

function label(marker: L.Marker, text: string) {
  marker.bindTooltip(text, { permanent: true, direction: "right", offset: [12, 0], className: "map-label" });
}

function renderMap() {
  pathsLayer.clearLayers();
  handlesLayer.clearLayers();
  itemsLayer.clearLayers();
  actorMarkers = new Map();
  markerMarkers = new Map();

  for (const a of draft.actors) {
    const selected = selection?.kind === "actor" && selection.id === a.id;
    const faded = !shownBySide(a);
    const pts: L.LatLngTuple[] = a.path.points.map((p) => [p.lat, p.lon]);
    if (a.path.end === "loop" && pts.length > 1) pts.push(pts[0]);
    if (pts.length > 1) {
      const line = L.polyline(pts, {
        color: itemColor(a),
        weight: selected ? 5 : 3,
        opacity: faded ? 0.25 : selected ? 1 : 0.8,
        bubblingMouseEvents: false,
      }).addTo(pathsLayer);
      line.on("click", (e: L.LeafletMouseEvent) => {
        if (tool === "tap" && selected) return appendPoint(latLon(e.latlng));
        if (tool !== "select") return;
        if (!selected) return select({ kind: "actor", id: a.id });
        insertPoint(a, latLon(e.latlng));
      });
    }
    for (const q of a.path.points) {
      if (!q.orbit) continue;
      L.circle([q.lat, q.lon], {
        radius: q.orbit.radius,
        color: itemColor(a),
        weight: 2,
        dashArray: "6 6",
        fill: false,
        opacity: faded ? 0.25 : 0.8,
        interactive: false,
      }).addTo(pathsLayer);
    }
    if (selected) drawHandles(a);

    const start = startOf(a.id);
    const m = L.marker([start?.lat ?? 0, start?.lon ?? 0], {
      icon: symbolIcon(a.type, selected ? "selected" : ""),
      keyboard: false,
      bubblingMouseEvents: false,
    });
    m.on("click", () => tool === "select" && select({ kind: "actor", id: a.id }));
    label(m, a.callsign);
    if (start) m.addTo(itemsLayer);
    actorMarkers.set(a.id, m);
  }

  for (const mk of draft.markers) {
    const selected = selection?.kind === "marker" && selection.id === mk.id;
    const m = L.marker([mk.lat, mk.lon], {
      icon: symbolIcon(mk.type, selected ? "selected" : ""),
      draggable: tool === "select",
      keyboard: false,
      bubblingMouseEvents: false,
    }).addTo(itemsLayer);
    label(m, mk.callsign);
    m.on("click", () => tool === "select" && select({ kind: "marker", id: mk.id }));
    m.on("dragend", () => changeItem<DraftMarker>("marker", mk.id, (x) => Object.assign(x, latLon(m.getLatLng()))));
    markerMarkers.set(mk.id, m);
  }

  if (draft.placement === "relocatable" && draft.anchor) {
    const anchor = L.marker([draft.anchor.lat, draft.anchor.lon], {
      icon: L.divIcon({ html: "⌖", className: "anchor-icon", iconSize: [26, 26], iconAnchor: [13, 13] }),
      draggable: true,
      title: "Design Anchor",
      zIndexOffset: 1000,
    }).addTo(handlesLayer);
    anchor.on("dragend", () => change((d) => (d.anchor = latLon(anchor.getLatLng()))));
  }
  updatePlayhead();
}

/** Draggable waypoints for the selected Actor. */
function drawHandles(a: DraftActor) {
  const line = L.polyline([], { color: "#fff", weight: 1, dashArray: "4 4", interactive: false }).addTo(handlesLayer);
  a.path.points.forEach((p, i) => {
    const handle = L.marker([p.lat, p.lon], {
      icon: L.divIcon({
        html: String(i + 1),
        className: `waypoint${i === 0 ? " first" : ""}${p.wait || p.orbit ? " wait" : ""}${p.arrive !== undefined ? " pinned" : ""}${selectedPoint === i ? " current" : ""}`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }),
      draggable: true,
      keyboard: false,
      zIndexOffset: 500,
      title: `Waypoint ${i + 1}${p.wait ? `, waits ${p.wait} s` : ""}. Long-press or right-click to delete.`,
      bubblingMouseEvents: false,
    }).addTo(handlesLayer);
    handle.on("drag", () => {
      const pts = a.path.points.map((q, j) => (j === i ? handle.getLatLng() : L.latLng(q.lat, q.lon)));
      line.setLatLngs(pts);
    });
    handle.on("dragend", () => changeItem<DraftActor>("actor", a.id, (x) => Object.assign(x.path.points[i], latLon(handle.getLatLng()))));
    handle.on("contextmenu", () => deletePoint(a.id, i));
    handle.on("click", () => {
      if (Date.now() < ignoreMapClickUntil) return;
      selectPoint(i);
      showTab("selected");
    });
    // Long-press to delete, on touch screens.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const el = handle.getElement();
    if (el) {
      el.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch" || e.pointerType === "pen") timer = setTimeout(() => deletePoint(a.id, i), 650);
      });
      for (const ev of ["pointerup", "pointercancel"]) el.addEventListener(ev, () => clearTimeout(timer));
    }
    handle.on("dragstart", () => clearTimeout(timer));
  });
}

/** A long-press ends with the finger lifting, which mustn't count as a tap on the map. */
let ignoreMapClickUntil = 0;

function deletePoint(actorId: string, i: number) {
  ignoreMapClickUntil = Date.now() + 800;
  if (selectedPoint !== null && selectedPoint >= i) selectedPoint = selectedPoint === i ? null : selectedPoint - 1;
  changeItem<DraftActor>("actor", actorId, (x) => x.path.points.splice(i, 1));
  toast(`Waypoint ${i + 1} deleted. Undo brings it back.`);
}

function appendPoint(p: LatLon) {
  const a = selectedActor();
  if (!a) return toast("Select an Actor first.", true);
  const air = parseCotType(a.type)?.dimension === "A";
  changeItem<DraftActor>("actor", a.id, (x) => x.path.points.push(air && !x.path.points.length ? { ...p, alt: 305 } : { ...p }));
}

/** Add a waypoint where the selected Actor's Path was tapped. */
function insertPoint(a: DraftActor, p: LatLon) {
  let best = { index: -1, distance: Infinity, point: p };
  for (let i = 0; i < a.path.points.length - 1; i++) {
    const c = closestOnSegment(p, a.path.points[i], a.path.points[i + 1]);
    if (c.distance < best.distance) best = { index: i, distance: c.distance, point: c.point };
  }
  if (best.index < 0) return;
  changeItem<DraftActor>("actor", a.id, (x) => x.path.points.splice(best.index + 1, 0, { ...best.point }));
}

map.on("click", (e: L.LeafletMouseEvent) => {
  if (Date.now() < ignoreMapClickUntil) return;
  const p = latLon(e.latlng);
  if (tool === "tap") return appendPoint(p);
  if (tool === "marker") return addMarkerAt(p);
  if (tool === "anchor") {
    change((d) => (d.anchor = p));
    return setTool("select");
  }
  if (selection) select(null, { showEditor: false });
});

/** Move the Actors' symbols to where they are at the playhead. */
function updatePlayhead() {
  const shown = preview ? snapshotAt(preview, playhead, undefined) : { actors: [], markers: [] };
  for (const a of draft.actors) {
    const m = actorMarkers.get(a.id);
    const first = startOf(a.id);
    if (!m || !first) continue;
    const at = shown.actors.find((x) => x.id === a.id);
    const selected = selection?.kind === "actor" && selection.id === a.id;
    const state = !at ? "ghost" : at.stale ? "stale" : "";
    m.setLatLng(at ? [at.position.lat, at.position.lon] : [first.lat, first.lon]);
    const el = m.getElement();
    if (el) el.className = el.className.replace(/\b(ghost|stale|selected)\b/g, "").trim() + ` ${state} ${selected ? "selected" : ""}`;
  }
  for (const mk of draft.markers) {
    const el = markerMarkers.get(mk.id)?.getElement();
    if (el) el.classList.toggle("ghost", !shown.markers.some((x) => x.id === mk.id));
  }
  const total = duration();
  $("clock").textContent = `${fmt(playhead)} / ${fmt(total)}`;
  positionPlayhead();
}

function fitDraft() {
  const pts: L.LatLngTuple[] = [
    ...draft.actors.flatMap((a) => a.path.points.map((p) => [p.lat, p.lon] as L.LatLngTuple)),
    ...draft.markers.map((m) => [m.lat, m.lon] as L.LatLngTuple),
  ];
  if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17 });
}

function centreOfDraft(): LatLon | null {
  const pts = [...draft.actors.flatMap((a) => a.path.points), ...draft.markers];
  if (!pts.length) return null;
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length };
}

// ---- Tools and freehand drawing -------------------------------------------------

function setTool(t: Tool) {
  if ((t === "draw" || t === "tap") && !selectedActor()) {
    toast("Select an Actor first, or add one.", true);
    t = "select";
  }
  const follower = selectedActor()?.follow;
  if ((t === "draw" || t === "tap") && follower) {
    toast(`This Actor follows ${actorById(follower.actor)?.callsign ?? "another"}'s Path. Change "Moves" to give it its own.`, true);
    t = "select";
  }
  tool = t;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".map-tools button")) b.setAttribute("aria-pressed", String(b.dataset.tool === t));
  $("draw-overlay").hidden = t !== "draw";
  map.getContainer().style.cursor = t === "tap" || t === "marker" || t === "anchor" ? "crosshair" : "";
  renderEditor();
  renderHint();
  for (const m of markerMarkers.values()) {
    if (t === "select") m.dragging?.enable();
    else m.dragging?.disable();
  }
}

for (const b of document.querySelectorAll<HTMLButtonElement>(".map-tools button")) b.addEventListener("click", () => setTool(b.dataset.tool as Tool));

function renderHint() {
  const a = selectedActor();
  const hints: Partial<Record<Tool, string>> = {
    draw: a?.path.points.length
      ? `Draw to change ${a.callsign}'s Path. Start on one waypoint and end on another to redraw just that part, or start at the end to extend it. Two fingers pan and zoom.`
      : `Draw ${a?.callsign ?? "the Actor"}'s Path with your finger, a stylus or the mouse. Two fingers pan and zoom.`,
    tap: `Tap the map to add waypoints to the end of ${a?.callsign ?? "the Path"}.`,
    marker: "Tap the map to place the marker.",
    anchor: "Tap the map to place the Anchor.",
  };
  let text = hints[tool];
  if (!text && a && !a.path.points.length) text = `${a.callsign} has no Path yet: use Draw or Tap points.`;
  $("hint").textContent = text ?? "";
  $("hint").hidden = !text;
}

function toleranceFor(a: DraftActor) {
  return (parseCotType(a.type)?.dimension === "A" ? 50 : 5) * detail;
}

const overlay = $("draw-overlay");
const pointers = new Map<number, { x: number; y: number }>();
let stroke: L.LatLng[] | null = null;
let strokeLine: L.Polyline | null = null;
let gesture: { mid: { x: number; y: number }; dist: number; zoom: number } | null = null;

const containerPoint = (e: PointerEvent) => {
  const r = map.getContainer().getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

function twoFingers() {
  const [a, b] = [...pointers.values()];
  return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
}

overlay.addEventListener("pointerdown", (e) => {
  overlay.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, containerPoint(e));
  if (pointers.size === 1) {
    stroke = [map.containerPointToLatLng(L.point(containerPoint(e).x, containerPoint(e).y))];
    strokeLine = L.polyline(stroke, { color: "#fff", weight: 3, dashArray: "2 6", interactive: false }).addTo(map);
  } else if (pointers.size === 2) {
    // A second finger: this is a pan or zoom, not a stroke.
    stroke = null;
    strokeLine?.remove();
    const g = twoFingers();
    gesture = { ...g, zoom: map.getZoom() };
  }
});

overlay.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = containerPoint(e);
  const before = pointers.get(e.pointerId)!;
  pointers.set(e.pointerId, p);
  if (stroke && pointers.size === 1) {
    if (Math.hypot(p.x - before.x, p.y - before.y) < 1) return;
    stroke.push(map.containerPointToLatLng(L.point(p.x, p.y)));
    strokeLine?.setLatLngs(stroke);
  } else if (gesture && pointers.size === 2) {
    const g = twoFingers();
    map.panBy([gesture.mid.x - g.mid.x, gesture.mid.y - g.mid.y], { animate: false });
    const zoom = gesture.zoom + Math.log2(g.dist / gesture.dist);
    if (Math.abs(zoom - map.getZoom()) > 0.05) map.setZoomAround(L.point(g.mid.x, g.mid.y), zoom, { animate: false });
    gesture.mid = g.mid;
  }
});

function endPointer(e: PointerEvent) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size < 2) gesture = null;
  if (stroke && pointers.size === 0) {
    const points = stroke.map(latLon);
    stroke = null;
    strokeLine?.remove();
    strokeLine = null;
    if (points.length > 1) applyStroke(points);
  }
}
overlay.addEventListener("pointerup", endPointer);
overlay.addEventListener("pointercancel", (e) => {
  stroke = null;
  strokeLine?.remove();
  endPointer(e);
});
overlay.addEventListener("wheel", (e) => {
  e.preventDefault();
  const p = map.mouseEventToContainerPoint(e as unknown as MouseEvent);
  map.setZoomAround(p, map.getZoom() + (e.deltaY < 0 ? 0.5 : -0.5));
}, { passive: false });

/** Turn a stroke into waypoints: a new Path, an extension, or a redrawn part. */
function applyStroke(raw: LatLon[]) {
  const a = selectedActor();
  if (!a) return setTool("select");
  const drawn: DraftPoint[] = simplify(raw, toleranceFor(a)).map((p) => ({ lat: p.lat, lon: p.lon }));
  const pts = a.path.points;
  const near = (p: LatLon) => {
    const at = map.latLngToContainerPoint([p.lat, p.lon]);
    let best = -1;
    let bestDist = 28; // pixels: about a fingertip
    pts.forEach((q, i) => {
      const d = at.distanceTo(map.latLngToContainerPoint([q.lat, q.lon]));
      if (d < bestDist) {
        best = i;
        bestDist = d;
      }
    });
    return best;
  };
  const from = near(drawn[0]);
  const to = near(drawn.at(-1)!);

  let next: DraftPoint[];
  let message: string;
  if (!pts.length) {
    if (parseCotType(a.type)?.dimension === "A") drawn[0].alt = 305; // 1,000 ft
    next = drawn;
    message = `${a.callsign}'s Path has ${drawn.length} waypoints. Set its speed, or drag waypoints to adjust.`;
  } else if (from >= 0 && to >= 0 && from !== to) {
    // Redraw the part between two waypoints, keeping both.
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const middle = (from < to ? drawn : [...drawn].reverse()).slice(1, -1);
    next = [...pts.slice(0, lo + 1), ...middle, ...pts.slice(hi)];
    message = `Redrew ${a.callsign}'s Path between waypoints ${lo + 1} and ${hi + 1}.`;
  } else if (from === pts.length - 1) {
    next = [...pts, ...drawn.slice(1)];
    message = `Extended ${a.callsign}'s Path.`;
  } else if (to === 0) {
    next = [...drawn.slice(0, -1), ...pts];
    message = `Extended the start of ${a.callsign}'s Path.`;
  } else {
    if (!confirm(`Replace ${a.callsign}'s whole Path with this one?\n\nTo redraw only part of it, start on one waypoint and end on another.`)) return;
    next = drawn;
    message = `Replaced ${a.callsign}'s Path.`;
  }
  changeItem<DraftActor>("actor", a.id, (x) => (x.path.points = next));
  setTool("select");
  toast(message);
}

// ---- Timeline -------------------------------------------------------------------

const lanes = $("lanes");
const trackWidth = () => $("ruler").clientWidth || 1;
const span = () => Math.max(duration(), playhead, 60) * 1.05;
const xOf = (t: number) => (t / span()) * trackWidth();
const tOf = (x: number) => Math.max(0, (x / trackWidth()) * span());

function renderTimeline() {
  const total = span();
  const steps = [5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
  const step = steps.find((s) => (s / total) * trackWidth() >= 70) ?? 7200;
  const ruler = $("ruler");
  const ticks: HTMLElement[] = [];
  for (let t = 0; t <= total; t += step) ticks.push(h("div", { class: "tick", style: `left:${xOf(t)}px` }, fmt(t)));
  for (const c of draft.cues) {
    const flag = h("div", { class: "cue-flag", style: `left:${xOf(c.at)}px`, title: `Cue: ${c.name} at ${fmt(c.at)}. Drag to move.` }, c.name);
    dragTime(flag, c.at, (t) => (flag.style.left = `${xOf(t)}px`), (t, moved) => {
      if (moved) change((d) => (d.cues.find((x) => x.id === c.id)!.at = t));
      else select({ kind: "cue", id: c.id }, { pan: true });
    });
    ticks.push(flag);
  }
  ruler.replaceChildren(...ticks);

  const rows: HTMLElement[] = [];
  for (const a of draft.actors.filter(shownBySide)) {
    const plan = plans.get(a.id);
    const appear = previewActor(a.id)?.appear ?? a.appear;
    const start = appear;
    const end = plan ? (plan.loops ? total : appear + plan.duration) : appear;
    const width = Math.max(6, xOf(end) - xOf(start));
    const bar = h("div", { class: `bar${plan?.loops ? " loops" : ""}`, style: `left:${xOf(start)}px;width:${width}px`, title: `${a.callsign}: ${fmt(start)} to ${plan?.loops ? "the end (loops)" : fmt(end)}. Drag to change when it appears.` });
    if (plan) {
      for (const s of plan.stretches) {
        if (plan.loops && s.start > plan.duration) break;
        if (s.kind !== "drive") bar.append(h("div", { class: s.kind, style: `left:${xOf(appear + s.start) - xOf(start)}px;width:${Math.max(2, xOf(s.end) - xOf(s.start))}px` }));
        else bar.append(h("div", { class: "arrival", style: `left:${xOf(appear + s.end) - xOf(start)}px` }));
      }
    }
    if (a.follow) bar.classList.add("follower");
    dragTime(bar, appear, (t) => (bar.style.left = `${xOf(t)}px`), (t, moved) => {
      if (moved && a.follow) {
        const leaderAppear = previewActor(a.follow.actor)?.appear ?? 0;
        changeItem<DraftActor>("actor", a.id, (x) => x.follow && (x.follow.delay = Math.max(0, Math.round((t - leaderAppear) * 10) / 10)));
      } else if (moved) changeItem<DraftActor>("actor", a.id, (x) => (x.appear = t));
      else select({ kind: "actor", id: a.id }, { pan: true });
    });
    rows.push(laneRow("actor", a, bar));
  }
  for (const m of draft.markers.filter(shownBySide)) {
    const end = m.until ?? total;
    const bar = h("div", { class: "bar marker", style: `left:${xOf(m.at)}px;width:${Math.max(6, xOf(end) - xOf(m.at))}px`, title: `${m.callsign}: ${fmt(m.at)}${m.until !== undefined ? ` to ${fmt(m.until)}` : ", stays"}. Drag to move; drag the right edge to set when it's removed.` });
    const endEdge = h("div", { class: "edge end" });
    bar.append(endEdge);
    dragTime(bar, m.at, (t) => (bar.style.left = `${xOf(t)}px`), (t, moved) => {
      if (!moved) return select({ kind: "marker", id: m.id }, { pan: true });
      changeItem<DraftMarker>("marker", m.id, (x) => {
        if (x.until !== undefined) x.until += t - x.at;
        x.at = t;
      });
    });
    dragTime(endEdge, end, (t) => (bar.style.width = `${Math.max(6, xOf(t) - xOf(m.at))}px`), (t, moved) => {
      if (moved) changeItem<DraftMarker>("marker", m.id, (x) => (x.until = Math.max(x.at + 1, t)));
    });
    rows.push(laneRow("marker", m, bar));
  }
  if (!rows.length) rows.push(h("div", { class: "lane" }, h("span", { class: "lane-label muted" }, "Nothing yet"), h("div", { class: "track" })));
  $("lane-rows").replaceChildren(...rows);
  renderEventList();
  positionPlayhead();
}

function laneRow(kind: "actor" | "marker", item: DraftActor | DraftMarker, bar: HTMLElement) {
  const track = h("div", { class: "track" }, bar);
  scrubber(track);
  return h("div", { class: "lane", "aria-selected": String(selection?.kind === kind && selection.id === item.id) },
    h("span", { class: "lane-label", onclick: () => select({ kind, id: item.id }, { pan: true }), title: item.callsign },
      h("span", { class: "side-dot", style: `background:${itemColor(item)}` }), item.callsign),
    track,
  );
}

/** Drag an element along the timeline. `onEnd` gets the new time and whether it moved at all. */
function dragTime(el: HTMLElement, start: number, onMove: (t: number) => void, onEnd: (t: number, moved: boolean) => void) {
  el.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    let t = start;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (Math.abs(dx) > 3) moved = true;
      if (!moved) return;
      t = Math.max(0, Math.round(start + (dx / trackWidth()) * span()));
      onMove(t);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      onEnd(t, moved);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  });
}

/** Press and drag on a track or the ruler to move the playhead. */
function scrubber(track: HTMLElement) {
  track.addEventListener("pointerdown", (e) => {
    if (e.target !== track) return;
    track.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => setPlayhead(tOf(ev.clientX - track.getBoundingClientRect().left));
    at(e);
    const move = (ev: PointerEvent) => at(ev);
    const up = () => {
      track.removeEventListener("pointermove", move);
      track.removeEventListener("pointerup", up);
    };
    track.addEventListener("pointermove", move);
    track.addEventListener("pointerup", up);
  });
}
scrubber($("ruler"));

function positionPlayhead() {
  const ph = $("playhead");
  ph.style.left = `calc(var(--label-w) + ${xOf(playhead)}px)`;
  ph.style.height = `${lanes.scrollHeight}px`;
}

function setPlayhead(t: number) {
  playhead = Math.max(0, t);
  updatePlayhead();
}

function renderEventList() {
  type Ev = { t: number; text: string; sel: Selection };
  const events: Ev[] = [];
  for (const a of draft.actors.filter(shownBySide)) {
    const plan = plans.get(a.id);
    const sel = { kind: "actor" as const, id: a.id };
    const appear = previewActor(a.id)?.appear ?? a.appear;
    events.push({ t: appear, text: `${a.callsign} appears${a.follow ? `, following ${actorById(a.follow.actor)?.callsign ?? "?"}` : ""}`, sel });
    if (!plan) continue;
    const arrivals = arrivalTimes(a.id);
    arrivals.forEach((t, i) => i > 0 && events.push({ t, text: `${a.callsign} reaches waypoint ${i + 1}`, sel }));
    for (const s of plan.stretches) {
      if (plan.loops && s.start >= plan.duration) break;
      if (s.kind === "wait") events.push({ t: appear + s.start, text: `${a.callsign} waits ${Math.round(s.end - s.start)} s at waypoint ${s.point + 1}`, sel });
      if (s.kind === "orbit") events.push({ t: appear + s.start, text: `${a.callsign} orbits waypoint ${s.point + 1} for ${fmt(s.end - s.start)}`, sel });
    }
    const end = appear + plan.duration;
    const what: Record<PathEnd, string> = {
      hold: "finishes and stays", disappear: "finishes and disappears", stale: "finishes and goes stale",
      loop: "completes a lap and goes round again", reverse: "is back at the start",
    };
    if (a.path.points.length > 1) events.push({ t: end, text: `${a.callsign} ${what[a.path.end]}`, sel });
  }
  for (const m of draft.markers.filter(shownBySide)) {
    const sel = { kind: "marker" as const, id: m.id };
    events.push({ t: m.at, text: `${m.callsign} appears`, sel });
    if (m.until !== undefined) events.push({ t: m.until, text: `${m.callsign} is removed`, sel });
  }
  for (const c of draft.cues) events.push({ t: c.at, text: `Cue: ${c.name}`, sel: { kind: "cue", id: c.id } });
  events.sort((x, y) => x.t - y.t);
  $("event-list").replaceChildren(
    ...events.map((ev) =>
      h("li", { onclick: () => { setPlayhead(ev.t); select(ev.sel); } }, h("time", {}, fmt(ev.t)), h("span", {}, ev.text)),
    ),
  );
}

for (const r of document.querySelectorAll<HTMLInputElement>('input[name="tl-view"]')) {
  r.addEventListener("change", () => {
    $("lanes").hidden = r.value !== "lanes";
    $("event-list").hidden = r.value !== "list";
  });
}
window.addEventListener("resize", () => renderTimeline());

let lastFrame = 0;
function frame(now: number) {
  if (!playing) return;
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;
  const speed = Number($<HTMLSelectElement>("play-speed").value);
  const total = duration();
  setPlayhead(Math.min(total, playhead + dt * speed));
  if (playhead >= total) return stopPlaying();
  requestAnimationFrame(frame);
}
function togglePlay() {
  if (playing) return stopPlaying();
  if (playhead >= duration()) setPlayhead(0);
  playing = true;
  $("play").textContent = "❚❚";
  $("play").setAttribute("aria-label", "Pause preview");
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}
function stopPlaying() {
  playing = false;
  $("play").textContent = "▶";
  $("play").setAttribute("aria-label", "Play preview");
}
$("play").addEventListener("click", togglePlay);

// ---- Issues and export ----------------------------------------------------------

function renderIssues() {
  const errors = issues.filter((i) => i.level === "error").length;
  const count = $("issue-count");
  count.textContent = String(issues.length);
  count.className = `count${errors ? " error" : issues.length ? " warn" : ""}`;
  $("issues").replaceChildren(
    ...(issues.length
      ? issues.map((i) =>
          h("li", {
            class: i.level,
            onclick: () => {
              if (!i.itemId) return;
              const kind = actorById(i.itemId) ? "actor" : markerById(i.itemId) ? "marker" : "cue";
              $("issues-panel").hidden = true;
              select({ kind, id: i.itemId }, { pan: true });
            },
          }, h("b", {}, i.level === "error" ? "Error: " : "Warning: "), i.message),
        )
      : [h("li", { class: "none" }, "No issues. Ready to export.")]),
  );
}

$("issues-button").addEventListener("click", () => {
  const panel = $("issues-panel");
  panel.hidden = !panel.hidden;
  $("issues-button").setAttribute("aria-expanded", String(!panel.hidden));
});

$("export").addEventListener("click", () => {
  if (issues.some((i) => i.level === "error")) {
    $("issues-panel").hidden = false;
    return toast("Fix the errors before exporting.", true);
  }
  try {
    const folder = folderName(draft);
    const bytes = writeScenarioZip(folder, toYaml(draft));
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
    const a = h("a", { href: url, download: `${folder}.zip` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const warnings = issues.length;
    toast(`Exported ${folder}.zip${warnings ? ` (${warnings} warning${warnings === 1 ? "" : "s"})` : ""}. In the Presenter app, tap Import Scenario (.zip).`);
  } catch (err) {
    toast(`Couldn't export: ${(err as Error).message}`, true);
  }
});

// ---- Opening, drafts, settings ---------------------------------------------------

$("open-zip").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const { scenario } = readScenarioZip(file.name, new Uint8Array(await file.arrayBuffer()));
    loadDraft(fromScenario(scenario, latLon(map.getCenter())));
    toast(`Opened "${scenario.name}". Changes are saved as a draft in this browser.`);
  } catch (err) {
    toast((err as Error).message, true);
  }
});

$("drafts").addEventListener("click", () => {
  const drafts = Object.values(loadDrafts()).sort((a, b) => b.updated - a.updated);
  $("draft-list").replaceChildren(
    ...drafts.map((d) =>
      h("li", {},
        h("span", {}, h("b", {}, d.name || "Untitled"), h("br"), h("small", { class: "muted" }, `${d.actors.length} Actors, ${d.markers.length} markers · ${new Date(d.updated).toLocaleString()}${d.id === draft.id ? " · open now" : ""}`)),
        h("button", { type: "button", class: "secondary small", disabled: d.id === draft.id, onclick: () => { $<HTMLDialogElement>("drafts-dialog").close(); loadDraft(d); } }, "Open"),
        h("button", {
          type: "button",
          class: "secondary small danger",
          onclick: () => {
            if (!confirm(`Delete the draft "${d.name}"? This can't be undone.`)) return;
            deleteDraft(d.id);
            if (d.id === draft.id) loadDraft(newDraft());
            $("drafts").click();
          },
        }, "Delete"),
      ),
    ),
  );
  const dialog = $<HTMLDialogElement>("drafts-dialog");
  if (!dialog.open) dialog.showModal();
});
$("new-draft").addEventListener("click", () => loadDraft(newDraft(), false));
$("sample-draft").addEventListener("click", () => {
  const d = fromScenario(parseScenario(sampleYaml, "sample"), latLon(map.getCenter()));
  loadDraft(d);
});

$("settings").addEventListener("click", () => {
  $<HTMLInputElement>("tile-url").value = settings.tileUrl === OSM_TILES ? "" : settings.tileUrl;
  $<HTMLInputElement>("tile-attribution").value = settings.tileAttribution;
  $<HTMLSelectElement>("unit").value = settings.unit;
  $<HTMLDialogElement>("settings-dialog").showModal();
});
$("save-settings").addEventListener("click", () => {
  const url = $<HTMLInputElement>("tile-url").value.trim();
  if (url && !/^https?:\/\/.*\{z\}.*\{x\}.*\{y\}/.test(url)) {
    toast("A tile URL needs {z}, {x} and {y}, like https://tile.openstreetmap.org/{z}/{x}/{y}.png", true);
    return;
  }
  settings = {
    tileUrl: url || OSM_TILES,
    tileAttribution: $<HTMLInputElement>("tile-attribution").value.trim() || (url ? "" : "© OpenStreetMap contributors"),
    unit: $<HTMLSelectElement>("unit").value as SpeedUnit | "auto",
  };
  saveSettings(settings);
  applyTiles();
  refresh();
});

// ---- Start ----------------------------------------------------------------------

setTool("select");
refresh();
fitDraft();
if (!draft.actors.length && !draft.markers.length) toast("Add an Actor to begin, or open the sample from Drafts.");
