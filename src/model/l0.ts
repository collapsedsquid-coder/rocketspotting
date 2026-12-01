import type { Day, Edge, Id, Variant, World } from '../data/schema';
import type { DepartureWindow, PhysicsModel, TransferCost, Vec2 } from './model';
import { lineupsIn, windowsIn } from './model';

// Level 0: the physics is the world file's lookup table.

export class L0Model implements PhysicsModel {
  level = 0;
  private edges: Map<Id, Edge>;
  private world: World;
  constructor(world: World) {
    this.world = world;
    this.edges = new Map(world.edges.map(e => [e.id, e]));
  }

  private find(edgeId: Id, variantId: Id): { e: Edge; v: Variant } {
    const e = this.edges.get(edgeId);
    if (!e) throw new Error(`unknown edge "${edgeId}"`);
    const v = e.variants.find(x => x.id === variantId);
    if (!v) throw new Error(`edge ${edgeId} has no variant "${variantId}"`);
    return { e, v };
  }

  /** Correction Δv at accuracy 1 for a transit of this many days (world rule). */
  correctionKms(days: number): number {
    const c = this.world.corrections;
    return c ? c.base_kms + c.per_year_kms * (days / 365.25) : 0;
  }

  private windowOf(e: Edge, v: Variant) {
    if (v.window === null) return null; // variant explicitly always open
    return v.window ?? e.window ?? null;
  }

  position(body: Id, t: Day): Vec2 {
    const b = this.world.bodies.find(x => x.id === body);
    const p = b?.position as { orbit_au?: number; orbit_km?: number; period_d?: number; phase0_deg?: number } | undefined;
    if (!p || !p.period_d) return { x: 0, y: 0 };
    const r = p.orbit_au ?? (p.orbit_km ?? 0) / 1.496e8;
    const a = ((p.phase0_deg ?? 0) + (360 * t) / p.period_d) * (Math.PI / 180);
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  }

  windows(edgeId: Id, variantId: Id, range: [Day, Day]): DepartureWindow[] {
    const { e, v } = this.find(edgeId, variantId);
    const w = this.windowOf(e, v);
    if (!w) return [{ optimum: range[0], open: range[0], close: range[1] }];
    return windowsIn(w, range);
  }

  transfer(edgeId: Id, variantId: Id, earliest: Day): TransferCost {
    const { e, v } = this.find(edgeId, variantId);
    const w = this.windowOf(e, v);
    let depart = earliest;
    let off = 0;
    let slope = 0;
    let lineup: TransferCost['lineup'];
    if (w && v.lunar_window) {
      // Inside both windows: the lineup nearest the outer optimum that can still be caught.
      const iw = v.lunar_window;
      for (const win of windowsIn(w, [earliest, earliest + w.period_d * 4])) {
        const ok = lineupsIn(w, iw, win).filter(t => t + iw.half_width_d >= earliest);
        if (!ok.length) continue;
        const t = ok.reduce((a, b) => (Math.abs(b - win.optimum) < Math.abs(a - win.optimum) ? b : a));
        depart = Math.max(earliest, t);
        off = Math.abs(depart - win.optimum);
        lineup = { day: t, offDays: depart - t };
        slope = off * w.dv_slope_kms_per_d + (depart - t) * iw.dv_slope_kms_per_d;
        break;
      }
    } else if (w) {
      // the first window whose band is still open on or after `earliest`
      const win = windowsIn(w, [earliest, earliest + w.period_d * 2])[0];
      depart = Math.max(earliest, win.open);
      // within the band, go as close to the optimum as possible without waiting past it
      if (depart < win.optimum) depart = win.optimum;
      off = Math.abs(depart - win.optimum);
      slope = off * w.dv_slope_kms_per_d;
    }
    // A sail variant (an interplanetary one that is always open) is flown by a sail: low thrust.
    const thrust = v.thrust === 'low' || (e.kind === 'interplanetary' && v.window === null) ? 'low' : 'high';
    if (e.kind === 'local') {
      return { kind: 'local', departureKms: (v.dv_kms ?? 0) + slope, transitKms: 0, arrivalKms: 0, aerocaptureKms: 0, tripDays: v.time_d, departDay: depart, offOptimumDays: off, ...(lineup ? { lineup } : {}), thrust, flyby: false };
    }
    return {
      kind: 'interplanetary',
      departureKms: (v.departure_kms ?? 0) + slope,
      transitKms: v.transit_kms ?? this.correctionKms(v.time_d),
      arrivalKms: v.flyby ? 0 : v.arrival_kms ?? 0,
      aerocaptureKms: v.aerocapture_kms ?? 0,
      tripDays: v.time_d,
      departDay: depart,
      offOptimumDays: off,
      ...(lineup ? { lineup } : {}),
      thrust,
      flyby: !!v.flyby,
    };
  }
}
