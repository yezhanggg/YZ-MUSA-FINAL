// The building shell in the 3D view: walls (with real openings and the cut-away), room floors, floor slabs, the
// stair stand-in and the roof. Geometry is rebuilt only when what it depends on changes (a drag of a sofa touches
// none of it). Every mesh carries a MeshTag in userData.tag.
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { levelFaces } from '../geometry';
import { EXT_WALL, levelZ, type DesignDoc, type FinishId, type Id, type Room, type Vec2, type Wall } from '../model';
import { BLUEPRINT } from '../contracts';
import { roofMesh } from './roofMesh';
import { shellMat, type SceneCtx } from './shellMat';
import { slabGeometry, stairGeometry, stairItemHoles, stairPlan, type Rect } from './solids';
import { eaveOf, wallHeight, wallTop, type ViewSpec } from './sceneView';
import { exteriorCentre, outsideOf, wallGeometry, type WallEnds } from './wallMesh';
import type { EventFor } from './events';

const EDGE = new THREE.LineBasicMaterial({ color: BLUEPRINT.ink });
const noRaycast = () => {};

/** Fallback blueprint lines for one geometry (only when the style lane draws none). */
function Edges({ geo, deg = 30 }: { geo: THREE.BufferGeometry; deg?: number }) {
  const e = useMemo(() => new THREE.EdgesGeometry(geo, deg), [geo, deg]);
  useEffect(() => () => e.dispose(), [e]);
  return <lineSegments geometry={e} material={EDGE} raycast={noRaycast} userData={{ tag: { kind: 'helper' } }} />;
}

/** A geometry made from a signature string, disposed when the signature changes or on unmount. */
function useGeo<T extends THREE.BufferGeometry | null>(sig: string, make: () => T): T {
  const g = useMemo(make, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => g?.dispose(), [g]);
  return g;
}

interface Common {
  doc: DesignDoc;
  ctx: SceneCtx;
  edges: boolean;
  ev: EventFor;
}

function WallMesh({ doc, wall, ends, top, outSide, ctx, edges, ev }: Common & { wall: Wall; ends?: WallEnds; top: number; outSide: 1 | -1 | 0 }) {
  const openings = useMemo(() => doc.openings.filter((o) => o.wallId === wall.id), [doc.openings, wall.id]);
  const H = wallHeight(doc, wall);
  const sig = JSON.stringify([wall.a, wall.b, wall.thickness, ends, openings.map((o) => [o.t, o.width, o.height, o.sill]), H, top]);
  const geo = useGeo(sig, () => (ends ? wallGeometry({ wall, ends, openings, height: H, top, outSide }) : null));
  const fin = doc.finishes;
  const mats = useMemo(() => {
    const inner = (f?: FinishId) => shellMat(ctx, 'wallIn', f ?? fin.defaultWall);
    const outer = (f?: FinishId) => shellMat(ctx, 'wallOut', f ?? fin.exterior);
    return [
      outSide === 1 ? outer(wall.finish?.left) : inner(wall.finish?.left),
      outSide === -1 ? outer(wall.finish?.right) : inner(wall.finish?.right),
      shellMat(ctx, 'wallCap'),
      inner(),
    ];
  }, [ctx, outSide, wall.finish?.left, wall.finish?.right, fin.defaultWall, fin.exterior]);
  if (!geo) return null;
  return (
    <mesh
      geometry={geo}
      material={mats}
      name={`wall:${wall.id}`}
      userData={{ tag: { kind: 'wall', id: wall.id, exterior: wall.kind === 'exterior' }, cut: top < H - 1e-6 }}
      {...ev('wall', wall.id)}
    >
      {edges && <Edges geo={geo} />}
    </mesh>
  );
}

/** Floor polygon → flat geometry at y (three X = plan x, Z = plan y). */
function floorGeometry(poly: Vec2[], holes: Vec2[][], y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.y)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, -p.y))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  // UVs in metres, plan axes.
  const pos = g.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i);
    uv[i * 2 + 1] = pos.getZ(i);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

interface FloorPiece { key: string; poly: Vec2[]; holes: Vec2[][]; room: Room | null }

/** Floors of a level: one per closed wall loop (its room's finish), else the inside of the footprint. The stair
 * hole is taken out of the floor above the stair. */
/** Upper levels: closed areas with no room seed are open to below (a stair well, a loft's open side). */
function openAreas(pieces: FloorPiece[], level: number): FloorPiece[] {
  return level >= 1 && pieces.some((p) => p.room) ? pieces.filter((p) => !p.room) : [];
}

/** Holes in a level's structural slab: the stair stand-in's, placed stairs' below, and open-to-below areas. */
function slabHoles(doc: DesignDoc, level: number): Rect[] {
  if (level < 1) return [];
  const sp = level === 1 ? stairPlan(doc) : null;
  const open = openAreas(floorLoops(doc, level), level).map((p) => {
    const xs = p.poly.map((q) => q.x), ys = p.poly.map((q) => q.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  return [...(sp ? [sp.hole] : []), ...stairItemHoles(doc, level - 1), ...open];
}

function floorPieces(doc: DesignDoc, level: number): FloorPiece[] {
  let pieces = floorLoops(doc, level);
  const open = new Set(openAreas(pieces, level));
  if (open.size) pieces = pieces.filter((p) => !open.has(p));
  const sp = level === 1 ? stairPlan(doc) : null;
  const rects = [...(sp ? [sp.hole] : []), ...(level >= 1 ? stairItemHoles(doc, level - 1) : [])];
  for (const h of rects) {
    const hole = [{ x: h.x0, y: h.y0 }, { x: h.x0, y: h.y1 }, { x: h.x1, y: h.y1 }, { x: h.x1, y: h.y0 }];
    const c = { x: (h.x0 + h.x1) / 2, y: (h.y0 + h.y1) / 2 };
    // Only where the hole lies inside a piece (a stair under an open area needs none).
    pieces = pieces.map((p) => (inPoly(c, p.poly) && hole.every((q) => inPoly(q, p.poly)) ? { ...p, holes: [...p.holes, hole] } : p));
  }
  return pieces;
}

function inPoly(p: Vec2, poly: Vec2[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function floorLoops(doc: DesignDoc, level: number): FloorPiece[] {
  const rooms = doc.rooms.filter((r) => r.level === level);
  let faces: ReturnType<typeof levelFaces> = [];
  try {
    faces = levelFaces(doc, level);
  } catch {
    faces = [];
  }
  const out: FloorPiece[] = [];
  faces.forEach((f, i) => {
    if (f.inner.length < 3) return;
    const room = rooms.find((r) => inPoly(r.seed, f.poly) && !f.holes.some((h) => inPoly(r.seed, h))) ?? null;
    out.push({ key: `f${i}`, poly: f.inner, holes: f.innerHoles, room });
  });
  if (out.length) return out;
  const t = Math.max(EXT_WALL, ...doc.walls.filter((w) => w.level === level && w.kind === 'exterior').map((w) => w.thickness));
  const { w, d } = doc.footprint;
  return [{ key: 'fp', poly: [{ x: t, y: t }, { x: w - t, y: t }, { x: w - t, y: d - t }, { x: t, y: d - t }], holes: [], room: rooms[0] ?? null }];
}

function Floor({ piece, doc, ctx, edges, ev }: Common & { piece: FloorPiece }) {
  const sig = JSON.stringify([piece.poly, piece.holes]);
  const geo = useGeo(sig, () => floorGeometry(piece.poly, piece.holes, 0.003));
  const finish = piece.room?.floor ?? doc.finishes.defaultFloor;
  const mat = useMemo(() => shellMat(ctx, 'floor', finish), [ctx, finish]);
  const id = piece.room?.id;
  return (
    <mesh geometry={geo} material={mat} userData={{ tag: { kind: 'floor', id }, room: id }} {...ev('floor', id ?? null)}>
      {edges && <Edges geo={geo} />}
    </mesh>
  );
}

function Slab({ doc, level, hole, ctx, edges, ev }: Common & { level: number; hole: Rect[] }) {
  const { w, d } = doc.footprint;
  const ground = level === 0;
  const y0 = ground ? -0.25 : -doc.footprint.floorDepth;
  const geo = useGeo(JSON.stringify([w, d, y0, hole]), () => slabGeometry({ x0: 0, y0: 0, x1: w, y1: d }, y0, 0, hole));
  const mat = useMemo(() => (ground ? shellMat(ctx, 'slab', 'floor.concrete') : shellMat(ctx, 'wallOut', doc.finishes.exterior)), [ctx, ground, doc.finishes.exterior]);
  if (!geo) return null;
  // Its own ink group: a line where the walls stand on it.
  return (
    <mesh geometry={geo} material={mat} userData={{ tag: { kind: 'floor' }, inkGroup: `slab:${level}` }} {...ev('floor', null)}>
      {edges && <Edges geo={geo} />}
    </mesh>
  );
}

function Stairs({ doc, ctx, edges, ev }: Common) {
  const sp = useMemo(() => stairPlan(doc), [doc]);
  const geo = useGeo(JSON.stringify(sp), () => (sp ? stairGeometry(sp) : null));
  const mat = useMemo(() => shellMat(ctx, 'stair', doc.finishes.defaultFloor), [ctx, doc.finishes.defaultFloor]);
  if (!geo) return null;
  return (
    <mesh geometry={geo} material={mat} userData={{ tag: { kind: 'floor', part: 'wood' }, stairs: true }} {...ev('floor', null)}>
      {edges && <Edges geo={geo} />}
    </mesh>
  );
}

function Roof({ doc, ctx, edges, ev }: Common) {
  const fp = doc.footprint;
  const { eave, kneeFrom } = eaveOf(doc);
  const wallT = Math.max(EXT_WALL, ...doc.walls.filter((w) => w.kind === 'exterior').map((w) => w.thickness));
  const sig = JSON.stringify([fp.w, fp.d, fp.roof, eave, kneeFrom, wallT]);
  const r = useMemo(() => roofMesh({ w: fp.w, d: fp.d, ...fp.roof, eave, wallT, kneeFrom }), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    r.roof?.dispose();
    r.infill?.dispose();
  }, [r]);
  const mats = useMemo(() => [shellMat(ctx, 'roof', doc.finishes.roof), shellMat(ctx, 'roofUnder', doc.finishes.trim)], [ctx, doc.finishes.roof, doc.finishes.trim]);
  const wallMat = useMemo(() => shellMat(ctx, 'wallOut', doc.finishes.exterior), [ctx, doc.finishes.exterior]);
  return (
    <group name="roof">
      {r.roof && (
        <mesh geometry={r.roof} material={mats} userData={{ tag: { kind: 'roof' } }} {...ev('roof', null)}>
          {edges && <Edges geo={r.roof} />}
        </mesh>
      )}
      {r.infill && (
        <mesh geometry={r.infill} material={wallMat} userData={{ tag: { kind: 'wall', exterior: true } }} {...ev('roof', null)}>
          {edges && <Edges geo={r.infill} />}
        </mesh>
      )}
    </group>
  );
}

/** Walls, floors and slab of one level, placed at its height. */
function Level({ doc, level, spec, ends, ctx, edges, ev }: Common & { level: number; spec: ViewSpec; ends: Map<Id, WallEnds> }) {
  const centre = useMemo(() => exteriorCentre(doc, level), [doc, level]);
  const walls = doc.walls.filter((w) => w.level === level);
  const pieces = useMemo(() => floorPieces(doc, level), [doc.walls, doc.rooms, doc.footprint, doc.items, level]); // eslint-disable-line react-hooks/exhaustive-deps
  const holes = useMemo(() => slabHoles(doc, level), [doc.walls, doc.rooms, doc.footprint, doc.items, level]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group position-y={levelZ(doc, level)} name={`level:${level}`}>
      {walls.map((w) => (
        <WallMesh key={w.id} doc={doc} wall={w} ends={ends.get(w.id)} top={wallTop(doc, w, spec, centre)} outSide={outsideOf(w, centre)} ctx={ctx} edges={edges} ev={ev} />
      ))}
      {pieces.map((p) => (
        <Floor key={p.key} piece={p} doc={doc} ctx={ctx} edges={edges} ev={ev} />
      ))}
      <Slab doc={doc} level={level} hole={holes} ctx={ctx} edges={edges} ev={ev} />
      {level === 0 && <Stairs doc={doc} ctx={ctx} edges={edges} ev={ev} />}
    </group>
  );
}

export function Building({ doc, spec, ends, ctx, edges, ev }: Common & { spec: ViewSpec; ends: Map<Id, WallEnds> }) {
  return (
    <group name="building">
      {spec.levels.map((lv) => (
        <Level key={lv} doc={doc} level={lv} spec={spec} ends={ends} ctx={ctx} edges={edges} ev={ev} />
      ))}
      {spec.showRoof && <Roof doc={doc} ctx={ctx} edges={edges} ev={ev} />}
    </group>
  );
}
