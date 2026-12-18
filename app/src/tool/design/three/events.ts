// The pointer props every pickable part of the scene gets (Design3D makes them; Building/Things spread them).
import type { ThreeEvent } from '@react-three/fiber';
import type { Id } from '../model';

export type HitKind = 'item' | 'opening' | 'wall' | 'floor' | 'roof';

export interface EvProps {
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
  onDoubleClick?: (e: ThreeEvent<MouseEvent>) => void;
  onPointerOver?: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOut?: (e: ThreeEvent<PointerEvent>) => void;
}

export type EventFor = (kind: HitKind, id: Id | null) => EvProps;

/** No pointer handling (thumbnails, exports). */
export const noEvents: EventFor = () => ({});
