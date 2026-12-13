import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";

export interface TakServerOptions {
  /** tcp://host:8087 (unencrypted) or ssl://host:8089 (TLS, usually with a client certificate). */
  url: string;
  /** Client certificate and key as a .p12 file, as issued by TAK Server. */
  certP12?: string;
  /** Passphrase for the .p12 (TAK Server's default is "atakatak"). */
  passphrase?: string;
  /** PEM file of the CA that signed the server's certificate. */
  caPem?: string;
  /** Skip checking the server's certificate. Only for demo servers with self-signed certificates. */
  insecure?: boolean;
}

/** A client connection to a TAK Server that the platform sends CoT through. */
export class TakServerConnection {
  private socket: net.Socket | undefined;
  private onClose: ((err?: Error) => void) | undefined;

  constructor(private readonly options: TakServerOptions) {}

  connect(): Promise<void> {
    const { protocol, hostname, port } = new URL(this.options.url);
    const portNumber = Number(port || (protocol === "tcp:" ? 8087 : 8089));

    return new Promise((resolve, reject) => {
      let socket: net.Socket;
      if (protocol === "tcp:") {
        socket = net.connect({ host: hostname, port: portNumber }, () => resolve());
      } else if (protocol === "ssl:" || protocol === "tls:") {
        const o = this.options;
        socket = tls.connect(
          {
            host: hostname,
            port: portNumber,
            pfx: o.certP12 ? readFileSync(o.certP12) : undefined,
            passphrase: o.passphrase,
            ca: o.caPem ? readFileSync(o.caPem) : undefined,
            rejectUnauthorized: !o.insecure,
            // TAK Server certificates rarely name the host they are reached by.
            checkServerIdentity: o.insecure ? () => undefined : undefined,
          },
          () => resolve(),
        );
      } else {
        reject(new Error(`unsupported TAK Server URL ${this.options.url}: use tcp:// or ssl://`));
        return;
      }
      socket.once("error", reject);
      socket.on("close", () => this.onClose?.());
      // TAK Servers echo traffic from other clients back to us; we don't need it yet.
      socket.on("data", () => {});
      this.socket = socket;
    });
  }

  /** Called if the connection drops. */
  whenClosed(handler: (err?: Error) => void): void {
    this.onClose = handler;
  }

  readonly send = (cotXml: string): void => {
    if (!this.socket || this.socket.destroyed) throw new Error("not connected to the TAK Server");
    this.socket.write(cotXml + "\n");
  };

  /** Flush anything queued, then close. */
  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.socket || this.socket.destroyed) return resolve();
      this.onClose = undefined;
      this.socket.end(() => resolve());
    });
  }
}
