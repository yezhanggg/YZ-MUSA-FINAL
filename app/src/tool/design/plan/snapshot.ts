// Plan view PNG: serialise the live SVG (minus the editing overlay), draw it on a canvas at `scale`, encode.
// An SVG drawn through <img> cannot see the page's web fonts, so the app font (DM Sans, from the page's Google Fonts
// stylesheet) is embedded in the SVG as @font-face data URLs; offline it falls back to the system sans.

const FAMILY = 'DM Sans';
let fontCss: Promise<string> | null = null;

const toDataUrl = async (url: string): Promise<string> => {
  const blob = await (await fetch(url)).blob();
  return await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
};

/** The latin @font-face rules of the app font with their files inlined ('' when they cannot be had). */
export function embeddedFontCss(): Promise<string> {
  if (fontCss) return fontCss;
  fontCss = (async () => {
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]')].filter((l) => l.href.includes(FAMILY.replace(' ', '+')));
    if (!links.length) return '';
    const css = await (await fetch(links[0].href)).text();
    // Google serves one block per subset, each after a /* subset */ comment: keep latin, DM Sans, upright.
    const blocks = [...css.matchAll(/\/\*\s*([a-z-]+)\s*\*\/\s*(@font-face\s*{[^}]*})/g)]
      .filter(([, subset, b]) => subset === 'latin' && b.includes(`'${FAMILY}'`) && !/font-style:\s*italic/.test(b))
      .map(([, , b]) => b);
    const out: string[] = [];
    const seen = new Map<string, Promise<string>>();
    for (const b of blocks) {
      const m = /url\(([^)]+)\)/.exec(b);
      if (!m) continue;
      const url = m[1].replace(/['"]/g, '');
      if (!seen.has(url)) seen.set(url, toDataUrl(url));
      const data = await seen.get(url)!;
      out.push(b.replace(m[0], `url(${data})`));
    }
    return out.join('\n');
  })().catch((e) => {
    console.warn('[design] plan export: the app font could not be embedded', e);
    fontCss = null; // try again next time
    return '';
  });
  return fontCss;
}

export async function snapshotSvg(svg: SVGSVGElement, opts: { scale?: number; transparent?: boolean } = {}): Promise<Blob> {
  const scale = Math.max(1, Math.min(6, opts.scale ?? 2));
  const r = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[data-export="skip"]').forEach((n) => n.remove());
  if (opts.transparent) clone.querySelectorAll('[data-paper]').forEach((n) => n.remove());
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  clone.removeAttribute('style');
  const fonts = await embeddedFontCss();
  if (fonts) {
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = fonts;
    clone.insertBefore(style, clone.firstChild);
  }
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const g = c.getContext('2d');
    if (!g) throw new Error('No 2D canvas');
    g.scale(scale, scale);
    g.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG export failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
