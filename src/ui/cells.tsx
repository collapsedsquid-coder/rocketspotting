import type { Game } from '../data/schema';
import type { MassCat, MassCats, MassPart } from '../planner/walk';
import { fmtMass } from '../format';
import { ClickTip } from './Th';

// Cell renderers shared by the table view and the phases-and-states view.

const CAT_ORDER: [MassCat, string][] = [
  ['movers', 'movers'], ['propellant', 'propellant'], ['cargo', 'cargo'], ['tare', 'tare'],
  ['enablers', 'enablers'], ['modules', 'modules'], ['other', 'other'],
];

/**
 * A thin segmented bar of the mass by role, with a legend. A different cut from the text list above it:
 * the list says what it takes to carry each thing; the bar says where the mass goes.
 */
export function MassBar({ cats }: { cats: MassCats }) {
  const total = Object.values(cats).reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const parts = CAT_ORDER.filter(([k]) => cats[k] > 0.0005);
  const pct = (t: number) => `${Math.round((t / total) * 100)}%`;
  return <div className="massbar">
    <div className="bar-track" role="img" aria-label={parts.map(([k, n]) => `${n} ${fmtMass(cats[k])} (${pct(cats[k])})`).join(', ')}>
      {parts.map(([k, n]) => <span key={k} className={`seg cat-${k}`} style={{ flexGrow: cats[k] / total }} title={`${n}: ${fmtMass(cats[k])} (${pct(cats[k])})`} />)}
    </div>
    <ul className="bar-legend">
      {parts.map(([k, n]) => <li key={k}><span className={`swatch cat-${k}`} />{n} <span className="muted">{fmtMass(cats[k])} · {pct(cats[k])}</span></li>)}
    </ul>
  </div>;
}

/** The "Mass after" breakdown: what it takes to carry each thing, with the payload itself in brackets,
 *  then the bar by role. */
export function MassBreakdown({ parts, cats }: { parts: MassPart[]; cats?: MassCats }) {
  return <><table className="breakdown"><tbody>
    {parts.map((p, i) => {
      const payload = p.contents ? Object.values(p.contents).reduce((a, b) => a + b, 0) : undefined;
      return <tr key={i}>
        <td>{p.label}</td>
        <td>{fmtMass(p.t)}{payload !== undefined && Math.abs(payload - p.t) > 0.0005 ? <span className="muted"> ({fmtMass(payload)})</span> : null}</td>
      </tr>;
    })}
  </tbody></table>{cats && <MassBar cats={cats} />}</>;
}

/** Car groups for the Consist column. Crew cars are their own group; aeroshells, instrument pods
 *  and other cars that carry nothing are "modules", after the design doc's mission modules. */
function carGroup(kind: string): 'tender' | 'cargo' | 'crew' | 'mover' | 'cradle' | 'enabler' | 'module' {
  if (kind === 'tender') return 'tender';
  if (kind === 'aeroshell' || kind === 'enabler') return 'enabler'; // helps the voyage itself
  if (kind === 'mover') return 'mover';
  if (kind === 'cradle') return 'cradle';
  if (kind === 'crew') return 'crew';
  if (kind === 'cargo' || kind === 'tank' || kind === 'parcel') return 'cargo';
  return 'module';
}
const GROUP_WORDS: Record<string, [string, string]> = { tender: ['tender', 'tenders'], cargo: ['freight', 'freight'], crew: ['sleeper', 'sleepers'], mover: ['mover', 'movers'], cradle: ['cradle', 'cradles'], enabler: ['enabler', 'enablers'], module: ['module', 'modules'] };

/** "1 tender · 1 cargo · 2 modules"; groups with no cars are left out. Click for the cars themselves. */
export function Consist({ cars, catalog }: { cars: string[]; catalog: Game['catalog'] }) {
  if (cars.length === 0) return <span className="muted">movers only</span>;
  const mover = (id: string) => catalog.mover_classes.find(m => m.id === id);
  const kind = (id: string) => catalog.car_types.find(c => c.id === id)?.kind ?? (mover(id) ? 'mover' : 'module');
  const label = (id: string) => catalog.car_types.find(c => c.id === id)?.name ?? (mover(id) ? `${mover(id)!.name} (carried)` : id);
  const groups = new Map<string, number>();
  for (const id of cars) { const g = carGroup(kind(id)); groups.set(g, (groups.get(g) ?? 0) + 1); }
  const order = ['tender', 'cargo', 'crew', 'cradle', 'mover', 'enabler', 'module'].filter(g => groups.has(g));
  const summary = order.map(g => { const n = groups.get(g)!; return `${n}\u00a0${GROUP_WORDS[g][n === 1 ? 0 : 1]}`; }).join(' · '); // non-breaking space: "1 module" never splits
  const types = new Map<string, number>();
  for (const id of cars) types.set(id, (types.get(id) ?? 0) + 1);
  return <ClickTip label={summary}>
    <table className="breakdown"><tbody>
      {[...types].map(([id, n]) => <tr key={id}><td>{n} ×</td><td>{label(id)}</td></tr>)}
    </tbody></table>
  </ClickTip>;
}

/** Δv as "own + external", the external part in green; blank when both are zero. */
export function Dv({ own, ext, strong }: { own: number; ext: number; strong?: boolean }) {
  if (!own && !ext) return null;
  const base = strong ? <strong className="key-stat">{own || 0}</strong> : (own || 0);
  return <span className="dv">{base}{ext ? <> + <span className="ext">{ext}</span></> : null}</span>;
}

/** Mass by propellant, one line each: "64.9 t LH2", "12 kg H2/O2". */
export function Tonnes({ by, abbr }: { by: Record<string, number>; abbr: (id: string) => string }) {
  const entries = Object.entries(by);
  if (entries.length === 0) return null;
  return <>{entries.map(([k, q]) => <div key={k}>{fmtMass(q)}{'\u00a0'}{abbr(k)}</div>)}</>;
}

