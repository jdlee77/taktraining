/** Turns the iconset's SVG drawings into PNGs, in the browser, for the iconset zip. */
import { ICON_PIXELS, iconsetZip } from "../iconset.ts";

/** One SVG drawn on a canvas, `px` pixels square, as PNG bytes. */
export async function svgToPng(svg: string, px = ICON_PIXELS): Promise<Uint8Array> {
  const img = new Image(px, px);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  canvas.getContext("2d")!.drawImage(img, 0, 0, px, px);
  // toDataURL, not toBlob: toBlob's callback can fail to arrive (seen in headless Chromium).
  const url = canvas.toDataURL("image/png");
  if (!url.startsWith("data:image/png;base64,")) throw new Error("Couldn't draw an icon.");
  const bin = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The iconset zip, ready to import into ATAK, WinTAK or CloudTAK. */
export const makeIconsetZip = () => iconsetZip((svg) => svgToPng(svg));
