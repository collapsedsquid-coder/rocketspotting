import { useState } from 'react';
import type { Id, World } from '../data/schema';
import { bodyName, nodeName } from '../atlas';
import { atmoKey, courseOutline, visitZoom } from '../schematic';
import type { LegCost, LegPlan } from '../planner/course';
import { orbitRadiusKm, PARKING_ALT_KM, PHYS, planetOfNode } from '../model/l1';
import { fmtMass } from '../format';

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
/** Visit k of n spread evenly over `spread` degrees, centred on the near side (the bottom): each a little
 * further along (prograde: rightward along the near side). */
/** The atmosphere's half-height in a planet's space: the lowest orbit, just outside the planet's disc. */
const ATMO_RY = 34;
const spreadAngle = (k: number, n: number, spread: number) => (90 + spread / 2 - (n > 1 ? (k * spread) / (n - 1) : 0)) * Math.PI / 180;
/** Closest pair of labelled markers: below this the names collide. */
const MIN_GAP = 88;
const closest = (pts: Pt[]) => { let m = Infinity; for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) m = Math.min(m, Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y)); return m; };
/** Height of the picture when the course needs more than the near half of the orbit. */
const FULL_H = 470;
/**
 * A busy course goes further round the orbit: each visit a set step along, and only when that would
 * take it all the way round (the first and last visits landing on each other) do the visits squeeze
 * closer, spaced evenly round the whole orbit.
 */
const FULL_STEP = 15, FULL_MIN = 150;
/**
 * The most a course of n visits may spread: the whole orbit, less one step so the ends don't meet, and
 * a step more for each way in or out of the picture (arriving from, or leaving for, outside), so those
 * lines have a gap of their own to pass through.
 */
const fullCap = (n: number, ends = 0) => (360 * (n - 1)) / (n + ends);
const fullSpread = (n: number, ends = 0) => Math.min(fullCap(n, ends), Math.max(FULL_MIN, FULL_STEP * (n - 1)));

/** A crossing between two points: a gentle bow away from the centre, like a transfer arc. */
function crossingGeom(a: Pt, b: Pt, c: Pt, r0: number, r1: number, clear?: number) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = mx - c.x, dy = my - c.y, d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  let qx = mx + (dx / d) * bow, qy = my + (dy / d) * bow;
  // Bowing outward would carry a line past the further end and back (out, then in): the wrong way for
  // a trip inward or outward. Then bow to the side instead, so it heads one way all along.
  const far = Math.max(Math.hypot(a.x - c.x, a.y - c.y), Math.hypot(b.x - c.x, b.y - c.y));
  if (Math.hypot(qx - c.x, qy - c.y) > far - 4) {
    const ul = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    qx = mx - ((b.y - a.y) / ul) * bow; qy = my + ((b.x - a.x) / ul) * bow;
  }
  if (clear) {
    // Kept clear of the centre's orbits (radius clear, in the picture's slanted view: x stretched by 1.75):
    // a line that would pass through them swings round the side instead.
    const S = 1.75, A = { x: (a.x - c.x) / S, y: a.y - c.y }, B = { x: (b.x - c.x) / S, y: b.y - c.y };
    const ux = B.x - A.x, uy = B.y - A.y, ul = Math.hypot(ux, uy) || 1;
    const t = Math.max(0, Math.min(1, -(A.x * ux + A.y * uy) / (ul * ul)));
    const P = { x: A.x + ux * t, y: A.y + uy * t }, pd = Math.hypot(P.x, P.y);
    // Only for a line that would cut inside them (clear is their radius plus a margin of 18): a line that
    // just meets an orbit from outside is left alone.
    if (pd < clear - 22) {
      let n = pd > 1 ? { x: P.x / pd, y: P.y / pd } : { x: -uy / ul, y: ux / ul };
      if (pd <= 1 && n.x < 0) n = { x: -n.x, y: -n.y }; // straight through the middle: round the right
      const apex = { x: P.x + n.x * (clear - pd) + n.x * pd, y: P.y + n.y * (clear - pd) + n.y * pd };
      const Q = { x: 2 * apex.x - (A.x + B.x) / 2, y: 2 * apex.y - (A.y + B.y) / 2 };
      qx = c.x + Q.x * S; qy = c.y + Q.y;
    }
  }
  const t0 = Math.hypot(qx - a.x, qy - a.y) || 1, t1 = Math.hypot(b.x - qx, b.y - qy) || 1;
  const sx = a.x + ((qx - a.x) / t0) * r0, sy = a.y + ((qy - a.y) / t0) * r0;
  const ex = b.x - ((b.x - qx) / t1) * r1, ey = b.y - ((b.y - qy) / t1) * r1;
  // The middle of the arc, where its cost goes.
  return { d: `M${sx},${sy} Q${qx},${qy} ${ex},${ey}`, mid: { x: (a.x + b.x) / 4 + qx / 2, y: (a.y + b.y) / 4 + qy / 2 } };
}

/**
 * The costs of a run of crossings, drawn last so no line covers them. A crossing there and straight back
 * (A to B to A) shares one label between its two arcs: "↔ 3.90" when both ways cost the same, "3.90 / 3.85"
 * when not.
 */
/** A cost label on a patch of the background, so the lines under it don't strike through it. */
function CostText({ x, y, text, anchor = 'middle' }: { x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end' }) {
  const w = text.length * 6 + 6, left = anchor === 'middle' ? x - w / 2 : anchor === 'start' ? x - 3 : x - w + 3;
  return <g className="cm-cost">
    <rect x={left} y={y - 11} width={w} height={14} rx={3} />
    <text x={x} y={y} textAnchor={anchor}>{text}</text>
  </g>;
}

interface CostX { a: Pt; b: Pt; r0: number; r1: number; cost?: number; from: string; to: string;
  /** Swing round the centre's orbits rather than cut through them: their radius (see crossingGeom). */
  clear?: number;
  /** In a moon's space: a spiral, turning prograde (counterclockwise), from one place to the next. */
  spiral?: Spiral;
  /** A flyby: the line swings round this body instead of stopping at it. */
  via?: Pt;
  /** One end (a or b) is a Lagrange point beside the body m, L1 inside it or L2 beyond (beyond): the line doglegs to it. */
  around?: { m: Pt; at: 'a' | 'b'; beyond: boolean };
  /** It runs on past its end (a flyby there, on the way out of the picture): no arrowhead. */
  noArrow?: boolean;
  /** With via: an aerocapture, not a flyby. The line dips into the body's atmosphere and climbs back out. */
  dip?: boolean;
  /** How far from the body's centre the dip bottoms out (default: a moon's disc). */
  depth?: number;
  /** The dip turns round this point (a planet's centre) rather than away from both arms. */
  toward?: Pt;
  /** A traction drive's spiral in a planet's space: inward or outward, drawn in its own colour. */
  tone?: 'in' | 'out';
  /** Loops at the ends: spiralling out of the body at a, or into the body at b (a crossing's wells, drawn small). */
  coilOut?: boolean; coilIn?: boolean }

/**
 * To or from a Lagrange point beside a body (L1 just inside it, L2 just beyond): the line meets the point
 * side-on, along the orbit, rather than head-on, so the point's name stays clear. To L2 it first runs past
 * the body's side, so it never cuts through the body. The side is the one the line comes from (or goes
 * to), so a trip there and back makes a loop: out round one side, back round the other. A line going
 * outward never heads inward on the way, nor an inward one outward; only the last (or first) stretch
 * runs along the orbit.
 */
function doglegGeom(a: Pt, b: Pt, c: Pt, r0: number, r1: number, m: Pt, at: 'a' | 'b', beyond: boolean) {
  const ol = Math.hypot(m.x - c.x, m.y - c.y) || 1, out = { x: (m.x - c.x) / ol, y: (m.y - c.y) / ol };
  const far = at === 'b' ? a : b;
  let s = { x: -out.y, y: out.x }; if (s.x * (far.x - m.x) + s.y * (far.y - m.y) < 0) s = { x: -s.x, y: -s.y };
  const u = (from: Pt, to: Pt) => { const l = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: (to.x - from.x) / l, y: (to.y - from.y) / l }; };
  const add = (p: Pt, d: Pt, k: number) => ({ x: p.x + d.x * k, y: p.y + d.y * k });
  const pass = add(add(m, s, 34), out, -4);
  // To L1 there's nothing in the way: just a gentle turn onto the orbit, not a swing round.
  const mid3 = (p: Pt, q: Pt) => add({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, s, 4);
  const side = beyond ? 1 : 0.5;
  const cubicMid = (p0: Pt, p1: Pt, p2: Pt, p3: Pt) => ({ x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 });
  if (at === 'b') {
    // Arriving side-on; the last stretch straight, as long as the arrowhead, so the curve meets its base.
    const e0 = add(b, s, r1), pre = add(e0, s, 18), c2 = add(pre, s, 22 * side);
    const c1 = beyond ? pass : mid3(a, pre), s0 = add(a, u(a, c1), r0);
    return { d: `M${s0.x},${s0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${pre.x},${pre.y} L${e0.x},${e0.y}`, mid: cubicMid(s0, c1, c2, pre) };
  }
  // Leaving side-on, then curving in.
  const s0 = add(a, s, r0), c1 = add(s0, s, 36 * side);
  const c2 = beyond ? pass : mid3(c1, b), e0 = add(b, u(b, c2), r1);
  return { d: `M${s0.x},${s0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${e0.x},${e0.y}`, mid: cubicMid(s0, c1, c2, e0) };
}
/** A place in a moon's space by its turn round the moon (degrees, counterclockwise from the right, not
 *  wrapped: a second time round is 360 more) and its distance (as the orbit's half-height). */
interface Polar { phi: number; r: number }
interface Spiral { a: Polar; b: Polar; c: Pt }
const polarPt = (p: Polar, c: Pt): Pt => ({ x: c.x + p.r * 1.75 * Math.cos(p.phi * Math.PI / 180), y: c.y - p.r * Math.sin(p.phi * Math.PI / 180) });
/**
 * A spiral from one place to the next: turning counterclockwise all the way, its distance from the
 * moon changing steadily, so a trip outward only ever moves outward (and inward only inward). Trimmed at
 * each end by r0 and r1, the room a stop's marker takes.
 */
function spiralGeom(s: Spiral, r0: number, r1: number) {
  const N = Math.max(40, Math.ceil(Math.abs(s.b.phi - s.a.phi) / 4)), pts = Array.from({ length: N + 1 }, (_, i) => polarPt({ phi: s.a.phi + (s.b.phi - s.a.phi) * i / N, r: s.a.r + (s.b.r - s.a.r) * i / N }, s.c));
  const A = pts[0], B = pts[N];
  const kept = pts.filter(p => Math.hypot(p.x - A.x, p.y - A.y) >= r0 && Math.hypot(p.x - B.x, p.y - B.y) >= r1);
  const use = kept.length >= 2 ? kept : [A, B];
  const m = polarPt({ phi: (s.a.phi + s.b.phi) / 2, r: (s.a.r + s.b.r) / 2 + 9 }, s.c);
  return { d: 'M' + use.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L'), mid: m };
}
/**
 * A crossing that spirals out of (out) or into (inn) a planet's space at its ends, in the Sun's space: the
 * arc (a quadratic, as crossingGeom draws it) with loops along its first or last stretch, shrinking to
 * nothing as they reach the plain arc, like a coiled cord. The spiral itself is in the planet's space.
 */
function coiledGeom(d: string, out: boolean, inn: boolean) {
  const [sx, sy, qx, qy, ex, ey] = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  const at = (u: number) => ({ x: (1 - u) ** 2 * sx + 2 * (1 - u) * u * qx + u * u * ex, y: (1 - u) ** 2 * sy + 2 * (1 - u) * u * qy + u * u * ey });
  const N = 400, base = Array.from({ length: N + 1 }, (_, i) => at(i / N));
  const len = [0]; for (let i = 1; i <= N; i++) len.push(len[i - 1] + Math.hypot(base[i].x - base[i - 1].x, base[i].y - base[i - 1].y));
  // Whole loops, so the line leaves and rejoins the arc cleanly; the last stretch into a stop is left
  // plain, so the arrowhead points along the arc.
  const total = len[N], LOOPS = 3, Lc = Math.min(66, total * 0.3), AMP = 7, TAIL = 12;
  const pts = base.map((p, i) => {
    const s = out && len[i] <= Lc ? len[i] : inn && len[i] >= total - TAIL - Lc && len[i] <= total - TAIL ? len[i] - (total - TAIL - Lc) : -1;
    if (s < 0) return p;
    const j = Math.min(i + 1, N), k = Math.max(i - 1, 0), tl = Math.hypot(base[j].x - base[k].x, base[j].y - base[k].y) || 1;
    const t = { x: (base[j].x - base[k].x) / tl, y: (base[j].y - base[k].y) / tl }, n = { x: -t.y, y: t.x };
    const ph = 2 * Math.PI * LOOPS * s / Lc;
    // Round a small circle while moving along: a loop each time round.
    return { x: p.x + AMP * (-t.x * Math.sin(ph) + n.x * (1 - Math.cos(ph))), y: p.y + AMP * (-t.y * Math.sin(ph) + n.y * (1 - Math.cos(ph))) };
  });
  return 'M' + pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L');
}
const legGeom = (x: CostX, c: Pt) => x.spiral ? spiralGeom(x.spiral, x.r0, x.r1) : x.via && x.dip ? aeroGeom(x.a, x.via, x.b, x.r0, x.r1, x.depth ?? 7, x.toward)
  : x.via ? flybyGeom(x.a, x.via, x.b, c, x.r0, x.r1)
  : x.around ? doglegGeom(x.a, x.b, c, x.r0, x.r1, x.around.m, x.around.at, x.around.beyond) : crossingGeom(x.a, x.b, c, x.r0, x.r1, x.clear);

/**
 * A flyby: no arrowhead at the body, the line just curves round its far side and carries on. One
 * smooth curve from the stop before to the stop after, passing just beyond the body.
 */
function flybyGeom(a: Pt, m: Pt, b: Pt, c: Pt, r0: number, r1: number) {
  const ol = Math.hypot(m.x - c.x, m.y - c.y) || 1, out = { x: (m.x - c.x) / ol, y: (m.y - c.y) / ol };
  const T = { x: m.x + out.x * 24, y: m.y + out.y * 24 };
  const P = { x: (8 * T.x - a.x - b.x) / 6, y: (8 * T.y - a.y - b.y) / 6 };
  let s = { x: -out.y, y: out.x }; if (s.x * (a.x - m.x) + s.y * (a.y - m.y) < 0) s = { x: -s.x, y: -s.y };
  const p1 = { x: P.x + s.x * 40, y: P.y + s.y * 40 }, p2 = { x: P.x - s.x * 40, y: P.y - s.y * 40 };
  const u = (from: Pt, to: Pt) => { const l = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: (to.x - from.x) / l, y: (to.y - from.y) / l }; };
  const ua = u(a, p1), ub = u(b, p2);
  const s0 = { x: a.x + ua.x * r0, y: a.y + ua.y * r0 }, e0 = { x: b.x + ub.x * r1, y: b.y + ub.y * r1 };
  return { d: `M${s0.x},${s0.y} C${p1.x},${p1.y} ${p2.x},${p2.y} ${e0.x},${e0.y}`, mid: { x: T.x + out.x * 8, y: T.y + out.y * 8 } };
}

/**
 * An aerocapture: the line comes in, dips into the body (closer than any flyby: through its atmosphere,
 * which does the braking) and climbs back out to where it is going next. Two curves meeting at the low
 * point, depth from the body's centre, on the side away from both arms, as a pass bends round a body.
 */
function aeroGeom(a: Pt, m: Pt, b: Pt, r0: number, r1: number, depth: number, toward?: Pt) {
  const u = (from: Pt, to: Pt) => { const l = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: (to.x - from.x) / l, y: (to.y - from.y) / l }; };
  const ua = u(m, a), ub = u(m, b);
  // Arms far apart: the low point away from both. Arms on the same side (coming in and going back out
  // that way, as to an orbit round the body): the low point on the far limb, so the line swings round
  // the body and back up to b, as a capture does.
  let nv = { x: -(ua.x + ub.x), y: -(ua.y + ub.y) };
  const nl = Math.hypot(nv.x, nv.y);
  // Towards a given point (a planet's centre, from its atmosphere): the low point of an orbit round it.
  if (toward) nv = u(m, toward);
  else if (ua.x * ub.x + ua.y * ub.y > 0.2 || nl < 0.2) { nv = { x: -ua.y, y: ua.x }; if (nv.x * ub.x + nv.y * ub.y > 0) nv = { x: -nv.x, y: -nv.y }; }
  else nv = { x: nv.x / nl, y: nv.y / nl };
  const T = { x: m.x + nv.x * depth, y: m.y + nv.y * depth };
  let t = { x: -nv.y, y: nv.x };
  if (t.x * (ub.x - ua.x) + t.y * (ub.y - ua.y) < 0) t = { x: -t.x, y: -t.y };
  const s0 = { x: a.x + u(a, T).x * r0, y: a.y + u(a, T).y * r0 }, e0 = { x: b.x - u(T, b).x * r1, y: b.y - u(T, b).y * r1 };
  const da = Math.hypot(T.x - s0.x, T.y - s0.y), db = Math.hypot(e0.x - T.x, e0.y - T.y);
  // Round a planet (toward): a gentler turn out of the low point, as an orbit climbs away from it.
  const ka = toward ? Math.min(30, da * 0.35) : Math.min(36, da * 0.4), kb = toward ? Math.min(18, db * 0.3) : Math.min(36, db * 0.4);
  const c1 = { x: s0.x + u(s0, T).x * da * 0.4, y: s0.y + u(s0, T).y * da * 0.4 }, c2 = { x: T.x - t.x * ka, y: T.y - t.y * ka };
  const c3 = { x: T.x + t.x * kb, y: T.y + t.y * kb }, c4 = { x: e0.x - u(T, e0).x * db * 0.4, y: e0.y - u(T, e0).y * db * 0.4 };
  // The label on the climb out: what is still burned after the atmosphere has done its part.
  const bz = (p0: Pt, p1: Pt, p2: Pt, p3: Pt, q: number) => ({ x: (1 - q) ** 3 * p0.x + 3 * (1 - q) ** 2 * q * p1.x + 3 * (1 - q) * q * q * p2.x + q ** 3 * p3.x, y: (1 - q) ** 3 * p0.y + 3 * (1 - q) ** 2 * q * p1.y + 3 * (1 - q) * q * q * p2.y + q ** 3 * p3.y });
  return { d: `M${s0.x},${s0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${T.x},${T.y} C${c3.x},${c3.y} ${c4.x},${c4.y} ${e0.x},${e0.y}`, mid: bz(T, c3, c4, e0, 0.5) };
}

/**
 * A moon tour, drawn as a short squiggle on a straight line in from (or out to) outside the picture, near
 * the edge: the line from p0 to p1, wiggling for len from at along it. A surrogate covers the tour, so
 * the picture doesn't pretend to show which moons it bounces between.
 */
function squiggleGeom(p0: Pt, p1: Pt, at: number, len: number, nearEnd = false) {
  const L = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1, d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L }, nrm = { x: -d.y, y: d.x };
  const l = Math.min(len, L * 0.4), a0 = nearEnd ? L - Math.min(at, L * 0.3) - l : Math.min(at, L * 0.3), N = 36, amp = 5, waves = 2.5;
  const pts = [p0, ...Array.from({ length: N + 1 }, (_, i) => { const s = a0 + l * i / N, o = amp * Math.sin(2 * Math.PI * waves * i / N); return { x: p0.x + d.x * s + nrm.x * o, y: p0.y + d.y * s + nrm.y * o }; }), p1];
  return { d: 'M' + pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L'), mid: { x: p0.x + d.x * (a0 + l / 2), y: p0.y + d.y * (a0 + l / 2) }, nrm };
}

/** A course's crossings with each flyby's two (in to the body, out from it) made one line round it. */
function withFlybys(xs: CostX[], isFlyby: (visit: number) => boolean, at: (visit: number) => Pt, isDip: (visit: number) => boolean = () => false): CostX[] {
  const out: CostX[] = [];
  for (let j = 0; j < xs.length; j++) {
    const x = xs[j], y = xs[j + 1];
    // (A spiral either side keeps its own line: the pass is where it starts or ends.)
    if (y && isFlyby(j + 1) && !x.spiral && !y.spiral) {
      const sum = x.cost === undefined && y.cost === undefined ? undefined : (x.cost ?? 0) + (y.cost ?? 0);
      out.push({ a: x.a, b: y.b, r0: x.r0, r1: y.r1, cost: sum, from: x.from, to: y.to, via: at(j + 1), dip: isDip(j + 1) || undefined });
      j++;
    } else out.push(x);
  }
  return out;
}

function Leg({ x, c }: { x: CostX; c: Pt }) {
  const geo = legGeom(x, c), cls = 'cm-leg' + (x.tone ? ` cm-spiral-${x.tone}` : '');
  const d = (x.coilOut || x.coilIn) && geo.d.includes('Q') ? coiledGeom(geo.d, !!x.coilOut, !!x.coilIn) : geo.d;
  return <path className={cls} d={d} markerEnd={x.noArrow ? undefined : `url(#cm-arrow${x.tone ? `-${x.tone}` : ''})`} />;
}
function CostLabels({ xs, c, fmt }: { xs: CostX[]; c: Pt; fmt: (v: number) => string }) {
  const out: { x: number; y: number; text: string }[] = [];
  const place = (m: Pt, text: string) => { const ox = m.x - c.x, oy = m.y - c.y, ol = Math.hypot(ox, oy) || 1; out.push({ x: m.x + (ox / ol) * 10, y: m.y + (oy / ol) * 10 + 4, text }); };
  for (let k = 0; k < xs.length; k++) {
    const x = xs[k], y = xs[k + 1];
    const m = legGeom(x, c).mid;
    if (y && !x.via && !y.via && !x.around && !y.around && !x.spiral && !y.spiral && y.from === x.to && y.to === x.from) {
      const m2 = legGeom(y, c).mid, mm = { x: (m.x + m2.x) / 2, y: (m.y + m2.y) / 2 };
      if (x.cost !== undefined || y.cost !== undefined) {
        const t1 = x.cost !== undefined ? fmt(x.cost) : '—', t2 = y.cost !== undefined ? fmt(y.cost) : '—';
        place(mm, t1 === t2 ? `↔ ${t1}` : `${t1} / ${t2}`);
      }
      k++; continue;
    }
    if (x.cost !== undefined) place(m, fmt(x.cost));
  }
  return <>{out.map((l, i) => <CostText key={i} {...l} />)}</>;
}

function Defs() {
  return <defs>{([['cm-arrow', 'cm-arrowhead'], ['cm-arrow-in', 'cm-arrowhead-in'], ['cm-arrow-out', 'cm-arrowhead-out']] as const).map(([id, cls]) =>
    <marker key={id} id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className={cls} /></marker>)}</defs>;
}

/** A visited body on its ring: a numbered disc, its name and the stops made there. */
function Visit({ p, step, name, sub, ghost, labelAbove, onClick, body }: { p: Pt; step?: number; name: string; sub: string; ghost: boolean; labelAbove: boolean; onClick?: () => void; body?: string }) {
  return <g className={'cm-visit' + (ghost ? ' ghost' : '') + (onClick ? ' click' : '')} onClick={onClick} tabIndex={onClick ? 0 : undefined}
    onKeyDown={e => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}>
    {onClick && <title>Zoom into {body ?? name}</title>}
    <rect x={p.x - 50} y={p.y - (labelAbove ? 50 : 18)} width={100} height={70} fill="transparent" />
    <circle className="cm-body" cx={p.x} cy={p.y} r={13} />
    {step !== undefined && <text className="cm-step" x={p.x} y={p.y + 4} textAnchor="middle">{step + 1}</text>}
    {name && <text className="cm-label" x={p.x} y={labelAbove ? p.y - 36 : p.y + 31} textAnchor="middle">{name}{ghost ? ' (earlier)' : ''}</text>}
    <text className="cm-sub" x={p.x} y={labelAbove ? p.y - 22 : p.y + 45} textAnchor="middle">{sub}</text>
  </g>;
}

/**
 * The lines can carry what they cost, Δv or propellant, counting only what is burned inside the picture:
 * a crossing in it shows its whole leg; a line in from (or out to) somewhere outside it shows only the
 * burn at this end, to stop (or start).
 */
type CostShown = 'dv' | 'prop' | 'none';

/**
 * One step in: a body's space and the run of the course inside it (its stops, from course index
 * offset), with where the course comes from and goes to outside it. The whole course, around the Sun
 * or a planet, is the picture with no frame; a planet visit opens a planet's space, and a moon visit in
 * that opens the moon's. (One day a planet's own orbits may get a step of their own, for hops between
 * LEO and GEO; frames don't care what kind of body they hold.)
 */
interface Frame { body: Id; stops: Id[]; offset: number; from?: string; to?: string; ghost: boolean; page?: number }

/** A moon tour on arriving at a stop (dir 'in') or leaving it ('out'), and a note to show beside its squiggle. */
export interface TourMark { stop: number; dir: 'in' | 'out'; note?: string }
/**
 * A traction drive's spiral arriving at a stop, in a planet's space: inward (towards the planet) or
 * outward (blue or sky blue; both turn counterclockwise, with the course), and the Δv to show on it
 * (else the leg's). Arriving from outside the picture, the spiral starts
 * beyond the outermost orbit shown, the line in (and any tour's squiggle) running to where it starts.
 */
export interface SpiralMark { stop: number; dir: 'in' | 'out'; dv?: number;
  /** Leaving the stop for another planet's space: the spiral winds out from it past the outermost orbit shown. */
  leaving?: boolean;
  /**
   * A crossing between planets on a traction drive, arriving at the stop. In the Sun's space it winds round
   * the Sun where the crossing takes a lap or more (laps ≥ 1, or unknown); otherwise it is the plain arc in a
   * spiral's colour, with a coil at each planet it spirals out of (outOf) or into (into). In the
   * destination planet's space, it spirals in from outside where it spirals into the well (into).
   */
  crossing?: { laps?: number; outOf: boolean; into: boolean };
}

/**
 * The spirals of a leg flown on a traction drive, from stop a to stop b of a map's course: between planets,
 * out of the first planet's space and into the second's (not from or to an L-point, already at the edge of a
 * moon's reach) and the crossing itself; inside a planet's space, one spiral, outward or inward.
 */
export function tractionSpirals(w: World, L: LegPlan | undefined, a: number, b: number): SpiralMark[] {
  if (!L || L.thrust !== 'low') return [];
  const pa = planetOfNode(w, L.from), pb = planetOfNode(w, L.to);
  const lp = (id: Id) => w.nodes.find(n => n.id === id)?.kind === 'lpoint';
  if (pa && pb && pa.id !== pb.id) return [
    ...(lp(L.from) ? [] : [{ stop: a, dir: 'out' as const, leaving: true }]),
    { stop: b, dir: 'in' as const, crossing: { laps: L.burnLaps, outOf: !lp(L.from), into: !lp(L.to) } },
  ];
  return [{ stop: b, dir: fromPlanet(w, L.to) >= fromPlanet(w, L.from) ? 'out' : 'in' }];
}
/** How far a stop is from its planet's centre (km): a moon's distance for a stop at a moon. */
function fromPlanet(w: World, id: Id) {
  const n = w.nodes.find(x => x.id === id), b = n && w.bodies.find(x => x.id === n.body);
  if (!n || !b) return 0;
  if (b.parent && b.parent !== 'sun') return orbitRadiusKm(b) ?? 0;
  const R = PHYS[b.id]?.radius_km ?? 0;
  return PARKING_ALT_KM[id] !== undefined ? R + PARKING_ALT_KM[id] : n.orbit_km ? n.orbit_km.periapsis : R;
}

/**
 * flybys: the course's stops (by index) that are flybys, passed rather than stopped at.
 * tours: moon tours, a squiggle on the line into (or out of) the system they happen in.
 * aero: stops reached by aerocapture at their body. One with a stop after it is a pass: the course dips
 * through the atmosphere and climbs on to the next stop. The last stop is the capture's end, the
 * line in dipping through the body on its way to the orbit.
 */
export function CourseMap({ world, course, costs, fuel, flybys, tours, aero, spirals, title = 'The whole course' }: { world: World; course: Id[]; costs?: LegCost[]; fuel?: boolean; flybys?: number[]; tours?: TourMark[]; aero?: number[]; spirals?: SpiralMark[]; title?: string }) {
  // Stops passed rather than stopped at: flybys and aerocapture passes.
  const passed = [...(flybys ?? []), ...(aero ?? []).filter(i => i < course.length - 1)];
  // The steps zoomed into, for this course: a new course starts from the whole course again.
  const courseKey = course.join('>');
  const [zoomState, setZoomState] = useState<{ key: string; frames: Frame[] }>({ key: '', frames: [] });
  const frames = zoomState.key === courseKey ? zoomState.frames : [];
  const setFrames = (f: Frame[]) => setZoomState({ key: courseKey, frames: f });
  const [shownPick, setShown] = useState<CostShown>('dv');
  const o = courseOutline(world, course);
  if (!o || o.visits.length === 0) return null;
  const shown: CostShown = !costs ? 'none' : shownPick === 'prop' && !fuel ? 'dv' : shownPick;
  // Δv in km/s (the unit is in the heading, to keep the labels short), or propellant in tonnes.
  const costText = (dv: number | undefined, prop: number | undefined) =>
    shown === 'dv' ? (dv !== undefined && Number.isFinite(dv) && dv > 0.005 ? dv : undefined)
    : shown === 'prop' ? (prop !== undefined && prop > 0.0005 ? prop : undefined) : undefined;
  const fmt = (v: number) => shown === 'dv' ? v.toFixed(2) : fmtMass(v);
  const wholeLeg = (i: number) => { const c = costs?.[i]; return c ? costText(c.dvKms, c.propT) : undefined; };
  const arriving = (i: number) => { const c = costs?.[i]; return c?.arrivalKms !== undefined ? costText(c.arrivalKms, c.arrivalPropT) : undefined; };
  const leaving = (i: number) => { const c = costs?.[i]; return c?.departureKms !== undefined ? costText(c.departureKms, c.departurePropT) : undefined; };
  // Where each outline visit starts in the course: leg k runs from course[k] to course[k + 1].
  // A visit is a flyby when every stop in it is (stops from start, n of them).
  const allIn = (set: number[] | undefined, start: number, n: number) => !!set?.length && Array.from({ length: n }, (_, j) => start + j).every(i => set.includes(i));
  const allFlyby = (start: number, n: number) => allIn(passed, start, n);
  const starts = o.visits.reduce<number[]>((a, _v, k) => [...a, k === 0 ? 0 : a[k - 1] + o.visits[k - 1].stops.length], []);
  const around = (id: Id) => id === 'sun' ? 'the Sun' : bodyName(world, id);
  const stopsText = (stops: Id[], skip?: Id) => {
    const s = stops.filter(id => id !== skip);
    return s.length > 2 ? `${nodeName(world, s[0])} … ${nodeName(world, s[s.length - 1])}` : s.map(id => nodeName(world, id)).join(', ');
  };
  const top = frames[frames.length - 1];
  const isMoon = (b: Id) => { const p = world.bodies.find(x => x.id === b)?.parent; return !!p && p !== 'sun'; };
  return <div className="course-map">
    <div className="cm-crumbs">
      {!top ? <strong>{title}</strong> : <>
        <button className="link" onClick={() => setFrames([])}>{title}</button>
        {frames.map((f, i) => <span key={i}><span className="muted"> › </span>{i === frames.length - 1
          ? <strong>{bodyName(world, f.body)}{f.ghost ? ' (earlier)' : ''}</strong>
          : <button className="link" onClick={() => setFrames(frames.slice(0, i + 1))}>{bodyName(world, f.body)}{f.ghost ? ' (earlier)' : ''}</button>}</span>)}
      </>}
      <span className="muted small"> · {!top ? (o.centre === 'sun' ? 'click a body to zoom in' : `inside ${bodyName(world, o.centre)}'s space`) : isMoon(top.body) ? 'what happens there' : 'what happens there; click a moon to zoom in'}</span>
      {costs && <span className="cm-show small"> · lines show{([['dv', 'Δv (km/s)'], ...(fuel ? [['prop', 'propellant']] : []), ['none', 'nothing']] as [CostShown, string][]).map(([k, t]) =>
        <button key={k} className={'link' + (shown === k ? ' sel' : '')} onClick={() => setShown(k)}>{t}</button>)}</span>}
    </div>
    {!top ? outer() : systemView(top.body, top.stops, top.offset, top.from, top.to, f => setFrames([...frames, f]), top.page ?? 0, pg => setFrames([...frames.slice(0, -1), { ...top, page: pg }]))}
    <p className="muted small">{top && isMoon(top.body)
      ? <>Inside {bodyName(world, top.body)}'s space, not to scale: its own orbits are bands; L1 is towards {bodyName(world, world.bodies.find(b => b.id === top.body)!.parent!)} (up), L2 away from it (down). Everything turns one way round, prograde, each line a spiral from one stop to the next; the lines in and out run tangent to where they meet, off into the planet's space. A run that would come round over itself is split into excursions.</>
      : !top && o.centre !== 'sun'
      ? <>Inside {bodyName(world, o.centre)}'s space, not to scale: its own orbits the course uses are bands, a place all the way round; moons are discs, and Lagrange points small halos beside them, as ships there circle them.</>
      : !top
      ? <>The course around {around(o.centre)}, not to scale: each stop sits a little further along its orbit than the one before, so it reads left to right; a body visited again is drawn again further on, the earlier one faded.</>
      : <>Inside {bodyName(world, top.body)}'s space, not to scale: its own orbits are bands, moons discs, Lagrange points halos. The course comes in from outside along the orbit it's bound for, touching it from outside where it meets the body (it's moving faster than the orbit there), and leaves the same way.</>}
      {spirals?.length ? <>{' '}<span className="cm-key-out">Sky blue</span> and <span className="cm-key-in">blue</span> lines are a traction drive spiralling, outward and inward{!top && o.centre === 'sun' ? <>: loops where it spirals out of or into a planet's space (zoom in to see them), a spiral round the Sun where the crossing itself takes a lap or more</> : ''}.</> : null}</p>
  </div>;

  function outer() {
    if (o!.centre !== 'sun') return systemView(o!.centre, course, 0, undefined, undefined, f => setFrames([f]));
    const n = o!.visits.length;
    // The near half when the course fits; the whole orbits, centred, when the names would collide.
    const geom = (full: boolean, spread: number) => {
      const VH = full ? FULL_H : H, cx = W / 2, cy = full ? VH / 2 : 34;
      const g = full ? rings(o!.rings, 70, VH / 2 - 55) : rings(o!.rings, 120);
      const pos = o!.visits.map(v => v.atCentre ? { x: cx, y: cy } : { x: cx + g.rx(v.body) * Math.cos(spreadAngle(v.step, n, spread)), y: cy + g.ry(v.body) * Math.sin(spreadAngle(v.step, n, spread)) });
      return { VH, cx, cy, g, pos, gap: closest(pos.filter((_, k) => !o!.visits[k].atCentre)) };
    };
    // A crossing on a traction drive, arriving at visit i + 1: winding round the Sun if it takes laps.
    const crossMark = (i: number) => spirals?.find(x => x.crossing && x.stop === starts[i + 1]);
    const winds = (i: number) => { const m = crossMark(i); return !!m && (m.crossing!.laps ?? Infinity) >= 1; };
    const anyWinds = o!.visits.slice(1).some((_, i) => winds(i));
    let G = geom(false, Math.min(110, 28 * (n - 1)));
    if (G.gap < MIN_GAP || anyWinds) for (let spread = fullSpread(n); ; spread += 10) { G = geom(true, Math.min(spread, fullCap(n))); if (G.gap >= MIN_GAP || spread >= fullCap(n)) break; }
    const { cx, cy, g, pos } = G, c = { x: cx, y: cy };
    const polarAt = (p: Pt): Polar => ({ phi: Math.atan2(-(p.y - cy), (p.x - cx) / 1.75) * 180 / Math.PI, r: Math.hypot((p.x - cx) / 1.75, p.y - cy) });
    const traction = (i: number, x: CostX): CostX => {
      const m = crossMark(i);
      if (!m || o!.visits[i].atCentre || o!.visits[i + 1].atCentre) return x;
      const tone = g.ry(o!.visits[i + 1].body) >= g.ry(o!.visits[i].body) ? 'out' as const : 'in' as const;
      if (winds(i)) {
        const a = polarAt(pos[i]), b = polarAt(pos[i + 1]);
        return { ...x, tone, spiral: { a, b: { ...b, phi: b.phi + 360 * Math.ceil((a.phi + 240 - b.phi) / 360) }, c } };
      }
      return { ...x, tone, coilOut: m.crossing!.outOf, coilIn: m.crossing!.into };
    };
    const above = (i: number) => (i > 0 && pos[i - 1].y > pos[i].y + 8) || (i === 0 && n > 1 && pos[1].y > pos[0].y + 8);
    // Room below for the names and stops under the lowest visits.
    const VH = Math.max(G.VH, ...pos.map((p, i) => o!.visits[i].atCentre || above(i) ? 0 : p.y + 52));
    const repeats = (b: Id) => o!.visits.filter(x => x.body === b).length;
    const fly = (i: number) => i > 0 && i < n - 1 && allFlyby(starts[i], o!.visits[i].stops.length);
    const xs: CostX[] = withFlybys(o!.visits.slice(1).map((v, i) => traction(i, { a: pos[i], b: pos[i + 1], r0: o!.visits[i].atCentre ? 20 : 15, r1: v.atCentre ? 22 : 17, cost: wholeLeg(starts[i + 1] - 1), from: o!.visits[i].body, to: v.body })), fly, i => pos[i]);
    return <svg viewBox={`0 0 ${W} ${VH}`} role="img" aria-label={`The course around ${around(o!.centre)}: ${o!.visits.map(v => bodyName(world, v.body)).join(' to ')}`}>
      <Defs />
      {o!.rings.map(id => <ellipse key={id} className="cm-ring" cx={cx} cy={cy} rx={g.rx(id)} ry={g.ry(id)} />)}
      <circle className={o!.centre === 'sun' ? 'cm-sun' : 'cm-centre'} cx={cx} cy={cy} r={o!.centre === 'sun' ? 18 : 16} />
      <text className="cm-centre-name" x={cx + 26} y={cy + 5}>{bodyName(world, o!.centre)}</text>
      {xs.map((x, i) => <Leg key={i} x={x} c={c} />)}
      {o!.visits.map((v, i) => v.atCentre
        ? <text key={i} className="cm-sub click-text" x={cx - 26} y={cy + 5 + (i === 0 ? 0 : 14)} textAnchor="end" onClick={() => setFrames([zoomInto(i)])}>{i + 1}. {stopsText(v.stops)}</text>
        : <Visit key={i} p={pos[i]} step={i} name={v.ghost && repeats(v.body) >= 3 ? '' : bodyName(world, v.body)} sub={fly(i) ? 'flyby' : v.ghost && repeats(v.body) >= 3 ? '' : stopsText(v.stops.filter((_, j) => !passed.includes(starts[i] + j)), `${v.body}_orbit`)} ghost={v.ghost} labelAbove={above(i)} onClick={() => setFrames([zoomInto(i)])} />)}
      <CostLabels xs={xs} c={c} fmt={fmt} />
    </svg>;
  }

  /** The frame for outline visit i: that body's space. */
  function zoomInto(i: number): Frame {
    const v = o!.visits[i];
    const prev = i > 0 ? o!.visits[i - 1] : undefined, next = i < o!.visits.length - 1 ? o!.visits[i + 1] : undefined;
    const outName = (x: typeof prev) => x ? (x.body === o!.centre ? stopsText(x.stops) : bodyName(world, x.body)) : '';
    return { body: v.body, stops: v.stops, offset: starts[i], from: prev && `from ${outName(prev)}`, to: next && `to ${outName(next)}`, ghost: v.ghost };
  }

  /**
   * The course inside one body's space (a zoomed visit, or a whole course inside a planet's system).
   * The body's own orbits the course uses are bands: an orbit is a place all the way round, so the
   * course meets it at a point but the point is nothing in itself. Moons are discs, with any
   * Lagrange points the course uses as halos where they sit: L1 just inside the moon, L2 just
   * outside, L4 ahead and L5 behind along its orbit, L3 opposite (drawn far behind).
   */
  function systemView(body: Id, stops: Id[], offset: number, fromLabel?: string, toLabel?: string, open?: (f: Frame) => void, page = 0, setPage?: (p: number) => void) {
    // Aerocapture passes through a planet's atmosphere are visits to it (a moon's have their own rules).
    const zm = visitZoom(world, body, stops, isMoon(body) ? undefined : stops.map((_, j) => passed.includes(offset + j) && !!aero?.includes(offset + j)));
    const atmo = (key: Id) => key === atmoKey(body);
    // A moon's own space: its orbits as bands round it, its L1 towards the planet (up) and L2 away
    // (down), where the planet's view only shows the moon.
    const moonView = isMoon(body);
    // Where each of these visits starts in the course.
    const zStarts = zm.visits.reduce<number[]>((a, _v, k) => [...a, k === 0 ? offset : a[k - 1] + zm.visits[k - 1].stops.length], []);
    const isBand = (key: Id) => world.nodes.some(nd => nd.id === key && nd.kind !== 'lpoint');
    // Which Lagrange point a node is (0: none).
    const lNum = (id: Id) => { const nd = world.nodes.find(x => x.id === id); return nd?.kind === 'lpoint' ? Number(/L([1-5])\b/.exec(nd.name ?? '')?.[1] ?? /l([1-5])$/.exec(id)?.[1] ?? 0) : 0; };
    // In a moon's space, its L-points are fixed spots, not orbits: L1 up (towards the planet), L2 down.
    const lpKey = (key: Id) => moonView && lNum(key) > 0;
    const ringKeys = zm.rings.filter(k => !lpKey(k));
    const ownKeys = ringKeys.filter(isBand), moonKeys = ringKeys.filter(k => !isBand(k) && !atmo(k));
    const n = zm.visits.length, ends = (fromLabel ? 1 : 0) + (toLabel ? 1 : 0);
    // The near half of the orbits when the course fits there; the whole orbits, centred, when the names
    // would collide (a busy course, such as many trips back and forth).
    const geom = (fullAsked: boolean, spread: number) => {
      const full = fullAsked || moonView; // a moon's space always centred: L1 needs the room above
      const VH = full ? FULL_H : H, cx = W / 2, cy = full ? VH / 2 : 40;
      // The body's own orbits hug it; its moons spread out beyond.
      const ownRy = (k: Id) => 62 + ownKeys.indexOf(k) * 24;
      const moonInner = ownKeys.length ? ownRy(ownKeys[ownKeys.length - 1]) + 70 : 110, moonOuter = full ? VH / 2 - 55 : H - 80;
      const moonRy = (k: Id) => { const i = moonKeys.indexOf(k); return moonKeys.length > 1 ? moonInner + (i * (moonOuter - moonInner)) / (moonKeys.length - 1) : moonKeys.length ? Math.max(moonInner, (moonInner + moonOuter) / 2) : moonInner; };
      // The atmosphere, the lowest orbit there is: just outside the planet, inside its own orbits.
      const ry1 = (k: Id) => atmo(k) ? ATMO_RY : isBand(k) ? ownRy(k) : moonRy(k);
      const g = { ry: ry1, rx: (k: Id) => ry1(k) * 1.75 };
      // In a moon's space the course comes and goes on the planet's side (up): its visits on the top half.
      const ang = zm.visits.map(s => (moonView ? -1 : 1) * spreadAngle(s.step, n, spread));
      const lr = (ownKeys.length ? ownRy(ownKeys[ownKeys.length - 1]) : 40) + 70;
      const lpAt = (key: Id) => lNum(key) === 1 ? { x: cx, y: cy - lr } : lNum(key) === 2 ? { x: cx, y: cy + lr } : { x: cx + lr * 1.75, y: cy };
      const pos = zm.visits.map((s, k) => s.atCentre ? { x: cx, y: cy } : lpKey(s.key) ? lpAt(s.key) : { x: cx + g.rx(s.key) * Math.cos(ang[k]), y: cy + g.ry(s.key) * Math.sin(ang[k]) });
      const labelled = pos.filter((_, k) => !zm.visits[k].atCentre && !isBand(zm.visits[k].key) && !lpKey(zm.visits[k].key) && !atmo(zm.visits[k].key));
      return { VH, cx, cy, g, ang, pos, lr, gap: closest(labelled) };
    };
    // A pass through the atmosphere climbs out to the next stop, often just above it: on a short course,
    // wider steps leave the climb room.
    const roomy = n <= 3 && zm.visits.some(v => atmo(v.key));
    let G = geom(false, roomy ? 50 * (n - 1) : Math.min(80, 28 * (n - 1)));
    // Going further round: a set step per visit, squeezing only once that would go all the way round.
    if (G.gap < MIN_GAP) {
      // The lines in and out run tangent to the orbit they meet, so they cross the outermost orbit some
      // way along from where they touch: leave a gap that wide (and a little more) for them to pass through
      // without cutting across the visits.
      const g0 = geom(true, 0).g, outerRy = Math.max(...ringKeys.map(g0.ry));
      const reach = (k: number) => zm.visits[k].atCentre ? 0 : Math.acos(Math.min(1, g0.ry(zm.visits[k].key) / outerRy)) * 180 / Math.PI + 20;
      const room = Math.max(fromLabel ? reach(0) : 0, toLabel ? reach(n - 1) : 0);
      const cap = Math.min(fullCap(n, ends), 360 - room);
      for (let spread = Math.min(cap, fullSpread(n, ends)); ; spread += 10) { G = geom(true, Math.min(spread, cap)); if (G.gap >= MIN_GAP || spread >= cap) break; }
    }
    // Traction-drive spirals in a planet's space (a moon's has spirals everywhere already): they wind
    // round the planet, so they need the whole picture, centred.
    const spiralOf = (stop: number) => moonView ? undefined : spirals?.find(x => x.stop === stop && !x.leaving && (!x.crossing || x.crossing.into));
    // Leaving the last stop for another planet: winding out past the outermost orbit.
    const lastStopHere = offset + stops.length - 1;
    const leaveMark = !moonView && toLabel ? spirals?.find(x => x.leaving && x.stop === lastStopHere) : undefined;
    if ((zm.visits.some((v, k) => !v.atCentre && spiralOf(zStarts[k])) || leaveMark) && G.VH !== FULL_H) G = geom(true, fullSpread(n, ends));
    const { VH, cx, cy, g, ang, pos, lr } = G;
    // Aerocapture: a visit whose stops are all reached through the body's atmosphere.
    const aeroVisit = (k: number) => allIn(aero, zStarts[k], zm.visits[k].stops.length);
    // In a moon's space the course flows one way round, prograde (counterclockwise), the stops laid out
    // by that flow: L1 and L2 have fixed places (up and down), so reaching one means carrying on round
    // to it; a stay in an orbit takes the next place along, its spot on the orbit meaning nothing. Lines
    // between them are spirals along the flow. If the flow would come back over itself (more than about
    // a full turn), the visit is split into pages at its stays in an orbit: excursions, each starting
    // its own turn.
    const DW = 6, STEP = 45;
    const bandVisit = (k: number) => !zm.visits[k].atCentre && isBand(zm.visits[k].key);
    const flow = (s: number, e: number) => {
      const phi: number[] = []; let cur: number | undefined;
      for (let k = s; k <= e; k++) {
        const v = zm.visits[k];
        if (v.atCentre) { phi[k] = NaN; continue; }
        const L = lpKey(v.key) ? lNum(v.key) : 0;
        let p: number;
        if (cur === undefined) p = L === 1 ? 90 : L === 2 ? 270 : 40;
        else if (L === 1 || L === 2) { const t = L === 1 ? 90 : 270; p = t + 360 * Math.ceil((cur + 20 - t) / 360); }
        else p = cur + STEP;
        phi[k] = p; cur = p;
      }
      return phi;
    };
    const ranges: [number, number][] = [];
    if (moonView) {
      for (let s = 0; ;) {
        const phi = flow(s, n - 1), first = phi.slice(s).find(x => Number.isFinite(x));
        let cut = -1;
        // Where the flow first comes back over itself: break at the last stay in an orbit before it, or,
        // if this excursion is itself that long, at the stay that ends it.
        if (first !== undefined) for (let k = s + 1; k < n; k++) if (phi[k] - first > 320) {
          for (let b = k - 1; b > s; b--) if (bandVisit(b)) { cut = b; break; }
          if (cut < 0) for (let b = k; b < n - 1; b++) if (bandVisit(b)) { cut = b; break; }
          break;
        }
        if (cut < 0) { ranges.push([s, n - 1]); break; }
        ranges.push([s, cut]); s = cut;
      }
    } else ranges.push([0, n - 1]);
    const pageCount = ranges.length, pg = Math.min(page, pageCount - 1), [pageFrom, pageTo] = ranges[pg];
    const vis = (k: number) => k >= pageFrom && k <= pageTo;
    const phiOf = moonView ? flow(pageFrom, pageTo) : [];
    if (moonView) for (let k = pageFrom; k <= pageTo; k++) if (!zm.visits[k].atCentre) {
      ang[k] = -phiOf[k] * Math.PI / 180;
      if (bandVisit(k)) pos[k] = polarPt({ phi: phiOf[k], r: g.ry(zm.visits[k].key) }, { x: cx, y: cy });
    }
    const polarOf = (k: number, end: 'in' | 'out'): Polar => bandVisit(k) ? { phi: phiOf[k] + (end === 'in' ? -DW : DW), r: g.ry(zm.visits[k].key) } : { phi: phiOf[k], r: lr };
    // A body visited three times or more is named once, at its last visit; the earlier ones just numbered.
    const quiet = (s: typeof zm.visits[number]) => s.ghost && zm.visits.filter(x => x.key === s.key).length >= 3;
    const c = { x: cx, y: cy };
    // Where on its visit a stop is: the moon itself, or one of its Lagrange points beside it.
    // A point on visit k's orbit, deg further along it (ahead) from the visit's place.
    const along = (k: number, deg: number): Pt => { const a = ang[k] - deg * Math.PI / 180, key = zm.visits[k].key; return { x: cx + g.rx(key) * Math.cos(a), y: cy + g.ry(key) * Math.sin(a) }; };
    // A visit only to its body's L4 or L5 has the point in the visit's place, and the body beside it:
    // behind L4, ahead of L5 (so a trip to L4 and then L5 doesn't put the two points on top of each other).
    const only = (k: number, L: number) => zm.visits[k].stops.every(id => lNum(id) === L);
    const bodyAt = (k: number): Pt => only(k, 4) ? along(k, -5) : only(k, 5) ? along(k, 5) : pos[k];
    const stopPos = (k: number, stop: Id): Pt => {
      const s = zm.visits[k], L = lNum(stop);
      // L1 and L2 sit at the edge of the moon's own pull: at this level, a visit to the moon (the step
      // further in tells them apart, as it does LLO from a higher lunar orbit).
      if (!L || L <= 2 || s.atCentre || lpKey(s.key)) return pos[k];
      const p = pos[k], out = { x: p.x - cx, y: p.y - cy }, ol = Math.hypot(out.x, out.y) || 1;
      if ((L === 4 || L === 5) && only(k, L)) return p;
      const along1 = (deg: number) => along(k, deg);
      if (L === 1) return { x: p.x - (out.x / ol) * 30, y: p.y - (out.y / ol) * 30 };
      if (L === 2) return { x: p.x + (out.x / ol) * 30, y: p.y + (out.y / ol) * 30 };
      if (L === 4) return along1(14);
      if (L === 5) return along1(-14);
      // L3, on the far side of the planet from its body: drawn alone where the visit is, no body with it.
      return only(k, 3) ? p : along1(-40);
    };
    // A stay in one of the body's own orbits (a band) is a short stretch of it, not a point: the course
    // arrives a little behind the visit's place and leaves a little ahead, the dwell between. It keeps a
    // line coming in from crossing the next one going out.
    const stepDeg = n > 1 ? Math.abs(ang[0] - ang[n - 1]) * 180 / Math.PI / (n - 1) : 0;
    const DWELL = moonView ? DW : n > 1 ? Math.min(4, stepDeg * 0.3) : 10; // a lone stay has the room to itself
    // An L-point's name on the line from the planet through it: beyond it (away: 1), or short of it (-1, L1's).
    const lpLabel = (q: Pt, away: 1 | -1) => {
      const ox = (q.x - cx) / g.rx(zm.rings[zm.rings.length - 1] ?? body), oy = (q.y - cy) / g.ry(zm.rings[zm.rings.length - 1] ?? body);
      const l = Math.hypot(ox, oy) || 1, dx = (ox / l) * away, dy = (oy / l) * away;
      return { x: q.x + dx * 18, y: q.y + dy * 16 + 4 + (dy > 0.3 ? 4 : 0), textAnchor: (dx > 0.35 ? 'start' : dx < -0.35 ? 'end' : 'middle') as 'start' | 'end' | 'middle' };
    };
    const dwell = (k: number) => !zm.visits[k].atCentre && isBand(zm.visits[k].key) ? DWELL : 0;
    const firstAt = (k: number) => dwell(k) ? along(k, -dwell(k)) : stopPos(k, zm.visits[k].stops[0]);
    const lastAt = (k: number) => dwell(k) ? along(k, dwell(k)) : stopPos(k, zm.visits[k].stops[zm.visits[k].stops.length - 1]);
    const gap = (k: number, stop: Id) => zm.visits[k].atCentre ? 26 : isBand(zm.visits[k].key) ? 3 : lNum(stop) ? 11 : 15;

    // In and out: straight lines along the orbit met, turned a few degrees so they stay outside it. The
    // simple course meets an orbit where it is moving faster than the orbit (arriving from outside the
    // system or leaving it), which makes that point the low point (periapsis) of its own path: it runs
    // tangent there and stays outside the orbit before and after.
    const TURN = 10 * Math.PI / 180;
    const toEdge = (p: Pt, d: Pt): Pt => {
      const m = 10, ts = [
        d.x > 0 ? (W - m - p.x) / d.x : d.x < 0 ? (m - p.x) / d.x : Infinity,
        d.y > 0 ? (VH - m - p.y) / d.y : d.y < 0 ? (m + 14 - p.y) / d.y : Infinity,
      ];
      const t = Math.min(...ts.filter(x => x > 0));
      return { x: p.x + d.x * t, y: p.y + d.y * t };
    };
    const rot = (q: Pt, a: number): Pt => ({ x: q.x * Math.cos(a) - q.y * Math.sin(a), y: q.x * Math.sin(a) + q.y * Math.cos(a) });
    const lineFor = (k: number, dir: 'in' | 'out') => {
      const s = zm.visits[k], stop = dir === 'in' ? s.stops[0] : s.stops[s.stops.length - 1];
      const p = dir === 'in' ? firstAt(k) : lastAt(k), r = gap(k, stop);
      let d: Pt;
      if (s.atCentre) d = dir === 'in' ? { x: 0.8, y: -0.6 } : { x: 0.8, y: 0.6 };
      else {
        // Tangent to the orbit met: a band's, or, for a moon's L1 or L2, the turn of the flow through it.
        // In a moon's space the lines in and out go wherever that tangent points, off into the planet's
        // space: they keep the orbital look and give up pointing at the planet.
        const rxk = lpKey(s.key) ? lr * 1.75 : g.rx(s.key), ryk = lpKey(s.key) ? lr : g.ry(s.key);
        const a = ang[k] + (dir === 'in' ? 1 : -1) * dwell(k) * Math.PI / 180, tx = rxk * Math.sin(a), ty = -ryk * Math.cos(a), tl = Math.hypot(tx, ty) || 1;
        const T = { x: tx / tl, y: ty / tl };
        const out = { x: p.x - cx, y: p.y - cy };
        const plus = rot(T, TURN), minus = rot(T, -TURN);
        const dot = (q: Pt) => q.x * out.x + q.y * out.y;
        const outward = dot(plus) > dot(minus) ? plus : minus, inward = outward === plus ? minus : plus;
        d = dir === 'in' ? inward : outward;
      }
      if (dir === 'in') {
        const from = toEdge(p, { x: -d.x, y: -d.y }), end = { x: p.x - d.x * r, y: p.y - d.y * r };
        return { d: `M${from.x},${from.y} L${end.x},${end.y}`, p0: from, p1: end, label: from, anchor: (from.x < W / 2 ? 'start' : 'end') as 'start' | 'end' };
      }
      const start = { x: p.x + d.x * r, y: p.y + d.y * r }, to = toEdge(p, d);
      return { d: `M${start.x},${start.y} L${to.x},${to.y}`, p0: start, p1: to, label: to, anchor: (to.x < W / 2 ? 'start' : 'end') as 'start' | 'end' };
    };
    // The name of where a line in comes from (or goes to), and its cost stacked beyond it: beside the
    // line's end at the edge, on whichever side keeps both clearest of the line (and inside the picture).
    const labelBy = (l: { label: Pt; p0: Pt; p1: Pt; anchor: 'start' | 'end' }, text: string, cost?: string) => {
      const E = l.label, w = Math.max(text.length, cost?.length ?? 0) * 6.3;
      const vx = l.p1.x - l.p0.x, vy = l.p1.y - l.p0.y, vl = vx * vx + vy * vy || 1;
      const off = (q: Pt) => { const t = Math.max(0, Math.min(1, ((q.x - l.p0.x) * vx + (q.y - l.p0.y) * vy) / vl)); return Math.hypot(q.x - l.p0.x - t * vx, q.y - l.p0.y - t * vy); };
      let best: { x: number; y: number; textAnchor: 'start' | 'end'; costY: number; score: number } | undefined;
      // In order of preference, nearest the end first; the first well clear of the line (a squiggle
      // included) wins, else the clearest.
      const spots: [number, number][] = [[1, -10], [-1, -10], [1, 16], [-1, 16], [1, -26], [-1, -26], [1, 32], [-1, 32]];
      for (const [sx, dy] of spots) {
        const sy = dy < 0 ? -1 : 1, x = E.x + sx * 8, y = E.y + dy, costY = sy < 0 ? y - 15 : y + 15;
        const x0 = sx > 0 ? x : x - w, x1 = x0 + w, top = Math.min(y, cost ? costY : y) - 11, bot = Math.max(y, cost ? costY : y) + 2;
        if (x0 < 4 || x1 > W - 4 || top < 4 || bot > VH - 2) continue;
        const score = Math.min(...[x0, (x0 + x1) / 2, x1].flatMap(px => [top, (top + bot) / 2, bot].map(py => off({ x: px, y: py }))));
        if (score >= 8) return { x, y, textAnchor: (sx > 0 ? 'start' : 'end') as 'start' | 'end', costY };
        if (!best || score > best.score) best = { x, y, textAnchor: sx > 0 ? 'start' : 'end', costY, score };
      }
      if (best) return best;
      const f = labelAt(l);
      return { ...f, costY: l.label.y < 40 ? f.y + 15 : f.y - 15 };
    };
    const labelAt = (l: { label: Pt; anchor: 'start' | 'end' }) => {
      if (l.label.y < 40) {
        const left = l.label.x < W / 2;
        return left && l.label.x > 120 ? { x: l.label.x - 8, y: l.label.y + 14, textAnchor: 'end' as const }
          : !left && l.label.x < W - 120 ? { x: l.label.x + 8, y: l.label.y + 14, textAnchor: 'start' as const }
          : { x: Math.min(W - 12, Math.max(12, l.label.x)), y: l.label.y + 22, textAnchor: l.anchor };
      }
      return { x: Math.min(W - 12, Math.max(12, l.label.x)), y: l.label.y - (l.label.y > VH - 40 ? 20 : 10), textAnchor: l.anchor };
    };
    let inLine = fromLabel && pageFrom === 0 ? lineFor(0, 'in') : undefined;
    let outLine = toLabel && pageTo === n - 1 ? lineFor(n - 1, 'out') : undefined;
    // Where a point is in the planet's space as a spiral sees it: its angle (deg, counterclockwise) and
    // distance (as an orbit's half-height).
    const polarAt = (p: Pt): Polar => ({ phi: Math.atan2(-(p.y - cy), (p.x - cx) / 1.75) * 180 / Math.PI, r: Math.hypot((p.x - cx) / 1.75, p.y - cy) });
    // A spiral from a to b, at least two-thirds of a turn (how many turns means nothing; enough to read
    // as a spiral). Every spiral turns counterclockwise, the way the course flows round the planet, so it
    // leaves a stop on the side the next step lies, as any line does; inward and outward spirals are
    // mirror images in shape, and told apart by colour.
    const MIN_TURN = 240;
    const windTo = (a: Polar, b: Polar): Polar => ({ ...b, phi: b.phi + 360 * Math.ceil((a.phi + MIN_TURN - b.phi) / 360) });
    // A spiral arriving from outside: it starts beyond the outermost orbit shown, a turn and a half out,
    // and the line in runs to its start, along it.
    const arrMark = inLine && !zm.visits[0].atCentre ? spiralOf(zStarts[0]) : undefined;
    let arrSpiral: { d: string; mid: Pt } | undefined;
    if (inLine && arrMark) {
      // Well outside the outermost orbit shown (a tour or a capture before it ends further out still).
      const outer = Math.max(...ringKeys.map(g.ry)), R0 = Math.min(outer + 70, VH / 2 - 30), turn = -1; // counterclockwise, as every spiral
      const E = polarAt(firstAt(0));
      const S: Polar = { phi: E.phi + turn * 540, r: R0 }, Sp = polarPt(S, c), next = polarPt({ phi: S.phi - turn * 2, r: S.r + (E.r - S.r) * 2 / 540 }, c);
      const bl = Math.hypot(Sp.x - next.x, Sp.y - next.y) || 1, back = { x: (Sp.x - next.x) / bl, y: (Sp.y - next.y) / bl }, from = toEdge(Sp, back);
      arrSpiral = spiralGeom({ a: S, b: E, c }, 0, gap(0, zm.visits[0].stops[0]) + 2);
      inLine = { d: `M${from.x},${from.y} L${Sp.x},${Sp.y}`, p0: from, p1: Sp, label: from, anchor: from.x < W / 2 ? 'start' : 'end' };
    }
    // A spiral leaving for outside: from the last stop, winding out a turn and a half to beyond the
    // outermost orbit shown, and the line out running on from its end.
    let depSpiral: { d: string; mid: Pt } | undefined;
    if (outLine && leaveMark && !zm.visits[n - 1].atCentre) {
      const outer = Math.max(...ringKeys.map(g.ry)), R1 = Math.min(outer + 70, VH / 2 - 30);
      const A = polarAt(lastAt(n - 1));
      const B: Polar = { phi: A.phi + 540, r: R1 }, Bp = polarPt(B, c), prev = polarPt({ phi: B.phi - 2, r: B.r - (B.r - A.r) * 2 / 540 }, c);
      const bl = Math.hypot(Bp.x - prev.x, Bp.y - prev.y) || 1, fwd = { x: (Bp.x - prev.x) / bl, y: (Bp.y - prev.y) / bl }, to = toEdge(Bp, fwd);
      depSpiral = spiralGeom({ a: A, b: B, c }, gap(n - 1, zm.visits[n - 1].stops[zm.visits[n - 1].stops.length - 1]), 0);
      outLine = { d: `M${Bp.x},${Bp.y} L${to.x},${to.y}`, p0: Bp, p1: to, label: to, anchor: to.x < W / 2 ? 'start' : 'end' };
    }
    // Zooming into visit k (a moon): its space, coming from the stop before and going on to the next.
    const frameFor = (k: number): Frame => {
      const v = zm.visits[k], prev = zm.visits[k - 1], next = zm.visits[k + 1];
      const nameOf = (x: typeof v, stop: Id) => x.atCentre || isBand(x.key) ? nodeName(world, stop) : x.label;
      return { body: v.key, stops: v.stops, offset: zStarts[k], ghost: v.ghost,
        from: prev ? `from ${nameOf(prev, prev.stops[prev.stops.length - 1])}` : fromLabel,
        to: next ? `to ${nameOf(next, next.stops[0])}` : toLabel };
    };
    const fly = (k: number) => k > 0 && k < n - 1 && !zm.visits[k].atCentre && allFlyby(zStarts[k], zm.visits[k].stops.length);
    // A flyby at the edge of the picture: the first stop, passed on the way in from outside, or the
    // last, passed on the way out. The line from (or to) outside runs on past it, with no arrowhead.
    const flyEnd = (k: number) => ((k === 0 && !!fromLabel) || (k === n - 1 && !!toLabel)) && !zm.visits[k].atCentre && allFlyby(zStarts[k], zm.visits[k].stops.length);
    // A spiral arriving at visit k + 1 from visit k, both in the planet's space.
    const legMark = (k: number) => zm.visits[k].atCentre || zm.visits[k + 1].atCentre ? undefined : spiralOf(zStarts[k + 1]);
    const xs: CostX[] = withFlybys(zm.visits.slice(1).map((s, k) => { const sa = zm.visits[k]; return { a: lastAt(k), b: firstAt(k + 1),
      spiral: moonView && !sa.atCentre && !s.atCentre ? { a: polarOf(k, 'out'), b: polarOf(k + 1, 'in'), c: { x: cx, y: cy } }
        : legMark(k) ? { a: polarAt(lastAt(k)), b: windTo(polarAt(lastAt(k)), polarAt(firstAt(k + 1))), c: { x: cx, y: cy } } : undefined,
      tone: legMark(k)?.dir,
      r0: gap(k, sa.stops[sa.stops.length - 1]), r1: gap(k + 1, s.stops[0]) + 2, cost: legMark(k)?.dv ?? wholeLeg(zStarts[k + 1] - 1),
      from: sa.stops[sa.stops.length - 1], to: s.stops[0],
      clear: moonView && !sa.atCentre && !s.atCentre ? (ownKeys.length ? g.ry(ownKeys[ownKeys.length - 1]) : 30) + 18 : undefined,
      // (The dogleg round a moon to its L1 or L2 belongs to the step further in, inside the moon's space.)
      around: undefined, noArrow: k + 1 === n - 1 && flyEnd(n - 1) } as CostX; }).filter((_, k) => vis(k) && vis(k + 1)), j => fly(j + pageFrom), j => pos[j + pageFrom], j => aeroVisit(j + pageFrom));
    // Passing through a moon's atmosphere on the way in from outside: the line in and the one on from the
    // moon become one, dipping through it.
    // (Not when a spiral leaves the moon: the line in ends at it, and the spiral starts there.)
    const dipIn = !!inLine && !moonView && n > 1 && flyEnd(0) && aeroVisit(0) && xs.length > 0 && !xs[0].spiral;
    if (dipIn && inLine) xs[0] = { ...xs[0], a: inLine.p0, via: xs[0].a, dip: true, r0: 0 };
    // Through the planet's atmosphere: the line touches it, as at the low point of an orbit, turning
    // round the planet, and climbs back out.
    const atmoPts = new Set(pos.filter((_, k) => atmo(zm.visits[k].key)));
    xs.forEach((x, k) => { if (x.dip && x.via && atmoPts.has(x.via)) xs[k] = { ...x, depth: 0, toward: c }; });
    // Captured into an orbit of this moon by its atmosphere (in its own space): the line in dips through
    // the moon and climbs to the orbit.
    const dipCentre = !!inLine && moonView && !zm.visits[0].atCentre && !!aero?.includes(zStarts[0]);
    const inPath = !inLine ? undefined : dipCentre ? aeroGeom(inLine.p0, c, firstAt(0), 0, gap(0, zm.visits[0].stops[0]) + 2, 17).d : inLine.d;
    // Moon tours, in the planet's space: a squiggle near the edge on the line in (or out).
    const lastStop = zStarts[n - 1] + zm.visits[n - 1].stops.length - 1;
    const tourIn = inLine && !moonView ? tours?.find(t => t.dir === 'in' && t.stop === zStarts[0]) : undefined;
    const tourOut = outLine && !moonView ? tours?.find(t => t.dir === 'out' && t.stop === lastStop) : undefined;
    const sqIn = tourIn && inLine ? squiggleGeom(inLine.p0, inLine.p1, 34, 60) : undefined;
    const sqOut = tourOut && outLine ? squiggleGeom(outLine.p0, outLine.p1, 34, 60, true) : undefined;
    // The tour's note beside its squiggle: on the side away from the line's own label, if it has one,
    // else away from the planet.
    const tourNote = (q: ReturnType<typeof squiggleGeom>, t: TourMark, avoid?: Pt) => {
      const at = (side: number) => ({ x: q.mid.x + q.nrm.x * side * 18, y: q.mid.y + q.nrm.y * side * 18 + 4 });
      const side = avoid ? (Math.hypot(at(1).x - avoid.x, at(1).y - avoid.y) >= Math.hypot(at(-1).x - avoid.x, at(-1).y - avoid.y) ? 1 : -1)
        : q.nrm.x * (q.mid.x - cx) + q.nrm.y * (q.mid.y - cy) >= 0 ? 1 : -1;
      const p = at(side);
      return <text className="cm-sub cm-tour" x={p.x} y={p.y} textAnchor="middle">{t.note ?? 'moon tour'}</text>;
    };
    // Only what is burned in this picture: stopping on the way in, starting on the way out.
    const inCost = fromLabel ? arriving(offset - 1) : undefined, outCost = toLabel ? leaving(offset + stops.length - 1) : undefined;
    const above = (k: number) => (k > 0 && pos[k - 1].y > pos[k].y + 8) || (k === 0 && n > 1 && pos[1].y > pos[0].y + 8);
    const centreStops = zm.visits.filter((s, k) => s.atCentre && vis(k));
    const bands = new Set(zm.visits.filter(s => !s.atCentre && isBand(s.key)).map(s => s.key));
    return <>{pageCount > 1 && <div className="cm-pager small">
      <button className="link" disabled={pg === 0} onClick={() => setPage?.(pg - 1)}>‹ earlier</button>
      <span> excursion {pg + 1} of {pageCount}: stops {pageFrom + 1}–{pageTo + 1} </span>
      <button className="link" disabled={pg === pageCount - 1} onClick={() => setPage?.(pg + 1)}>later ›</button>
    </div>}<svg viewBox={`0 0 ${W} ${VH}`} role="img" aria-label={`Inside ${bodyName(world, body)}'s space: ${zm.visits.map(s => s.label).join(' to ')}`}>
      <Defs />
      {ringKeys.map(k => atmo(k) ? <ellipse key={k} className="cm-atmo-band" cx={cx} cy={cy} rx={g.rx(k)} ry={g.ry(k)} /> : bands.has(k)
        ? <ellipse key={k} className="cm-band" cx={cx} cy={cy} rx={g.rx(k)} ry={g.ry(k)} />
        : <ellipse key={k} className="cm-ring" cx={cx} cy={cy} rx={g.rx(k)} ry={g.ry(k)} />)}
      {/* Named just inside the band, below the body: the course's lines only meet it from outside. */}
      {/* Each stay in a band: the stretch of it between arriving and leaving. */}
      {zm.visits.map((s, k) => {
        if (!dwell(k) || !vis(k)) return null;
        const p0 = firstAt(k), p1 = lastAt(k);
        // Where a page picks up from the one before, or hands on to the next (not arriving from or leaving
        // for outside): amber, to catch the eye.
        const seam = (k === pageFrom && pageFrom > 0) || (k === pageTo && pageTo < n - 1);
        return <path key={'dw' + k} className={'cm-dwell' + (seam ? ' seam' : '')} d={`M${p0.x},${p0.y} A${g.rx(s.key)},${g.ry(s.key)} 0 0 0 ${p1.x},${p1.y}`} />;
      })}
      {/* With an atmosphere inside them the lines climb out through the bands' bottoms: their names go to the side. */}
      {[...bands].map(k => ringKeys.some(atmo)
        ? <text key={k} className="cm-band-name" x={cx + g.rx(k) + 10} y={cy + 4} textAnchor="start">{nodeName(world, k)}</text>
        : <text key={k} className="cm-band-name" x={cx} y={cy + g.ry(k) - 12} textAnchor="middle">{nodeName(world, k)}</text>)}
      <circle className={body === 'sun' ? 'cm-sun' : 'cm-centre'} cx={cx} cy={cy} r={22} />
      {/* In a moon's space lines pass on either side, so its name goes under it. */}
      <text className="cm-centre-name" x={moonView ? cx : cx + 30} y={moonView ? cy + 38 : cy + 5} textAnchor={moonView ? 'middle' : 'start'}>{bodyName(world, body)}{centreStops.length ? ` · ${centreStops.map(s => stopsText(s.stops)).join(', ')}` : ''}</text>
      {zm.visits.map((s, k) => vis(k) && !s.atCentre && !isBand(s.key) && !atmo(s.key) && aeroVisit(k) ? <circle key={'at' + k} className="cm-atmo" cx={bodyAt(k).x} cy={bodyAt(k).y} r={21} /> : null)}
      {dipCentre && <circle className="cm-atmo" cx={cx} cy={cy} r={31} />}
      {arrSpiral && arrMark && <><path className={`cm-leg cm-spiral-${arrMark.dir}`} d={arrSpiral.d} markerEnd={`url(#cm-arrow-${arrMark.dir})`} />
        {arrMark.dv !== undefined && <CostText x={arrSpiral.mid.x} y={arrSpiral.mid.y + 4} text={fmt(arrMark.dv)} />}</>}
      {inLine && <>{!dipIn && <path className={'cm-leg' + (arrSpiral && arrMark?.crossing ? ' cm-spiral-in' : '')} d={sqIn ? sqIn.d : inPath} markerEnd={flyEnd(0) || arrSpiral ? undefined : 'url(#cm-arrow)'} />}
        {(() => { const l = labelBy(inLine, fromLabel ?? '', inCost !== undefined ? fmt(inCost) : undefined); return <>
          {sqIn && tourIn && tourNote(sqIn, tourIn, { x: l.x, y: l.y })}
          <text className="cm-sub" x={l.x} y={l.y} textAnchor={l.textAnchor}>{fromLabel}</text>
          {inCost !== undefined && <CostText x={l.x} y={l.costY} anchor={l.textAnchor} text={fmt(inCost)} />}</>; })()}</>}
      {depSpiral && leaveMark && <path className="cm-leg cm-spiral-out" d={depSpiral.d} />}
      {outLine && <><path className={'cm-leg' + (depSpiral ? ' cm-spiral-out' : '')} d={sqOut ? sqOut.d : outLine.d} markerEnd={depSpiral ? 'url(#cm-arrow-out)' : 'url(#cm-arrow)'} />
        {sqOut && tourOut && tourNote(sqOut, tourOut)}{(() => { const l = labelBy(outLine, toLabel ?? '', outCost !== undefined ? fmt(outCost) : undefined); return <>
          <text className="cm-sub" x={l.x} y={l.y} textAnchor={l.textAnchor}>{toLabel}</text>
          {outCost !== undefined && <CostText x={l.x} y={l.costY} anchor={l.textAnchor} text={fmt(outCost)} />}</>; })()}</>}
      {xs.map((x, k) => x.dip ? null : <Leg key={k} x={x} c={c} />)}
      {zm.visits.map((s, k) => {
        if (s.atCentre || isBand(s.key) || !vis(k)) return null;
        // A pass through the atmosphere: a mark where the line touches it (unnumbered, as a stay in an orbit is).
        if (atmo(s.key)) { const q = pos[k]; return <g key={k} className="cm-aero-pass">
          <title>{k + 1}. Aerocapture through {bodyName(world, body)}'s atmosphere</title>
          <circle className="cm-aero-dot" cx={q.x} cy={q.y} r={3} />
        </g>; }
        // A moon's own L1 or L2, in its space: a halo where it sits, named beside it.
        if (lpKey(s.key)) {
          // One halo for each point on this page, numbered with every visit to it.
          const same = zm.visits.map((_x, j) => j).filter(j => vis(j) && zm.visits[j].key === s.key);
          if (same[0] !== k) return null;
          const nums = same.map(j => j + 1).join(', ');
          const q = pos[k]; return <g key={k} className="cm-lpoint">
          <title>{nodeName(world, s.key)}</title>
          <ellipse className="cm-halo" cx={q.x} cy={q.y} rx={11} ry={6} />
          <circle className="cm-halo-dot" cx={q.x} cy={q.y} r={1.6} />
          {/* L1's name up and to the left (lines reach it from below and the right), L2's below right. */}
          {lNum(s.key) === 1 ? <text className="cm-sub" x={q.x - 16} y={q.y - 6} textAnchor="end">{nums}. L1</text>
            : <text className="cm-sub" x={q.x + 18} y={q.y + 18} textAnchor="start">{nums}. L{lNum(s.key)}</text>}
        </g>; }
        // Halos only for the points away from the moon (L3, L4, L5); L1 and L2 count as the moon itself.
        const lps = s.stops.filter(id => lNum(id) >= 3);
        const rest = s.stops.filter(id => lNum(id) < 3);
        // L3 alone: just the point, named for its body, which is on the far side of the planet.
        if (lps.length && lps.every(id => lNum(id) === 3)) { const q = pos[k]; return <g key={k} className={'cm-lpoint' + (s.ghost ? ' ghost' : '')}>
          <title>{nodeName(world, lps[0])}</title>
          <ellipse className="cm-halo" cx={q.x} cy={q.y} rx={11} ry={6} />
          <circle className="cm-halo-dot" cx={q.x} cy={q.y} r={1.6} />
          <text className="cm-sub" {...lpLabel(q, 1)}>{quiet(s) ? 'L3' : `${s.label} L3`}</text>
        </g>; }
        return <g key={k}>
          <Visit p={bodyAt(k)} step={rest.length ? k : undefined} onClick={open && !moonView && rest.length && !fly(k) && !flyEnd(k) ? () => open(frameFor(k)) : undefined} body={s.label} name={quiet(s) ? '' : s.label} sub={aeroVisit(k) ? 'aerocapture' : fly(k) || flyEnd(k) ? 'flyby' : quiet(s) ? '' : stopsText(rest, `${s.key}_orbit`)} ghost={s.ghost} labelAbove={above(k) || lps.some(id => [2, 5].includes(lNum(id)) || lNum(id) === 3)} />
          {lps.map(id => { const q = stopPos(k, id), L = lNum(id); return <g key={id} className={'cm-lpoint' + (s.ghost ? ' ghost' : '')}>
            <title>{nodeName(world, id)}</title>
            <ellipse className="cm-halo" cx={q.x} cy={q.y} rx={11} ry={6} />
            <circle className="cm-halo-dot" cx={q.x} cy={q.y} r={1.6} />
            <text className="cm-sub" {...lpLabel(q, L === 1 ? -1 : 1)}>L{L}</text>
          </g>; })}
        </g>;
      })}
      {/* Dips through an atmosphere over the body they pass: into it, not round it. */}
      {xs.map((x, k) => x.dip ? <Leg key={'dip' + k} x={x} c={c} /> : null)}
      <CostLabels xs={xs} c={c} fmt={fmt} />
    </svg></>;
  }
}
