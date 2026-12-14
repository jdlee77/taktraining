/**
 * "Open-source licenses": shows THIRD-PARTY-NOTICES.txt in a dialog. The one-file web
 * page carries the text inside it; elsewhere it sits next to the page.
 */
export async function showNotices(): Promise<void> {
  let dialog = document.getElementById("notices-dialog") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "notices-dialog";
    dialog.className = "notices";
    const body = document.createElement("form");
    body.method = "dialog";
    body.className = "dialog-body";
    const title = document.createElement("h2");
    title.textContent = "Open-source licenses";
    const pre = document.createElement("pre");
    const close = document.createElement("button");
    close.textContent = "Close";
    body.append(title, pre, close);
    dialog.append(body);
    document.body.append(dialog);
  }
  const pre = dialog.querySelector("pre")!;
  pre.textContent = "Loading…";
  dialog.showModal();
  pre.textContent = await noticesText();
  pre.scrollTop = 0;
}

async function noticesText(): Promise<string> {
  const inline = document.getElementById("third-party-notices")?.textContent;
  if (inline?.trim()) return inline.trim();
  try {
    const res = await fetch("THIRD-PARTY-NOTICES.txt");
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } catch {
    return "The licenses file isn't next to this page. It's THIRD-PARTY-NOTICES.txt in the Builder zip and in the app.";
  }
}
