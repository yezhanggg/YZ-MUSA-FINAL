// A furnished two-bedroom cottage used by the walkthrough tests and the dev harness.
// 9.0 m x 7.2 m (about 700 sq ft): bedrooms + bath along the back, open living/kitchen at the front, front door
// on the front wall (y = d). Ids are fixed so tests can name things.
import { EXT_WALL, INT_WALL, type DesignDoc, type Item, type Opening, type Wall } from '../model';

const W = 9.0;
const D = 7.2;
const h = EXT_WALL / 2;

function wall(id: string, ax: number, ay: number, bx: number, by: number, kind: Wall['kind'] = 'interior', level = 0): Wall {
  return { id, level, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: kind === 'exterior' ? EXT_WALL : INT_WALL, kind };
}

function item(id: string, type: string, x: number, y: number, w: number, d: number, hgt: number, rot = 0, extra: Partial<Item> = {}): Item {
  return { id, type, level: 0, pos: { x, y }, rot, size: { w, d, h: hgt }, elev: 0, ...extra };
}

export function sampleCottage(): DesignDoc {
  const walls: Wall[] = [
    wall('ext-back', h, h, W - h, h, 'exterior'),
    wall('ext-right', W - h, h, W - h, D - h, 'exterior'),
    wall('ext-front', W - h, D - h, h, D - h, 'exterior'),
    wall('ext-left', h, D - h, h, h, 'exterior'),
    wall('int-spine', h, 3.4, W - h, 3.4),
    wall('int-bed1', 3.6, h, 3.6, 3.4),
    wall('int-bed2', 5.4, h, 5.4, 3.4),
  ];
  const openings: Opening[] = [
    // front door at x = 3.2 on the front wall (which runs right → left)
    { id: 'door-front', wallId: 'ext-front', kind: 'door', type: 'door.single', t: W - h - 3.2, width: 0.91, height: 2.03, sill: 0, swingLeft: false, hinge: 'b' },
    // bedrooms + bath off the spine wall (left → right; its left side is the back)
    { id: 'door-bed1', wallId: 'int-spine', kind: 'door', type: 'door.single', t: 2.6 - h, width: 0.81, height: 2.03, sill: 0, swingLeft: true, hinge: 'b' },
    { id: 'door-bath', wallId: 'int-spine', kind: 'door', type: 'door.single', t: 4.5 - h, width: 0.76, height: 2.03, sill: 0, swingLeft: true, hinge: 'b' },
    { id: 'door-bed2', wallId: 'int-spine', kind: 'door', type: 'door.single', t: 6.4 - h, width: 0.81, height: 2.03, sill: 0, swingLeft: true, hinge: 'a' },
    // windows
    { id: 'win-bed1', wallId: 'ext-back', kind: 'window', type: 'window.casement', t: 1.8 - h, width: 1.2, height: 1.2, sill: 0.9 },
    { id: 'win-bath', wallId: 'ext-back', kind: 'window', type: 'window.casement', t: 4.5 - h, width: 0.6, height: 0.6, sill: 1.5 },
    { id: 'win-bed2', wallId: 'ext-back', kind: 'window', type: 'window.casement', t: 7.2 - h, width: 1.2, height: 1.2, sill: 0.9 },
    { id: 'win-liv', wallId: 'ext-front', kind: 'window', type: 'window.picture', t: W - h - 1.4, width: 1.6, height: 1.5, sill: 0.6 },
    { id: 'win-kit', wallId: 'ext-front', kind: 'window', type: 'window.casement', t: W - h - 6.6, width: 1.2, height: 1.0, sill: 1.05 },
    { id: 'win-side', wallId: 'ext-left', kind: 'window', type: 'window.casement', t: 2.0, width: 1.0, height: 1.2, sill: 0.9 },
  ];
  const items: Item[] = [
    // living
    item('sofa', 'sofa.3seat', 1.75, 4.45, 2.1, 0.92, 0.82, 0, { label: 'Linen sofa' }),
    item('rug', 'rug.rect', 1.9, 5.4, 2.4, 1.7, 0.01),
    item('coffee', 'table.coffee', 1.75, 5.35, 1.1, 0.6, 0.42),
    item('chair', 'chair.armchair', 0.75, 5.45, 0.8, 0.82, 0.85, -Math.PI / 2),
    item('lamp', 'lamp.floor', 0.5, 6.7, 0.4, 0.4, 1.6),
    item('art', 'art.frame', 1.6, 3.5, 1.2, 0.04, 0.8, 0, { elev: 1.3, lift: true, label: 'Key visual artwork' }),
    // kitchen + dining
    item('counter', 'kitchen.counter', 8.54, 5.45, 2.4, 0.62, 0.92, Math.PI / 2),
    item('fridge', 'kitchen.fridge', 8.47, 3.85, 0.76, 0.74, 1.78, Math.PI / 2),
    item('island', 'kitchen.island', 6.9, 5.3, 1.6, 0.9, 0.92, Math.PI / 2),
    item('dining', 'table.dining', 5.0, 5.4, 1.4, 0.9, 0.75),
    item('plant', 'plant.potted', 4.25, 6.7, 0.5, 0.5, 1.4),
    // bedroom 1
    item('bed1', 'bed.queen', 1.85, 1.2, 1.55, 2.05, 0.6),
    item('ns1', 'nightstand', 0.6, 0.35, 0.45, 0.4, 0.55),
    item('wardrobe1', 'storage.wardrobe', 0.45, 2.75, 1.0, 0.6, 2.0, -Math.PI / 2),
    // bath
    item('tub', 'bath.tub', 4.5, 0.48, 1.52, 0.76, 0.55),
    item('toilet', 'bath.toilet', 3.95, 1.75, 0.4, 0.7, 0.78, -Math.PI / 2),
    item('vanity', 'bath.vanity', 5.1, 1.75, 0.76, 0.5, 0.86, Math.PI / 2),
    // bedroom 2
    item('bed2', 'bed.full', 7.4, 1.15, 1.37, 1.95, 0.6),
    item('desk', 'desk', 8.55, 2.7, 1.2, 0.6, 0.76, Math.PI / 2),
  ];
  const now = '2026-12-15T00:00:00.000Z';
  return {
    version: 1,
    id: 'sample-cottage',
    name: 'Sample cottage',
    footprint: { w: W, d: D, stories: 1, ceiling: 2.74, floorDepth: 0.3, roof: { form: 'gable', pitchDeg: 30, ridgeAxis: 'x', overhang: 0.3 } },
    walls,
    openings,
    items,
    rooms: [
      { id: 'room-bed1', level: 0, name: 'Bedroom 1', kind: 'bedroom', seed: { x: 1.8, y: 2.6 } },
      { id: 'room-bath', level: 0, name: 'Bath', kind: 'bath', seed: { x: 4.5, y: 2.4 } },
      { id: 'room-bed2', level: 0, name: 'Bedroom 2', kind: 'bedroom', seed: { x: 7.2, y: 2.6 } },
      { id: 'room-living', level: 0, name: 'Living', kind: 'living', seed: { x: 2.2, y: 5.3 } },
      { id: 'room-kitchen', level: 0, name: 'Kitchen', kind: 'kitchen', seed: { x: 6.8, y: 5.3 } },
    ],
    finishes: {},
    meta: { source: 'template', createdAt: now, updatedAt: now },
  };
}

/** A two-storey variant with a straight stair along the left wall, for the stair tests. */
export function sampleTwoStorey(): DesignDoc {
  const doc = sampleCottage();
  const h2 = EXT_WALL / 2;
  doc.footprint = { ...doc.footprint, stories: 2 };
  doc.walls.push(
    wall('up-back', h2, h2, W - h2, h2, 'exterior', 1),
    wall('up-right', W - h2, h2, W - h2, D - h2, 'exterior', 1),
    wall('up-front', W - h2, D - h2, h2, D - h2, 'exterior', 1),
    wall('up-left', h2, D - h2, h2, h2, 'exterior', 1),
  );
  // stair: 0.9 wide, 3.0 run, along the right wall of the living room, climbing toward the back (-y)
  doc.items = doc.items.filter((i) => i.id !== 'counter' && i.id !== 'fridge' && i.id !== 'island');
  doc.items.push({ id: 'stair', type: 'stair.straight', level: 0, pos: { x: 8.4, y: 5.0 }, rot: 0, size: { w: 0.9, d: 3.0, h: 3.04 }, elev: 0 });
  doc.rooms.push({ id: 'room-loft', level: 1, name: 'Loft', kind: 'office', seed: { x: 4.5, y: 3.6 } });
  return doc;
}
