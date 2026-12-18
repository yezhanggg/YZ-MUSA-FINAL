// Video recording of the 3D canvas with MediaRecorder: MP4 (H.264) where the browser can, WebM otherwise.

const TYPES = [
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1.4d0028',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function canRecord(): boolean {
  return typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

/** Best container/codec this browser records, or '' when it cannot record at all. A type can be forced for testing
 * with localStorage 'walk:recordType' (e.g. 'video/webm;codecs=vp8'). */
export function pickMime(): string {
  if (!canRecord()) return '';
  let forced: string | null = null;
  try {
    forced = localStorage.getItem('walk:recordType');
  } catch {
    /* no storage */
  }
  if (forced && MediaRecorder.isTypeSupported(forced)) return forced;
  for (const t of TYPES) if (MediaRecorder.isTypeSupported(t)) return t;
  return '';
}

export const extOf = (mime: string) => (mime.startsWith('video/mp4') ? 'mp4' : 'webm');

export interface Recording {
  stop(): Promise<Blob>;
  cancel(): void;
  mime: string;
}

export function recordCanvas(canvas: HTMLCanvasElement, opts: { fps?: number; bitsPerSecond?: number } = {}): Recording {
  const mime = pickMime();
  const stream = canvas.captureStream(opts.fps ?? 30);
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: opts.bitsPerSecond ?? 16_000_000 } : undefined);
  const chunks: Blob[] = [];
  mr.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  mr.onerror = (e) => console.warn('[walk] recorder error', (e as unknown as { error?: Error }).error ?? e);
  for (const tr of stream.getVideoTracks()) tr.addEventListener('ended', () => console.warn('[walk] capture track ended'));
  mr.start(250);
  const end = () => stream.getTracks().forEach((t) => t.stop());
  return {
    mime: mr.mimeType || mime,
    stop: () =>
      new Promise<Blob>((resolve) => {
        mr.onstop = () => {
          end();
          resolve(new Blob(chunks, { type: (mr.mimeType || mime || 'video/webm').split(';')[0] }));
        };
        if (mr.state !== 'inactive') mr.stop();
        else mr.onstop(new Event('stop'));
      }),
    cancel: () => {
      mr.ondataavailable = null;
      mr.onstop = null;
      if (mr.state !== 'inactive') mr.stop();
      end();
    },
  };
}

/** Save a blob as a file (an <a download> click). */
export function download(url: string, fileName: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const safeName = (s: string) =>
  (s || 'cottage')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'cottage';
