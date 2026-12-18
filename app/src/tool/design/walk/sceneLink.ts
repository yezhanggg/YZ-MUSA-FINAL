// The walkthrough's link to the 3D view (three/Design3D.tsx, lane D3), read through a glob like three/lanes.ts does:
// if the file or its export is not there, the walk lane runs on its own (own camera, door models found by tag).
//
// What it uses: the 3D view's perspective camera (live while store.camera === 'walk'; driving it means leaving walk
// mode eases back to the drawing from where you stood), the door models by opening id, and invalidate().
import { createContext, useContext, type Context } from 'react';
import type * as THREE from 'three';
import type { Id } from '../model';

export interface SceneApi {
  camera(): THREE.PerspectiveCamera | null;
  openingObject(id: Id): THREE.Object3D | null;
  setControls?(on: boolean): void;
  invalidate(): void;
  root?(): THREE.Group | null;
}

const glob = import.meta.glob('../three/Design3D.tsx', { eager: true });
const fallback = createContext<SceneApi | null>(null);

/** The context object, looked up when first needed (not at import: the two modules may import each other). */
function ctx(): Context<SceneApi | null> {
  const mod = Object.values(glob)[0] as Record<string, unknown> | undefined;
  const c = mod?.Design3DContext as Context<SceneApi | null> | undefined;
  return c && typeof c === 'object' && 'Provider' in c ? c : fallback;
}

/** The 3D view's scene API when mounted inside <Design3D>, else null. */
export function useSceneApi(): SceneApi | null {
  const api = useContext(ctx());
  return api && typeof api.camera === 'function' ? api : null;
}
