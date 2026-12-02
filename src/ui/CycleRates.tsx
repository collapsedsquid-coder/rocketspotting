import type { WalkResult } from '../planner/walk';
import { cargoLabel } from '../planner/walk';
import { fmtMass } from '../format';
import { useGame } from './game';
import { NodeLink, stockText } from './NodeLink';
import { days as fmtDays } from './time';
import { unlimitedAt } from '../data/hypothetical';
import { crewRates } from '../planner/crew';

// A repeating voyage's steady state as rates: one cycle (a later run, from its prep stay back to the
// start) on full stock, so "if everything goes to plan". What each place supplies to it and receives
// from it, and the propellant it burns, per cycle and per day: what has to be produced to keep it
// running, and what it brings in to use.

export function CycleRates({ w }: { w: WalkResult }) {
  const g = useGame();
  const d = w.totals.days;
  if (!(d > 0)) return null;
  const perDay = (q: number) => `${fmtMass(q / d)}/d`;
  const perYear = (n: number) => `${(n / d * 365.25).toLocaleString('en-US', { maximumFractionDigits: 1 })}/yr`; // people, by head
  const isCrew = (k: string) => g.catalog.cargo_types.find(c => c.id === k)?.class === 'crew';
  const rate = (k: string, q: number) => (isCrew(k) ? perYear(q) : perDay(q));
  const line = (m: Record<string, number>) => Object.entries(m).filter(([, q]) => q > 1e-9);
  const cell = (m: Record<string, number>) => {
    const l = line(m);
    return l.length ? l.map(([k, q]) => <div key={k}>{stockText(g, k, q)} <span className="muted">· {rate(k, q)}</span></div>) : <span className="muted">—</span>;
  };
  const places = Object.entries(w.ledger).filter(([, f]) => line(f.takes).length || line(f.gives).length);
  const abbr = (k: string) => cargoLabel(g.catalog, k);
  // The economy line: cargo offloaded anywhere (moved from where it was to where it is wanted), and
  // propellant burned (which somebody has to make and move). People are counted apart, by head.
  const offloaded: Record<string, number> = {};
  for (const f of Object.values(w.ledger)) for (const [k, q] of line(f.gives)) offloaded[k] = (offloaded[k] ?? 0) + q;
  const cargo = Object.entries(offloaded).filter(([k]) => !isCrew(k)).sort((a, b) => b[1] - a[1]);
  const cargoT = cargo.reduce((a, [, q]) => a + q, 0);
  // People are not cargo: a rotation keeps posts staffed, a one-way trip settles people, and the
  // cost is the time crew spend aboard (not multiplied by heads).
  const cr = crewRates(w);
  const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const cap = (t: string, first: boolean) => (first ? t[0].toUpperCase() + t.slice(1) : t);
  const crewBits = (cr?.places ?? []).map((p, i) => {
    const first = i === 0 && cargoT <= 1e-9;
    return Math.abs(p.net) < 1e-9 ? <span key={p.node}>{cap('keeps', first)} <strong className="key-stat">{num(p.posts)} posts</strong> at <NodeLink id={p.node} /> <span className="muted">({fmtDays(Math.round(p.tourD))} tours)</span></span>
      : p.net > 0 ? <span key={p.node}>{cap('settles', first)} <strong className="key-stat">{perYear(p.net)}</strong> at <NodeLink id={p.node} /></span>
      : <span key={p.node}>{cap('brings back', first)} <strong className="key-stat">{perYear(-p.net)}</strong> from <NodeLink id={p.node} /></span>;
  });
  const burn = Object.entries(w.totals.propUsedBy);
  const burnT = burn.reduce((a, [, q]) => a + q, 0);
  return <div className="cycle-rates">
    <p>Each cycle, if all goes to plan: <strong className="key-stat">{fmtDays(d)}</strong> from prep to return.</p>
    <details>
      <summary>
        {cargoT > 1e-9 && <>Delivers <strong className="key-stat">{perDay(cargoT)}</strong>{cargo.length > 1 && <span className="muted"> ({cargo.map(([k, q]) => `${perDay(q)} ${abbr(k)}`).join(', ')})</span>}{cargo.length === 1 && ` ${abbr(cargo[0][0])}`}</>}
        {cargoT > 1e-9 && crewBits.length > 0 && ' · '}
        {crewBits.map((b, i) => <span key={i}>{i > 0 && ' · '}{b}</span>)}
        {cr && cr.underwayD > 0 && <> · crew aboard <strong className="key-stat">{fmtDays(Math.round(cr.underwayD))}</strong>{cr.stretches.length > 1 && <span className="muted"> ({cr.stretches.length === 2 ? `${fmtDays(Math.round(cr.stretches[0]))} out, ${fmtDays(Math.round(cr.stretches[1]))} back` : cr.stretches.map(x => fmtDays(Math.round(x))).join(', ')})</span>}</>}
        {cargoT <= 1e-9 && crewBits.length === 0 && 'Delivers nothing'}
        {' · '}burns <strong className="key-stat">{perDay(burnT)}</strong>{burn.length === 1 && ` ${abbr(burn[0][0])}`}{burn.length > 1 && <span className="muted"> ({burn.map(([k, q]) => `${perDay(q)} ${abbr(k)}`).join(', ')})</span>}
        <span className="muted"> · where it all comes from and goes</span>
      </summary>
      {places.length > 0 && <table className="breakdown cycle-table"><thead><tr><th>Place</th><th>Supplies to the voyage</th><th>Receives from it</th></tr></thead>
        <tbody>{places.map(([node, f]) => <tr key={node} className={unlimitedAt(g.world, node) ? 'hypo' : ''}>
          <td><NodeLink id={node} /></td><td>{cell(f.takes)}</td><td>{cell(f.gives)}</td>
        </tr>)}</tbody></table>}
    </details>
  </div>;
}
