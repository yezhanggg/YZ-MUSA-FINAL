// How much of the 3D pane something covers on its left and right (the simple shell's two cards), in CSS pixels.
// The camera rig frames the cottage in the part left free and centres it there (CameraRig.tsx): the picture still
// runs edge to edge under the cards. Zero (the default) is the plain pane, as the full shell has it.
import { create } from 'zustand';

interface Insets {
  left: number;
  right: number;
  set(left: number, right: number): void;
}

const px = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

export const useViewInsets = create<Insets>((set) => ({
  left: 0,
  right: 0,
  set: (left, right) => set((s) => (s.left === px(left) && s.right === px(right) ? s : { left: px(left), right: px(right) })),
}));

/** The free part's width over the pane's height (the camera fit's aspect), never thinner than a sliver. */
export function freeAspect(width: number, height: number, left: number, right: number): number {
  const free = Math.max(Math.min(width, 160), width - px(left) - px(right));
  return free / Math.max(1, height);
}

/** How far right of the pane's middle the free part's middle is (px; negative: left). */
export const freeShift = (left: number, right: number) => (px(left) - px(right)) / 2;
