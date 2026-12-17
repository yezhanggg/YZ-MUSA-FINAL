// Which pieces a room label keeps clear of: things standing on the floor. Rugs (the label may sit on one) and
// overhead pieces (wall cabinets, pendants: drawn dashed) do not count.
import type { Item } from '../model';
import { catalogItem } from './catalogLink';

export function blocksLabel(item: Item): boolean {
  const c = catalogItem(item.type);
  const words = `${item.type} ${c?.name ?? ''} ${(c?.tags ?? []).join(' ')}`.toLowerCase();
  if (/\brug\b|rug-|-rug|\bmat\b/.test(words)) return false;
  if (c?.mount === 'ceiling') return false;
  if (c?.mount === 'wall' && item.elev >= 1.0) return false;
  return item.elev < 1.2;
}
