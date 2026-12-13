import http from "node:http";
import net from "node:net";

/** Stands in for a TAK Server's streaming CoT port: records everything clients send. */
export function fakeCotPort() {
  let received = "";
  const server = net.createServer((socket) => socket.on("data", (d) => (received += d)));
  return new Promise<{ port: number; received: () => string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        received: () => received,
        close: () => server.close(),
      }),
    ),
  );
}

/**
 * Stands in for the Data Sync ("missions") part of TAK Server 5.6's API, kept in memory.
 * Like the real server, it returns an owner token on creation and, for read-only Data
 * Syncs, refuses changes that don't carry it.
 */
export function fakeTakApi(myGroups: { name: string; direction: string }[] = []) {
  const dataSyncs = new Map<string, Set<string>>();
  const dataSyncGroups = new Map<string, string[]>();
  const dataSyncRoles = new Map<string, string>();
  const ownerTokens = new Map<string, string>();
  const log: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      log.push(`${req.method} ${url.pathname}`);
      if (url.pathname === "/Marti/api/groups/all") {
        return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ version: "3", data: myGroups }));
      }
      const m = /^\/Marti\/api\/missions\/([^/]+)(\/contents)?$/.exec(url.pathname);
      if (!m) return void res.writeHead(404).end();
      const name = decodeURIComponent(m[1]);
      const ds = dataSyncs.get(name);
      if (!m[2] && req.method === "GET") {
        if (!ds) return void res.writeHead(404).end();
        const uids = [...ds].map((uid) => ({ data: uid, creatorUid: "x", details: { type: "a-f-G-U-C", callsign: uid } }));
        return void res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ version: "3", type: "Mission", data: [{ name, uids }] }));
      }
      if (!m[2] && req.method === "PUT") {
        if (!url.searchParams.get("creatorUid")) return void res.writeHead(400).end();
        dataSyncs.set(name, new Set());
        dataSyncGroups.set(name, url.searchParams.getAll("group"));
        dataSyncRoles.set(name, url.searchParams.get("defaultRole") ?? "MISSION_SUBSCRIBER");
        const token = `owner-token-${dataSyncs.size}`;
        ownerTokens.set(name, token);
        return void res
          .writeHead(201, { "Content-Type": "application/json" })
          .end(JSON.stringify({ version: "3", type: "Mission", data: [{ name, token }] }));
      }
      if (!ds) return void res.writeHead(404).end();
      if (!m[2] && req.method === "DELETE") {
        const auth = req.headers["missionauthorization"];
        if (auth !== `Bearer ${ownerTokens.get(name)}`) return void res.writeHead(403).end();
        if (!url.searchParams.get("creatorUid")) return void res.writeHead(400).end();
        dataSyncs.delete(name);
        return void res.writeHead(200).end();
      }
      const auth = req.headers["missionauthorization"] ?? req.headers["authorization"];
      const isOwner = auth === `Bearer ${ownerTokens.get(name)}`;
      if (!isOwner && dataSyncRoles.get(name) === "MISSION_READONLY_SUBSCRIBER") return void res.writeHead(403).end();
      if (req.method === "PUT") {
        for (const uid of JSON.parse(body).uids) ds.add(uid);
        return void res.writeHead(200).end();
      }
      if (req.method === "DELETE") {
        ds.delete(url.searchParams.get("uid")!);
        return void res.writeHead(200).end();
      }
      res.writeHead(405).end();
    });
  });
  return new Promise<{
    url: string;
    dataSyncs: typeof dataSyncs;
    dataSyncGroups: typeof dataSyncGroups;
    dataSyncRoles: typeof dataSyncRoles;
    log: string[];
    close: () => void;
  }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
        dataSyncs,
        dataSyncGroups,
        dataSyncRoles,
        log,
        close: () => server.close(),
      }),
    ),
  );
}

export async function until(check: () => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}
