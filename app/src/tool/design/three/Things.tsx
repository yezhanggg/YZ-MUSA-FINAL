// Furniture, fixtures, doors and windows in the 3D view, built by the catalog (D5) with the style's materials, or a
// stand-in when the catalog has no piece for the id. A built object is kept until its type, size, finish, accent or
// the materials change, so moving or turning an item only moves its group. Every mesh is tagged with the doc id.
// Doors and windows in a cut-away wall are cut at the same height (a real geometry cut, clip.ts).
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { BuildCtx, CatalogItem, MeshTag } from '../contracts';
import { levelZ, type DesignDoc, type Id, type Item, type Opening, type Wall } from '../model';
import { addFallbackEdges } from './fallbackStyle';
import { fallbackItem, fallbackOpening } from './fallbackBuild';
import { catalogItem } from './lanes';
import { clipObjectBelow } from './clip';
import { itemCtx, type SceneCtx } from './shellMat';
import { exteriorCentre, openingItem, outsideOf } from './wallMesh';
import { wallTop, type ViewSpec } from './sceneView';
import type { EventFor } from './events';

/** Put the doc id (and kind) on every tag under `root`; untagged meshes get one. The root carries the item's tag. */
export function tagTree(root: THREE.Object3D, kind: 'item' | 'opening', id: Id) {
  root.traverse((o) => {
    const u = o.userData as { tag?: MeshTag; fallbackEdge?: boolean };
    if (u.fallbackEdge) return;
    if (u.tag) u.tag = { ...u.tag, kind: u.tag.kind === 'helper' ? 'helper' : kind, id };
    else if ((o as THREE.Mesh).isMesh || o === root) u.tag = { kind, id };
  });
}

/** Free a built object's geometries (materials belong to the style context and stay). */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh || (o as THREE.LineSegments).isLineSegments) m.geometry?.dispose();
  });
}

function build(item: Item, cat: CatalogItem | null, ctx: BuildCtx, stand: () => THREE.Object3D): THREE.Object3D {
  if (cat) {
    try {
      const o = cat.build(item, ctx);
      if (o) return o;
    } catch (e) {
      console.warn(`[design 3d] catalog build failed for ${item.type}`, e);
    }
  }
  return stand();
}

interface Common {
  doc: DesignDoc;
  ctx: SceneCtx;
  blueprint: boolean;
  edges: boolean;
  ev: EventFor;
}

function ItemNode({ item, doc, ctx, blueprint, edges, ev }: Common & { item: Item }) {
  const cat = catalogItem(item.type);
  const { w, d, h } = item.size;
  const obj = useMemo(() => {
    const c = itemCtx(ctx, item, blueprint);
    const o = build(item, cat, c, () => fallbackItem(item, c));
    tagTree(o, 'item', item.id);
    if (edges) addFallbackEdges(o);
    return o;
  }, [cat, ctx, blueprint, edges, item.type, w, d, h, item.finish, item.accent, item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => disposeTree(obj), [obj]);
  return (
    <group
      position={[item.pos.x, levelZ(doc, item.level) + item.elev, item.pos.y]}
      rotation-y={-item.rot}
      name={`item:${item.id}`}
      userData={{ tag: { kind: 'item', id: item.id } }}
      {...ev('item', item.id)}
    >
      <primitive object={obj} />
    </group>
  );
}

function OpeningNode({ o, wall, top, outSide, doc, ctx, edges, ev, onObject }: Common & { o: Opening; wall: Wall; top: number; outSide: 1 | -1 | 0; onObject?: (id: Id, obj: THREE.Object3D | null) => void }) {
  const cat = catalogItem(o.type);
  const it = openingItem(o, wall, outSide);
  // Cut height in the opening's own frame (its origin is at the sill); null = not cut.
  const cut = top < o.sill + o.height - 1e-3 ? top - o.sill : null;
  const hidden = cut !== null && cut <= 0.01;
  const obj = useMemo(() => {
    if (hidden) return null;
    const c = itemCtx(ctx, it, false);
    const g = build(it, cat, c, () => fallbackOpening(it, o.kind, c));
    if (cut !== null) clipObjectBelow(g, cut, true);
    tagTree(g, 'opening', o.id);
    if (edges) addFallbackEdges(g);
    return g;
  }, [cat, ctx, edges, hidden, cut, o.type, o.kind, o.width, o.height, o.sill, wall.thickness, outSide, o.swingLeft, o.hinge, o.id, it.rot]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!obj) return;
    onObject?.(o.id, obj);
    return () => {
      onObject?.(o.id, null);
      disposeTree(obj);
    };
  }, [obj, o.id, onObject]);
  if (!obj) return null;
  return (
    <group
      position={[it.pos.x, levelZ(doc, wall.level) + o.sill, it.pos.y]}
      rotation-y={-it.rot}
      name={`opening:${o.id}`}
      userData={{ tag: { kind: 'opening', id: o.id } }}
      {...ev('opening', o.id)}
    >
      <primitive object={obj} />
    </group>
  );
}

export function Things({ doc, spec, ctx, blueprint, edges, ev, onOpening }: Common & { spec: ViewSpec; onOpening?: (id: Id, obj: THREE.Object3D | null) => void }) {
  const levels = new Set(spec.levels);
  const walls = new Map(doc.walls.map((w) => [w.id, w] as const));
  const centres = new Map(spec.levels.map((lv) => [lv, exteriorCentre(doc, lv)] as const));
  return (
    <group name="things">
      {doc.items
        .filter((i) => levels.has(i.level))
        .map((i) => (
          <ItemNode key={i.id} item={i} doc={doc} ctx={ctx} blueprint={blueprint} edges={edges} ev={ev} />
        ))}
      {doc.openings.map((o) => {
        const w = walls.get(o.wallId);
        if (!w || !levels.has(w.level)) return null;
        const c = centres.get(w.level)!;
        return (
          <OpeningNode key={o.id} o={o} wall={w} top={wallTop(doc, w, spec, c)} outSide={outsideOf(w, c)} doc={doc} ctx={ctx} blueprint={blueprint} edges={edges} ev={ev} onObject={onOpening} />
        );
      })}
    </group>
  );
}
