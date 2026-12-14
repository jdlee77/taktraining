/**
 * The Builder's phone layout. On narrow screens the map fills the screen; the side panel
 * becomes a sheet that slides up over it, chosen from a tab bar along the bottom (Map,
 * Scenario, Items, Selected, Timeline); the header's buttons move into a ⋯ menu; and the
 * timeline shrinks to a playback bar with a scrubber until its tab is opened.
 *
 * The layout is CSS (body.phone in builder.css); this module adds the few extra controls,
 * keeps the sheet's state in data attributes on <body>, and is told by main.ts when a tab,
 * tool or the playhead changes.
 */
import type * as Leaflet from "leaflet";
import { h } from "./dom.ts";

/** Screens this narrow, or this short (a phone on its side), get the phone layout. */
export const PHONE_QUERY = "(max-width: 600px), (max-height: 500px)";

export type Sheet = "closed" | "peek" | "half" | "full";
type PhoneTab = "map" | "scenario" | "items" | "selected" | "timeline";

export interface PhoneHost {
  map: Leaflet.Map;
  /** main.ts's showTab: shows a side-panel tab (and, through phoneTabShown, opens the sheet). */
  showTab(name: "scenario" | "items" | "selected"): void;
  setPlayhead(t: number): void;
  renderTimeline(): void;
  /** Redraws the map, e.g. so waypoints get their phone size. */
  refresh(): void;
}

const body = document.body;
const query = window.matchMedia(PHONE_QUERY);
/** A phone on its side: the panel slides in from the left instead of up from the bottom. */
const short = window.matchMedia("(max-height: 500px)");
let host: PhoneHost | undefined;
let scrubbing = false;
let listChosen = false;

/** True while the phone layout is in use. */
export const phoneMode = () => body.classList.contains("phone");

function setSheet(sheet: Sheet, tab?: PhoneTab) {
  body.dataset.sheet = sheet;
  if (tab) body.dataset.ptab = tab;
  if (sheet === "closed" && body.dataset.ptab !== "timeline") body.dataset.ptab = "map";
  const aside = document.querySelector("aside");
  if (aside) aside.style.height = "";
  for (const b of document.querySelectorAll<HTMLButtonElement>("#phone-nav button")) {
    b.setAttribute("aria-selected", String(b.dataset.ptab === body.dataset.ptab));
  }
}

/** main.ts showed a side-panel tab: on a phone, open the sheet on it. */
export function phoneTabShown(name: string) {
  if (!phoneMode() || body.classList.contains("wizard")) return;
  const sheet = body.dataset.sheet;
  setSheet(sheet === "full" ? "full" : "half", name as PhoneTab);
}

/** main.ts changed the map tool: on a phone, get the sheet out of the way of the map. */
export function phoneToolChanged(tool: string) {
  if (!phoneMode() || tool === "select" || body.classList.contains("wizard")) return;
  setSheet("closed");
  menu(false);
}

/** main.ts moved the playhead. */
export function phonePlayhead(t: number, total: number) {
  const scrub = document.getElementById("phone-scrub") as HTMLInputElement | null;
  if (!scrub || scrubbing) return;
  scrub.max = String(Math.max(1, Math.ceil(total)));
  scrub.value = String(Math.round(t));
}

/** The app's back button: close the menu or the sheet first. True if it did. */
export function phoneBack(): boolean {
  if (!phoneMode()) return false;
  if (body.classList.contains("menu-open")) return menu(false), true;
  if (body.dataset.sheet !== "closed" && !body.classList.contains("wizard")) return setSheet("closed"), true;
  return false;
}

function menu(open: boolean) {
  body.classList.toggle("menu-open", open);
  document.getElementById("phone-menu")?.setAttribute("aria-expanded", String(open));
}

/** A button standing in for one in the header's toolbar, kept enabled or disabled with it. */
function mirror(id: string, label: string, text: string) {
  const original = document.getElementById(id) as HTMLButtonElement;
  const copy = h("button", { type: "button", class: "secondary icon", "aria-label": label, title: label, onclick: () => original.click() }, text) as HTMLButtonElement;
  const sync = () => (copy.disabled = original.disabled);
  new MutationObserver(sync).observe(original, { attributes: true, attributeFilter: ["disabled"] });
  sync();
  return copy;
}

function addControls(h0: PhoneHost) {
  // Header: undo, redo and the ⋯ menu, which shows the toolbar as a list.
  const badge = h("span", { class: "count", hidden: true });
  const issues = document.getElementById("issue-count")!;
  const syncBadge = () => {
    badge.textContent = issues.textContent;
    badge.className = issues.className;
    badge.hidden = !/error|warn/.test(issues.className);
  };
  new MutationObserver(syncBadge).observe(issues, { attributes: true, childList: true, characterData: true, subtree: true });
  syncBadge();
  const more = h("button", { type: "button", id: "phone-menu", class: "secondary icon", "aria-label": "More", "aria-expanded": "false", "aria-haspopup": "true",
    onclick: (e: Event) => { e.stopPropagation(); menu(!body.classList.contains("menu-open")); } }, "⋯", badge);
  document.querySelector("header")!.append(h("div", { class: "phone-actions" }, mirror("undo", "Undo", "↶"), mirror("redo", "Redo", "↷"), more));
  // Choosing anything in the menu, or tapping elsewhere, closes it.
  document.querySelector("header .toolbar")!.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button, label")) menu(false);
  });
  document.addEventListener("click", (e) => {
    if (body.classList.contains("menu-open") && !(e.target as HTMLElement).closest("header .toolbar, #phone-menu")) menu(false);
  });

  // The bottom tab bar.
  const tabs: [PhoneTab, string, string][] = [
    ["map", "Map", "🗺"], ["scenario", "Scenario", "≡"], ["items", "Items", "☰"], ["selected", "Selected", "✎"], ["timeline", "Timeline", "⏱"],
  ];
  const nav = h("nav", { id: "phone-nav", "aria-label": "Builder sections" },
    ...tabs.map(([tab, label, icon]) =>
      h("button", { type: "button", "data-ptab": tab, "aria-selected": "false", onclick: () => choose(tab) }, h("span", { class: "glyph", "aria-hidden": "true" }, icon), label)),
  );
  document.body.append(nav);
  function choose(tab: PhoneTab) {
    menu(false);
    const open = body.dataset.ptab === tab && body.dataset.sheet !== "closed";
    if (tab === "map" || (open && tab !== "timeline")) return setSheet("closed", "map");
    if (tab === "timeline") {
      if (body.dataset.ptab === "timeline") return setSheet("closed", "map");
      setSheet("closed", "timeline");
      requestAnimationFrame(() => h0.renderTimeline());
      return;
    }
    h0.showTab(tab);
  }

  // A handle on the sheet: drag it to resize, tap it to switch between half and full height.
  const aside = document.querySelector("aside")!;
  const handle = h("div", { class: "sheet-handle", role: "button", "aria-label": "Resize the panel", tabindex: "0" }, h("span"));
  aside.prepend(handle);
  let start: { y: number; height: number; moved: boolean } | undefined;
  handle.addEventListener("pointerdown", (e) => {
    start = { y: e.clientY, height: aside.getBoundingClientRect().height, moved: false };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 6) start.moved = true;
    if (start.moved) aside.style.height = `${Math.max(60, start.height - dy)}px`;
  });
  const end = () => {
    if (!start) return;
    const wasMoved = start.moved;
    start = undefined;
    const room = document.querySelector("main")!.getBoundingClientRect().height;
    const share = aside.getBoundingClientRect().height / room;
    if (!wasMoved) return setSheet(body.dataset.sheet === "full" ? "half" : "full");
    setSheet(share < 0.22 ? "closed" : share < 0.72 ? "half" : "full");
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSheet(body.dataset.sheet === "full" ? "half" : "full");
    }
  });

  // A scrubber in the playback bar, for moving the playhead without the lanes.
  const scrub = h("input", { type: "range", id: "phone-scrub", min: "0", max: "60", step: "1", value: "0", "aria-label": "Playhead" }) as HTMLInputElement;
  scrub.addEventListener("input", () => {
    scrubbing = true;
    h0.setPlayhead(Number(scrub.value));
  });
  scrub.addEventListener("change", () => (scrubbing = false));
  document.getElementById("clock")!.after(scrub);

  // While the wizard is open it has the sheet to itself: full height, or a strip at the
  // bottom while it waits for places to be tapped on the map.
  const wizardState = () => {
    const open = aside.classList.contains("wizard-open");
    const was = body.classList.contains("wizard");
    body.classList.toggle("wizard", open);
    if (!phoneMode()) return;
    if (open) setSheet(h0.map.getContainer().classList.contains("wizard-waiting") ? "peek" : "full");
    else if (was) setSheet("half", body.dataset.ptab === "map" ? "items" : (body.dataset.ptab as PhoneTab));
  };
  new MutationObserver(wizardState).observe(aside, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver(wizardState).observe(h0.map.getContainer(), { attributes: true, attributeFilter: ["class"] });
}

function apply() {
  const on = query.matches;
  body.classList.toggle("short", on && short.matches);
  if (on === phoneMode()) return;
  body.classList.toggle("phone", on);
  menu(false);
  setSheet("closed", "map");
  if (on && !listChosen) {
    // On a phone, the timeline opens as a list: easier to tap than small bars to drag.
    listChosen = true;
    const list = document.querySelector<HTMLInputElement>('input[name="tl-view"][value="list"]');
    if (list && !list.checked) {
      list.checked = true;
      list.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  if (!host) return;
  requestAnimationFrame(() => {
    host!.map.invalidateSize();
    host!.renderTimeline();
    host!.refresh();
  });
}

export function initPhone(h0: PhoneHost) {
  host = h0;
  addControls(h0);
  // Keep Leaflet's idea of the map's size right as panels open and close.
  new ResizeObserver(() => h0.map.invalidateSize()).observe(h0.map.getContainer());
  query.addEventListener("change", apply);
  short.addEventListener("change", () => {
    body.classList.toggle("short", phoneMode() && short.matches);
    requestAnimationFrame(() => h0.map.invalidateSize());
  });
  apply();
}
