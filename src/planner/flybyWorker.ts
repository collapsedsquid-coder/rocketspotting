// The flyby search, off the page's thread: each candidate sequence searched in turn, its result sent
// back as soon as it's found, so the list fills in while the rest are still being searched.

import type { Day, Id, World } from '../data/schema';
import { candidates, searchRoute, type FlybyRoute } from './flybys';

export interface FlybyRequest { id: number; world: World; from: Id; to: Id; earliest: Day }
export type FlybyReply =
  | { id: number; kind: 'start'; total: number }
  | { id: number; kind: 'found'; via: Id[]; route: FlybyRoute | null }
  | { id: number; kind: 'done' };

const ctx = self as unknown as { onmessage: ((e: MessageEvent<FlybyRequest>) => void) | null; postMessage: (m: FlybyReply) => void };

ctx.onmessage = e => {
  const { id, world, from, to, earliest } = e.data;
  const seqs = candidates(world, from, to);
  ctx.postMessage({ id, kind: 'start', total: seqs.length });
  for (const via of seqs) {
    let route: FlybyRoute | null = null;
    try { route = searchRoute(world, from, to, via, earliest); } catch { route = null; }
    ctx.postMessage({ id, kind: 'found', via, route });
  }
  ctx.postMessage({ id, kind: 'done' });
};
