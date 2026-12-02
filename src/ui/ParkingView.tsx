import { useEffect } from 'react';
import type { ParkSummary } from '../data/stations';
import { ownerOf, PLAYER } from '../data/schema';
import { fmtMass } from '../format';
import { useGame } from './game';
import { NodeLink, stockText } from './NodeLink';

// Parked movers: one line each, with what its park offers and what it has room for.
// A park lasts until a voyage takes the mover; there's no end date yet, so every one is "indefinite".

export function ParkingView({ parks, selected }: { parks: ParkSummary[]; selected?: string }) {
  const g = useGame();
  useEffect(() => {
    if (selected) document.querySelector(`[data-park="${selected}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [selected]);
  const carList = (ids: string[]) => {
    const by = new Map<string, number>();
    for (const id of ids) { const t = g.snapshot.cars.find(c => c.id === id)?.type ?? id; by.set(t, (by.get(t) ?? 0) + 1); }
    return [...by].map(([t, n]) => `${n > 1 ? `${n}× ` : ''}${t}`).join(', ');
  };
  const mover = (id: string) => g.snapshot.movers.find(m => m.id === id);
  return <>
    <h2>Parking <span className="muted">· {parks.length} parked</span></h2>
    <p className="muted">What each parked consist offers to voyages that stop by, and what room it has for them to leave. By default a park offers everything it holds and takes anything its cars can store; its orders in plans narrow that. A station's own cars are always open to its owner.</p>
    <table className="parking">
      <thead><tr><th>Mover</th><th>At</th><th>For</th><th>Offering</th><th>Accepting</th></tr></thead>
      <tbody>{parks.map(p => {
        const m = mover(p.mover);
        const offer = Object.entries(p.offering).map(([k, q]) => stockText(g, k, q));
        const room = Object.entries(p.accepting).map(([k, q]) => `${fmtMass(q)} ${p.acceptsOnly ? g.catalog.cargo_types.find(c => c.id === k)?.abbr ?? k : k}`);
        if (p.berths > 0) room.push(`${p.berths} berth${p.berths === 1 ? '' : 's'}`);
        return <tr key={p.mover} data-park={p.mover} className={p.mover === selected ? 'selected' : ''}>
          <td><strong>{p.mover}</strong> <span className="muted">{m?.class}{p.station ? ' · station' : ''}{m && ownerOf(m) !== PLAYER ? ` · ${ownerOf(m)}` : ''}</span></td>
          <td><NodeLink id={p.node} /></td>
          <td className="muted">indefinite</td>
          <td>{offer.length ? offer.join(', ') : <span className="muted">nothing</span>}
            {p.offeredCars.length > 0 && <div className="muted">cars: {carList(p.offeredCars)}</div>}
            {p.keptCars.length > 0 && <div className="muted">keeps: {carList(p.keptCars)}</div>}</td>
          <td>{room.length ? room.join(', ') : <span className="muted">nothing</span>}
            {p.acceptsOnly && <div className="muted">only what its orders list</div>}
            {p.allows.length > 0 && <div className="muted">others: {p.allows.join('; ')}</div>}</td>
        </tr>;
      })}</tbody>
    </table>
  </>;
}
