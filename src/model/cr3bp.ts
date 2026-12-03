// The circular restricted three-body problem (CR3BP), planar, for a planet and one of its moons
// (or the Sun and a planet). An experiment for now: nothing in the game uses it yet.
//
// Units are the usual ones: the two bodies' distance is 1, their combined GM is 1 and the frame turns
// once per 2π, so the moon goes round once in 2π time units. The frame rotates with the bodies:
// the planet sits at (−μ, 0) and the moon at (1 − μ, 0), μ the moon's share of the mass. In this
// frame the Lagrange points stand still, and a path is the same whenever it is flown.
//
// State: [x, y, vx, vy]. With the state transition matrix (how a small change at the start moves the
// end) appended row by row: 20 numbers.

export interface CR3BP {
  mu: number;
  /** Kilometres per unit of distance, seconds per unit of time, km/s per unit of speed. */
  L: number; T: number; V: number;
}

export function cr3bp(gmPlanet: number, gmMoon: number, distanceKm: number): CR3BP {
  const gm = gmPlanet + gmMoon;
  const T = Math.sqrt(distanceKm ** 3 / gm);
  return { mu: gmMoon / gm, L: distanceKm, T, V: distanceKm / T };
}

export const DAY_S = 86400;
export const days = (s: CR3BP, t: number) => (t * s.T) / DAY_S;
export const kms = (s: CR3BP, v: number) => v * s.V;

/** The acceleration in the rotating frame (gravity, centrifugal and Coriolis). */
export function accel(mu: number, x: number, y: number, vx: number, vy: number): [number, number] {
  const dx1 = x + mu, dx2 = x - 1 + mu;
  const r1 = Math.hypot(dx1, y), r2 = Math.hypot(dx2, y);
  const k1 = (1 - mu) / r1 ** 3, k2 = mu / r2 ** 3;
  return [2 * vy + x - k1 * dx1 - k2 * dx2, -2 * vx + y - k1 * y - k2 * y];
}

export function deriv(mu: number) {
  return (_t: number, s: number[]): number[] => {
    const [ax, ay] = accel(mu, s[0], s[1], s[2], s[3]);
    return [s[2], s[3], ax, ay];
  };
}

/** With the state transition matrix: dΦ/dt = A Φ. */
export function derivSTM(mu: number) {
  return (_t: number, s: number[]): number[] => {
    const [x, y, vx, vy] = s;
    const dx1 = x + mu, dx2 = x - 1 + mu;
    const r1 = Math.hypot(dx1, y), r2 = Math.hypot(dx2, y);
    const r13 = r1 ** 3, r23 = r2 ** 3, r15 = r1 ** 5, r25 = r2 ** 5;
    const k1 = (1 - mu) / r13, k2 = mu / r23;
    const ax = 2 * vy + x - k1 * dx1 - k2 * dx2, ay = -2 * vx + y - k1 * y - k2 * y;
    const Uxx = 1 - k1 - k2 + (3 * (1 - mu) * dx1 * dx1) / r15 + (3 * mu * dx2 * dx2) / r25;
    const Uyy = 1 - k1 - k2 + (3 * (1 - mu) * y * y) / r15 + (3 * mu * y * y) / r25;
    const Uxy = (3 * (1 - mu) * dx1 * y) / r15 + (3 * mu * dx2 * y) / r25;
    const out = new Array<number>(20);
    out[0] = vx; out[1] = vy; out[2] = ax; out[3] = ay;
    // Φ row-major at s[4 + 4i + j]. A = [[0, I], [U, Ω]], Ω = [[0, 2], [−2, 0]].
    for (let j = 0; j < 4; j++) {
      const p0 = s[4 + j], p1 = s[8 + j], p2 = s[12 + j], p3 = s[16 + j];
      out[4 + j] = p2;
      out[8 + j] = p3;
      out[12 + j] = Uxx * p0 + Uxy * p1 + 2 * p3;
      out[16 + j] = Uxy * p0 + Uyy * p1 - 2 * p2;
    }
    return out;
  };
}

export const withSTM = (s: number[]) => [...s.slice(0, 4), 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const stmOf = (s: number[]): number[][] => [0, 1, 2, 3].map(i => s.slice(4 + 4 * i, 8 + 4 * i));

/** The Jacobi constant: the one quantity a ship coasting in this frame keeps. Higher: less energy. */
export function jacobi(mu: number, s: number[]): number {
  const [x, y, vx, vy] = s;
  const r1 = Math.hypot(x + mu, y), r2 = Math.hypot(x - 1 + mu, y);
  return x * x + y * y + (2 * (1 - mu)) / r1 + (2 * mu) / r2 - vx * vx - vy * vy;
}

// ---------- the integrator: Dormand–Prince 5(4), adaptive, with events ----------

type F = (t: number, y: number[]) => number[];

const A = [
  [],
  [1 / 5],
  [3 / 40, 9 / 40],
  [44 / 45, -56 / 15, 32 / 9],
  [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
  [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656],
  [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84],
];
const C = [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1];
const B4 = [5179 / 57600, 0, 7571 / 16695, 393 / 640, -92097 / 339200, 187 / 2100, 1 / 40];

function dpStep(f: F, t: number, y: number[], h: number): { y5: number[]; err: number[] } {
  const n = y.length, k: number[][] = [];
  for (let s = 0; s < 7; s++) {
    const ys = y.slice();
    for (let j = 0; j < s; j++) { const a = A[s][j]; if (a) for (let i = 0; i < n; i++) ys[i] += h * a * k[j][i]; }
    k.push(f(t + C[s] * h, ys));
  }
  const y5 = y.slice(), err = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s5 = 0, s4 = 0;
    for (let s = 0; s < 7; s++) { s5 += A[6][s] !== undefined ? (A[6][s] ?? 0) * k[s][i] : 0; s4 += B4[s] * k[s][i]; }
    y5[i] += h * s5;
    err[i] = h * (s5 - s4);
  }
  return { y5, err };
}

export interface IntegrateOpts {
  rtol?: number; atol?: number; maxSteps?: number;
  /** Stop where this changes sign (in the given direction, if any), after `after` time has passed. */
  event?: (t: number, y: number[]) => number; dir?: 1 | -1; after?: number;
  /** Stop early: crashed, wandered off. */
  abort?: (t: number, y: number[]) => boolean;
  /** Record the path, one point per accepted step. */
  record?: boolean;
}
export interface IntegrateResult { t: number; y: number[]; hit: boolean; aborted: boolean; steps: number; path?: { t: number; y: number[] }[] }

/** Integrates from t0 towards t1 (either way), stopping early at an event. */
export function integrate(f: F, y0: number[], t0: number, t1: number, o: IntegrateOpts = {}): IntegrateResult {
  const rtol = o.rtol ?? 1e-10, atol = o.atol ?? 1e-12, maxSteps = o.maxSteps ?? 200000;
  const sgn = t1 >= t0 ? 1 : -1;
  let t = t0, y = y0.slice(), h = sgn * Math.min(1e-3, Math.abs(t1 - t0) || 1e-3), steps = 0;
  const path = o.record ? [{ t, y: y.slice() }] : undefined;
  let g = o.event?.(t, y) ?? 0;
  const nState = Math.min(4, y.length); // step control on the state, not the STM
  while (sgn * (t1 - t) > 1e-14) {
    if (++steps > maxSteps) break;
    if (sgn * (t + h - t1) > 0) h = t1 - t;
    const { y5, err } = dpStep(f, t, y, h);
    let e = 0;
    for (let i = 0; i < nState; i++) e = Math.max(e, Math.abs(err[i]) / (atol + rtol * Math.max(Math.abs(y[i]), Math.abs(y5[i]))));
    if (e > 1 || !isFinite(e)) { h *= Math.max(0.1, 0.9 * Math.pow(e || 10, -0.2)); continue; }
    const tn = t + h;
    if (o.event) {
      const gn = o.event(tn, y5);
      const crossed = Math.sign(gn) !== Math.sign(g) && g !== 0 && (!o.dir || Math.sign(gn - g) === o.dir) && sgn * (tn - t0) > (o.after ?? 0);
      if (crossed) {
        // Bisect within the step, each try one step from the step's start (no bigger than the one accepted).
        let lo = 0, hi = h, yHit = y5;
        for (let k = 0; k < 60; k++) {
          const mid = (lo + hi) / 2, ym = dpStep(f, t, y, mid).y5, gm = o.event(t + mid, ym);
          if (Math.sign(gm) === Math.sign(g)) lo = mid; else { hi = mid; yHit = ym; }
          if (Math.abs(hi - lo) < 1e-15) break;
        }
        const yh = dpStep(f, t, y, hi).y5;
        path?.push({ t: t + hi, y: yh });
        return { t: t + hi, y: yh ?? yHit, hit: true, aborted: false, steps, path };
      }
      g = gn;
    }
    t = tn; y = y5;
    path?.push({ t, y: y.slice() });
    if (o.abort?.(t, y)) return { t, y, hit: false, aborted: true, steps, path };
    h *= Math.min(5, Math.max(0.2, 0.9 * Math.pow(e || 1e-10, -0.2)));
  }
  return { t, y, hit: false, aborted: false, steps, path };
}

// ---------- the Lagrange points ----------

export interface LPoints { L1: [number, number]; L2: [number, number]; L3: [number, number]; L4: [number, number]; L5: [number, number] }

export function lagrangePoints(mu: number): LPoints {
  const f = (x: number) => x - ((1 - mu) * (x + mu)) / Math.abs(x + mu) ** 3 - (mu * (x - 1 + mu)) / Math.abs(x - 1 + mu) ** 3;
  const root = (a: number, b: number) => {
    let fa = f(a);
    for (let i = 0; i < 200; i++) {
      const m = (a + b) / 2, fm = f(m);
      if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m;
    }
    return (a + b) / 2;
  };
  const e = 1e-9;
  return {
    L1: [root(-mu + e, 1 - mu - e), 0],
    L2: [root(1 - mu + e, 2), 0],
    L3: [root(-2, -mu - e), 0],
    L4: [0.5 - mu, Math.sqrt(3) / 2],
    L5: [0.5 - mu, -Math.sqrt(3) / 2],
  };
}

// ---------- planar Lyapunov orbits round L1 and L2 ----------

export interface Periodic { x0: number; vy0: number; T: number; C: number; which: 1 | 2; ax: number }

/** Half an orbit: from (x0, 0) heading across the x axis, to where it next crosses it. */
function halfOrbit(mu: number, x0: number, vy0: number) {
  return integrate(derivSTM(mu), withSTM([x0, 0, 0, vy0]), 0, 20, { event: (_t, s) => s[1], after: 1e-3 });
}

/**
 * The orbit through (x0, 0) that crosses the x axis square on both sides, by differential correction
 * on its starting speed (the symmetric orbit's half: vx = 0 where it crosses back).
 */
export function correctLyapunov(mu: number, which: 1 | 2, x0: number, vy0: number, xL: number): Periodic | null {
  let vy = vy0;
  for (let k = 0; k < 40; k++) {
    const r = halfOrbit(mu, x0, vy);
    if (!r.hit) return null;
    const s = r.y, P = stmOf(s);
    const [ax] = accel(mu, s[0], s[1], s[2], s[3]);
    const vxf = s[2], vyf = s[3];
    if (Math.abs(vxf) < 1e-11) return { x0, vy0: vy, T: 2 * r.t, C: jacobi(mu, [x0, 0, 0, vy]), which, ax: Math.abs(x0 - xL) };
    const d = P[2][3] - (ax * P[1][3]) / vyf;
    vy -= vxf / d;
  }
  return null;
}

/**
 * A family of Lyapunov orbits round L1 or L2, growing from the point outwards by `amplitudes` (how
 * far the orbit reaches back towards the planet from the point, in distance units), each orbit
 * guessed from the last two.
 */
export function lyapunovFamily(mu: number, which: 1 | 2, amplitudes: number[]): Periodic[] {
  const lp = lagrangePoints(mu), xL = (which === 1 ? lp.L1 : lp.L2)[0];
  const c2 = mu / Math.abs(xL - 1 + mu) ** 3 + (1 - mu) / Math.abs(xL + mu) ** 3;
  const w = Math.sqrt((2 - c2 + Math.sqrt(9 * c2 * c2 - 8 * c2)) / 2);
  const kappa = (w * w + 1 + 2 * c2) / (2 * w);
  const out: Periodic[] = [];
  for (const a of amplitudes) {
    let guess = kappa * a * w; // the linear orbit: x = xL − a cos ωt, y = κ a sin ωt
    if (out.length >= 2) {
      const [p, q] = out.slice(-2);
      guess = q.vy0 + ((q.vy0 - p.vy0) / (q.ax - p.ax)) * (a - q.ax);
    } else if (out.length === 1) guess = out[0].vy0 * (a / out[0].ax);
    const o = correctLyapunov(mu, which, xL - a, guess, xL);
    if (!o) break;
    out.push(o);
  }
  return out;
}

/** The orbit of the family with Jacobi constant C, if the family reaches it (C falls as the orbit grows). */
export function lyapunovAtC(mu: number, which: 1 | 2, C: number, family: Periodic[]): Periodic | null {
  const i = family.findIndex(o => o.C < C);
  if (i <= 0) return null;
  let lo = family[i - 1], hi = family[i];
  const lp = lagrangePoints(mu), xL = (which === 1 ? lp.L1 : lp.L2)[0];
  for (let k = 0; k < 40; k++) {
    const f = (C - lo.C) / (hi.C - lo.C);
    const a = lo.ax + f * (hi.ax - lo.ax), vy = lo.vy0 + f * (hi.vy0 - lo.vy0);
    const o = correctLyapunov(mu, which, xL - a, vy, xL);
    if (!o) return null;
    if (Math.abs(o.C - C) < 1e-10) return o;
    if (o.C > C) lo = o; else hi = o;
  }
  return null;
}

// ---------- stability and manifolds ----------

const matVec = (M: number[][], v: number[]) => M.map(r => r.reduce((a, m, j) => a + m * v[j], 0));
const norm = (v: number[]) => Math.hypot(...v);
const scale = (v: number[], k: number) => v.map(x => x * k);

function invert4(M: number[][]): number[][] {
  const n = 4, a = M.map((r, i) => [...r, ...[0, 1, 2, 3].map(j => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const k = a[r][c]; for (let j = 0; j < 2 * n; j++) a[r][j] -= k * a[c][j]; }
  }
  return a.map(r => r.slice(n));
}

/** The dominant eigenvalue and its eigenvector, by power iteration. */
function dominant(M: number[][]): { lambda: number; v: number[] } {
  let v = [1, 0.3, 0.2, 0.1], lambda = 0;
  for (let k = 0; k < 200; k++) {
    const w = matVec(M, v), n = norm(w);
    const sign = w.reduce((a, x, i) => a + x * v[i], 0) < 0 ? -1 : 1;
    lambda = sign * n;
    v = scale(w, 1 / n);
  }
  return { lambda, v };
}

export interface Stability { monodromy: number[][]; lambdaU: number; vU: number[]; vS: number[] }

/** The monodromy matrix (Φ after one period) and its unstable and stable directions. */
export function stability(mu: number, o: Periodic): Stability {
  const r = integrate(derivSTM(mu), withSTM([o.x0, 0, 0, o.vy0]), 0, o.T, { rtol: 1e-12, atol: 1e-13 });
  const M = stmOf(r.y);
  const u = dominant(M), s = dominant(invert4(M));
  return { monodromy: M, lambdaU: u.lambda, vU: u.v, vS: s.v };
}

export interface ManifoldPoint { t: number; y: number[]; tau: number }

/**
 * Paths off (unstable: forward in time) or onto (stable: backward) a periodic orbit, from `n` points
 * round it, each nudged `d` along the direction that grows; `side` picks the branch (the sign of the
 * nudge in x). Each is flown until `event` fires or `tMax` passes; crashes and wanderers are dropped.
 */
export function manifold(mu: number, o: Periodic, st: Stability, kind: 'unstable' | 'stable', side: 1 | -1, n: number, d: number,
  event: (t: number, y: number[]) => number, tMax: number, abort?: (t: number, y: number[]) => boolean): ManifoldPoint[] {
  const out: ManifoldPoint[] = [];
  const v0 = kind === 'unstable' ? st.vU : st.vS;
  let s = withSTM([o.x0, 0, 0, o.vy0]), t = 0;
  for (let i = 0; i < n; i++) {
    const tau = (i / n) * o.T;
    if (tau > t) { s = integrate(derivSTM(mu), s, t, tau, { rtol: 1e-12, atol: 1e-13 }).y; t = tau; }
    const v = matVec(stmOf(s), v0);
    const k = d / Math.hypot(v[0], v[1]);
    const sign = Math.sign(v[0]) === side ? 1 : -1;
    const y0 = s.slice(0, 4).map((x, j) => x + sign * k * v[j]);
    const r = integrate(deriv(mu), y0, 0, kind === 'unstable' ? tMax : -tMax, { event, abort });
    if (r.hit) out.push({ t: Math.abs(r.t), y: r.y, tau });
  }
  return out;
}

// ---------- point to point: leaving a circular orbit round one body for a point ----------

export interface Departure { body: 1 | 2; radius: number }
export interface PointTransfer { theta: number; speed: number; tof: number; dvDepart: number; dvArrive: number; arrival: number[] }

/** The state leaving a circular orbit round body 1 (the planet) or 2 (the moon) at angle θ, prograde, at inertial speed v relative to it. */
export function departState(mu: number, dep: Departure, theta: number, v: number): number[] {
  const cx = dep.body === 1 ? -mu : 1 - mu;
  const rx = dep.radius * Math.cos(theta), ry = dep.radius * Math.sin(theta);
  // Rotating-frame velocity: the velocity relative to the body less ω × ρ.
  return [cx + rx, ry, -v * Math.sin(theta) + ry, v * Math.cos(theta) - rx];
}
export const circSpeed = (mu: number, dep: Departure) => Math.sqrt((dep.body === 1 ? 1 - mu : mu) / dep.radius);

/**
 * From a circular orbit to a point at rest in the frame (a Lagrange point), leaving tangentially at
 * speed v: the departure angle and flight time that hit the point, by Newton's method from the
 * closest pass of a scan round the orbit. Arrival costs the speed there (to stop at the point).
 */
export function hitPoint(mu: number, dep: Departure, target: [number, number], v: number, tMax: number, avoid?: (y: number[]) => boolean): PointTransfer | null {
  const f = deriv(mu);
  const miss = (theta: number, tof: number) => integrate(f, departState(mu, dep, theta, v), 0, tof).y;
  // Scan: the closest pass from each of 72 departure angles.
  const seeds: { theta: number; t: number; d: number }[] = [];
  for (let i = 0; i < 72; i++) {
    const theta = (i / 72) * 2 * Math.PI;
    const r = integrate(f, departState(mu, dep, theta, v), 0, tMax, { record: true, abort: (_t, y) => !!avoid?.(y) });
    let best = { t: 0, d: Infinity };
    for (const p of r.path!) { const d = Math.hypot(p.y[0] - target[0], p.y[1] - target[1]); if (d < best.d) best = { t: p.t, d }; }
    seeds.push({ theta, ...best });
  }
  seeds.sort((a, b) => a.d - b.d);
  let found: PointTransfer | null = null;
  for (const sd of seeds.slice(0, 4)) {
    let th = sd.theta, tf = sd.t, ok = false;
    for (let k = 0; k < 30; k++) {
      const y = miss(th, tf), rx = y[0] - target[0], ry = y[1] - target[1];
      if (Math.hypot(rx, ry) < 1e-10) { ok = true; break; }
      const e = 1e-7;
      const yt = miss(th + e, tf);
      const J = [[(yt[0] - y[0]) / e, y[2]], [(yt[1] - y[1]) / e, y[3]]];
      const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
      if (!isFinite(det) || Math.abs(det) < 1e-14) break;
      let dth = -(J[1][1] * rx - J[0][1] * ry) / det, dt = -(-J[1][0] * rx + J[0][0] * ry) / det;
      const step = Math.max(Math.abs(dth) / 0.2, Math.abs(dt) / 0.5, 1); // damped
      dth /= step; dt /= step;
      th += dth; tf += dt;
      if (tf <= 0) break;
    }
    if (!ok || tf > tMax * 1.05) continue; // no longer than asked
    const y = miss(th, tf);
    const tr: PointTransfer = { theta: th, speed: v, tof: tf, dvDepart: v - circSpeed(mu, dep), dvArrive: Math.hypot(y[2], y[3]), arrival: y };
    if (!found || tr.dvDepart + tr.dvArrive < found.dvDepart + found.dvArrive) found = tr;
  }
  return found;
}

/** The cheapest point-to-point transfer over a range of departure speeds (golden-section after a scan). */
export function bestPointTransfer(mu: number, dep: Departure, target: [number, number], vRange: [number, number], tMax: number, avoid?: (y: number[]) => boolean): PointTransfer | null {
  const at = new Map<number, PointTransfer | null>();
  const cost = (v: number) => { if (!at.has(v)) at.set(v, hitPoint(mu, dep, target, v, tMax, avoid)); const r = at.get(v)!; return r ? r.dvDepart + r.dvArrive : Infinity; };
  const N = 12, vs = Array.from({ length: N }, (_, i) => vRange[0] + ((vRange[1] - vRange[0]) * i) / (N - 1));
  let bi = 0;
  vs.forEach((v, i) => { if (cost(v) < cost(vs[bi])) bi = i; });
  if (!isFinite(cost(vs[bi]))) return null;
  let a = vs[Math.max(0, bi - 1)], b = vs[Math.min(N - 1, bi + 1)];
  const g = (Math.sqrt(5) - 1) / 2;
  for (let k = 0; k < 14; k++) {
    const c = b - g * (b - a), d = a + g * (b - a);
    if (cost(c) < cost(d)) b = d; else a = c;
  }
  let best: PointTransfer | null = null;
  for (const r of at.values()) if (r && (!best || r.dvDepart + r.dvArrive < best.dvDepart + best.dvArrive)) best = r;
  return best;
}
