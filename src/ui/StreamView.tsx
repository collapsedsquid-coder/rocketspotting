import type { Stream } from '../data/schema';
import type { StreamCheck } from '../planner/stream';
import { fmtMass } from '../format';
import { Linkify, NodeLink } from './NodeLink';

// A pod stream: launches on a schedule, no runs. What one launch is, whether it can fly, and the rates.

export function StreamView({ s, c }: { s: Stream; c: StreamCheck }) {
  const badge = c.status === 'blocked' ? <span className="bad">blocked</span> : <span className="good">ready</span>;
  const kms = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return <>
    <h2>{s.id} {badge} {c.hypotheticals.length > 0 && <span className="warn">· draft only (hypotheticals)</span>} <span className="muted">· stream</span></h2>
    {s.operation && <p className="muted">{s.operation}</p>}
    {s.notes && <p className="muted">{s.notes}</p>}
    {c.hardwareProblems.length > 0 && <><h3>Can't fly (blocks activation)</h3><ul className="issues">{c.hardwareProblems.map((p, k) => <li key={k} className="error"><Linkify text={p} /></li>)}</ul></>}
    {c.hypotheticals.length > 0 && <p className="warn">Hypothetical: {c.hypotheticals.join('; ')}</p>}
    {c.from && c.to && <>
      {c.meets ? <p>For each pass of <strong>{c.meets.voyage}</strong>: <strong className="key-stat">{c.meets.podsPerPass}</strong> {s.pod}{c.meets.podsPerPass === 1 ? '' : 's'} ({fmtMass(c.podT)} empty{s.load ? `, ${fmtMass(c.cargoT)} ${s.load.cargo}` : ''}, {fmtMass(c.massT)} each) thrown from <NodeLink id={c.from} /> onto <NodeLink id={c.to} />, {c.timeD} d in flight, timed to meet it there.</p>
      : <p>Every <strong className="key-stat">{s.launch_every_d} d</strong>: one {s.pod} ({fmtMass(c.podT)} empty{s.load ? `, ${fmtMass(c.cargoT)} ${s.load.cargo}` : ''}, {fmtMass(c.massT)} in all) from <NodeLink id={c.from} /> to <NodeLink id={c.to} />, {c.timeD} d in flight.</p>}
      <p className="muted">Thrown at {kms(c.departureKms)} km/s by {s.launch_assist ?? '—'}{c.launchMode && <> in {c.launchMode} mode</>}{c.arrivalKms > 0 && <>, caught ({kms(c.arrivalKms)} km/s) by {s.arrival_assist ?? '—'}</>}. No engine and no propellant: Δv <span className="dv">0 + <span className="ext">{kms(c.departureKms + c.arrivalKms)}</span></span> km/s, all external.</p>
      <div className="cycle-rates">{c.meets ? <p>Hands over <strong className="key-stat">{fmtMass(c.meets.cargoPerPass)}</strong>{s.load ? ` ${s.load.cargo}` : ''} a pass · burns nothing · the pods travel on with the voyage</p> : <p>Delivers <strong className="key-stat">{fmtMass(c.perDay)}/d</strong>{s.load ? ` ${s.load.cargo}` : ''} · burns nothing · leaves {Math.round(c.podsPerYear)} empty pods a year at <NodeLink id={c.to} /></p>}</div>
    </>}
    {c.notes.length > 0 && <><h3>Today</h3><ul className="issues">{c.notes.map((p, k) => <li key={k} className="note"><Linkify text={p} /></li>)}</ul></>}
  </>;
}
