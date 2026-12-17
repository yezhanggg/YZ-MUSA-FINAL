// Browser side of plan import: turn the user's file into something small enough to send (Vercel takes ~4.5 MB) and
// sharp enough to read. Images are redrawn on white at up to 2000 px on the long edge (PNG for line drawings, JPEG
// when PNG is too big). A PDF's first page is rasterised when the browser can draw it as an image (Safari can);
// otherwise the PDF itself goes to the model as a document, and the preview shows the trace on a blank sheet.
import { MAX_IMAGE_B64, type ImportMedia } from './schema';

export const MAX_EDGE = 2000;
const MAX_BYTES = Math.floor((MAX_IMAGE_B64 * 3) / 4) - 50_000;

export interface Prepared {
  data: string;
  mediaType: ImportMedia;
  /** Pixel size of what was sent (0 for a PDF sent as a document). */
  width: number;
  height: number;
  /** Object URL to show under the overlay (null for a PDF sent as a document). */
  previewUrl: string | null;
  /** Shown to the user ("PDF page 1 rasterised"). */
  note?: string;
}

export class PrepareError extends Error {}

export const isPdf = (f: Blob & { name?: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name ?? '');
export const accepted = (f: Blob & { name?: string }) => isPdf(f) || /^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name ?? '');

async function toBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode(...buf.subarray(i, i + CH));
  return btoa(s);
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth > 0 ? resolve(img) : reject(new Error('empty image')));
    img.onerror = () => reject(new Error('could not decode'));
    img.src = url;
  });
}

const canvasBlob = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q));

/** Draw the source on white at `edge` px long side; PNG if it fits, else JPEG, else smaller. */
async function rasterise(src: CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }, w0: number, h0: number) {
  for (let edge = Math.min(MAX_EDGE, Math.max(w0, h0)); edge >= 600; edge = Math.round(edge * 0.75)) {
    const k = edge / Math.max(w0, h0);
    const w = Math.max(1, Math.round(w0 * k));
    const h = Math.max(1, Math.round(h0 * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) throw new PrepareError('This browser cannot draw images.');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, w, h);
    for (const [type, q] of [['image/png', undefined], ['image/jpeg', 0.88], ['image/jpeg', 0.75]] as const) {
      const b = await canvasBlob(c, type, q);
      if (b && b.size <= MAX_BYTES) return { blob: b, w, h, mediaType: type as ImportMedia };
    }
  }
  throw new PrepareError('The image is too detailed to send. Crop it to the floor plan and try again.');
}

export async function prepareImage(file: Blob & { name?: string }): Promise<Prepared> {
  if (!accepted(file)) throw new PrepareError('Use a PNG, JPG or PDF of the floor plan.');
  if (file.size > 40_000_000) throw new PrepareError('That file is over 40 MB. Export the plan page as an image first.');
  const url = URL.createObjectURL(file);
  try {
    if (isPdf(file)) {
      // Safari draws the first page of a PDF as an image; Chrome and Firefox do not.
      try {
        const img = await loadImg(url);
        const r = await rasterise(img, img.naturalWidth, img.naturalHeight);
        return { data: await toBase64(r.blob), mediaType: r.mediaType, width: r.w, height: r.h, previewUrl: URL.createObjectURL(r.blob), note: 'PDF page 1 turned into an image.' };
      } catch {
        if (file.size > MAX_BYTES) throw new PrepareError('This PDF is too large to send. Export page 1 as a PNG or JPG and drop that in.');
        return { data: await toBase64(file), mediaType: 'application/pdf', width: 0, height: 0, previewUrl: null, note: 'Sent as a PDF (page 1 is read). The preview shows the trace without the drawing under it.' };
      }
    }
    const bmp = await createImageBitmap(file).catch(() => loadImg(url));
    const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
    const h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
    const r = await rasterise(bmp, w0, h0);
    if ('close' in bmp) bmp.close();
    return { data: await toBase64(r.blob), mediaType: r.mediaType, width: r.w, height: r.h, previewUrl: URL.createObjectURL(r.blob) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
