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

/** How the stand-in answers creating a Data Sync, to copy TAK Server's failures. */
export type CreateFailure =
  /** Created, but answered 500 with the owner token still in the body (id read back as 0). */
  | "500-with-token"
  /** Created with the owner subscription, but answered 500 with only an error message. */
  | "500-after-subscribe"
  /** Created without any owner subscription, then answered 500. */
  | "500-before-subscribe";

/**
 * Stands in for the Data Sync ("missions") part of TAK Server 5.6's API, kept in memory.
 * Like the real server, it returns an owner token on creation and, for read-only Data
 * Syncs, refuses changes that don't carry it. It keeps the creator's owner subscription,
 * which GET .../subscription?uid= returns. Every request comes from the same TAK Server user.
 */
export function fakeTakApi(myGroups: { name: string; direction: string }[] = [], opts: { createFailure?: CreateFailure; deleteRequiresOwner?: boolean } = {}) {
  const dataSyncs = new Map<string, Set<string>>();
  const dataSyncGroups = new Map<string, string[]>();
  const dataSyncRoles = new Map<string, string>();
  const creators = new Map<string, string>();
  const ownerTokens = new Map<string, string>();
  /** name → client uid → subscription */
  const subscriptions = new Map<string, Map<string, { token: string; role: string }>>();
  const log: string[] = [];
  let tokenCount = 0;
  const json = (res: http.ServerResponse, status: number, body: unknown) =>
    void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      log.push(`${req.method} ${url.pathname}`);
      if (url.pathname === "/Marti/api/groups/all") return json(res, 200, { version: "3", data: myGroups });
      if (url.pathname === "/Marti/api/missions" && req.method === "GET") {
        const data = [...dataSyncs].map(([name, items], i) => ({
          name,
          description: `about ${name}`,
          creatorUid: creators.get(name),
          createTime: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
          uids: [...items].map((data) => ({ data })),
        }));
        return json(res, 200, { version: "3", type: "Mission", data });
      }
      const m = /^\/Marti\/api\/missions\/([^/]+)(\/contents|\/subscription|\/archive)?$/.exec(url.pathname);
      if (!m) return void res.writeHead(404).end();
      const name = decodeURIComponent(m[1]);
      const ds = dataSyncs.get(name);
      if (!m[2] && req.method === "GET") {
        if (!ds) return void res.writeHead(404).end();
        const uids = [...ds].map((uid) => ({ data: uid, creatorUid: "x", details: { type: "a-f-G-U-C", callsign: uid } }));
        return json(res, 200, { version: "3", type: "Mission", data: [{ name, creatorUid: creators.get(name), uids }] });
      }
      if (!m[2] && req.method === "PUT") {
        const creator = url.searchParams.get("creatorUid");
        if (!creator) return void res.writeHead(400).end();
        dataSyncs.set(name, new Set());
        creators.set(name, creator);
        dataSyncGroups.set(name, url.searchParams.getAll("group"));
        dataSyncRoles.set(name, url.searchParams.get("defaultRole") ?? "MISSION_SUBSCRIBER");
        if (opts.createFailure === "500-before-subscribe") return json(res, 500, { status: "ERROR", message: "exception in createMission" });
        const token = `owner-token-${++tokenCount}`;
        ownerTokens.set(name, token);
        subscriptions.set(name, new Map([[creator, { token, role: "MISSION_OWNER" }]]));
        if (opts.createFailure === "500-after-subscribe") return json(res, 500, { status: "ERROR", message: "exception in createMission" });
        return json(res, opts.createFailure === "500-with-token" ? 500 : 201, { version: "3", type: "Mission", data: [{ name, token }] });
      }
      if (!ds) return void res.writeHead(404).end();
      if (m[2] === "/subscription" && req.method === "GET") {
        const sub = subscriptions.get(name)?.get(url.searchParams.get("uid") ?? "");
        if (!sub) return json(res, 404, { status: "ERROR", message: "Mission subscription not found" });
        return json(res, 200, { version: "3", type: "MissionSubscription", data: { token: sub.token, clientUid: url.searchParams.get("uid"), role: { type: sub.role } } });
      }
      if (m[2] === "/archive" && req.method === "GET") {
        // A stand-in mission package: a zip's first bytes, then the items.
        return void res.writeHead(200, { "Content-Type": "application/zip" }).end(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from([...ds].join("\n"))]));
      }
      const auth = req.headers["missionauthorization"] ?? req.headers["authorization"];
      const isOwner = auth === `Bearer ${ownerTokens.get(name)}`;
      if (!m[2] && req.method === "DELETE") {
        // Like TAK Server: anyone in its groups may delete it, unless missionDeleteRequiresOwner.
        if (opts.deleteRequiresOwner && !isOwner) return json(res, 403, { status: "ERROR", message: "Only mission owner or admin can delete a mission" });
        if (!url.searchParams.get("creatorUid")) return void res.writeHead(400).end();
        dataSyncs.delete(name);
        subscriptions.delete(name);
        return void res.writeHead(200).end();
      }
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
