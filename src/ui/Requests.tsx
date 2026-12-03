import type { Game, Voyage } from '../data/schema';
import { nodeName } from '../atlas';
import { useGame } from './game';
import { fmtMass } from '../format';
import { NodeLink, stockText } from './NodeLink';
import { href } from './route';

// Requests: what places in the world are asking for. A list; click one to see what it needs, what has
// arrived, what fulfilling it does, and which voyages deliver to it.

type Request = NonNullable<Game['snapshot']['requests']>[number];

const pretty = (id: string) => id.replace(/_/g, ' ');
const isCrew = (g: Game, k: string) => g.catalog.cargo_types.find(c => c.id === k)?.class === 'crew';
const qty = (g: Game, k: string, q: number) => (isCrew(g, k) ? `${Math.round(q)} crew` : stockText(g, k, q));
/** An amount in a table whose row already names the cargo. */
const amt = (g: Game, k: string, q: number) => (isCrew(g, k) ? `${Math.round(q)}` : fmtMass(q));
const cargoName = (_g: Game, k: string) => pretty(k);

/** Share delivered, counting each need equally (people by head, cargo by tonne would let tonnes swamp heads). */
const progress = (r: Request) => {
  const k = Object.keys(r.needs);
  return k.length ? k.reduce((a, c) => a + Math.min(1, (r.delivered[c] ?? 0) / r.needs[c]), 0) / k.length : 1;
};

const deliverers = (voyages: Voyage[], id: string) => voyages.flatMap((v, i) => {
  const phases = [...(v.setup?.phases ?? []), ...v.legs.flatMap(l => l.phases ?? [])];
  const ops = phases.flatMap(p => (p.type === 'stay' ? p.ops ?? [] : [])).filter(o => o.op === 'deliver' && o.request === id);
  return ops.length ? [{ v, i, ops }] : [];
});

export function Requests({ route, voyages, onOpenVoyage }: { route: string[]; voyages: Voyage[]; onOpenVoyage: (i: number) => void }) {
  const g = useGame();
  const all = g.snapshot.requests ?? [];
  const r = route[0] ? all.find(x => x.id === route[0]) : undefined;
  if (route[0] && !r) return <><p className="crumbs"><a href={href('requests')}>Requests</a> › <strong>{route[0]}</strong></p><p className="muted">No such request.</p></>;
  if (!r) return <>
    <p className="crumbs"><strong>Requests</strong></p>
    {all.length === 0 ? <p className="muted">Nobody is asking for anything.</p> :
      <ul className="atlas-list">{all.map(x => <li key={x.id}>
        <a href={href('requests', x.id)} className="atlas-name">{x.note ?? pretty(x.id)}</a>
        <span className="muted"> · {nodeName(g.world, x.node)} · {x.status} · {Math.round(progress(x) * 100)}% delivered</span>
        {x.reward && <div>{x.reward}</div>}
        <div className="muted">{Object.entries(x.needs).map(([k, q]) => qty(g, k, q)).join(', ')}</div>
      </li>)}</ul>}
  </>;

  // Who asks: a structure, or a mover (a station or installation in space).
  const fromMover = r.from ? g.snapshot.movers.find(m => m.id === r.from) : undefined;
  const fromStructure = r.from ? g.world.structures.find(s => s.id === r.from) : undefined;
  const from = fromStructure ? { id: fromStructure.id, what: pretty(fromStructure.type) } : fromMover ? { id: fromMover.id, what: (g.catalog.mover_classes.find(c => c.id === fromMover.class)?.name ?? pretty(fromMover.class)).toLowerCase() } : undefined;
  const builds = r.on_fulfil?.build ? g.catalog.facility_types.find(f => f.id === r.on_fulfil!.build) : undefined;
  const by = deliverers(voyages, r.id);
  return <>
    <p className="crumbs"><a href={href('requests')}>Requests</a> › <strong>{r.note ?? pretty(r.id)}</strong></p>
    <p>At <strong><NodeLink id={r.node} /></strong>{from && <>, from the {from.what} <span className="muted">({from.id})</span></>} · <span className="chip">{r.status}</span></p>
    <table className="breakdown request-needs">
      <thead><tr><th>Needs</th><th>Asked</th><th>Delivered</th><th>Still to come</th></tr></thead>
      <tbody>{Object.entries(r.needs).map(([k, q]) => {
        const got = r.delivered[k] ?? 0;
        const left = Math.max(0, q - got);
        return <tr key={k}><td>{cargoName(g, k)}</td><td>{amt(g, k, q)}</td><td>{got > 0 ? amt(g, k, got) : <span className="muted">—</span>}</td><td>{left > 0 ? amt(g, k, left) : <span className="good">done</span>}</td></tr>;
      })}</tbody>
    </table>
    {r.reward && <p><strong>Reward:</strong> {r.reward}</p>}
    {r.on_fulfil?.build && <p>When fulfilled: builds {builds ? <>a {pretty(builds.kind)}, <strong>{pretty(builds.id)}</strong>{builds.crew ? <span className="muted"> · crew {builds.crew}</span> : null}{builds.outputs && Object.keys(builds.outputs).length > 0 && <span className="muted"> · makes {Object.entries(builds.outputs).map(([k, q]) => `${qty(g, k, q)}/d`).join(', ')}</span>}</> : pretty(r.on_fulfil.build)}.</p>}
    <h3>Voyages delivering to it</h3>
    {by.length === 0 ? <p className="muted">None yet. A voyage delivers with a deliver order naming this request at {nodeName(g.world, r.node)}.</p> :
      <ul className="atlas-list">{by.map(({ v, i, ops }) => <li key={v.id}>
        <a href={href('voyages')} onClick={() => onOpenVoyage(i)} className="atlas-name">{v.id}</a>
        <span className="muted"> · {v.status ?? 'draft'}{v.operation ? ` · ${v.operation}` : ''} · delivers {ops.map(o => (o.cargo ? (typeof o.qty === 'number' ? qty(g, o.cargo, o.qty) : `all its ${cargoName(g, o.cargo)}`) : 'its cargo')).join(', ')}</span>
      </li>)}</ul>}
  </>;
}
