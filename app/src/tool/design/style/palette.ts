// The look in numbers: blueprint line settings and the photo-mode defaults for each Part when an item has no finish.
import type { Part } from '../contracts';
import { BLUEPRINT } from '../contracts';

export interface BlueprintLook {
  ink: string;
  paper: string;
  /** Outline width, CSS pixels (scaled by the pixel ratio and by the export scale). */
  lineWidth: number;
  /**
   * Creases sharper than this (degrees between neighbouring faces) get a line, fading in over ±7°. 45: box edges
   * do; the 15–36° facets of 10–24 sided cylinders and the small steps of the catalog's rounded edges do not, while a
   * rounded edge seen small (its whole turn within a pixel or two) still does.
   */
  creaseDeg: number;
  /** How much the faces turned from the light darken (0 = flat white, 0.1 = soft). */
  shade: number;
  /** Ink wash over selected / hovered items (0..1). */
  selectTint: number;
  hoverTint: number;
  /** Faint ink wash on glass. */
  glassTint: number;
  /** Floor hatch line strength (0..1 ink). */
  hatch: number;
}

export const BLUEPRINT_LOOK: BlueprintLook = {
  ink: BLUEPRINT.ink,
  paper: BLUEPRINT.paper,
  lineWidth: 1.35,
  creaseDeg: 45,
  shade: 0.07,
  selectTint: 0.16,
  hoverTint: 0.07,
  glassTint: 0.05,
  hatch: 0.3,
};

export interface PbrLook {
  color: string;
  roughness: number;
  metalness?: number;
  /** Warm glow (lamps, lantern paper), linear intensity. */
  emissive?: { color: string; intensity: number };
  /** See-through (glass, water). */
  opacity?: number;
  /** Procedural pattern when there is no finish. */
  pattern?: 'grain' | 'weave' | 'speckle' | 'leaf';
  /** Thin surfaces that should show both sides. */
  doubleSide?: boolean;
}

/** Photo mode: what each slot looks like with no finish set. Warm, slightly desaturated, real-world reflectances. */
export const PART_PBR: Record<Part, PbrLook> = {
  body: { color: '#ebe7df', roughness: 0.78 },
  accent: { color: '#33407f', roughness: 0.72, pattern: 'weave' },
  wood: { color: '#a98867', roughness: 0.58, pattern: 'grain' },
  fabric: { color: '#cdc5b8', roughness: 0.94, pattern: 'weave' },
  leather: { color: '#8b5434', roughness: 0.48 },
  metal: { color: '#3b3c3e', roughness: 0.42, metalness: 1 },
  chrome: { color: '#e6e7e9', roughness: 0.06, metalness: 1 },
  glass: { color: '#dfe9ec', roughness: 0.04, opacity: 0.22 },
  ceramic: { color: '#f5f3ef', roughness: 0.16 },
  stone: { color: '#d8d3ca', roughness: 0.46, pattern: 'speckle' },
  plant: { color: '#4f7a3c', roughness: 0.82, pattern: 'leaf', doubleSide: true },
  pot: { color: '#b8693f', roughness: 0.86 },
  light: { color: '#fff4e0', roughness: 0.5, emissive: { color: '#ffcf8f', intensity: 4.5 } },
  paper: { color: '#f4eee2', roughness: 0.9, emissive: { color: '#ffd9a6', intensity: 1.1 }, doubleSide: true },
  mattress: { color: '#f2f0ea', roughness: 0.95, pattern: 'weave' },
  water: { color: '#9cc6d8', roughness: 0.03, opacity: 0.45 },
};

/** Photo mode surfaces of the building when the doc has no finish for them. */
export const SHELL_PBR = {
  wallInside: { color: '#efebe4', roughness: 0.9 },
  wallOutside: { color: '#e9e5dd', roughness: 0.85, pattern: 'lap' as const, patternScale: 0.6 },
  floor: { color: '#b98c5e', roughness: 0.55, pattern: 'plank' as const, patternScale: 1.2 },
  ceiling: { color: '#f4f2ee', roughness: 0.95 },
  roof: { color: '#4a4b4d', roughness: 0.88, pattern: 'board' as const, patternScale: 0.4 },
  ground: { color: '#e6e3dd', roughness: 0.95 },
  trim: { color: '#f6f4ef', roughness: 0.6 },
};

/** Photo mode lights (sun azimuth from the front, +z, toward +x). Interior pendants and lamps are warm (about 2700 K). */
export const PHOTO_LIGHT = {
  sun: { color: '#fff3e2', intensity: 2.6, azimuthDeg: -35, elevationDeg: 50 },
  hemi: { sky: '#e4ecf4', ground: '#8a8274', intensity: 0.22 },
  env: 0.85,
  lamp: { color: '#ffc98a', intensity: 2.6, distance: 3.6, max: 8 },
  backdrop: '#e9e7e2',
  ao: { radius: 0.9, falloff: 0.6, intensity: 2.4 },
  /**
   * Eye-level interior cameras (walk, tour): the sky map lights rooms blue and the ceiling sees only dark ground, so
   * inside the shell the sky is turned down and a warm bounce (hemisphere: warm ceiling/walls above, oak floor
   * below) plus a ceiling fixture per room take over. Blended in over ~0.3 s as the camera crosses the walls.
   */
  interior: {
    env: 0.38,
    hemi: { sky: '#fff7ec', ground: '#d6c0a2', intensity: 1.15 },
    ambient: { color: '#fff1e0', intensity: 0.25 },
    fixture: { color: '#ffe0b8', intensity: 5, distance: 7, drop: 0.35, max: 8 },
    sun: 0.75,
  },
};
