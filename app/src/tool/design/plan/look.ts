// Plan view looks: the blueprint drawing (one ink on white, contracts.ts BLUEPRINT) and a soft "photo" plan
// (warm paper, dark walls, floors tinted by their finish). Line weights are screen pixels (non-scaling strokes).
import { BLUEPRINT, type StyleMode } from '../contracts';

export interface PlanLook {
  mode: StyleMode;
  paper: string;
  ink: string;
  /** Solid exterior wall fill; interior walls use the hatch when `hatchWalls`, else `wallInt`. */
  wallExt: string;
  wallInt: string;
  hatchWalls: boolean;
  hatchInk: string;
  grid: string;
  gridMajor: string;
  itemFill: string;
  itemInk: string;
  accent: string;
  accentLine: string;
  glass: string;
  dim: string;
  text: string;
  textSoft: string;
  select: string;
  selectFill: string;
  guide: string;
  /** Line weights, px. */
  heavy: number;
  line: number;
  thin: number;
  roomFill: boolean;
  shadow: boolean;
}

export const LOOKS: Record<StyleMode, PlanLook> = {
  blueprint: {
    mode: 'blueprint',
    paper: BLUEPRINT.paper,
    ink: BLUEPRINT.ink,
    wallExt: BLUEPRINT.ink,
    wallInt: '#ffffff',
    hatchWalls: true,
    hatchInk: BLUEPRINT.ink,
    grid: 'rgba(43,58,158,0.07)',
    gridMajor: 'rgba(43,58,158,0.13)',
    itemFill: '#ffffff',
    itemInk: BLUEPRINT.ink,
    accent: BLUEPRINT.accent,
    accentLine: '#ffffff',
    glass: 'rgba(43,58,158,0.10)',
    dim: BLUEPRINT.ink,
    text: BLUEPRINT.ink,
    textSoft: 'rgba(43,58,158,0.72)',
    select: '#7c3aed',
    selectFill: 'rgba(124,58,237,0.08)',
    guide: '#e0457b',
    heavy: 1.6,
    line: 1.1,
    thin: 0.7,
    roomFill: false,
    shadow: false,
  },
  photo: {
    mode: 'photo',
    paper: '#f4f1ec',
    ink: '#3b3835',
    wallExt: '#34312e',
    wallInt: '#57534e',
    hatchWalls: false,
    hatchInk: '#57534e',
    grid: 'rgba(60,50,40,0.05)',
    gridMajor: 'rgba(60,50,40,0.09)',
    itemFill: '#fffdf9',
    itemInk: '#5b5650',
    accent: '#8da3b6',
    accentLine: '#f7f5f1',
    glass: 'rgba(150,190,210,0.35)',
    dim: '#6b645c',
    text: '#3b3835',
    textSoft: 'rgba(59,56,53,0.7)',
    select: '#7c3aed',
    selectFill: 'rgba(124,58,237,0.10)',
    guide: '#e0457b',
    heavy: 1.4,
    line: 1,
    thin: 0.6,
    roomFill: true,
    shadow: true,
  },
};

export const FONT = "'DM Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
