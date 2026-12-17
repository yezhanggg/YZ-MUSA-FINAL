// Save image of the full-screen 3D view: the picture (the live view rendered larger, or the Blender still) with a
// small caption strip under it (address, the unit as the overlay header gives it, the light, the credits), as a PNG
// named <address-slug>-3d.png.

export interface Caption {
  title: string;
  /** "20 × 30 ft · 1 story · 15 ft ridge", or null with no cottage. */
  dims: string | null;
  /** "Dec 15, 2026 · 3:00 pm · sun SW, 18° up" or "Default light · ...". */
  light: string;
  credits: string[];
}

/** "5459 Beacon St, Pittsburgh" -> "5459-beacon-st-pittsburgh". */
export const slugOf = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'lot';

export const fileNameOf = (address: string) => `${slugOf(address)}-3d.png`;

/** The caption strip's height for an image `w` pixels wide. */
export const stripHeight = (w: number) => Math.round(Math.min(150, Math.max(64, w * 0.04)));

const fontOf = () => (typeof document !== 'undefined' ? getComputedStyle(document.body).fontFamily : '') || 'system-ui, sans-serif';

/** Cut text to fit `max` pixels with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** The picture with the caption strip under it, on a new canvas. */
export function captioned(src: CanvasImageSource, w: number, h: number, c: Caption): HTMLCanvasElement {
  const sh = stripHeight(w);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h + sh;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0, w, h);
  // The strip: warm off-white with a hairline on top.
  ctx.fillStyle = '#fafaf9';
  ctx.fillRect(0, h, w, sh);
  ctx.fillStyle = 'rgba(15,23,42,0.10)';
  ctx.fillRect(0, h, w, Math.max(1, Math.round(sh / 64)));
  const pad = Math.round(sh * 0.42);
  const font = fontOf();
  const big = Math.round(sh * 0.27), small = Math.round(sh * 0.19), tiny = Math.round(sh * 0.165);
  const line1 = h + sh * 0.43, line2 = h + sh * 0.76;
  const half = (w - pad * 3) / 2;
  ctx.textBaseline = 'alphabetic';
  // Left: the address over the unit.
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 ${big}px ${font}`;
  ctx.fillText(fit(ctx, c.title, half), pad, line1);
  ctx.fillStyle = '#475569';
  ctx.font = `500 ${small}px ${font}`;
  if (c.dims) ctx.fillText(fit(ctx, c.dims, half), pad, line2);
  // Right: the light over the credits.
  ctx.textAlign = 'right';
  ctx.fillStyle = '#334155';
  ctx.font = `500 ${small}px ${font}`;
  ctx.fillText(fit(ctx, c.light, half), w - pad, line1);
  ctx.fillStyle = '#64748b';
  ctx.font = `400 ${tiny}px ${font}`;
  ctx.fillText(fit(ctx, c.credits.join(' · '), half), w - pad, line2);
  return out;
}

/** Download a canvas as a PNG. */
export function downloadPng(canvas: HTMLCanvasElement, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('could not make the PNG'));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve();
    }, 'image/png');
  });
}

/** An image by URL, decoded. */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load ${url}`));
    img.src = url;
  });
}
