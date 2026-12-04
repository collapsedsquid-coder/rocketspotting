import type { Game } from '../data/schema';
import type { Row, WalkResult } from '../planner/walk';
import { fmtMass } from '../format';
import { Consist, Dv, MassBreakdown, Tonnes } from './cells';
import { ClickTip, Hint, Th } from './Th';
import { Linkify, NodeLink } from './NodeLink';
import { days, missionTime, realTime, type RealMode } from './time';

// The phases-and-states view: phases are lines of text (what happens, how long, what it costs);
// between them, state rows show the train at that moment. Time belongs to the states.

const TIPS = {
  time: 'Mission time of this moment: days after departure (T+), which is the end of the prep stay. The first row is the train before anything happens.',
  when: 'When this moment comes on the first run: time from today, or the calendar date. Click the header to switch. ≥ means a scrub before it will delay it by an unknown amount.',
  mass: 'Everything moving together at this moment. Click for the breakdown.',
  consist: 'The cars in the train at this moment, by group. Click for the individual cars.',
  left: 'Voyage propellant aboard at this moment: what the voyage\'s own movers can burn.',
};

/** The phase type that opens each phase line ("Transit:"). It will become the link to the phase editor. */
function PhaseType({ children }: { children: string }) {
  return <span className="phase-type">{children}: </span>;
}

type Group = { kind: 'stay' | 'local' | 'crossing' | 'escape'; rows: Row[] };

function groupRows(rows: Row[]): Group[] {
  const out: Group[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.marker) continue; // a later run's 'back to the start' row
    if (r.kind === 'stay') out.push({ kind: 'stay', rows: [r] });
    else if (r.kind === 'local') out.push({ kind: 'local', rows: [r] });
    else {
      const g: Row[] = [];
      let escape: Row | undefined;
      while (i < rows.length) {
        if (rows[i].kind === 'escape') { escape = rows[i]; break; }
        g.push(rows[i]);
        if (rows[i].kind === 'arrival') break;
        i++;
      }
      out.push({ kind: 'crossing', rows: g });
      if (escape) out.push({ kind: 'escape', rows: [escape] }); // the end of a one-way flyby: nothing after it
    }
  }
  return out;
}

const INITIAL_TIP: Record<WalkResult['startFrom'], string> = {
  'previous run': 'The train as the previous run brings it home, before the closing stay: on later runs the closing stay is the prep, so whatever is aboard at the end of one run is aboard at the start of the next.',
  empty: 'The train before anything is done to it: empty. The setup fills it.',
  assumed: 'The train before the setup, as the draft assumes it.',
};

export function StatesView({ w, t0, now, epoch, realMode, setRealMode, abbr, catalog, selected, onSelect }: {
  w: WalkResult; t0: number; now: number; epoch?: string;
  realMode: RealMode; setRealMode: (m: RealMode) => void; abbr: (id: string) => string; catalog: Game['catalog'];
  selected?: number; onSelect?: (row: number) => void; // a walk row index, shared with the timeline
}) {
  const groups = groupRows(w.rows);
  const open = groups.findIndex(g => g.rows[0].prep); // the stay before the first departure
  const firstScrubDay = w.rows.find(r => r.waits)?.day;
  const spent = (r: Row) => Object.entries(r.propUsedBy).map(([k, q]) => `−${fmtMass(q)} ${abbr(k)}`).join(', ');
  const notesOf = (rs: Row[]) => rs.flatMap(r => r.notes).filter(n => !n.startsWith('corrections on'));

  const phaseText = (g: Group) => {
    const bits: React.ReactNode[] = [];
    if (g.kind === 'stay') {
      const r = g.rows[0];
      const node = r.label.replace(/^(setup )?stay /, '');
      bits.push(<PhaseType key="t">{r.prep ? 'Prep' : r.setup ? 'Setup' : 'Stay'}</PhaseType>, <strong key="h"><NodeLink id={node} /></strong>, ` · ${days(r.durationD)}`);
      if (r.bestCase?.length) bits.push(' · ', <span key="b" className="bestcase" title="Best case: on this run there is less aboard. This is the most the order could move.">{r.bestCase.join('; ')}</span>);
      { const n = r.notes.filter(x => !x.startsWith('scrub') && !x.startsWith('cannot complete')); if (n.length) bits.push(' · ', <Linkify key="n" text={n.join('; ')} />); }
    } else if (g.kind === 'local') {
      const r = g.rows[0];
      bits.push(<PhaseType key="t">{r.setup ? 'Setup local' : 'Local'}</PhaseType>, <strong key="h"><Linkify text={r.label} /></strong>, r.variant ? ` (${r.variant})` : '', ` · ${days(r.durationD)} · Δv `, <Dv key="dv" own={r.dvOwn} ext={r.dvExt} />);
      if (spent(r)) bits.push(` · ${spent(r)}`);
      { const n = r.notes.filter(x => !x.startsWith('scrub') && !x.startsWith('cannot complete')); if (n.length) bits.push(' · ', <Linkify key="n" text={n.join('; ')} />); }
    } else if (g.kind === 'escape') {
      bits.push(<PhaseType key="t">Escape</PhaseType>, <strong key="h">{g.rows[0].label.replace(/^escape /, '')}</strong>, <span key="f" className="flyby-text"> · one-way flyby: the train is gone and the voyage ends here</span>);
    }
    return bits;
  };

  /** A crossing's lines: departure, transit and arrival, each a phase of its own. They change only
   *  the fuel, so one state row follows the whole crossing. */
  const crossingText = (r: Row) => {
    const bits: React.ReactNode[] = [];
    const extra = notesOf([r]).filter(n => !n.startsWith('one-way') && !n.startsWith('scrub') && !n.startsWith('cannot complete'));
    if (r.piece) {
      // A piece of an arrival the leg optimizer chose: what it is, how long, its Δv (the air's, for an aerocapture).
      const type = ({ tour: 'Moon tour', spiral: 'Spiral', crossing: 'Crossing', aerocapture: 'Aerocapture', coast: 'Coast', capture: 'Capture', burn: 'Burn' } as Record<string, string>)[r.piece] ?? 'Arrival';
      bits.push(<PhaseType key="t">{type}</PhaseType>, <strong key="h"><Linkify text={r.label} /></strong>, r.durationD ? ` · ${days(r.durationD)}` : '');
      if (r.dvOwn || r.dvExt) bits.push(' · Δv ', <Dv key="d" own={r.dvOwn} ext={r.dvExt} />);
    } else if (r.kind === 'departure') {
      bits.push(<PhaseType key="t">Departure</PhaseType>, <strong key="h"><NodeLink id={r.label.replace(/^leave /, '')} /></strong>, ' · Δv ', <Dv key="d" own={r.dvOwn} ext={r.dvExt} />);
    } else if (r.kind === 'arrival') {
      bits.push(<PhaseType key="t">Arrival</PhaseType>, <strong key="h"><NodeLink id={r.label.replace(/^arrive /, '')} /></strong>, ' · Δv ', <Dv key="a" own={r.dvOwn} ext={r.dvExt} />);
    } else if (r.flyby) {
      bits.push(<PhaseType key="t">Flyby</PhaseType>, <strong key="h">{r.label.replace(/^flyby /, '')}</strong>, <span key="f" className="flyby-text"> · passes {r.flyby.passKm.toLocaleString('en-US')} km up</span>);
      if (r.dvOwn) bits.push(' · Δv ', <Dv key="d" own={r.dvOwn} ext={0} />, ' at closest approach');
    } else {
      bits.push(<PhaseType key="t">Transit</PhaseType>, <strong key="h"><Linkify text={r.label} /></strong>, r.variant && r.variant !== 'hohmann' ? ` (${r.variant})` : '', ` · ${days(r.durationD)}`);
      if (r.dvOwn || spent(r)) bits.push(' · corrections: Δv ', <Dv key="c" own={r.dvOwn} ext={0} />);
    }
    if (spent(r)) bits.push(`, ${spent(r)}`);
    if (extra.length) bits.push(' · ', <Linkify key="n" text={extra.join('; ')} />);
    return bits;
  };

  type StateRow = { day: number; mass: number; parts: Row['massParts']; cats: Row['massCats']; consist: string[]; left: Record<string, number>; label?: React.ReactNode };
  const after = (g: Group): StateRow => {
    const r = g.rows[g.rows.length - 1];
    return { day: r.day + r.durationD, mass: r.massAfter, parts: r.massParts, cats: r.massCats, consist: r.consist, left: r.propLeft, ...(r.setup && !r.prep ? { label: 'setup' } : {}) };
  };
  const stateRow = (s: StateRow, key: string, cls: string) => (
    <tr key={key} className={`state ${cls}`.trim()}>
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
  // Amber line: the end of the run, just before the closing stay (or the escape, or on later runs the
  // return to the start, whose closing stay is the next run's prep).
  const endAt = (() => { const k = groups.findIndex(g => g.rows[0].closing || g.kind === 'escape'); return k === -1 ? groups.length : k; })();
  groups.forEach((g, i) => {
    const scrub = g.rows.some(r => r.scrub);
    const waits = g.rows.some(r => r.waits);
    // A phase line stands for all its walk rows (a crossing: departure, transit, arrival), so the
    // timeline can find it from any of them.
    const idx = g.rows.map(r => w.rows.indexOf(r));
    const sel = selected !== undefined && idx.includes(selected) ? ' selected' : '';
    // A strip on the left in the timeline's colour for this kind of phase.
    const r0 = g.rows[0];
    if (g.kind === 'crossing') {
      g.rows.forEach((r, k) => {
        const strip = r.kind === 'transit' ? 'transit' : 'burn';
        const rowSel = selected === idx[k] ? ' selected' : '';
        body.push(<tr key={`p${i}.${k}`} data-rows={` ${idx[k]} `} className={`phase strip-${strip}${r.scrub ? ' scrub' : ''}${r.short ? ' short' : ''}${rowSel}`} onClick={() => onSelect?.(idx[k])}><td colSpan={5}>{crossingText(r)}{r.scrub ? ' · cannot complete: insufficient propellant' : ''}</td></tr>);
      });
    } else {
      const strip = g.kind === 'escape' ? 'escape' : r0.setup && !r0.prep ? 'setup' : g.kind === 'local' ? 'local' : 'stay';
      body.push(<tr key={`p${i}`} data-rows={` ${idx.join(' ')} `} className={`phase strip-${strip}${scrub || waits ? ' scrub' : ''}${g.rows.some(r => r.short) ? ' short' : ''}${sel}`} onClick={() => onSelect?.(idx[0])}><td colSpan={5}>{phaseText(g)}{waits ? ' · scrub: waits here for fuel' : ''}{scrub ? ' · cannot complete: insufficient propellant' : ''}</td></tr>);
    }
    if (g.kind === 'escape') return; // gone: no state after it
    // Local hop to local hop with no stay between: nothing is loaded or unloaded, and the phase line
    // already gives the Δv, fuel and time, so no state row until the next stay, departure or arrival.
    if (g.kind === 'local' && groups[i + 1]?.kind === 'local') return;
    // Green line: the official start, the end of the prep stay.
    const cls = [i === open && g.kind === 'stay' ? 'line-start' : '', i === endAt - 1 ? 'line-end' : '', sel.trim()].filter(Boolean).join(' ');
    body.push(stateRow(after(g), `s${i}`, cls));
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
