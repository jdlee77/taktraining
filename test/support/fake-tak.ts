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

/** Stands in for the Data Sync ("missions") part of a TAK Server's API, kept in memory. */
export function fakeTakApi(myGroups: { name: string; direction: string }[] = []) {
  const dataSyncs = new Map<string, Set<string>>();
  const dataSyncGroups = new Map<string, string[]>();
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
      if (!m[2] && req.method === "GET") return void res.writeHead(ds ? 200 : 404).end();
      if (!m[2] && req.method === "PUT") {
        if (!url.searchParams.get("creatorUid")) return void res.writeHead(400).end();
        dataSyncs.set(name, new Set());
        dataSyncGroups.set(name, url.searchParams.getAll("group"));
        return void res.writeHead(201).end();
      }
      if (!ds) return void res.writeHead(404).end();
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
  return new Promise<{ url: string; dataSyncs: typeof dataSyncs; dataSyncGroups: typeof dataSyncGroups; log: string[]; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
        dataSyncs,
        dataSyncGroups,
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
