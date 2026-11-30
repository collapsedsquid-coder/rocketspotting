import type { Game } from '../data/schema';
import type { Row, WalkResult } from '../planner/walk';
import { fmtMass } from '../format';
import { Consist, Dv, MassBreakdown, Tonnes } from './cells';
import { ClickTip, Hint, Th } from './Th';
import { days, missionTime, realTime, type RealMode } from './time';

// The phases-and-states view: phases are lines of text (what happens, how long, what it costs);
// between them, state rows show the train at that moment. Time belongs to the states.

const TIPS = {
  time: 'Mission time of this moment: days after departure (T+), which is the end of the opening stay. The first row is the train before anything happens.',
  when: 'When this moment comes on the first run: time from today, or the calendar date. Click the header to switch. ≥ means a scrub before it will delay it by an unknown amount.',
  mass: 'Everything moving together at this moment. Click for the breakdown.',
  consist: 'The cars in the train at this moment, by group. Click for the individual cars.',
  left: 'Voyage propellant aboard at this moment: what the voyage\'s own movers can burn.',
};

/** The phase type that opens each phase line ("Transit:"). It will become the link to the phase editor. */
function PhaseType({ children }: { children: string }) {
  return <span className="phase-type">{children}: </span>;
}

type Group = { kind: 'stay' | 'local' | 'crossing'; rows: Row[] };

function groupRows(rows: Row[]): Group[] {
  const out: Group[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.kind === 'stay' && r.label.startsWith('back to opening stay')) continue; // a loop's closing marker
    if (r.kind === 'stay') out.push({ kind: 'stay', rows: [r] });
    else if (r.kind === 'local') out.push({ kind: 'local', rows: [r] });
    else {
      const g: Row[] = [];
      while (i < rows.length) {
        g.push(rows[i]);
        if (rows[i].kind === 'arrival' || rows[i].kind === 'flyby') break;
        i++;
      }
      out.push({ kind: 'crossing', rows: g });
    }
  }
  return out;
}

const INITIAL_TIP: Record<WalkResult['startFrom'], string> = {
  'previous run': 'The train before the opening stay, as the previous run of this loop leaves it: the closing stay is the opening stay, so whatever is aboard at the end is aboard at the start.',
  empty: 'The train before anything is done to it: empty. The setup, if there is one, and the opening stay fill it.',
  assumed: 'The train before the opening stay, as the draft assumes it.',
};

export function StatesView({ w, t0, now, epoch, realMode, setRealMode, abbr, catalog }: {
  w: WalkResult; t0: number; now: number; epoch?: string;
  realMode: RealMode; setRealMode: (m: RealMode) => void; abbr: (id: string) => string; catalog: Game['catalog'];
}) {
  const groups = groupRows(w.rows);
  const open = groups.findIndex(g => !g.rows[0].setup); // the opening stay
  const firstScrubDay = w.rows.find(r => r.scrub)?.day;
  const spent = (r: Row) => Object.entries(r.propUsedBy).map(([k, q]) => `−${fmtMass(q)} ${abbr(k)}`).join(', ');
  const notesOf = (rs: Row[]) => rs.flatMap(r => r.notes).filter(n => !n.startsWith('corrections on'));

  const phaseText = (g: Group, idx: number) => {
    const bits: React.ReactNode[] = [];
    if (g.kind === 'stay') {
      const r = g.rows[0];
      const node = r.label.replace(/^(setup )?stay /, '');
      bits.push(<PhaseType key="t">{r.setup ? 'Setup' : idx === open ? 'Prep' : 'Stay'}</PhaseType>, <strong key="h">{node}</strong>, ` · ${days(r.durationD)}`);
      if (r.bestCase?.length) bits.push(' · ', <span key="b" className="bestcase" title="Best case: on this run there is less aboard. This is the most the order could move.">{r.bestCase.join('; ')}</span>);
      { const n = r.notes.filter(x => !x.startsWith('scrub')); if (n.length) bits.push(` · ${n.join('; ')}`); }
    } else if (g.kind === 'local') {
      const r = g.rows[0];
      bits.push(<PhaseType key="t">{r.setup ? 'Setup local' : 'Local'}</PhaseType>, <strong key="h">{r.label}</strong>, r.variant ? ` (${r.variant})` : '', ` · ${days(r.durationD)} · Δv `, <Dv key="dv" own={r.dvOwn} ext={r.dvExt} />);
      if (spent(r)) bits.push(` · ${spent(r)}`);
      { const n = r.notes.filter(x => !x.startsWith('scrub')); if (n.length) bits.push(` · ${n.join('; ')}`); }
    } else {
      const dep = g.rows.find(r => r.kind === 'departure');
      const tr = g.rows.find(r => r.kind === 'transit');
      const end = g.rows.find(r => r.kind === 'arrival' || r.kind === 'flyby');
      bits.push(<PhaseType key="t">Transit</PhaseType>, <strong key="h">{tr?.label ?? ''}</strong>, tr?.variant && tr.variant !== 'hohmann' ? ` (${tr.variant})` : '', ` · ${days(tr?.durationD ?? 0)}`);
      if (dep) bits.push(' · leave: Δv ', <Dv key="d" own={dep.dvOwn} ext={dep.dvExt} />, spent(dep) ? `, ${spent(dep)}` : '');
      if (tr && (tr.dvOwn || spent(tr))) bits.push(' · corrections: Δv ', <Dv key="c" own={tr.dvOwn} ext={0} />, spent(tr) ? `, ${spent(tr)}` : '');
      if (end?.kind === 'flyby') bits.push(<span key="f" className="flyby-text"> · {end.label} (one-way: the voyage ends here)</span>);
      else if (end) bits.push(' · arrive: Δv ', <Dv key="a" own={end.dvOwn} ext={end.dvExt} />, spent(end) ? `, ${spent(end)}` : '');
      const extra = notesOf(g.rows).filter(n => !n.startsWith('one-way') && !n.startsWith('scrub'));
      if (extra.length) bits.push(` · ${extra.join('; ')}`);
    }
    return bits;
  };

  type StateRow = { day: number; mass: number; parts: Row['massParts']; cats: Row['massCats']; consist: string[]; left: Record<string, number>; label?: React.ReactNode };
  const after = (g: Group): StateRow => {
    const r = g.rows[g.rows.length - 1];
    return { day: r.day + r.durationD, mass: r.massAfter, parts: r.massParts, cats: r.massCats, consist: r.consist, left: r.propLeft, ...(r.setup ? { label: 'setup' } : {}) };
  };
  const stateRow = (s: StateRow, key: string, cls: string) => (
    <tr key={key} className={`state ${cls}`}>
      <td>{s.label ?? missionTime(s.day, t0)}</td>
      <td>{firstScrubDay !== undefined && s.day > firstScrubDay ? '≥ ' : ''}{realTime(s.day, realMode, now, epoch)}</td>
      <td><ClickTip label={fmtMass(s.mass)}><MassBreakdown parts={s.parts} cats={s.cats} /></ClickTip></td>
      <td><Consist cars={s.consist} catalog={catalog} /></td>
      <td><Tonnes by={s.left} abbr={abbr} /></td>
    </tr>
  );

  const body: React.ReactNode[] = [];
  const init = w.initial;
  body.push(stateRow({ day: init.day, mass: init.mass, parts: init.massParts, cats: init.massCats, consist: init.consist, left: init.propLeft, label: <Hint tip={INITIAL_TIP[w.startFrom]}>initial</Hint> }, 'init', ''));
  groups.forEach((g, i) => {
    const scrub = g.rows.some(r => r.scrub);
    body.push(<tr key={`p${i}`} className={`phase${scrub ? ' scrub' : ''}`}><td colSpan={5}>{phaseText(g, i)}{scrub ? ' · scrub: waits for fuel' : ''}</td></tr>);
    const s = after(g);
    // Amber: the end of the setup (what won't repeat). Green: the official start, the end of the opening stay.
    const cls = [i === open && g.kind === 'stay' ? 'line-start' : '', i === open - 1 ? 'line-setup' : ''].filter(Boolean).join(' ');
    body.push(stateRow(s, `s${i}`, cls));
  });

  return <table className="states-view">
    <thead><tr>
      <Th tip={TIPS.time}>Time</Th>
      <Th tip={TIPS.when}><button className="link" onClick={() => setRealMode(realMode === 'today' ? 'date' : 'today')}>When</button></Th>
      <Th tip={TIPS.mass}>Mass</Th>
      <Th tip={TIPS.consist}>Consist</Th>
      <Th tip={TIPS.left}>Prop</Th>
    </tr></thead>
    <tbody>{body}</tbody>
  </table>;
}
