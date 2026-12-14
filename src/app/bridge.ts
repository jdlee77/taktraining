/**
 * The boundary between the console (in the WebView) and the Android app around it,
 * which does what a browser can't: scan and act on enrollment QR codes, keep the
 * platform's certificate, and talk to the TAK Server with it.
 */
import type { TakApi, TakApiResponse } from "../datasync.ts";

export interface Enrollment {
  host: string;
  username: string;
  /** This tablet's client uid on the TAK Server; it owns the Data Syncs it creates. */
  clientUid: string;
}

export interface NativeBridge extends TakApi {
  download(path: string): Promise<{ status: number; bytes: Uint8Array }>;
  /** Scan a TAK Server enrollment QR code and obtain a certificate with it. */
  scanAndEnroll(): Promise<Enrollment>;
  /** The current enrollment, if any. */
  enrollment(): Promise<Enrollment | null>;
  forgetEnrollment(): Promise<void>;
  /** Open the CoT connection (TLS, port 8089) with the enrolled certificate. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(cotXml: string): void;
  /** Called if the CoT connection drops. */
  onDisconnected(handler: (reason: string) => void): void;
  /** Called with messages from the app for the Presenter, such as needing to enroll again. */
  onNotice(handler: (message: string) => void): void;
  /**
   * Save a file where the Presenter chooses (a WebView can't download). Resolves with the
   * name it was saved as; rejects if they cancel.
   */
  saveFile(name: string, bytes: Uint8Array, mimeType: string): Promise<string>;
}

/** What the Android app exposes as window.TakNative (see TakBridge.kt). */
interface AndroidInterface {
  call(id: string, method: string, argsJson: string): void;
  send(cotXml: string): void;
}

declare global {
  interface Window {
    TakNative?: AndroidInterface;
    __takNative?: {
      settle(id: string, ok: boolean, resultJson: string): void;
      event(name: string, dataJson: string): void;
    };
  }
}

class AndroidBridge implements NativeBridge {
  private next = 0;
  private readonly waiting = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private disconnected: ((reason: string) => void) | undefined;
  private notice: ((message: string) => void) | undefined;

  constructor(private readonly android: AndroidInterface) {
    window.__takNative = {
      settle: (id, ok, resultJson) => {
        const w = this.waiting.get(id);
        if (!w) return;
        this.waiting.delete(id);
        const result = JSON.parse(resultJson);
        if (ok) w.resolve(result);
        else w.reject(new Error(String(result)));
      },
      event: (name, dataJson) => {
        if (name === "disconnected") this.disconnected?.(String(JSON.parse(dataJson)));
        if (name === "notice") this.notice?.(String(JSON.parse(dataJson)));
      },
    };
  }

  private call<T>(method: string, args: unknown[] = []): Promise<T> {
    const id = String(++this.next);
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.android.call(id, method, JSON.stringify(args));
    });
  }

  scanAndEnroll = () => this.call<Enrollment>("scanAndEnroll");
  enrollment = () => this.call<Enrollment | null>("enrollment");
  forgetEnrollment = () => this.call<void>("forgetEnrollment");
  connect = () => this.call<void>("connect");
  disconnect = () => this.call<void>("disconnect");
  send = (cotXml: string) => this.android.send(cotXml);
  onDisconnected = (handler: (reason: string) => void) => void (this.disconnected = handler);
  onNotice = (handler: (message: string) => void) => void (this.notice = handler);
  saveFile = (name: string, bytes: Uint8Array, mimeType: string) => this.call<string>("saveFile", [name, toBase64(bytes), mimeType]);
  request = (method: string, path: string, jsonBody?: unknown, headers: Record<string, string> = {}) =>
    this.call<TakApiResponse>("request", [method, path, jsonBody === undefined ? null : JSON.stringify(jsonBody), headers]);
  download = async (path: string) => {
    const { status, base64 } = await this.call<{ status: number; base64: string }>("download", [path]);
    return { status, bytes: fromBase64(base64) };
  };
}

/**
 * Stands in for the Android app in a desktop browser, so the console can be developed
 * and tested without a tablet. Pretends to be enrolled with a server that has an
 * in-memory Data Sync API.
 */
export class MockBridge implements NativeBridge {
  sent: string[] = [];
  dataSyncs = new Map<string, Set<string>>();
  /** Who created each Data Sync; the mock tablet's own unless a test says otherwise. */
  creators = new Map<string, string>();
  private enrolled: Enrollment | null = null;

  async scanAndEnroll() {
    this.enrolled = { host: "takserver.example", username: "presenter", clientUid: "taktraining-presenter-mock" };
    return this.enrolled;
  }
  async enrollment() {
    return this.enrolled;
  }
  async forgetEnrollment() {
    this.enrolled = null;
  }
  async connect() {
    if (!this.enrolled) throw new Error("not enrolled");
  }
  async disconnect() {}
  send(cotXml: string) {
    this.sent.push(cotXml);
  }
  onDisconnected() {}
  onNotice() {}
  saved: { name: string; size: number }[] = [];
  async saveFile(name: string, bytes: Uint8Array, mimeType: string) {
    // In a desktop browser, an ordinary download.
    this.saved.push({ name, size: bytes.length });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return name;
  }
  async request(method: string, path: string, jsonBody?: unknown): Promise<TakApiResponse> {
    // Owner tokens aren't checked here; the Node tests cover that against a stricter fake.
    const url = new URL(path, "https://mock");
    if (url.pathname === "/Marti/api/groups/all") {
      return { status: 200, body: JSON.stringify({ data: [{ name: "Demo", direction: "OUT" }] }) };
    }
    const me = this.enrolled?.clientUid ?? "";
    if (url.pathname === "/Marti/api/missions" && method === "GET") {
      const data = [...this.dataSyncs].map(([name, items]) => ({
        name,
        description: "",
        creatorUid: this.creators.get(name) ?? me,
        createTime: new Date().toISOString(),
        uids: [...items].map((data) => ({ data })),
      }));
      return { status: 200, body: JSON.stringify({ data }) };
    }
    const [, name, contents] = /^\/Marti\/api\/missions\/([^/]+)(\/contents|\/subscription)?$/.exec(url.pathname) ?? [];
    const key = decodeURIComponent(name ?? "");
    const ds = this.dataSyncs.get(key);
    if (!contents && method === "GET") {
      if (!ds) return { status: 404, body: "" };
      const uids = [...ds].map((uid) => ({ data: uid, details: { type: "a-f-G-U-C" } }));
      return { status: 200, body: JSON.stringify({ data: [{ name: key, creatorUid: this.creators.get(key) ?? me, uids }] }) };
    }
    if (!contents && method === "PUT") {
      this.dataSyncs.set(key, new Set());
      this.creators.set(key, me);
      return { status: 201, body: JSON.stringify({ data: [{ name: key, token: "mock-owner-token" }] }) };
    }
    if (!ds) return { status: 404, body: "" };
    if (contents === "/subscription") {
      if ((this.creators.get(key) ?? me) !== url.searchParams.get("uid")) return { status: 404, body: "" };
      return { status: 200, body: JSON.stringify({ data: { token: "mock-owner-token", role: { type: "MISSION_OWNER" } } }) };
    }
    if (!contents && method === "DELETE") {
      this.dataSyncs.delete(key);
      this.creators.delete(key);
      return { status: 200, body: "" };
    }
    if (method === "PUT") (jsonBody as { uids: string[] }).uids.forEach((u) => ds.add(u));
    if (method === "DELETE") ds.delete(url.searchParams.get("uid")!);
    return { status: 200, body: "" };
  }

  async download(path: string) {
    const name = decodeURIComponent(/^\/Marti\/api\/missions\/([^/]+)\/archive$/.exec(path)?.[1] ?? "");
    const ds = this.dataSyncs.get(name);
    if (!ds) return { status: 404, bytes: new Uint8Array() };
    return { status: 200, bytes: new TextEncoder().encode(`PK stand-in archive of ${name}: ${[...ds].join(", ")}`) };
  }
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function nativeBridge(): NativeBridge {
  if (window.TakNative) return new AndroidBridge(window.TakNative);
  const mock = new MockBridge();
  (window as unknown as { __takMock: MockBridge }).__takMock = mock; // for browser tests
  return mock;
}
