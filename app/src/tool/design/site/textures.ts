// Photo-mode materials for the yard. Paving, decking and gravel use finishes/'s procedural textures as they are;
// lawn, planted soil and mulch are painted here (finishes/ has no grass). Browser only; cached per finish.
// UVs are metres (u = plan x, v = plan y), so textures carry repeat = 1 / tile size, like finishes/textures.ts.
import * as THREE from 'three';
import { finishMaterialParams } from '../finishes/textures';
import type { SiteFinishDef, SitePaint } from './finishes';

const TILE: Record<NonNullable<SitePaint>, number> = { lawn: 2, soil: 1.2, mulch: 1.2 };

/** Small deterministic random. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const hex = (c: string): [number, number, number] => {
  const n = parseInt(c.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgb = (c: [number, number, number], k = 1) => `rgb(${Math.round(Math.min(255, c[0] * k))},${Math.round(Math.min(255, c[1] * k))},${Math.round(Math.min(255, c[2] * k))})`;

function paint(kind: NonNullable<SitePaint>, color: string, px = 512): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  const base = hex(color);
  const r = rng(kind === 'lawn' ? 7 : kind === 'soil' ? 11 : 13);
  g.fillStyle = rgb(base);
  g.fillRect(0, 0, px, px);
  // soft blotches (tileable: drawn wrapped)
  const blot = (x: number, y: number, rad: number, col: string, a: number) => {
    for (const dx of [-px, 0, px])
      for (const dy of [-px, 0, px]) {
        const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        gr.addColorStop(0, col.replace('rgb', 'rgba').replace(')', `,${a})`));
        gr.addColorStop(1, col.replace('rgb', 'rgba').replace(')', ',0)'));
        g.fillStyle = gr;
        g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
      }
  };
  for (let i = 0; i < 26; i++) blot(r() * px, r() * px, px * (0.08 + r() * 0.2), rgb(base, 0.8 + r() * 0.4), 0.35);
  if (kind === 'lawn') {
    // blades: short strokes in light and dark greens
    const n = px * px * 0.09;
    for (let i = 0; i < n; i++) {
      const x = r() * px, y = r() * px, len = 2 + r() * 5, a = -Math.PI / 2 + (r() - 0.5) * 1.2;
      g.strokeStyle = rgb(base, 0.72 + r() * 0.6);
      g.globalAlpha = 0.55;
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
    g.globalAlpha = 1;
  } else {
    // chips (mulch: elongated bark; soil: crumbs)
    const n = kind === 'mulch' ? px * px * 0.012 : px * px * 0.02;
    for (let i = 0; i < n; i++) {
      const x = r() * px, y = r() * px;
      const k = 0.6 + r() * 0.9;
      g.fillStyle = rgb(base, k);
      g.save();
      g.translate(x, y);
      g.rotate(r() * Math.PI);
      if (kind === 'mulch') g.fillRect(-3 - r() * 4, -0.8 - r(), 6 + r() * 8, 1.6 + r() * 2);
      else g.fillRect(-1, -1, 1.5 + r() * 2, 1.5 + r() * 2);
      g.restore();
    }
  }
  return c;
}

const texCache = new Map<string, THREE.CanvasTexture>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

function ownTexture(f: SiteFinishDef): THREE.CanvasTexture {
  const kind = f.paint!;
  const key = `${kind}|${f.color}`;
  let t = texCache.get(key);
  if (!t) {
    t = new THREE.CanvasTexture(paint(kind, f.color));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / TILE[kind], 1 / TILE[kind]);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.name = `site:${key}`;
    texCache.set(key, t);
  }
  return t;
}

/** The shared photo material of a yard finish (cached; never dispose it). */
export function sitePhotoMaterial(f: SiteFinishDef, opts: { tint?: string } = {}): THREE.MeshStandardMaterial {
  const key = `${f.id}|${opts.tint ?? ''}`;
  let m = matCache.get(key);
  if (m) return m;
  if (f.paint) m = new THREE.MeshStandardMaterial({ map: ownTexture(f), color: opts.tint ?? '#ffffff', roughness: f.roughness, metalness: 0 });
  else {
    const p = finishMaterialParams(f);
    m = new THREE.MeshStandardMaterial(p);
    if (opts.tint) m.color.set(opts.tint);
  }
  m.name = `site:${f.id}`;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
  m.userData.inkFill = 'paper';
  matCache.set(key, m);
  return m;
}

/** A plain photo material (house massing, posts...), cached by colour. */
export function plainPhoto(color: string, roughness = 0.85, metalness = 0): THREE.MeshStandardMaterial {
  const key = `plain|${color}|${roughness}|${metalness}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    m.userData.inkFill = 'paper';
    matCache.set(key, m);
  }
  return m;
}
