# TAK Training

Plays scripted **Scenarios** into a TAK Server so that people holding TAK Clients (ATAK, CloudTAK, other TAK-aware clients) can see what TAK can do. See [CONTEXT.md](CONTEXT.md) for the vocabulary and [docs/adr](docs/adr) for key decisions.

Build Scenarios in the **Scenario Builder** (below), export them as a zip, and import that into the Presenter app.

There are two ways to run Scenarios:

- **The Presenter app**: an Android app for the Presenter's tablet. Enroll it with your TAK Server by scanning a QR code, pick a Scenario, set the Anchor, then Start and Reset.
- **The command line**, for a laptop or for scripting.

Both publish each Run into the Scenario's **Data Sync**. Its name defaults to the Scenario's name in CamelCase with no spaces (`TAKTrainingConvoyDemo` for "Convoy demo"), and you can change it before the Data Sync is created: letters, digits, `-`, `_` and `.` only. Participants subscribe to it in ATAK or CloudTAK to see the Run, but it's **read-only** for them. Reset removes everything the Run created from TAK Clients and from the Data Sync.

Each Data Sync is owned by the device that created it: the tablet, or the machine running the command line. That device keeps the owner token TAK Server issues, and another device can't publish into the same Data Sync. To switch devices, or after reinstalling the app, delete the Data Sync on the TAK Server (or with **Delete** on the device that created it) and the next Start recreates it. See [ADR-0003](docs/adr/0003-data-syncs-read-only-one-owner-device.md).

## The Presenter app

1. Install `taktraining-presenter.apk` on the tablet. Allow installing from this source when Android asks.
2. On your TAK Server, create a user for the app (for example `presenter`) and generate an enrollment QR code for it. **Put that user in the same groups as your Participants, and not in `__ANON__`.** TAK Server creates each Data Sync in the Presenter user's groups, so only Participants in at least one of those groups can find it. If your server limits who can create Data Syncs (`missionCreateGroupsRegex` in CoreConfig), one of the user's groups must match it.
3. In the app, tap **Scan enrollment QR**. The app creates a key in the tablet's keystore, sends a signing request to the server on port 8446, and keeps the signed certificate and the server's CA.
4. Choose a Scenario, set the Anchor (tap the map, **Use my position**, or type lat/lon), and tap **Start**. While it plays, you can:
   - **Pause** it. Actors hold position on TAK Clients rather than greying out.
   - Play it at **1×, 2×, 5× or 10×**.
   - Jump forward to a **Cue**. Markers and positions skipped over are applied, so TAK Clients end up as if the Run had played through.
5. Under **Run**, check the **Data Sync name**, or type your own (no spaces; **Default** puts the Scenario's name back). Participants subscribe to that Data Sync. To let them subscribe before you start, tap **Create** first; Start also creates it if needed. Once created, the name is locked. Tap **Reset** when you're done.

If a Run was never Reset (for example, the app was closed mid-Run), tap **Clear**. It removes everything in the Scenario's Data Sync from every TAK Client and from the Data Sync. It's available whenever no Run is live.

**Delete** clears the Data Sync the same way, then deletes it from the TAK Server; Participants lose their subscription. Only the device that created a Data Sync can delete it. Afterwards you can rename it and create it again.

If TAK Server refuses something, the log shows its reason.

Checked against the TAK Server 5.6 source: enrollment (`/Marti/api/tls/config`, `/Marti/api/tls/signClient/v2`) and the Data Sync API (`/Marti/api/missions/...`). The app creates each Data Sync with the read-only role for Participants. It changes the Data Sync using the owner token returned at creation. Each connection first identifies itself as the owner, because TAK Server drops Data Sync messages from unidentified or read-only senders.

The tablet needs to reach the TAK Server on ports **8446** (enrollment), **8089** (CoT) and **8443** (Data Sync API). After enrollment, the app trusts only the CA your server returned. It doesn't check host names, because TAK Server certificates rarely include them.

To share a Scenario, zip its folder and use **Import Scenario (.zip)** in the app.

### Building on the tablet

**Build** (top right) opens the Scenario Builder inside the app, with no internet needed except for map tiles and snapping to roads. It's the same Builder as on the web (see below), with three more buttons:

- **Add to library** puts the Scenario in the app's Scenario list, ready to run. Adding the same draft again updates it.
- **Test Run** plays the draft onto real TAK Clients through this tablet's TAK Server connection, without adding it to the library. It uses its own Data Sync (the Scenario's name with `Test` on the end), so a test doesn't touch the Data Sync Participants use for the finished Scenario. Set the Anchor and tap **Start** as usual; when you're done, tap **Reset**, then **Back to the Builder** to keep working.
- **Save zip** saves the Scenario where you choose, to share it with another tablet.

**← Presenter** goes back to the console. While a Run is live, the app's back button and Back to the Builder are blocked: leaving would stop the Run with its items still on TAK Clients. Errors in Issues stop a Test Run, Add to library and Save zip, as they stop Export on the web.

## The command line

Requires Node 20+.

```sh
npm install
npm start -- check scenarios/convoy-demo        # validate a Scenario
```

Play it into a TAK Server, placing it around an Anchor (`lat,lon`):

```sh
# Unencrypted streaming port
npm start -- run scenarios/convoy-demo --server tcp://takserver.local:8087 --anchor 27.95,-82.46

# TLS with a client certificate issued by your TAK Server
npm start -- run scenarios/convoy-demo --server ssl://takserver.local:8089 --anchor 27.95,-82.46 \
  --cert taktraining.p12 --passphrase atakatak --ca ca.pem
```

While it runs, type `pause`, `resume`, `speed 10`, `cues`, `cue <name>` or `reset`.

`npm start -- clear scenarios/convoy-demo --server …` clears the Scenario's Data Sync, and `npm start -- delete …` clears and deletes it. Both use the same options as `run --data-sync`. Add `--data-sync-name <name>` to any of them to use your own name instead of the default.

Add `--insecure` if the server's certificate is self-signed or doesn't match its hostname (demo servers only). Add `--data-sync` to publish into the Scenario's Data Sync (uses the API on port 8443, or `--api <url>`).

On a TAK Client connected to the same server, pan to the Anchor. You should see **ALPHA-1** driving a 600 m square, a **RALLY POINT** after 5 s and **OBJ GOLD** after 1 minute. Type `reset` (or press Ctrl+C) and they disappear from every TAK Client.

## The Scenario Builder

**New to the Builder?** Read the step-by-step [user guide](docs/user-guide.md), with screenshots and a reference for writing `scenario.yaml` by hand.

A web app for building Scenarios on a laptop or a tablet. Open `builder.html` from the Builder zip in Chrome, Edge, Safari or Firefox; it needs the internet only for map tiles. Your work is saved as a draft in that browser as you go.

To host it, run `npm run build:pages` and publish `dist/pages/index.html` on any static web host. It's a single file with everything inlined. Drafts stay in each person's own browser. A built copy is kept at `docs/index.html` for GitHub Pages, live at https://jdlee77.github.io/taktraining/ (the `index.html` at the repository root sends visitors on to it, so Pages works whether it deploys the branch's root or its `/docs` folder); after changing the Builder, run `npm run build:pages` and copy the result there again.

0. **Or start with the wizard**: on an empty map, or under **Drafts**, tap **Wizard**. Pick a type (vehicle pursuit, patrol or convoy, incident and perimeter, search, casualty and medevac, wildfire, or custom), answer a few questions (who's playing, how many units, air support, chat, an alert at the climax), tap the places it asks for, check the story's timing, untick anything you don't want, and **Build it**. It makes a new draft with timed Paths snapped to roads, Followers, markers, Routes, Shapes, alerts, Chat Messages and Cues, which you then refine as below. See the [user guide](docs/user-guide.md#4-quick-start-the-scenario-wizard). With your own Anthropic API key under ⚙ Settings, you can instead describe the Scenario in your own words and have Claude ask clarifying questions, one at a time with a recommended answer, to fill in the wizard for you.
1. Name the Scenario at the top. Under **Scenario**, choose **Fixed** (plays where you build it; use this when Paths follow roads) or **Relocatable** (placed by the Presenter around an Anchor, ⌖).
2. Under **Items**, tap **Add Actor** and pick a symbol: search ("drone", "helicopter", "infantry", "ambulance"), or browse every MIL-STD-2525C symbol by kind (air, ground, sea, subsurface, special operations, space), plus ATAK's own markers. **Public safety** groups them the way responders look for them: law enforcement, tactical and special response, EMS and medical, search and rescue, hazmat and CBRN, public works, air support, marine, civilian vehicles, and facilities (search "sheriff", "EMS", "SWAT" or "bomb squad" works too). **Fire resources** (engines, tenders, crews, dozers, helitack, air tankers...) and **incident places** (ICP, EOC, staging, helispots, triage, spot fires, road blocks...) come from the TAK Training iconset: 38 original icons that TAK Clients draw once the iconset is imported (**Download the iconset** in the picker; in ATAK, Import → Local SD). Each also carries a standard 2525C symbol, which devices without the iconset show instead. A TAK Server administrator can also make the zip with `npm run build:iconset` (it writes `dist/taktraining-iconset.zip`). See [ADR-0005](docs/adr/0005-fire-and-incident-icons-from-our-own-iconset.md). Choose the Affiliation (friendly, hostile, neutral, unknown) at the top.
3. **Draw** the Actor's Path with a finger, stylus or mouse; two fingers pan and zoom. The stroke becomes waypoints (within 5 m for ground Actors, 50 m for air; the detail slider changes this). Or use **Tap points**.
4. Adjust it: drag waypoints, tap the Path to add one, long-press (or right-click) one to delete it. To redraw part of a Path, draw from one waypoint to another; to extend it, start drawing at its end. With **Snap** on (the default), a point dropped within a fingertip of a marker, another waypoint, a Route point or a Shape's corner lands exactly on it.
   **Snap to roads** (for ground Actors and Routes, driving or walking) moves the waypoints onto roads and adds the bends between them; each waypoint keeps its speed, wait, arrival time and name. It needs the internet while you build, but the result is ordinary waypoints, so playing never does. Drag points afterwards to adjust; Undo puts it back. It uses the public OpenStreetMap routing services, which allow light use only: for real use, set your own OSRM-compatible service under ⚙. In a relocatable Scenario, Issues warns that snapped Paths won't follow the roads somewhere else.
5. Under **Selected**, set when the Actor appears, its speed (km/h, or knots in the air and at sea; change units in ⚙), a different speed from any waypoint on, waits at waypoints, and what happens at the end (hold, disappear, go stale, loop, or reverse back to the start). Give it a Team Role and colour to show it as a TAK user, and a Side to group and colour it while building.
6. Select a waypoint (in the table or on the map) to set its speed from there on, a wait, its altitude (feet above sea level; a drawn air Actor starts at 1,000 ft), an **orbit** (circle the waypoint at a radius for a time, then carry on: for drones, aircraft and helicopters; hovering is a wait), or **Arrive at** to pin the time it gets there. A pinned time overrides the speed: the Legs since the last pinned waypoint go as fast as they need to, and Issues says if that's impossible.
7. **Convoy** (or **Flight**, for air Actors) adds Actors that follow this one's Path, so many metres apart. A Follower can also be set up by hand under **Moves**: it follows another Actor's Path a set number of seconds behind, and moves when its leader's Path changes. Switch it back to **Along its own Path** to give it its own copy.
8. **Add marker**, then tap the map. Set when it appears and, if you like, when it's removed.
9. **Add Route** and draw it: Participants find it in their Routes list and can navigate it. Or select an Actor and use **Make a Route from this Path** to show its planned route. Name the points that should be checkpoints (SP, CP1, RP); Issues warns if the Path changes afterwards, and **Copy the Path again** brings the Route back in line.
10. **Add Shape** draws a circle, rectangle, polygon or line, with a label, line colour and fill. Draw round an area, or from a circle's centre (or a rectangle's corner) outwards. Shapes and Routes appear and can be removed at set times, like markers.
11. **Send an alert** (911, Ring The Bell, In Contact or Geo-fence Breached) or **Send a Chat Message** from an Actor's editor, or with **Add alert** and **Add Chat Message**. An alert goes off where the Actor is until it's cancelled; a Chat Message arrives in All Chat Rooms for the Data Sync's subscribers. The preview shows alerting Actors glowing red and recent messages over the map.
12. The **timeline** at the bottom shows one lane per item: drag bars to change times (a Follower's bar sets how far behind it is), drag the ruler to move the playhead, and press ▶ to preview. **+ Cue here** adds a Cue at the playhead. **List** shows every event in order.
13. **Import KML/GPX** (under **Items**) brings in lines, areas and points from Google Earth, ATAK exports (KML or KMZ) or a GPS (GPX). Choose what lines become: Routes, Actors moving along them, or Lines; areas become polygons and points become markers. A recorded track (GPX track or KML `gx:Track` with times) becomes an Actor that moves at the speeds it was recorded at. Imported items appear at the playhead.
14. **Measure** (over the map) shows the distance and true bearing between points you tap, and the total; right-click or long-press undoes the last point. Distances are in km, or miles or nautical miles when ⚙ uses mph or knots. Each Path and Route also shows its length, and a Path how long it takes.
15. **Issues** lists errors (which stop export) and warnings. **Export zip** downloads the Scenario; in the Presenter app, tap **Import Scenario (.zip)**. **Open zip** edits an exported Scenario again.

Undo and redo with ↶ ↷ (or Ctrl+Z, Ctrl+Shift+Z). Space plays and pauses the preview. Under ⚙ you can choose the map: OpenStreetMap (the default), CARTO streets, Esri satellite imagery, or your own XYZ tile URL (`{z}`, `{x}` and `{y}` in any order). OpenStreetMap refuses some pages, for example the Builder opened straight from a file, with an "Access blocked" picture; the Builder and the Presenter console check for that and switch to CARTO streets, saying so. On the tablet, the console uses the map chosen in the Build screen.

Not in the Builder yet: KML export. On the tablet, the Builder is the app's **Build** screen, which can also add Scenarios to the library and Test Run them (see above).

## Writing a Scenario by hand

Each Scenario is a folder holding `scenario.yaml`. See [scenarios/convoy-demo/scenario.yaml](scenarios/convoy-demo/scenario.yaml).

- `version: 5` is the current format; the Builder writes the oldest version that holds everything a Scenario uses. Older files are still read. A file from a newer Builder says the app needs updating.
- `placement: relocatable` uses `{ east, north }` positions in metres from the Anchor. `placement: fixed` uses `{ lat, lon }`.
- Each of the `actors` has a CoT `type`, an optional `icon` (format 5: an iconset icon as `iconset UID/group/file.png`, sent as `<usericon>` alongside the type), an optional `appear` time, an optional `team: { role, color }` and a `path`: a `speed` (m/s), `points` (any point can set a new `speed` from there on, a `wait` in seconds, an `alt` in metres above sea level, an `arrive` time that overrides the speed, and an `orbit: { radius, duration, direction }` with `direction` `clockwise` or `counterclockwise`), and an `end`: `hold`, `disappear`, `stale` (stops reporting and greys out), `loop` or `reverse`. Instead of a `path`, an Actor can `follow: { actor, delay }`: it drives its leader's Path `delay` seconds behind. Format 1's `route: { speed, waypoints }` is still read.
- `timeline` events fire at `at` (`"+MM:SS"`, `"+HH:MM:SS"` or seconds). Each is one of:
  - `marker`: `id`, `callsign`, a CoT `type`, an optional `icon` (as for Actors), `position`, and an optional `until` when it's removed.
  - `route` (format 4): `id`, `name`, `points` (2 or more; give a point a `name` to make it a checkpoint), `method` (`driving`, `walking`, `flying`, `swimming` or `watercraft`), `direction` (`infil` or `exfil`), `color` (`"#rrggbb"`) and `until`.
  - `shape` (format 4): `id`, `kind` (`circle` with a `radius` in metres and one centre point, `rectangle` with two opposite corners, `polygon` with 3 or more corners, or `line`), `label`, `color`, an optional `fill` colour and `opacity`, and `until`.
  - `alert` (format 4): `id`, the `actor` sending it, `kind` (`911`, `ring-the-bell`, `in-contact` or `geofence-breached`) and `until` when it's cancelled.
  - `chat` (format 4): `id`, `from` (an Actor) and `text`. A Cue jump past a Chat Message skips it; everything else is brought up to date.
- `cues` are named points (`name`, `at`) the Presenter can jump forward to.
- `builder` holds the Builder's own settings (Sides, the design Anchor). Playing ignores it.

## Development

```sh
npm test           # unit tests plus end-to-end tests against a stand-in TAK Server
npm run typecheck
npm run build:web -- /tmp/www   # build the console; open /tmp/www/index.html for a simulated server
npm run build:builder           # build the Scenario Builder into dist/builder; open builder.html
npm run build:pages             # the Builder as one self-contained dist/pages/index.html, for GitHub Pages
npm run symbols                 # regenerate src/builder/symbols.json from the 2525C tables
```

Building the app needs the Android SDK (platform 36) and JDK 17+:

```sh
scripts/make-dev-keystore.sh   # once: a development signing key (not committed)
npm run build:apk              # → android/app/build/outputs/apk/release/app-release.apk
```

Replace the development key with your organisation's before distributing the app. Tablets won't update an app signed with a different key.

The app is a WebView around the console in `src/app` (the same engine as the command line) and the Builder in `src/builder`, its Build screen (built with `__IN_APP__` set, which shows Add to library and Test Run). The native code in `android/` handles QR enrollment, keeps the certificate in Android's keystore, and makes the TLS connections. See [ADR-0002](docs/adr/0002-presenter-app-is-standalone-android.md).

## Not built yet

KML export from the Builder; saved Anchor locations; onboarding for Participants; the Embedded Server; and recording Scenarios.

**Not yet checked on a real TAK Server or tablet.** In particular, check that Chat Messages sent into a Data Sync show up in ATAK's All Chat Rooms, that Routes and Shapes draw as expected, and that ATAK, WinTAK and CloudTAK import the TAK Training iconset and draw its icons (with the standard symbol where it isn't installed). The engine, console and Data Sync calls are tested against stand-in servers. The Android native code (enrollment, keystore, TLS, saving files, the back button) compiles, but hasn't run on a device yet.

## License

[MIT](LICENSE), copyright (c) 2026 Jon Lee. This covers the code, the documentation and the TAK Training iconset's icons. The dependencies have their own licenses, all permissive (MIT, Apache 2.0, BSD, ISC and Bouncy Castle's MIT-style license). Their notices ship with every build as `THIRD-PARTY-NOTICES.txt` (generated from what esbuild actually bundles, by `scripts/notices.mjs`), and the Builder (⚙ Settings) and the tablet console show them under **Open-source licenses**. Map tiles, routing and place search come from outside services with their own terms.
