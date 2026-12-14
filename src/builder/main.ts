/** The Scenario Builder: where an Author builds, previews and checks a Scenario, then exports it as a zip. */
import L from "leaflet";
import { bearing, destination, distance, planPath, rectangleCorners, scenarioDuration, type PathPlan } from "../geo.ts";
import {
  ALERT_KINDS, formatOffset, MAX_VIEWS, VIEW_PRESETS, viewSuffix, parseOffset, parseScenario, PATH_ENDS, ROUTE_METHODS, TEAM_COLORS, TEAM_ROLES,
  type AlertKind, type LatLon, type PathEnd, type RouteMethod, type Scenario, type ShapeKind,
} from "../scenario.ts";
import { snapshotAt } from "../snapshot.ts";
import { dataSyncNameFor } from "../datasync.ts";
import { readScenarioZip, writeScenarioZip } from "../zip.ts";
import { nativeBridge } from "../app/bridge.ts";
import { libraryText, saveToLibrary } from "../app/library.ts";
import { offerTestRun } from "../app/test-run.ts";
import sampleYaml from "../../scenarios/convoy-demo/scenario.yaml";
import {
  allIds, folderName, fromScenario, newDraft, randomId, toPreviewScenario, toYaml, uniqueId,
  type Draft, type DraftActor, type DraftAlert, type DraftChat, type DraftMarker, type DraftOrbit, type DraftPoint, type DraftRoute, type DraftShape,
} from "./draft.ts";
import { History } from "./history.ts";
import { NOT_YET, PUBLIC_SAFETY, searchPublicSafety } from "./public-safety.ts";
import { colorForType, iconFor, iconImage } from "./icons.ts";
import { fallbackType, iconAt, ICONS, ICONSET_FILE, iconsetPath, searchIcons, type IconsetIcon } from "../iconset.ts";
import { makeIconsetZip } from "./iconset-png.ts";
import { showNotices } from "../notices-ui.ts";
import { findIssues, type Issue } from "./issues.ts";
import { draftToKml, KML_TYPE } from "./kml.ts";
import { addImported, ImportError, readGeoFile, type Imported, type LinesAs } from "./importer.ts";
import { DEFAULT_ROUTING, RoadError, snapToRoads, type RoadProfile } from "./roads.ts";
import { closestOnSegment, simplify } from "./simplify.ts";
import { AI_MODELS, loadAiSettings, maskKey, saveAiSettings, type AiModel } from "./ai.ts";
import { openWizard, wizardBack, wizardOpen, wizardTakesClick } from "./wizard-ui.ts";
import { initPhone, phoneBack, phoneMode, phonePlayhead, phoneTabShown, phoneToolChanged } from "./phone.ts";
import {
  AFFILIATIONS, ATAK_MARKERS, CATALOGUE, DIMENSIONS, PINNED, affiliationOf, cotType, describeType, findSymbol,
  parseCotType, searchSymbols, withAffiliation, type Affiliation, type SymbolEntry,
} from "./symbols.ts";
import { currentDraftId, deleteDraft, loadDrafts, loadSettings, OSM_TILES, saveDraft, saveSettings } from "./store.ts";
import { FALLBACK_TILES, serviceForUrl, TILE_SERVICES, tilesRefused, tileUrlProblem } from "../tiles.ts";
import { defaultsFor, fromUnit, toUnit, type SpeedUnit } from "./units.ts";

// ---- Small DOM helpers ----------------------------------------------------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
import { h, type Child } from "./dom.ts";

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

type ItemKind = "actor" | "marker" | "route" | "shape" | "alert" | "chat";
type Selection = { kind: ItemKind | "cue"; id: string } | null;
const LISTS = { actor: "actors", marker: "markers", route: "routes", shape: "shapes", alert: "alerts", chat: "chats" } as const;
const ITEM_KINDS = Object.keys(LISTS) as ItemKind[];
type Tool = "select" | "draw" | "tap" | "marker" | "anchor" | "measure";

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
/** The View the "Show" filter picks ("view:<id>"), if it picks one. */
const viewFilter = () => (sideFilter.startsWith("view:") ? sideFilter.slice(5) : undefined);
const inView = (item: { views?: string[] }, view: string) => !item.views?.length || item.views.includes(view);
const shownBySide = (item: { side?: string; views?: string[] }): boolean => {
  const view = viewFilter();
  if (view) return inView(item, view);
  return sideFilter === "all" || (sideFilter === "none" ? !item.side : item.side === sideFilter);
};
/** Whether an alert or Chat Message passes the "Show" filter: by its own Views, or by its Actor's Side. */
const eventShown = (x: { views?: string[] }, actorId: string): boolean => {
  if (viewFilter()) return shownBySide(x);
  const actor = actorById(actorId);
  return !actor || shownBySide(actor);
};
/** The Side a new item gets: the one the "Show" filter picks, if it picks a Side. */
const sideOfAuthor = () => (sideFilter !== "all" && sideFilter !== "none" && !viewFilter() ? { side: sideFilter } : {});

function unitFor(type: string): SpeedUnit {
  return settings.unit === "auto" ? defaultsFor(parseCotType(type)?.dimension).unit : settings.unit;
}

function select(sel: Selection, { showEditor = true, pan = false } = {}) {
  if (sel?.kind !== selection?.kind || sel?.id !== selection?.id) selectedPoint = null;
  selection = sel;
  if (tool !== "select" && !((tool === "draw" || tool === "tap") && pointTarget(sel))) setTool("select");
  if (showEditor && sel) showTab("selected");
  refresh();
  if (pan && sel) {
    const p =
      sel.kind === "actor" ? startOf(sel.id)
      : sel.kind === "marker" ? markerById(sel.id)
      : sel.kind === "route" ? routeById(sel.id)?.points[0]
      : sel.kind === "shape" ? shapeById(sel.id)?.points[0]
      : sel.kind === "alert" ? startOf(draft.alerts.find((x) => x.id === sel.id)?.actor ?? "")
      : sel.kind === "chat" ? startOf(draft.chats.find((x) => x.id === sel.id)?.from ?? "")
      : undefined;
    if (p && !map.getBounds().contains([p.lat, p.lon])) map.panTo([p.lat, p.lon]);
    if (sel.kind === "cue") {
      const cue = draft.cues.find((c) => c.id === sel.id);
      if (cue) setPlayhead(cue.at);
    }
    // Alerts and Chat Messages only show at their time.
    const timedItem = sel.kind === "alert" ? draft.alerts.find((x) => x.id === sel.id) : sel.kind === "chat" ? draft.chats.find((x) => x.id === sel.id) : undefined;
    if (timedItem) setPlayhead(timedItem.at);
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
  renderStartCard();
}

/** The choice shown over an empty map: the wizard, an Actor, or the sample. */
function renderStartCard() {
  const empty = !draft.actors.length && !draft.markers.length && !draft.routes.length && !draft.shapes.length;
  $("start-card").hidden = !empty || wizardOpen() || startCardDismissed === draft.id;
}
let startCardDismissed: string | null = null;

function selectionExists(sel: NonNullable<Selection>) {
  if (sel.kind === "cue") return draft.cues.some((c) => c.id === sel.id);
  return !!findItem(sel.kind, sel.id);
}

function findItem(kind: ItemKind, id: string): { id: string } | undefined {
  return (draft[LISTS[kind]] as { id: string }[]).find((x) => x.id === id);
}

/** Which kind of item has this id. */
function kindOfId(id: string): ItemKind | "cue" | undefined {
  if (draft.cues.some((c) => c.id === id)) return "cue";
  return ITEM_KINDS.find((k) => findItem(k, id));
}

const routeById = (id: string) => draft.routes.find((r) => r.id === id);
const shapeById = (id: string) => draft.shapes.find((x) => x.id === id);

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
  phoneTabShown(name);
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

  renderViews();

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
$("add-view").addEventListener("click", () => {
  if (draft.views.length >= MAX_VIEWS) return toast(`A Scenario can have up to ${MAX_VIEWS} Views.`, true);
  change((d) => {
    const n = d.views.length + 1;
    d.views.push({ id: uniqueId(`view-${n}`, d.views.map((v) => v.id)), name: uniqueViewName(d, `View ${n}`) });
  });
});
$("view-preset").addEventListener("change", (e) => {
  const select = e.target as HTMLSelectElement;
  const preset = VIEW_PRESETS.find((p) => p.name === select.value);
  select.value = "";
  if (!preset) return;
  const tagged = allItems(draft).filter((x) => x.views?.length).length;
  if (draft.views.length && !confirm(`Replace the ${draft.views.length} View${draft.views.length === 1 ? "" : "s"} with ${preset.name}?${tagged ? ` ${tagged} item${tagged === 1 ? "" : "s"} will show in every View again.` : ""}`)) return;
  change((d) => {
    d.views = preset.views.map((v) => ({ ...v }));
    for (const x of allItems(d)) delete x.views;
  });
  toast(`${preset.name} Views added. Untick "Shows in" on an item to keep it out of a View.`);
});

/** Every item that can be shown in Views. */
const allItems = (d: Draft): { views?: string[] }[] => [...d.actors, ...d.markers, ...d.routes, ...d.shapes, ...d.alerts, ...d.chats];

/** `name`, or `name 2`, `name 3`…, so no two Views share a Data Sync name. */
function uniqueViewName(d: Draft, name: string, except?: string): string {
  const taken = new Set(d.views.filter((v) => v.id !== except).map((v) => viewSuffix(v.name).toLowerCase()));
  let out = name;
  for (let n = 2; taken.has(viewSuffix(out).toLowerCase()); n++) out = `${name} ${n}`;
  return out;
}

function renderViews() {
  const preset = $<HTMLSelectElement>("view-preset");
  if (!preset.options.length)
    preset.replaceChildren(h("option", { value: "" }, "a set of Views…"), ...VIEW_PRESETS.map((p) => h("option", { value: p.name }, `${p.name}: ${p.views.map((v) => v.name).join(", ")}`)));
  const count = (id: string) => allItems(draft).filter((x) => x.views?.length && !x.views.includes(id)).length;
  $("views").replaceChildren(
    ...draft.views.map((v) =>
      h("li", {},
        h("input", {
          value: v.name,
          maxlength: "40",
          "aria-label": "View name",
          dataset: { key: `view-${v.id}` },
          onchange: (e: Event) => {
            const name = (e.target as HTMLInputElement).value.trim();
            if (!viewSuffix(name)) {
              (e.target as HTMLInputElement).value = v.name;
              return toast("A View's name needs letters or digits: it ends its Data Sync's name.", true);
            }
            change((d) => (d.views.find((x) => x.id === v.id)!.name = uniqueViewName(d, name, v.id)));
          },
        }),
        h("small", { class: "muted", title: "Items kept out of this View" }, count(v.id) ? `−${count(v.id)}` : ""),
        h("button", {
          class: "secondary small danger",
          title: "Delete this View (its items are kept)",
          "aria-label": `Delete ${v.name}`,
          onclick: () =>
            change((d) => {
              d.views = d.views.filter((x) => x.id !== v.id);
              for (const x of allItems(d)) {
                if (!x.views) continue;
                x.views = x.views.filter((id) => id !== v.id);
                // Down to nothing or everything: the item shows in every View.
                if (!x.views.length || x.views.length === d.views.length) delete x.views;
              }
              if (sideFilter === `view:${v.id}`) sideFilter = "all";
            }),
        }, "✕"),
      ),
    ),
  );
  const base = dataSyncNameFor({ name: draft.name } as Scenario);
  $("views-note").textContent = draft.views.length
    ? `Data Syncs: ${draft.views.map((v) => `${base}-${viewSuffix(v.name)}`).join(", ")}. The Presenter can change the first part.`
    : "No Views: everyone subscribes to the one Data Sync and sees everything.";
  ($("add-view") as HTMLButtonElement).disabled = draft.views.length >= MAX_VIEWS;
}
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
    ...(draft.views.length
      ? [h("optgroup", { label: "What a View shows" }, ...draft.views.map((v) => h("option", { value: `view:${v.id}` }, `${v.name} View`)))]
      : []),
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
      iconImage(item.type, 22, item.icon),
      h("div", {}, h("div", {}, item.callsign || "(no callsign)"), h("div", { class: "meta" }, meta)),
      item.side ? h("span", { class: "side-dot", style: `background:${sideColor(item.side)}`, title: draft.sides.find((s) => s.id === item.side)?.name }) : null,
    );
  const glyphRow = (kind: ItemKind, id: string, glyph: string, color: string, title: string, meta: string, side?: string) =>
    h(
      "li",
      { "aria-selected": String(selection?.kind === kind && selection.id === id), onclick: () => select({ kind, id }, { pan: true }) },
      h("span", { class: "item-glyph", style: `color:${color}` }, glyph),
      h("div", {}, h("div", {}, title), h("div", { class: "meta" }, meta)),
      side ? h("span", { class: "side-dot", style: `background:${sideColor(side)}`, title: draft.sides.find((s) => s.id === side)?.name }) : null,
    );
  const span = (x: { at: number; until?: number }) => `${fmt(x.at)}${x.until !== undefined ? ` to ${fmt(x.until)}` : ""}`;
  const actors = draft.actors.filter(shownBySide);
  const markers = draft.markers.filter(shownBySide);
  const routes = draft.routes.filter(shownBySide);
  const shapes = draft.shapes.filter(shownBySide);
  // Filtering by View, an Alert or Chat Message goes by its own Views; by Side, by its Actor's.
  const alerts = draft.alerts.filter((x) => eventShown(x, x.actor));
  const chats = draft.chats.filter((x) => eventShown(x, x.from));
  const group = (name: string, n: number) => (n ? h("li", { class: "item-group" }, `${name} (${n})`) : null);
  const callsignOf = (id: string) => actorById(id)?.callsign ?? "(deleted Actor)";
  const rest = [
    group("Routes", routes.length),
    ...routes.map((r) => glyphRow("route", r.id, "⤳", r.color, r.name || "(no name)", `${ROUTE_METHOD_NAMES[r.method]} · ${r.points.length} points · ${span(r)}`, r.side)),
    group("Shapes", shapes.length),
    ...shapes.map((x) => glyphRow("shape", x.id, { circle: "◯", rectangle: "▭", polygon: "⬠", line: "╱" }[x.kind], x.color, x.label || SHAPE_NAMES[x.kind], `${SHAPE_NAMES[x.kind]} · ${span(x)}`, x.side)),
    group("Alerts", alerts.length),
    ...alerts.map((x) => glyphRow("alert", x.id, "🚨", "#ff3b30", `${callsignOf(x.actor)}: ${ALERT_NAMES[x.kind]}`, x.until !== undefined ? `${fmt(x.at)}, cancelled ${fmt(x.until)}` : `from ${fmt(x.at)}`)),
    group("Chat Messages", chats.length),
    ...[...chats].sort((x, y) => x.at - y.at).map((x) => glyphRow("chat", x.id, "💬", "#ccc", `${callsignOf(x.from)}: ${x.text || "(empty)"}`, fmt(x.at))),
  ].filter((x): x is HTMLLIElement => !!x);
  $("items").replaceChildren(
    h("li", { class: "item-group" }, `Actors (${actors.length})`),
    ...actors.map((a) => row("actor", a, `${findSymbol(a.type)?.name ?? describeType(a.type)} · ${a.follow
      ? `follows ${actorById(a.follow.actor)?.callsign ?? "?"}, ${fmt(a.follow.delay)} behind`
      : `appears ${fmt(a.appear)} · ${a.path.points.length} waypoint${a.path.points.length === 1 ? "" : "s"}`}`)),
    h("li", { class: "item-group" }, `Markers (${markers.length})`),
    ...markers.map((m) => row("marker", m, `${describeType(m.type)} · ${fmt(m.at)}${m.until !== undefined ? ` to ${fmt(m.until)}` : ""}`)),
    ...rest,
  );
}

$("side-filter").addEventListener("change", (e) => {
  sideFilter = (e.target as HTMLSelectElement).value;
  refresh();
});

$("add-actor").addEventListener("click", () =>
  openSymbolPicker({ title: "Choose the new Actor's symbol", current: "a-f-G-U-C" }, (type, icon) => {
    const sym = findSymbol(type);
    const own = iconAt(icon);
    const base = (own ? own.label.replace(/^Fire (?=engine)/, "") : sym?.name ?? ATAK_MARKERS.find((m) => m.type === type)?.name ?? "UNIT").split(/[\s(/]/)[0].toUpperCase();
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
        ...(icon ? { icon } : {}),
        appear: 0,
        ...sideOfAuthor(),
        path: { speed, end: "hold", points: [] },
      }),
    );
    select({ kind: "actor", id });
    setTool("draw");
  }),
);

$("add-route").addEventListener("click", addRoute);
$("add-shape").addEventListener("click", () => ($("shape-kinds").hidden = !$("shape-kinds").hidden));
for (const b of document.querySelectorAll<HTMLButtonElement>("#shape-kinds button")) b.addEventListener("click", () => addShape(b.dataset.kind as ShapeKind));
$("add-alert").addEventListener("click", () => addAlert());
$("add-chat").addEventListener("click", () => addChat());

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
      ...sideOfAuthor(),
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
    : selection.kind === "route" ? routeEditor(routeById(selection.id)!)
    : selection.kind === "shape" ? shapeEditor(shapeById(selection.id)!)
    : selection.kind === "alert" ? alertEditor(draft.alerts.find((x) => x.id === selection!.id)!)
    : selection.kind === "chat" ? chatEditor(draft.chats.find((x) => x.id === selection!.id)!)
    : cueEditor(selection.id);
  editor.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  if (focusedKey) editor.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
}

/** Change one item of the draft. */
function changeItem<T = DraftActor | DraftMarker>(kind: ItemKind, id: string, mutate: (item: T) => void) {
  change((d) => {
    const item = (d[LISTS[kind]] as { id: string }[]).find((x) => x.id === id) as T | undefined;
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
        onclick: () => openSymbolPicker({ title: `Symbol for ${item.callsign}`, current: item.type }, (type, icon) => changeItem(kind, item.id, (x) => {
          x.type = type;
          if (icon) x.icon = icon;
          else delete x.icon;
        })),
      }, iconImage(item.type, 30, item.icon), iconAt(item.icon)
        ? h("span", {}, iconAt(item.icon)!.label, h("br"), h("small", { class: "muted" }, `Iconset icon; without the iconset: ${describeType(item.type)}`))
        : h("span", {}, describeType(item.type), h("br"), h("small", { class: "muted" }, item.type))),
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
    viewsField(kind, item),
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
    return [identity, movement, actorMessages(a), actionsSection("actor", a.id)];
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
        onclick: () => changeItem<DraftActor>("actor", a.id, (x) => {
          x.path.points = [];
          delete x.snapped;
        }),
      }, "Clear Path"),
    ),
    a.path.points.length > 1
      ? h("p", { class: "muted", dataset: { key: "path-length" } }, `${formatDistance(lengthOf(a.path.points))}${plan ? `, ${fmt(plan.duration)}${plan.loops ? " a lap" : ""} from appearing to the end` : ""}.`)
      : null,
    roadsTool("actor", a),
    a.path.points.length > 1
      ? h("button", { class: "secondary", onclick: () => routeFromPath(a) }, "Make a Route from this Path")
      : null,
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
  parts.push(actorMessages(a));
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
        deletePoint({ kind: "actor", id: a.id }, i);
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
        const gone = new Set(draft.actors.filter((x) => x.id === id || x.follow?.actor === id).map((x) => x.id));
        change((d) => {
          d.actors = d.actors.filter((x) => !gone.has(x.id));
          // Its alerts and Chat Messages go too; Routes made from its Path stay.
          d.alerts = d.alerts.filter((x) => !gone.has(x.actor));
          d.chats = d.chats.filter((x) => !gone.has(x.from));
          for (const r of d.routes) if (r.fromPath && gone.has(r.fromPath)) delete r.fromPath;
        });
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

function duplicate(kind: "actor" | "marker" | "route" | "shape", id: string) {
  const original = findItem(kind, id);
  if (!original) return;
  const copy = structuredClone(original) as DraftActor & DraftMarker & DraftRoute & DraftShape;
  if (kind === "actor" || kind === "marker") copy.callsign = `${copy.callsign} COPY`;
  if (kind === "route") copy.name = `${copy.name} copy`;
  if (kind === "shape" && copy.label) copy.label = `${copy.label} copy`;
  copy.id = uniqueId(kind === "route" ? copy.name : kind === "shape" ? `${copy.kind} copy` : copy.callsign, allIds(draft));
  // A little to the north-east, so the copy can be seen.
  const shift = (p: LatLon) => {
    p.lat += 0.0005;
    p.lon += 0.0005;
  };
  if (kind === "actor") copy.path.points.forEach(shift);
  else if (kind === "marker") shift(copy);
  else {
    copy.points.forEach(shift);
    delete copy.fromPath;
  }
  change((d) => (d[LISTS[kind]] as unknown[]).push(copy));
  select({ kind, id: copy.id });
}

// ---- Routes, Shapes, alerts and Chat Messages -------------------------------------

const ROUTE_METHOD_NAMES: Record<RouteMethod, string> = {
  driving: "Driving", walking: "Walking", flying: "Flying", swimming: "Swimming", watercraft: "Watercraft",
};
const SHAPE_NAMES: Record<ShapeKind, string> = { circle: "Circle", rectangle: "Rectangle", polygon: "Polygon", line: "Line" };
const ALERT_NAMES: Record<AlertKind, string> = {
  "911": "911 Alert", "ring-the-bell": "Ring The Bell", "in-contact": "In Contact", "geofence-breached": "Geo-fence Breached",
};

/** Appear and remove times for a Route or Shape. */
function spanFields(kind: "route" | "shape", item: { id: string; at: number; until?: number }): HTMLElement {
  return h("div", { class: "row" },
    h("label", { class: "field" }, "Appears at", timeInput(item.at, "at", (t) => changeItem<{ at: number }>(kind, item.id, (x) => (x.at = Math.max(0, t))))),
    h("label", { class: "field" }, "Removed at", timeInput(item.until, "until", (t) => changeItem<{ until?: number }>(kind, item.id, (x) => {
      if (Number.isNaN(t)) delete x.until;
      else x.until = t;
    }), { optional: true, placeholder: "stays" })),
  );
}

function sideField(kind: "route" | "shape", item: { id: string; side?: string }): HTMLElement {
  return h("label", { class: "field" }, "Side", h("select", {
    dataset: { key: "side" },
    onchange: (e: Event) => changeItem<{ side?: string }>(kind, item.id, (x) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v) x.side = v;
      else delete x.side;
    }),
  }, h("option", { value: "" }, "None"), ...draft.sides.map((s) => h("option", { value: s.id, selected: item.side === s.id }, s.name))));
}

/**
 * "Shows in" ticks, one per View: every box ticked means every View, which is what a
 * new item gets. Nothing shows when the draft has no Views.
 */
function viewsField(kind: ItemKind, item: { id: string; views?: string[] }): HTMLElement | null {
  if (!draft.views.length) return null;
  const ticked = (v: string) => inView(item, v);
  return h("fieldset", { class: "field views-field" },
    h("legend", {}, "Shows in"),
    ...draft.views.map((v) =>
      h("label", { class: "check" },
        h("input", {
          type: "checkbox",
          checked: ticked(v.id),
          dataset: { key: `view-${v.id}` },
          onchange: (e: Event) => {
            const on = (e.target as HTMLInputElement).checked;
            const next = draft.views.map((x) => x.id).filter((id) => (id === v.id ? on : ticked(id)));
            if (!next.length) {
              (e.target as HTMLInputElement).checked = true;
              return toast("An item has to show in at least one View. Delete it if no one should see it.", true);
            }
            changeItem<{ views?: string[] }>(kind, item.id, (x) => {
              if (next.length === draft.views.length) delete x.views;
              else x.views = next;
            });
          },
        }),
        v.name,
      ),
    ),
  );
}

function remarksField(kind: "route" | "shape", item: { id: string; remarks?: string }): HTMLElement {
  return h("label", { class: "field" }, "Remarks (shown on TAK Clients)", h("textarea", {
    rows: 2,
    dataset: { key: "remarks" },
    value: item.remarks ?? "",
    onchange: (e: Event) => changeItem<{ remarks?: string }>(kind, item.id, (x) => {
      const v = (e.target as HTMLTextAreaElement).value.trim();
      if (v) x.remarks = v;
      else delete x.remarks;
    }),
  }));
}

// ---- Distances and snapping to roads ---------------------------------------------

const lengthOf = (pts: LatLon[]) => pts.reduce((sum, p, i) => (i ? sum + distance(pts[i - 1], p) : 0), 0);

/** A distance in the Author's units: miles with mph, nautical miles with knots, otherwise km. */
function formatDistance(metres: number): string {
  if (settings.unit === "mph") return metres < 1609 ? `${Math.round(metres * FEET)} ft` : `${(metres / 1609.344).toFixed(2)} mi`;
  if (settings.unit === "kn") return metres < 1852 ? `${Math.round(metres)} m` : `${(metres / 1852).toFixed(2)} NM`;
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(2)} km`;
}

const routingUrl = (profile: RoadProfile) => (profile === "driving" ? settings.drivingUrl : settings.walkingUrl) || DEFAULT_ROUTING[profile];
let roadsBusy = false;

/** "Snap to roads" for a Path or Route: the drawn points become waypoints that follow the roads. */
function roadsTool(kind: "actor" | "route", item: DraftActor | DraftRoute): HTMLElement | null {
  const pts = "path" in item ? item.path.points : item.points;
  if (pts.length < 2) return null;
  if (kind === "actor" && parseCotType((item as DraftActor).type)?.dimension === "A") return null; // air Actors fly straight
  if (kind === "actor" && ["S", "U"].includes(parseCotType((item as DraftActor).type)?.dimension ?? "")) return null;
  const walking = kind === "actor" ? !!(item as DraftActor).team || /^a-.-G-U-C-I/.test((item as DraftActor).type) : (item as DraftRoute).method === "walking";
  const profile = h("select", { dataset: { key: "road-profile" }, "aria-label": "Snap to roads for" },
    h("option", { value: "driving", selected: !walking }, "Driving"),
    h("option", { value: "walking", selected: walking }, "Walking"),
  ) as HTMLSelectElement;
  const usingPublic = !settings.drivingUrl || !settings.walkingUrl;
  const button = h("button", {
    class: "secondary",
    dataset: { key: "snap-roads" },
    disabled: roadsBusy,
    onclick: async () => {
      const chosen = profile.value as RoadProfile;
      roadsBusy = true;
      button.disabled = true;
      button.textContent = "Snapping…";
      try {
        const out = await snapToRoads(pts.map((p) => ({ ...p })), routingUrl(chosen));
        changeItem<DraftActor | DraftRoute>(kind, item.id, (x) => {
          if ("path" in x) x.path.points = out as DraftPoint[];
          else {
            x.points = out;
            delete x.fromPath; // it no longer matches the Path it was copied from
          }
          x.snapped = true;
        });
        toast(`Snapped: ${out.length} points follow the roads. Drag them to adjust; Undo puts it back.`);
      } catch (e) {
        toast(e instanceof RoadError ? e.message : `Couldn't snap to roads: ${(e as Error).message}`, true);
      } finally {
        roadsBusy = false;
        renderEditor();
      }
    },
  }, "Snap to roads") as HTMLButtonElement;
  return h("div", { class: "roads" },
    h("div", { class: "row" }, button, profile),
    h("p", { class: "muted" },
      item.snapped ? "Follows the roads. " : "Moves the points onto roads and adds the bends between them; needs the internet. ",
      usingPublic ? "Uses the public OpenStreetMap routing service, for light use only: for real use, set your own in Settings." : ""),
  );
}

function pointTools(count: number, clear: () => void): HTMLElement {
  return h("div", { class: "row" },
    h("button", { class: "secondary", "aria-pressed": String(tool === "draw"), onclick: () => setTool(tool === "draw" ? "select" : "draw") }, "Draw"),
    h("button", { class: "secondary", "aria-pressed": String(tool === "tap"), onclick: () => setTool(tool === "tap" ? "select" : "tap") }, "Tap points"),
    h("button", { class: "secondary danger", disabled: !count, onclick: clear }, "Clear"),
  );
}

function deleteButton(label: string, remove: (d: Draft) => void): HTMLElement {
  return h("button", { class: "secondary danger", onclick: () => change(remove) }, label);
}

/** A Route's points as they'd be copied from an Actor's Path now. */
function pathPointsFor(actorId: string): LatLon[] {
  const own = actorById(actorId);
  const source = own?.follow ? actorById(own.follow.actor) : own;
  return (source?.path.points ?? []).map((p) => ({ lat: p.lat, lon: p.lon }));
}

/** Make a Route Participants can see from an Actor's Path. */
function routeFromPath(a: DraftActor) {
  const pts = pathPointsFor(a.id);
  if (pts.length < 2) return toast(`${a.callsign} needs a Path of 2 or more waypoints first.`, true);
  const dim = parseCotType(a.type)?.dimension;
  const id = uniqueId(`route-${a.callsign}`, allIds(draft));
  const appear = previewActor(a.id)?.appear ?? a.appear;
  change((d) =>
    d.routes.push({
      id,
      name: `${a.callsign} route`,
      points: pts.map((p, i) => ({ ...p, ...(i === 0 ? { name: "SP" } : i === pts.length - 1 ? { name: "RP" } : {}) })),
      method: dim === "A" ? "flying" : dim === "S" || dim === "U" ? "watercraft" : a.team || /UCI|UCR/.test(a.type.replace(/-/g, "")) ? "walking" : "driving",
      direction: "infil",
      color: itemColor(a),
      at: appear,
      ...(a.side ? { side: a.side } : {}),
      fromPath: a.id,
    }),
  );
  select({ kind: "route", id });
  toast(`Made a Route from ${a.callsign}'s Path. Name the waypoints that should be checkpoints.`);
}

function routeEditor(r: DraftRoute): Child[] {
  const source = r.fromPath ? actorById(r.fromPath) : undefined;
  const sourcePts = r.fromPath ? pathPointsFor(r.fromPath) : [];
  const matches = sourcePts.length === r.points.length && sourcePts.every((p, i) => Math.abs(p.lat - r.points[i].lat) < 1e-6 && Math.abs(p.lon - r.points[i].lon) < 1e-6);
  const last = r.points.length - 1;
  return [
    h("section", {}, h("h2", {}, "Route"),
      h("label", { class: "field" }, "Name", h("input", {
        value: r.name,
        dataset: { key: "name" },
        onchange: (e: Event) => changeItem<DraftRoute>("route", r.id, (x) => (x.name = (e.target as HTMLInputElement).value.trim())),
      })),
      h("div", { class: "row" },
        h("label", { class: "field" }, "Travel by", h("select", {
          dataset: { key: "method" },
          onchange: (e: Event) => changeItem<DraftRoute>("route", r.id, (x) => (x.method = (e.target as HTMLSelectElement).value as RouteMethod)),
        }, ...ROUTE_METHODS.map((m) => h("option", { value: m, selected: r.method === m }, ROUTE_METHOD_NAMES[m])))),
        h("label", { class: "field" }, "Direction", h("select", {
          dataset: { key: "direction" },
          onchange: (e: Event) => changeItem<DraftRoute>("route", r.id, (x) => (x.direction = (e.target as HTMLSelectElement).value as "infil" | "exfil")),
        }, h("option", { value: "infil", selected: r.direction === "infil" }, "Infil"), h("option", { value: "exfil", selected: r.direction === "exfil" }, "Exfil"))),
        h("label", { class: "field" }, "Colour", h("input", {
          type: "color",
          value: r.color,
          dataset: { key: "color" },
          onchange: (e: Event) => changeItem<DraftRoute>("route", r.id, (x) => (x.color = (e.target as HTMLInputElement).value)),
        })),
      ),
      sideField("route", r),
      viewsField("route", r),
      remarksField("route", r),
      h("p", { class: "muted" }, "Participants find it in their Routes list and can navigate it."),
    ),
    h("section", {}, h("h2", {}, "Timing"), spanFields("route", r)),
    h("section", {}, h("h2", {}, "Points"),
      source
        ? h("p", { class: matches ? "muted" : "warn-text" }, matches
            ? `Made from ${source.callsign}'s Path.`
            : `Made from ${source.callsign}'s Path, which has changed since.`,
            !matches ? h("button", {
              class: "secondary small",
              onclick: () => changeItem<DraftRoute>("route", r.id, (x) => {
                const names = new Map(x.points.map((p, i) => [i, p.name]));
                x.points = sourcePts.map((p, i) => ({ ...p, ...(names.get(i) ? { name: names.get(i) } : {}) }));
              }),
            }, "Copy the Path again") : null)
        : null,
      pointTools(r.points.length, () => changeItem<DraftRoute>("route", r.id, (x) => {
        x.points = [];
        delete x.snapped;
      })),
      r.points.length > 1 ? h("p", { class: "muted", dataset: { key: "route-length" } }, `${formatDistance(lengthOf(r.points))} long.`) : null,
      roadsTool("route", r),
      r.points.length
        ? h("table", { class: "points" },
            h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Checkpoint name"), h("th", {}, ""))),
            h("tbody", {}, ...r.points.map((p, i) =>
              h("tr", { class: selectedPoint === i ? "current" : "" },
                h("td", { class: "num" }, i + 1),
                h("td", {}, h("input", {
                  value: p.name ?? "",
                  placeholder: i === 0 ? "Start" : i === last ? "End" : "not a checkpoint",
                  dataset: { key: `cp-${i}` },
                  onchange: (e: Event) => changeItem<DraftRoute>("route", r.id, (x) => {
                    const v = (e.target as HTMLInputElement).value.trim();
                    if (v) x.points[i].name = v;
                    else delete x.points[i].name;
                  }),
                })),
                h("td", {}, h("button", { class: "secondary small", title: "Delete this point", onclick: () => deletePoint({ kind: "route", id: r.id }, i) }, "✕")),
              ),
            )),
          )
        : h("p", { class: "muted" }, "No points yet. Draw the Route on the map, or use Tap points."),
      r.points.length ? h("p", { class: "muted" }, "Named points are checkpoints TAK Clients list and announce; the start and end always are. Drag points on the map; tap the Route to add one.") : null,
    ),
    h("section", {}, h("div", { class: "row" },
      h("button", { class: "secondary", onclick: () => duplicate("route", r.id) }, "Duplicate"),
      deleteButton("Delete Route", (d) => (d.routes = d.routes.filter((x) => x.id !== r.id))),
    )),
  ];
}

function shapeEditor(sh: DraftShape): Child[] {
  const set = (mutate: (x: DraftShape) => void) => changeItem<DraftShape>("shape", sh.id, mutate);
  const fillable = sh.kind !== "line";
  return [
    h("section", {}, h("h2", {}, SHAPE_NAMES[sh.kind]),
      h("label", { class: "field" }, "Label (shown on TAK Clients)", h("input", {
        value: sh.label ?? "",
        dataset: { key: "label" },
        placeholder: "e.g. Hot zone, Phase line Red",
        onchange: (e: Event) => set((x) => {
          const v = (e.target as HTMLInputElement).value.trim();
          if (v) x.label = v;
          else delete x.label;
        }),
      })),
      sh.kind === "polygon" || sh.kind === "line"
        ? h("label", { class: "field" }, "Kind", h("select", {
            dataset: { key: "kind" },
            onchange: (e: Event) => set((x) => (x.kind = (e.target as HTMLSelectElement).value as ShapeKind)),
          }, h("option", { value: "polygon", selected: sh.kind === "polygon" }, "Polygon (closed)"), h("option", { value: "line", selected: sh.kind === "line" }, "Line (open)")))
        : null,
      sh.kind === "circle"
        ? h("label", { class: "field" }, "Radius (m)", h("input", {
            value: String(Math.round(sh.radius ?? 100)),
            inputmode: "numeric",
            dataset: { key: "radius" },
            onchange: (e: Event) => {
              const n = Number((e.target as HTMLInputElement).value);
              if (!(n > 0)) return toast("The radius must be more than 0.", true);
              set((x) => (x.radius = n));
            },
          }))
        : null,
      h("div", { class: "row" },
        h("label", { class: "field" }, "Line colour", h("input", { type: "color", value: sh.color, dataset: { key: "color" }, onchange: (e: Event) => set((x) => (x.color = (e.target as HTMLInputElement).value)) })),
        fillable
          ? h("label", { class: "field" }, "Fill", h("input", {
              type: "color",
              value: sh.fill ?? sh.color,
              disabled: !sh.fill,
              dataset: { key: "fill" },
              onchange: (e: Event) => set((x) => (x.fill = (e.target as HTMLInputElement).value)),
            }))
          : null,
      ),
      fillable
        ? h("label", { class: "radio" }, h("input", {
            type: "checkbox",
            checked: !!sh.fill,
            dataset: { key: "filled" },
            onchange: (e: Event) => set((x) => {
              if ((e.target as HTMLInputElement).checked) x.fill = x.color;
              else delete x.fill;
            }),
          }), h("span", {}, "Filled"))
        : null,
      fillable && sh.fill
        ? h("label", { class: "field" }, `Fill opacity: ${Math.round(sh.opacity * 100)}%`, h("input", {
            type: "range", min: "0.05", max: "0.9", step: "0.05", value: String(sh.opacity), dataset: { key: "opacity" },
            onchange: (e: Event) => set((x) => (x.opacity = Number((e.target as HTMLInputElement).value))),
          }))
        : null,
      sideField("shape", sh),
      viewsField("shape", sh),
      remarksField("shape", sh),
    ),
    h("section", {}, h("h2", {}, "Timing"), spanFields("shape", sh)),
    h("section", {}, h("h2", {}, "On the map"),
      pointTools(sh.points.length, () => set((x) => (x.points = []))),
      h("p", { class: "muted" }, {
        circle: "Draw round the area, or from its centre outwards. Or tap its centre. Drag the centre or the edge handle to adjust.",
        rectangle: "Draw round the area, or from one corner to the opposite one. Or tap two corners. Drag the corners to adjust.",
        polygon: "Draw round the area. Or tap its corners. Drag corners; tap an edge to add one; long-press (or right-click) a corner to delete it.",
        line: "Draw the line. Or tap its points. Drag points; tap the line to add one; long-press (or right-click) a point to delete it.",
      }[sh.kind]),
    ),
    h("section", {}, h("div", { class: "row" },
      h("button", { class: "secondary", onclick: () => duplicate("shape", sh.id) }, "Duplicate"),
      deleteButton(`Delete ${SHAPE_NAMES[sh.kind].toLowerCase()}`, (d) => (d.shapes = d.shapes.filter((x) => x.id !== sh.id))),
    )),
  ];
}

function actorSelect(current: string, key: string, onPick: (id: string) => void): HTMLElement {
  return h("select", { dataset: { key }, onchange: (e: Event) => onPick((e.target as HTMLSelectElement).value) },
    ...(actorById(current) ? [] : [h("option", { value: current, selected: true }, "(deleted Actor)")]),
    ...draft.actors.map((a) => h("option", { value: a.id, selected: a.id === current }, a.callsign)),
  );
}

function alertEditor(al: DraftAlert): Child[] {
  const set = (mutate: (x: DraftAlert) => void) => changeItem<DraftAlert>("alert", al.id, mutate);
  return [
    h("section", {}, h("h2", {}, "Alert"),
      h("label", { class: "field" }, "From", actorSelect(al.actor, "actor", (id) => set((x) => (x.actor = id)))),
      h("label", { class: "field" }, "Alert", h("select", {
        dataset: { key: "kind" },
        onchange: (e: Event) => set((x) => (x.kind = (e.target as HTMLSelectElement).value as AlertKind)),
      }, ...ALERT_KINDS.map((k) => h("option", { value: k, selected: al.kind === k }, ALERT_NAMES[k])))),
      h("div", { class: "row" },
        h("label", { class: "field" }, "Starts at", timeInput(al.at, "at", (t) => set((x) => (x.at = Math.max(0, t))))),
        h("label", { class: "field" }, "Cancelled at", timeInput(al.until, "until", (t) => set((x) => {
          if (Number.isNaN(t)) delete x.until;
          else x.until = t;
        }), { optional: true, placeholder: "stays on" })),
      ),
      viewsField("alert", al),
      h("p", { class: "muted" }, "TAK Clients sound the alarm and show the alert where the Actor is, as if it had pressed its emergency button. It's sent again every 15 seconds until it's cancelled."),
    ),
    h("section", {}, deleteButton("Delete alert", (d) => (d.alerts = d.alerts.filter((x) => x.id !== al.id)))),
  ];
}

function chatEditor(c: DraftChat): Child[] {
  const set = (mutate: (x: DraftChat) => void) => changeItem<DraftChat>("chat", c.id, mutate);
  return [
    h("section", {}, h("h2", {}, "Chat Message"),
      h("label", { class: "field" }, "From", actorSelect(c.from, "from", (id) => set((x) => (x.from = id)))),
      h("label", { class: "field" }, "Message", h("textarea", {
        rows: 3,
        dataset: { key: "text" },
        value: c.text,
        placeholder: "e.g. Contact front, two vehicles moving north",
        onchange: (e: Event) => set((x) => (x.text = (e.target as HTMLTextAreaElement).value.trim())),
      })),
      h("label", { class: "field" }, "Sent at", timeInput(c.at, "at", (t) => set((x) => (x.at = Math.max(0, t))))),
      viewsField("chat", c),
      h("p", { class: "muted" }, "Arrives in All Chat Rooms for the Data Sync's subscribers. A Cue jump past it skips it."),
    ),
    h("section", {}, deleteButton("Delete Chat Message", (d) => (d.chats = d.chats.filter((x) => x.id !== c.id)))),
  ];
}

/** Add an alert or Chat Message from `actor` (or the first Actor) at the playhead. */
function addAlert(actor?: string) {
  const from = actor ?? selectedActor()?.id ?? draft.actors[0]?.id;
  if (!from) return toast("Add an Actor first: alerts come from an Actor.", true);
  const id = uniqueId("alert", allIds(draft));
  change((d) => d.alerts.push({ id, actor: from, kind: "911", at: Math.round(playhead) }));
  select({ kind: "alert", id });
}

function addChat(actor?: string) {
  const from = actor ?? selectedActor()?.id ?? draft.actors[0]?.id;
  if (!from) return toast("Add an Actor first: Chat Messages come from an Actor.", true);
  const id = uniqueId("chat", allIds(draft));
  change((d) => d.chats.push({ id, from, text: "", at: Math.round(playhead) }));
  select({ kind: "chat", id });
  setTimeout(() => $("editor").querySelector<HTMLElement>('[data-key="text"]')?.focus());
}

function addRoute() {
  const n = draft.routes.length + 1;
  const id = uniqueId(`route-${n}`, allIds(draft));
  change((d) =>
    d.routes.push({ id, name: `Route ${n}`, points: [], method: "driving", direction: "infil", color: "#ffffff", at: Math.round(playhead), ...sideOfAuthor() }),
  );
  select({ kind: "route", id });
  setTool("draw");
}

function addShape(kind: ShapeKind) {
  const id = uniqueId(kind, allIds(draft));
  change((d) =>
    d.shapes.push({
      id,
      kind,
      points: [],
      ...(kind === "circle" ? { radius: 100 } : {}),
      color: "#ff3b30",
      ...(kind !== "line" ? { fill: "#ff3b30" } : {}),
      opacity: 0.2,
      at: Math.round(playhead),
      ...sideOfAuthor(),
    }),
  );
  $("shape-kinds").hidden = true;
  select({ kind: "shape", id });
  setTool("draw");
}

/** This Actor's alerts and Chat Messages, with buttons to add more. */
function actorMessages(a: DraftActor): HTMLElement {
  const alerts = draft.alerts.filter((x) => x.actor === a.id);
  const chats = draft.chats.filter((x) => x.from === a.id);
  const rows = [
    ...alerts.map((x) => ({ at: x.at, text: `${ALERT_NAMES[x.kind]}${x.until !== undefined ? ` until ${fmt(x.until)}` : ""}`, sel: { kind: "alert" as const, id: x.id } })),
    ...chats.map((x) => ({ at: x.at, text: `💬 ${x.text || "(empty)"}`, sel: { kind: "chat" as const, id: x.id } })),
  ].sort((x, y) => x.at - y.at);
  return h("section", {}, h("h2", {}, "Alerts and chat"),
    rows.length
      ? h("ul", { class: "mini-list" }, ...rows.map((r) => h("li", { onclick: () => select(r.sel) }, h("time", {}, fmt(r.at)), h("span", {}, r.text))))
      : null,
    h("div", { class: "row" },
      h("button", { class: "secondary", onclick: () => addAlert(a.id) }, "Send an alert"),
      h("button", { class: "secondary", onclick: () => addChat(a.id) }, "Send a Chat Message"),
    ),
    h("p", { class: "muted" }, `At the playhead (${fmt(playhead)}); change the time afterwards.`),
  );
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

let pickHandler: ((type: string, icon?: string) => void) | null = null;
let pickAffiliation: Affiliation = "f";

function openSymbolPicker(opts: { title: string; current: string }, onPick: (type: string, icon?: string) => void) {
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
      ...(["Fire", "Incident"] as const).map((g) => h("option", { value: `icons:${g}` }, `${g === "Fire" ? "Fire resources" : "Incident places"}: iconset (${ICONS.filter((i) => i.group === g).length})`)),
      h("option", { value: "ps" }, `All public safety (${psCount + ICONS.length})`),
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

function pick(type: string, icon?: IconsetIcon) {
  const key = icon ? `icon:${icon.id}` : type.replace(/^a-[a-z]-/, "a-?-");
  const recent = [key, ...recentSymbols().filter((t) => t !== key)].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  $<HTMLDialogElement>("symbol-dialog").close();
  pickHandler?.(type, icon ? iconsetPath(icon) : undefined);
  pickHandler = null;
}

/** The iconset's note in the picker, with the download. */
const iconsetNote = () =>
  h("li", { class: "group note" },
    "Fire resources and incident places from the TAK Training iconset. TAK Clients that have the iconset show these icons; the others show the standard symbol in brackets. ",
    h("button", { type: "button", class: "secondary small", onclick: () => void downloadIconset() }, "Download the iconset"));

function renderSymbolResults() {
  const query = $<HTMLInputElement>("symbol-search").value;
  const dim = $<HTMLSelectElement>("symbol-dimension").value;
  const button = (type: string, name: string, detail: string) =>
    h("li", {}, h("button", { type: "button", onclick: () => pick(type), title: type }, iconImage(type, 28), h("span", {}, name, h("small", {}, detail))));
  const iconButton = (i: IconsetIcon) => {
    const type = fallbackType(i, pickAffiliation);
    return h("li", {}, h("button", { type: "button", onclick: () => pick(type, i), title: iconsetPath(i) },
      iconImage(type, 28, iconsetPath(i)), h("span", {}, i.label, h("small", {}, `${i.group} icon (${findSymbol(type)?.name ?? type})`))));
  };
  const entry = (s: SymbolEntry) => button(cotType(pickAffiliation, s.dimension, s.fn), s.name, [DIMENSIONS[s.dimension], s.parents].filter(Boolean).join(" › "));
  // A public safety entry: its everyday name, with the 2525C name underneath.
  const psEntry = (x: { dimension: string; fn: string; label: string }) => {
    const s = CATALOGUE.find((c) => c.dimension === x.dimension && c.fn === x.fn);
    return button(cotType(pickAffiliation, x.dimension, x.fn), x.label, `${DIMENSIONS[x.dimension]} · 2525C ${s?.name ?? x.fn}`);
  };
  const items: HTMLElement[] = [];
  if (query.trim()) {
    const icons = searchIcons(query);
    if (icons.length) {
      items.push(h("li", { class: "group" }, "Fire and incident icons"));
      items.push(...icons.map(iconButton));
    }
    const ps = searchPublicSafety(query);
    if (ps.length) {
      items.push(h("li", { class: "group" }, "Public safety"));
      items.push(...ps.map(({ entry: x }) => psEntry(x)));
    }
    if (NOT_YET.test(query)) {
      items.push(h("li", { class: "group note" }, "There are no federal agency symbols yet: use Police unit or Law enforcement unit, with a callsign that says which agency."));
    }
    const found = searchSymbols(query, 120);
    if ((ps.length || icons.length) && found.length) items.push(h("li", { class: "group" }, "Every 2525C symbol"));
    items.push(...found.map(entry));
    const markers = ATAK_MARKERS.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));
    items.push(...markers.map((m) => button(m.type, m.name, "ATAK marker")));
    if (!items.length) items.push(h("li", { class: "group" }, "Nothing matches. Try another word, or browse by kind."));
  } else if (dim === "pinned") {
    const recent = recentSymbols();
    if (recent.length) {
      items.push(h("li", { class: "group" }, "Recent"));
      for (const r of recent) {
        if (r.startsWith("icon:")) {
          const i = ICONS.find((x) => x.id === r.slice(5));
          if (i) items.push(iconButton(i));
        } else if (r.startsWith("a-?-")) {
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
  } else if (dim.startsWith("icons:")) {
    items.push(iconsetNote());
    items.push(...ICONS.filter((i) => i.group === dim.slice(6)).map(iconButton));
  } else if (dim === "ps" || dim.startsWith("ps:")) {
    if (dim === "ps") {
      items.push(h("li", { class: "group" }, "Fire and incident icons"), iconsetNote(), ...ICONS.map(iconButton));
    }
    for (const g of PUBLIC_SAFETY.filter((g) => dim === "ps" || dim === `ps:${g.id}`)) {
      items.push(h("li", { class: "group" }, g.name));
      if (g.note) items.push(h("li", { class: "group note" }, g.note));
      items.push(...g.entries.map(psEntry));
    }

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
/**
 * OpenStreetMap's tile policy needs the page's web address (the Referer), which a page
 * opened as a file can't send, so it always answers "Access blocked" there.
 */
const OPENED_AS_FILE = location.protocol === "file:";
/** Set once OpenStreetMap has refused this page; until then, unknown. */
let osmRefused: boolean | undefined = OPENED_AS_FILE ? true : undefined;
let toldAboutFile = false;
function applyTiles() {
  tiles?.remove();
  let url = settings.tileUrl || OSM_TILES;
  if (url === OSM_TILES && osmRefused) {
    url = FALLBACK_TILES.url;
    if (OPENED_AS_FILE && !toldAboutFile) {
      toldAboutFile = true;
      setTimeout(() => toast(`Opened as a file, the Builder can't use OpenStreetMap's map (it needs a web address), so the map is ${FALLBACK_TILES.name}. Host it on GitHub Pages for OpenStreetMap, or choose another map under ⚙.`), 1500);
    }
  }
  const service = serviceForUrl(url);
  tiles = L.tileLayer(url, {
    maxZoom: 20,
    maxNativeZoom: service?.maxNativeZoom ?? 19,
    subdomains: service?.subdomains ?? "abc",
    attribution: service?.attribution ?? settings.tileAttribution ?? "",
  }).addTo(map);
  if (url === OSM_TILES && osmRefused === undefined) {
    // OpenStreetMap blocks some pages (such as this one opened as a file) with an
    // "Access blocked" picture: check, and use another map if so.
    void tilesRefused(OSM_TILES).then((refused) => {
      osmRefused = refused;
      if (!refused || (settings.tileUrl || OSM_TILES) !== OSM_TILES) return;
      applyTiles();
      toast(`OpenStreetMap refused map tiles for this page${location.protocol === "file:" ? " (it does when the Builder is opened as a file)" : ""}, so the map is ${FALLBACK_TILES.name}. Choose another under ⚙.`);
    });
  }
}
applyTiles();
const pathsLayer = L.layerGroup().addTo(map);
const handlesLayer = L.layerGroup().addTo(map);
const itemsLayer = L.layerGroup().addTo(map);
let actorMarkers = new Map<string, L.Marker>();
let markerMarkers = new Map<string, L.Marker>();

const latLon = (ll: L.LatLng): LatLon => ({ lat: ll.lat, lon: ll.lng });

function symbolIcon(type: string, classes = "", iconsetPath?: string) {
  const icon = iconFor(type, 24, iconsetPath);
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
        if (placeOnItem(latLon(e.latlng))) return;
        if (tool !== "select") return;
        if (!selected) return select({ kind: "actor", id: a.id });
        const t = pointTarget({ kind: "actor", id: a.id });
        if (t) insertPoint(t, latLon(e.latlng));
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
    const target = selected && pointTarget({ kind: "actor", id: a.id });
    if (target) drawHandles(target);

    const start = startOf(a.id);
    const m = L.marker([start?.lat ?? 0, start?.lon ?? 0], {
      opacity: faded ? 0.35 : 1,
      icon: symbolIcon(a.type, selected ? "selected" : "", a.icon),
      keyboard: false,
      bubblingMouseEvents: false,
    });
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (tool === "select") select({ kind: "actor", id: a.id });
      else placeOnItem(latLon(e.latlng));
    });
    label(m, a.callsign);
    if (start) m.addTo(itemsLayer);
    actorMarkers.set(a.id, m);
  }

  for (const mk of draft.markers) {
    const selected = selection?.kind === "marker" && selection.id === mk.id;
    const m = L.marker([mk.lat, mk.lon], {
      icon: symbolIcon(mk.type, selected ? "selected" : "", mk.icon),
      opacity: shownBySide(mk) ? 1 : 0.35,
      draggable: tool === "select",
      keyboard: false,
      bubblingMouseEvents: false,
    }).addTo(itemsLayer);
    label(m, mk.callsign);
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (tool === "select") select({ kind: "marker", id: mk.id });
      else placeOnItem(latLon(e.latlng));
    });
    showSnapWhileDragging(m, { kind: "marker", id: mk.id });
    m.on("dragend", () => changeItem<DraftMarker>("marker", mk.id, (x) => Object.assign(x, snapPoint(latLon(m.getLatLng()), { kind: "marker", id: mk.id }))));
    markerMarkers.set(mk.id, m);
  }

  timedLayers = [];
  for (const r of draft.routes) drawRouteOnMap(r);
  for (const sh of draft.shapes) drawShapeOnMap(sh);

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

/** Routes and Shapes, faded while they aren't up at the playhead. */
let timedLayers: { layer: L.Path; at: number; until?: number; opacity: number; fillOpacity: number }[] = [];

function timed(layer: L.Path, item: { at: number; until?: number }, opacity: number, fillOpacity = 0) {
  timedLayers.push({ layer, at: item.at, until: item.until, opacity, fillOpacity });
}

/** Clicking a Route or Shape: select it, or add a point to it if it's already selected. */
/**
 * With a placing tool (Tap points, marker, Measure), a tap that lands on something on the
 * map places a point there, as a tap on the map would. Returns whether it did.
 */
function placeOnItem(p: LatLon): boolean {
  if (tool === "tap") appendPoint(p);
  else if (tool === "marker") addMarkerAt(snapPoint(p));
  else if (tool === "measure") addMeasurePoint(p);
  else return false;
  return true;
}

function onItemClick(kind: "route" | "shape", id: string, selected: boolean, e: L.LeafletMouseEvent) {
  if (placeOnItem(latLon(e.latlng))) return;
  if (tool !== "select") return;
  if (!selected) return select({ kind, id });
  const t = pointTarget({ kind, id });
  if (t && t.shape !== "circle" && t.shape !== "rectangle") insertPoint(t, latLon(e.latlng));
}

function drawRouteOnMap(r: DraftRoute) {
  const selected = selection?.kind === "route" && selection.id === r.id;
  const faded = !shownBySide(r);
  const opacity = faded ? 0.25 : selected ? 1 : 0.85;
  if (r.points.length > 1) {
    const line = L.polyline(r.points.map((p) => [p.lat, p.lon] as L.LatLngTuple), {
      color: r.color,
      weight: selected ? 6 : 4,
      opacity,
      dashArray: "10 6",
      bubblingMouseEvents: false,
    }).addTo(pathsLayer);
    line.bindTooltip(r.name, { sticky: true });
    line.on("click", (e: L.LeafletMouseEvent) => onItemClick("route", r.id, selected, e));
    timed(line, r, opacity);
  }
  const last = r.points.length - 1;
  r.points.forEach((p, i) => {
    const name = p.name ?? (i === 0 ? "Start" : i === last ? "End" : "");
    if (!name || selected) return;
    const dot = L.circleMarker([p.lat, p.lon], { radius: 5, color: r.color, weight: 2, fillColor: "#111", fillOpacity: 1, opacity, interactive: false }).addTo(pathsLayer);
    dot.bindTooltip(name, { permanent: true, direction: "top", offset: [0, -4], className: "map-label checkpoint" });
    timed(dot, r, opacity, 1);
  });
  const target = selected && pointTarget({ kind: "route", id: r.id });
  if (target) drawHandles(target);
}

function drawShapeOnMap(sh: DraftShape) {
  const selected = selection?.kind === "shape" && selection.id === sh.id;
  const faded = !shownBySide(sh);
  const opacity = faded ? 0.25 : selected ? 1 : 0.9;
  const fillOpacity = sh.fill && sh.kind !== "line" ? sh.opacity * (faded ? 0.3 : 1) : 0;
  const style = { color: sh.color, weight: selected ? 4 : 3, opacity, fill: fillOpacity > 0, fillColor: sh.fill, fillOpacity, bubblingMouseEvents: false };
  const ll = sh.points.map((p) => [p.lat, p.lon] as L.LatLngTuple);
  let layer: L.Path | undefined;
  if (sh.kind === "circle" && ll.length) layer = L.circle(ll[0], { ...style, radius: sh.radius ?? 100 });
  else if (sh.kind === "rectangle" && ll.length === 2) layer = L.rectangle(L.latLngBounds(ll[0], ll[1]), style);
  else if (sh.kind === "polygon" && ll.length >= 3) layer = L.polygon(ll, style);
  else if ((sh.kind === "line" || sh.kind === "polygon") && ll.length >= 2) layer = L.polyline(ll, { ...style, fill: false });
  if (layer) {
    layer.addTo(pathsLayer);
    if (sh.label) layer.bindTooltip(sh.label, { permanent: true, direction: "center", className: "map-label shape-label" });
    layer.on("click", (e: L.LeafletMouseEvent) => onItemClick("shape", sh.id, selected, e));
    timed(layer, sh, opacity, fillOpacity);
  }
  const target = selected && pointTarget({ kind: "shape", id: sh.id });
  if (target) drawHandles(target);
}

/** What Draw and Tap points change: the selected Actor's Path, Route or Shape. */
interface PointTarget {
  kind: "actor" | "route" | "shape";
  id: string;
  /** For hints, e.g. "DRONE-1's Path". */
  name: string;
  points: LatLon[];
  /** Set for Shapes. */
  shape?: ShapeKind;
}

function pointTarget(sel: Selection = selection): PointTarget | undefined {
  if (sel?.kind === "actor") {
    const a = actorById(sel.id);
    return a && !a.follow ? { kind: "actor", id: a.id, name: `${a.callsign}'s Path`, points: a.path.points } : undefined;
  }
  if (sel?.kind === "route") {
    const r = routeById(sel.id);
    return r && { kind: "route", id: r.id, name: r.name || "the Route", points: r.points };
  }
  if (sel?.kind === "shape") {
    const sh = shapeById(sel.id);
    return sh && { kind: "shape", id: sh.id, name: sh.label || `the ${sh.kind}`, points: sh.points, shape: sh.kind };
  }
  return undefined;
}

/** Change the points of a Path, Route or Shape. */
function changePoints(t: { kind: PointTarget["kind"]; id: string }, mutate: (pts: LatLon[], item: DraftActor | DraftRoute | DraftShape) => void) {
  changeItem<DraftActor | DraftRoute | DraftShape>(t.kind, t.id, (x) => mutate("path" in x ? x.path.points : x.points, x));
}

/** How far a stroke may wander from the waypoints made from it, in metres. */
function toleranceForTarget(t: PointTarget): number {
  if (t.kind === "actor") return toleranceFor(actorById(t.id)!);
  // About 3 pixels at the current zoom.
  const c = map.getSize().divideBy(2);
  return map.distance(map.containerPointToLatLng(c), map.containerPointToLatLng(c.add([3, 0]))) * detail;
}

/** Draggable points for the selected Path, Route or Shape. */
function drawHandles(t: PointTarget) {
  if (t.shape === "circle") return drawCircleHandles(t);
  const closed = t.shape === "polygon";
  const line = L.polyline([], { color: "#fff", weight: 1, dashArray: "4 4", interactive: false }).addTo(handlesLayer);
  t.points.forEach((p, i) => {
    const extras = p as DraftPoint;
    const handle = L.marker([p.lat, p.lon], {
      icon: L.divIcon({
        html: String(i + 1),
        className: `waypoint${i === 0 && t.kind !== "shape" ? " first" : ""}${extras.wait || extras.orbit ? " wait" : ""}${extras.arrive !== undefined ? " pinned" : ""}${selectedPoint === i ? " current" : ""}`,
        // Bigger on a phone, to be easy to grab with a finger.
        iconSize: phoneMode() ? [26, 26] : [18, 18],
        iconAnchor: phoneMode() ? [13, 13] : [9, 9],
      }),
      draggable: true,
      keyboard: false,
      zIndexOffset: 500,
      title: `Point ${i + 1}. Long-press or right-click to delete.`,
      bubblingMouseEvents: false,
    }).addTo(handlesLayer);
    handle.on("drag", () => {
      const pts = t.points.map((q, j) => (j === i ? handle.getLatLng() : L.latLng(q.lat, q.lon)));
      if (t.shape === "rectangle" && pts.length === 2) {
        const [a, b] = pts;
        line.setLatLngs([a, [a.lat, b.lng], b, [b.lat, a.lng], a]);
      } else line.setLatLngs(closed ? [...pts, pts[0]] : pts);
    });
    showSnapWhileDragging(handle, { kind: t.kind, id: t.id, index: i });
    handle.on("dragend", () => changePoints(t, (pts) => Object.assign(pts[i], snapPoint(latLon(handle.getLatLng()), { kind: t.kind, id: t.id, index: i }))));
    handle.on("contextmenu", () => deletePoint(t, i));
    handle.on("click", () => {
      if (Date.now() < ignoreMapClickUntil) return;
      if (tool !== "select" && placeOnItem(latLon(handle.getLatLng()))) return;
      selectPoint(i);
      showTab("selected");
    });
    // Long-press to delete, on touch screens.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const el = handle.getElement();
    if (el) {
      el.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch" || e.pointerType === "pen") timer = setTimeout(() => deletePoint(t, i), 650);
      });
      for (const ev of ["pointerup", "pointercancel"]) el.addEventListener(ev, () => clearTimeout(timer));
    }
    handle.on("dragstart", () => clearTimeout(timer));
  });
}

/** A circle's centre and a handle on its edge to set the radius. */
function drawCircleHandles(t: PointTarget) {
  const sh = shapeById(t.id);
  const centre = t.points[0];
  if (!sh || !centre) return;
  const ring = L.circle([centre.lat, centre.lon], { radius: sh.radius ?? 100, color: "#fff", weight: 1, dashArray: "4 4", fill: false, interactive: false }).addTo(handlesLayer);
  const icon = (text: string) => L.divIcon({ html: text, className: "waypoint", iconSize: phoneMode() ? [26, 26] : [18, 18], iconAnchor: phoneMode() ? [13, 13] : [9, 9] });
  const middle = L.marker([centre.lat, centre.lon], { icon: icon("+"), draggable: true, keyboard: false, zIndexOffset: 500, title: "Centre: drag to move", bubblingMouseEvents: false }).addTo(handlesLayer);
  const edgeAt = (c: LatLon, r: number) => destination(c, 90, r);
  const e0 = edgeAt(centre, sh.radius ?? 100);
  const edge = L.marker([e0.lat, e0.lon], { icon: icon("↔"), draggable: true, keyboard: false, zIndexOffset: 500, title: "Edge: drag to change the radius", bubblingMouseEvents: false }).addTo(handlesLayer);
  middle.on("drag", () => {
    ring.setLatLng(middle.getLatLng());
    const e = edgeAt(latLon(middle.getLatLng()), ring.getRadius());
    edge.setLatLng([e.lat, e.lon]);
  });
  showSnapWhileDragging(middle, { kind: "shape", id: t.id, index: 0 });
  middle.on("dragend", () => changePoints(t, (pts) => (pts[0] = snapPoint(latLon(middle.getLatLng()), { kind: "shape", id: t.id, index: 0 }))));
  edge.on("drag", () => ring.setRadius(Math.max(1, map.distance(middle.getLatLng(), edge.getLatLng()))));
  edge.on("dragend", () => changeItem<DraftShape>("shape", t.id, (x) => (x.radius = Math.round(ring.getRadius()))));
}

/** A long-press ends with the finger lifting, which mustn't count as a tap on the map. */
let ignoreMapClickUntil = 0;

function deletePoint(t: { kind: PointTarget["kind"]; id: string }, i: number) {
  ignoreMapClickUntil = Date.now() + 800;
  if (selectedPoint !== null && selectedPoint >= i) selectedPoint = selectedPoint === i ? null : selectedPoint - 1;
  changePoints(t, (pts) => pts.splice(i, 1));
  toast(`Point ${i + 1} deleted. Undo brings it back.`);
}

function appendPoint(tapped: LatLon) {
  const t = pointTarget();
  if (!t) return toast("Select an Actor, Route or Shape first.", true);
  const p = snapPoint(tapped);
  if (t.shape === "circle") return changePoints(t, (pts) => pts.splice(0, pts.length, { ...p }));
  if (t.shape === "rectangle") return changePoints(t, (pts) => (pts.length >= 2 ? pts.splice(0, pts.length, { ...p }) : pts.push({ ...p })));
  const air = t.kind === "actor" && parseCotType(actorById(t.id)!.type)?.dimension === "A";
  changePoints(t, (pts) => pts.push(air && !pts.length ? { ...p, alt: 305 } as DraftPoint : { ...p }));
}

/** Add a point where a selected Path, Route, polygon or line was tapped. */
function insertPoint(t: PointTarget, p: LatLon) {
  const pts = t.shape === "polygon" ? [...t.points, t.points[0]] : t.points;
  let best = { index: -1, distance: Infinity, point: p };
  for (let i = 0; i < pts.length - 1; i++) {
    const c = closestOnSegment(p, pts[i], pts[i + 1]);
    if (c.distance < best.distance) best = { index: i, distance: c.distance, point: c.point };
  }
  if (best.index < 0) return;
  changePoints(t, (list) => list.splice(best.index + 1, 0, { ...best.point }));
}

map.on("click", (e: L.LeafletMouseEvent) => {
  if (Date.now() < ignoreMapClickUntil) return;
  const p = latLon(e.latlng);
  if (wizardTakesClick(p)) return;
  if (tool === "tap") return appendPoint(p);
  if (tool === "marker") return addMarkerAt(snapPoint(p));
  if (tool === "measure") return addMeasurePoint(p);
  if (tool === "anchor") {
    change((d) => (d.anchor = p));
    return setTool("select");
  }
  if (selection) select(null, { showEditor: false });
});

// ---- Snapping to existing points, and measuring ------------------------------------

/** How near (in pixels) a point must be dropped to another to land exactly on it. */
const SNAP_PIXELS = 15;
const SNAP_KEY = "taktraining.builder.snap";
let snapOn = localStorage.getItem(SNAP_KEY) !== "off";
const snapButton = $("snap-toggle");
function setSnap(on: boolean) {
  snapOn = on;
  snapButton.setAttribute("aria-pressed", String(on));
  localStorage.setItem(SNAP_KEY, on ? "on" : "off");
}
setSnap(snapOn);
snapButton.addEventListener("click", () => {
  setSnap(!snapOn);
  toast(snapOn ? "Points snap to nearby markers, waypoints and corners." : "Snapping off: points go exactly where you put them.");
});

/** What's being moved, so it doesn't snap to itself. */
interface SnapSkip {
  kind: string;
  id: string;
  /** Only this point of the item; without it, none of the item's points. */
  index?: number;
}

/** Every point something could snap to: markers, waypoints, Route points, corners, circle centres, the Anchor. */
function snapTargets(skip?: SnapSkip): LatLon[] {
  const out: LatLon[] = [];
  const add = (kind: string, id: string, pts: LatLon[]) =>
    pts.forEach((p, i) => {
      if (skip && skip.kind === kind && skip.id === id && (skip.index === undefined || skip.index === i)) return;
      out.push(p);
    });
  for (const m of draft.markers) add("marker", m.id, [m]);
  for (const a of draft.actors) add("actor", a.id, a.path.points);
  for (const r of draft.routes) add("route", r.id, r.points);
  for (const sh of draft.shapes) {
    if (sh.kind === "rectangle" && sh.points.length === 2) {
      if (!(skip?.kind === "shape" && skip.id === sh.id)) out.push(...rectangleCorners(sh.points[0], sh.points[1]));
    } else add("shape", sh.id, sh.points);
  }
  if (draft.anchor) out.push(draft.anchor);
  return out;
}

/** The point to use for `p`: an existing point within a fingertip of it, when snapping is on. */
function snapPoint(p: LatLon, skip?: SnapSkip): LatLon {
  const near = nearestSnap(p, skip);
  return near ? { lat: near.lat, lon: near.lon } : p;
}

function nearestSnap(p: LatLon, skip?: SnapSkip): LatLon | undefined {
  if (!snapOn) return undefined;
  const at = map.latLngToContainerPoint([p.lat, p.lon]);
  let best: LatLon | undefined;
  let bestPixels = SNAP_PIXELS;
  for (const q of snapTargets(skip)) {
    const d = at.distanceTo(map.latLngToContainerPoint([q.lat, q.lon]));
    if (d < bestPixels) {
      best = q;
      bestPixels = d;
    }
  }
  return best;
}

const snapRing = L.circleMarker([0, 0], { radius: 11, color: "#ffd60a", weight: 2, fill: false, interactive: false });
/** A ring round the point a dragged handle will snap to. */
function showSnapWhileDragging(m: L.Marker, skip: SnapSkip) {
  m.on("drag", () => {
    const near = nearestSnap(latLon(m.getLatLng()), skip);
    if (near) snapRing.setLatLng([near.lat, near.lon]).addTo(map);
    else snapRing.remove();
  });
  m.on("dragend", () => snapRing.remove());
}

let measurePoints: LatLon[] = [];
const measureLayer = L.layerGroup().addTo(map);

function addMeasurePoint(p: LatLon) {
  measurePoints.push(snapPoint(p));
  renderMeasure();
}

function renderMeasure() {
  measureLayer.clearLayers();
  if (measurePoints.length) {
    const style = { color: "#ffd60a", weight: 3, interactive: false };
    L.polyline(measurePoints.map((p) => [p.lat, p.lon] as L.LatLngTuple), { ...style, dashArray: "8 6" }).addTo(measureLayer);
    let total = 0;
    measurePoints.forEach((p, i) => {
      L.circleMarker([p.lat, p.lon], { ...style, radius: 4, fillOpacity: 1 }).addTo(measureLayer);
      if (!i) return;
      total += distance(measurePoints[i - 1], p);
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "measure-label", html: formatDistance(total), iconSize: undefined, iconAnchor: [-8, 10] }), interactive: false, keyboard: false }).addTo(measureLayer);
    });
  }
  renderHint();
}

/** What the ruler shows: the last leg's length and bearing, and the total. */
function measureText(): string {
  const n = measurePoints.length;
  if (!n) return "Tap the map to measure from there. Right-click or long-press undoes the last point; choose Measure again to finish.";
  if (n === 1) return "Tap where to measure to.";
  const [a, b] = measurePoints.slice(-2);
  const leg = `${formatDistance(distance(a, b))} at ${String(Math.round(bearing(a, b)) % 360).padStart(3, "0")}° true`;
  return n === 2 ? leg : `Last leg ${leg}. Total ${formatDistance(lengthOf(measurePoints))}.`;
}

map.on("contextmenu", () => {
  if (tool !== "measure" || !measurePoints.length) return;
  measurePoints.pop();
  renderMeasure();
});

/** The last few Chat Messages before the playhead, over the map. */
function renderChatFeed(chats: { at: number; callsign: string; text: string }[]) {
  const recent = chats.filter((c) => c.at > playhead - 120).slice(-3);
  const feed = $("chat-feed");
  feed.hidden = !recent.length;
  feed.replaceChildren(...recent.map((c) => h("div", {}, h("time", {}, fmt(c.at)), h("b", {}, `${c.callsign}: `), c.text)));
}

/** Move the Actors' symbols to where they are at the playhead. */
function updatePlayhead() {
  const shown = preview ? snapshotAt(preview, playhead, undefined) : { actors: [], markers: [], routes: [], shapes: [], alerts: [], chats: [] };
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
  for (const t of timedLayers) {
    const up = t.at <= playhead && (t.until === undefined || t.until > playhead);
    t.layer.setStyle({ opacity: up ? t.opacity : t.opacity * 0.3, fillOpacity: up ? t.fillOpacity : t.fillOpacity * 0.3 });
  }
  const alerting = new Set(shown.alerts.map((x) => x.actor));
  for (const [id, m] of actorMarkers) m.getElement()?.classList.toggle("alerting", alerting.has(id));
  renderChatFeed(shown.chats);
  const total = duration();
  $("clock").textContent = `${fmt(playhead)} / ${fmt(total)}`;
  phonePlayhead(playhead, total);
  positionPlayhead();
}

function fitDraft() {
  const pts: L.LatLngTuple[] = [
    ...draft.actors.flatMap((a) => a.path.points.map((p) => [p.lat, p.lon] as L.LatLngTuple)),
    ...draft.markers.map((m) => [m.lat, m.lon] as L.LatLngTuple),
    ...[...draft.routes, ...draft.shapes].flatMap((x) => x.points.map((p) => [p.lat, p.lon] as L.LatLngTuple)),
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
  const follower = selectedActor()?.follow;
  if ((t === "draw" || t === "tap") && !pointTarget() && !follower) {
    toast("Select an Actor, Route or Shape first, or add one.", true);
    t = "select";
  }
  if ((t === "draw" || t === "tap") && follower) {
    toast(`This Actor follows ${actorById(follower.actor)?.callsign ?? "another"}'s Path. Change "Moves" to give it its own.`, true);
    t = "select";
  }
  if (t !== "measure" && measurePoints.length) {
    measurePoints = [];
    renderMeasure();
  }
  tool = t;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".map-tools button[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === t));
  $("draw-overlay").hidden = t !== "draw";
  map.getContainer().style.cursor = t === "tap" || t === "marker" || t === "anchor" || t === "measure" ? "crosshair" : "";
  renderEditor();
  renderHint();
  for (const m of markerMarkers.values()) {
    if (t === "select") m.dragging?.enable();
    else m.dragging?.disable();
  }
  phoneToolChanged(t);
}

for (const b of document.querySelectorAll<HTMLButtonElement>(".map-tools button[data-tool]")) {
  b.addEventListener("click", () => setTool(tool === b.dataset.tool && tool !== "select" ? "select" : (b.dataset.tool as Tool)));
}

function renderHint() {
  const t = pointTarget();
  const name = t?.name ?? "it";
  const shapeHints: Record<ShapeKind, string> = {
    circle: "Draw round the area, or from the centre outwards. Or tap its centre.",
    rectangle: "Draw round the area, or from one corner to the opposite one. Or tap two corners.",
    polygon: "Draw round the area with your finger, a stylus or the mouse.",
    line: "Draw the line with your finger, a stylus or the mouse.",
  };
  const hints: Partial<Record<Tool, string>> = {
    draw: t?.shape
      ? `${shapeHints[t.shape]} Two fingers pan and zoom.`
      : t?.points.length
        ? `Draw to change ${name}. Start on one point and end on another to redraw just that part, or start at the end to extend it. Two fingers pan and zoom.`
        : `Draw ${name} with your finger, a stylus or the mouse. Two fingers pan and zoom.`,
    tap: t?.shape === "circle" ? "Tap the map to place the circle's centre."
      : t?.shape === "rectangle" ? "Tap two opposite corners."
      : `Tap the map to add points to the end of ${name}.`,
    marker: "Tap the map to place the marker.",
    measure: measureText(),
    anchor: "Tap the map to place the Anchor.",
  };
  let text = hints[tool];
  if (!text && t && !t.points.length) text = `${t.name} isn't on the map yet: use Draw or Tap points.`;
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

/** Turn a stroke into points: a new Path, Route or Shape, an extension, or a redrawn part. */
function applyStroke(raw: LatLon[]) {
  const t = pointTarget();
  if (!t) return setTool("select");
  const first = raw[0];
  const end = raw.at(-1)!;
  // A stroke that comes back near where it began goes round an area.
  const extent = Math.max(...raw.map((p) => distance(first, p)));
  const roundTrip = raw.length > 4 && distance(first, end) < extent * 0.25;

  if (t.shape === "circle") {
    let centre = first;
    let radius = distance(first, end);
    if (roundTrip) {
      centre = { lat: raw.reduce((s, p) => s + p.lat, 0) / raw.length, lon: raw.reduce((s, p) => s + p.lon, 0) / raw.length };
      radius = raw.reduce((s, p) => s + distance(centre, p), 0) / raw.length;
    }
    changeItem<DraftShape>("shape", t.id, (x) => {
      x.points = [centre];
      x.radius = Math.max(1, Math.round(radius));
    });
    return finishStroke(`Circle of ${Math.round(radius)} m. Drag its centre or edge to adjust.`);
  }
  if (t.shape === "rectangle") {
    const corners = roundTrip
      ? [
          { lat: Math.min(...raw.map((p) => p.lat)), lon: Math.min(...raw.map((p) => p.lon)) },
          { lat: Math.max(...raw.map((p) => p.lat)), lon: Math.max(...raw.map((p) => p.lon)) },
        ]
      : [first, end];
    changeItem<DraftShape>("shape", t.id, (x) => (x.points = corners));
    return finishStroke("Rectangle drawn. Drag its corners to adjust.");
  }

  const drawn: DraftPoint[] = simplify(raw, toleranceForTarget(t)).map((p) => ({ lat: p.lat, lon: p.lon }));
  if (t.shape === "polygon") {
    if (drawn.length > 3 && distance(drawn[0], drawn.at(-1)!) < extent * 0.25) drawn.pop(); // it closes itself
    if (drawn.length < 3) return toast("Draw round the area to make a polygon.", true);
    changePoints(t, (pts) => pts.splice(0, pts.length, ...drawn));
    return finishStroke(`Polygon with ${drawn.length} corners.`);
  }

  const pts = t.points;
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
  const what = t.kind === "actor" ? "waypoints" : "points";
  // Free ends land on a nearby marker, waypoint or corner.
  const own = { kind: t.kind, id: t.id };
  const snapStart = () => (drawn[0] = { ...drawn[0], ...snapPoint(drawn[0], own) });
  const snapEnd = () => (drawn[drawn.length - 1] = { ...drawn.at(-1)!, ...snapPoint(drawn.at(-1)!, own) });
  let fresh = false;

  let next: DraftPoint[];
  let message: string;
  if (!pts.length) {
    snapStart();
    snapEnd();
    fresh = true;
    if (t.kind === "actor" && parseCotType(actorById(t.id)!.type)?.dimension === "A") drawn[0].alt = 305; // 1,000 ft
    next = drawn;
    message = t.kind === "actor"
      ? `${t.name} has ${drawn.length} waypoints. Set its speed, or drag waypoints to adjust.`
      : `${t.name} has ${drawn.length} ${what}. Drag them to adjust.`;
  } else if (from >= 0 && to >= 0 && from !== to) {
    // Redraw the part between two points, keeping both.
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const middle = (from < to ? drawn : [...drawn].reverse()).slice(1, -1);
    next = [...pts.slice(0, lo + 1), ...middle, ...pts.slice(hi)];
    message = `Redrew ${t.name} between ${what} ${lo + 1} and ${hi + 1}.`;
  } else if (from === pts.length - 1) {
    snapEnd();
    next = [...pts, ...drawn.slice(1)];
    message = `Extended ${t.name}.`;
  } else if (to === 0) {
    snapStart();
    next = [...drawn.slice(0, -1), ...pts];
    message = `Extended the start of ${t.name}.`;
  } else {
    if (!confirm(`Replace all of ${t.name} with this one?\n\nTo redraw only part of it, start on one point and end on another.`)) return;
    snapStart();
    snapEnd();
    fresh = true;
    next = drawn;
    message = `Replaced ${t.name}.`;
  }
  changePoints(t, (list, item) => {
    list.splice(0, list.length, ...next);
    if (fresh && "snapped" in item) delete item.snapped;
  });
  finishStroke(message);
}

function finishStroke(message: string) {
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
    rows.push(laneRow("actor", { id: a.id, label: a.callsign, color: itemColor(a) }, bar));
  }
  // Markers, Routes, Shapes and alerts: a bar from when it appears to when it goes.
  const spanBar = (kind: "marker" | "route" | "shape" | "alert", item: { id: string; at: number; until?: number }, name: string, color: string, gone: string) => {
    const end = item.until ?? total;
    const bar = h("div", {
      class: `bar ${kind}`,
      style: `left:${xOf(item.at)}px;width:${Math.max(6, xOf(end) - xOf(item.at))}px`,
      title: `${name}: ${fmt(item.at)}${item.until !== undefined ? ` to ${fmt(item.until)}` : `, ${gone}`}. Drag to move; drag the right edge to set when it goes.`,
    });
    const endEdge = h("div", { class: "edge end" });
    bar.append(endEdge);
    dragTime(bar, item.at, (t) => (bar.style.left = `${xOf(t)}px`), (t, moved) => {
      if (!moved) return select({ kind, id: item.id }, { pan: true });
      changeItem<{ at: number; until?: number }>(kind, item.id, (x) => {
        if (x.until !== undefined) x.until += t - x.at;
        x.at = t;
      });
    });
    dragTime(endEdge, end, (t) => (bar.style.width = `${Math.max(6, xOf(t) - xOf(item.at))}px`), (t, moved) => {
      if (moved) changeItem<{ at: number; until?: number }>(kind, item.id, (x) => (x.until = Math.max(x.at + 1, t)));
    });
    rows.push(laneRow(kind, { id: item.id, label: name, color }, bar));
  };
  for (const m of draft.markers.filter(shownBySide)) spanBar("marker", m, m.callsign, itemColor(m), "stays");
  for (const r of draft.routes.filter(shownBySide)) spanBar("route", r, r.name || "Route", r.color, "stays");
  for (const sh of draft.shapes.filter(shownBySide)) spanBar("shape", sh, sh.label || SHAPE_NAMES[sh.kind], sh.color, "stays");
  for (const al of draft.alerts) {
    const actor = actorById(al.actor);
    if (!eventShown(al, al.actor)) continue;
    spanBar("alert", al, `${actor?.callsign ?? "?"} ${ALERT_NAMES[al.kind]}`, "#ff3b30", "until the end");
  }
  // Chat Messages: one lane, a dot for each message.
  const chats = draft.chats.filter((c) => eventShown(c, c.from));
  if (chats.length) {
    const track = h("div", { class: "track" });
    for (const c of chats) {
      const dot = h("div", {
        class: `chat-dot${selection?.kind === "chat" && selection.id === c.id ? " selected" : ""}`,
        style: `left:${xOf(c.at)}px`,
        title: `${fmt(c.at)} ${actorById(c.from)?.callsign ?? "?"}: ${c.text}`,
      });
      dragTime(dot, c.at, (t) => (dot.style.left = `${xOf(t)}px`), (t, moved) => {
        if (moved) changeItem<DraftChat>("chat", c.id, (x) => (x.at = t));
        else select({ kind: "chat", id: c.id });
      });
      track.append(dot);
    }
    scrubber(track);
    rows.push(h("div", { class: "lane", "aria-selected": String(selection?.kind === "chat") },
      h("span", { class: "lane-label", title: "Chat Messages" }, h("span", { class: "side-dot", style: "background:#ccc" }), "💬 Chat"),
      track,
    ));
  }
  if (!rows.length) rows.push(h("div", { class: "lane" }, h("span", { class: "lane-label muted" }, "Nothing yet"), h("div", { class: "track" })));
  $("lane-rows").replaceChildren(...rows);
  renderEventList();
  positionPlayhead();
}

function laneRow(kind: ItemKind, item: { id: string; label: string; color: string }, bar: HTMLElement) {
  const track = h("div", { class: "track" }, bar);
  scrubber(track);
  return h("div", { class: "lane", "aria-selected": String(selection?.kind === kind && selection.id === item.id) },
    h("span", { class: "lane-label", onclick: () => select({ kind, id: item.id }, { pan: true }), title: item.label },
      h("span", { class: "side-dot", style: `background:${item.color}` }), item.label),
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
  for (const r of draft.routes.filter(shownBySide)) {
    const sel = { kind: "route" as const, id: r.id };
    events.push({ t: r.at, text: `Route ${r.name} appears`, sel });
    if (r.until !== undefined) events.push({ t: r.until, text: `Route ${r.name} is removed`, sel });
  }
  for (const sh of draft.shapes.filter(shownBySide)) {
    const sel = { kind: "shape" as const, id: sh.id };
    const name = sh.label || `A ${sh.kind}`;
    events.push({ t: sh.at, text: `${name} appears`, sel });
    if (sh.until !== undefined) events.push({ t: sh.until, text: `${name} is removed`, sel });
  }
  for (const al of draft.alerts.filter((x) => eventShown(x, x.actor))) {
    const sel = { kind: "alert" as const, id: al.id };
    const who = actorById(al.actor)?.callsign ?? "?";
    events.push({ t: al.at, text: `🚨 ${who} sends ${ALERT_NAMES[al.kind]}`, sel });
    if (al.until !== undefined) events.push({ t: al.until, text: `${who} cancels the alert`, sel });
  }
  for (const c of draft.chats.filter((x) => eventShown(x, x.from))) {
    events.push({ t: c.at, text: `💬 ${actorById(c.from)?.callsign ?? "?"}: ${c.text}`, sel: { kind: "chat", id: c.id } });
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
              const kind = kindOfId(i.itemId);
              if (!kind) return;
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

// Popovers open below the header, which wraps onto more rows on narrow screens.
const header = document.querySelector("header")!;
new ResizeObserver(() => document.body.style.setProperty("--header-height", `${header.offsetHeight}px`)).observe(header);

/** Errors stop a Scenario leaving the Builder: show them and say so. */
function blockedByErrors(doing: string): boolean {
  if (!issues.some((i) => i.level === "error")) return false;
  $("issues-panel").hidden = false;
  $("issues-button").setAttribute("aria-expanded", "true");
  toast(`Fix the errors before ${doing}.`, true);
  return true;
}
const warningsNote = () => (issues.length ? ` (${issues.length} warning${issues.length === 1 ? "" : "s"})` : "");

/**
 * Saves a file: a download in a browser; in the app (a WebView can't download), the
 * app asks where to save it. Returns where it went, or null if it didn't.
 */
async function saveBytes(name: string, bytes: Uint8Array, type = "application/zip"): Promise<string | null> {
  if (IN_APP) {
    try {
      return await appBridge().saveFile(name, bytes, type);
    } catch (err) {
      toast((err as Error).message, true);
      return null;
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** Fire and incident icons need the iconset on Participants' TAK Clients. */
const usesIconset = () => [...draft.actors, ...draft.markers].some((x) => iconAt(x.icon));
const iconsetReminder = () => (usesIconset() ? " It uses fire or incident icons: Participants' TAK Clients need the TAK Training iconset (Download the iconset, under Symbol) to show them." : "");

async function downloadIconset() {
  try {
    const saved = await saveBytes(ICONSET_FILE, await makeIconsetZip());
    if (saved) toast(`Saved ${saved}. Import it on each TAK Client (in ATAK: Import → Local SD; CloudTAK and WinTAK have their own iconset import). Then fire and incident icons show on their maps.`);
  } catch (err) {
    toast(`Couldn't make the iconset: ${(err as Error).message}`, true);
  }
}

$("export").addEventListener("click", async () => {
  if (blockedByErrors("exporting")) return;
  try {
    const folder = folderName(draft);
    const saved = await saveBytes(`${folder}.zip`, writeScenarioZip(folder, toYaml(draft)));
    if (!saved) return;
    toast(IN_APP
      ? `Saved ${saved}${warningsNote()}. Share it to another tablet and use Import Scenario (.zip) there.${iconsetReminder()}`
      : `Exported ${saved}${warningsNote()}. In the Presenter app, tap Import Scenario (.zip).${iconsetReminder()}`);
  } catch (err) {
    toast(`Couldn't export: ${(err as Error).message}`, true);
  }
});

// A drawing of the Scenario for Google Earth, ATAK and GIS tools, not one the Presenter plays.
$("export-kml").addEventListener("click", async () => {
  try {
    const timed = preview !== null;
    const saved = await saveBytes(`${folderName(draft)}.kml`, new TextEncoder().encode(draftToKml(draft)), KML_TYPE);
    if (!saved) return;
    toast(timed
      ? `Saved ${saved}. Open it in Google Earth and use the time slider to watch the Actors move; times count from now as the start of the Run.`
      : `Saved ${saved}, without Actor movement: fix the errors under Issues for timed tracks.`);
  } catch (err) {
    toast(`Couldn't export KML: ${(err as Error).message}`, true);
  }
});

// ---- On the tablet: the library and Test Run ------------------------------------
// Inside the Presenter app the Builder sits next to the console and shares its storage.

declare const __IN_APP__: boolean;
const IN_APP = typeof __IN_APP__ !== "undefined" && __IN_APP__;
let bridgeInstance: ReturnType<typeof nativeBridge> | undefined;
const appBridge = () => (bridgeInstance ??= nativeBridge());

/** Which library entry each draft was added as, so adding again updates it quietly. */
const LIBRARY_KEYS = "taktraining.builder.library-keys";
const libraryKeys = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(LIBRARY_KEYS) ?? "{}");
  } catch {
    return {};
  }
};

/** Go to the console, keeping the Builder in the back history when it came from there. */
function toConsole(query = "") {
  location.href = `index.html${query}`;
}

if (IN_APP) {
  for (const id of ["to-presenter", "test-run", "add-to-library"]) $(id).hidden = false;
  $("export").textContent = "Save zip";
  $("export").className = "secondary";
  $("export").title = "Save the Scenario as a zip, to share it with another tablet";
  document.body.classList.add("in-app");

  $("to-presenter").addEventListener("click", () => {
    persist();
    if (document.referrer.endsWith("/index.html") && window.history.length > 1) window.history.back();
    else toConsole();
  });

  $("add-to-library").addEventListener("click", () => {
    if (blockedByErrors("adding it to the library")) return;
    const key = libraryKeys()[draft.id] ?? folderName(draft);
    const text = toYaml(draft);
    const existing = libraryText(key);
    if (existing !== undefined && libraryKeys()[draft.id] !== key && existing !== text) {
      if (!confirm(`The library already has a Scenario called "${key}". Replace it with this one?`)) return;
    }
    try {
      saveToLibrary(key, text);
      localStorage.setItem(LIBRARY_KEYS, JSON.stringify({ ...libraryKeys(), [draft.id]: key }));
      toast(`"${draft.name}" is in the library${warningsNote()}. Tap ← Presenter to run it. Adding it again updates it.`);
    } catch (err) {
      toast(`Couldn't add it: ${(err as Error).message}`, true);
    }
  });

  $("test-run").addEventListener("click", () => {
    if (blockedByErrors("a Test Run")) return;
    persist();
    stopPlaying();
    offerTestRun({ yaml: toYaml(draft), draftId: draft.id, ...(draft.anchor ? { designAnchor: draft.anchor } : {}) });
    toConsole("?test");
  });
}

/** The app's back button: close what's open before leaving the page. */
(window as unknown as { onAppBack: () => boolean }).onAppBack = () => {
  const open = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (open) {
    open.close();
    return true;
  }
  if (!$("issues-panel").hidden) {
    $("issues-panel").hidden = true;
    return true;
  }
  if (phoneBack()) return true;
  if (wizardBack()) return true;
  if (tool !== "select") {
    setTool("select");
    return true;
  }
  persist();
  return false;
};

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
$("wizard-draft").addEventListener("click", startWizard);

// ---- The wizard ---------------------------------------------------------------------

function startWizard() {
  if (wizardOpen()) return;
  stopPlaying();
  setTool("select");
  select(null, { showEditor: false });
  $("issues-panel").hidden = true;
  document.querySelector("aside")!.classList.add("wizard-open");
  const panel = $("wizard-panel");
  panel.hidden = false;
  openWizard({
    map,
    panel,
    snapper: async (pts, profile) => (await snapToRoads(pts.map((p) => ({ ...p })), routingUrl(profile))) as DraftPoint[],
    toast,
    built: ({ draft: d, unsnapped }) => {
      loadDraft(d);
      showTab("items");
      if (unsnapped.length) toast(`Built "${d.name}", but ${unsnapped.length} Path${unsnapped.length > 1 ? "s and Routes" : " or Route"} couldn't be snapped to roads (${unsnapped[0].reason}). Issues lists them: select each and tap Snap to roads.`, true);
      else {
        const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
        toast(`Built "${d.name}": ${n(d.actors.length, "Actor")}, ${n(d.markers.length + d.routes.length + d.shapes.length, "other item")} and ${n(d.cues.length, "Cue")}. Press ▶ to preview it.`);
      }
    },
    closed: () => {
      document.querySelector("aside")!.classList.remove("wizard-open");
      panel.hidden = true;
      refresh();
    },
  });
  renderStartCard();
}
$("start-wizard").addEventListener("click", startWizard);
$("start-actor").addEventListener("click", () => {
  startCardDismissed = draft.id;
  renderStartCard();
  $("add-actor").click();
});
$("start-sample").addEventListener("click", () => $("sample-draft").click());
$("sample-draft").addEventListener("click", () => {
  const d = fromScenario(parseScenario(sampleYaml, "sample"), latLon(map.getCenter()));
  loadDraft(d);
});

// ---- Importing KML and GPX -------------------------------------------------------

let pendingImport: { name: string; data: Imported } | null = null;
let importActorType = "a-f-G-U-C";

$("import-geo").addEventListener("click", () => $<HTMLInputElement>("import-geo-file").click());
$("import-geo-file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const data = readGeoFile(file.name, new Uint8Array(await file.arrayBuffer()));
    const { lines, polygons, points } = data;
    if (!lines.length && !polygons.length && !points.length) return toast(`${file.name} has no lines, areas or points the Builder can use.`, true);
    pendingImport = { name: file.name, data };
    openImportDialog();
  } catch (err) {
    toast(err instanceof ImportError ? err.message : `Couldn't read ${file.name}: ${(err as Error).message}`, true);
  }
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function openImportDialog() {
  if (!pendingImport) return;
  const { lines, polygons, points } = pendingImport.data;
  $("import-title").textContent = `Import ${pendingImport.name}`;
  const timed = lines.filter((l) => l.points.every((p) => p.time !== undefined)).length;
  $("import-summary").textContent = [
    lines.length ? plural(lines.length, "line") + (timed ? ` (${timed} recorded with times)` : "") : "",
    polygons.length ? plural(polygons.length, "area") : "",
    points.length ? plural(points.length, "point") : "",
  ].filter(Boolean).join(", ") + `. They appear at ${fmt(playhead)}, the playhead.`;
  $("import-lines-row").hidden = !lines.length;
  $("import-polygons-row").hidden = !polygons.length;
  $("import-points-row").hidden = !points.length;
  // Recorded tracks most likely show something moving.
  $<HTMLSelectElement>("import-lines").value = timed ? "actors" : "routes";
  const unit = unitFor(importActorType);
  $("import-speed-row").firstChild!.textContent = `Speed where the file has no times (${unit})`;
  $<HTMLInputElement>("import-speed").value = String(Number(toUnit(defaultsFor(parseCotType(importActorType)?.dimension).speed, unit).toFixed(1)));
  $("import-speed-row").hidden = timed === lines.length;
  renderImportSymbol();
  $<HTMLDialogElement>("import-dialog").showModal();
}

function renderImportSymbol() {
  $("import-symbol").replaceChildren(iconImage(importActorType, 30), h("span", {}, describeType(importActorType)));
  $("import-actor-fields").hidden = $<HTMLSelectElement>("import-lines").value !== "actors" || $("import-lines-row").hidden;
}
$("import-lines").addEventListener("change", renderImportSymbol);
$("import-symbol").addEventListener("click", () =>
  openSymbolPicker({ title: "Symbol for the imported Actors", current: importActorType }, (type) => {
    importActorType = type;
    renderImportSymbol();
  }),
);

$("import-go").addEventListener("click", () => {
  if (!pendingImport) return;
  const unit = unitFor(importActorType);
  const speed = fromUnit(Number($<HTMLInputElement>("import-speed").value) || toUnit(defaultsFor(parseCotType(importActorType)?.dimension).speed, unit), unit);
  const data = pendingImport.data;
  let added: string[] = [];
  change((d) => {
    added = addImported(d, data, {
      lines: $<HTMLSelectElement>("import-lines").value as LinesAs,
      polygons: $<HTMLSelectElement>("import-polygons").value as "shapes" | "skip",
      points: $<HTMLSelectElement>("import-points").value as "markers" | "skip",
      at: Math.round(playhead),
      actorType: importActorType,
      speed,
    });
    const side = sideOfAuthor().side;
    if (side) for (const x of [...d.actors, ...d.markers, ...d.routes, ...d.shapes]) if (added.includes(x.id)) x.side = side;
  });
  pendingImport = null;
  if (!added.length) return toast("Nothing was imported.");
  fitDraft();
  showTab("items");
  toast(`Imported ${plural(added.length, "item")}. Undo takes them out again.`);
});

$("settings").addEventListener("click", () => {
  const service = serviceForUrl(settings.tileUrl || OSM_TILES);
  $<HTMLSelectElement>("tile-service").value = service?.id ?? "custom";
  $<HTMLInputElement>("tile-url").value = service ? "" : settings.tileUrl;
  $<HTMLInputElement>("tile-attribution").value = service ? "" : settings.tileAttribution;
  showCustomTiles();
  $<HTMLSelectElement>("unit").value = settings.unit;
  $<HTMLInputElement>("driving-url").value = settings.drivingUrl;
  $<HTMLInputElement>("walking-url").value = settings.walkingUrl;
  $<HTMLInputElement>("driving-url").placeholder = DEFAULT_ROUTING.driving;
  $<HTMLInputElement>("walking-url").placeholder = DEFAULT_ROUTING.walking;
  showAiSettings();
  $<HTMLDialogElement>("settings-dialog").showModal();
});
$<HTMLSelectElement>("ai-model").replaceChildren(...AI_MODELS.map((m) => h("option", { value: m.id }, m.name)));
let forgetAiKey = false;
function showAiSettings() {
  const ai = loadAiSettings();
  forgetAiKey = false;
  $<HTMLInputElement>("ai-key").value = "";
  $<HTMLSelectElement>("ai-model").value = ai.model;
  $("ai-key-saved").textContent = ai.key ? `Saved key: ${maskKey(ai.key)}. Type a new one to replace it.` : "No key saved.";
  $<HTMLButtonElement>("ai-forget").disabled = !ai.key;
}
$("open-notices").addEventListener("click", () => void showNotices());
$("ai-forget").addEventListener("click", () => {
  forgetAiKey = true;
  $<HTMLInputElement>("ai-key").value = "";
  $("ai-key-saved").textContent = "The key will be forgotten when you tap Save.";
  $<HTMLButtonElement>("ai-forget").disabled = true;
});
$<HTMLSelectElement>("tile-service").replaceChildren(
  ...TILE_SERVICES.map((s) => h("option", { value: s.id }, s.name + (s.url === OSM_TILES ? " (the default)" : ""))),
  h("option", { value: "custom" }, "Your own tile service"),
);
const showCustomTiles = () => ($("custom-tiles").hidden = $<HTMLSelectElement>("tile-service").value !== "custom");
$("tile-service").addEventListener("change", showCustomTiles);

$("save-settings").addEventListener("click", (e) => {
  const chosen = TILE_SERVICES.find((s) => s.id === $<HTMLSelectElement>("tile-service").value);
  const url = chosen ? chosen.url : $<HTMLInputElement>("tile-url").value.trim();
  const problem = tileUrlProblem(url);
  if (problem) {
    e.preventDefault();
    toast(`${problem} For example https://tile.openstreetmap.org/{z}/{x}/{y}.png`, true);
    return;
  }
  const newKey = $<HTMLInputElement>("ai-key").value.trim();
  if (newKey && !/^sk-ant-\S{10,}$/.test(newKey)) {
    e.preventDefault();
    toast("That doesn't look like an Anthropic API key: they start with sk-ant-.", true);
    return;
  }
  saveAiSettings({ key: newKey || (forgetAiKey ? "" : loadAiSettings().key), model: $<HTMLSelectElement>("ai-model").value as AiModel });
  const routing = (id: string) => $<HTMLInputElement>(id).value.trim().replace(/\/+$/, "");
  for (const id of ["driving-url", "walking-url"]) {
    if (routing(id) && !/^https?:\/\/\S+$/.test(routing(id))) {
      e.preventDefault();
      toast("A routing service is a web address, like https://router.example.org/route/v1/driving", true);
      return;
    }
  }
  settings = {
    tileUrl: url,
    tileAttribution: chosen ? chosen.attribution : $<HTMLInputElement>("tile-attribution").value.trim(),
    unit: $<HTMLSelectElement>("unit").value as SpeedUnit | "auto",
    drivingUrl: routing("driving-url"),
    walkingUrl: routing("walking-url"),
  };
  saveSettings(settings);
  applyTiles();
  refresh();
});

// ---- Start ----------------------------------------------------------------------

initPhone({ map, showTab: (t) => showTab(t), setPlayhead, renderTimeline, refresh });
setTool("select");
refresh();
fitDraft();

