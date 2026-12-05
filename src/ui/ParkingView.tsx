import type { ParkSummary } from '../data/stations';
import { ownerOf, PLAYER } from '../data/schema';
import { fmtMass } from '../format';
import { sizeLabel } from '../data/couplers';
import { useGame } from './game';
import { NodeLink, stockText } from './NodeLink';
import { VoyageOperation } from './VoyageOperation';
import { href } from './route';
import { nodeName } from '../atlas';

/**
 * The Parked screen: every mover in no voyage, filterable by operation like the planner's voyages.
 * A park's orders, unlike a voyage's, can change at any time (it starts afresh every moment).
 */
export function ParkedScreen({ route, parks, operations, opFilter, setOpFilter, opDescription, onSaveOperation, onSaveDescription }: {
  route: string[]; parks: ParkSummary[]; operations: string[];
  opFilter?: string; setOpFilter: (op: string | undefined) => void; opDescription: (op: string) => string | undefined;
  onSaveOperation: (mover: string, op: string) => void; onSaveDescription: (op: string, d: string) => void;
}) {
  const g = useGame();
  const shown = parks.filter(p => opFilter === undefined || (p.operation ?? '') === opFilter);
  const pick = route[0] ? parks.find(p => p.mover === route[0]) : undefined;
  const m = pick && g.snapshot.movers.find(x => x.id === pick.mover);
  return <section className="split">
    <nav>
      <h2>Parked</h2>
      {operations.length > 0 && <label className="op-filter">Operation <select value={opFilter ?? '*'} onChange={e => setOpFilter(e.target.value === '*' ? undefined : e.target.value)}>
        <option value="*">all</option>
        {operations.map(o => <option key={o} value={o}>{o}</option>)}
        <option value="">none</option>
      </select></label>}
      <button className={!pick ? 'sel' : ''} onClick={() => { location.hash = href('parked'); }}>All <span className="muted">· {shown.length}</span></button>
      {shown.map(p => <button key={p.mover} className={p.mover === pick?.mover ? 'sel' : ''} onClick={() => { location.hash = href('parked', p.mover); }}>{p.mover}<span className="muted"> · {nodeName(g.world, p.node)}</span></button>)}
    </nav>
    <div className="walk">
      {pick ? <>
        <ParkingView parks={[pick]} single />
        <VoyageOperation operation={pick.operation} description={pick.operation ? opDescription(pick.operation) : undefined} known={operations}
          readOnly={!m || ownerOf(m) !== PLAYER} onSave={op => onSaveOperation(pick.mover, op)} onSaveDescription={d => pick.operation && onSaveDescription(pick.operation, d)} />
        {pick.notes && <p className="muted">{pick.notes}</p>}
      </> : route[0] ? <p className="bad">{route[0]} isn't parked.</p> : <ParkingView parks={shown} />}
    </div>
  </section>;
}

// Parked movers: one line each, with what its park offers and what it has room for.
// A park lasts until a voyage takes the mover; there's no end date yet, so every one is "indefinite".

export function ParkingView({ parks, single }: { parks: ParkSummary[]; single?: boolean }) {
  const g = useGame();
  const carList = (ids: string[]) => {
    const by = new Map<string, number>();
    for (const id of ids) { const t = g.snapshot.cars.find(c => c.id === id)?.type ?? id; by.set(t, (by.get(t) ?? 0) + 1); }
    return [...by].map(([t, n]) => `${n > 1 ? `${n}× ` : ''}${t}`).join(', ');
  };
  const mover = (id: string) => g.snapshot.movers.find(m => m.id === id);
  return <>
    <h2>{single && parks[0] ? <>{parks[0].mover} <span className="muted">· parked</span></> : <>Parking <span className="muted">· {parks.length} parked</span></>}</h2>
    <p className="muted">What each parked consist offers to voyages that stop by, and what room it has for them to leave. A park offers and takes only what its orders list, spelled out in full (the Planner starts them at everything, and you cancel what you don't want). A station's own cars are always open to its owner.</p>
    <table className="parking">
      <thead><tr><th>Mover</th><th>At</th><th>For</th><th>Offering</th><th>Accepting</th></tr></thead>
      <tbody>{parks.map(p => {
        const m = mover(p.mover);
        const offer = Object.entries(p.offering).map(([k, q]) => stockText(g, k, q));
        const room = Object.entries(p.accepting).map(([k, q]) => `${fmtMass(q)} ${p.acceptsOnly ? g.catalog.cargo_types.find(c => c.id === k)?.abbr ?? k : k}`);
        if (p.berths > 0) room.push(`${p.berths} berth${p.berths === 1 ? '' : 's'}`);
        const couplers = Object.entries(p.freeCouplers).map(([z, n]) => z === 'extra_small' ? `${n} hardpoint${n === 1 ? '' : 's'}` : `${n} ${sizeLabel(z)}`);
        return <tr key={p.mover}>
          <td>{single ? <strong>{p.mover}</strong> : <a href={href('parked', p.mover)}><strong>{p.mover}</strong></a>}{p.operation && !single && <> <span className="chip op-chip">{p.operation}</span></>} <span className="muted">{m?.class}{p.station ? ' · station' : ''}{m && ownerOf(m) !== PLAYER ? ` · ${ownerOf(m)}` : ''}</span></td>
          <td><NodeLink id={p.node} /></td>
          <td className="muted">indefinite</td>
          <td>{offer.length ? offer.join(', ') : <span className="muted">nothing</span>}
            {p.offeredCars.length > 0 && <div className="muted">cars: {carList(p.offeredCars)}</div>}
            {p.keptCars.length > 0 && <div className="muted">keeps: {carList(p.keptCars)}</div>}</td>
          <td>{room.length ? room.join(', ') : <span className="muted">nothing</span>}
            {couplers.length > 0 && <div className="muted">cars: {couplers.join(', ')} free{p.station ? ' for parking' : ''}{p.carTypesAccepted ? '' : ', but its orders accept none'}</div>}
            {p.acceptsOnly && <div className="muted">only {p.acceptsOnly.length ? p.acceptsOnly.map(k => g.catalog.cargo_types.find(c => c.id === k)?.abbr ?? k).join(', ') : 'nothing'}, by its orders</div>}
            {p.allows.length > 0 && <div className="muted">others: {p.allows.join('; ')}</div>}</td>
        </tr>;
      })}</tbody>
    </table>
  </>;
}
