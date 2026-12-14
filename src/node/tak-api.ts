import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { TakApi, TakApiResponse } from "../datasync.ts";
import type { TakServerOptions } from "../tak.ts";

/** TAK Server's HTTPS API from Node, authenticating with the same client certificate as the CoT connection. */
export class NodeTakApi implements TakApi {
  private readonly agent: https.Agent | undefined;

  /** `baseUrl` is usually https://host:8443. http:// is accepted for tests. */
  constructor(
    private readonly baseUrl: string,
    tls: Omit<TakServerOptions, "url"> = {},
  ) {
    this.agent = baseUrl.startsWith("https:")
      ? new https.Agent({
          pfx: tls.certP12 ? readFileSync(tls.certP12) : undefined,
          passphrase: tls.passphrase,
          ca: tls.caPem ? readFileSync(tls.caPem) : undefined,
          rejectUnauthorized: !tls.insecure,
          checkServerIdentity: tls.insecure ? () => undefined : undefined,
        })
      : undefined;
  }

  request(method: string, path: string, jsonBody?: unknown, headers: Record<string, string> = {}): Promise<TakApiResponse> {
    const url = new URL(path, this.baseUrl);
    const body = jsonBody === undefined ? undefined : JSON.stringify(jsonBody);
    const lib = url.protocol === "https:" ? https : http;
    return new Promise((resolve, reject) => {
      const req = lib.request(
        url,
        {
          method,
          agent: this.agent,
          headers: {
            Accept: "application/json",
            ...headers,
            ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}),
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (d) => (text += d));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text }));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  }

  download(path: string): Promise<{ status: number; bytes: Uint8Array }> {
    const url = new URL(path, this.baseUrl);
    const lib = url.protocol === "https:" ? https : http;
    return new Promise((resolve, reject) => {
      const req = lib.request(url, { method: "GET", agent: this.agent }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d: Buffer) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, bytes: new Uint8Array(Buffer.concat(chunks)) }));
      });
      req.on("error", reject);
      req.end();
    });
  }
}
