// The studio shell takes Esc on the window before the plan sees it (design/ui/keys.ts). Before it steps back a level
// (tool → Select, deselect, close) it asks the plan views here: a handler returns true when it used the Esc (dropped
// a measurement in progress, cleared the kept measurements). Tiny on purpose: the shell imports it statically.
export const planEscape = new Set<() => boolean>();

/** Offer Esc to the mounted plan views; true when one of them used it. */
export function planTakesEscape(): boolean {
  for (const h of planEscape) if (h()) return true;
  return false;
}
