// Sample designs (lane D17): the generator. Each sample is drawn with the kit (kit.ts → ops.ts), room by room, the
// way an architect lays out a small cottage: wet rooms back to back, kitchens on one wall with a 42 in aisle, beds
// with walk space and an escape window, 36 in front doors, windows clear of tall furniture.
//
// Regenerate the JSON the app ships (design/samples/*.design.json) after changing this file:
//   SAMPLES_WRITE=1 npx vitest run app/src/tool/design/samples
// samples.test.ts checks every sample (on disk and freshly built): valid doc, no check errors or warnings, every
// catalog and finish id known.
import type { DesignDoc } from '../model';
import { INT_WALL as T } from '../model';
import { KNEE_M } from '../rules/shell';
import { Plan, box, ft, inch } from './kit';

const H = T / 2;

// ------------------------------------------------------------------ 1. Garden studio (24 x 16 ft, one room + bath)
export function gardenStudio(): DesignDoc {
  const p = new Plan('garden', 'Garden studio', ft(24), ft(16), { roof: { form: 'gable', pitchDeg: 35, ridgeAxis: 'x', overhang: 0.35 } });
  const { X0, Y0, X1, Y1 } = p;

  // Bath in the back-right corner, door onto the studio.
  const xb = X1 - 1.95 - H; // bath wall centre line
  const yb = Y0 + 2.25 + H;
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  p.wall({ x: xb, y: yb }, { x: p.cx1, y: yb });
  const bx0 = xb + H, by1 = yb - H;
  p.put('bath.shower', box(X1 - inch(36), Y0, X1, Y0 + inch(36)), 's', { finish: 'metal.black' });
  const tx = bx0 + inch(16);
  p.put('bath.toilet', box(tx - inch(9.5), Y0, tx + inch(9.5), Y0 + inch(28)), 's');
  p.against('bath.vanity', 'left', bx0, 1.82, inch(30), inch(22), { finish: 'cabinet.slab.oak' });
  p.against('bath.mirror', 'left', bx0, 1.82, inch(24), inch(1), { elev: 1.15 });
  p.against('bath.towel', 'right', X1, 1.95, inch(24), inch(4), { finish: 'fabric.linen' });
  p.open('door.pocket', { x: X1 - 0.1 - inch(15), y: yb });
  p.open('window.awning', { x: tx, y: p.cy0 }, { width: inch(24), height: inch(20), sill: 1.4 });

  // Kitchenette on the back wall, ending at the bath wall: drawers, range, sink, 24 in fridge.
  const kx1 = xb - H;
  const fridge = kx1 - inch(24), sink = fridge - inch(36), range = sink - inch(30), kx0 = range - inch(18);
  p.put('kitchen.drawers', box(kx0, Y0, range, Y0 + inch(25)), 's', { finish: 'cabinet.slab.oak' });
  p.put('kitchen.range', box(range, Y0, sink, Y0 + inch(26)), 's');
  p.put('kitchen.sink', box(sink, Y0, fridge, Y0 + inch(25)), 's', { finish: 'cabinet.slab.oak' });
  p.put('kitchen.fridge24', box(fridge, Y0, kx1, Y0 + inch(28)), 's');
  p.against('kitchen.hood', 'top', Y0, (range + sink) / 2, inch(30), inch(20), { finish: 'metal.black' });
  p.against('shelf.wall', 'top', Y0, (kx0 + range) / 2, inch(18), inch(10), { elev: 1.5, finish: 'wood.oak' });
  p.at('kitchen.espresso', { x: (kx0 + range) / 2, y: Y0 + inch(8) }, 's', { elev: inch(36) + 0.005 });
  p.open('window.casement', { x: (sink + fridge) / 2, y: p.cy0 }, { width: inch(30), height: inch(36), sill: 1.22 });
  // The bath wall's studio face: the key artwork.
  p.against('art.grid', 'right', xb - H, Y0 + inch(28) + 0.85, inch(48), inch(2), {
    elev: 1.0, label: 'KEY VISUAL ARTWORK', lift: true, accent: true,
  });

  // Sleeping alcove on the left end: wardrobe, nightstands, bed head on the wall, sconces and art over it.
  const wardY1 = Y0 + inch(48);
  p.put('wardrobe', box(X0, Y0, X0 + inch(24), wardY1), 'e', { finish: 'wood.oak' });
  const ns1 = wardY1, bed0 = ns1 + inch(20), bed1 = bed0 + inch(56);
  p.put('nightstand', box(X0, ns1, X0 + inch(16), bed0), 'e', { finish: 'wood.oak' });
  p.put('bed.full', box(X0, bed0, X0 + inch(81), bed1), 'e', { finish: 'fabric.linen' });
  p.put('nightstand', box(X0, bed1, X0 + inch(16), bed1 + inch(20)), 'e', { finish: 'wood.oak' });
  p.against('light.sconce', 'left', X0, ns1 + inch(10), inch(6), inch(8), { elev: 1.25, finish: 'metal.brass' });
  p.against('light.sconce', 'left', X0, bed1 + inch(10), inch(6), inch(8), { elev: 1.25, finish: 'metal.brass' });
  p.against('art.canvas', 'left', X0, (bed0 + bed1) / 2, inch(48), inch(2), { elev: 1.3 });
  p.put('rug.rect', box(X0 + 1.0, bed0 - 0.3, X0 + 2.45, bed1 + 0.3), 'e', { finish: 'fabric.wool' });
  p.at('plant.cone', { x: X0 + 0.3, y: Y1 - 0.3 }, 's');
  p.against('bookshelf.low', 'top', Y0, (X0 + inch(24) + kx0) / 2, inch(48), inch(13), { finish: 'wood.oak' });
  p.open('window.casement', { x: (X0 + inch(24) + kx0) / 2, y: p.cy0 }, { width: inch(36), height: inch(48), sill: 0.9 });

  // Garden doors and the sitting corner.
  const doorX = 3.2;
  p.open('door.double', { x: doorX, y: p.cy1 }, { width: inch(60), into: { x: doorX, y: Y1 - 1 } });
  const sofaY = 3.55;
  p.against('sofa.loveseat', 'right', X1, sofaY, inch(62), inch(36), { finish: 'fabric.boucle' });
  p.against('ac.minisplit', 'right', X1, sofaY, inch(33), inch(9), { label: 'MINI-SPLIT AC', lift: true });
  const sofaFront = X1 - inch(36);
  p.put('table.coffee', box(sofaFront - 0.42 - inch(22), sofaY - inch(21), sofaFront - 0.42, sofaY + inch(21)), 'w', { finish: 'wood.oak' });
  p.put('chair.lounge', box(sofaFront - 0.42 - inch(22) - 0.4 - inch(32), 2.62, sofaFront - 0.42 - inch(22) - 0.4, 2.62 + inch(28)), 'e', { finish: 'fabric.leather' });
  p.put('rug.rect', box(sofaFront - 2.25, sofaY - 0.95, sofaFront + 0.35, sofaY + 0.95), 'w', { finish: 'fabric.wool' });
  p.at('light.lantern', { x: sofaFront - 0.42 - inch(11), y: sofaY }, 's', { label: 'PAPER LANTERN', lift: true });
  p.at('plant.tree', { x: 4.45, y: Y1 - inch(16) - 0.02 }, 's', { label: 'POTTED TREE', lift: true });
  p.open('window.grid', { x: 5.45, y: p.cy1 }, { width: inch(42), height: inch(60), sill: 0.76 });
  // Bistro pair by the garden doors.
  const bt = { x: 1.45, y: 4.05 };
  p.at('table.bistro', bt, 's', { finish: 'wood.oak' });
  p.at('chair.dining', { x: bt.x - 0.42, y: bt.y }, 'e', { finish: 'wood.oak' });
  p.at('chair.dining', { x: bt.x + 0.42, y: bt.y }, 'w', { finish: 'wood.oak' });

  p.room('Garden room', 'studio', { x: 3.2, y: 2.6 }, { floor: 'floor.oak' });
  p.room('Bath', 'bath', { x: (bx0 + X1) / 2, y: (Y0 + by1) / 2 + 0.3 }, { floor: 'floor.hex' });
  p.finishes({
    exterior: 'ext.bnb.white', roof: 'roof.seam.charcoal', trim: 'trim.black', defaultFloor: 'floor.oak', defaultWall: 'wall.paint.white',
    bathTile: 'tile.zellige.white', backsplash: 'tile.zellige.green', cabinets: 'cabinet.slab.oak', counters: 'counter.quartz',
  });
  return p.done();
}

// ------------------------------------------------------------------ 2. Grandparent suite (24 x 26 ft, accessible)
// One level, no steps: 36 in doors, a pocket door to a roll-in shower bath with a 60 in turning circle, a kitchen
// along one wall with 5 ft clear in front of it, the bed with 3 ft on both sides.
export function grandparentSuite(): DesignDoc {
  const p = new Plan('grand', 'Grandparent suite (accessible)', ft(24), ft(26), { roof: { form: 'gable', pitchDeg: 30, ridgeAxis: 'x', overhang: 0.4 } });
  const { X0, Y0, X1, Y1 } = p;
  const yb = 3.7, xb = 4.1;
  p.wall({ x: p.cx0, y: yb }, { x: p.cx1, y: yb });
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  const bx0 = xb + H, ly0 = yb + H;

  // Bath: roll-in shower across the back, toilet beside it, wall-hung basin with knee room.
  p.put('bath.shower.rollin', box(X1 - inch(60), Y0, X1, Y0 + inch(36)), 's', { finish: 'metal.nickel' });
  const tY = Y0 + inch(36) + inch(19);
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.against('bath.sink.wall', 'top', Y0, 4.8, inch(20), inch(18), { elev: 0.69 });
  p.against('bath.mirror', 'top', Y0, 4.8, inch(24), inch(1), { elev: 1.12 });
  p.against('storage.shelving', 'left', bx0, 2.05, inch(36), inch(16), { finish: 'wood.oak' });
  p.against('bath.towel', 'left', bx0, 3.1, inch(24), inch(4), { elev: 1.1, finish: 'fabric.linen' });
  p.open('door.pocket', { x: 4.95, y: yb }, { width: inch(36) });
  p.open('window.awning', { x: p.cx1, y: 2.75 }, { width: inch(30), height: inch(20), sill: 1.5 });
  p.at('light.flush', { x: 5.6, y: 2.4 }, 's');

  // Bedroom: queen bed off the side wall, 3 ft each side, dresser opposite.
  const bedY = 1.9;
  p.put('bed.queen', box(X0, bedY - inch(31.5), X0 + inch(86), bedY + inch(31.5)), 'e', { finish: 'fabric.linen' });
  p.put('nightstand', box(X0, bedY - inch(31.5) - inch(20), X0 + inch(16), bedY - inch(31.5)), 'e', { finish: 'wood.walnut' });
  p.put('nightstand', box(X0, bedY + inch(31.5), X0 + inch(16), bedY + inch(31.5) + inch(20)), 'e', { finish: 'wood.walnut' });
  p.at('light.table', { x: X0 + 0.2, y: bedY - inch(31.5) - 0.25 }, 's', { elev: inch(24) });
  p.at('light.table', { x: X0 + 0.2, y: bedY + inch(31.5) + 0.25 }, 's', { elev: inch(24) });
  p.put('rug.rect', box(X0 + 1.1, bedY - 1.2, X0 + 2.95, bedY + 1.2), 'e', { finish: 'fabric.wool' });
  p.put('bench.bed', box(X0 + inch(86), bedY - inch(24), X0 + inch(86) + inch(16), bedY + inch(24)), 'e', { finish: 'fabric.boucle' });
  p.against('dresser', 'right', xb - H, 1.55, inch(60), inch(19), { finish: 'wood.walnut' });
  p.against('mirror.round', 'right', xb - H, 1.55, inch(30), inch(1), { elev: 1.15 });
  p.open('window.awning', { x: p.cx0, y: bedY }, { width: inch(48), height: inch(20), sill: 1.5 });
  p.open('window.casement', { x: 1.0, y: p.cy0 }, { width: inch(30), height: inch(48) });
  p.open('window.casement', { x: 3.0, y: p.cy0 }, { width: inch(30), height: inch(48) });
  p.open('door.single', { x: 3.45, y: yb }, { width: inch(36), into: { x: 3.45, y: 3 }, hingeNear: { x: 4, y: yb } });
  p.at('fan.ceiling', { x: 2.3, y: bedY }, 's');

  // Kitchen along the right wall, front to back.
  const k = p.run('right', X1, ly0, [
    { type: 'kitchen.fridge' }, { type: 'kitchen.drawers' }, { type: 'kitchen.sink' }, { type: 'kitchen.dishwasher' },
    { type: 'kitchen.range' }, { type: 'kitchen.drawers', w: Y1 - ly0 - inch(36 + 18 + 36 + 24 + 30) },
  ]);
  p.against('kitchen.hood', 'right', X1, k[4], inch(30), inch(20));
  p.against('kitchen.wall', 'right', X1, k[1], inch(18), inch(13), { elev: 1.37 });
  p.against('kitchen.wall', 'right', X1, k[3], inch(24), inch(13), { elev: 1.37 });
  p.open('window.casement', { x: p.cx1, y: k[2] }, { width: inch(36), height: inch(36), sill: 1.22 });

  // Dining: a round table kept clear of the kitchen's turning circle.
  const dt = { x: 4.2, y: 5.2 };
  p.at('table.round', dt, 's', { finish: 'wood.oak' });
  p.at('chair.dining', { x: dt.x, y: dt.y - 0.78 }, 's', { finish: 'wood.oak' });
  p.at('chair.dining', { x: dt.x, y: dt.y + 0.78 }, 'n', { finish: 'wood.oak' });
  p.at('chair.dining', { x: dt.x - 0.78, y: dt.y }, 'e', { finish: 'wood.oak' });
  p.at('light.lantern', dt, 's');

  // Living: sofa under the side window, coffee table, an armchair facing it.
  const sY = 5.9;
  p.against('sofa.3', 'left', X0, sY, inch(84), inch(37), { finish: 'fabric.linen' });
  p.put('table.coffee', box(X0 + inch(37) + 0.45, sY - inch(24), X0 + inch(37) + 0.45 + inch(24), sY + inch(24)), 'e', { finish: 'wood.oak' });
  p.put('chair.arm', box(2.65, 6.0, 2.65 + inch(34), 6.0 + inch(34)), 'w', { finish: 'fabric.boucle' });
  p.put('rug.rect', box(X0 + 0.5, sY - 1.2, X0 + 3.0, sY + 1.2), 'e', { finish: 'fabric.wool' });
  p.at('light.floor', { x: X0 + 0.25, y: sY - inch(42) - 0.3 }, 's');
  p.at('plant.snake', { x: X0 + 0.25, y: Y1 - 0.25 }, 's');
  p.open('window.casement', { x: p.cx0, y: sY }, { width: inch(36), height: inch(48) });
  p.open('window.picture', { x: 1.6, y: p.cy1 }, { width: inch(60), height: inch(48) });
  p.open('window.doublehung', { x: 3.3, y: p.cy1 }, { width: inch(30), height: inch(60) });
  p.open('door.entry', { x: 4.9, y: p.cy1 }, { width: inch(36), into: { x: 4.9, y: 7 }, hingeNear: { x: 5.4, y: p.cy1 } });
  p.at('storage.coat', { x: 3.95, y: Y1 - inch(9) }, 'n', { finish: 'wood.walnut' });

  p.room('Bedroom', 'bedroom', { x: 1.4, y: 3.3 }, { floor: 'floor.lvp.light' });
  p.room('Bath', 'bath', { x: 5.6, y: 2.4 }, { floor: 'floor.porcelain.light' });
  p.room('Living + kitchen', 'living', { x: 2.3, y: 4.3 }, { floor: 'floor.lvp.light' });
  p.finishes({
    exterior: 'ext.lap.cream', roof: 'roof.asphalt.brown', trim: 'trim.white', defaultFloor: 'floor.lvp.light', defaultWall: 'wall.paint.greige',
    bathTile: 'tile.square.sage', backsplash: 'tile.subway.white', cabinets: 'cabinet.shaker.white', counters: 'counter.quartz',
  });
  return p.done();
}

// ------------------------------------------------------------------ 3. Two-bed rental (24 x 28 ft)
// Two equal bedrooms across the back, a tub bath and a laundry closet off a short nook, a galley kitchen with an
// island facing the living room.
export function twoBedRental(): DesignDoc {
  const p = new Plan('rental', 'Two-bed rental', ft(24), ft(28), { roof: { form: 'gable', pitchDeg: 30, ridgeAxis: 'x', overhang: 0.35 } });
  const { X0, Y0, X1, Y1 } = p;
  const yb = 3.4, xm = 3.6, xbath = 2.55, ybath = 5.6, xcl = 3.65, ycl = 4.6;
  p.wall({ x: p.cx0, y: yb }, { x: p.cx1, y: yb });
  p.wall({ x: xm, y: p.cy0 }, { x: xm, y: yb });
  p.wall({ x: xbath, y: yb }, { x: xbath, y: ybath });
  p.wall({ x: p.cx0, y: ybath }, { x: xcl, y: ybath });
  p.wall({ x: xcl, y: ycl }, { x: xcl, y: ybath });
  p.wall({ x: xbath, y: ycl }, { x: xcl, y: ycl });
  const r0 = yb + H; // rooms below the bedroom wall start here

  // Bedrooms, mirror images: queen bed on the back wall, wardrobe by the door wall.
  const bed = (cx: number, wardSide: 'left' | 'right', wardFace: number) => {
    p.put('bed.queen', box(cx - inch(31.5), Y0, cx + inch(31.5), Y0 + inch(86)), 's', { finish: 'fabric.linen' });
    p.put('nightstand', box(cx - inch(31.5) - inch(20), Y0, cx - inch(31.5), Y0 + inch(16)), 's', { finish: 'wood.oak' });
    p.put('nightstand', box(cx + inch(31.5), Y0, cx + inch(31.5) + inch(20), Y0 + inch(16)), 's', { finish: 'wood.oak' });
    p.at('light.table', { x: cx - inch(31.5) - inch(10), y: Y0 + inch(8) }, 's', { elev: inch(24) });
    p.at('light.table', { x: cx + inch(31.5) + inch(10), y: Y0 + inch(8) }, 's', { elev: inch(24) });
    p.put('rug.rect', box(cx - 1.2, Y0 + 1.1, cx + 1.2, Y0 + 2.9), 's', { finish: 'fabric.wool' });
    p.against('wardrobe', wardSide, wardFace, 1.26, inch(48), inch(24), { finish: 'wood.oak' });
    p.open('window.awning', { x: cx, y: p.cy0 }, { width: inch(48), height: inch(20), sill: 1.5 });
    p.at('light.flush', { x: cx, y: 2.6 }, 's');
  };
  bed(1.65, 'right', xm - H);
  bed(5.6, 'left', xm + H);
  p.open('window.casement', { x: p.cx0, y: 1.4 }, { width: inch(30), height: inch(48) });
  p.open('window.casement', { x: p.cx1, y: 1.2 }, { width: inch(30), height: inch(48) });
  p.against('desk', 'right', X1, 2.71, inch(48), inch(27), { finish: 'wood.oak' });
  p.at('chair.office', { x: X1 - inch(27) - 0.25, y: 2.75 }, 'e');
  p.open('door.single', { x: 3.075, y: yb }, { into: { x: 3.1, y: 3 }, hingeNear: { x: 3.5, y: yb } });
  p.open('door.single', { x: 4.15, y: yb }, { into: { x: 4.15, y: 3 }, hingeNear: { x: 3.7, y: yb } });

  // Bath: tub across the back, toilet on the outside wall, vanity by the door.
  const bx1 = xbath - H, bY1 = ybath - H;
  p.put('bath.tub', box(X0, r0, X0 + inch(60), r0 + inch(30)), 's');
  const tY = 5.05;
  p.put('bath.toilet', box(X0, tY - inch(9.5), X0 + inch(28), tY + inch(9.5)), 'e');
  p.against('bath.vanity', 'right', bx1, 4.98, inch(30), inch(22), { finish: 'cabinet.shaker.white' });
  p.against('bath.mirror', 'right', bx1, 4.98, inch(24), inch(1), { elev: 1.15 });
  p.against('bath.towel', 'bottom', bY1, 1.6, inch(24), inch(4), { elev: 1.1, finish: 'fabric.linen' });
  p.open('door.pocket', { x: xbath, y: 4.0 });
  p.open('window.awning', { x: p.cx0, y: 4.35 }, { width: inch(24), height: inch(20), sill: 1.5 });
  // Laundry closet behind a bifold.
  p.put('laundry.stack', box(xbath + H + 0.05, bY1 - inch(32), xbath + H + 0.05 + inch(27), bY1), 'n');
  p.open('door.bifold', { x: (xbath + xcl) / 2, y: ycl }, { width: 0.8 });

  // Kitchen: one long run on the right wall, island facing the living room.
  const k = p.run('right', X1, r0, [
    { type: 'kitchen.tall', finish: 'cabinet.shaker.sage' }, { type: 'kitchen.fridge' }, { type: 'kitchen.drawers' }, { type: 'kitchen.sink' },
    { type: 'kitchen.dishwasher' }, { type: 'kitchen.range' }, { type: 'kitchen.base' },
  ]);
  p.against('kitchen.hood', 'right', X1, k[5], inch(30), inch(20));
  p.against('kitchen.wall', 'right', X1, k[4], inch(24), inch(13), { elev: 1.37 });
  p.against('kitchen.wall', 'right', X1, k[6], inch(24), inch(13), { elev: 1.37 });
  p.open('window.casement', { x: p.cx1, y: k[3] }, { width: inch(36), height: inch(36), sill: 1.22 });
  const isl = box(X1 - inch(25) - inch(42) - inch(36), 5.72, X1 - inch(25) - inch(42), 5.72 + inch(60));
  p.put('kitchen.island', isl, 'w');
  for (const y of [5.97, 6.48, 6.99]) p.at('stool.counter', { x: isl.x0 - 0.22, y }, 'e', { finish: 'wood.oak' });
  for (const y of [6.1, 6.86]) p.at('light.lantern', { x: (isl.x0 + isl.x1) / 2, y }, 's');

  // Living: sofa on the side wall, armchair across the coffee table.
  const sY = 7.0;
  p.against('sofa.3', 'left', X0, sY, inch(84), inch(37), { finish: 'fabric.velvet' });
  p.put('table.coffee', box(X0 + inch(37) + 0.42, sY - inch(24), X0 + inch(37) + 0.42 + inch(24), sY + inch(24)), 'e', { finish: 'wood.walnut' });
  p.put('chair.arm', box(2.6, sY - inch(17), 2.6 + inch(34), sY + inch(17)), 'w', { finish: 'fabric.leather' });
  p.put('rug.rect', box(X0 + 0.45, sY - 1.15, X0 + 3.05, sY + 1.15), 'e', { finish: 'fabric.wool' });
  p.at('plant.fiddle', { x: 3.22, y: ybath + H + 0.38 }, 's');
  p.at('light.floor', { x: 3.4, y: Y1 - 0.3 }, 's');
  p.open('window.casement', { x: p.cx0, y: sY }, { width: inch(36), height: inch(48) });
  p.open('window.picture', { x: 1.85, y: p.cy1 }, { width: inch(60), height: inch(48) });
  p.open('door.entry', { x: 4.3, y: p.cy1 }, { into: { x: 4.3, y: 8 }, hingeNear: { x: 3.8, y: p.cy1 } });
  p.open('window.doublehung', { x: 5.6, y: p.cy1 }, { width: inch(30), height: inch(60) });

  p.room('Bedroom 1', 'bedroom', { x: 1.65, y: 2.9 }, { floor: 'floor.oak' });
  p.room('Bedroom 2', 'bedroom', { x: 5.6, y: 2.9 }, { floor: 'floor.oak' });
  p.room('Bath', 'bath', { x: 1.7, y: 4.4 }, { floor: 'floor.hex' });
  p.room('Laundry', 'laundry', { x: 3.15, y: 4.7 });
  p.room('Living + kitchen', 'living', { x: 3.2, y: 6.2 }, { floor: 'floor.oak' });
  p.finishes({
    exterior: 'ext.lap.grey', roof: 'roof.asphalt.charcoal', trim: 'trim.white', defaultFloor: 'floor.oak', defaultWall: 'wall.paint.white',
    bathTile: 'tile.subway.white', backsplash: 'tile.subway.white', cabinets: 'cabinet.shaker.white', counters: 'counter.quartz',
  });
  return p.done();
}

// ------------------------------------------------------------------ 4. Home office + guest (16 x 30 ft)
// A long narrow cottage: a work room at the front with its own door, a kitchenette and a meeting table in the
// middle, a guest room with its own bath behind a door at the back.
export function officeGuest(): DesignDoc {
  const p = new Plan('office', 'Home office + guest', ft(16), ft(30), { roof: { form: 'gable', pitchDeg: 35, ridgeAxis: 'y', overhang: 0.35 } });
  const { X0, Y0, X1, Y1 } = p;
  const yg = 3.55, xb = 3.0, yb = 2.55;
  p.wall({ x: p.cx0, y: yg }, { x: p.cx1, y: yg });
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  p.wall({ x: xb, y: yb }, { x: p.cx1, y: yb });
  const bx0 = xb + H, gy1 = yg - H, oy0 = yg + H;

  // Guest bath: shower and vanity across the back, toilet on the side wall.
  p.put('bath.shower', box(bx0, Y0, bx0 + inch(36), Y0 + inch(36)), 's', { finish: 'metal.black' });
  p.put('bath.vanity', box(bx0 + inch(36), Y0, X1, Y0 + inch(22)), 's', { finish: 'cabinet.slab.oak' });
  p.against('bath.mirror', 'top', Y0, (bx0 + inch(36) + X1) / 2, inch(24), inch(1), { elev: 1.15 });
  const tY = 1.55;
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.against('bath.towel', 'left', bx0, 1.95, inch(24), inch(4), { elev: 1.1, finish: 'fabric.linen' });
  p.open('door.pocket', { x: 3.55, y: yb });
  p.open('window.awning', { x: p.cx1, y: 2.12 }, { width: inch(24), height: inch(20), sill: 1.5 });

  // Guest room: queen bed on the back wall, dresser by the door.
  const cx = 1.55;
  p.put('bed.queen', box(cx - inch(31.5), Y0, cx + inch(31.5), Y0 + inch(86)), 's', { finish: 'fabric.linen' });
  p.put('nightstand', box(cx - inch(31.5) - inch(20), Y0, cx - inch(31.5), Y0 + inch(16)), 's', { finish: 'wood.oak' });
  p.put('nightstand', box(cx + inch(31.5), Y0, cx + inch(31.5) + inch(20), Y0 + inch(16)), 's', { finish: 'wood.oak' });
  p.against('light.sconce', 'top', Y0, cx - inch(41.5), inch(6), inch(8), { elev: 1.25, finish: 'metal.brass' });
  p.against('light.sconce', 'top', Y0, cx + inch(41.5), inch(6), inch(8), { elev: 1.25, finish: 'metal.brass' });
  p.against('dresser', 'bottom', gy1, X0 + inch(30) + 0.05, inch(60), inch(19), { finish: 'wood.oak' });
  p.against('art.frame', 'bottom', gy1, X0 + inch(30) + 0.05, inch(24), inch(1), { elev: 1.3 });
  p.at('plant.fiddle', { x: 4.35, y: 3.1 }, 's');
  p.put('rug.rect', box(cx - 1.1, 1.2, cx + 1.1, 2.75), 's', { finish: 'fabric.wool' });
  p.open('window.awning', { x: cx, y: p.cy0 }, { width: inch(48), height: inch(20), sill: 1.5 });
  p.open('window.casement', { x: p.cx0, y: 1.25 }, { width: inch(30), height: inch(48) });
  p.open('door.single', { x: 2.2, y: yg }, { into: { x: 2.2, y: 3 }, hingeNear: { x: 2.6, y: yg } });

  // Kitchenette on the left wall.
  const k = p.run('left', X0, oy0, [
    { type: 'kitchen.fridge24' }, { type: 'kitchen.sink', finish: 'cabinet.slab.oak' }, { type: 'kitchen.range' }, { type: 'kitchen.drawers', finish: 'cabinet.slab.oak' },
  ]);
  p.against('kitchen.hood', 'left', X0, k[2], inch(30), inch(20), { finish: 'metal.black' });
  p.against('shelf.wall', 'left', X0, k[3], inch(18), inch(10), { elev: 1.5, finish: 'wood.oak' });
  p.open('window.casement', { x: p.cx0, y: k[1] }, { width: inch(30), height: inch(36), sill: 1.22 });

  // Meeting table.
  const dt = { x: 2.75, y: 4.85 };
  p.at('table.round', dt, 's', { finish: 'wood.oak' });
  p.at('chair.dining', { x: dt.x, y: dt.y - 0.78 }, 's', { finish: 'wood.black' });
  p.at('chair.dining', { x: dt.x + 0.78, y: dt.y }, 'w', { finish: 'wood.black' });
  p.at('chair.dining', { x: dt.x, y: dt.y + 0.78 }, 'n', { finish: 'wood.black' });
  p.at('light.lantern', dt, 's');

  // Lounge: loveseat on the right wall, lounge chair across.
  const sY = 6.5;
  p.against('sofa.loveseat', 'right', X1, sY, inch(62), inch(36), { finish: 'fabric.boucle' });
  p.put('table.coffee', box(X1 - inch(36) - 0.42 - inch(24), sY - inch(24), X1 - inch(36) - 0.42, sY + inch(24)), 'w', { finish: 'wood.oak' });
  p.put('chair.lounge', box(1.55, sY - inch(14), 1.55 + inch(32), sY + inch(14)), 'e', { finish: 'fabric.leather' });
  p.put('rug.rect', box(1.4, sY - 1.0, X1 - 0.3, sY + 1.0), 'w', { finish: 'fabric.wool' });
  p.open('window.casement', { x: p.cx1, y: sY }, { width: inch(36), height: inch(48) });

  // Work wall at the front: desk under the window, books beside it.
  const dx = 3.4;
  p.against('desk', 'bottom', Y1, dx, inch(54), inch(27), { finish: 'wood.walnut' });
  p.at('chair.office', { x: dx, y: Y1 - inch(27) - 0.25 }, 'n');
  p.at('office.monitor', { x: dx, y: Y1 - inch(6) }, 'n', { elev: inch(30) });
  p.at('light.table', { x: dx + 0.5, y: Y1 - inch(7) }, 'n', { elev: inch(30) });
  p.against('bookshelf', 'right', X1, 7.75, inch(36), inch(13), { finish: 'wood.walnut' });
  p.at('light.linear', { x: dx, y: Y1 - 0.5 }, 's');
  p.open('window.picture', { x: dx, y: p.cy1 }, { width: inch(48), height: inch(30), sill: 1.45 });
  p.open('window.doublehung', { x: p.cx0, y: 7.6 }, { width: inch(30), height: inch(60) });
  p.open('door.entry', { x: 1.3, y: p.cy1 }, { into: { x: 1.3, y: 8.5 }, hingeNear: { x: 0.8, y: p.cy1 } });
  p.at('storage.coat', { x: X0 + inch(9), y: Y1 - inch(9) }, 'e', { finish: 'wood.walnut' });
  p.at('plant.snake', { x: X0 + 0.35, y: 6.7 }, 's');

  p.room('Guest room', 'bedroom', { x: 1.2, y: 2.85 }, { floor: 'floor.oak' });
  p.room('Bath', 'bath', { x: 3.6, y: 1.8 }, { floor: 'floor.terrazzo' });
  p.room('Studio office', 'office', { x: 1.8, y: 5.8 }, { floor: 'floor.oak.herringbone' });
  p.finishes({
    exterior: 'ext.lap.blue', roof: 'roof.asphalt.charcoal', trim: 'trim.white', defaultFloor: 'floor.oak', defaultWall: 'wall.paint.chalk',
    bathTile: 'tile.zellige.white', backsplash: 'tile.terracotta', cabinets: 'cabinet.slab.oak', counters: 'counter.butcher',
  });
  return p.done();
}

// ------------------------------------------------------------------ 5. Loft cottage (20 x 24 ft, 1.5 stories)
// Kitchen and bath tucked under a sleeping loft at the back; the living room in front runs up to the ridge. A ship
// ladder climbs to the loft (under 200 sq ft), whose eave walls are 3.5 ft knee walls.
export function loftCottage(): DesignDoc {
  const p = new Plan('loft', 'Loft cottage', ft(20), ft(24), { stories: 1.5, ceiling: 2.44, roof: { form: 'gable', pitchDeg: 45, ridgeAxis: 'y', overhang: 0.3 } });
  const { X0, Y0, X1, Y1 } = p;
  p.patchWall(p.ext[1].left, { height: KNEE_M });
  p.patchWall(p.ext[1].right, { height: KNEE_M });
  const f2f = p.doc.footprint.ceiling + p.doc.footprint.floorDepth;
  const xb = 3.95, yb = 2.5, yl = 3.25;
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  p.wall({ x: xb, y: yb }, { x: p.cx1, y: yb });
  const bx0 = xb + H;

  // Bath under the loft.
  p.put('bath.shower', box(bx0, Y0, bx0 + inch(36), Y0 + inch(36)), 's', { finish: 'metal.black' });
  p.put('bath.vanity', box(X1 - inch(30), Y0, X1, Y0 + inch(22)), 's', { finish: 'cabinet.slab.black' });
  p.against('bath.mirror', 'top', Y0, X1 - inch(15), inch(24), inch(1), { elev: 1.15 });
  const tY = 1.55;
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.open('door.pocket', { x: 4.55, y: yb });
  p.open('window.awning', { x: p.cx1, y: 2.05 }, { width: inch(24), height: inch(20), sill: 1.5 });

  // Kitchen across the back wall.
  const k = p.run('top', Y0, X0, [
    { type: 'kitchen.fridge' }, { type: 'kitchen.drawers' }, { type: 'kitchen.sink' }, { type: 'kitchen.dishwasher' }, { type: 'kitchen.range' },
  ]);
  p.against('kitchen.hood', 'top', Y0, k[4], inch(30), inch(20), { finish: 'metal.black' });
  p.against('kitchen.wall', 'top', Y0, k[1], inch(18), inch(13), { elev: 1.37 });
  p.against('kitchen.wall', 'top', Y0, k[3], inch(24), inch(13), { elev: 1.37 });
  p.open('window.casement', { x: k[2], y: p.cy0 }, { width: inch(30), height: inch(36), sill: 1.22 });
  const dt = { x: 1.9, y: 2.75 };
  p.at('table.round', dt, 's', { finish: 'wood.ash' });
  p.at('chair.dining', { x: dt.x - 0.78, y: dt.y }, 'e', { finish: 'wood.ash' });
  p.at('chair.dining', { x: dt.x + 0.78, y: dt.y }, 'w', { finish: 'wood.ash' });
  p.at('chair.dining', { x: dt.x, y: dt.y + 0.78 }, 'n', { finish: 'wood.ash' });
  p.at('light.dome', dt, 's');

  // Ship ladder up to the loft, bottom step facing the front door.
  const lx = 5.3;
  p.put('stair.ship', box(lx - inch(12), yl + H, lx + inch(12), yl + H + 1.6), 's', { h: f2f, finish: 'wood.oak' });

  // Living room under the roof.
  const sY = 5.3;
  p.against('sofa.3', 'left', X0, sY, inch(84), inch(37), { finish: 'fabric.linen' });
  p.put('table.coffee', box(X0 + inch(37) + 0.42, sY - inch(24), X0 + inch(37) + 0.42 + inch(24), sY + inch(24)), 'e', { finish: 'wood.oak' });
  p.put('chair.lounge', box(2.6, 4.39, 2.6 + inch(32), 4.39 + inch(28)), 'w', { finish: 'fabric.leather' });
  p.put('chair.lounge', box(2.6, 5.5, 2.6 + inch(32), 5.5 + inch(28)), 'w', { finish: 'fabric.leather' });
  p.put('rug.rect', box(X0 + 0.45, sY - 1.2, 3.55, sY + 1.2), 'e', { finish: 'fabric.wool' });
  p.at('light.floor', { x: X0 + 0.3, y: sY + inch(42) + 0.3 }, 's');
  p.at('plant.tree', { x: X1 - 0.45, y: Y1 - 0.45 }, 's');
  p.open('window.casement', { x: p.cx0, y: sY }, { width: inch(36), height: inch(48) });
  p.open('window.grid', { x: 2.0, y: p.cy1 }, { width: inch(48), height: inch(72), sill: 0.457 });
  p.open('window.doublehung', { x: p.cx1, y: 5.6 }, { width: inch(30), height: inch(60) });
  p.open('door.entry', { x: 4.3, y: p.cy1 }, { into: { x: 4.3, y: 6.5 }, hingeNear: { x: 4.8, y: p.cy1 } });
  p.open('window.picture', { x: 3.05, y: p.cy1 }, { level: 1, width: inch(60), height: inch(36), sill: 0.3 });

  // The loft: guard rail with a gap where the ladder lands, queen bed under the ridge.
  p.wall({ x: p.cx0, y: yl }, { x: p.cx1, y: yl }, { level: 1, height: 0.91 });
  p.open('opening.arch', { x: lx, y: yl }, { level: 1, width: 0.71, height: 0.91, sill: 0 });
  const cx = p.w / 2;
  p.put('bed.queen', box(cx - inch(31.5), Y0, cx + inch(31.5), Y0 + inch(86)), 's', { level: 1, finish: 'fabric.linen' });
  p.put('nightstand', box(cx - inch(31.5) - inch(20), Y0, cx - inch(31.5), Y0 + inch(16)), 's', { level: 1, finish: 'wood.oak' });
  p.put('nightstand', box(cx + inch(31.5), Y0, cx + inch(31.5) + inch(20), Y0 + inch(16)), 's', { level: 1, finish: 'wood.oak' });
  p.put('bench.bed', box(cx - inch(24), Y0 + inch(86) + 0.05, cx + inch(24), Y0 + inch(86) + 0.05 + inch(16)), 's', { level: 1, finish: 'fabric.wool' });
  p.put('rug.rect', box(cx - 1.25, 1.0, cx + 1.25, 2.95), 's', { level: 1, finish: 'fabric.wool' });
  p.at('plant.snake', { x: X0 + 0.5, y: 2.9 }, 's', { level: 1 });
  p.open('window.casement', { x: 1.2, y: p.cy0 }, { level: 1, width: 1.067, height: 1.07, sill: 0.61 });
  p.open('window.casement', { x: 4.9, y: p.cy0 }, { level: 1, width: 1.067, height: 1.07, sill: 0.61 });

  p.room('Living', 'living', { x: 2.0, y: 4.0 }, { floor: 'floor.oak' });
  p.room('Bath', 'bath', { x: 4.9, y: 1.9 }, { floor: 'floor.hex' });
  p.room('Sleeping loft', 'bedroom', { x: 1.0, y: 2.8 }, { level: 1, floor: 'floor.oak' });
  p.finishes({
    exterior: 'ext.shingle.cedar', roof: 'roof.seam.galvalume', trim: 'trim.black', defaultFloor: 'floor.oak', defaultWall: 'wall.paint.white',
    bathTile: 'tile.stone', backsplash: 'tile.zellige.white', cabinets: 'cabinet.slab.black', counters: 'counter.butcher',
  });
  return p.done();
}

// ------------------------------------------------------------------ 6. Two-story carriage house (22 x 24 ft, hip roof)
// Downstairs: a straight stair along the back wall, a powder room, kitchen with island, living room. Upstairs: a
// hall over the stair, a bedroom with a desk at the front window, a tub bath and a dressing room.
export function carriageHouse(): DesignDoc {
  const p = new Plan('carriage', 'Two-story carriage house', ft(22), ft(24), { stories: 2, roof: { form: 'hip', pitchDeg: 30, ridgeAxis: 'y', overhang: 0.45 } });
  const { X0, Y0, X1, Y1 } = p;
  const f2f = p.doc.footprint.ceiling + p.doc.footprint.floorDepth;
  const risers = Math.ceil(f2f / 0.196 - 1e-9);
  const run = (risers - 1) * 0.254;
  const SW = inch(36);
  const sx0 = 1.1, sx1 = sx0 + run;

  // ---- ground floor
  p.put('stair.straight', box(sx0, Y0, sx1, Y0 + SW), 'w', { h: f2f, finish: 'wood.oak' });
  const xp = 5.0, yp = 1.95;
  p.wall({ x: xp, y: p.cy0 }, { x: xp, y: yp });
  p.wall({ x: xp, y: yp }, { x: p.cx1, y: yp });
  const tY = 0.6;
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.against('bath.pedestal', 'left', xp + H, 1.4, inch(22), inch(18));
  p.against('bath.mirror', 'left', xp + H, 1.4, inch(20), inch(1), { elev: 1.15 });
  p.open('door.pocket', { x: 6.05, y: yp });
  p.open('window.awning', { x: p.cx1, y: 1.4 }, { width: inch(24), height: inch(20), sill: 1.5 });

  const k = p.run('right', X1, 2.75, [
    { type: 'kitchen.fridge' }, { type: 'kitchen.drawers' }, { type: 'kitchen.sink' }, { type: 'kitchen.dishwasher' }, { type: 'kitchen.range' }, { type: 'kitchen.base' },
  ]);
  p.against('kitchen.hood', 'right', X1, k[4], inch(30), inch(20));
  p.against('kitchen.wall', 'right', X1, k[1], inch(18), inch(13), { elev: 1.37 });
  p.against('kitchen.wall', 'right', X1, k[3], inch(24), inch(13), { elev: 1.37 });
  p.against('kitchen.wall', 'right', X1, k[5], inch(24), inch(13), { elev: 1.37 });
  p.open('window.casement', { x: p.cx1, y: k[2] }, { width: inch(36), height: inch(36), sill: 1.22 });
  const isl = box(X1 - inch(25) - inch(42) - inch(36), 3.6, X1 - inch(25) - inch(42), 3.6 + inch(72));
  p.put('kitchen.island', isl, 'w');
  for (const y of [3.93, 4.51, 5.09]) p.at('stool.counter', { x: isl.x0 - 0.22, y }, 'e', { finish: 'metal.black' });
  for (const y of [4.1, 4.93]) p.at('light.dome', { x: (isl.x0 + isl.x1) / 2, y }, 's');

  const sY = 4.6;
  p.against('sofa.3', 'left', X0, sY, inch(84), inch(37), { finish: 'fabric.canvas' });
  p.put('table.coffee', box(X0 + inch(37) + 0.42, sY - inch(24), X0 + inch(37) + 0.42 + inch(24), sY + inch(24)), 'e', { finish: 'wood.walnut' });
  p.put('chair.arm', box(2.5, sY - inch(17), 2.5 + inch(34), sY + inch(17)), 'w', { finish: 'fabric.leather' });
  p.put('rug.rect', box(X0 + 0.45, sY - 1.2, 3.0, sY + 1.2), 'e', { finish: 'fabric.wool' });
  p.at('plant.fiddle', { x: X0 + 0.4, y: 2.9 }, 's');
  p.open('window.casement', { x: p.cx0, y: sY }, { width: inch(36), height: inch(48) });
  p.open('window.casement', { x: p.cx0, y: 1.7 }, { width: inch(30), height: inch(48) });
  p.open('window.grid', { x: 1.3, y: p.cy1 }, { width: inch(48), height: inch(72), sill: 0.457 });
  p.open('door.entry', { x: 3.0, y: p.cy1 }, { into: { x: 3.0, y: 6.5 }, hingeNear: { x: 2.5, y: p.cy1 } });
  p.open('window.grid', { x: 4.9, y: p.cy1 }, { width: inch(48), height: inch(72), sill: 0.457 });

  // ---- upstairs
  const L = { level: 1 };
  const yh = 2.2, xr = 4.05, ybr = 4.65;
  p.wall({ x: sx0 - H, y: p.cy0 }, { x: sx0 - H, y: Y0 + SW + H }, { level: 1, height: 0.91 });
  p.wall({ x: sx0 - H, y: Y0 + SW + H }, { x: sx1, y: Y0 + SW + H }, { level: 1, height: 0.91 });
  p.wall({ x: p.cx0, y: yh }, { x: p.cx1, y: yh }, L);
  p.wall({ x: xr, y: yh }, { x: xr, y: p.cy1 }, L);
  p.wall({ x: xr, y: ybr }, { x: p.cx1, y: ybr }, L);
  const u0 = yh + H;

  // Bedroom.
  const bY = 4.9;
  p.put('bed.queen', box(X0, bY - inch(31.5), X0 + inch(86), bY + inch(31.5)), 'e', { ...L, finish: 'fabric.linen' });
  p.put('nightstand', box(X0, bY - inch(31.5) - inch(20), X0 + inch(16), bY - inch(31.5)), 'e', { ...L, finish: 'wood.walnut' });
  p.put('nightstand', box(X0, bY + inch(31.5), X0 + inch(16), bY + inch(31.5) + inch(20)), 'e', { ...L, finish: 'wood.walnut' });
  p.against('light.sconce', 'left', X0, bY - inch(41.5), inch(6), inch(8), { ...L, elev: 1.25, finish: 'metal.brass' });
  p.against('light.sconce', 'left', X0, bY + inch(41.5), inch(6), inch(8), { ...L, elev: 1.25, finish: 'metal.brass' });
  p.against('art.canvas', 'left', X0, bY, inch(48), inch(2), { ...L, elev: 1.35 });
  p.put('rug.rect', box(X0 + 1.0, bY - 1.2, X0 + 3.0, bY + 1.2), 'e', { ...L, finish: 'fabric.wool' });
  p.against('dresser', 'right', xr - H, 3.65, inch(60), inch(19), { ...L, finish: 'wood.walnut' });
  const dx = 3.0;
  p.against('desk', 'bottom', Y1, dx, inch(54), inch(27), { ...L, finish: 'wood.oak' });
  p.at('chair.office', { x: dx, y: Y1 - inch(27) - 0.25 }, 'n', L);
  p.at('light.table', { x: dx + 0.5, y: Y1 - inch(7) }, 'n', { ...L, elev: inch(30) });
  p.open('window.picture', { x: dx, y: p.cy1 }, { ...L, width: inch(48), height: inch(30), sill: 1.45 });
  p.open('window.casement', { x: 1.2, y: p.cy1 }, { ...L, width: inch(30), height: inch(48) });
  p.open('window.casement', { x: p.cx0, y: 3.0 }, { ...L, width: inch(30), height: inch(48) });
  p.open('door.single', { x: 1.0, y: yh }, { ...L, into: { x: 1.0, y: 3 }, hingeNear: { x: 0.5, y: yh } });
  p.at('fan.ceiling', { x: 2.1, y: bY }, 's', L);

  // Bath: tub across the front of it, toilet and vanity on the side walls.
  p.put('bath.tub', box(X1 - inch(60), ybr - H - inch(30), X1, ybr - H), 'n', L);
  const t2 = u0 + 0.7;
  p.put('bath.toilet', box(X1 - inch(28), t2 - inch(9.5), X1, t2 + inch(9.5)), 'w', L);
  p.against('bath.vanity', 'left', xr + H, 3.2, inch(30), inch(22), { ...L, finish: 'cabinet.shaker.navy' });
  p.against('bath.mirror', 'left', xr + H, 3.2, inch(24), inch(1), { ...L, elev: 1.15 });
  p.open('door.pocket', { x: 4.8, y: yh }, L);
  p.open('window.awning', { x: p.cx1, y: 3.45 }, { ...L, width: inch(24), height: inch(20), sill: 1.5 });

  // Dressing room.
  p.against('storage.closet', 'right', X1, 5.33, inch(48), inch(24), { ...L, finish: 'wood.oak' });
  p.against('storage.shelving', 'right', X1, 6.66, inch(36), inch(18), { ...L, finish: 'wood.oak' });
  p.against('mirror.round', 'left', xr + H, 5.2, inch(30), inch(1), { ...L, elev: 1.2 });
  p.open('door.single', { x: xr, y: 6.0 }, { ...L, width: inch(30), into: { x: 4.5, y: 6.0 }, hingeNear: { x: xr, y: 6.4 } });
  p.open('window.awning', { x: 5.0, y: p.cy1 }, { ...L, width: inch(30), height: inch(20), sill: 1.5 });
  // Hall: a bench at the top of the stair.
  p.at('bench.slatted', { x: 2.8, y: 1.62 }, 'n', { ...L, finish: 'wood.oak' });

  p.room('Living + kitchen', 'living', { x: 2.5, y: 3.0 }, { floor: 'floor.walnut' });
  p.room('Powder', 'bath', { x: 5.7, y: 1.2 }, { floor: 'floor.hex' });
  p.room('Hall', 'hall', { x: 3.0, y: 1.9 }, { level: 1, floor: 'floor.walnut' });
  p.room('Bedroom', 'bedroom', { x: 1.6, y: 2.9 }, { level: 1, floor: 'floor.walnut' });
  p.room('Bath', 'bath', { x: 5.3, y: 3.5 }, { level: 1, floor: 'floor.hex' });
  p.room('Dressing room', 'closet', { x: 5.0, y: 5.5 }, { level: 1, floor: 'floor.walnut' });
  p.finishes({
    exterior: 'ext.bnb.charcoal', roof: 'roof.seam.charcoal', trim: 'trim.cedar', defaultFloor: 'floor.walnut', defaultWall: 'wall.paint.white',
    bathTile: 'tile.marble.herringbone', backsplash: 'tile.zellige.white', cabinets: 'cabinet.shaker.navy', counters: 'counter.soapstone',
  });
  return p.done();
}

// ------------------------------------------------------------------ 7. Pittsburgh brick back-house (20 x 24 ft)
// Red brick and slate, gable to the alley like the city's old back-houses: bedroom and bath at the back, a parlour
// and kitchen at the front with tall double-hung windows.
export function pittsburghBrick(): DesignDoc {
  const p = new Plan('pgh', 'Pittsburgh brick back-house', ft(20), ft(24), { roof: { form: 'gable', pitchDeg: 40, ridgeAxis: 'y', overhang: 0.2 } });
  const { X0, Y0, X1 } = p;
  const yb = 3.6, xb = 3.65;
  p.wall({ x: p.cx0, y: yb }, { x: p.cx1, y: yb });
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  const bx0 = xb + H, fy0 = yb + H;

  // Bath with tub and the laundry.
  p.put('bath.tub', box(X1 - inch(60), Y0, X1, Y0 + inch(30)), 's');
  p.put('laundry.stack', box(bx0, Y0, bx0 + inch(27), Y0 + inch(32)), 's');
  const tY = 1.85;
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.against('bath.vanity', 'right', X1, 2.65, inch(30), inch(22), { finish: 'cabinet.shaker.navy' });
  p.against('bath.mirror', 'right', X1, 2.65, inch(24), inch(1), { elev: 1.15 });
  p.against('storage.shelving', 'left', bx0, 2.6, inch(36), inch(16), { finish: 'wood.walnut' });
  p.open('door.pocket', { x: 4.4, y: yb });
  p.open('window.awning', { x: p.cx1, y: 1.25 }, { width: inch(24), height: inch(20), sill: 1.5 });

  // Bedroom.
  const bY = 1.85;
  p.put('bed.queen', box(X0, bY - inch(31.5), X0 + inch(86), bY + inch(31.5)), 'e', { finish: 'fabric.linen' });
  p.put('nightstand', box(X0, bY - inch(31.5) - inch(20), X0 + inch(16), bY - inch(31.5)), 'e', { finish: 'wood.walnut' });
  p.put('nightstand', box(X0, bY + inch(31.5), X0 + inch(16), bY + inch(31.5) + inch(20)), 'e', { finish: 'wood.walnut' });
  p.at('light.table', { x: X0 + 0.2, y: bY - inch(31.5) - 0.25 }, 's', { elev: inch(24) });
  p.at('light.table', { x: X0 + 0.2, y: bY + inch(31.5) + 0.25 }, 's', { elev: inch(24) });
  p.against('wardrobe', 'right', xb - H, 0.91, inch(48), inch(24), { finish: 'wood.walnut' });
  p.put('rug.rect', box(X0 + 1.0, bY - 1.2, X0 + 2.9, bY + 1.2), 'e', { finish: 'fabric.wool' });
  p.open('window.awning', { x: p.cx0, y: bY }, { width: inch(48), height: inch(20), sill: 1.5 });
  p.open('window.casement', { x: 1.4, y: p.cy0 }, { width: inch(30), height: inch(48) });
  p.open('door.single', { x: 3.0, y: yb }, { into: { x: 3.0, y: 3 }, hingeNear: { x: 3.4, y: yb } });
  p.at('light.flush', { x: 2.0, y: bY }, 's');

  // Kitchen on the side wall.
  const k = p.run('right', X1, fy0, [
    { type: 'kitchen.fridge' }, { type: 'kitchen.range' }, { type: 'kitchen.drawers', w: inch(12) }, { type: 'kitchen.sink' }, { type: 'kitchen.dishwasher' },
  ]);
  p.against('kitchen.hood', 'right', X1, k[1], inch(30), inch(20));
  p.open('window.doublehung', { x: p.cx1, y: k[3] }, { width: inch(30), height: inch(42), sill: 1.22 });

  // Dining.
  const dt = { x: 2.1, y: 4.55 };
  p.at('table.round', dt, 's', { finish: 'wood.walnut' });
  p.at('chair.dining', { x: dt.x - 0.78, y: dt.y }, 'e', { finish: 'wood.black' });
  p.at('chair.dining', { x: dt.x + 0.78, y: dt.y }, 'w', { finish: 'wood.black' });
  p.at('chair.dining', { x: dt.x, y: dt.y + 0.78 }, 'n', { finish: 'wood.black' });
  p.at('light.lantern', dt, 's');

  // Parlour.
  const sY = 6.3;
  p.against('sofa.loveseat', 'left', X0, sY, inch(62), inch(36), { finish: 'fabric.velvet' });
  p.put('table.coffee', box(X0 + inch(36) + 0.42, sY - inch(24), X0 + inch(36) + 0.42 + inch(24), sY + inch(24)), 'e', { finish: 'wood.walnut' });
  p.put('chair.arm', box(2.55, sY - inch(17), 2.55 + inch(34), sY + inch(17)), 'w', { finish: 'fabric.leather' });
  p.put('rug.rect', box(X0 + 0.45, sY - 0.95, 3.0, sY + 0.85), 'e', { finish: 'fabric.wool' });
  p.at('plant.fiddle', { x: 3.75, y: 5.4 }, 's');
  p.open('window.casement', { x: p.cx0, y: sY }, { width: inch(30), height: inch(48) });
  p.open('window.doublehung', { x: 1.6, y: p.cy1 }, { width: inch(36), height: inch(66) });
  p.open('window.doublehung', { x: 3.0, y: p.cy1 }, { width: inch(36), height: inch(66) });
  p.open('door.entry', { x: 4.3, y: p.cy1 }, { into: { x: 4.3, y: 6.5 }, hingeNear: { x: 4.8, y: p.cy1 } });

  p.room('Bedroom', 'bedroom', { x: 1.5, y: 3.25 }, { floor: 'floor.oak' });
  p.room('Bath', 'bath', { x: 4.8, y: 1.5 }, { floor: 'floor.hex' });
  p.room('Parlour + kitchen', 'living', { x: 2.5, y: 5.5 }, { floor: 'floor.oak' });
  p.finishes({
    exterior: 'ext.brick.red', roof: 'roof.slate', trim: 'trim.charcoal', defaultFloor: 'floor.oak', defaultWall: 'wall.paint.mushroom',
    bathTile: 'tile.subway.white', backsplash: 'tile.subway.white', cabinets: 'cabinet.shaker.navy', counters: 'counter.soapstone',
  });
  return p.done();
}

// ------------------------------------------------------------------ 8. Micro (14 x 20 ft)
// The smallest cottage the checks pass: kitchenette, a full bed, a bistro table and a shower bath.
export function micro(): DesignDoc {
  const p = new Plan('micro', 'Micro cottage', ft(14), ft(20), { roof: { form: 'shed', pitchDeg: 14, ridgeAxis: 'x', overhang: 0.35 } });
  const { X0, Y0, X1 } = p;
  const xb = 2.4, yb = 2.05;
  p.wall({ x: xb, y: p.cy0 }, { x: xb, y: yb });
  p.wall({ x: xb, y: yb }, { x: p.cx1, y: yb });
  const bx0 = xb + H;

  p.put('bath.shower', box(bx0, Y0, bx0 + inch(36), Y0 + inch(36)), 's', { finish: 'metal.black' });
  p.put('bath.vanity', box(bx0 + inch(36), Y0, X1, Y0 + inch(22)), 's', { finish: 'cabinet.slab.oak' });
  p.against('bath.mirror', 'top', Y0, (bx0 + inch(36) + X1) / 2, inch(22), inch(1), { elev: 1.15 });
  const tY = 1.5;
  p.put('bath.toilet', box(X1 - inch(28), tY - inch(9.5), X1, tY + inch(9.5)), 'w');
  p.open('door.pocket', { x: xb, y: 1.5 });
  p.open('window.awning', { x: p.cx1, y: 1.0 }, { width: inch(24), height: inch(20), sill: 1.5 });

  const k = p.run('top', Y0, X0, [
    { type: 'kitchen.fridge24' }, { type: 'kitchen.sink', finish: 'cabinet.slab.oak' }, { type: 'kitchen.range', w: inch(24) },
  ]);
  p.against('kitchen.hood', 'top', Y0, k[2], inch(24), inch(20), { finish: 'metal.black' });
  p.open('window.casement', { x: k[1], y: p.cy0 }, { width: inch(30), height: inch(36), sill: 1.22 });

  const bY = 3.31;
  p.put('bed.full', box(X0, bY - inch(28), X0 + inch(81), bY + inch(28)), 'e', { finish: 'fabric.linen' });
  p.put('nightstand', box(X0, bY - inch(28) - inch(20), X0 + inch(16), bY - inch(28)), 'e', { finish: 'wood.oak' });
  p.against('light.sconce', 'left', X0, bY - inch(38), inch(6), inch(8), { elev: 1.25, finish: 'metal.brass' });
  p.against('art.canvas', 'left', X0, bY, inch(48), inch(2), { elev: 1.3 });

  const bt = { x: 2.95, y: 2.75 };
  p.at('table.bistro', bt, 's', { finish: 'wood.oak' });
  p.at('chair.dining', { x: bt.x - 0.42, y: bt.y }, 'e', { finish: 'wood.oak' });
  p.at('chair.dining', { x: bt.x + 0.42, y: bt.y }, 'w', { finish: 'wood.oak' });
  p.at('light.lantern', bt, 's');

  const sY = 4.5;
  p.against('sofa.loveseat', 'right', X1, sY, inch(62), inch(36), { finish: 'fabric.boucle' });
  p.at('table.side', { x: 2.75, y: sY }, 's', { finish: 'wood.oak' });
  p.put('rug.round', box(2.0, sY - 0.8, 3.6, sY + 0.8), 's', { finish: 'fabric.wool' });
  p.at('plant.cone', { x: X0 + 0.27, y: 4.3 }, 's');
  p.open('window.casement', { x: p.cx1, y: sY }, { width: inch(36), height: inch(48) });
  p.open('window.casement', { x: p.cx0, y: 5.0 }, { width: inch(30), height: inch(48) });
  p.open('window.grid', { x: 1.0, y: p.cy1 }, { width: inch(36), height: inch(72), sill: 0.457 });
  p.open('door.entry', { x: 2.6, y: p.cy1 }, { into: { x: 2.6, y: 5.5 }, hingeNear: { x: 2.1, y: p.cy1 } });

  p.room('Studio', 'studio', { x: 1.2, y: 4.7 }, { floor: 'floor.maple' });
  p.room('Bath', 'bath', { x: 2.9, y: 1.5 }, { floor: 'floor.hex' });
  p.finishes({
    exterior: 'ext.lap.sage', roof: 'roof.seam.galvalume', trim: 'trim.white', defaultFloor: 'floor.maple', defaultWall: 'wall.paint.white',
    bathTile: 'tile.zellige.white', backsplash: 'tile.zellige.green', cabinets: 'cabinet.slab.oak', counters: 'counter.quartz',
  });
  return p.done();
}

export interface SampleBuild {
  id: string;
  build: () => DesignDoc;
  /** Run the checks with the accessible-unit rules. */
  accessible?: boolean;
}

export const BUILDS: SampleBuild[] = [
  { id: 'garden-studio', build: gardenStudio },
  { id: 'grandparent-suite', build: grandparentSuite, accessible: true },
  { id: 'two-bed-rental', build: twoBedRental },
  { id: 'office-guest', build: officeGuest },
  { id: 'loft-cottage', build: loftCottage },
  { id: 'carriage-house', build: carriageHouse },
  { id: 'pittsburgh-brick', build: pittsburghBrick },
  { id: 'micro', build: micro },
];
