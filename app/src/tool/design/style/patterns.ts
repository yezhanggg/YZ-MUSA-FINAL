// Procedural surface textures for photo mode, drawn on a canvas (nothing downloaded). Used when finishes/ has no
// generator of its own. One tile of the texture covers `patternScale` metres; materials map it in metres (see
// materials.ts boxMap), so planks and tiles keep their real size on any wall, floor or item.
import * as THREE from 'three';

export type PatternKind = 'plank' | 'tile' | 'herringbone' | 'board' | 'lap' | 'stone' | 'concrete' | 'carpet' | 'grain' | 'weave' | 'speckle' | 'leaf';

/** Metres one tile of each pattern covers when the finish does not say. */
export const PATTERN_SCALE: Record<PatternKind, number> = {
  plank: 1.2, tile: 0.6, herringbone: 0.9, board: 0.4, lap: 0.6, stone: 1.2, concrete: 2, carpet: 0.5, grain: 0.8, weave: 0.08, speckle: 0.5, leaf: 0.3,
};

/** Patterns whose seams also read as relief (the texture doubles as the bump map). */
export const PATTERN_BUMP: Partial<Record<PatternKind, number>> = { plank: 0.6, tile: 1, herringbone: 0.6, board: 0.8, lap: 1.4, stone: 0.3, carpet: 0.4, weave: 0.3 };

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** sRGB bytes of a CSS colour. */
const rgbOf = (hex: string) => {
  const h = new THREE.Color(hex).getHex(THREE.SRGBColorSpace);
  return [(h >> 16) & 255, (h >> 8) & 255, h & 255];
};
const css = (rgb: number[], k = 1, a = 1) => `rgba(${rgb.map((v) => Math.round(THREE.MathUtils.clamp(v * k, 0, 255))).join(',')},${a})`;

function noise(g: CanvasRenderingContext2D, n: number, r: () => number, count: number, size: [number, number], dark: number, light: number) {
  for (let i = 0; i < count; i++) {
    const v = r() < 0.5 ? `rgba(0,0,0,${dark * r()})` : `rgba(255,255,255,${light * r()})`;
    g.fillStyle = v;
    const s = size[0] + r() * (size[1] - size[0]);
    g.fillRect(r() * n, r() * n, s, s);
  }
}

/** Wood grain streaks along x inside a rectangle. */
function grain(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: () => number, rgb: number[]) {
  const lines = Math.max(3, Math.round(h / 3));
  for (let i = 0; i < lines; i++) {
    g.strokeStyle = css(rgb, 0.8 + r() * 0.12, 0.1 + r() * 0.16);
    g.lineWidth = 0.6 + r() * 1.4;
    g.beginPath();
    const yy = y + r() * h, amp = r() * h * 0.08, ph = r() * 6, f = 0.5 + r() * 2;
    for (let t = 0; t <= 24; t++) {
      const xx = x + (w * t) / 24;
      const v = yy + Math.sin((t / 24) * Math.PI * f + ph) * amp;
      if (t === 0) g.moveTo(xx, v);
      else g.lineTo(xx, v);
    }
    g.stroke();
  }
}

/** Draw a pattern tile of `n` pixels in the base colour. Null outside the browser. */
export function patternCanvas(kind: PatternKind, color: string, n = 512, seed = 7): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const rgb = rgbOf(color);
  const r = rng(seed * 9973 + kind.length * 31);
  g.fillStyle = css(rgb);
  g.fillRect(0, 0, n, n);
  const seam = (k: number) => css(rgb, k, 0.9);
  switch (kind) {
    case 'plank': {
      const rows = 6, ph = n / rows;
      for (let i = 0; i < rows; i++) {
        const y = i * ph;
        const off = r() * n;
        for (let k = -1; k < 2; k++) {
          const len = n * (0.55 + r() * 0.5);
          const x0 = (off + k * len) % n;
          for (const x of [x0, x0 - n, x0 + n]) {
            g.fillStyle = css(rgb, 0.9 + r() * 0.18);
            g.fillRect(x, y, len, ph);
            grain(g, x, y, len, ph, r, rgb);
            g.fillStyle = seam(0.55);
            g.fillRect(x - 1, y, 2, ph);
          }
        }
        g.fillStyle = seam(0.5);
        g.fillRect(0, y, n, Math.max(1.5, n / 340));
      }
      break;
    }
    case 'tile': {
      const k = 2, s = n / k, grout = Math.max(2, n / 128);
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) {
          g.fillStyle = css(rgb, 0.95 + r() * 0.09);
          g.fillRect(i * s, j * s, s, s);
          noise(g, s, r, 120, [1, 3], 0.05, 0.05);
        }
      g.fillStyle = css([226, 222, 214]);
      for (let i = 0; i <= k; i++) {
        g.fillRect(i * s - grout / 2, 0, grout, n);
        g.fillRect(0, i * s - grout / 2, n, grout);
      }
      break;
    }
    case 'herringbone': {
      const w = n / 8, l = w * 4;
      g.save();
      for (let y = -n; y < 2 * n; y += w * 2)
        for (let x = -n; x < 2 * n; x += w * 2) {
          for (const [rx, ry, rot] of [[x, y, Math.PI / 4], [x + w * 1.414, y, -Math.PI / 4]] as const) {
            g.setTransform(1, 0, 0, 1, 0, 0);
            g.translate(rx, ry);
            g.rotate(rot);
            g.fillStyle = css(rgb, 0.88 + r() * 0.2);
            g.fillRect(0, 0, l, w);
            grain(g, 0, 0, l, w, r, rgb);
            g.strokeStyle = seam(0.55);
            g.lineWidth = 1.5;
            g.strokeRect(0, 0, l, w);
          }
        }
      g.restore();
      break;
    }
    case 'board': {
      const k = 4, s = n / k;
      for (let i = 0; i < k; i++) {
        g.fillStyle = css(rgb, 0.95 + r() * 0.08);
        g.fillRect(i * s, 0, s, n);
        const grd = g.createLinearGradient(i * s, 0, i * s + s * 0.12, 0);
        grd.addColorStop(0, 'rgba(0,0,0,0.28)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grd;
        g.fillRect(i * s, 0, s * 0.12, n);
      }
      noise(g, n, r, 900, [1, 2], 0.05, 0.04);
      break;
    }
    case 'lap': {
      const k = 4, s = n / k;
      for (let i = 0; i < k; i++) {
        const y = i * s;
        const grd = g.createLinearGradient(0, y, 0, y + s);
        grd.addColorStop(0, css(rgb, 1.03));
        grd.addColorStop(0.82, css(rgb, 0.97));
        grd.addColorStop(1, css(rgb, 0.7));
        g.fillStyle = grd;
        g.fillRect(0, y, n, s);
      }
      noise(g, n, r, 600, [1, 2], 0.04, 0.04);
      break;
    }
    case 'stone': {
      noise(g, n, r, 2400, [1, 4], 0.08, 0.08);
      for (let i = 0; i < 7; i++) {
        g.strokeStyle = `rgba(80,80,80,${0.06 + r() * 0.1})`;
        g.lineWidth = 0.6 + r() * 1.6;
        g.beginPath();
        let x = r() * n, y = r() * n;
        g.moveTo(x, y);
        for (let t = 0; t < 12; t++) {
          x += (r() - 0.3) * n * 0.12;
          y += (r() - 0.5) * n * 0.08;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      break;
    }
    case 'concrete':
      noise(g, n, r, 5000, [1, 6], 0.07, 0.06);
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.03})`;
        g.beginPath();
        g.arc(r() * n, r() * n, 6 + r() * n * 0.08, 0, Math.PI * 2);
        g.fill();
      }
      break;
    case 'carpet':
    case 'weave':
      noise(g, n, r, kind === 'carpet' ? 9000 : 5000, [1, 2], 0.12, 0.1);
      if (kind === 'weave') {
        g.globalAlpha = 0.18;
        for (let i = 0; i < n; i += 4) {
          g.fillStyle = i % 8 ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.5)';
          g.fillRect(i, 0, 1.5, n);
          g.fillRect(0, i, n, 1.5);
        }
        g.globalAlpha = 1;
      }
      break;
    case 'grain':
      grain(g, 0, 0, n, n, r, rgb);
      grain(g, 0, 0, n, n, r, rgb);
      break;
    case 'speckle':
      noise(g, n, r, 3000, [1, 3], 0.08, 0.08);
      break;
    case 'leaf':
      for (let i = 0; i < 260; i++) {
        g.fillStyle = css(rgb, 0.7 + r() * 0.6, 0.6);
        g.beginPath();
        g.ellipse(r() * n, r() * n, 6 + r() * 18, 3 + r() * 8, r() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      break;
  }
  return c;
}

/** A repeating sRGB texture of the pattern. */
export function patternTexture(kind: PatternKind, color: string, n = 512): THREE.Texture | null {
  const c = patternCanvas(kind, color, n);
  if (!c) return null;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
