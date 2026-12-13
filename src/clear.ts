/**
 * Clear: remove everything in a Scenario's Data Sync from TAK Clients and from the
 * Data Sync, outside of any Run. For leftovers, such as when the app was closed mid-Run.
 */
import { buildDelete, buildIdentity } from "./cot.ts";
import type { DataSync, DataSyncItem } from "./datasync.ts";
import type { Send } from "./run.ts";

/** Used in the delete message when TAK Server didn't record an item's type. */
const UNKNOWN_TYPE = "a-u-G";

export interface ClearResult {
  cleared: DataSyncItem[];
  /** Items that couldn't be removed from the Data Sync, with the reason. */
  failed: { item: DataSyncItem; reason: string }[];
}

/**
 * `send` must be a fresh CoT connection: the identity message goes first, so TAK Server
 * accepts the deletes addressed to the Data Sync as coming from its owner.
 */
export async function clearDataSync(ds: DataSync, send: Send, now = () => new Date()): Promise<ClearResult> {
  send(buildIdentity(ds.creatorUid, "TAK Training Presenter", now()));
  const items = await ds.contents();

  // 1. Tell the Data Sync's subscribers to remove each item.
  for (const item of items) send(buildDelete(item.uid, item.type ?? UNKNOWN_TYPE, now(), ds.name));

  // 2. Take each item out of the Data Sync.
  const cleared: DataSyncItem[] = [];
  const failed: ClearResult["failed"] = [];
  for (const item of items) {
    try {
      await ds.remove(item.uid);
      cleared.push(item);
    } catch (err) {
      failed.push({ item, reason: (err as Error).message });
    }
  }

  // 3. Tell everyone in the Presenter's groups too, for devices that have unsubscribed.
  //    Only once an item has left the Data Sync: TAK Server can drop messages about a
  //    Data Sync's items that aren't addressed to it.
  for (const item of cleared) send(buildDelete(item.uid, item.type ?? UNKNOWN_TYPE, now()));

  return { cleared, failed };
}
