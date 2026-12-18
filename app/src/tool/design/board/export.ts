// Presentation board: out of the app. The board is one SVG; PNG draws it on a canvas at 2x or 4x with the app font
// embedded (an SVG drawn through <img> cannot see the page's web fonts), PDF prints it as one page through the
// browser's print dialog (Save as PDF), and Copy puts the PNG on the clipboard.
import { embeddedFontCss } from '../plan/snapshot';

/** Largest canvas area we draw (Safari's limit is 16.7 M pixels); bigger asks are scaled down to fit. */
export const MAX_AREA = 16_700_000;

/** The scale actually used for a sheet w x h at `want`. */
export const fitScale = (w: number, h: number, want: number) => Math.max(0.25, Math.min(want, Math.sqrt(MAX_AREA / (w * h))));

/** The board as standalone SVG text, the app font inlined. */
export async function boardSvgText(svg: SVGSVGElement): Promise<string> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  const vb = svg.viewBox.baseVal;
  clone.setAttribute('width', String(vb.width));
  clone.setAttribute('height', String(vb.height));
  const fonts = await embeddedFontCss().catch(() => '');
  if (fonts) {
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = fonts;
    clone.insertBefore(style, clone.firstChild);
  }
  return new XMLSerializer().serializeToString(clone);
}

/** The board drawn on a canvas, `scale` pixels per board unit. */
export async function boardCanvas(svg: SVGSVGElement, scale: number): Promise<HTMLCanvasElement> {
  const vb = svg.viewBox.baseVal;
  const s = fitScale(vb.width, vb.height, scale);
  const xml = await boardSvgText(svg);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = Math.round(vb.width * s);
    c.height = Math.round(vb.height * s);
    const g = c.getContext('2d');
    if (!g) throw new Error('No 2D canvas');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const canvasPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));

export async function boardPng(svg: SVGSVGElement, scale: number): Promise<Blob> {
  return canvasPng(await boardCanvas(svg, scale));
}

/** Copy the board as a PNG. False when the browser will not (no clipboard images, or not allowed). */
export async function copyBoard(svg: SVGSVGElement, scale = 2): Promise<boolean> {
  const CI = (window as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (!CI || !navigator.clipboard?.write) return false;
  try {
    // Hand the clipboard a promise so Safari keeps the user gesture while the picture is drawn.
    await navigator.clipboard.write([new CI({ 'image/png': boardPng(svg, scale) })]);
    return true;
  } catch (e) {
    console.warn('[board] copy failed', e);
    return false;
  }
}

/** One-page print document for the board: the page is the sheet's shape, no margins, the picture fills it. */
export function printHtml(svgText: string, w: number, h: number, title: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  // 96 board units per inch: 1200 units = 12.5 in; the printer scales to the page it is given.
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: ${w / 96}in ${h / 96}in; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.page { width: ${w / 96}in; height: ${h / 96}in; overflow: hidden; page-break-after: avoid; break-after: avoid; }
.page svg { display: block; width: 100%; height: 100%; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body><div class="page">${svgText}</div></body></html>`;
}

/** Open the print dialog for the board (Save as PDF gives a one-page PDF). */
export async function printBoard(svg: SVGSVGElement, title: string): Promise<void> {
  const vb = svg.viewBox.baseVal;
  const html = printHtml(await boardSvgText(svg), vb.width, vb.height, title);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  await new Promise((r) => setTimeout(r, 120));
  try {
    await (doc as Document & { fonts?: FontFaceSet }).fonts?.ready;
  } catch {
    /* no font API */
  }
  const imgs = [...doc.images];
  await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => ((i.onload = r), (i.onerror = r))))));
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 60_000);
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
