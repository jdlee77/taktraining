import L from "leaflet";
import { clearDataSync, deleteDataSync } from "../clear.ts";
import { DataSync, dataSyncNameFor, dataSyncNameProblem, dataSyncNamesFor, scenarioDataSyncs, type DataSyncTokens, type ScenarioDataSync } from "../datasync.ts";
import { resolve, scenarioDuration } from "../geo.ts";
import { snapshotAt, type ShownRoute, type ShownShape } from "../snapshot.ts";
import { RunPlayer, type Speed } from "../run.ts";
import type { LatLon, Scenario } from "../scenario.ts";
import { nativeBridge, type Enrollment } from "./bridge.ts";
import { loadSettings } from "../builder/store.ts";
import { FALLBACK_TILES, OSM_TILES, serviceForUrl, tilesRefused } from "../tiles.ts";
import { importZip, listScenarios, removeImported, type LibraryEntry } from "./library.ts";
import { openDataSyncs } from "./data-syncs-ui.ts";
import { pendingTestRun, testDataSyncSuffix } from "./test-run.ts";
import { showNotices } from "../notices-ui.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const bridge = nativeBridge();

/** A Test Run: a draft handed over by the Builder, played instead of a library Scenario. */
const testRun = new URLSearchParams(location.search).has("test") ? pendingTestRun() : undefined;

const state = {
  enrollment: null as Enrollment | null,
  library: [] as LibraryEntry[],
  selected: localStorage.getItem("taktraining.selected") ?? "convoy-demo",
  anchor: testRun?.scenario.placement === "relocatable" && testRun.designAnchor ? testRun.designAnchor : loadAnchor(),
  player: undefined as RunPlayer | undefined,
  sent: 0,
  busy: false,
};

// ---- Log ----------------------------------------------------------------

function log(message: string, error = false) {
  const li = document.createElement("li");
  if (error) li.className = "error";
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString([], { hour12: false });
  li.append(time, message);
  $("log").prepend(li);
}

// ---- Map ----------------------------------------------------------------

const map = L.map("map", { zoomControl: true, attributionControl: true }).setView([39.5, -98.35], 4);
// The map chosen in the Builder's settings (they share storage on the tablet).
function addTiles(url: string, attribution: string): L.TileLayer {
  const service = serviceForUrl(url);
  return L.tileLayer(url, {
    maxZoom: 20,
    maxNativeZoom: service?.maxNativeZoom ?? 19,
    subdomains: service?.subdomains ?? "abc",
    attribution: service?.attribution ?? attribution,
  }).addTo(map);
}
const mapSettings = loadSettings();
const tiles = addTiles(mapSettings.tileUrl || OSM_TILES, mapSettings.tileAttribution);
if ((mapSettings.tileUrl || OSM_TILES) === OSM_TILES) {
  void tilesRefused(OSM_TILES).then((refused) => {
    if (!refused) return;
    tiles.remove();
    addTiles(FALLBACK_TILES.url, FALLBACK_TILES.attribution).bringToBack();
    log(`OpenStreetMap refused map tiles, so the map is ${FALLBACK_TILES.name}. Choose another under Build → ⚙.`);
  });
}
const preview = L.layerGroup().addTo(map);
const live = L.layerGroup().addTo(map);

map.on("click", (e: L.LeafletMouseEvent) => {
  if (state.player || currentScenario()?.placement !== "relocatable") return;
  setAnchor({ lat: e.latlng.lat, lon: e.latlng.lng });
});

const AFFILIATION_COLOURS: Record<string, string> = { f: "#4fa3e0", h: "#e0574f", n: "#5fd17a", u: "#e8d15a" };
const colourFor = (cotType: string) => AFFILIATION_COLOURS[cotType.split("-")[1]] ?? "#c8c8c8";

/** Draw what the Scenario will put on TAK Clients, around the Anchor. */
function drawPreview(fit: boolean) {
  preview.clearLayers();
  const s = currentScenario();
  if (!s) return;
  const anchor = s.placement === "relocatable" ? (state.anchor ?? undefined) : undefined;
  if (s.placement === "relocatable" && !anchor) return;

  const bounds: L.LatLngExpression[] = [];
  const ll = (p: LatLon): L.LatLngTuple => [p.lat, p.lon];
  if (anchor) {
    L.circleMarker(ll(anchor), { radius: 5, color: "#fff", weight: 2, fillOpacity: 0 })
      .bindTooltip("Anchor")
      .addTo(preview);
  }
  for (const actor of s.actors) {
    const path = actor.path.points.map((w) => ll(resolve(w, anchor)));
    if (actor.path.end === "loop") path.push(path[0]);
    bounds.push(...path);
    L.polyline(path, { color: colourFor(actor.type), weight: 2, dashArray: "6 6", opacity: 0.8 })
      .bindTooltip(`${actor.callsign} path`)
      .addTo(preview);
  }
  for (const e of s.timeline) {
    if ("marker" in e) {
      const p = ll(resolve(e.marker.position, anchor));
      bounds.push(p);
      L.circleMarker(p, { radius: 6, color: "#e8d15a", weight: 2, fillOpacity: 0.15 })
        .bindTooltip(`${e.marker.callsign} (at ${formatTime(e.at)})`)
        .addTo(preview);
    } else if ("route" in e || "shape" in e) {
      const pts = ("route" in e ? e.route.points : e.shape.points).map((p) => ll(resolve(p, anchor)));
      bounds.push(...pts);
    }
  }
  // Routes and Shapes, each as it looks when it goes up.
  for (const e of s.timeline) {
    if (!("route" in e || "shape" in e)) continue;
    const id = "route" in e ? e.route.id : e.shape.id;
    const at = ` (at ${formatTime(e.at)})`;
    const shown = snapshotAt(s, e.at, anchor);
    const route = shown.routes.find((r) => r.id === id);
    const shape = shown.shapes.find((x) => x.id === id);
    if ("route" in e && route) drawRoute(route, preview, 0.6).bindTooltip(`Route ${route.name}${at}`);
    if ("shape" in e && shape) drawShape(shape, preview, 0.6).bindTooltip(`${shape.label || "Shape"}${at}`);
  }
  if (fit && bounds.length) map.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 17 });
}

/** Mirror what TAK Clients currently show. */
function drawLive(elapsed: number) {
  live.clearLayers();
  const player = state.player;
  if (!player) return;
  const s = player.run.scenario;
  const shown = snapshotAt(s, elapsed, state.anchor ?? undefined);
  for (const marker of shown.markers) {
    const p = marker.position;
    L.circleMarker([p.lat, p.lon], { radius: 7, color: "#e8d15a", weight: 2, fillColor: "#e8d15a", fillOpacity: 0.9 })
      .bindTooltip(marker.callsign, { permanent: true, direction: "right", offset: [8, 0] })
      .addTo(live);
  }
  for (const route of shown.routes) drawRoute(route, live, 1).bindTooltip(route.name);
  for (const shape of shown.shapes) drawShape(shape, live, 1).bindTooltip(shape.label || "Shape");
  for (const alert of shown.alerts) {
    const actor = shown.actors.find((a) => a.id === alert.actor);
    if (actor) L.circleMarker([actor.position.lat, actor.position.lon], { radius: 16, color: "#ff3b30", weight: 3, fillOpacity: 0.1, className: "alerting" }).addTo(live);
  }
  for (const actor of shown.actors) {
    L.circleMarker([actor.position.lat, actor.position.lon], {
      radius: 8,
      color: "#fff",
      weight: 2,
      fillColor: colourFor(actor.type),
      fillOpacity: actor.stale ? 0.4 : 1,
    })
      .bindTooltip(actor.callsign, { permanent: true, direction: "right", offset: [8, 0] })
      .addTo(live);
  }
}

function drawRoute(r: ShownRoute, layer: L.LayerGroup, opacity: number): L.Polyline {
  const line = L.polyline(r.points.map((p) => [p.lat, p.lon] as L.LatLngTuple), { color: r.color, weight: 4, opacity }).addTo(layer);
  r.points.forEach((p, i) => {
    if (p.name || i === 0 || i === r.points.length - 1) L.circleMarker([p.lat, p.lon], { radius: 4, color: r.color, weight: 2, fillOpacity: 1, opacity }).addTo(layer);
  });
  return line;
}

function drawShape(sh: ShownShape, layer: L.LayerGroup, opacity: number): L.Path {
  const style = { color: sh.color, weight: 3, opacity, fill: !!sh.fill, fillColor: sh.fill, fillOpacity: sh.fill ? sh.opacity : 0 };
  const ll = sh.points.map((p) => [p.lat, p.lon] as L.LatLngTuple);
  const shape =
    sh.kind === "circle" ? L.circle(ll[0], { ...style, radius: sh.radius ?? 0 })
    : sh.kind === "line" ? L.polyline(ll, { ...style, fill: false })
    : L.polygon(ll, style);
  return shape.addTo(layer);
}

// ---- Scenarios ----------------------------------------------------------

function currentScenario(): Scenario | undefined {
  if (testRun) return testRun.scenario;
  return state.library.find((e) => e.key === state.selected)?.scenario;
}

function renderLibrary() {
  state.library = listScenarios();
  if (!state.library.some((e) => e.key === state.selected)) state.selected = state.library[0]?.key ?? "";
  const list = $("scenarios");
  list.replaceChildren(
    ...state.library.map((entry) => {
      const li = document.createElement("li");
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "scenario";
      radio.value = entry.key;
      radio.checked = entry.key === state.selected;
      radio.disabled = !!state.player;
      radio.addEventListener("change", () => {
        state.selected = entry.key;
        localStorage.setItem("taktraining.selected", entry.key);
        update();
        drawPreview(true);
      });
      const text = document.createElement("span");
      const s = entry.scenario;
      text.innerHTML = `<strong></strong><small></small>`;
      text.querySelector("strong")!.textContent = s.name;
      text.querySelector("small")!.textContent =
        `${s.actors.length} Actor${s.actors.length === 1 ? "" : "s"}, ${s.timeline.length} timeline event${s.timeline.length === 1 ? "" : "s"}, ` +
        (s.placement === "relocatable" ? "relocatable" : "fixed location") +
        (entry.builtIn ? "" : " · imported");
      label.append(radio, text);
      if (!entry.builtIn) {
        const remove = document.createElement("button");
        remove.className = "remove";
        remove.textContent = "Remove";
        remove.disabled = !!state.player;
        remove.addEventListener("click", (e) => {
          e.preventDefault();
          if (!confirm(`Remove "${s.name}" from this tablet?`)) return;
          removeImported(entry.key);
          renderLibrary();
          update();
          drawPreview(true);
        });
        label.append(remove);
      }
      li.append(label);
      return li;
    }),
  );
}

$<HTMLInputElement>("import").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const entry = importZip(file.name, new Uint8Array(await file.arrayBuffer()));
    state.selected = entry.key;
    renderLibrary();
    update();
    drawPreview(true);
    log(`Imported "${entry.scenario.name}".`);
  } catch (err) {
    log(`Couldn't import ${file.name}: ${(err as Error).message}`, true);
  }
});

// ---- Anchor -------------------------------------------------------------

function loadAnchor(): LatLon | null {
  try {
    return JSON.parse(localStorage.getItem("taktraining.anchor") ?? "null");
  } catch {
    return null;
  }
}

function setAnchor(anchor: LatLon) {
  state.anchor = anchor;
  // A Test Run's Anchor is for that test only.
  if (!testRun) localStorage.setItem("taktraining.anchor", JSON.stringify(anchor));
  $<HTMLInputElement>("lat").value = anchor.lat.toFixed(6);
  $<HTMLInputElement>("lon").value = anchor.lon.toFixed(6);
  update();
  drawPreview(true);
}

function anchorFromInputs() {
  const lat = Number($<HTMLInputElement>("lat").value);
  const lon = Number($<HTMLInputElement>("lon").value);
  const ok = $<HTMLInputElement>("lat").value !== "" && $<HTMLInputElement>("lon").value !== "" &&
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  if (ok) setAnchor({ lat, lon });
}
$("lat").addEventListener("change", anchorFromInputs);
$("lon").addEventListener("change", anchorFromInputs);

$("my-position").addEventListener("click", () => {
  if (!navigator.geolocation) return log("This device can't report its position.", true);
  log("Getting this tablet's position…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setAnchor({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      log(`Anchor set to this tablet's position (±${Math.round(pos.coords.accuracy)} m).`);
    },
    (err) => log(`Couldn't get this tablet's position: ${err.message}`, true),
    { enableHighAccuracy: true, timeout: 20_000 },
  );
});

// ---- TAK Server enrollment ----------------------------------------------

$("enroll").addEventListener("click", () =>
  busy(async () => {
    try {
      state.enrollment = await bridge.scanAndEnroll();
      log(`Enrolled with ${state.enrollment.host} as ${state.enrollment.username}.`);
    } catch (err) {
      log(`Enrollment failed: ${(err as Error).message}`, true);
    }
  }),
);

$("forget").addEventListener("click", () =>
  busy(async () => {
    if (!confirm(`Forget ${state.enrollment?.host}? You'll need to scan an enrollment QR code again.`)) return;
    await bridge.forgetEnrollment();
    state.enrollment = null;
    log("Forgot the TAK Server.");
  }),
);

// ---- Run ----------------------------------------------------------------

$("start").addEventListener("click", () =>
  busy(async () => {
    const scenario = currentScenario();
    if (!scenario || !state.enrollment) return;
    const dataSyncs = dataSyncsFor(scenario, state.enrollment);
    try {
      log(`Connecting to ${state.enrollment.host}…`);
      await bridge.connect();
      state.sent = 0;
      const player = new RunPlayer(
        scenario,
        (xml) => {
          state.sent++;
          bridge.send(xml);
        },
        {
          anchor: scenario.placement === "relocatable" ? state.anchor! : undefined,
          dataSyncs,
          onError: (e) => log(e.message, true),
        },
      );
      await player.start();
      state.player = player;
      for (const [name, found] of player.dataSyncsFound) {
        if (found === "reclaimed") log(`This tablet had created the Data Sync "${name}" earlier but lost its owner token; it has taken it back.`);
      }
      const where = dataSyncs.length === 1 ? `Data Sync "${dataSyncs[0].ds.name}"` : `${dataSyncs.length} Data Syncs, one per View: ${dataSyncs.map((d) => `${d.view!.name} → ${d.ds.name}`).join(", ")}`;
      log(`${testRun ? "Test Run" : "Run"} ${player.run.id} of "${scenario.name}" started in ${where}.`);
      renderLibrary();
    } catch (err) {
      log(`Couldn't start: ${(err as Error).message}`, true);
      await bridge.disconnect().catch(() => {});
    }
  }),
);

$("reset").addEventListener("click", () =>
  busy(async () => {
    const player = state.player;
    if (!player) return;
    log("Resetting…");
    await player.reset();
    await bridge.disconnect().catch(() => {});
    state.player = undefined;
    live.clearLayers();
    log(`Run ${player.run.id} reset: its items were removed from TAK Clients and the Data Sync.`);
    renderLibrary();
  }),
);

$("pause").addEventListener("click", () => {
  const player = state.player;
  if (!player) return;
  if (player.paused) {
    player.resume();
    log("Resumed.");
  } else {
    player.pause();
    log(`Paused at ${formatTime(player.elapsed)}. Actors hold position on TAK Clients.`);
  }
  update();
  refreshRun();
});

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="speed"]')) {
  radio.addEventListener("change", () => {
    const speed = Number(radio.value) as Speed;
    state.player?.setSpeed(speed);
    log(`Speed ${speed}×.`);
  });
}

function renderCues() {
  const s = state.player?.run.scenario ?? currentScenario();
  const list = $("cues");
  const ticks = $("cue-ticks");
  if (!s || !s.cues.length) {
    list.innerHTML = `<li class="empty">This Scenario has no Cues.</li>`;
    ticks.replaceChildren();
    return;
  }
  const duration = scenarioDuration(s) || 1;
  const elapsed = state.player?.elapsed ?? 0;
  ticks.replaceChildren(
    ...s.cues.map((c) => {
      const tick = document.createElement("span");
      tick.className = "tick";
      tick.style.left = `${Math.min(100, (c.at / duration) * 100)}%`;
      return tick;
    }),
  );
  list.replaceChildren(
    ...s.cues.map((cue) => {
      const li = document.createElement("li");
      const passed = !!state.player && cue.at <= elapsed;
      if (passed) li.className = "passed";
      const button = document.createElement("button");
      button.disabled = !state.player || passed || state.busy;
      button.title = !state.player ? "Start the Run to jump to Cues" : passed ? "Already passed: Cues only jump forward" : "";
      const name = document.createElement("span");
      name.textContent = cue.name;
      const time = document.createElement("time");
      time.textContent = formatTime(cue.at);
      button.append(name, time);
      button.addEventListener("click", () => {
        const player = state.player;
        if (!player) return;
        try {
          player.jumpTo(cue.name);
          log(`Jumped to "${cue.name}" (${formatTime(cue.at)}).`);
        } catch (err) {
          log((err as Error).message, true);
        }
        refreshRun();
      });
      li.append(button);
      return li;
    }),
  );
}

/** Update the timeline, stats, live map and Cues from the Run's clock. */
function refreshRun() {
  const player = state.player;
  const s = player?.run.scenario ?? currentScenario();
  const duration = s ? scenarioDuration(s) : 0;
  const elapsed = player?.elapsed ?? 0;
  $("elapsed").textContent = formatTime(elapsed);
  $("duration").textContent = s ? formatTime(Math.round(duration)) : "–";
  $("progress").style.width = `${duration ? Math.min(100, (elapsed / duration) * 100) : 0}%`;
  if (player) {
    $("items").textContent = String(player.run.itemCount);
    $("sent").textContent = String(state.sent);
    drawLive(elapsed);
  }
  renderCues();
}

bridge.onNotice((message) => log(message, true));

bridge.onDisconnected((reason) => {
  if (!state.player) return;
  log(`Lost the connection to the TAK Server (${reason}). The Run stopped; its items may still be on TAK Clients.`, true);
  state.player.reset().catch(() => {});
  state.player = undefined;
  live.clearLayers();
  renderLibrary();
  update();
});

setInterval(() => state.player && refreshRun(), 1000);

/** The Scenario's Data Syncs: one, or one per View (Format 6). */
function dataSyncsFor(scenario: Scenario, enrollment: Enrollment): ScenarioDataSync[] {
  const tokens = tokensFor(enrollment.host);
  return scenarioDataSyncs(scenario, dataSyncNameOf(scenario, enrollment.host), (name) => new DataSync(name, bridge, enrollment.clientUid, tokens));
}

/** "the Data Sync "X"" or "the 3 Data Syncs (X-Command, X-Incident, X-Company)". */
function describeDataSyncs(list: { ds: DataSync }[]): string {
  return list.length === 1 ? `the Data Sync "${list[0].ds.name}"` : `the ${list.length} Data Syncs (${list.map((d) => d.ds.name).join(", ")})`;
}

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

// ---- Data Sync name -----------------------------------------------------
// Each Scenario's Data Sync name can be changed until this tablet creates it. Names are
// kept per TAK Server, so the same Scenario can use different names on different servers.

const namesKey = (host: string) => `taktraining.datasync-names.${host}`;

function storedNames(host: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(namesKey(host)) ?? "{}");
  } catch {
    return {};
  }
}

/** A Test Run uses its own Data Sync, named apart from the finished Scenario's. */
const nameKeyOf = (scenario: Scenario) => (testRun ? `test:${scenario.name}` : scenario.name);
const defaultNameOf = (scenario: Scenario) => dataSyncNameFor(scenario) + (testRun ? testDataSyncSuffix : "");

function dataSyncNameOf(scenario: Scenario, host = state.enrollment?.host ?? ""): string {
  return storedNames(host)[nameKeyOf(scenario)] ?? defaultNameOf(scenario);
}

function setDataSyncName(scenario: Scenario, name: string) {
  const host = state.enrollment?.host ?? "";
  const names = storedNames(host);
  if (name === defaultNameOf(scenario)) delete names[nameKeyOf(scenario)];
  else names[nameKeyOf(scenario)] = name;
  localStorage.setItem(namesKey(host), JSON.stringify(names));
}

/** The name can't change once this tablet has created any of its Data Syncs: Delete them first. */
function dataSyncNameLocked(scenario: Scenario): boolean {
  const e = state.enrollment;
  if (!e) return false;
  const tokens = tokensFor(e.host);
  return dataSyncNamesFor(scenario, dataSyncNameOf(scenario)).some(({ name }) => !!tokens.get(name));
}

/** Why the Scenario's Data Sync name (or a View's name made from it) can't be used, or null. */
function dataSyncNamesProblem(scenario: Scenario): string | null {
  const base = dataSyncNameOf(scenario);
  const problem = dataSyncNameProblem(base);
  if (problem) return problem;
  for (const { name, view } of dataSyncNamesFor(scenario, base)) {
    if (view && dataSyncNameProblem(name)) return `With the View "${view.name}" added, the name is too long: shorten it.`;
  }
  return null;
}

const nameInput = $("data-sync-name") as HTMLInputElement;
nameInput.addEventListener("input", () => {
  const scenario = currentScenario();
  if (!scenario || dataSyncNameLocked(scenario)) return;
  setDataSyncName(scenario, nameInput.value.trim());
  update();
});
$("data-sync-default").addEventListener("click", () => {
  const scenario = currentScenario();
  if (!scenario || dataSyncNameLocked(scenario)) return;
  setDataSyncName(scenario, defaultNameOf(scenario));
  update();
});

// Create the Data Syncs ahead of the Run, so Participants can subscribe before it starts.
$("create-data-sync").addEventListener("click", () =>
  busy(async () => {
    const scenario = currentScenario();
    if (!scenario || !state.enrollment) return;
    for (const { ds, view } of dataSyncsFor(scenario, state.enrollment)) {
      try {
        const about = scenario.description?.trim() || scenario.name;
        const result = await ds.ensure(view ? `${view.name} view: ${about}` : about);
        const what = { created: "created", existing: "is already set up", reclaimed: "was already on the TAK Server; this tablet created it and has taken it back" }[result];
        log(`Data Sync "${ds.name}"${view ? ` (${view.name} View)` : ""} ${what}. Participants can subscribe to it now.`);
      } catch (err) {
        log((err as Error).message, true);
        return;
      }
    }
  }),
);

// Clear: remove everything in the Data Syncs from TAK Clients and the Data Syncs, outside a Run.
$("clear-data-sync").addEventListener("click", () =>
  busy(async () => {
    const scenario = currentScenario();
    const enrollment = state.enrollment;
    if (!scenario || !enrollment || state.player) return;
    const list = dataSyncsFor(scenario, enrollment);
    try {
      const counts = await Promise.all(list.map(({ ds }) => ds.contents().then((items) => items.length)));
      const total = counts.reduce((x, y) => x + y, 0);
      if (!total) return log(`${capitalize(describeDataSyncs(list))} ${list.length === 1 ? "is" : "are"} already empty.`);
      const n = `${total} item${total === 1 ? "" : "s"}`;
      if (!confirm(`Remove all ${n} in ${describeDataSyncs(list)} from every TAK Client and from the Data Sync${list.length === 1 ? "" : "s"}?`)) return;

      await bridge.connect();
      try {
        for (const { ds } of list) {
          const { cleared, failed } = await clearDataSync(ds, (xml) => bridge.send(xml));
          if (cleared.length) log(`Cleared ${cleared.length} item${cleared.length === 1 ? "" : "s"} from TAK Clients and the Data Sync "${ds.name}".`);
          for (const f of failed) log(`Couldn't remove ${f.item.callsign ?? f.item.uid} from "${ds.name}": ${f.reason}`, true);
        }
      } finally {
        await bridge.disconnect().catch(() => {});
      }
    } catch (err) {
      log(`Couldn't clear: ${(err as Error).message}`, true);
    }
  }),
);

// Delete: clear the Data Syncs off TAK Clients, then delete them from the TAK Server.
$("delete-data-sync").addEventListener("click", () =>
  busy(async () => {
    const scenario = currentScenario();
    const enrollment = state.enrollment;
    if (!scenario || !enrollment || state.player) return;
    const list = dataSyncsFor(scenario, enrollment);
    if (!confirm(`Delete ${describeDataSyncs(list)} from ${enrollment.host}? Their items are removed from every TAK Client, and Participants lose their subscription.`)) return;
    try {
      await bridge.connect();
      try {
        for (const { ds } of list) {
          const { cleared, failed, deleted } = await deleteDataSync(ds, (xml) => bridge.send(xml));
          if (!deleted) log(`The Data Sync "${ds.name}" wasn't on ${enrollment.host}.`);
          else log(`Deleted the Data Sync "${ds.name}"${cleared.length ? ` and removed ${cleared.length} item${cleared.length === 1 ? "" : "s"} from TAK Clients` : ""}.`);
          for (const f of failed) log(`Couldn't remove ${f.item.callsign ?? f.item.uid} from "${ds.name}": ${f.reason}`, true);
        }
        log("You can rename the Data Sync now.");
      } finally {
        await bridge.disconnect().catch(() => {});
      }
    } catch (err) {
      log(`Couldn't delete: ${(err as Error).message}`, true);
    }
  }),
);

// Every Data Sync on the TAK Server: archive or delete any of them.
$("manage-data-syncs").addEventListener("click", () => {
  const enrollment = state.enrollment;
  if (!enrollment) return;
  openDataSyncs({
    bridge,
    enrollment,
    tokens: tokensFor(enrollment.host),
    liveDataSyncs: () => state.player?.dataSyncNames ?? [],
    log,
    changed: update,
  });
});

/** Data Sync owner tokens, kept per TAK Server on this tablet. */
function tokensFor(host: string): DataSyncTokens {
  const key = `taktraining.datasync-tokens.${host}`;
  const read = (): Record<string, string> => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}");
    } catch {
      return {};
    }
  };
  return {
    get: (name) => read()[name],
    set: (name, token) => localStorage.setItem(key, JSON.stringify({ ...read(), [name]: token })),
    delete: (name) => {
      const all = read();
      delete all[name];
      localStorage.setItem(key, JSON.stringify(all));
    },
  };
}

// ---- The Builder and Test Runs ------------------------------------------------

$("build").addEventListener("click", () => {
  if (!state.player) location.href = "builder.html";
});

$("back-to-builder").addEventListener("click", () => {
  if (state.player) return;
  if (document.referrer.endsWith("/builder.html") && history.length > 1) history.back();
  else location.href = "builder.html";
});

/** The app's back button. A live Run would stop with its items left on TAK Clients. */
(window as unknown as { onAppBack: () => boolean }).onAppBack = () => {
  if (!state.player) return false;
  log("Reset the Run before leaving this screen.", true);
  return true;
};

if (testRun) {
  const s = testRun.scenario;
  $("test-detail").textContent =
    `Playing the draft "${s.name}" onto real TAK Clients, in its own Data Sync. Participants subscribe to it to see the test. ` +
    "Reset when you're done, then go back to the Builder to keep working on it.";
  document.title = `Test Run: ${s.name} · TAK Training`;
} else if (new URLSearchParams(location.search).has("test")) {
  log("There's no draft waiting for a Test Run: start one from the Builder.", true);
}

// ---- Screen state -------------------------------------------------------

async function busy(work: () => Promise<void>) {
  if (state.busy) return;
  state.busy = true;
  update();
  try {
    await work();
  } finally {
    state.busy = false;
    update();
  }
}

function update() {
  const s = currentScenario();
  const running = !!state.player;
  const e = state.enrollment;

  const pill = $("server-status");
  pill.textContent = running ? (state.player?.paused ? "Run paused" : "Run live") : e ? `Ready · ${e.host}` : "Not set up";
  pill.className = `pill ${running ? "live" : e ? "ok" : ""}`;
  $("server-detail").textContent = e
    ? `Enrolled with ${e.host} as ${e.username}.`
    : "Scan the enrollment QR code from your TAK Server to get this tablet a certificate.";
  $("enroll").hidden = !!e;
  $("forget").hidden = !e;
  ($("forget") as HTMLButtonElement).disabled = running || state.busy;
  ($("enroll") as HTMLButtonElement).disabled = state.busy;

  $("test-section").hidden = !testRun;
  $("scenario-section").hidden = !!testRun;
  for (const id of ["build", "back-to-builder"]) {
    const b = $(id) as HTMLButtonElement;
    b.disabled = running || state.busy;
    b.title = running ? "Reset the Run first: leaving this screen would stop it with its items still on TAK Clients" : "";
  }
  $("build").hidden = !!testRun;

  const relocatable = s?.placement === "relocatable";
  $("anchor-section").hidden = !relocatable;
  for (const id of ["lat", "lon", "my-position"]) ($(id) as HTMLInputElement).disabled = running;
  ($("import").parentElement as HTMLElement).toggleAttribute("aria-disabled", running);
  ($("import") as HTMLInputElement).disabled = running;

  const dsNote = $("data-sync");
  const dsName = s ? dataSyncNameOf(s) : "";
  const nameProblem = s ? dataSyncNamesProblem(s) : null;
  const locked = !!s && dataSyncNameLocked(s);
  if (document.activeElement !== nameInput || nameInput.value.trim() !== dsName) nameInput.value = dsName;
  nameInput.disabled = !s || !e || running;
  nameInput.readOnly = locked;
  ($("data-sync-default") as HTMLButtonElement).disabled = !s || !e || running || locked || (!!s && dsName === defaultNameOf(s));
  dsNote.classList.toggle("error", !!nameProblem);
  if (!s) dsNote.textContent = "Choose a Scenario.";
  else if (nameProblem) dsNote.textContent = nameProblem;
  else if (s.views.length) {
    // One Data Sync per View: say which one each role subscribes to.
    dsNote.replaceChildren(
      locked
        ? "This tablet created these Data Syncs, one per View. Each Participant subscribes to the one for their role. Delete them to change the name."
        : "This Scenario has Views: one Data Sync each. Each Participant subscribes to the one for their role. You can change the name until they're created.",
      viewList(s, dsName),
    );
  } else if (locked) dsNote.textContent = "This tablet created this Data Sync. Participants subscribe to it to see the Run. Delete it to change the name.";
  else dsNote.textContent = "Participants subscribe to this Data Sync to see the Run. You can change the name until the Data Sync is created.";

  const dsMissing = !e ? "Set up the TAK Server first." : !s ? "Choose a Scenario." : nameProblem ? "Fix the Data Sync name first." : "";
  const manage = $("manage-data-syncs") as HTMLButtonElement;
  manage.disabled = !e || state.busy;
  manage.title = e ? "" : "Set up the TAK Server first.";
  for (const id of ["create-data-sync", "clear-data-sync", "delete-data-sync"]) {
    const button = $(id) as HTMLButtonElement;
    button.disabled = running || state.busy || !!dsMissing;
    button.title = running && id !== "create-data-sync" ? "Use Reset to end the live Run" : dsMissing;
  }

  const missing = dsMissing || (relocatable && !state.anchor ? "Set the Anchor first." : "");
  const start = $("start") as HTMLButtonElement;
  start.disabled = running || state.busy || !!missing;
  start.title = missing;
  ($("reset") as HTMLButtonElement).disabled = !running || state.busy;
  const pause = $("pause") as HTMLButtonElement;
  pause.disabled = !running || state.busy;
  pause.textContent = state.player?.paused ? "Resume" : "Pause";
  pause.className = state.player?.paused ? "go" : "secondary";
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="speed"]')) {
    radio.disabled = !running;
    radio.checked = Number(radio.value) === (state.player?.speed ?? 1);
  }
  if (!running) for (const id of ["items", "sent"]) $(id).textContent = "–";
  refreshRun();
}

/** The Scenario's Views and the Data Sync each one uses. */
function viewList(s: Scenario, base: string): HTMLElement {
  const list = document.createElement("ul");
  list.className = "view-list";
  for (const { view, name } of dataSyncNamesFor(s, base)) {
    const li = document.createElement("li");
    const strong = document.createElement("strong");
    strong.textContent = view!.name;
    const code = document.createElement("code");
    code.textContent = name;
    li.append(strong, " ", code);
    list.append(li);
  }
  return list;
}

function formatTime(seconds: number) {
  const t = Math.floor(seconds);
  const h = Math.floor(t / 3600);
  const m = String(Math.floor((t % 3600) / 60)).padStart(2, "0");
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

// ---- Start-up -----------------------------------------------------------

(async () => {
  renderLibrary();
  if (state.anchor) {
    $<HTMLInputElement>("lat").value = state.anchor.lat.toFixed(6);
    $<HTMLInputElement>("lon").value = state.anchor.lon.toFixed(6);
  }
  state.enrollment = await bridge.enrollment().catch(() => null);
  update();
  drawPreview(true);
  if (!window.TakNative) log("Running in a browser with a simulated TAK Server (no tablet app detected).");
})();

document.getElementById("open-notices")?.addEventListener("click", () => void showNotices());
