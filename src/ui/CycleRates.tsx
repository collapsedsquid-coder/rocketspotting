import type { WalkResult } from '../planner/walk';
import { fmtMass } from '../format';
import { useGame } from './game';
import { NodeLink, stockText } from './NodeLink';
import { days as fmtDays } from './time';
import { unlimitedAt } from '../data/hypothetical';

// A repeating voyage's steady state as rates: one cycle (a later run, from its prep stay back to the
// start) on full stock, so "if everything goes to plan". What each place supplies to it and receives
// from it, and the propellant it burns, per cycle and per day: what has to be produced to keep it
// running, and what it brings in to use.

export function CycleRates({ w }: { w: WalkResult }) {
  const g = useGame();
  const d = w.totals.days;
  if (!(d > 0)) return null;
  const perDay = (q: number) => `${fmtMass(q / d)}/d`;
  const line = (m: Record<string, number>) => Object.entries(m).filter(([, q]) => q > 1e-9);
  const cell = (m: Record<string, number>) => {
    const l = line(m);
    return l.length ? l.map(([k, q]) => <div key={k}>{stockText(g, k, q)} <span className="muted">· {perDay(q)}</span></div>) : <span className="muted">—</span>;
  };
  const places = Object.entries(w.ledger).filter(([, f]) => line(f.takes).length || line(f.gives).length);
  const abbr = (k: string) => g.catalog.cargo_types.find(c => c.id === k)?.abbr ?? k;
  return <details className="cycle-rates" open>
    <summary>Each cycle, if all goes to plan: <strong className="key-stat">{fmtDays(d)}</strong> from prep to return
      {Object.keys(w.totals.propUsedBy).length > 0 && <> · burns {Object.entries(w.totals.propUsedBy).map(([k, q]) => `${fmtMass(q)} ${abbr(k)}`).join(' + ')} <span className="muted">({Object.entries(w.totals.propUsedBy).map(([k, q]) => `${perDay(q)} ${abbr(k)}`).join(' + ')})</span></>}
    </summary>
    {places.length > 0 && <table className="breakdown cycle-table"><thead><tr><th>Place</th><th>Supplies to the voyage</th><th>Receives from it</th></tr></thead>
      <tbody>{places.map(([node, f]) => <tr key={node} className={unlimitedAt(g.world, node) ? 'hypo' : ''}>
        <td><NodeLink id={node} /></td><td>{cell(f.takes)}</td><td>{cell(f.gives)}</td>
      </tr>)}</tbody></table>}
  </details>;
}
