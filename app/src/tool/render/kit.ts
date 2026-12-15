// The cottage kit made in Blender (app/public/render/cottage_kit.glb, notes in cottage_kit.json): window, door, door
// light, stoop, fascia and gutter parts, and the siding, standing-seam roof and concrete materials. Meshopt-packed;
// the decoder is bundled (three's examples), not fetched from a CDN. Loaded once per page. Never throws: a kit that
// does not load gives null and the cottage keeps its own plain parts.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export type KitPart = 'window_1x1' | 'door' | 'door_light' | 'stoop' | 'fascia_profile' | 'gutter_profile';
export type KitMaterial = 'siding' | 'roof_seam' | 'concrete' | 'trim_paint' | 'glass' | 'door_paint' | 'metal_dark' | 'lamp_glass';

export interface LoadedKit {
  /** Each part's parent node (identity transform; clone it, never its child mesh). */
  parts: Partial<Record<KitPart, THREE.Object3D>>;
  materials: Partial<Record<KitMaterial, THREE.MeshStandardMaterial>>;
}

export const KIT_URL = `${import.meta.env.BASE_URL}render/cottage_kit.glb`;

let pending: Promise<LoadedKit | null> | null = null;

export function loadKit(url = KIT_URL): Promise<LoadedKit | null> {
  if (pending) return pending;
  pending = (async () => {
    try {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(url);
      const kit: LoadedKit = { parts: {}, materials: {} };
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            const sm = m as THREE.MeshStandardMaterial;
            if (sm.isMeshStandardMaterial && sm.name && !kit.materials[sm.name as KitMaterial]) kit.materials[sm.name as KitMaterial] = sm;
          }
        }
      });
      for (const name of ['window_1x1', 'door', 'door_light', 'stoop', 'fascia_profile', 'gutter_profile'] as KitPart[]) {
        const node = gltf.scene.getObjectByName(name);
        if (node) {
          node.removeFromParent();
          kit.parts[name] = node;
        }
      }
      // Textures: crisp at grazing angles.
      for (const m of Object.values(kit.materials)) {
        for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
          if (!t) continue;
          t.anisotropy = 8;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
        }
      }
      // The lamp is off by day; glass reflects the sky.
      if (kit.materials.lamp_glass) kit.materials.lamp_glass.emissiveIntensity = 0.15;
      if (kit.materials.glass) kit.materials.glass.envMapIntensity = 1.4;
      return kit;
    } catch {
      pending = null;
      return null;
    }
  })();
  return pending;
}
