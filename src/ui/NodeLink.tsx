import { Fragment, useMemo, type ReactNode } from 'react';
import { nodeContents, nodeName, bodyName, KIND_WORDS, type NodeContents } from '../atlas';
import { fmtMass } from '../format';
import type { Game } from '../data/schema';
import { useGame } from './game';
import { ClickTip } from './Th';
import { atlasHref } from './route';

const pretty = (id: string) => id.replace(/_/g, ' ');

/** A stock amount: people by head, everything else by mass, with the cargo's short name. */
export function stockText(g: Game, cargo: string, qty: number | 'unlimited'): string {
  const ct = g.catalog.cargo_types.find(c => c.id === cargo);
  const name = ct?.abbr ?? pretty(cargo);
  if (qty === 'unlimited') return `${name}: unlimited`;
  return ct?.class === 'crew' ? `${Math.round(qty)} crew` : `${fmtMass(qty)} ${name}`;
}

/** A short summary of a node: where it is, what is built there, what is in store, what is parked. */
export function NodeSummary({ c }: { c: NodeContents }) {
  const g = useGame();
  const n = c.node;
  return <div className="node-summary">
    <div className="muted">{KIND_WORDS[n.kind] ?? pretty(n.kind)} · {bodyName(g.world, n.body)}</div>
    {c.structures.length > 0 && <div>{c.structures.map(s => pretty(s.type)).join(', ')}</div>}
    {c.stock.length > 0
      ? <ul>{c.stock.map(l => <li key={l.cargo}>{stockText(g, l.cargo, l.qty)}</li>)}</ul>
      : <div className="muted">{c.structures.length ? 'nothing in store' : 'no station: nothing can be stored here'}</div>}
    {(c.cars.length > 0 || c.movers.length > 0) && <div className="muted">{[c.cars.length && `${c.cars.length} idle car${c.cars.length > 1 ? 's' : ''}`, c.movers.length && `${c.movers.length} mover${c.movers.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</div>}
  </div>;
}

/** A node's name; click for its summary and a link into the Atlas. */
export function NodeLink({ id }: { id: string }) {
  const g = useGame();
  const c = nodeContents(g, id);
  if (!c) return <>{id}</>;
  return <ClickTip label={nodeName(g.world, id)}>
    <strong>{nodeName(g.world, id)}</strong>
    <NodeSummary c={c} />
    <a href={atlasHref('node', id)}>Open in the Atlas →</a>
  </ClickTip>;
}

/** Text with node ids turned into node links ("short of LH2 at callisto_l2" → "… at Callisto L2"). */
export function Linkify({ text }: { text: string }): ReactNode {
  const g = useGame();
  const re = useMemo(() => {
    const ids = g.world.nodes.map(n => n.id).sort((a, b) => b.length - a.length).map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return ids.length ? new RegExp(`\\b(${ids.join('|')})\\b`, 'g') : null;
  }, [g.world.nodes]);
  if (!re) return text;
  const parts = text.split(re);
  return <>{parts.map((p, i) => (i % 2 ? <NodeLink key={i} id={p} /> : <Fragment key={i}>{p}</Fragment>))}</>;
}
