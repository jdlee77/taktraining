# TAK Training

Plays scripted **Scenarios** into a TAK Server so that people holding TAK Clients (ATAK, CloudTAK, other TAK-aware clients) can see what TAK can do. See [CONTEXT.md](CONTEXT.md) for the vocabulary and [docs/adr](docs/adr) for key decisions.

This is the first thin slice: one Scenario, played from the command line through a TAK Server, with **start** and **Reset**.

## Try it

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

Add `--insecure` if the server's certificate is self-signed or doesn't match its hostname (demo servers only).

On a TAK Client connected to the same server, pan to the Anchor. You should see **ALPHA-1** driving a 600 m square, a **RALLY POINT** after 5 s and **OBJ GOLD** after 1 minute. Type `reset` (or press Ctrl+C) and they disappear from every TAK Client.

## Writing a Scenario

Each Scenario is a folder holding `scenario.yaml`. See [scenarios/convoy-demo/scenario.yaml](scenarios/convoy-demo/scenario.yaml).

- `placement: relocatable` uses `{ east, north }` positions in metres from the Anchor. `placement: fixed` uses `{ lat, lon }`.
- `actors` move along `route.waypoints` at `route.speed` (m/s). `end` says what happens after the last waypoint: `hold` (keep reporting), `disappear` (removed from maps) or `stale` (stops reporting and greys out after 30 s).
- `timeline` events fire at `at` (`"+MM:SS"`, `"+HH:MM:SS"` or seconds). In this slice the only event type is `marker`.

## Development

```sh
npm test           # unit tests plus an end-to-end test against a stand-in TAK Server
npm run typecheck
```

## Not in this slice yet

Presenter console, pause, speed and Cues, other event types (routes, shapes, alerts, chat), onboarding for Participants, the Embedded Server, and recording Scenarios. Not yet checked on a real TAK Server or device.
