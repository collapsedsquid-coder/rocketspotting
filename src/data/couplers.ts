import type { CouplerSize } from './schema';
import { COUPLER_SIZES, couplersOf } from './schema';

/** A kind of coupler on a mover: the sizes it takes (one, or two for a hybrid) and how many there are. */
export interface Slot { sizes: CouplerSize[]; n: number }

type HasCouplers = Parameters<typeof couplersOf>[0];

/** A mover's couplers as slots. */
export const slotsOf = (m: HasCouplers): Slot[] =>
  Object.entries(couplersOf(m)).map(([k, n]) => ({ sizes: k.split('|') as CouplerSize[], n }));

/** Whether any of these couplers takes a car of this size. */
export const accepts = (slots: Slot[], size: CouplerSize) => slots.some(s => s.n > 0 && s.sizes.includes(size));

/** "standard", or "standard-or-large" for a hybrid. */
export const slotName = (key: string) => key.split('|').map(k => k.replace('_', '-')).join('-or-');

/** Whether a coupler kind's name is valid: a size, or two sizes joined by "|". */
export const validSlotKey = (key: string) => { const p = key.split('|'); return p.length <= 3 && p.every(x => x in COUPLER_SIZES) && new Set(p).size === p.length; };

/**
 * Whether cars of these sizes can all be coupled to these couplers at once, each on one that takes
 * its size. Single-size couplers and hybrids together: a small matching, exact.
 */
export function canPlace(slots: Slot[], sizes: CouplerSize[]): boolean {
  const units: CouplerSize[][] = slots.flatMap(s => Array.from({ length: s.n }, () => s.sizes));
  if (sizes.length > units.length) return false;
  const owner: number[] = Array(units.length).fill(-1);
  const tryCar = (c: number, seen: boolean[]): boolean => {
    for (let u = 0; u < units.length; u++) {
      if (seen[u] || !units[u].includes(sizes[c])) continue;
      seen[u] = true;
      if (owner[u] < 0 || tryCar(owner[u], seen)) { owner[u] = c; return true; }
    }
    return false;
  };
  return sizes.every((_, c) => tryCar(c, Array(units.length).fill(false)));
}
