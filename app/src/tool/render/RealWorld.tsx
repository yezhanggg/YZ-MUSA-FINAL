// The real surroundings: Google Photorealistic 3D Tiles (the street, the houses, the trees and the cars as Google
// photographed them from the air), set under the view's own cottage, lot line and measurements. Loaded only when the
// build has a key and the viewer turns it on (realFrame.ts).
//
// Google's mesh is earth-centred and measured from the ellipsoid; the view's ground is local and measured from the
// datum. One matrix turns the first into the second (ecefToScene), and once the tiles are in, the mesh is moved up or
// down until its ground meets the view's ground at the lot's open spots (groundShift).
//
// The mesh carries its own photographed light, so it is drawn unlit and dimmed toward dusk. A second, see-through
// copy of each tile takes the cottage's shadow.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { TilesAttributionOverlay, TilesPlugin, TilesRenderer } from '3d-tiles-renderer/r3f';
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin } from '3d-tiles-renderer/plugins';
import type { TilesRenderer as TilesImpl } from '3d-tiles-renderer/three';
import type { Frame, P2 } from './ground';
import { ecefToScene, groundShift, meshLight } from './realFrame';

const DRACO_URL = `${import.meta.env.BASE_URL}render/draco/`;
const DOWN = new THREE.Vector3(0, -1, 0);
/** The darkest the cottage's shadow gets on the mesh (the mesh has its own photographed shadows under it). */
const SHADOW = 0.42;

export interface RealWorldProps {
  apiKey: string;
  frame: Frame;
  /** The height above the ellipsoid (m) that the view's zero is first taken to be. */
  startHeight: number;
  /** Open spots on the lot (plan metres) where the mesh's ground is matched to the view's. */
  probes: P2[];
  groundAt: (x: number, y: number) => number;
  /** The light, 0 (night) to 1 (the default sun). */
  light: number;
  /** The mesh has been put on the ground (or could not be): how far it moved (m), or null. */
  onPlaced?: (shift: number | null) => void;
  /** Google gave nothing (a bad key, no billing, no network): the view goes back to its own ground. */
  onFail?: () => void;
}

export default function RealWorld({ apiKey, frame, startHeight, probes, groundAt, light, onPlaced, onFail }: RealWorldProps) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const wrap = useRef<THREE.Group>(null);
  const tiles = useRef<TilesImpl | null>(null);
  const shift = useRef(0);
  const loaded = useRef(0);
  const lightRef = useRef(light);
  lightRef.current = light;

  const base = useMemo(() => ecefToScene(frame.lon0, frame.lat0, startHeight), [frame, startHeight]);
  const place = useCallback(() => {
    const g = wrap.current;
    if (!g) return;
    g.matrix.copy(base);
    g.matrix.elements[13] += shift.current; // up, in the view's frame
    g.matrixWorldNeedsUpdate = true;
    g.updateMatrixWorld(true);
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [base, gl, invalidate]);
  useEffect(() => {
    shift.current = 0;
    place();
  }, [place]);

  const shadowMat = useMemo(() => new THREE.ShadowMaterial({ opacity: SHADOW, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), []);
  useEffect(() => () => shadowMat.dispose(), [shadowMat]);
  const draco = useMemo(() => new DRACOLoader().setDecoderPath(DRACO_URL), []);
  const gltfArgs = useMemo((): [{ dracoLoader: DRACOLoader }] => [{ dracoLoader: draco }], [draco]);
  const authArgs = useMemo((): [{ apiToken: string; autoRefreshToken: boolean }] => [{ apiToken: apiKey, autoRefreshToken: true }], [apiKey]);

  const tint = useCallback((root: THREE.Object3D) => {
    const k = meshLight(lightRef.current);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.bhShadow) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) (mat as THREE.MeshBasicMaterial).color?.setScalar(k);
    });
  }, []);

  // A new tile: dimmed for the light, and a see-through copy on top of it for the cottage's shadow.
  const onModel = useCallback(
    (e: { scene: THREE.Object3D }) => {
      loaded.current++;
      const meshes: THREE.Mesh[] = [];
      e.scene.traverse((o) => void ((o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh)));
      for (const m of meshes) {
        const s = new THREE.Mesh(m.geometry, shadowMat);
        s.userData.bhShadow = true;
        s.receiveShadow = true;
        s.raycast = () => {};
        s.renderOrder = 1;
        m.add(s);
      }
      tint(e.scene);
      invalidate();
    },
    [shadowMat, tint, invalidate],
  );

  // Nothing has come in and a load failed: the key or the network, not one bad tile.
  const onError = useCallback(() => void (loaded.current === 0 && onFail?.()), [onFail]);

  // The tiles in view are loaded: match the mesh's ground to the view's at the lot's open spots.
  const ray = useMemo(() => Object.assign(new THREE.Raycaster(), { firstHitOnly: true }), []);
  const onSettled = useCallback(() => {
    const t = tiles.current, g = wrap.current;
    if (!t || !g || !probes.length) return;
    g.updateMatrixWorld(true);
    const diffs: number[] = [];
    for (const [x, y] of probes) {
      ray.set(new THREE.Vector3(x, 4000, -y), DOWN);
      const hit = ray.intersectObject(t.group, true)[0];
      if (hit) diffs.push(groundAt(x, y) - hit.point.y);
    }
    const d = groundShift(diffs);
    if (d === null) return void onPlaced?.(null);
    if (Math.abs(d) >= 0.03) {
      shift.current += d;
      place();
    }
    onPlaced?.(shift.current);
  }, [probes, groundAt, ray, place, onPlaced]);

  useEffect(() => {
    tiles.current?.forEachLoadedModel((s) => tint(s));
    shadowMat.opacity = SHADOW * Math.min(1, Math.max(0, light));
    invalidate();
  }, [light, tint, shadowMat, invalidate]);

  return (
    <group ref={wrap} matrixAutoUpdate={false} name="real-world">
      <TilesRenderer ref={tiles} onLoadModel={onModel} onTilesLoadEnd={onSettled} onLoadError={onError}>
        <TilesPlugin plugin={GoogleCloudAuthPlugin} args={authArgs} />
        <TilesPlugin plugin={GLTFExtensionsPlugin} args={gltfArgs} />
        <TilesAttributionOverlay style={{ padding: '6px 10px', fontSize: 10, lineHeight: 1.3, textShadow: '0 0 3px rgba(0,0,0,0.8)' }} />
      </TilesRenderer>
    </group>
  );
}
