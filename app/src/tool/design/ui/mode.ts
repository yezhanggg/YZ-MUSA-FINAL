// Which shell the studio shows. Simple (the default): the drawing fills the screen with a few cards over it, as
// the rest of the tool does (ui/SimpleStudio.tsx). Full: the drafting table with every tool (Studio.tsx). The
// choice is kept in this browser. Phones always get the full shell's own phone layout, which is already plain.
import { create } from 'zustand';

export type ShellMode = 'simple' | 'full';

/** Kept with the studio's other small settings (bh-design-ui:…), apart from the saved designs (bh-design:…). */
export const MODE_KEY = 'bh-design-ui:mode';

/** The mode a stored value stands for: only the word "full" asks for the full shell. */
export const modeOf = (stored: string | null | undefined): ShellMode => (stored === 'full' ? 'full' : 'simple');

function read(): ShellMode {
  try {
    return modeOf(window.localStorage.getItem(MODE_KEY));
  } catch {
    return 'simple'; // storage blocked: the default, for this visit
  }
}

interface ModeState {
  mode: ShellMode;
  set(mode: ShellMode): void;
}

export const useShellMode = create<ModeState>((set) => ({
  mode: typeof window === 'undefined' ? 'simple' : read(),
  set: (mode) => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage blocked: the choice lasts for this visit only */
    }
    set({ mode });
  },
}));
