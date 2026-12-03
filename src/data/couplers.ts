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

/**
 * Extra-small couplers are "hardpoints" in anything a player reads. By the rules they are a coupler size,
 * built with the same technology and still locking what they hold into the structure, though at that size
 * the power and propellant hookups matter more; nobody but a pedant calls them couplers or counts them
 * among a mover's couplers. ("Socket" is kept for a colony's selectable slots.)
 */
export const sizeLabel = (size: string) => size === 'extra_small' ? 'hardpoint' : size.replace('_', '-');
// (An "aeroshell" coupler reads as such: "aeroshell coupler".)

/** "standard", or "standard-or-large" for a hybrid. */
export const slotName = (key: string) => key.split('|').map(sizeLabel).join('-or-');

/** What a car of this size goes on: "standard coupler", or "hardpoint". */
export const couplerWord = (size: string) => size === 'extra_small' ? 'hardpoint' : `${sizeLabel(size)} coupler`;

/** A mover's couplers in words, hardpoints apart: "4 standard, 1 small couplers and 4 hardpoints". */
export function couplerCounts(couplers: Record<string, number>): string {
  const real = Object.entries(couplers).filter(([k, n]) => n > 0 && k !== 'extra_small');
  const total = real.reduce((a, [, n]) => a + n, 0);
  const hardpoints = couplers.extra_small ?? 0;
  const parts: string[] = [];
  if (real.length) parts.push(`${real.map(([k, n]) => `${n} ${slotName(k)}`).join(', ')} coupler${total === 1 ? '' : 's'}`);
  if (hardpoints) parts.push(`${hardpoints} hardpoint${hardpoints === 1 ? '' : 's'}`);
  return parts.join(' and ') || 'no couplers';
}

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
