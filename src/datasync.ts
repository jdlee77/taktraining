/**
 * Data Syncs on a TAK Server (called "missions" in the TAK Server API).
 * Each Scenario has one; Runs publish into it, so only its subscribers see them.
 */
import type { Scenario } from "./scenario.ts";

export interface TakApiResponse {
  status: number;
  body: string;
}

/** Makes requests to a TAK Server's HTTPS API (usually port 8443, authenticated by client certificate). */
export interface TakApi {
  request(
    method: "GET" | "PUT" | "DELETE" | "POST",
    path: string,
    jsonBody?: unknown,
    headers?: Record<string, string>,
  ): Promise<TakApiResponse>;
}

/**
 * Keeps the owner token TAK Server returns when this device creates a Data Sync.
 * It is returned only once and is needed for every later change, so it must persist.
 */
export interface DataSyncTokens {
  get(dataSyncName: string): string | undefined;
  set(dataSyncName: string, token: string): void;
}

export class MemoryTokens implements DataSyncTokens {
  private readonly tokens = new Map<string, string>();
  get = (name: string) => this.tokens.get(name);
  set = (name: string, token: string) => void this.tokens.set(name, token);
}

export class TakApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function dataSyncNameFor(scenario: Scenario): string {
  return `TAK Training - ${scenario.name}`;
}

/**
 * A Scenario's Data Sync. Participants are read-only subscribers; this device is its owner.
 *
 * TAK Server only passes on streamed CoT addressed to a Data Sync if the sending
 * connection's client uid has a subscription with write access, so the CoT connection must
 * identify itself with the same uid as `creatorUid` (see buildIdentity in cot.ts).
 */
export class DataSync {
  private readonly base: string;

  constructor(
    readonly name: string,
    private readonly api: TakApi,
    /** This device's uid on the TAK Server: the creator and owner of the Data Sync. */
    readonly creatorUid: string,
    private readonly tokens: DataSyncTokens,
  ) {
    this.base = `/Marti/api/missions/${encodeURIComponent(name)}`;
  }

  /**
   * Create the Data Sync unless it already exists. Returns true if it was created.
   * It is created in the platform user's own groups, so the Participants who share a
   * group with the Presenter can find it. (Without groups, TAK Server puts it in __ANON__.)
   */
  async ensure(description: string): Promise<boolean> {
    const existing = await this.api.request("GET", this.base);
    if (existing.status === 200) {
      if (!this.tokens.get(this.name)) {
        throw new TakApiError(
          `The Data Sync "${this.name}" already exists but wasn't created by this device, so it can't publish into it. ` +
            "Delete that Data Sync on the TAK Server (or use the device that created it), then start again.",
          403,
        );
      }
      return false;
    }
    if (existing.status !== 404) this.fail("look up", existing);

    const query = new URLSearchParams({
      creatorUid: this.creatorUid,
      description,
      tool: "public",
      // Participants can see the Run but not change it.
      defaultRole: "MISSION_READONLY_SUBSCRIBER",
    });
    for (const group of await this.myGroups()) query.append("group", group);
    const created = await this.api.request("PUT", `${this.base}?${query}`);
    if (created.status < 200 || created.status >= 300) this.fail("create", created);

    let token: string | undefined;
    try {
      token = JSON.parse(created.body).data?.[0]?.token;
    } catch {
      // handled below
    }
    if (!token) throw new TakApiError(`The TAK Server created "${this.name}" but didn't return its owner token.`, created.status);
    this.tokens.set(this.name, token);
    return true;
  }

  private ownerHeaders(): Record<string, string> {
    const token = this.tokens.get(this.name);
    // MissionAuthorization keeps the token separate from the certificate-based login.
    return token ? { MissionAuthorization: `Bearer ${token}` } : {};
  }

  /** The groups the platform's TAK Server user can send to; empty if they can't be read. */
  async myGroups(): Promise<string[]> {
    const res = await this.api.request("GET", "/Marti/api/groups/all?useCache=true");
    if (res.status !== 200) return [];
    try {
      const groups = (JSON.parse(res.body).data ?? []) as { name?: string; direction?: string }[];
      const names = groups.filter((g) => g.name && g.direction !== "IN").map((g) => g.name!);
      return [...new Set(names)].sort();
    } catch {
      return [];
    }
  }

  async add(uids: string[]): Promise<void> {
    if (!uids.length) return;
    const query = new URLSearchParams({ creatorUid: this.creatorUid });
    const res = await this.api.request("PUT", `${this.base}/contents?${query}`, { uids }, this.ownerHeaders());
    if (res.status < 200 || res.status >= 300) this.fail("add items to", res);
  }

  async remove(uid: string): Promise<void> {
    const query = new URLSearchParams({ uid, creatorUid: this.creatorUid });
    const res = await this.api.request("DELETE", `${this.base}/contents?${query}`, undefined, this.ownerHeaders());
    // Already gone is fine.
    if (res.status !== 404 && (res.status < 200 || res.status >= 300)) this.fail("remove items from", res);
  }

  private fail(action: string, res: TakApiResponse): never {
    const hint =
      res.status === 401 || res.status === 403
        ? " The platform's certificate isn't allowed to do this; check its group and role on the TAK Server."
        : "";
    throw new TakApiError(`Couldn't ${action} the Data Sync "${this.name}" (HTTP ${res.status}).${hint}`, res.status);
  }
}
