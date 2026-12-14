<div align="center">

# TAK Training

**Scripted, repeatable training Scenarios for TAK.**
Build a Scenario on a map, then play it into your TAK Server so Participants on their TAK Clients (ATAK, CloudTAK and others) see vehicles move, markers appear, alerts sound and chat arrive, on cue.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Scenario Builder](https://img.shields.io/badge/Scenario_Builder-open_in_browser-2ea44f.svg)](https://jdlee77.github.io/taktraining/)
[![Android](https://img.shields.io/badge/Presenter_app-Android-3DDC84.svg)](#the-presenter-app)
[![Node 20+](https://img.shields.io/badge/node-20%2B-339933.svg)](#the-command-line)

[**Open the Scenario Builder**](https://jdlee77.github.io/taktraining/) · [User guide](docs/user-guide.md) · [Presenter app](#the-presenter-app) · [Command line](#the-command-line)

![The Scenario Builder previewing a vehicle pursuit in downtown Tampa](docs/images/builder.jpg)

</div>

## Contents

- [Overview](#overview)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [The Scenario Builder](#the-scenario-builder)
- [Using Claude in the wizard (optional)](#using-claude-in-the-wizard-optional)
- [The Presenter app](#the-presenter-app)
- [The command line](#the-command-line)
- [How Runs reach Participants](#how-runs-reach-participants)
- [Writing a Scenario by hand](#writing-a-scenario-by-hand)
- [Development](#development)
- [Project status](#project-status)
- [License](#license)

## Overview

TAK Training plays scripted **Scenarios** into a TAK Server so that people holding TAK Clients can see what TAK can do, and practise using it, without staging the real thing.

| Part | What it does |
|---|---|
| **Scenario Builder** | A web app for laptops, tablets and phones. Draw Paths on a map, pick MIL-STD-2525C, public-safety and fire symbols, add markers, Routes, Shapes, alerts and Chat Messages, and arrange them on a timeline. A wizard builds a complete first draft from a few answers. |
| **Presenter app** | An Android app for the Presenter's tablet. It enrolls with your TAK Server by QR code, plays a Scenario at 1× to 10×, pauses, jumps to Cues, and resets everything off every TAK Client. The Builder is built in. |
| **Command line** | The same engine for a laptop or for scripting, over TCP or TLS. |

Every Run is published into a read-only **Data Sync** that Participants subscribe to, so they see it without any setup beyond joining it. With **Views**, each role gets its own Data Sync and a less cluttered picture.

**Highlights**

- 🧭 **Scenario wizard**: pick a type (vehicle pursuit, patrol or convoy, incident and perimeter, search, casualty and medevac, wildfire, or custom), answer a few questions and tap the places. You get timed Paths snapped to real roads, Followers, markers, Routes, Shapes, alerts, chat and Cues.
- 🤖 **Optional Claude assistant**: describe the Scenario in your own words and Claude asks the follow-up questions, using your own Anthropic API key.
- 🚒 **Fire and incident iconset**: 38 original icons (engines, tenders, crews, dozers, helitack, ICP, staging, helispots…) that fall back to standard symbols where the iconset isn't installed.
- 🛣️ **Snap to roads**, **orbits** for aircraft and drones, **convoys and flights**, pinned arrival times and altitude.
- 📥 **Import KML, KMZ and GPX**, including recorded tracks that replay at their recorded speeds, and **export KML** with timed Actor tracks for Google Earth's time slider.
- 👥 **Views by role**: give Command, Incident and Company (or your own roles) their own Data Sync, and choose what each item shows in. The chief at HQ sees the big picture; the company officer sees the hydrant.
- ⏯️ **Preview before you play**: a timeline with lanes, a playhead and Cues, and an Issues list that catches problems before export.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/builder-wizard.jpg" alt="The Scenario wizard's first step"></td>
    <td width="50%"><img src="docs/images/builder-symbols.jpg" alt="The symbol picker showing the fire resources from the iconset"></td>
  </tr>
  <tr>
    <td><b>Scenario wizard</b> (web): choose a type, answer a few questions, tap the places, and it builds the draft.</td>
    <td><b>Symbol picker</b> (web): 2525C symbols, public-safety groups, and the TAK Training fire and incident iconset.</td>
  </tr>
  <tr>
    <td><img src="docs/images/app-console.jpg" alt="The Presenter app playing Downtown pursuit at 10×"></td>
    <td><img src="docs/images/app-build.jpg" alt="The Presenter app's Build screen"></td>
  </tr>
  <tr>
    <td><b>Presenter app</b> (Android tablet): a Run live at 10×, with Cues, the Data Sync and Reset.</td>
    <td><b>Build screen</b> (Android tablet): the Builder in the app, with Test Run and Add to library.</td>
  </tr>
</table>

More screenshots, step by step, are in the [user guide](docs/user-guide.md).

## Quick start

1. **Build a Scenario.** Open the [Scenario Builder](https://jdlee77.github.io/taktraining/), tap **Wizard**, and follow the steps. Or tap **Open the sample**. Check **Issues**, then **Export zip**.
2. **Set up the tablet.** Install the Presenter app and enroll it with your TAK Server by scanning an enrollment QR code (see [The Presenter app](#the-presenter-app)).
3. **Load and play.** In the app, tap **Import Scenario (.zip)**, choose it, set the Anchor if it's relocatable, and tap **Start**.
4. **Participants watch.** They subscribe to the Run's Data Sync in ATAK or CloudTAK. When you're done, tap **Reset** and everything disappears from their screens.

## The Scenario Builder

Use it at **https://jdlee77.github.io/taktraining/**, or offline: open `builder.html` from the Builder zip in Chrome, Edge, Safari or Firefox. It needs the internet only for map tiles, snapping to roads and place search. Your work is saved as a draft in that browser as you go.

| Build | Check and share |
|---|---|
| **Actors** with symbols, Paths drawn by finger, stylus or mouse, speeds, waits, altitude, orbits and arrival times | **Timeline** with lanes, a draggable playhead, Cues and a list of every event |
| **Followers**: convoys and flights that stay a set distance behind a leader | **Preview** with alerts glowing red and Chat Messages over the map |
| **Markers, Routes and Shapes** that appear and disappear at set times | **Measure** distances and bearings |
| **Alerts** (911, Ring The Bell, In Contact, Geo-fence Breached) and **Chat Messages** | **Issues**: errors that block export, and warnings |
| **Views**: one Data Sync per role, and "Shows in" ticks on every item | **Show** one View to check what that role will see |
| **Import** from KML, KMZ (including ATAK exports) and GPX | **Export zip** for the Presenter app; **Open zip** to edit it again; **Export KML** for Google Earth and ATAK |

**On a phone** the map fills the screen, the panels slide up from a tab bar at the bottom, and the header's buttons move into a ⋯ menu. See [On a phone](docs/user-guide.md#on-a-phone).

<p align="center"><img src="docs/images/builder-phone.jpg" alt="The Scenario Builder on a phone: the map, the Selected panel and the timeline list" width="720"></p>

The [user guide](docs/user-guide.md) covers everything, with screenshots, from an empty map to a finished zip. It also has tips for good training Scenarios and a keyboard and touch reference.

**Fire and incident icons.** Fire resources and incident places come from the TAK Training iconset. Import it into each TAK Client once (**Download the iconset** in the symbol picker; in ATAK, Import → Local SD). Devices without it show a standard 2525C symbol instead. See [ADR-0005](docs/adr/0005-fire-and-incident-icons-from-our-own-iconset.md).

**Map and routing.** Under ⚙ Settings, choose OpenStreetMap, CARTO streets, Esri satellite imagery or your own tile URL. Snap to roads uses the public OpenStreetMap routing services, which allow light use only; for real use, set your own OSRM-compatible service there.

## Using Claude in the wizard (optional)

With your own **Anthropic API key**, the wizard can take a description in your words, such as *"a stolen car pursuit that ends with the driver running into a park, with a helicopter joining halfway"*, and have Claude ask the follow-up questions, one at a time, each with a recommended answer. Everything else in the Builder works without a key.

1. Sign in at **[console.anthropic.com](https://console.anthropic.com)**. This is separate from a claude.ai subscription, which doesn't include API use.
2. Add credit under **Billing**, and set a monthly spend limit under **Limits**.
3. Under **API Keys**, choose **Create Key** and copy it (it starts with `sk-ant-`; the Console shows it only once).
4. In the Builder, click **⚙**. Under **Claude (optional)**, paste the key, pick **Claude Sonnet 5.5** (faster, lower cost) or **Claude Opus 5.5** (more thorough), and click **Save**.

The key stays in that browser only and is sent only to Anthropic; use is billed to your Anthropic account, usually a few cents per wizard conversation. **Forget key** removes it. Full details are in the user guide: [Getting an Anthropic API key](docs/user-guide.md#getting-an-anthropic-api-key).

## The Presenter app

### Set up

1. **Install** the Presenter app's APK from the [Releases page](https://github.com/jdlee77/taktraining/releases) on the tablet (Android 8.0 or later). Allow installing from this source when Android asks. To build it yourself, see [Development](#development).
2. **Create a user** for the app on your TAK Server (for example `presenter`) and generate an enrollment QR code for it.
   > **Put that user in the same groups as your Participants, and not in `__ANON__`.** TAK Server creates each Data Sync in the Presenter user's groups, so only Participants in at least one of those groups can find it. If your server limits who can create Data Syncs (`missionCreateGroupsRegex` in CoreConfig), one of the user's groups must match it.
3. **Enroll**: in the app, tap **Scan enrollment QR**. The app creates a key in the tablet's keystore, sends a signing request to the server, and keeps the signed certificate and the server's CA.

The tablet needs to reach the TAK Server on these ports:

| Port | Used for |
|---|---|
| **8446** | Enrollment |
| **8089** | CoT (TLS) |
| **8443** | Data Sync API |

After enrollment, the app trusts only the CA your server returned. It doesn't check host names, because TAK Server certificates rarely include them.

### Run a Scenario

1. **Choose a Scenario** and set the **Anchor** (tap the map, **Use my position**, or type lat/lon) if it's relocatable.
2. Under **Run**, check the **Data Sync name**, or type your own (no spaces; **Default** puts the Scenario's name back). To let Participants subscribe before you start, tap **Create**; Start also creates it if needed. Once created, the name is locked. If the Scenario has **Views**, the app lists each View's Data Sync: tell each Participant which one to subscribe to. Start, Create, Clear and Delete handle all of them.
3. Tap **Start**. While it plays you can:
   - **Pause** it. Actors hold position on TAK Clients rather than greying out.
   - Play it at **1×, 2×, 5× or 10×**.
   - Jump forward to a **Cue**. Markers and positions skipped over are applied, so TAK Clients end up as if the Run had played through.
4. Tap **Reset** when you're done. Everything the Run created disappears from TAK Clients and from the Data Sync.

**Clear** removes everything in the Scenario's Data Sync, for example after the app was closed mid-Run. **Delete** clears the Data Sync and then deletes it from the TAK Server; Participants lose their subscription. If TAK Server refuses something, the log shows its reason.

**Data Syncs on this TAK Server…** lists every Data Sync the Presenter's TAK Server user can see, with who made it, how many items it holds and when it was made:

- **Archive** saves a copy as a mission package (`<name>.zip`), which ATAK (**Import → Local SD**) or the TAK Server can import. It works for any Data Sync, so you can keep a record of a Run or of someone else's Data Sync before it goes.
- **Delete** removes a Data Sync. One this tablet made is cleared off TAK Clients first, as with **Delete** above. One made by another device or person is only deleted, after you type its name, and only if the TAK Server allows it (by default, any user in its groups may; servers set to `missionDeleteRequiresOwner` allow only its owner or an admin). Its items stay on TAK Clients until they go stale. The TAK Server keeps its own archive of every deleted Data Sync in its file store.
- The Data Sync of a live Run can't be deleted: **Reset** first. To share a Scenario, zip its folder and use **Import Scenario (.zip)** on the other tablet.

### Build on the tablet

**Build** (top right) opens the Scenario Builder inside the app. It's the same Builder as on the web, with three more buttons:

- **Add to library** puts the Scenario in the app's Scenario list, ready to run. Adding the same draft again updates it.
- **Test Run** plays the draft onto real TAK Clients without adding it to the library. It uses its own Data Sync (the Scenario's name with `Test` on the end), so testing never touches the Data Sync Participants use.
- **Save zip** saves the Scenario where you choose, to share it with another tablet.

**← Presenter** goes back to the console. While a Run is live, leaving is blocked, because it would stop the Run with its items still on TAK Clients.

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

| Option | Effect |
|---|---|
| `--data-sync` | Publish into the Scenario's Data Sync (uses the API on port 8443, or `--api <url>`) |
| `--data-sync-name <name>` | Use your own Data Sync name instead of the default |
| `--insecure` | Accept a self-signed or mismatched certificate (demo servers only) |

`npm start -- clear scenarios/convoy-demo --server …` clears the Scenario's Data Sync, and `npm start -- delete …` clears and deletes it. Both take the same options as `run --data-sync`. For a Scenario with Views, `run`, `clear` and `delete` work on every View's Data Sync.

On a TAK Client connected to the same server, pan to the Anchor. You should see **ALPHA-1** driving a 600 m square, a **RALLY POINT** after 5 s and **OBJ GOLD** after 1 minute. Type `reset` (or press Ctrl+C) and they disappear from every TAK Client.

## How Runs reach Participants

Both the app and the command line publish each Run into the Scenario's **Data Sync**. Its name defaults to the Scenario's name in CamelCase with no spaces (`TAKTrainingConvoyDemo` for "Convoy demo"), and you can change it before the Data Sync is created: letters, digits, `-`, `_` and `.` only. Participants subscribe to it in ATAK or CloudTAK, but it's **read-only** for them.

A Scenario with **Views** has one Data Sync per View, named with the View on the end (`TAKTrainingStructureFire-Command`, `TAKTrainingStructureFire-Company`). Each item goes to the Data Syncs of the Views that show it, in one message that TAK Server delivers to each subscriber once. See the user guide's [Views](docs/user-guide.md#16-views-what-each-role-sees) and [ADR-0006](docs/adr/0006-views-use-one-data-sync-each.md).

Each Data Sync is owned by the device that created it: the tablet, or the machine running the command line. That device keeps the owner token TAK Server issues, and another device can't publish into the same Data Sync. If the device loses the token, for example because TAK Server answered the create with an error after making the Data Sync, the next **Start**, **Create**, **Clear** or **Delete** gets it back from the TAK Server. That works as long as the device and its TAK Server user are the same. To switch devices, or after reinstalling the app (which gives the tablet a new identity), delete the Data Sync under **Data Syncs on this TAK Server…** or on the TAK Server, or change the Data Sync name, and the next Start creates it again. See [ADR-0003](docs/adr/0003-data-syncs-read-only-one-owner-device.md).

<details>
<summary>TAK Server details</summary>

Checked against the TAK Server 5.6 source: enrollment (`/Marti/api/tls/config`, `/Marti/api/tls/signClient/v2`) and the Data Sync API (`/Marti/api/missions/...`). The app creates each Data Sync with the read-only role for Participants. It changes the Data Sync using the owner token returned at creation. Each connection first identifies itself as the owner, because TAK Server drops Data Sync messages from unidentified or read-only senders.

</details>

## Writing a Scenario by hand

Each Scenario is a folder holding `scenario.yaml`; the Builder writes the same file. An excerpt of the sample, [scenarios/convoy-demo/scenario.yaml](scenarios/convoy-demo/scenario.yaml):

```yaml
version: 2
name: Convoy demo
placement: relocatable        # positions in metres from the Anchor; "fixed" uses { lat, lon }

actors:
  - id: alpha
    callsign: ALPHA-1
    type: a-f-G-U-C           # CoT type: friendly ground unit
    path:
      speed: 8                # metres per second (~29 km/h)
      points:
        - { east: -300, north: -300 }
        - { east: 300, north: -300 }
        - { east: 300, north: 300, wait: 20 }   # halt for 20 seconds
        - { east: -300, north: 300 }
        - { east: -300, north: -300 }
      end: hold               # or disappear, stale, loop, reverse

timeline:
  - at: "+01:00"
    marker: { id: objective, callsign: OBJ GOLD, type: b-m-p-s-p-i, position: { east: 150, north: 150 } }

cues:
  - { name: Objective marked, at: "+01:00" }
```

The current format is `version: 6`; older files are still read. Actors can follow other Actors, orbit, pin arrival times and carry an iconset icon, and any item can be limited to some Views. Timeline events are markers, Routes, Shapes, alerts and Chat Messages. The full reference is in the user guide's appendix, [Writing scenario.yaml by hand](docs/user-guide.md#appendix-writing-scenarioyaml-by-hand). Vocabulary is in [CONTEXT.md](CONTEXT.md), and key decisions are in [docs/adr](docs/adr).

## Development

```sh
npm install
npm test                         # unit tests, plus end-to-end tests against a stand-in TAK Server
npm run typecheck
npm run build:builder            # the Scenario Builder → dist/builder (open builder.html)
npm run build:pages              # the Builder as one self-contained file → dist/pages/index.html
npm run build:web -- /tmp/www    # the tablet console; open /tmp/www/index.html for a simulated server
npm run build:iconset            # the TAK Training iconset → dist/taktraining-iconset.zip
npm run symbols                  # regenerate src/builder/symbols.json from the 2525C tables
npm run screenshots              # the README's screenshots → docs/images (after build:builder and build:web)
```

**The Android app** needs the Android SDK (platform 36) and JDK 17+:

```sh
scripts/make-dev-keystore.sh   # once: a development signing key (not committed)
npm run build:apk              # → android/app/build/outputs/apk/release/app-release.apk
```

Replace the development key with your organisation's before distributing the app; tablets won't update an app signed with a different key. The app is a WebView around the console in `src/app` (the same engine as the command line) and the Builder in `src/builder`. The native code in `android/` handles QR enrollment, keeps the certificate in Android's keystore, and makes the TLS connections. See [ADR-0002](docs/adr/0002-presenter-app-is-standalone-android.md).

**Releasing the app.** The [Release the Presenter app](.github/workflows/release-apk.yml) workflow tests, builds, signs and publishes the APK when you push a version tag:

1. Once: run `scripts/make-release-keystore.sh` on your own computer and add the four secrets it prints under **Settings → Secrets and variables → Actions**. Keep the keystore and its password safe and backed up: every future version must be signed with the same key.
2. For each release: raise `versionCode` and `versionName` in `android/app/build.gradle.kts`, write the notes in `docs/releases/v<version>.md` (optional), commit, then tag and push: `git tag v0.7.1 && git push origin v0.7.1`. A tag with a suffix, such as `v0.7.0-beta.1`, makes a pre-release.

The workflow refuses a tag that doesn't match `versionName`. Running it by hand from the Actions tab builds the APK as a workflow artifact without releasing it.

**GitHub Pages.** A built copy of the Builder is kept at `docs/index.html`, live at https://jdlee77.github.io/taktraining/. The `index.html` at the repository root forwards visitors to it, so Pages works whether it deploys the branch's root or its `/docs` folder. After changing the Builder, run `npm run build:pages` and copy `dist/pages/index.html` to `docs/index.html`. To host it elsewhere, publish that one file on any static web host; drafts stay in each person's own browser.

## Project status

**Not built yet:** saved Anchor locations, onboarding for Participants, the Embedded Server, and recording Scenarios.

**Not yet checked on a real TAK Server or tablet.** The engine, console and Data Sync calls are tested against stand-in servers. The Android native code (enrollment, keystore, TLS, saving files, the back button) compiles, but hasn't run on a device yet. In particular, check that:

- Chat Messages sent into a Data Sync show up in ATAK's All Chat Rooms;
- Routes and Shapes draw as expected;
- ATAK, WinTAK and CloudTAK import the TAK Training iconset and draw its icons, with the standard symbol where it isn't installed;
- the Builder's KML export opens in ATAK (Import → Local SD) as well as in Google Earth;
- a Participant subscribed to two Views sees an item that's in both only once.

## License

[MIT](LICENSE), copyright (c) 2026 Jon Lee. This covers the code, the documentation and the TAK Training iconset's icons.

The dependencies have their own licenses, all permissive (MIT, Apache 2.0, BSD, ISC and Bouncy Castle's MIT-style license). Their notices ship with every build as `THIRD-PARTY-NOTICES.txt`, generated by `scripts/notices.mjs` from what esbuild actually bundles. The Builder (⚙ Settings) and the tablet console show them under **Open-source licenses**. Map tiles, routing and place search come from outside services with their own terms.
