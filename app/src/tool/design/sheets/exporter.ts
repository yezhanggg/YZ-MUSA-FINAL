// Drawing sheets: exports through the browser. PDF = the browser's own print pipeline (a hidden iframe holding one
// Tabloid 17 x 11 in landscape page per sheet, @page CSS, "Save as PDF" in the print dialog); per-sheet SVG files;
// per-sheet PNG at a chosen dpi (canvas). No PDF library.

const FONT_LINK = 'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&display=swap';
const SVG_STYLE = `<style>@import url('${FONT_LINK}');</style>`;

/** A standalone SVG document for one sheet, sized 17 x 11 in (or `px` wide when given). */
export function sheetSvgText(svg: SVGSVGElement, opts: { px?: number; fonts?: boolean } = {}): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const vb = clone.viewBox.baseVal;
  const ratio = vb && vb.width ? vb.height / vb.width : 11 / 17;
  if (opts.px) {
    clone.setAttribute('width', String(opts.px));
    clone.setAttribute('height', String(Math.round(opts.px * ratio)));
  } else {
    clone.setAttribute('width', '17in');
    clone.setAttribute('height', '11in');
  }
  clone.removeAttribute('style');
  clone.removeAttribute('class');
  let xml = new XMLSerializer().serializeToString(clone);
  if (opts.fonts !== false) xml = xml.replace(/^(<svg[^>]*>)/, `$1${SVG_STYLE}`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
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

export function downloadSheetSvg(svg: SVGSVGElement, name: string) {
  downloadBlob(new Blob([sheetSvgText(svg)], { type: 'image/svg+xml;charset=utf-8' }), name);
}

/** PNG of a sheet at `dpi` (default 150 → 2550 x 1650). Web fonts are not available inside an SVG image, so text
 *  falls back to the system sans. */
export async function sheetPng(svg: SVGSVGElement, dpi = 150): Promise<Blob> {
  const W = Math.round(17 * dpi), H = Math.round(11 * dpi);
  const xml = sheetSvgText(svg, { px: W, fonts: false });
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    if (!g) throw new Error('No 2D canvas');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    g.drawImage(img, 0, 0, W, H);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG export failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The print document: one page per sheet. Exported for tests and the harness. */
export function printHtml(svgs: string[], title: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="${FONT_LINK}">
<style>
@page { size: 17in 11in; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.page { width: 17in; height: 11in; overflow: hidden; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
.page svg { width: 17in; height: 11in; display: block; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>${svgs.map((s) => `<div class="page">${s.replace(/^<\?xml[^>]*>\s*/, '')}</div>`).join('')}</body></html>`;
}

/**
 * Open the browser's print dialog for the sheets (choose "Save as PDF" for a file). The sheets go into a hidden
 * iframe so the studio page itself is not printed. Resolves when the dialog closes (or after a timeout).
 */
export async function printSheets(svgs: SVGSVGElement[], title = 'Drawing set'): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.title = 'Print drawing set';
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '1px', height: '1px', border: '0', opacity: '0', pointerEvents: 'none' });
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const d = frame.contentDocument;
  if (!win || !d) {
    frame.remove();
    throw new Error('Printing is blocked in this browser');
  }
  d.open();
  d.write(printHtml(svgs.map((s) => sheetSvgText(s, { fonts: false })), title));
  d.close();
  try {
    await Promise.race([d.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    /* fonts optional */
  }
  await new Promise<void>((res) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      setTimeout(() => frame.remove(), 500);
      res();
    };
    win.addEventListener('afterprint', end);
    setTimeout(end, 120_000);
    win.focus();
    win.print();
  });
}
