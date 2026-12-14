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
  if (!ds.ownedHere) await ds.reclaim().catch(() => false);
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

/**
 * Delete a Data Sync from the TAK Server. It is cleared first, because deleting a
 * Data Sync doesn't reliably take its items off TAK Clients' maps. Items TAK Server
 * wouldn't remove from the Data Sync are deleted from TAK Clients once it is gone.
 */
export async function deleteDataSync(
  ds: DataSync,
  send: Send,
  now = () => new Date(),
): Promise<ClearResult & { deleted: boolean }> {
  // Only the device that created it can clear and delete it: find that out (getting its
  // owner token back if this device lost it) before clearing anything.
  if (!ds.ownedHere && !(await ds.reclaim().catch(() => false))) return { cleared: [], failed: [], deleted: await ds.delete() };
  const result = await clearDataSync(ds, send, now);
  const deleted = await ds.delete();
  for (const { item } of result.failed) send(buildDelete(item.uid, item.type ?? UNKNOWN_TYPE, now()));
  return { ...result, deleted };
}
