#!/usr/bin/env -S npx tsx
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { clearDataSync, deleteDataSync } from "./clear.ts";
import { DataSync, dataSyncNameFor, dataSyncNameProblem, scenarioDataSyncs } from "./datasync.ts";
import { loadScenario } from "./node/load.ts";
import { NodeTakApi } from "./node/tak-api.ts";
import { FileTokens } from "./node/tokens.ts";
import { RunPlayer, SPEEDS, type Speed } from "./run.ts";
import { ScenarioError } from "./scenario.ts";
import { TakServerConnection } from "./tak.ts";

const USAGE = `Play a Scenario into a TAK Server.

Usage:
  taktraining run <scenario-folder> --server <url> [options]
  taktraining clear <scenario-folder> --server <url> [options]
  taktraining delete <scenario-folder> --server <url> [options]
  taktraining check <scenario-folder>

"clear" removes everything in the Scenario's Data Sync from TAK Clients and
from the Data Sync, such as leftovers from a Run that was never reset.
"delete" clears the Data Sync and then deletes it from the TAK Server; only the
machine that created it can. Both use the same --data-sync-name, --api, --uid
and --tokens as "run --data-sync".

A Scenario with Views uses one Data Sync per View, named <data-sync-name>-<View>,
such as TAKTrainingWildfire-Command. Each Participant subscribes to the one for
their role. run, clear and delete handle all of them.

Options:
  --server <url>        tcp://host:8087 or ssl://host:8089
  --anchor <lat,lon>    where to place a relocatable Scenario
  --cert <file.p12>     client certificate for ssl://
  --passphrase <text>   passphrase for the .p12 (default: atakatak)
  --ca <file.pem>       CA certificate that signed the server's certificate
  --insecure            don't check the server's certificate (demo servers only)
  --data-sync           publish into the Scenario's Data Sync, so only its
                        subscribers see the Run (created if it doesn't exist)
  --data-sync-name <n>  the Data Sync's name: letters, digits, - _ . and no spaces
                        (default: TAKTraining + the Scenario's name in CamelCase)
  --api <url>           TAK Server API for Data Sync (default: https://<server>:8443)
  --uid <uid>           this machine's client uid on the TAK Server (default: taktraining-cli)
  --tokens <file>       where Data Sync owner tokens are kept
                        (default: ~/.config/taktraining/datasync-tokens.json)

While a Run plays, type:
  pause | resume        stop or restart Run Time
  speed <1|2|5|10>      play faster than real time
  cues                  list the Cues still ahead
  cue <name>            jump forward to a Cue
  reset (or Ctrl+C)     remove everything the Run put on TAK Clients and exit`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      server: { type: "string" },
      anchor: { type: "string" },
      cert: { type: "string" },
      passphrase: { type: "string", default: "atakatak" },
      ca: { type: "string" },
      insecure: { type: "boolean", default: false },
      "data-sync": { type: "boolean", default: false },
      "data-sync-name": { type: "string" },
      api: { type: "string" },
      uid: { type: "string", default: "taktraining-cli" },
      tokens: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, folder] = positionals;
  if (values.help || !command || !folder) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }

  const scenario = await loadScenario(folder);
  if (command === "check") {
    console.log(
      `OK: "${scenario.name}" (${scenario.placement}), ${scenario.actors.length} Actors, ` +
        `${scenario.timeline.length} timeline events, ${scenario.cues.length} Cues`,
    );
    return 0;
  }
  if (command !== "run" && command !== "clear" && command !== "delete") {
    console.error(`unknown command "${command}"\n\n${USAGE}`);
    return 2;
  }
  if (!values.server) {
    console.error("--server is required");
    return 2;
  }
  const dataSyncName = values["data-sync-name"] ?? dataSyncNameFor(scenario);
  const nameProblem = dataSyncNameProblem(dataSyncName);
  if (nameProblem) {
    console.error(`--data-sync-name "${dataSyncName}": ${nameProblem}`);
    return 2;
  }
  const makeDataSyncs = (api: NodeTakApi) =>
    scenarioDataSyncs(scenario, dataSyncName, (name) => new DataSync(name, api, values.uid, new FileTokens(values.tokens)));

  if (command === "clear" || command === "delete") {
    const tls = { certP12: values.cert, passphrase: values.passphrase, caPem: values.ca, insecure: values.insecure };
    const server = new TakServerConnection({ url: values.server, ...tls });
    await server.connect();
    const apiUrl = values.api ?? `https://${new URL(values.server).hostname}:8443`;
    let failures = 0;
    try {
      // A Scenario with Views has one Data Sync per View: clear or delete each.
      for (const { ds } of makeDataSyncs(new NodeTakApi(apiUrl, tls))) {
        if (command === "delete") {
          const { cleared, deleted } = await deleteDataSync(ds, server.send);
          const items = `${cleared.length} item${cleared.length === 1 ? "" : "s"}`;
          console.log(deleted ? `Deleted the Data Sync "${ds.name}" and removed ${items} from TAK Clients.` : `The Data Sync "${ds.name}" doesn't exist.`);
          continue;
        }
        const { cleared, failed } = await clearDataSync(ds, server.send);
        console.log(`Cleared ${cleared.length} item${cleared.length === 1 ? "" : "s"} from TAK Clients and the Data Sync "${ds.name}".`);
        for (const f of failed) console.error(`Couldn't remove ${f.item.callsign ?? f.item.uid}: ${f.reason}`);
        failures += failed.length;
      }
      return failures ? 1 : 0;
    } finally {
      await server.close();
    }
  }

  const anchor = values.anchor ? parseAnchor(values.anchor) : undefined;
  if (scenario.placement === "relocatable" && !anchor) {
    console.error(`"${scenario.name}" is relocatable: pass --anchor <lat,lon>`);
    return 2;
  }

  const tls = { certP12: values.cert, passphrase: values.passphrase, caPem: values.ca, insecure: values.insecure };
  const server = new TakServerConnection({ url: values.server, ...tls });
  await server.connect();
  console.log(`Connected to ${values.server}`);

  let dataSyncs: ReturnType<typeof makeDataSyncs> | undefined;
  if (values["data-sync"]) {
    const apiUrl = values.api ?? `https://${new URL(values.server).hostname}:8443`;
    dataSyncs = makeDataSyncs(new NodeTakApi(apiUrl, tls));
  }

  const player = new RunPlayer(scenario, server.send, {
    anchor,
    dataSyncs,
    onError: (e) => console.error(`Data Sync problem: ${e.message}`),
  });
  const run = player.run;
  await player.start();
  if (dataSyncs) {
    for (const { view, ds } of dataSyncs) {
      const found = player.dataSyncsFound.get(ds.name);
      if (found === "reclaimed") console.log(`Recovered the Data Sync "${ds.name}": this machine created it earlier.`);
      console.log(view ? `${view.name} view: Data Sync "${ds.name}". Participants in this role subscribe to it.` : `Publishing into Data Sync "${ds.name}". Participants must subscribe to it.`);
    }
  }
  console.log(`Run ${run.id} of "${scenario.name}" started. Type "reset" or press Ctrl+C to reset.`);

  return new Promise((resolve) => {
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      await player.reset();
      await server.close();
      console.log(`Run ${run.id} reset: its items were removed from TAK Clients.`);
      input.close();
      resolve(0);
    };
    server.whenClosed(() => {
      if (done) return;
      done = true;
      console.error("Lost the connection to the TAK Server; the Run's items could not be removed.");
      input.close();
      resolve(1);
    });
    const input = createInterface({ input: process.stdin });
    input.on("line", (line) => {
      const [command, ...rest] = line.trim().split(/\s+/);
      const arg = rest.join(" ");
      try {
        switch (command) {
          case "reset":
            return void finish();
          case "pause":
            player.pause();
            break;
          case "resume":
            player.resume();
            break;
          case "speed": {
            const speed = Number(arg.replace(/x$/i, ""));
            if (!SPEEDS.includes(speed as Speed)) throw new Error(`speed must be one of ${SPEEDS.join(", ")}`);
            player.setSpeed(speed as Speed);
            break;
          }
          case "cues": {
            const ahead = player.upcomingCues;
            console.log(ahead.length ? ahead.map((c) => `  ${formatTime(c.at)}  ${c.name}`).join("\n") : "No Cues ahead.");
            break;
          }
          case "cue":
            player.jumpTo(arg);
            break;
          case "":
            break;
          default:
            console.log(`Unknown command "${command}". Commands: pause, resume, speed <n>, cues, cue <name>, reset.`);
        }
      } catch (err) {
        console.log((err as Error).message);
      }
      console.log(`${formatTime(player.elapsed)} into the Run${player.paused ? ", paused" : ""}, ${player.speed}× speed.`);
    });
    process.once("SIGINT", () => void finish());
  });
}

function formatTime(seconds: number) {
  const t = Math.floor(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function parseAnchor(text: string) {
  const [lat, lon] = text.split(",").map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new ScenarioError(`--anchor must be "lat,lon", got "${text}"`);
  }
  return { lat, lon };
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof ScenarioError ? err.message : `Error: ${err.message ?? err}`);
    process.exit(1);
  },
);
