// React side of lanes.ts: the lane's module once it has loaded, and whether it is there at all.
import { useEffect, useState } from 'react';
import { loadLane, present, type LaneKey } from './lanes';

export type LaneState = 'loading' | 'ready' | 'absent';

export function useLane(k: LaneKey): { mod: Record<string, unknown> | null; state: LaneState } {
  const [got, setGot] = useState<{ k: LaneKey; mod: Record<string, unknown> | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadLane(k).then((mod) => alive && setGot({ k, mod }));
    return () => void (alive = false);
  }, [k]);
  if (!present(k)) return { mod: null, state: 'absent' };
  if (!got || got.k !== k) return { mod: null, state: 'loading' };
  return got.mod ? { mod: got.mod, state: 'ready' } : { mod: null, state: 'absent' };
}
