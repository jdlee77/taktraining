/**
 * The wizard's step panel. It takes the side panel's place while open, takes map taps
 * for places, and previews the plan on the map in its own layer (the current draft is
 * dimmed underneath and left untouched). Build it makes a new draft.
 */
import L from "leaflet";
import { formatOffset, parseOffset, type LatLon } from "../scenario.ts";
import { h, type Child } from "./dom.ts";
import { AiError, answer as answerAi, claudeClient, loadAiSettings, nextTurn, startConversation, type Conversation } from "./ai.ts";
import {
  beatsFor, buildDraft, CUSTOM_KINDS, defaultAnswers, missingPlaces, plan, SERVICES, summarize, WIZARD_TYPES, wizardType, WizardError,
  type Built, type CustomKind, type Plan, type Service, type Snapper, type WizardAnswers, type WizardTypeId,
} from "./wizard.ts";

export interface WizardHost {
  map: L.Map;
  panel: HTMLElement;
  snapper: Snapper;
  toast(message: string, error?: boolean): void;
  /** The wizard built a draft: open it. */
  built(result: Built): void;
  /** The wizard closed (built or cancelled). */
  closed(): void;
}

const ALL_STEPS = ["Type", "Questions", "Basics", "Details", "Places", "Story", "Summary"] as const;
type Step = (typeof ALL_STEPS)[number];
/** The Questions step is there only once the Author has asked Claude. */
const steps = (): readonly Step[] => (convo ? ALL_STEPS : ALL_STEPS.filter((s) => s !== "Questions"));

let host: WizardHost | null = null;
let answers: WizardAnswers = defaultAnswers("pursuit");
let step = 0;
let touched = false;
/** The place (or custom Actor end) the next map tap sets. */
let waitingFor: { place: string } | { actor: number; end: "start" | "end" } | null = null;
let layer: L.LayerGroup | null = null;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let building = false;
/** The conversation with Claude, if the Author asked it. */
let convo: Conversation | null = null;
let description = "";
let asking = false;
let aiError: string | null = null;
/** Bumped on every request and on close, so a late reply is ignored. */
let askId = 0;

export const wizardOpen = () => host !== null;

/** The app's back button: a step back, or leave the wizard from its first step. */
export function wizardBack(): boolean {
  if (!host) return false;
  if (step > 0) go(step - 1);
  else cancel();
  return true;
}

/** Opens the wizard. */
export function openWizard(h0: WizardHost) {
  host = h0;
  answers = defaultAnswers("pursuit");
  step = 0;
  touched = false;
  waitingFor = null;
  building = false;
  convo = null;
  description = "";
  asking = false;
  aiError = null;
  askId++;
  const map = host.map;
  if (!map.getPane("wizard")) {
    map.createPane("wizard").style.zIndex = "640";
    map.createPane("wizardMarkers").style.zIndex = "660";
  }
  layer = L.layerGroup().addTo(map);
  map.getContainer().classList.add("wizard-active");
  render();
}

function close() {
  if (!host) return;
  const h1 = host;
  layer?.remove();
  layer = null;
  h1.map.getContainer().classList.remove("wizard-active", "wizard-waiting");
  host = null;
  askId++;
  h1.panel.replaceChildren();
  h1.closed();
}

/** A map tap while the wizard is open: true if the wizard used it. */
export function wizardTakesClick(p: LatLon): boolean {
  if (!host) return false;
  if (!waitingFor) return true; // Don't select things under the wizard.
  if ("place" in waitingFor) answers.places[waitingFor.place] = p;
  else answers.custom!.actors[waitingFor.actor][waitingFor.end] = p;
  touched = true;
  waitingFor = nextWaiting();
  render();
  return true;
}

/** After a tap, wait for the next place that's still missing. */
function nextWaiting(): typeof waitingFor {
  if (answers.type === "custom") {
    const list = answers.custom!.actors;
    for (let i = 0; i < list.length; i++) {
      if (!list[i].start.lat && !list[i].start.lon) return { actor: i, end: "start" };
      if (!list[i].end.lat && !list[i].end.lon) return { actor: i, end: "end" };
    }
    return null;
  }
  const next = wizardType(answers.type).places.find((p) => !answers.places[p.key] && !skipped.has(p.key));
  return next ? { place: next.key } : null;
}
const skipped = new Set<string>();

// ---- Rendering -------------------------------------------------------------

const type = () => wizardType(answers.type);
const unset: LatLon = { lat: 0, lon: 0 };
const isSet = (p: LatLon) => !!(p.lat || p.lon);

function render() {
  if (!host) return;
  const STEPS = steps();
  const name: Step = STEPS[step];
  const body: Child[] = [];
  if (name === "Type") body.push(...typeStep());
  if (name === "Questions") body.push(...questionsStep());
  if (name === "Basics") body.push(...basicsStep());
  if (name === "Details") body.push(...detailsStep());
  if (name === "Places") body.push(...placesStep());
  if (name === "Story") body.push(...storyStep());
  if (name === "Summary") body.push(...summaryStep());
  host.map.getContainer().classList.toggle("wizard-waiting", !!waitingFor && name === "Places");
  host.panel.replaceChildren(
    h("div", { class: "wizard-head" },
      h("h2", {}, `Wizard · ${name}`),
      h("ol", { class: "wizard-progress", "aria-label": "Steps" },
        ...STEPS.map((s, i) => h("li", { class: i === step ? "now" : i < step ? "done" : "", title: s }, s))),
    ),
    h("div", { class: "wizard-body" }, ...body),
    h("div", { class: "wizard-foot row" },
      h("button", { type: "button", class: "secondary", onclick: cancel }, "Cancel"),
      h("button", { type: "button", class: "secondary", disabled: step === 0, onclick: () => go(step - 1) }, "Back"),
      name === "Summary"
        ? h("button", { type: "button", id: "wizard-build", disabled: building, onclick: build }, building ? "Building…" : "Build it")
        : name === "Questions" && !(convo?.reply?.status === "done")
          ? h("button", { type: "button", id: "wizard-next", disabled: asking || !convo?.reply, onclick: () => void enough() }, "Enough, build it")
          : h("button", { type: "button", id: "wizard-next", onclick: () => go(step + 1) }, "Next"),
    ),
  );
  schedulePreview();
}

function cancel() {
  if (touched && !confirm("Leave the wizard? Your answers will be lost.")) return;
  close();
}

function go(to: number) {
  const STEPS = steps();
  if (to > step) {
    const problem = problemWith(STEPS[step]);
    if (problem) return host?.toast(problem, true);
  }
  step = Math.max(0, Math.min(STEPS.length - 1, to));
  waitingFor = STEPS[step] === "Places" ? nextWaiting() : null;
  if (STEPS[step] === "Places" && !waitingFor && answers.type !== "custom") skipped.clear();
  render();
  host?.panel.querySelector<HTMLElement>(".wizard-body")?.scrollTo(0, 0);
}

function problemWith(s: Step): string | null {
  if (s === "Basics") {
    if (!answers.name.trim()) return "Give the Scenario a name.";
    if (!(answers.length >= 60)) return "Make it at least a minute long.";
  }
  if (s === "Details" && answers.type === "custom" && !answers.custom!.beats.filter((b) => b.trim()).length) return "Add at least one story beat.";
  if (s === "Places") {
    if (answers.type === "custom") {
      const list = answers.custom!.actors;
      if (!list.length) return "Add at least one Actor.";
      const i = list.findIndex((x) => !isSet(x.start) || !isSet(x.end));
      if (i >= 0) return `Tap where ${list[i].callsign || "each Actor"} starts and ends.`;
    } else {
      const missing = missingPlaces(answers);
      if (missing.length) return missing[0].prompt + ".";
    }
    try {
      plan(answers);
    } catch (e) {
      if (e instanceof WizardError) return e.message;
      throw e;
    }
  }
  return null;
}

function typeStep(): Child[] {
  return [
    h("p", { class: "muted" }, "What kind of Scenario? The wizard asks a few questions, you tap the places on the map, and it builds a draft you can change like any other."),
    describeBox(),
    h("div", { class: "wizard-types" },
      ...WIZARD_TYPES.map((t) => h("button", {
        type: "button",
        class: `wizard-type${answers.type === t.id ? " chosen" : ""}`,
        dataset: { type: t.id },
        "aria-pressed": answers.type === t.id ? "true" : "false",
        onclick: () => choose(t.id),
      }, h("b", {}, t.name), h("span", {}, t.blurb))),
    ),
  ];
}

// ---- Asking Claude ---------------------------------------------------------------

function describeBox(): Child {
  const ai = loadAiSettings();
  if (!ai.key) {
    return h("p", { class: "wizard-ai muted" }, "Or describe the Scenario in your own words and have Claude ask the questions: add your Anthropic API key under ⚙ Settings first.");
  }
  const box = h("textarea", {
    rows: 4, id: "wizard-describe", value: description,
    placeholder: "e.g. A stolen car pursuit through town that ends with the driver running into a park, with a helicopter joining halfway. Patrol officers new to ATAK.",
    oninput: (e: Event) => { description = (e.target as HTMLTextAreaElement).value; },
  });
  return h("div", { class: "wizard-ai" },
    field("Describe it, and Claude will ask what it needs to know", box),
    h("div", { class: "row" },
      h("button", { type: "button", id: "wizard-ask", disabled: asking, onclick: () => void startAsking() }, asking ? "Asking Claude…" : "Ask Claude"),
      convo ? h("button", { type: "button", class: "secondary", onclick: () => go(1) }, "Back to the questions") : null),
    aiError && !convo ? h("p", { class: "wizard-tap" }, aiError) : null,
    h("p", { class: "muted small" }, "Or pick a type below and answer the wizard's own questions."),
  );
}

async function startAsking() {
  if (!description.trim()) {
    host?.toast("Describe the Scenario first: what happens, who's playing and what they should learn.", true);
    return;
  }
  touched = true;
  await ask(startConversation(description, answers), false, true);
}

/** Sends the conversation to Claude and shows the reply. */
async function ask(c: Conversation, wrapUp: boolean, first = false) {
  const ai = loadAiSettings();
  if (!ai.key) {
    host?.toast("Add your Anthropic API key under ⚙ Settings first.", true);
    return;
  }
  const id = ++askId;
  asking = true;
  aiError = null;
  render();
  try {
    const next = await nextTurn(c, claudeClient(ai.key), ai.model, { wrapUp });
    if (id !== askId || !host) return;
    convo = next;
    answers = { ...next.answers, places: answers.type === next.answers.type ? answers.places : next.answers.places };
    asking = false;
    if (next.reply?.status === "done") {
      skipped.clear();
      host.toast("Claude has what it needs. Now tap the places on the map.");
      step = steps().indexOf("Places");
      waitingFor = nextWaiting();
      render();
      host.panel.querySelector<HTMLElement>(".wizard-body")?.scrollTo(0, 0);
      return;
    }
    if (first) step = steps().indexOf("Questions");
    render();
    host.panel.querySelector<HTMLElement>("#wizard-answer")?.focus();
  } catch (e) {
    if (id !== askId || !host) return;
    asking = false;
    aiError = e instanceof AiError ? e.message : `Something went wrong: ${(e as Error).message}`;
    if (first) convo = null;
    render();
  }
}

function reply(text: string) {
  if (!convo || asking) return;
  void ask(answerAi(convo, text), false);
}

async function enough() {
  if (!convo || asking) return;
  await ask(convo, true);
}

function questionsStep(): Child[] {
  if (!convo) return [];
  const r = convo.reply;
  const turns = convo.answers.conversation?.turns ?? [];
  const input = h("textarea", { rows: 2, id: "wizard-answer", placeholder: "Your answer", disabled: asking });
  const send = () => reply(input.value);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  const done = r?.status === "done";
  return [
    h("details", { class: "wizard-history" },
      h("summary", {}, turns.length ? `Your description and ${turns.length} answer${turns.length === 1 ? "" : "s"}` : "Your description"),
      h("p", { class: "muted" }, convo.answers.conversation?.description ?? description),
      ...turns.map((t) => h("p", {}, h("b", {}, t.question), h("br", {}), t.answer))),
    done
      ? h("p", { class: "muted" }, "Claude has filled in the answers. Check them on the next steps, then tap the places on the map.")
      : r
        ? h("div", { class: "wizard-question", "aria-live": "polite" },
            h("p", { class: "q" }, r.question),
            r.why ? h("p", { class: "muted" }, r.why) : null,
            h("div", { class: "wizard-choices" },
              h("button", { type: "button", class: "recommended", disabled: asking, onclick: () => reply(r.recommended) }, h("span", { class: "tag" }, "Recommended"), r.recommended),
              ...r.choices.filter((c) => c.trim() && c.trim() !== r.recommended.trim()).map((c) => h("button", { type: "button", class: "secondary", disabled: asking, onclick: () => reply(c) }, c))),
            h("div", { class: "row wizard-reply" }, input, h("button", { type: "button", disabled: asking, onclick: send }, "Send")),
          )
        : null,
    asking ? h("p", { class: "wizard-thinking" }, "Claude is thinking…") : null,
    aiError ? h("p", { class: "wizard-tap" }, aiError, " ", h("button", { type: "button", class: "secondary small", onclick: () => void ask(convo!, false) }, "Try again")) : null,
    !done ? h("p", { class: "muted small" }, `Question ${turns.length + 1}. Tap Enough, build it whenever you like: Claude fills in the rest with its recommendations, and you tap the places on the map next.`) : null,
  ];
}

function choose(id: WizardTypeId) {
  if (convo) {
    // Picking a type by hand leaves the conversation behind.
    if (!confirm("Pick the type yourself and leave Claude's questions behind?")) return;
    convo = null;
    askId++;
    asking = false;
    aiError = null;
  }
  if (id !== answers.type) {
    const keep = { name: answers.name === type().name ? undefined : answers.name, purpose: answers.purpose, placement: answers.placement, chats: answers.chats };
    answers = { ...defaultAnswers(id, answers.service), ...(keep.name ? { name: keep.name } : {}), purpose: keep.purpose, placement: keep.placement, chats: keep.chats };
    skipped.clear();
    touched = true;
  }
  go(1);
}

const field = (label: string, input: HTMLElement, help?: string) => h("label", { class: "field" }, label, input, help ? h("span", { class: "help" }, help) : null);
const set = <K extends keyof WizardAnswers>(key: K, value: WizardAnswers[K]) => {
  answers[key] = value;
  touched = true;
  schedulePreview();
};

function check(label: string, key: "air" | "chats" | "alert", help: string) {
  return h("label", { class: "radio" },
    h("input", { type: "checkbox", checked: answers[key], dataset: { key }, onchange: (e: Event) => set(key, (e.target as HTMLInputElement).checked) }),
    h("span", {}, h("b", {}, label), `: ${help}`));
}

function basicsStep(): Child[] {
  const t = type();
  const services = t.services;
  return [
    field("Name", h("input", { value: answers.name, dataset: { key: "name" }, oninput: (e: Event) => set("name", (e.target as HTMLInputElement).value) })),
    field("What should Participants learn?", h("textarea", { rows: 3, value: answers.purpose, placeholder: "e.g. Tracking a pursuit and coordinating a perimeter on the map", oninput: (e: Event) => set("purpose", (e.target as HTMLTextAreaElement).value) }), "Becomes the description the Presenter sees."),
    h("fieldset", { class: "field" }, h("legend", {}, "Placement"),
      ...(["fixed", "relocatable"] as const).map((v) => h("label", { class: "radio" },
        h("input", { type: "radio", name: "wizard-placement", value: v, checked: answers.placement === v, onchange: () => set("placement", v) }),
        h("span", {}, v === "fixed" ? h("b", {}, "Fixed") : h("b", {}, "Relocatable"), v === "fixed" ? ": plays where you build it; ground Paths follow the roads." : ": the Presenter places it anywhere; Paths are straight lines.")))),
    h("div", { class: "row" },
      field("Length (minutes)", h("input", { type: "number", min: 1, max: 120, value: answers.length / 60, inputmode: "numeric", dataset: { key: "length" }, oninput: (e: Event) => set("length", Math.round(Number((e.target as HTMLInputElement).value) * 60)) })),
      t.units.max ? field(t.units.label, h("input", { type: "number", min: t.units.min, max: t.units.max, value: answers.units, inputmode: "numeric", dataset: { key: "units" }, oninput: (e: Event) => set("units", clamp(Number((e.target as HTMLInputElement).value), t.units.min, t.units.max)) })) : null,
    ),
    services.length > 1
      ? field("Who's playing", h("select", { dataset: { key: "service" }, onchange: (e: Event) => set("service", (e.target as HTMLSelectElement).value as Service) },
          ...services.map((s) => h("option", { value: s, selected: answers.service === s }, SERVICES[s].name))), "Sets the symbols and callsigns, e.g. PATROL-1, ENGINE-1, MEDIC-1, ALPHA-1 or SAR-1.")
      : h("p", { class: "muted" }, `Played by: ${SERVICES[services[0]].name}.`),
    answers.type !== "custom" ? check("Air support", "air", "a helicopter or aircraft arrives and works over the scene") : null,
    check("Chat Messages", "chats", "units report what's happening in All Chat Rooms"),
    answers.type !== "custom" ? check("Alert at the climax", "alert", "a unit sends an emergency alert at the key moment") : null,
  ];
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? Math.round(n) : lo));

function detailsStep(): Child[] {
  if (answers.type === "custom") {
    const beats = answers.custom!.beats;
    return [
      h("p", { class: "muted" }, "Name the moments in your story, in order. Each becomes a Cue, and each Actor can be timed to arrive by one of them."),
      h("ul", { class: "plain wizard-list" }, ...beats.map((b, i) => h("li", { class: "row" },
        h("input", { value: b, "aria-label": `Beat ${i + 1}`, oninput: (e: Event) => { beats[i] = (e.target as HTMLInputElement).value; touched = true; } }),
        h("button", { type: "button", class: "secondary small", "aria-label": "Remove", onclick: () => { beats.splice(i, 1); render(); } }, "✕")))),
      h("button", { type: "button", class: "secondary", onclick: () => { beats.push(`Beat ${beats.length + 1}`); render(); } }, "Add a beat"),
    ];
  }
  const qs = type().questions;
  if (!qs.length) return [h("p", { class: "muted" }, "Nothing more to ask for this type.")];
  return qs.map((q) => {
    const value = answers.options[q.key] ?? q.default;
    const update = (v: string | number) => { answers.options[q.key] = v; touched = true; schedulePreview(); };
    const input = q.kind === "choice"
      ? h("select", { dataset: { key: q.key }, onchange: (e: Event) => update((e.target as HTMLSelectElement).value) }, ...(q.options ?? []).map((o) => h("option", { value: o.value, selected: String(value) === o.value }, o.label)))
      : q.kind === "number"
        ? h("input", { type: "number", value, min: q.min, max: q.max, inputmode: "numeric", dataset: { key: q.key }, oninput: (e: Event) => update(clamp(Number((e.target as HTMLInputElement).value), q.min ?? 0, q.max ?? 1e9)) })
        : h("input", { value, dataset: { key: q.key }, oninput: (e: Event) => update((e.target as HTMLInputElement).value) });
    return field(q.label, input, q.help);
  });
}

function placesStep(): Child[] {
  const search = placeSearch();
  if (answers.type === "custom") {
    const list = answers.custom!.actors;
    const beats = beatsFor(answers);
    return [
      search,
      h("p", { class: "muted" }, "Add each Actor, then tap where it starts and where it ends."),
      h("ul", { class: "plain wizard-list" }, ...list.map((x, i) => h("li", { class: "wizard-actor" },
        h("div", { class: "row" },
          h("input", { value: x.callsign, "aria-label": "Callsign", placeholder: "Callsign", oninput: (e: Event) => { x.callsign = (e.target as HTMLInputElement).value; touched = true; } }),
          h("select", { "aria-label": "Kind", onchange: (e: Event) => { x.kind = (e.target as HTMLSelectElement).value as CustomKind; schedulePreview(); } },
            ...CUSTOM_KINDS.map((k) => h("option", { value: k.kind, selected: x.kind === k.kind }, k.label))),
          h("button", { type: "button", class: "secondary small", "aria-label": "Remove", onclick: () => { list.splice(i, 1); waitingFor = nextWaiting(); render(); } }, "✕"),
        ),
        h("div", { class: "row" },
          tapButton("Start", isSet(x.start), { actor: i, end: "start" }),
          tapButton("End", isSet(x.end), { actor: i, end: "end" }),
          h("select", { "aria-label": "Arrives by", title: "Gets to its end by", onchange: (e: Event) => { x.arriveBeat = (e.target as HTMLSelectElement).value; schedulePreview(); } },
            ...beats.map((b) => h("option", { value: b.id, selected: x.arriveBeat === b.id }, `by ${b.name}`))),
        ),
      ))),
      h("button", { type: "button", class: "secondary", onclick: () => {
        list.push({ callsign: `UNIT-${list.length + 1}`, kind: "unit", start: { ...unset }, end: { ...unset }, arriveBeat: beats[beats.length - 1]?.id ?? "" });
        touched = true;
        waitingFor = { actor: list.length - 1, end: "start" };
        render();
      } }, "Add an Actor"),
      waitingNote(),
    ];
  }
  return [
    search,
    h("ul", { class: "plain wizard-list" }, ...type().places.map((p) => {
      const done = !!answers.places[p.key];
      const now = !!waitingFor && "place" in waitingFor && waitingFor.place === p.key;
      return h("li", { class: `wizard-place${now ? " now" : ""}${done ? " done" : ""}` },
        h("span", {}, done ? "✓ " : now ? "→ " : "", p.prompt,
          answers.placeHints?.[p.key] ? h("span", { class: "help" }, `Claude: ${answers.placeHints[p.key]}`) : null),
        h("span", { class: "row end" },
          h("button", { type: "button", class: "secondary small", onclick: () => { skipped.delete(p.key); waitingFor = { place: p.key }; render(); } }, done ? "Move" : "Tap"),
          p.optional && done ? h("button", { type: "button", class: "secondary small", onclick: () => { delete answers.places[p.key]; skipped.add(p.key); waitingFor = nextWaiting(); render(); } }, "Clear") : null,
          p.optional && !done && now ? h("button", { type: "button", class: "secondary small", onclick: () => { skipped.add(p.key); waitingFor = nextWaiting(); render(); } }, "Skip") : null,
        ));
    })),
    waitingNote(),
    h("p", { class: "muted" }, "Drag a pin to move it. Places marked optional are worked out from the others if you skip them."),
  ];
}

function tapButton(label: string, done: boolean, target: { actor: number; end: "start" | "end" }) {
  const now = !!waitingFor && "actor" in waitingFor && waitingFor.actor === target.actor && waitingFor.end === target.end;
  return h("button", { type: "button", class: `secondary small${now ? " now" : ""}`, onclick: () => { waitingFor = target; render(); } }, `${done ? "✓ " : ""}${label}`);
}

function waitingNote(): Child {
  if (!waitingFor) return h("p", { class: "wizard-tap done" }, "All the places are set. Drag the pins to adjust them.");
  const what = "place" in waitingFor
    ? type().places.find((p) => p.key === (waitingFor as { place: string }).place)?.prompt ?? "Tap the map"
    : `Tap where ${answers.custom!.actors[waitingFor.actor]?.callsign || "this Actor"} ${waitingFor.end === "start" ? "starts" : "ends"}`;
  return h("p", { class: "wizard-tap" }, `${what} on the map.`);
}

function placeSearch(): HTMLElement {
  const input = h("input", { type: "search", placeholder: "Find a place, or lat, lon", "aria-label": "Find a place" });
  const results = h("ul", { class: "plain wizard-results" });
  const find = async () => {
    const q = input.value.trim();
    if (!q || !host) return;
    const ll = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (ll) {
      host.map.setView([Number(ll[1]), Number(ll[2])], 15);
      return;
    }
    results.replaceChildren(h("li", { class: "muted" }, "Searching…"));
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`the search service answered ${res.status}`);
      const found = (await res.json()) as { display_name: string; lat: string; lon: string }[];
      results.replaceChildren(...(found.length ? found.map((f) => h("li", {},
        h("button", { type: "button", class: "secondary small", onclick: () => { host?.map.setView([Number(f.lat), Number(f.lon)], 15); results.replaceChildren(); } }, f.display_name)))
        : [h("li", { class: "muted" }, "Nothing found. Try a town or street name.")]));
    } catch (e) {
      results.replaceChildren(h("li", { class: "muted" }, `Couldn't search (${(e as Error).message}). Pan the map there instead, or type lat, lon.`));
    }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); void find(); } });
  return h("div", { class: "wizard-search" }, h("div", { class: "row" }, input, h("button", { type: "button", class: "secondary", onclick: () => void find() }, "Find")), results);
}

function storyStep(): Child[] {
  const beats = beatsFor(answers);
  return [
    h("p", { class: "muted" }, `The story, over ${formatOffset(answers.length)}. Each beat gets a Cue just before it, and the Actors are timed to make it happen then. Change a time to move a beat.`),
    h("ul", { class: "plain wizard-list" }, ...beats.map((b) => h("li", { class: "row wizard-beat" },
      h("span", {}, b.name),
      h("input", {
        value: formatOffset(b.at), "aria-label": `${b.name} at`, inputmode: "numeric", dataset: { beat: b.id },
        onchange: (e: Event) => {
          const el = e.target as HTMLInputElement;
          const t = readTime(el.value);
          el.classList.toggle("invalid", t === null);
          if (t === null) return;
          answers.beatTimes[b.id] = Math.min(t, answers.length);
          touched = true;
          render();
        },
      })))),
    Object.keys(answers.beatTimes).length ? h("button", { type: "button", class: "secondary", onclick: () => { answers.beatTimes = {}; render(); } }, "Space them out again") : null,
    outOfOrder(beats) ? h("p", { class: "wizard-tap" }, "The beats are out of order: some Actors may not be able to keep to them. Issues will say so after you build.") : null,
  ];
}

const outOfOrder = (beats: { at: number }[]) => beats.some((b, i) => i > 0 && b.at < beats[i - 1].at);

function readTime(text: string): number | null {
  const t = text.trim();
  if (/^\+?\d+$/.test(t)) return Number(t.replace("+", "")) * 60;
  if (/^\+?(\d+:)?\d{1,2}:\d{2}$/.test(t)) return parseOffset(t.startsWith("+") ? t : `+${t}`);
  return null;
}

function summaryStep(): Child[] {
  let items;
  try {
    items = summarize(plan(answers), answers);
  } catch (e) {
    return [h("p", { class: "wizard-tap" }, (e as Error).message)];
  }
  const groups = [...new Set(items.map((i) => i.group))];
  const out = new Set(answers.excluded);
  return [
    h("p", { class: "muted" }, "Here's what the wizard will build. Untick anything you don't want, and change the chat text if you like. You can change everything afterwards in the Builder."),
    ...groups.map((g) => h("section", { class: "wizard-group" }, h("h2", {}, g),
      ...items.filter((i) => i.group === g).map((i) => h("div", { class: "wizard-item" },
        h("label", { class: "radio" },
          h("input", { type: "checkbox", checked: !out.has(i.key), dataset: { key: i.key }, onchange: (e: Event) => {
            const on = (e.target as HTMLInputElement).checked;
            answers.excluded = on ? answers.excluded.filter((k) => k !== i.key) : [...answers.excluded, i.key];
            touched = true;
            schedulePreview();
          } }),
          h("span", {}, i.label)),
        i.text !== undefined ? h("input", { value: i.text, "aria-label": `Text of ${i.label}`, oninput: (e: Event) => { answers.chatText[i.key] = (e.target as HTMLInputElement).value; touched = true; } }) : null,
      )))),
    answers.placement === "fixed" ? h("p", { class: "muted" }, "Building snaps ground Paths and Routes to roads, which needs the internet; if it can't, Issues lists what to snap later.") : null,
  ];
}

async function build() {
  if (!host || building) return;
  building = true;
  render();
  try {
    const result = await buildDraft(JSON.parse(JSON.stringify(answers)) as WizardAnswers, host.snapper);
    const h1 = host;
    close();
    h1.built(result);
  } catch (e) {
    building = false;
    render();
    host?.toast(`Couldn't build it: ${(e as Error).message}`, true);
  }
}

// ---- The map preview -----------------------------------------------------------

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(drawPreview, 120);
}

function drawPreview() {
  if (!host || !layer) return;
  layer.clearLayers();
  const pane = "wizard", markerPane = "wizardMarkers";
  let pl: Plan | null = null;
  const ready = answers.type !== "custom" || answers.custom!.actors.every((x) => isSet(x.start) && isSet(x.end));
  try {
    pl = ready ? plan(answers) : null;
  } catch {
    pl = null;
  }
  if (pl) {
    const out = new Set(answers.excluded);
    const colour = (side?: string) => pl!.sides.find((s) => s.id === side)?.color ?? "#4fa3e0";
    for (const s of pl.shapes) {
      if (out.has(s.key)) continue;
      const x = s.item, style = { pane, color: x.color, weight: 2, fillColor: x.fill ?? x.color, fillOpacity: x.fill ? 0.12 : 0, interactive: false };
      const ll = x.points.map((p) => [p.lat, p.lon] as [number, number]);
      if (x.kind === "circle") L.circle(ll[0], { ...style, radius: x.radius ?? 100 }).addTo(layer);
      else if (x.kind === "rectangle") L.rectangle(L.latLngBounds(ll), style).addTo(layer);
      else if (x.kind === "polygon") L.polygon(ll, style).addTo(layer);
      else L.polyline(ll, { ...style, fill: false }).addTo(layer);
    }
    for (const r of pl.routes) {
      if (out.has(r.key)) continue;
      L.polyline(r.item.points.map((p) => [p.lat, p.lon] as [number, number]), { pane, color: r.item.color, weight: 3, dashArray: "8 6", interactive: false }).addTo(layer);
    }
    for (const a of pl.actors) {
      if (out.has(a.key) || !a.item.path.points.length) continue;
      const pts = a.item.path.points.map((p) => [p.lat, p.lon] as [number, number]);
      L.polyline(pts, { pane, color: colour(a.item.side), weight: 3, opacity: 0.9, interactive: false }).addTo(layer);
      L.circleMarker(pts[0], { pane: markerPane, radius: 5, color: colour(a.item.side), fillColor: "#111", fillOpacity: 1, weight: 2, interactive: false })
        .bindTooltip(a.item.callsign, { permanent: true, direction: "right", className: "wizard-label", pane: markerPane }).addTo(layer);
    }
    for (const m of pl.markers) {
      if (out.has(m.key)) continue;
      L.circleMarker([m.item.lat, m.item.lon], { pane: markerPane, radius: 6, color: colour(m.item.side), fillColor: colour(m.item.side), fillOpacity: 0.8, weight: 2, interactive: false })
        .bindTooltip(m.item.callsign, { permanent: true, direction: "right", className: "wizard-label", pane: markerPane }).addTo(layer);
    }
  }
  // The tapped places, as draggable pins.
  const pin = (p: LatLon, text: string, moved: (q: LatLon) => void) => {
    const m = L.marker([p.lat, p.lon], {
      pane: markerPane, draggable: true, keyboard: false,
      icon: L.divIcon({ className: "wizard-pin", html: `<span>${escapeHtml(text)}</span>`, iconSize: [0, 0] }),
    }).addTo(layer!);
    m.on("dragend", () => { const q = m.getLatLng(); moved({ lat: q.lat, lon: q.lng }); touched = true; render(); });
  };
  if (answers.type === "custom") {
    answers.custom!.actors.forEach((x) => {
      const name = x.callsign || "Actor";
      if (isSet(x.start)) pin(x.start, `${name} start`, (q) => (x.start = q));
      if (isSet(x.end)) pin(x.end, `${name} end`, (q) => (x.end = q));
    });
  } else {
    for (const p of type().places) {
      const at = answers.places[p.key];
      if (at) pin(at, placeLabel(p.prompt), (q) => (answers.places[p.key] = q));
    }
  }
}

/** "Tap where the suspect starts" → "Suspect starts". */
function placeLabel(prompt: string): string {
  const t = prompt.replace(/^Tap (where )?(the |a |one |an )?/i, "").replace(/ \(optional\)$/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

