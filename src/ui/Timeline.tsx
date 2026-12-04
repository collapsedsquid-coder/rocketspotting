import type { Row } from '../planner/walk';
import { nodeName } from '../atlas';
import { useGame } from './game';
import { days } from './time';

// A voyage as a bar through time: one segment per phase, as wide as the phase is long. Burns
// (departures, arrivals) and the escape take no time, so they are drawn as thin marks at a
// minimum width: the bar is not exact in time, but every phase can be seen and clicked.

type Kind = 'setup' | 'stay' | 'local' | 'transit' | 'burn' | 'escape';

const kindOf = (r: Row): Kind =>
  r.kind === 'escape' ? 'escape'
  : (r.kind === 'departure' || r.kind === 'arrival') && !r.durationD ? 'burn'
  : r.kind === 'departure' || r.kind === 'arrival' ? 'transit' // a spiral out of or into a planet's space: months of thrusting
  : r.kind === 'transit' ? 'transit'
  : r.setup && !r.prep ? 'setup'
  : r.kind === 'local' ? 'local' : 'stay';

const WORDS: Record<Kind, string> = { setup: 'Setup', stay: 'Stay', local: 'Local', transit: 'Transit', burn: 'Burn', escape: 'Escape' };

export function Timeline({ rows, selected, onSelect }: { rows: Row[]; selected?: number; onSelect: (row: number) => void }) {
  const g = useGame();
  const segs = rows.map((r, i) => ({ r, i, kind: kindOf(r) })).filter(s => !s.r.marker);
  if (!segs.length) return null;
  const prepAt = segs.findIndex(s => s.r.prep);
  const endAt = segs.findIndex(s => s.r.closing || s.r.kind === 'escape');
  const name = (s: string) => s.replace(/\b[a-z0-9_]+\b/g, id => (g.world.nodes.some(n => n.id === id) ? nodeName(g.world, id) : id));
  const title = (r: Row, k: Kind) => `${WORDS[k]}${r.prep ? ' (prep)' : ''}: ${name(r.label.replace(/^setup /, ''))}${r.durationD ? ` · ${days(r.durationD)}` : ''}${r.waits ? ' · scrub: waits here for fuel' : ''}${r.scrub ? ' · cannot complete: insufficient propellant' : ''}${r.short ? ` · ${r.notes.filter(n => n.startsWith("can't")).join('; ') || "can't happen as planned"}` : ''}`;
  const used = new Set(segs.map(s => s.kind));
  return <div className="timeline">
    <div className="tl-track" role="list" aria-label="Voyage timeline">
      {segs.map((s, k) => {
        const cls = ['tl-seg', `tl-${s.kind}`, s.r.prep ? 'tl-prep' : '', s.r.scrub || s.r.waits ? 'tl-scrub' : '', s.r.short ? 'tl-short' : '', s.i === selected ? 'tl-sel' : '',
          k === prepAt + 1 && prepAt >= 0 ? 'tl-start' : '', k === endAt && endAt > 0 ? 'tl-end' : ''].filter(Boolean).join(' ');
        const grow = s.kind === 'burn' || s.kind === 'escape' ? 0 : Math.max(s.r.durationD, 0);
        const tip = (k === prepAt + 1 && prepAt >= 0 ? 'T+0, the official start. ' : '') + title(s.r, s.kind);
        return <button key={s.i} role="listitem" className={cls} style={{ flexGrow: grow }} title={tip} aria-label={tip}
          aria-pressed={s.i === selected} onClick={() => onSelect(s.i)}>{s.kind === 'escape' ? '›' : ''}</button>;
      })}
    </div>
    <ul className="tl-legend">
      {(['setup', 'stay', 'local', 'transit', 'burn', 'escape'] as Kind[]).filter(k => used.has(k)).map(k =>
        <li key={k}><span className={`tl-swatch tl-${k}`} />{k === 'burn' ? 'Burn (departure, arrival)' : WORDS[k]}</li>)}
      {prepAt >= 0 && <li><span className="tl-arrow" />T+0, the official start</li>}
      <li className="muted">Click a phase to find it below. Short phases are widened to be seen.</li>
    </ul>
  </div>;
}
