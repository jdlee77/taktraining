import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DataSyncTokens } from "../datasync.ts";

/** Keeps Data Sync owner tokens in a private file, so later Runs can still change the Data Syncs this machine created. */
export class FileTokens implements DataSyncTokens {
  constructor(private readonly file = join(homedir(), ".config", "taktraining", "datasync-tokens.json")) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return {};
    }
  }

  get(name: string): string | undefined {
    return this.read()[name];
  }

  set(name: string, token: string): void {
    const all = { ...this.read(), [name]: token };
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, JSON.stringify(all, null, 2), { mode: 0o600 });
  }
}
