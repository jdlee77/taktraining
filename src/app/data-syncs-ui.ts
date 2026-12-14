/**
 * "Data Syncs on this TAK Server": every Data Sync the Presenter's TAK Server user can see,
 * with Archive (save a copy as a mission package) and Delete. A Data Sync this tablet
 * created is cleared off TAK Clients before it is deleted; anyone else's is only deleted,
 * and only after the Presenter types its name.
 */
import { deleteDataSync } from "../clear.ts";
import { DataSync, listDataSyncs, type DataSyncInfo, type DataSyncTokens } from "../datasync.ts";
import type { Enrollment, NativeBridge } from "./bridge.ts";

export interface DataSyncsContext {
  bridge: NativeBridge;
  enrollment: Enrollment;
  tokens: DataSyncTokens;
  /** The Data Syncs a live Run is publishing into, which can't be deleted. */
  liveDataSyncs: () => string[];
  log: (message: string, error?: boolean) => void;
  /** Called after a Data Sync is deleted, so the console can update. */
  changed: () => void;
}

function el<T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...children: (Node | string)[]): T {
  const node = Object.assign(document.createElement(tag), props) as T;
  node.append(...children);
  return node;
}

export function openDataSyncs(ctx: DataSyncsContext): void {
  let dialog = document.getElementById("data-syncs-dialog") as HTMLDialogElement | null;
  dialog?.remove();
  dialog = el<HTMLDialogElement>("dialog", { id: "data-syncs-dialog", className: "notices data-syncs" });
  const status = el("p", { className: "muted", id: "data-syncs-status" }, "Loading…");
  const filter = el<HTMLInputElement>("input", { type: "search", placeholder: "Filter by name", id: "data-syncs-filter" });
  filter.setAttribute("aria-label", "Filter Data Syncs by name");
  const mine = el<HTMLInputElement>("input", { type: "checkbox", id: "data-syncs-mine" });
  const list = el("ul", { className: "data-sync-list", id: "data-syncs-list" });
  const refresh = el<HTMLButtonElement>("button", { type: "button", className: "secondary" }, "Refresh");
  const close = el("button", { type: "button" }, "Close");
  dialog.append(
    el("div", { className: "dialog-body" },
      el("h2", {}, `Data Syncs on ${ctx.enrollment.host}`),
      el("p", { className: "muted" },
        "Every Data Sync your TAK Server user can see. Archive saves a copy as a mission package (.zip) that ATAK or the TAK Server can import. " +
          "Delete removes a Data Sync for everyone; the TAK Server also keeps an archive of it in its file store."),
      el("div", { className: "row" }, filter, el("label", { className: "check" }, mine, "Only this tablet's")),
      status,
      list,
      el("div", { className: "row" }, refresh, close),
    ),
  );
  document.body.append(dialog);
  close.onclick = () => dialog!.close();
  dialog.addEventListener("close", () => dialog!.remove());

  let all: DataSyncInfo[] = [];
  let working = false;
  const madeHere = (d: DataSyncInfo) => d.creatorUid === ctx.enrollment.clientUid;
  const dsOf = (name: string) => new DataSync(name, ctx.bridge, ctx.enrollment.clientUid, ctx.tokens);

  async function act(work: () => Promise<void>) {
    if (working) return;
    working = true;
    render();
    try {
      await work();
    } catch (err) {
      ctx.log((err as Error).message, true);
      status.textContent = (err as Error).message;
    } finally {
      working = false;
      render();
    }
  }

  async function archive(d: DataSyncInfo) {
    await act(async () => {
      status.textContent = `Archiving ${d.name}…`;
      const bytes = await dsOf(d.name).archive();
      try {
        const saved = await ctx.bridge.saveFile(`${d.name}.zip`, bytes, "application/zip");
        ctx.log(`Archived the Data Sync "${d.name}" as ${saved}. Import it in ATAK (Import → Local SD) or on the TAK Server to see it again.`);
        status.textContent = `Saved ${saved}.`;
      } catch (err) {
        status.textContent = (err as Error).message; // cancelled
      }
    });
  }

  async function remove(d: DataSyncInfo) {
    const ours = madeHere(d);
    if (ours) {
      if (!confirm(`Delete the Data Sync "${d.name}"? Its items are removed from every TAK Client, and Participants lose their subscription. Archive it first to keep a copy.`)) return;
    } else {
      const typed = prompt(
        `"${d.name}" was made by another device or person (${d.creatorUid || "unknown"}), and may be in use. ` +
          "Deleting it removes it for everyone subscribed; its items stay on their maps until they go stale. " +
          `Archive it first to keep a copy.\n\nType ${d.name} to delete it.`,
      );
      if (typed === null) return;
      if (typed.trim() !== d.name) return void (status.textContent = "Not deleted: the name didn't match.");
    }
    await act(async () => {
      status.textContent = `Deleting ${d.name}…`;
      const ds = dsOf(d.name);
      if (ours) {
        await ctx.bridge.connect();
        try {
          const { cleared, failed, deleted } = await deleteDataSync(ds, (xml) => ctx.bridge.send(xml));
          if (!deleted) {
            // This tablet made it but can't take it back (such as under another TAK Server user): delete it anyway.
            if (!(await ds.delete({ notOwned: true }))) ctx.log(`The Data Sync "${d.name}" was already gone.`);
            else ctx.log(`Deleted the Data Sync "${d.name}".`);
          } else ctx.log(`Deleted the Data Sync "${d.name}"${cleared.length ? ` and removed ${cleared.length} item${cleared.length === 1 ? "" : "s"} from TAK Clients` : ""}.`);
          for (const f of failed) ctx.log(`Couldn't remove ${f.item.callsign ?? f.item.uid} from the Data Sync: ${f.reason}`, true);
        } finally {
          await ctx.bridge.disconnect().catch(() => {});
        }
      } else {
        if (await ds.delete({ notOwned: true })) ctx.log(`Deleted the Data Sync "${d.name}" (made by ${d.creatorUid || "another device"}).`);
        else ctx.log(`The Data Sync "${d.name}" was already gone.`);
      }
      all = all.filter((x) => x.name !== d.name);
      status.textContent = `Deleted ${d.name}.`;
      ctx.changed();
    });
  }

  function render(showCount = false) {
    const q = filter.value.trim().toLowerCase();
    const shown = all.filter((d) => (!q || d.name.toLowerCase().includes(q)) && (!mine.checked || madeHere(d)));
    const live = new Set(ctx.liveDataSyncs());
    list.replaceChildren(
      ...shown.map((d) => {
        const archiveButton = el("button", { type: "button", className: "secondary", disabled: working }, "Archive");
        const deleteButton = el("button", { type: "button", className: "secondary danger", disabled: working || live.has(d.name) }, "Delete");
        if (live.has(d.name)) deleteButton.title = "A Run is live in this Data Sync: Reset it first";
        archiveButton.onclick = () => archive(d);
        deleteButton.onclick = () => remove(d);
        const facts = [
          madeHere(d) ? "Made by this tablet" : `Made by ${d.creatorUid || "unknown"}`,
          `${d.items} item${d.items === 1 ? "" : "s"}`,
          ...(d.created ? [new Date(d.created).toLocaleDateString()] : []),
          ...(live.has(d.name) ? ["Run live"] : []),
        ];
        return el("li", { className: madeHere(d) ? "mine" : "" },
          el("div", { className: "data-sync-info" },
            el("strong", {}, d.name),
            el("span", { className: "muted" }, facts.join(" · ")),
            ...(d.description ? [el("span", { className: "muted description" }, d.description)] : []),
          ),
          el("div", { className: "row" }, archiveButton, deleteButton),
        );
      }),
    );
    if (showCount && all.length) status.textContent = `${shown.length} of ${all.length} Data Sync${all.length === 1 ? "" : "s"}.`;
    refresh.disabled = working;
  }

  async function load() {
    await act(async () => {
      status.textContent = "Loading…";
      all = await listDataSyncs(ctx.bridge);
      if (!all.length) status.textContent = "This TAK Server user can't see any Data Syncs.";
    });
    render(true);
  }

  filter.oninput = () => render(true);
  mine.onchange = () => render(true);
  refresh.onclick = load;
  dialog.showModal();
  void load();
}
