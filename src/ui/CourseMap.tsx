import type { Id, World } from '../data/schema';
import { bodyName, nodeName } from '../atlas';
import { courseOutline } from '../schematic';

// The course at a glance, from its outermost level: the centre (the Sun, or a planet for a course
// inside its system), the rings of only the bodies the course visits, and a line for each crossing.
// Orbits are schematic: evenly spaced, seen at a slant, and each visit sits a little further along
// its orbit than the one before, so the picture reads left to right like a timeline. A body visited
// again appears again further on; the earlier one is a ghost. Not to scale, in distance or angle.

const W = 960, H = 330;

export function CourseMap({ world, course }: { world: World; course: Id[] }) {
  const o = courseOutline(world, course);
  if (!o || o.visits.length === 0) return null;
  const cx = W / 2, cy = 34;
  // Rings: evenly spaced, wider than tall (seen at a slant).
  const ry0 = 120, ry1 = H - 70;
  const ringRy = (id: Id) => { const i = o.rings.indexOf(id); return o.rings.length > 1 ? ry0 + (i * (ry1 - ry0)) / (o.rings.length - 1) : (ry0 + ry1) / 2; };
  const ringRx = (id: Id) => ringRy(id) * 1.75;
  // Each visit a little further along (prograde: rightward along the near side of the orbit).
  const n = o.visits.length;
  const spread = Math.min(110, 28 * (n - 1));
  const angle = (step: number) => (90 + spread / 2 - (n > 1 ? (step * spread) / (n - 1) : 0)) * Math.PI / 180;
  const pos = o.visits.map(v => v.atCentre ? { x: cx, y: cy } : { x: cx + ringRx(v.body) * Math.cos(angle(v.step)), y: cy + ringRy(v.body) * Math.sin(angle(v.step)) });
  const centreName = bodyName(world, o.centre);
  const around = o.centre === 'sun' ? 'the Sun' : centreName;
  // Names go below a body, or above it where a leg comes up into it from below.
  const above = (i: number) => (i > 0 && pos[i - 1].y > pos[i].y + 8) || (i < n - 1 && pos[i + 1].y > pos[i].y + 8 && i === 0);
  const stopsText = (stops: Id[]) => stops.length > 2 ? `${nodeName(world, stops[0])} … ${nodeName(world, stops[stops.length - 1])}` : stops.map(id => nodeName(world, id)).join(', ');
  return <div className="course-map">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The course around ${around}: ${o.visits.map(v => bodyName(world, v.body)).join(' to ')}`}>
      <defs><marker id="cm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="cm-arrowhead" /></marker></defs>
      {o.rings.map(id => <ellipse key={id} className="cm-ring" cx={cx} cy={cy} rx={ringRx(id)} ry={ringRy(id)} />)}
      <circle className={o.centre === 'sun' ? 'cm-sun' : 'cm-centre'} cx={cx} cy={cy} r={o.centre === 'sun' ? 18 : 16} />
      <text className="cm-centre-name" x={cx + 26} y={cy + 5}>{centreName}</text>
      {o.visits.slice(1).map((v, i) => {
        const a = pos[i], b = pos[i + 1];
        // A gentle bow away from the centre, like a transfer arc.
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const dx = mx - cx, dy = my - cy, d = Math.hypot(dx, dy) || 1;
        const bow = Math.min(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
        const qx = mx + (dx / d) * bow, qy = my + (dy / d) * bow;
        const r0 = o.visits[i].atCentre ? 20 : 15, r1 = v.atCentre ? 22 : 17;
        const t0 = Math.hypot(qx - a.x, qy - a.y) || 1, t1 = Math.hypot(b.x - qx, b.y - qy) || 1;
        const sx = a.x + ((qx - a.x) / t0) * r0, sy = a.y + ((qy - a.y) / t0) * r0;
        const ex = b.x - ((b.x - qx) / t1) * r1, ey = b.y - ((b.y - qy) / t1) * r1;
        return <path key={i} className="cm-leg" d={`M${sx},${sy} Q${qx},${qy} ${ex},${ey}`} markerEnd="url(#cm-arrow)" />;
      })}
      {o.visits.map((v, i) => v.atCentre
        ? <text key={i} className="cm-sub" x={cx - 26} y={cy + 5 + (i === 0 ? 0 : 14)} textAnchor="end">{i + 1}. {stopsText(v.stops)}</text>
        : <g key={i} className={'cm-visit' + (v.ghost ? ' ghost' : '')}>
          <circle className="cm-body" cx={pos[i].x} cy={pos[i].y} r={13} />
          <text className="cm-step" x={pos[i].x} y={pos[i].y + 4} textAnchor="middle">{i + 1}</text>
          <text className="cm-label" x={pos[i].x} y={above(i) ? pos[i].y - 36 : pos[i].y + 31} textAnchor="middle">{bodyName(world, v.body)}{v.ghost ? ' (earlier)' : ''}</text>
          <text className="cm-sub" x={pos[i].x} y={above(i) ? pos[i].y - 22 : pos[i].y + 45} textAnchor="middle">{v.stops.length === 1 && v.stops[0] === `${v.body}_orbit` ? '' : stopsText(v.stops)}</text>
        </g>)}
    </svg>
    <p className="muted small">The course around {around}, not to scale: each stop sits a little further along its orbit than the one before, so it reads left to right; a body visited again is drawn again further on, the earlier one faded.</p>
  </div>;
}
