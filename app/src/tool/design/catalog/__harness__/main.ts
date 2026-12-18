// TEMPORARY contact-sheet harness for the catalog lane (not part of the app). Open via the dev server:
//   /src/tool/design/catalog/__harness__/index.html?cat=living&mode=all|sizes&px=220
// Per piece: blueprint axon (the thumbnail renderer), a quick lit "photo" render, the plan symbol, real size.
import * as THREE from 'three';
import type { BuildCtx, Part } from '../../contracts';
import { M_PER_FT, type Item } from '../../model';
import { CATALOG, CATEGORIES } from '../catalog';
import type { CatalogEntry } from '../define';
import { planSvg } from '../plan2d';
import { frameOrtho, renderThumbnail, viewDir } from '../thumbnails';

const q = new URLSearchParams(location.search);
const only = q.get('cat');
const ids = q.get('ids')?.split(',');
const mode = q.get('mode') ?? 'all';
const PX = Number(q.get('px') ?? 220);
const CARD = Number(q.get('card') ?? 560);

const PHOTO: Record<Part, { c: string; r: number; m?: number; o?: number; e?: number }> = {
  body: { c: '#ebe7df', r: 0.65 }, accent: { c: '#2b3a9e', r: 0.6 }, wood: { c: '#b08458', r: 0.55 }, fabric: { c: '#b9b2a4', r: 0.95 },
  leather: { c: '#7b4a2c', r: 0.5 }, metal: { c: '#9aa1a8', r: 0.35, m: 0.8 }, chrome: { c: '#e4e7ea', r: 0.12, m: 1 },
  glass: { c: '#cfe2ea', r: 0.05, o: 0.35 }, ceramic: { c: '#f8f8f6', r: 0.15 }, stone: { c: '#d8d3ca', r: 0.3 }, plant: { c: '#5f8f4e', r: 0.7 },
  pot: { c: '#c9b59c', r: 0.6 }, light: { c: '#fff6dc', r: 0.9, e: 0.8 }, paper: { c: '#f6f1e6', r: 0.9, e: 0.15 }, mattress: { c: '#f4f1ea', r: 0.9 },
  water: { c: '#bfe0ea', r: 0.05, o: 0.5 },
};
const mats = new Map<Part, THREE.Material>();
const photoCtx: BuildCtx = {
  lod: 1,
  mat(part) {
    let m = mats.get(part);
    if (!m) {
      const p = PHOTO[part];
      m = new THREE.MeshStandardMaterial({
        color: p.c, roughness: p.r, metalness: p.m ?? 0, transparent: p.o !== undefined, opacity: p.o ?? 1,
        emissive: p.e ? p.c : '#000000', emissiveIntensity: p.e ?? 0, side: THREE.DoubleSide,
      });
      mats.set(part, m);
    }
    return m;
  },
};

const pr = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
pr.setPixelRatio(1);
pr.setSize(PX, PX, false);
pr.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a4', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(3, 6, 4);
scene.add(sun);
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);

function photo(c: CatalogEntry, item: Item): string {
  const obj = c.build(item, photoCtx);
  scene.add(obj);
  frameOrtho(cam, obj, viewDir(c.mount, c.category));
  pr.render(scene, cam);
  const url = pr.domElement.toDataURL('image/png');
  scene.remove(obj);
  obj.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
  return url;
}

const ftin = (m: number) => {
  const inches = Math.round((m / M_PER_FT) * 12);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
};
const sizeText = (s: Item['size']) => `${s.w.toFixed(2)} x ${s.d.toFixed(2)} x ${s.h.toFixed(2)} m  (${ftin(s.w)} x ${ftin(s.d)} x ${ftin(s.h)})`;
const itemOf = (c: CatalogEntry, size = c.size): Item => ({ id: `h-${c.id}`, type: c.id, level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { ...size }, elev: 0 });

function bboxText(c: CatalogEntry, item: Item) {
  const o = c.build(item, photoCtx);
  const b = new THREE.Box3().setFromObject(o);
  const s = b.getSize(new THREE.Vector3());
  let tris = 0;
  o.traverse((m) => {
    const g = (m as THREE.Mesh).geometry;
    if (g) tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  let meshes = 0;
  o.traverse((m) => ((m as THREE.Mesh).isMesh ? meshes++ : 0));
  o.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
  return `bbox ${s.x.toFixed(2)} x ${s.z.toFixed(2)} x ${s.y.toFixed(2)} | ${Math.round(tris)} tris, ${meshes} meshes`;
}

const svgUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

async function main() {
  const root = document.getElementById('root')!;
  document.documentElement.style.setProperty('--card', `${CARD}px`);
  const cats = CATEGORIES.filter((c) => !only || only.split(',').includes(c.id));
  let n = 0;
  for (const cat of cats) {
    const items = CATALOG.filter((c) => c.category === cat.id && (!ids || ids.includes(c.id)));
    if (!items.length) continue;
    const h = document.createElement('h2');
    h.textContent = `${cat.label} (${items.length})`;
    root.append(h);
    const grid = document.createElement('div');
    grid.className = 'grid';
    root.append(grid);
    for (const c of items) {
      const card = document.createElement('div');
      card.className = 'card';
      const imgs = document.createElement('div');
      imgs.className = 'imgs';
      const add = (src: string, cls = '') => {
        const im = new Image();
        im.src = src;
        im.className = cls;
        imgs.append(im);
      };
      const cap = document.createElement('div');
      cap.className = 'cap';
      try {
        if (mode === 'sizes') {
          const lo = { w: c.min?.w ?? c.size.w, d: c.min?.d ?? c.size.d, h: c.min?.h ?? c.size.h };
          const hi = { w: c.max?.w ?? c.size.w, d: c.max?.d ?? c.size.d, h: c.max?.h ?? c.size.h };
          imgs.style.setProperty('--n', '3');
          for (const s of [lo, c.size, hi]) add(renderThumbnail(c, { px: PX, item: itemOf(c, s) }));
          cap.innerHTML = `<b>${c.id}</b> min ${sizeText(lo)}<br>max ${sizeText(hi)}`;
        } else {
          imgs.style.setProperty('--n', '3');
          const it = itemOf(c);
          add(renderThumbnail(c, { px: PX, item: it }));
          add(photo(c, it), 'photo');
          add(svgUrl(planSvg(c.plan(it), c.size.w, c.size.d, { px: PX })));
          cap.innerHTML = `<b>${c.id}</b> ${c.name}<br>${sizeText(c.size)}<br>${bboxText(c, it)}`;
        }
      } catch (e) {
        cap.innerHTML = `<b>${c.id}</b> <span class="bad">FAILED ${String(e)}</span>`;
        console.error(c.id, e);
      }
      card.append(imgs, cap);
      grid.append(card);
      n++;
      if (n % 6 === 0) await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
  }
  document.body.dataset.done = String(n);
}

main().catch((e) => {
  document.body.dataset.done = 'error';
  document.body.append(String(e));
});
