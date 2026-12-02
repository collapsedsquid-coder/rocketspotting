import { useState } from 'react';
import type { Id, World } from '../data/schema';
import { bodyName, nodeName } from '../atlas';
import { courseOutline, visitZoom } from '../schematic';

// The course at a glance, from its outermost level: the centre (the Sun, or a planet for a course
// inside its system), the rings of only the bodies the course visits, and a line for each crossing.
// Orbits are schematic: evenly spaced, seen at a slant, and each visit sits a little further along
// its orbit than the one before, so the picture reads left to right like a timeline. A body visited
// again appears again further on; the earlier one is a ghost. Not to scale, in distance or angle.
// Click a visit to zoom into it: the same picture around that body, with the course coming in from
// outside and leaving again.

const W = 960, H = 330;
type Pt = { x: number; y: number };

/** Ring geometry shared by both levels: evenly spaced ellipses around (cx, cy), wider than tall. */
function rings(keys: Id[], inner = 110, outer = H - 70) {
  const ry = (k: Id) => { const i = keys.indexOf(k); return keys.length > 1 ? inner + (i * (outer - inner)) / (keys.length - 1) : (inner + outer) / 2; };
  return { ry, rx: (k: Id) => ry(k) * 1.75 };
}
/** Visit k of n, a little further along (prograde: rightward along the near side). */
const timelineAngle = (k: number, n: number, spreadMax: number) => {
  const spread = Math.min(spreadMax, 28 * (n - 1));
  return (90 + spread / 2 - (n > 1 ? (k * spread) / (n - 1) : 0)) * Math.PI / 180;
};

/** A crossing between two points: a gentle bow away from the centre, like a transfer arc. */
function Crossing({ a, b, c, r0, r1 }: { a: Pt; b: Pt; c: Pt; r0: number; r1: number }) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = mx - c.x, dy = my - c.y, d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  const qx = mx + (dx / d) * bow, qy = my + (dy / d) * bow;
  const t0 = Math.hypot(qx - a.x, qy - a.y) || 1, t1 = Math.hypot(b.x - qx, b.y - qy) || 1;
  const sx = a.x + ((qx - a.x) / t0) * r0, sy = a.y + ((qy - a.y) / t0) * r0;
  const ex = b.x - ((b.x - qx) / t1) * r1, ey = b.y - ((b.y - qy) / t1) * r1;
  return <path className="cm-leg" d={`M${sx},${sy} Q${qx},${qy} ${ex},${ey}`} markerEnd="url(#cm-arrow)" />;
}

function Defs() {
  return <defs><marker id="cm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="cm-arrowhead" /></marker></defs>;
}

/** A visited body on its ring: a numbered disc, its name and the stops made there. */
function Visit({ p, step, name, sub, ghost, labelAbove, onClick }: { p: Pt; step: number; name: string; sub: string; ghost: boolean; labelAbove: boolean; onClick?: () => void }) {
  return <g className={'cm-visit' + (ghost ? ' ghost' : '') + (onClick ? ' click' : '')} onClick={onClick} tabIndex={onClick ? 0 : undefined}
    onKeyDown={e => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}>
    {onClick && <title>Zoom into {name}</title>}
    <rect x={p.x - 50} y={p.y - (labelAbove ? 50 : 18)} width={100} height={70} fill="transparent" />
    <circle className="cm-body" cx={p.x} cy={p.y} r={13} />
    <text className="cm-step" x={p.x} y={p.y + 4} textAnchor="middle">{step + 1}</text>
    <text className="cm-label" x={p.x} y={labelAbove ? p.y - 36 : p.y + 31} textAnchor="middle">{name}{ghost ? ' (earlier)' : ''}</text>
    <text className="cm-sub" x={p.x} y={labelAbove ? p.y - 22 : p.y + 45} textAnchor="middle">{sub}</text>
  </g>;
}

export function CourseMap({ world, course }: { world: World; course: Id[] }) {
  const [zoom, setZoom] = useState<number | undefined>();
  const o = courseOutline(world, course);
  if (!o || o.visits.length === 0) return null;
  const around = (id: Id) => id === 'sun' ? 'the Sun' : bodyName(world, id);
  const stopsText = (stops: Id[], skip?: Id) => {
    const s = stops.filter(id => id !== skip);
    return s.length > 2 ? `${nodeName(world, s[0])} … ${nodeName(world, s[s.length - 1])}` : s.map(id => nodeName(world, id)).join(', ');
  };
  const z = zoom !== undefined && o.visits[zoom] ? zoom : undefined;
  return <div className="course-map">
    <div className="cm-crumbs">
      {z === undefined ? <strong>The whole course</strong> : <>
        <button className="link" onClick={() => setZoom(undefined)}>The whole course</button>
        <span className="muted"> › </span><strong>{bodyName(world, o.visits[z].body)}{o.visits[z].ghost ? ' (earlier)' : ''}</strong>
      </>}
      <span className="muted small"> · {z === undefined ? 'click a body to zoom in' : 'what happens there'}</span>
    </div>
    {z === undefined ? outer() : zoomed(z)}
    <p className="muted small">{z === undefined
      ? <>The course around {around(o.centre)}, not to scale: each stop sits a little further along its orbit than the one before, so it reads left to right; a body visited again is drawn again further on, the earlier one faded.</>
      : <>Inside {bodyName(world, o.visits[z].body)}'s space, not to scale: the course comes in from outside, dipping just inside the orbit it's bound for and rising to meet it, and leaves the same way in reverse.</>}</p>
  </div>;

  function outer() {
    const cx = W / 2, cy = 34, c = { x: cx, y: cy };
    const g = rings(o!.rings, 120);
    const n = o!.visits.length;
    const pos = o!.visits.map(v => v.atCentre ? c : { x: cx + g.rx(v.body) * Math.cos(timelineAngle(v.step, n, 110)), y: cy + g.ry(v.body) * Math.sin(timelineAngle(v.step, n, 110)) });
    const above = (i: number) => (i > 0 && pos[i - 1].y > pos[i].y + 8) || (i === 0 && n > 1 && pos[1].y > pos[0].y + 8);
    return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The course around ${around(o!.centre)}: ${o!.visits.map(v => bodyName(world, v.body)).join(' to ')}`}>
      <Defs />
      {o!.rings.map(id => <ellipse key={id} className="cm-ring" cx={cx} cy={cy} rx={g.rx(id)} ry={g.ry(id)} />)}
      <circle className={o!.centre === 'sun' ? 'cm-sun' : 'cm-centre'} cx={cx} cy={cy} r={o!.centre === 'sun' ? 18 : 16} />
      <text className="cm-centre-name" x={cx + 26} y={cy + 5}>{bodyName(world, o!.centre)}</text>
      {o!.visits.slice(1).map((v, i) => <Crossing key={i} a={pos[i]} b={pos[i + 1]} c={c} r0={o!.visits[i].atCentre ? 20 : 15} r1={v.atCentre ? 22 : 17} />)}
      {o!.visits.map((v, i) => v.atCentre
        ? <text key={i} className="cm-sub click-text" x={cx - 26} y={cy + 5 + (i === 0 ? 0 : 14)} textAnchor="end" onClick={() => setZoom(i)}>{i + 1}. {stopsText(v.stops)}</text>
        : <Visit key={i} p={pos[i]} step={i} name={bodyName(world, v.body)} sub={stopsText(v.stops, `${v.body}_orbit`)} ghost={v.ghost} labelAbove={above(i)} onClick={() => setZoom(i)} />)}
    </svg>;
  }

  function zoomed(i: number) {
    const v = o!.visits[i];
    const zm = visitZoom(world, v.body, v.stops);
    const cx = W / 2, cy = 40, c = { x: cx, y: cy };
    const g = rings(zm.rings, zm.rings.length > 2 ? 80 : 110, H - 80);
    const n = zm.visits.length;
    const ang = zm.visits.map(s => timelineAngle(s.step, n, 80));
    const pos = zm.visits.map((s, k) => s.atCentre ? c : { x: cx + g.rx(s.key) * Math.cos(ang[k]), y: cy + g.ry(s.key) * Math.sin(ang[k]) });
    const prev = i > 0 ? o!.visits[i - 1] : undefined, next = i < o!.visits.length - 1 ? o!.visits[i + 1] : undefined;
    const outName = (x: typeof prev) => x ? (x.body === o!.centre ? stopsText(x.stops) : bodyName(world, x.body)) : '';
    // Coming in from outside: aimed along the target orbit (prograde), bent a few degrees inward, so it
    // passes just inside the orbit and rises to meet the body. Leaving: the mirror image.
    const tangentPath = (k: number, dir: 'in' | 'out') => {
      const p = pos[k], s = zm.visits[k];
      const edge: Pt = dir === 'in' ? { x: 16, y: H - 24 } : { x: W - 16, y: H - 24 };
      if (s.atCentre) {
        const d = Math.hypot(edge.x - p.x, edge.y - p.y) || 1, r = 26;
        const near = { x: p.x + ((edge.x - p.x) / d) * r, y: p.y + ((edge.y - p.y) / d) * r };
        const q = { x: (edge.x + near.x) / 2, y: Math.max(edge.y, near.y) - 20 };
        return dir === 'in' ? `M${edge.x},${edge.y} Q${q.x},${q.y} ${near.x},${near.y}` : `M${near.x},${near.y} Q${q.x},${q.y} ${edge.x},${edge.y}`;
      }
      const a = ang[k], rx = g.rx(s.key), ry = g.ry(s.key);
      const tx = rx * Math.sin(a), ty = -ry * Math.cos(a), tl = Math.hypot(tx, ty) || 1; // prograde tangent
      const T = { x: tx / tl, y: ty / tl };
      const nx = cx - p.x, ny = cy - p.y, nl = Math.hypot(nx, ny) || 1; // inward
      const N = { x: nx / nl, y: ny / nl };
      const L = 110, dip = 34, r = 16;
      if (dir === 'in') {
        const c2 = { x: p.x - T.x * L + N.x * dip, y: p.y - T.y * L + N.y * dip };
        const c1 = { x: edge.x + 120, y: edge.y - 10 };
        const end = { x: p.x - T.x * r * 0.9 + N.x * r * 0.4, y: p.y - T.y * r * 0.9 + N.y * r * 0.4 };
        return `M${edge.x},${edge.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`;
      }
      const c1 = { x: p.x + T.x * L + N.x * dip, y: p.y + T.y * L + N.y * dip };
      const c2 = { x: edge.x - 120, y: edge.y - 10 };
      const start = { x: p.x + T.x * r * 0.9 + N.x * r * 0.4, y: p.y + T.y * r * 0.9 + N.y * r * 0.4 };
      return `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${edge.x},${edge.y}`;
    };
    const above = (k: number) => (k > 0 && pos[k - 1].y > pos[k].y + 8) || (k === 0 && n > 1 && pos[1].y > pos[0].y + 8);
    const centreStops = zm.visits.filter(s => s.atCentre);
    return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Inside ${bodyName(world, v.body)}'s space: ${zm.visits.map(s => s.label).join(' to ')}`}>
      <Defs />
      {zm.rings.map(k => <ellipse key={k} className={'cm-ring' + (world.nodes.some(nd => nd.id === k) ? ' own' : '')} cx={cx} cy={cy} rx={g.rx(k)} ry={g.ry(k)} />)}
      <circle className={v.body === 'sun' ? 'cm-sun' : 'cm-centre'} cx={cx} cy={cy} r={22} />
      <text className="cm-centre-name" x={cx + 30} y={cy + 5}>{bodyName(world, v.body)}{centreStops.length ? ` · ${centreStops.map(s => stopsText(s.stops)).join(', ')}` : ''}</text>
      {prev && <><path className="cm-leg" d={tangentPath(0, 'in')} markerEnd="url(#cm-arrow)" /><text className="cm-sub" x={16} y={H - 8}>from {outName(prev)}</text></>}
      {next && <><path className="cm-leg" d={tangentPath(n - 1, 'out')} markerEnd="url(#cm-arrow)" /><text className="cm-sub" x={W - 16} y={H - 8} textAnchor="end">to {outName(next)}</text></>}
      {zm.visits.slice(1).map((s, k) => <Crossing key={k} a={pos[k]} b={pos[k + 1]} c={c} r0={zm.visits[k].atCentre ? 26 : 15} r1={s.atCentre ? 28 : 17} />)}
      {zm.visits.map((s, k) => s.atCentre ? null
        : <Visit key={k} p={pos[k]} step={k} name={s.label} sub={world.nodes.some(nd => nd.id === s.key) ? '' : stopsText(s.stops)} ghost={s.ghost} labelAbove={above(k)} />)}
    </svg>;
  }
}
