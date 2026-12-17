// QA only (not imported by the app): draws every finish into the page so it can be screenshotted and looked at.
// In the dev server console:  (await import('/src/tool/design/finishes/qaSheet.ts')).swatchSheet(document.body)
import * as THREE from 'three';
import { FINISH_KINDS, FINISHES, KIND_LABEL, priceText } from './finishes';
import { albedoRGBA, normalRGBA, paintFinish } from './paint';
import { drawSwatch, finishMaterial, whenFinishesPainted } from './textures';
import { hatchDefsSvg, hatchFill, hatchSpec } from './hatches';
import { BLUEPRINT } from '../contracts';

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);

function page(host: HTMLElement, title: string): HTMLElement {
  host.innerHTML = '';
  const root = document.createElement('div');
  css(root, { position: 'fixed', inset: '0', overflow: 'auto', background: '#f6f4ef', zIndex: '99999', padding: '20px', font: '12px/1.35 system-ui, sans-serif', color: '#1e293b' });
  const h = document.createElement('div');
  h.textContent = title;
  css(h, { font: '600 16px system-ui', marginBottom: '10px' });
  root.appendChild(h);
  host.appendChild(root);
  return root;
}

/** Every finish as a labelled swatch, grouped by kind. */
export function swatchSheet(host: HTMLElement, size = 112) {
  const root = page(host, `Design Studio finishes: ${FINISHES.length} (swatches at real scale, procedural)`);
  for (const k of FINISH_KINDS) {
    const list = FINISHES.filter((f) => f.kind === k);
    const head = document.createElement('div');
    head.textContent = `${KIND_LABEL[k]} (${list.length})`;
    css(head, { font: '600 13px system-ui', margin: '12px 0 6px' });
    root.appendChild(head);
    const row = document.createElement('div');
    css(row, { display: 'flex', flexWrap: 'wrap', gap: '10px' });
    for (const f of list) {
      const cell = document.createElement('div');
      css(cell, { width: `${size}px` });
      const c = document.createElement('canvas');
      c.width = c.height = size * 2;
      css(c, { width: `${size}px`, height: `${size}px`, borderRadius: '8px', boxShadow: '0 1px 2px rgba(0,0,0,.15), 0 0 0 1px rgba(0,0,0,.06)' });
      drawSwatch(c.getContext('2d')!, f, size * 2);
      const name = document.createElement('div');
      name.textContent = f.name;
      css(name, { fontWeight: '600', marginTop: '4px' });
      const p = document.createElement('div');
      p.textContent = priceText(f);
      css(p, { color: '#64748b' });
      cell.append(c, name, p);
      row.appendChild(cell);
    }
    root.appendChild(row);
  }
}

/** Raw tiles repeated 2 x 2 (seams would show as lines through the middle) with their normal maps. */
export function seamSheet(host: HTMLElement, kinds: string[] = FINISH_KINDS, px = 150) {
  const root = page(host, 'Tiling check: each tile repeated 2 x 2 (albedo | normal)');
  const row = document.createElement('div');
  css(row, { display: 'flex', flexWrap: 'wrap', gap: '12px' });
  for (const f of FINISHES.filter((x) => kinds.includes(x.kind))) {
    const { buf, normal } = paintFinish(f, 256);
    const cell = document.createElement('div');
    for (const which of ['albedo', 'normal'] as const) {
      if (which === 'normal' && normal === 0) continue;
      const src = document.createElement('canvas');
      src.width = buf.W;
      src.height = buf.H;
      const data = which === 'albedo' ? albedoRGBA(buf) : normalRGBA(buf, normal);
      src.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, buf.W, buf.H), 0, 0);
      // 2 x 2 at native size first (integer offsets, no gaps), then scaled once
      const big = document.createElement('canvas');
      big.width = buf.W * 2;
      big.height = buf.H * 2;
      const bctx = big.getContext('2d')!;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) bctx.drawImage(src, i * buf.W, j * buf.H);
      const c = document.createElement('canvas');
      const s = px / Math.max(buf.W, buf.H);
      c.width = Math.round(buf.W * s * 2);
      c.height = Math.round(buf.H * s * 2);
      c.getContext('2d')!.drawImage(big, 0, 0, c.width, c.height);
      css(c, { display: 'inline-block', marginRight: '4px' });
      cell.appendChild(c);
    }
    const name = document.createElement('div');
    name.textContent = f.id;
    cell.appendChild(name);
    row.appendChild(cell);
  }
  root.appendChild(row);
}

/** Photo-mode check: each finish on a lit tile with a bevelled edge, rendered by three. */
export async function materialSheet(host: HTMLElement, kinds: string[] = FINISH_KINDS, cols = 8, graze = false) {
  const root = page(host, 'Photo mode: finishes as MeshStandardMaterial under a low sun (map + normal map)');
  const list = FINISHES.filter((x) => kinds.includes(x.kind));
  const cell = 190;
  const rows = Math.ceil(list.length / cols);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(cols * cell, rows * (cell + 18));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f6f4ef');
  const aspect = (cols * cell) / (rows * (cell + 18));
  const vh = rows * 1.25;
  const cam = new THREE.OrthographicCamera((-vh * aspect) / 2, (vh * aspect) / 2, vh / 2, -vh / 2, 0.1, 100);
  cam.position.set(0, 10, 0.0001);
  cam.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.4));
  const sun = new THREE.DirectionalLight('#fff4e5', graze ? 3.2 : 2.4);
  sun.position.set(-3, graze ? 0.9 : 2.2, graze ? -0.6 : -2.2);
  scene.add(sun);
  const ox = (-vh * aspect) / 2, oy = vh / 2;
  const step = (vh * aspect) / cols;
  list.forEach((f, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    // a 1 x 1 m patch with metre UVs (the texture is already scaled to metres)
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const m = finishMaterial(f);
    const mesh = new THREE.Mesh(geo, m);
    const scaleView = f.kind === 'fabric' || f.kind === 'metal' ? 0.35 : f.kind === 'wood' || f.kind === 'counter' ? 0.6 : 1.1;
    const uv = geo.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * scaleView, uv.getY(k) * scaleView);
    mesh.scale.setScalar(step * 0.88);
    mesh.position.set(ox + step * (c + 0.5), 0, -oy + 1.25 * (r + 0.47));
    scene.add(mesh);
  });
  await whenFinishesPainted();
  renderer.render(scene, cam);
  const img = document.createElement('img');
  img.src = renderer.domElement.toDataURL('image/png');
  root.appendChild(img);
  const legend = document.createElement('div');
  legend.textContent = list.map((f, i) => `${i + 1}. ${f.name}`).join('  ·  ');
  css(legend, { marginTop: '8px', maxWidth: `${cols * cell}px` });
  root.appendChild(legend);
  renderer.dispose();
}

/** Plan hatches at a plan scale (80 px per metre), one 1.5 x 1 m patch per finish that has one. */
export function hatchSheet(host: HTMLElement, ppm = 80) {
  const root = page(host, 'Plan hatches (blueprint ink), 80 px per metre, real plank and tile sizes');
  const list = FINISHES.filter((f) => hatchSpec(f));
  const cols = 8, cw = 1.5 * ppm + 24, ch = 1.0 * ppm + 34;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', String(cols * cw));
  svg.setAttribute('height', String(Math.ceil(list.length / cols) * ch));
  svg.innerHTML = hatchDefsSvg(undefined, { unit: ppm, screenWidth: 0.8, opacity: 0.6 }) + list.map((f, i) => {
    const x = (i % cols) * cw + 4, y = Math.floor(i / cols) * ch + 4;
    return `<rect x="${x}" y="${y}" width="${1.5 * ppm}" height="${ppm}" fill="#fff" stroke="${BLUEPRINT.ink}" stroke-width="1.2"/>` +
      `<rect x="${x}" y="${y}" width="${1.5 * ppm}" height="${ppm}" fill="${hatchFill(f.id)}"/>` +
      `<text x="${x}" y="${y + ppm + 14}" font-size="11" font-family="system-ui" fill="#334155">${f.name}</text>`;
  }).join('');
  root.appendChild(svg);
}

/** The two panels, standalone, on the reference cottage with a few upgrades. */
export async function panelSheet(host: HTMLElement) {
  const root = page(host, 'FinishPanel + CostPanel, standalone, on the reference cottage');
  const [{ createRoot }, { createElement: h }, { useDesign }, { referenceCottage }, { FinishPanel }, { CostPanel }] = await Promise.all([
    import('react-dom/client'), import('react'), import('../store'), import('./cost'), import('./FinishPanel'), import('./CostPanel'),
  ]);
  const doc = referenceCottage();
  doc.rooms = doc.rooms.map((r) => (r.kind === 'bedroom' ? { ...r, floor: 'floor.walnut' } : r));
  doc.finishes = { ...doc.finishes, cabinets: 'cabinet.shaker.navy', counters: 'counter.soapstone', backsplash: 'tile.zellige.green' };
  doc.items = [...doc.items, { id: 'qa-sofa', type: 'living.sofa', level: 0, pos: { x: 2, y: 5 }, rot: 0, size: { w: 2.1, d: 0.9, h: 0.8 }, elev: 0, finish: 'fabric.boucle' }];
  useDesign.getState().load(doc);
  const mount = document.createElement('div');
  root.appendChild(mount);
  const card = 'width:340px;padding:14px;border-radius:16px;background:#fff;box-shadow:0 10px 40px -10px rgba(15,23,42,.28);flex:none';
  const Room = () => {
    const sel = useDesign((s) => s.selection);
    return h('div', { style: { display: 'flex', gap: '18px', alignItems: 'flex-start' } },
      h('div', { style: { cssText: card } as never, className: 'qa-card' }, h(FinishPanel, {})),
      h('div', { className: 'qa-card' }, h('div', { style: { fontSize: '11px', color: '#64748b', marginBottom: 6 } }, `selection: ${sel.join(',') || 'none'}`), h(FinishPanel, { kinds: ['floor'], value: 'floor.walnut', onChange: () => {}, label: 'Bedroom floor' })),
      h('div', { className: 'qa-card' }, h(CostPanel, {})),
    );
  };
  createRoot(mount).render(h(Room));
  await new Promise((r) => setTimeout(r, 7000));
  for (const el of mount.querySelectorAll<HTMLElement>('.qa-card')) el.style.cssText = card;
}
