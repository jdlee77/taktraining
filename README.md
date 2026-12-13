# TAK Training

Plays scripted **Scenarios** into a TAK Server so that people holding TAK Clients (ATAK, CloudTAK, other TAK-aware clients) can see what TAK can do. See [CONTEXT.md](CONTEXT.md) for the vocabulary and [docs/adr](docs/adr) for key decisions.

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

## Writing a Scenario

Each Scenario is a folder holding `scenario.yaml`. See [scenarios/convoy-demo/scenario.yaml](scenarios/convoy-demo/scenario.yaml).

- `placement: relocatable` uses `{ east, north }` positions in metres from the Anchor. `placement: fixed` uses `{ lat, lon }`.
- `actors` move along `route.waypoints` at `route.speed` (m/s). `end` says what happens after the last waypoint: `hold` (keep reporting), `disappear` (removed from maps) or `stale` (stops reporting and greys out after 30 s).
- `timeline` events fire at `at` (`"+MM:SS"`, `"+HH:MM:SS"` or seconds). For now, the only event type is `marker`.
- `cues` are named points (`name`, `at`) the Presenter can jump forward to.

## Development

```sh
npm test           # unit tests plus end-to-end tests against a stand-in TAK Server
npm run typecheck
npm run build:web -- /tmp/www   # build the console; open /tmp/www/index.html for a simulated server
```

Building the app needs the Android SDK (platform 36) and JDK 17+:

```sh
scripts/make-dev-keystore.sh   # once: a development signing key (not committed)
npm run build:apk              # → android/app/build/outputs/apk/release/app-release.apk
```

Replace the development key with your organisation's before distributing the app. Tablets won't update an app signed with a different key.

The app is a WebView around the console in `src/app` (the same engine as the command line). The native code in `android/` handles QR enrollment, keeps the certificate in Android's keystore, and makes the TLS connections. See [ADR-0002](docs/adr/0002-presenter-app-is-standalone-android.md).

## Not built yet

Other event types (routes, shapes, alerts, chat); saved Anchor locations; onboarding for Participants; the Embedded Server; and recording Scenarios.

**Not yet checked on a real TAK Server or tablet.** The engine, console and Data Sync calls are tested against stand-in servers. The Android native code (enrollment, keystore, TLS) compiles, but hasn't run on a device yet.
