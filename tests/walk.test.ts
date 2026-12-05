import { stationCars } from '../src/data/stations';
import { describe, expect, it } from 'vitest';
import { couplersOf } from '../src/data/schema';
import { validate } from '../src/data/validate';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { structureProblems } from '../src/data/voyage';
import { starter, voyage, withHypotheticalDumps, setPark } from './helpers';
import { couple } from '../src/demo';
import { moonRun, deuteriumRun, iceHauler, iceHaulerGalea, tugDelivery, heronDelivery, europaCrewRotation } from '../src/demo';
import type { Game, Op, Voyage } from '../src/data/schema';

const check = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v);
const shortBy = (msgs: string[]) => Number(msgs.find(p => p.includes('short by'))!.match(/short by ([\d.]+)/)![1]);
const TUG_REFUEL = 'refuel 510 t', TUG_CALLISTO_REFUEL = 'refuel 120\u00a0t of 446\u00a0t'; // LEO's station holds 500 t of LH2, and the player's Liburnas parked there offer 690 t more in their tenders

describe('milestone 2: the L0 walk', () => {
  it('worked example with one tender is blocked: it would have to bring about 7.1 t more LH2, even with full stock', () => {
    const g = starter();
    const r = check(g, moonRun(1));
    const burn = r.hardware.rows.find(x => x.kind === 'local')!;
    expect(burn.massAfter + burn.propUsed).toBeCloseTo(270.0, 1);
    expect(burn.propUsed).toBeCloseTo(98.4, 1);
    expect(r.status).toBe('blocked');
    const s = shortBy(r.hardwareProblems);
    expect(s).toBeGreaterThan(7.0); // the 4.5 t the burn lacks, times its mass ratio of 1.57: the extra LH2 is itself mass to push
    expect(s).toBeLessThan(7.2);
  });

  it('worked example with two tenders gets home with about 16.8 t; no metals at LEO is only a note', () => {
    const g = starter();
    const r = check(g, moonRun(2));
    expect(r.hardwareProblems).toEqual([]);
    expect(r.hardware.rows.find(x => x.kind === 'local')!.propUsed).toBeCloseTo(122.1, 0);
    const lastBurn = r.hardware.rows.filter(x => x.kind === 'local').pop()!;
    expect(lastBurn.propLeft.lh2).toBeCloseTo(16.8, 0);
    expect(r.cargoNotes.some(n => n.includes('metals'))).toBe(true); // LEO has no metals today
    expect(r.status).toBe('ok');
    expect(r.activatable).toBe(true);
    expect(r.stock.rows.at(-1)!.label).toBe('stay leo'); // the closing stay, which resets for the next run
  });

  it('deuterium via Venus enters at 16.6 km/s, just over the Earth aeroshell\'s rating: no aerocapture, so it is far short of LH2 (and draft-only)', () => {
    const g = withHypotheticalDumps();
    const r = check(g, deuteriumRun('venus'));
    expect(r.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '))).toEqual([
      "leg 1 (iapetus_orbit-venus_orbit): no aerocapture, so the whole arrival is burned: the Earth aeroshell can't take this pass: it enters at 16.6 km/s, over its 16.5 km/s rating",
      'iapetus_orbit-venus_orbit arrival: short by 179.6 t of LH2 even with full tanks and tenders (needs 180.6 t)',
    ]);
    expect(r.cargoNotes).toEqual([]);
    expect(Object.keys(r.hardware.totals.propUsedBy)).toEqual(['lh2']); // one propellant: no argon aboard
    expect(r.hardware.rows.find(x => x.kind === 'arrival')!.dvExt).toBe(0);
    expect(r.hypotheticals.length).toBeGreaterThan(0);
    expect(r.activatable).toBe(false);
  });

  it('with a shell rated for it, deuterium via Venus aerocaptures, though the heavier shell leaves it just short of LH2', () => {
    const g = withHypotheticalDumps();
    g.catalog.car_types.find(c => c.id === 'earth_aeroshell')!.max_entry_kms = 17;
    const r = check(g, deuteriumRun('venus'));
    expect(r.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '))).toEqual(['iapetus_orbit-venus_orbit arrival: short by 4.5 t of LH2 even with full tanks and tenders (needs 5.5 t)']);
    expect(r.hardware.rows.find(x => x.kind === 'arrival')!.dvExt).toBeCloseTo(8.9, 5);
  });

  it('an aeroshell takes only passes it is rated for: entry speed, and the mass it shields', () => {
    const g = starter();
    const big = g.catalog.car_types.find(c => c.id === 'earth_aeroshell')!;
    big.max_protected_t = 300;
    const r = check(g, iceHauler());
    expect(r.hardwareProblems.join().replace(/\u00a0/g, ' ')).toMatch(/no aerocapture, so the whole arrival is burned: the Earth aeroshell can't take this pass: it shields \d+ t, over its 300 t/);
    const light = JSON.parse(JSON.stringify(iceHauler()).replace('"earth_aeroshell"', '"aeroshell"'));
    expect(check(starter(), light).hardwareProblems.join()).toMatch(/the aeroshell can't take this pass: it enters at 14\.5 km\/s, over its 7\.5 km\/s rating/);
  });

  it('deuterium via Earth is 17.7 t of LH2 short getting into LEO, since the real arrival from Saturn costs 8.4 km/s (and the Earth aeroshell is heavy)', () => {
    const g = withHypotheticalDumps();
    const r = check(g, deuteriumRun('earth'));
    expect(r.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '))).toEqual(['iapetus_orbit-leo arrival: short by 17.7 t of LH2 even with full tanks and tenders (needs 29.7 t)']);
  });

  it('without the dumps the Venus route is blocked: Iapetus orbit is no station, so there is no deuterium there to load, nor anywhere to leave a car at Venus', () => {
    const g = starter();
    const r = check(g, deuteriumRun('venus'));
    // No station: no cars to pull off, nothing to load, nothing to refuel from, nowhere to leave a car.
    const ps = r.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '));
    expect(ps.filter(p => p.startsWith('stay '))).toEqual([
      "stay iapetus_orbit: iapetus_orbit isn't a station, so there is no 40 t cryo tank to attach",
      "stay iapetus_orbit: iapetus_orbit isn't a station, so there is no Earth aeroshell to attach",
      "stay iapetus_orbit: iapetus_orbit isn't a station, so there is no 225 t LH2 tender to attach",
      "stay iapetus_orbit: iapetus_orbit isn't a station, so there is nothing to load deuterium from; pump it from another train's car instead",
      "stay iapetus_orbit: iapetus_orbit isn't a station, so there is nothing to refuel from; pump it from another train's car instead",
      'stay venus_orbit: decouple: there is no station at venus_orbit, and a car can\'t be left on its own; keep it on the train, or hand it to a mover left here ("to")',
      "stay venus_orbit: venus_orbit isn't a station, so there is nothing to refuel from; pump it from another train's car instead",
    ]);
    expect(ps).toContain("leg 1 (iapetus_orbit-venus_orbit): no aerocapture, so the whole arrival is burned: the Earth aeroshell can't take this pass: it enters at 16.6 km/s, over its 16.5 km/s rating");
    expect(r.status).toBe('blocked');
  });

  it('a voyage must have a setup and close with a stay', () => {
    const g = starter();
    const v = voyage({ id: 'bare', movers: ['liburna'], setup: { phases: [] }, legs: [{ edge: 'leo-llo', variant: 'direct' }] });
    const p = structureProblems(g.world, v);
    expect(p.some(m => m.includes('needs a setup: at least a stay at leo'))).toBe(true);
    expect(p.some(m => m.includes('close with a stay at llo'))).toBe(true);
    expect(check(g, v).status).toBe('blocked');
  });

  it('a repeatable voyage must close where it starts', () => {
    const g = starter();
    const v = voyage({ id: 'oneway', repeatable: true, movers: ['liburna'],
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1 }] },
      legs: [{ edge: 'leo-llo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 1 }] }] });
    expect(structureProblems(g.world, v).some(m => m.includes('must close where it starts (leo), not at llo'))).toBe(true);
  });

  const hop = (edge: string, variant: string, from: string, to: string): Voyage => voyage({ id: 'hop', movers: ['liburna'],
    assumed: { day: 0, tanks: 'full' }, setup: { phases: [{ type: 'stay', node: from, duration_d: 0 }] }, legs: [{ edge, variant, phases: [{ type: 'stay', node: to, duration_d: 0 }] }] });

  it('waits for a launch window', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), hop('leo-venus_orbit', 'hohmann', 'leo', 'venus_orbit'));
    const dep = r.rows.find(x => x.kind === 'departure')!;
    expect(dep.day).toBe(83);
    expect(dep.waitD).toBe(83);
    expect(r.rows[0].durationD).toBe(83); // the wait lengthens the opening stay
    expect(r.rows[0].notes.join()).toContain('waiting for the window');
  });

  it('flags a high-thrust drive on a spiral', () => {
    const g = starter();
    const r = check(g, hop('leo-llo', 'spiral', 'leo', 'llo'));
    expect(r.hardwareProblems.some(p => p.includes('low-thrust'))).toBe(true);
  });

  it('corrections use the most accurate drive: (20 m/s + 10 m/s per year) ÷ 2 on the microwave drive', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), hop('leo-callisto_l2', 'hohmann', 'leo', 'callisto_l2'));
    const t = r.rows.find(x => x.kind === 'transit')!;
    expect(t.dvOwn).toBeCloseTo((0.02 + 0.01 * 997 / 365.25) / 2, 3);
    expect(Object.keys(t.propUsedBy)).toEqual(['lh2']);
    expect(t.notes.join()).toContain('met');
  });

  it('with no electric drive, corrections fall back to the main drive at its own accuracy', () => {
    const g = starter();
    const lib = g.catalog.mover_classes.find(m => m.id === 'liburna')!;
    lib.modes = lib.modes.filter(m => m.id !== 'met');
    const r = walk(g, new L0Model(g.world), hop('leo-callisto_l2', 'hohmann', 'leo', 'callisto_l2'));
    const t = r.rows.find(x => x.kind === 'transit')!;
    expect(t.dvOwn).toBeCloseTo(0.02 + 0.01 * 997 / 365.25, 3);
    expect(Object.keys(t.propUsedBy)).toEqual(['lh2']);
  });

  it('a leg can choose its correction drive, even a worse one', () => {
    const g = starter();
    const v = hop('leo-callisto_l2', 'hohmann', 'leo', 'callisto_l2');
    v.legs[0].correction_mode = 'ntr';
    const r = walk(g, new L0Model(g.world), v);
    const t = r.rows.find(x => x.kind === 'transit')!;
    expect(t.dvOwn).toBeCloseTo(0.02 + 0.01 * 997 / 365.25, 3);
    expect(Object.keys(t.propUsedBy)).toEqual(['lh2']);
    expect(t.notes.join()).toContain('(chosen)');
  });

  it('breaks the mass down by what is carried: movers dry, then each cargo with its cars', () => {
    const g = withHypotheticalDumps();
    const r = walk(g, new L0Model(g.world), deuteriumRun('venus'), 'hardware');
    const parts = r.rows[0].massParts; // opening stay at Iapetus
    const byLabel = Object.fromEntries(parts.map(p => [p.label, p]));
    expect(byLabel['Liburna'].t).toBe(37);
    expect(byLabel['LH2'].t).toBeCloseTo(60, 1); // the Liburna's tank, full: the leg to Venus needs more than it holds
    expect(byLabel['225 t LH2 tender'].t).toBe(15); // an empty tender is listed as the car
    expect(byLabel['Earth aeroshell'].t).toBe(35);
    expect(byLabel['deuterium'].t).toBeCloseTo(8, 3);
    expect(byLabel['deuterium'].contents!.deuterium).toBeCloseTo(5, 3);
    expect(parts.reduce((a, p) => a + p.t, 0)).toBeCloseTo(r.rows[0].massAfter, 2);
  });

  it('a low-thrust spiral takes at least Δv × mass ÷ thrust', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), iceHauler(), 'hardware');
    const spiral = r.rows.find(x => x.label === "spiral to Callisto's orbit, at Callisto L2")!;
    // 3.9 km/s at 145 N on core-heated hydrogen, from a stretched capture orbit where the drive thrusts
    // only near the low point, 6% of the time: Δv × mass ÷ thrust, over that, is nearly four years.
    expect(spiral.durationD).toBeGreaterThan(1350);
    expect(spiral.durationD).toBeLessThan(1500);
    expect(spiral.notes.join()).toContain('thrusting 6% of the time');
    expect(Object.keys(spiral.propUsedBy)).toEqual(['lh2']);
    expect(spiral.propUsedBy.lh2).toBeCloseTo(83, 0); // at 1,300 s: thirsty
  });

  it('the Callisto ice hauler, based at Luna L2, carries metals out and ice back and never lands', () => {
    const g = starter();
    const r = checkPlan(g, new L0Model(g.world), iceHauler());
    expect(r.hardware.startFrom).toBe('empty'); // the first run: set up at LEO, then up to L2
    expect(r.later!.hardware.startFrom).toBe('previous run');
    // The capture burn into a loose Jupiter orbit costs 1.0 km/s, and the spiral to Callisto 3.9, all on
    // hydrogen: the microwave spiral burns about 83 t of it, so the train takes two 225 t LH2 tenders,
    // with the 35 t Earth aeroshell carried out and back for the aerocapture home.
    expect(r.hardwareProblems).toEqual([]);
    expect(r.status).toBe('confirm');
    expect(r.cargoNotes.some(n => n.replace(/\u00a0/g, ' ').includes('only 0 t metals'))).toBe(true); // L2 has no metals until the Kestrels bring them up
    expect(r.hardware.rows.some(x => x.label.includes('surface'))).toBe(false);
    const notes = r.later!.stock.rows.flatMap(x => x.notes).join('; ').replace(/\u00a0/g, ' ');
    expect(notes).toContain('unload 100 t water');
    expect(notes).toContain('load 100 t water');
    expect(r.stock.rows.some(x => x.dvExt > 0)).toBe(true); // aerocapture at Earth
  });

  it('a loop starts as the previous run leaves it, so the bulk car comes home with water to unload', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), iceHauler(), 'stock', 'later');
    expect(r.initial.massParts.find(p => p.label === 'water')?.contents?.water).toBeCloseTo(100, 3);
    expect(r.rows[0].notes.map(x => x.replace(/\u00a0/g, ' '))).toContain('unload 100 t water');
    expect(r.rows[0].bestCase ?? []).toEqual([]);
  });

  it('an unload that finds less than it could reports the best case instead', () => {
    const g = starter();
    stationCars(g, 'callisto_l2').find(c => 'water' in c.contents)!.contents.water = 30; // only 30 t of ice to bring home today
    const r = walk(g, new L0Model(g.world), iceHauler(), 'stock');
    const close = r.rows.at(-1)!; // the closing stay on Luna
    expect(close.bestCase!.map(x => x.replace(/\u00a0/g, ' '))).toEqual(['unload 100 t water']);
    expect(close.notes.join()).not.toContain('water');
    const later = walk(g, new L0Model(g.world), iceHauler(), 'stock', 'later');
    expect(later.rows.at(-1)!.marker).toBe(true); // a later run ends back at the start; its closing stay is the next prep
    expect(later.rows.at(-1)!.notes).toEqual([]);
  });

  it('carries a mover and a cargo tender as cars without counting their fuel as voyage propellant', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), tugDelivery());
    expect(r.status).toBe('ok');
    expect(r.hardwareProblems).toEqual([]);
    const first = r.stock.rows[0];
    expect(first.notes.map(n => n.replace(/\u00a0/g, ' ')).find(n => n.startsWith('refuel'))).toBe(TUG_REFUEL);
    // LEO stocks methalox, but refuelling leaves the cargo tender alone; load orders fill it and the Kestrel.
    expect(first.notes.map(n => n.replace(/\u00a0/g, ' '))).toEqual(expect.arrayContaining(['load 40 t methalox', 'fuel Kestrel 30 t methalox']));
    expect(first.consist).toEqual(['tender_lh2_225', 'tender_lh2_225', 'tender_mx_40', 'kestrel']);
    expect(Object.keys(first.propLeft).sort()).toEqual(['lh2']); // no methalox: the Liburna can't burn it
    const parts = Object.fromEntries(first.massParts.map(p => [p.label, p]));
    expect(parts['Kestrel (carried)'].t).toBe(8);
    expect(parts['methalox'].contents!.methalox).toBeCloseTo(70, 3); // 40 t in the tender + 30 t in the Kestrel's tanks
    expect(parts['methalox'].t).toBeCloseTo(73, 3);
    const callisto = r.stock.rows.find(x => x.label === 'stay callisto_l2')!;
    expect(callisto.consist).toEqual(['tender_lh2_225', 'tender_lh2_225']);
    expect(callisto.notes.find(n => n.startsWith('refuel'))).toBe(TUG_CALLISTO_REFUEL); // only LH2: the methalox tender is gone and was never refuelled
  });

  it('a Heron delivery hauls no tug fuel', () => {
    const g = starter();
    const heron = checkPlan(g, new L0Model(g.world), heronDelivery());
    const kestrel = checkPlan(g, new L0Model(g.world), tugDelivery());
    expect(heron.status).toBe('ok');
    const fuelAt = (parts: { label: string; contents?: Record<string, number> }[], k: string) => parts.find(p => p.label === k)?.contents?.[k] ?? 0;
    expect(fuelAt(heron.stock.rows[0].massParts, 'H2/O2')).toBe(0); // nothing hauled from LEO
    const callisto = heron.stock.rows.find(x => x.label === 'stay callisto_l2')!;
    expect(callisto.notes.join()).toContain('leave Heron'); // left empty: fuelling it there is its intended use
    expect(heron.stock.rows[0].massAfter).toBeLessThan(kestrel.stock.rows[0].massAfter - 60);
  });

  it('a car left at a station is parked on its coupler and emptied into its store; one can\'t be left on its own anywhere else', () => {
    const g = starter();
    const kestrel = checkPlan(g, new L0Model(g.world), tugDelivery());
    const callisto = kestrel.stock.rows.find(x => x.label === 'stay callisto_l2')!;
    expect(callisto.notes.map(n => n.replace(/\u00a0/g, ' ')).join()).toContain('leave 40 t methalox tender on callisto_station_1 (40 t methalox put in store)');
    expect(kestrel.lossWarnings).toEqual([]);
    // Leave the full methalox tender somewhere with no station: no car is left on its own (no abeyance).
    const v = tugDelivery();
    // By way of low Callisto orbit, where there's no station.
    const byOrbit = (ops: Op[]): Voyage['legs'] => [{ from: 'leo', to: 'callisto_orbit' }, { from: 'callisto_orbit', to: 'callisto_l2', phases: [{ type: 'stay', node: 'callisto_orbit', duration_d: 1, ops }] }];
    v.legs.splice(0, 1, ...byOrbit([{ op: 'decouple', car: 2 }]));
    v.legs[2].phases![0] = { type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [{ op: 'decouple', car: 2 }, { op: 'refuel' }] }; // the Kestrel is car 2 by now
    const parked = checkPlan(g, new L0Model(g.world), v);
    const capture = parked.stock.rows.find(x => x.label === 'stay callisto_orbit')!;
    expect(capture.notes.join()).not.toContain('leave 40 t methalox');
    expect(parked.hardwareProblems.join()).toContain("stay callisto_orbit: decouple: there is no station at callisto_orbit, and a car can't be left on its own");
    // At a station, the parking couplers must have room: fill the Callisto stations'. With room on
    // either Birch there, the car goes on that one.
    const full = structuredClone(g);
    for (let i = 0; i < 11; i++) full.snapshot.cars.push({ id: `p${i}`, type: 'bulk_100', owner: 'player', at: { mover: 'callisto_station_1' }, contents: {} });
    expect(checkPlan(full, new L0Model(full.world), tugDelivery()).hardwareProblems.join()).not.toContain('parking coupler');
    for (let i = 0; i < 12; i++) full.snapshot.cars.push({ id: `q${i}`, type: 'bulk_100', owner: 'player', at: { mover: 'callisto_station_2' }, contents: {} });
    expect(checkPlan(full, new L0Model(full.world), tugDelivery()).hardwareProblems.join()).toContain('no free standard parking coupler on the station here to leave the 40 t methalox tender on');
    // Unloading there is another matter: only scoopable cargo can be left loose away from a station.
    const dumped = tugDelivery();
    dumped.legs.splice(0, 1, ...byOrbit([{ op: 'unload', car: 'mx', cargo: 'methalox', qty: 'all' }]));
    expect(checkPlan(g, new L0Model(g.world), dumped).lossWarnings.some(w => w.includes('risk of cargo loss') && w.includes('callisto_orbit'))).toBe(true);
  });
});

describe('mass by role', () => {
  it('the role categories add up to the stack mass on every row, for every demo voyage', async () => {
    const { demoVoyages } = await import('../src/demo');
    const g = starter();
    for (const v of demoVoyages()) {
      const r = check(g, v);
      for (const row of [...r.hardware.rows, ...r.stock.rows]) {
        const sum = Object.values(row.massCats).reduce((a, b) => a + b, 0);
        expect(sum, `${v.id} ${row.label}`).toBeCloseTo(row.massAfter, 2);
      }
    }
  });
});

describe('a Heron hauling metals straight from Callisto L2 to the Europa surface', () => {
  it('is blocked: 5.5 km/s each way is beyond a hydrolox tug', async () => {
    const { heronMetalsToEuropa } = await import('../src/demo');
    const g = starter();
    const r = checkPlan(g, new L0Model(g.world), heronMetalsToEuropa());
    expect(r.structure).toEqual([]);
    expect(r.status).toBe('blocked');
    expect(r.hardwareProblems[0]).toMatch(/^callisto_l2-europa_surface burn: short by/);
    expect(r.cargoNotes.join()).toContain('metals'); // Callisto L2 has no metals in store today
    expect(r.hardware.rows.find(x => x.label === 'stay europa_surface')!.notes.join()).toContain('deliver to europa_drilling');
  });
});

describe('the Heron metals haul by way of a hypothetical Europa orbit depot', () => {
  it('flies with 20 t a trip, draft-only because the depot is hypothetical', async () => {
    const { heronMetalsViaEuropaOrbit, withHypotheticalDumps } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    const r = checkPlan(g, new L0Model(g.world), heronMetalsViaEuropaOrbit());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.fuelWarnings).toEqual([]);
    expect(r.hypotheticals).toContain('structure europa_orbit_dump');
    expect(r.activatable).toBe(false);
    const cross = r.hardware.rows.find(x => x.label === 'callisto_l2 → europa_orbit')!;
    expect(cross.propLeft.hydrolox).toBeGreaterThan(2); // the crossing from Callisto L2 is the tight one
    expect(r.hardware.rows.find(x => x.label === 'stay europa_surface')!.notes.join().replace(/ /g, ' ')).toContain('deliver to europa_drilling 20 t metals');
  });
});

describe('a Heron hauling hydrolox to the hypothetical Europa orbit depot', () => {
  it('unloads into a hypothetical station, takes back just enough to get home, and nets about a tonne', async () => {
    const { heronHydroloxToEuropaOrbit, withHypotheticalDumps } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    const r = checkPlan(g, new L0Model(g.world), heronHydroloxToEuropaOrbit());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.lossWarnings).toEqual([]); // the depot has room: nothing unloaded there is lost
    expect(r.activatable).toBe(false); // draft-only: the depot is hypothetical
    const stay = r.hardware.rows.find(x => x.label === 'stay europa_orbit')!;
    const notes = stay.notes.join('; ').replace(/ /g, ' ');
    expect(notes).toContain('unload 25 t H2/O2');
    const back = Number(/refuel ([\d.]+) t/.exec(notes)![1]);
    expect(25 - back).toBeGreaterThan(5); // a net gain of about 7.5 t, since the crossing past Callisto (3.2 km/s, was 4.1)
    expect(25 - back).toBeLessThan(10);
    expect(Object.keys(stay.propLeft)).toEqual(['hydrolox']); // the cryo tank's hydrolox was cargo, never voyage propellant
  });
});

describe('unlimited hypothetical stations', () => {
  it('are a source and sink for anything, and the walk reports what it takes from and gives to them', async () => {
    const { heronHydroloxToEuropaOrbit, deuteriumRun, withHypotheticalDumps } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    const later = checkPlan(g, new L0Model(g.world), heronHydroloxToEuropaOrbit()).later!.hardware;
    expect(later.flows.europa_orbit).toEqual({ takes: { hydrolox: 17.505 }, gives: { hydrolox: 25 } });
    const venus = checkPlan(g, new L0Model(g.world), deuteriumRun('venus'));
    expect(Object.keys(venus.stock.flows).sort()).toEqual(['iapetus_orbit', 'venus_orbit']);
    expect(venus.stock.flows.iapetus_orbit.takes.deuterium).toBe(5);
  });

  it('can be limited, to test a particular stock and capacity', async () => {
    const { heronHydroloxToEuropaOrbit, withHypotheticalDumps } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    g.world.structures.find(s => s.id === 'europa_orbit_dump')!.unlimited = false; // and no stock there
    const r = checkPlan(g, new L0Model(g.world), heronHydroloxToEuropaOrbit());
    expect(r.stock.flows).toEqual({});
    // Nothing taken from it, and none needed: since the crossing went past Callisto (3.2 km/s), the Heron
    // gets home on what it kept back.
    expect(r.fuelWarnings).toEqual([]);
  });
});

describe('a tender coupled as freight', () => {
  it('is cargo even when the movers burn its propellant: never drawn on, never refuelled', async () => {
    const { heronHydroloxToEuropaOrbit, withHypotheticalDumps, couple } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    const v = heronHydroloxToEuropaOrbit();
    const st = v.setup.phases[0];
    if (st.type !== 'stay') throw new Error('setup stay');
    st.ops = [couple('tender_hx_40', 'hx'), { ...couple('tender_hx_40', 'cargo'), freight: true }, { op: 'refuel' }, { op: 'load', car: 'cargo', cargo: 'hydrolox', qty: 25 }];
    const r = checkPlan(g, new L0Model(g.world), v);
    const prep = r.hardware.rows.find(x => x.prep)!;
    expect(prep.notes.join().replace(/ /g, ' ')).toContain('refuel 70 t'); // the Heron's tanks and the fuel tender; not the freight tender
    expect(prep.propLeft.hydrolox).toBe(70); // the 25 t of freight is not voyage propellant
    expect(prep.massParts.find(p => p.label === 'H2/O2 (freight)')!.contents!.hydrolox).toBe(25);
    expect(prep.massCats.cargo).toBe(25);
    const stay = r.hardware.rows.find(x => x.label === 'stay europa_orbit')!;
    expect(stay.notes.join().replace(/ /g, ' ')).toContain('unload 25 t H2/O2'); // all of it still there: the crossing burned the fuel tender and tanks
  });

  it('can be delivered full on a mover that burns the same propellant', async () => {
    const { tugDelivery, couple } = await import('../src/demo');
    const g = starter();
    const v = tugDelivery();
    const st = v.setup.phases[0];
    if (st.type !== 'stay') throw new Error('setup stay');
    st.ops = [couple('tender_lh2_225', 'lh2'), couple('tender_lh2_225', 'lh2b'), { ...couple('tender_lh2_60', 'gift'), freight: true }, { op: 'refuel' }, { op: 'load', car: 'gift', cargo: 'lh2', qty: 'fill' }];
    v.legs[1].phases![0] = { type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [{ op: 'decouple', car: 'gift' }, { op: 'refuel' }] };
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.hardwareProblems).toEqual([]);
    const callisto = r.hardware.rows.find(x => x.label === 'stay callisto_l2')!;
    expect(callisto.notes.join().replace(/ /g, ' ')).toContain('60 t LH2 put in store'); // arrived full: the Liburna burned its own tender, not the gift
  });
});

describe('cycle rates', () => {
  it('a repeating voyage records what each place supplies and receives over one cycle', async () => {
    const { iceHauler } = await import('../src/demo');
    const g = starter();
    const w = checkPlan(g, new L0Model(g.world), iceHauler()).later!.hardware;
    expect(w.ledger.luna_l2.takes.metals).toBe(100);
    expect(w.ledger.luna_l2.gives).toEqual({ water: 100 });
    expect(w.ledger.luna_l2.takes.lh2).toBeGreaterThan(90); // the L2 station fuels it too
    expect(w.ledger.luna_surface).toBeUndefined(); // the train never lands
    expect(w.ledger.callisto_l2.takes.water).toBe(100);
    expect(w.ledger.callisto_l2.gives.metals).toBe(100);
    expect(w.ledger.leo.takes.lh2).toBeGreaterThan(350);
    expect(w.totals.days).toBeGreaterThan(2000);
  });

  it('deliveries to a request count as received there', async () => {
    const { heronMetalsViaEuropaOrbit, withHypotheticalDumps } = await import('../src/demo');
    const g = withHypotheticalDumps(starter());
    const w = checkPlan(g, new L0Model(g.world), heronMetalsViaEuropaOrbit()).later!.hardware;
    expect(w.ledger.europa_surface.gives.metals).toBe(20);
    expect(w.flows.europa_orbit.takes.hydrolox).toBeGreaterThan(50); // the hypothetical depot's share, also reported on its own
  });
});

describe('where a scrub shows', () => {
  it('the burn that runs short cannot complete; the stay before it is where the train waits for fuel', () => {
    const g = starter();
    // The Liburnas parked at LEO keep their tenders' LH2 to themselves: their parks offer no cargo.
    for (const m of ['lib_01', 'lib_03']) setPark(g, { id: `${m}_park`, mover: m, offers: { cargo: [] } });
    const r = checkPlan(g, new L0Model(g.world), iceHauler());
    const rows = r.stock.rows;
    const burn = rows.map(x => x.label).lastIndexOf('leo → luna_l2'); // the run home, not the setup's
    expect(rows[burn].scrub).toBe(true);
    expect(rows[burn].notes).toContain('cannot complete: insufficient propellant');
    // It waits at LEO, the last stay before the burn.
    const hold = rows.slice(0, burn).map(x => x.kind).lastIndexOf('stay');
    expect(rows[hold].label).toBe('stay leo');
    expect(rows[hold].waits).toBe(true);
    expect(rows[hold].notes).toContain('scrub: waits here for fuel');
    expect(r.fuelWarnings.some(w => w.startsWith('leg 4 (leo-luna_l2) will scrub at leo:'))).toBe(true);
  });

  it('a phase that can\'t happen at all is marked in the today\'s-stock walk too, not only in the full-stock one', () => {
    const g = starter();
    // A Liburna can't take a loaded train down to the Moon's surface: T/W under 1.2.
    const v = voyage({ id: 'liburna_landing', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('tender_lh2_225', 'lh2'), { op: 'refuel', qty: 'fill' }] }] },
      legs: [{ edge: 'leo-llo', variant: 'direct' }, { edge: 'llo-luna_surface', variant: 'landing', phases: [{ type: 'stay', node: 'luna_surface', duration_d: 1, ops: [] }] }] });
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.hardwareProblems.join()).toContain("can't land on Luna");
    for (const w of [r.hardware, r.stock]) {
      const land = w.rows.find(x => x.label.includes('llo → luna_surface'))!;
      expect(land.short).toBe(true);
      expect(land.notes.join()).toMatch(/can't fly: T\/W 0\.\d+ on the ground/);
    }
    // A stay's refused order marks that stay, in both walks.
    const bad = iceHauler();
    (bad.setup.phases[0] as { ops: Op[] }).ops.push({ op: 'couple', take: 'car_9999' });
    const rb = checkPlan(g, new L0Model(g.world), bad);
    for (const w of [rb.hardware, rb.stock]) {
      expect(w.rows[0].short).toBe(true);
      expect(w.rows[0].notes[0]).toBe("can't: couple: no car car_9999");
    }
  });
});

describe('the Heron landing the ice shaft driller', () => {
  it('is a thrust problem, not a fuel one: one Heron with its tender has the fuel but T/W 0.64; two Herons land at 1.33', async () => {
    const { heronDrillerToEuropa } = await import('../src/demo');
    const g = withHypotheticalDumps();
    const r = checkPlan(g, new L0Model(g.world), heronDrillerToEuropa());
    // Not viable since Europa's climb was worked out properly (1.56 km/s, was 1.4): short for the climb back.
    expect(r.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '))).toEqual(['europa_surface-europa_orbit burn: short by 2.6 t of H2/O2 even with full tanks and tenders (needs 11 t)']);
    expect(r.hypotheticals).toEqual(['structure europa_orbit_dump']);
    const land = r.hardware.rows.find(x => x.label === 'europa_orbit → europa_surface')!;
    expect(200 / (land.massAfter * 1.315)).toBeCloseTo(1.33, 2); // lighter on the ground since the landing burns more
    expect(r.hardware.ledger.europa_surface.gives.ice_shaft_driller).toBe(80);
    // One Heron with a full tender: enough fuel, not enough thrust.
    const v = heronDrillerToEuropa();
    v.movers = ['heron'];
    const st = v.setup!.phases[0];
    if (st.type === 'stay') st.ops = [couple('tender_hx_40', 'hx'), ...st.ops!];
    const one = checkPlan(g, new L0Model(g.world), v);
    expect(one.hardwareProblems.map(p => p.replace(/\u00a0/g, ' '))).toEqual(["europa_orbit-europa_surface burn: can't land on Europa: thrust-to-weight 0.64 with 118.3 t on the ground (100 kN against 156 kN of weight), needs 1.2"]);
    const row = one.hardware.rows.find(x => x.label === 'europa_orbit → europa_surface')!;
    expect(row.short).toBe(true);
  });

  it('the world sets the margin', async () => {
    const { heronDrillerToEuropa } = await import('../src/demo');
    const g = withHypotheticalDumps();
    g.world.rules = { min_surface_twr: 1.4 };
    expect(checkPlan(g, new L0Model(g.world), heronDrillerToEuropa()).hardwareProblems[0]).toMatch(/thrust-to-weight 1\.33 .* needs 1\.4$/);
  });
});

describe('the Kestrel shuttle between Luna L2 and the surface', () => {
  it('cannot carry 20 t each way (thrust and fuel), but can carry 3 t with a top-up on the surface', async () => {
    const { demoVoyages } = await import('../src/demo');
    const g = starter();
    const v = (id: string) => demoVoyages().find(x => x.id === id)!;
    const big = checkPlan(g, new L0Model(g.world), v('kestrel_luna_shuttle'));
    const p = big.hardwareProblems.map(x => x.replace(/ /g, ' '));
    expect(p.some(x => x.startsWith("luna_l2-luna_surface burn: can't land on Luna: thrust-to-weight 1.09"))).toBe(true);
    expect(p.some(x => x.startsWith('luna_surface-luna_l2 burn: short by 27 t of methalox'))).toBe(true);
    const small = checkPlan(g, new L0Model(g.world), v('kestrel_luna_shuttle_3t'));
    // Since the climb to L2 was worked out properly (2.58 km/s, was 2.5), it tops up 2.8 t on the surface.
    expect(small.hardwareProblems).toEqual([]);
    expect(small.later!.hardware.ledger.luna_surface).toEqual({ takes: { metals: 3, methalox: 2.8 }, gives: { water: 3 } });
  });
});

describe('the Galea: a liquid-core upgrade on the Liburna', () => {
  it('flies the ice hauler direct with 100 t each way, where a Liburna has to spiral', async () => {
    const { iceHauler } = await import('../src/demo');
    const g = starter();
    const gal = check(g, iceHaulerGalea());
    expect(gal.hardwareProblems).toEqual([]);
    const lib = check(g, { ...iceHaulerGalea(), movers: ['liburna'] });
    expect(lib.hardwareProblems.join()).toMatch(/leo-callisto_l2 arrival: short by \d+\.\d.t of LH2/);
    expect(check(g, iceHauler()).hardwareProblems).toEqual([]); // by a capture burn and a long microwave spiral
  });

  it('unblocks the Liburna voyages that were short of hydrogen, and burns less on the rest', () => {
    const g = withHypotheticalDumps(); // deuterium via Earth loads at the Iapetus dump
    for (const v of [moonRun(1), deuteriumRun('earth')]) {
      expect(check(g, v).status).toBe('blocked');
      expect(check(g, { ...v, movers: v.movers.map(m => (m === 'liburna' ? 'galea' : m)) }).hardwareProblems).toEqual([]);
    }
    const two = moonRun(2);
    const used = (v: Voyage) => check(g, v).hardware.totals.propUsed;
    expect(used({ ...two, movers: ['galea'] })).toBeLessThan(used(two) * 0.85);
  });

  it('a refuel can name one propellant, and an amount of it', () => {
    const g = starter();
    const v = iceHaulerGalea();
    (v.legs[1].phases![0] as { ops: unknown[] }).ops = [{ op: 'refuel', cargo: 'lh2', qty: 10 }];
    const leo = check(g, v).hardware.rows.find(r => r.kind === 'stay' && r.node === 'leo' && r.notes.some(n => n.includes('waiting')))!;
    expect(leo.notes.join()).toMatch(/refuel 10.t/);
  });
});

describe('the Galea\'s boost mode', () => {
  const lander = (mode: string): Voyage => voyage({
    id: 'galea_lands', movers: ['galea'],
    setup: { phases: [
      { type: 'stay', node: 'luna_l2', duration_d: 1, ops: [couple('bulk_100', 'bulk'), { op: 'refuel', qty: 'fill' }, { op: 'load', car: 'bulk', cargo: 'metals', qty: 70 }] },
      { type: 'local', edge: 'luna_l2-llo', variant: 'transfer' },
      { type: 'stay', node: 'llo', duration_d: 1, ops: [{ op: 'refuel', qty: 'fill' }] },
    ] },
    legs: [{ edge: 'llo-luna_surface', variant: 'landing', mode, phases: [{ type: 'stay', node: 'luna_surface', duration_d: 1, ops: [] }] }],
  });

  it('lands a load on Luna that cruise mode can\'t: more thrust, from the same tank, for more propellant', () => {
    const g = starter();
    const cruise = check(g, lander('lcntr')), boost = check(g, lander('lcntr_boost'));
    expect(cruise.hardwareProblems.join()).toContain("can't land on Luna");
    expect(boost.hardwareProblems).toEqual([]);
    const landing = (r: typeof boost) => r.hardware.rows.find(x => x.kind === 'local' && x.label === 'llo → luna_surface')!;
    const burn = (r: typeof boost) => landing(r).propUsed;
    expect(burn(boost)).toBeGreaterThan(burn(cruise) * 1.4);
    // Both draw on the one 60 t tank: boost has no tank of its own.
    expect(landing(boost).propLeft.lh2).toBeCloseTo(60 - burn(boost), 2);
  });
});

describe('drive tags', () => {
  const spiral = (mover: string, mode = 'ion'): Voyage => voyage({
    id: 'spiral_up', movers: [mover],
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'refuel' }] }] },
    legs: [{ edge: 'leo-llo', variant: 'spiral', mode, phases: [{ type: 'stay', node: 'llo', duration_d: 1, ops: [] }] }],
  });

  it('spiralling on a correction drive raises advice, never a block; a traction drive raises none', () => {
    const g = starter();
    const cor = check(g, spiral('coracle'));
    expect(cor.advisories.join()).toContain('ion is a correction drive, meant for correcting transits; it will likely have trouble spiralling');
    expect(cor.hardwareProblems.join()).not.toContain('correction drive');
    expect(check(g, spiral('liburna', 'met')).advisories).toEqual([]);
  });

  it('the starter tags its drives, and an unknown tag is a warning', () => {
    const g = starter();
    const tags = (m: string, md: string) => g.catalog.mover_classes.find(x => x.id === m)!.modes.find(x => x.id === md)!.tags;
    expect(tags('galea', 'lcntr_boost')).toEqual(['impulsive', 'sprint']);
    expect(tags('kestrel', 'chem')).toEqual(['impulsive']);
    expect(tags('chert', 'ion')).toEqual(['traction']);
    expect(tags('coracle', 'sail')).toEqual(['sail']);
    // Every drive has exactly one function tag: impulsive, traction, sail or correction.
    expect(validate(g).filter(i => i.message.includes('function tag'))).toEqual([]);
    expect(tags('galea', 'mpd')).toEqual(['traction']);
    expect(tags('galea', 'mpd_xe')).toEqual(['traction', 'premium']);
    expect(tags('liburna', 'met')).toEqual(['traction']);
    expect(tags('coracle', 'ion')).toEqual(['correction']);
    g.catalog.mover_classes.find(x => x.id === 'coracle')!.modes[1].tags = ['warp'];
    expect(validate(g).some(i => i.level === 'warning' && i.message.includes("unknown drive tag 'warp'"))).toBe(true);
    expect(validate(g).some(i => i.level === 'warning' && i.message.includes('no function tag'))).toBe(true);
  });
});

describe('the Coracle and the Chert', () => {
  const trip = (mover: string, cars: string[]): Voyage => voyage({
    id: 'psyche_hop', movers: [mover],
    setup: { phases: [{ type: 'stay', node: 'psyche_orbit', duration_d: 1, ops: cars.map((c, i) => couple(c, `c${i}`)) }] },
    legs: [{ edge: 'psyche_orbit-leo', variant: 'sail', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [] }] }],
  });

  it('a Coracle takes no cars: its 40 t of bulk goes in a hold built into it', () => {
    const g = starter();
    const c = g.catalog.mover_classes.find(m => m.id === 'coracle')!;
    expect(c.max_cars).toBe(0);
    expect(c.hold).toEqual({ capacity_t: 40, holds: ['bulk'] });
    expect(check(g, trip('coracle', ['ore_pod_40'])).hardwareProblems.join()).toContain('1 cars but the movers can take only 0');
  });

  it('a Chert takes one car, a rig or an ore pod; for both, fly two', () => {
    const g = starter();
    expect(check(g, trip('chert', ['prospecting_rig'])).hardwareProblems.join()).not.toContain('cars but');
    expect(check(g, trip('chert', ['prospecting_rig', 'ore_pod_40'])).hardwareProblems.join()).toContain('no free standard coupler for the 40 t ore pod: the movers have 1 that take it');
    const pair = { ...trip('chert', ['prospecting_rig', 'ore_pod_40']), movers: ['chert', 'chert'] };
    expect(check(g, pair).hardwareProblems.join()).not.toContain('cars but');
    expect(g.snapshot.cars.find(c => c.type === 'prospecting_rig')!.at).toEqual({ mover: 'cht_01' });
  });
});

describe('built-in holds', () => {
  const oreRun = (qty: number, extra: Op[] = []): Voyage => voyage({
    id: 'coracle_ore', movers: ['coracle'], repeatable: true,
    setup: { phases: [{ type: 'stay', node: 'psyche_orbit', duration_d: 2, ops: [{ op: 'refuel' }, { op: 'load', car: 'hold', cargo: 'm_ore', qty }, ...extra] }] },
    legs: [
      { edge: 'psyche_orbit-leo', variant: 'sail' },
      { edge: 'leo-psyche_orbit', variant: 'sail', phases: [
        { type: 'stay', node: 'leo', duration_d: 2, ops: [{ op: 'unload', car: 'hold', cargo: 'm_ore', qty: 'all' }, { op: 'refuel' }] },
        { type: 'transfer' },
        { type: 'stay', node: 'psyche_orbit', duration_d: 2, ops: [{ op: 'refuel' }, { op: 'load', car: 'hold', cargo: 'm_ore', qty }] },
      ] },
    ],
  });

  it('a Coracle carries 40 t of ore home in its hold: in the mass, not in the consist, not against its car limit', () => {
    const g = starter();
    const r = check(g, oreRun(40));
    expect(r.hardwareProblems).toEqual([]);
    const rows = r.hardware.rows;
    const out = rows.find(x => x.kind === 'transit')!;
    expect(out.massAfter).toBeCloseTo(45.5, 0); // 5 t of Coracle, 40 t of ore, its argon
    expect(out.consist).toEqual([]);
    expect(out.massParts.find(p => p.label === 'metallic ore')!.t).toBeCloseTo(40, 6);
    expect(out.massCats.cargo).toBeCloseTo(40, 6);
    const leo = rows.find(x => x.kind === 'stay' && x.node === 'leo')!;
    expect(leo.notes.join()).toMatch(/unload 40.t metallic ore/);
  });

  it('a later run starts with the hold as the last run left it, and the loop repeats', () => {
    const g = starter();
    const later = walk(g, new L0Model(g.world), oreRun(40), 'hardware', 'later');
    expect(later.startFrom).toBe('previous run');
    // A run ends as the train gets home, before the closing stay reloads the hold.
    expect(later.end?.holds).toEqual([{ m_ore: 0 }]);
    expect(later.rows.find(x => x.kind === 'transit')!.massAfter).toBeCloseTo(45, 0);
  });

  it('too much for the hold, a cargo it can\'t take, or decoupling it, are refused', () => {
    const g = starter();
    expect(check(g, oreRun(50)).hardwareProblems.join()).toMatch(/50.t metallic ore doesn't fit the Coracle hold \(room for 40.t metallic ore\)/);
    expect(check(g, oreRun(10, [{ op: 'load', car: 'hold', cargo: 'food', qty: 1 }])).hardwareProblems.join()).toContain("the Coracle hold can't hold food");
    expect(check(g, oreRun(10, [{ op: 'decouple', car: 'hold' }])).hardwareProblems.join()).toContain("the Coracle hold is built in: it can't be decoupled");
    const lib = { ...oreRun(10), movers: ['liburna'] };
    expect(check(g, lib).hardwareProblems.join()).toContain("no built-in hold called 'hold' on the movers");
  });

  it('a Weevil carries people in its seats', () => {
    const g = starter();
    const v = voyage({
      id: 'weevil_run', movers: ['weevil'],
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'refuel' }, { op: 'load', car: 'hold', cargo: 'crew', qty: 12 }] }] },
      legs: [{ edge: 'leo-llo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 1, ops: [{ op: 'unload', car: 'hold', cargo: 'crew', qty: 'all' }] }] }],
    });
    const r = check(g, v);
    expect(r.hardwareProblems).toEqual([]);
    const local = r.hardware.rows.find(x => x.kind === 'local')!;
    expect(local.crew).toBe(12);
    expect(check(g, { ...v, setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'load', car: 'hold', cargo: 'crew', qty: 13 }] }] } }).hardwareProblems.join()).toContain("doesn't fit the Weevil hold");
  });
});

describe('the Isopod: a lunar cargo lander in a cradle', () => {
  const run = (from: 'luna_l2' | 'leo', load: number, extra: Op[] = []): Voyage => voyage({
    id: 'isopod_run', movers: ['kestrel'],
    setup: { phases: [{ type: 'stay', node: from, duration_d: 1, ops: [
      couple('isopod', 'pod'), { op: 'refuel' }, { op: 'load', car: 'pod', cargo: 'methalox', qty: 'fill' }, { op: 'load', car: 'pod', cargo: 'metals', qty: load }, ...extra] }] },
    legs: [
      { edge: `${from}-llo`, variant: from === 'leo' ? 'direct' : 'transfer', phases: [{ type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'shuttle', car: 'pod', with_car: 'pod', cargo: 'metals', qty: 'all', node: 'luna_surface', dir: 'out' }] }] },
      { edge: `llo-${from}`, variant: from === 'leo' ? 'direct' : 'transfer', phases: [{ type: 'stay', node: from, duration_d: 1, ops: [] }] },
    ],
  });

  it('lands its full 20 t from its own hold and lifts off empty, with only a little methalox to spare', () => {
    const g = starter();
    const r = check(g, run('luna_l2', 20));
    expect(r.hardwareProblems).toEqual([]);
    const llo = r.hardware.rows.find(x => x.kind === 'stay' && x.node === 'llo')!;
    expect(llo.notes.join()).toMatch(/Isopod: 20.t metals down to luna_surface in 1 trip, 26\.\d.t methalox/);
  });

  it('its hold takes 20 t of bulk and never people', () => {
    const g = starter();
    expect(check(g, run('luna_l2', 21)).hardwareProblems.join()).toMatch(/21.t metals doesn't fit/);
    expect(check(g, run('luna_l2', 0, [{ op: 'load', car: 'pod', cargo: 'crew', qty: 1 }])).hardwareProblems.join()).toContain("can't hold crew");
  });

  it('one Kestrel can work it from the Luna L2 station, but not from LEO: 4 km/s each way is too far at 360 s', () => {
    const g = starter();
    const leo = check(g, run('leo', 20));
    expect(leo.hardwareProblems.join()).toMatch(/leo-llo burn: short by \d+\.\d.t of methalox/);
    expect(check(g, run("luna_l2", 20)).status).not.toBe("blocked");
  });
});

describe('the Isambard: a VASIMR tug for the Isopod', () => {
  const run = (mode: string, tenders = 1): Voyage => voyage({
    id: 'isambard_isopod', movers: ['isambard'],
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [
      couple('isopod', 'pod'), ...Array.from({ length: tenders }, (_, i) => couple('tender_ar_20', `ar${i + 1}`)),
      { op: 'refuel' }, { op: 'load', car: 'pod', cargo: 'methalox', qty: 'fill' }, { op: 'load', car: 'pod', cargo: 'metals', qty: 20 }] }] },
    legs: [
      { edge: 'leo-llo', variant: 'spiral', mode, phases: [{ type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'shuttle', car: 'pod', with_car: 'pod', cargo: 'metals', qty: 'all', node: 'luna_surface', dir: 'out' }] }] },
      { edge: 'llo-leo', variant: 'spiral', mode, phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [] }] },
    ],
  });

  it('takes a loaded Isopod from LEO to LLO and brings it back empty at 5,000 s, with one argon tender', () => {
    const g = starter();
    expect(check(g, run('vasimr', 0)).hardwareProblems.join()).toMatch(/short by .* of Ar/);
    const r = check(g, run('vasimr'));
    expect(r.hardwareProblems).toEqual([]);
    expect(r.hardware.rows.find(x => x.kind === 'stay' && x.node === 'llo')!.notes.join()).toMatch(/Isopod: 20.t metals down to luna_surface/);
  });

  it('trades thrust for Isp at the same power: the thrust setting needs a second tender, the cruise setting is slow', () => {
    const g = starter();
    expect(check(g, run('vasimr_thrust')).hardwareProblems.join()).toMatch(/short by .* of Ar/);
    // The second tender rides on the hybrid standard-or-large coupler.
    expect(check(g, run('vasimr_thrust', 2)).hardwareProblems).toEqual([]);
    const cruise = check(g, run('vasimr_cruise'));
    expect(cruise.hardwareProblems).toEqual([]);
    expect(cruise.hardware.rows.find(x => x.kind === 'local')!.notes.join()).toContain('spiral time set by thrust');
  });

  it('its own 11 t takes it empty from LEO to LLO and back, and no further', () => {
    const g = starter();
    const hop = voyage({ id: 'reposition', movers: ['isambard'], setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'refuel' }] }] },
      legs: [{ edge: 'leo-llo', variant: 'spiral' }, { edge: 'llo-leo', variant: 'spiral', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [] }] }] });
    expect(check(g, hop).hardwareProblems).toEqual([]);
    expect(g.catalog.mover_classes.find(m => m.id === 'isambard')!.max_cars).toBe(5);
    expect(couplersOf(g.catalog.mover_classes.find(m => m.id === 'isambard')!)).toEqual({ standard: 2, 'small|standard|large': 1, extra_small: 2 });
  });
});

describe('the Isambard on hydrogen', () => {
  const run = (tender: string | null): Voyage => voyage({
    id: 'isambard_lh2', movers: ['isambard'],
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [
      couple('isopod', 'pod'), ...(tender ? [couple(tender, 'lh2')] : []),
      { op: 'refuel' }, { op: 'load', car: 'pod', cargo: 'methalox', qty: 'fill' }, { op: 'load', car: 'pod', cargo: 'metals', qty: 20 }] }] },
    legs: [
      { edge: 'leo-llo', variant: 'spiral', mode: 'vasimr_lh2', phases: [{ type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'shuttle', car: 'pod', with_car: 'pod', cargo: 'metals', qty: 'all', node: 'luna_surface', dir: 'out' }] }] },
      { edge: 'llo-leo', variant: 'spiral', mode: 'vasimr_lh2', phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [] }] },
    ],
  });

  it('runs off spec from an LH2 tender: little propellant, slow, and flagged as advice', () => {
    const g = starter();
    const r = check(g, run('tender_lh2_60'));
    expect(r.hardwareProblems).toEqual([]);
    expect(r.advisories.join()).toContain('vasimr_lh2 is off spec for this drive');
    expect(r.hardware.rows.find(x => x.kind === 'local')!.notes.join()).toContain('spiral time set by thrust');
  });

  it('has no hydrogen tank of its own: without a tender it can\'t go', () => {
    expect(check(starter(), run(null)).hardwareProblems.join()).toMatch(/short by .* of LH2/);
  });
});

describe('the 8-seat coach', () => {
  it('lets one Kestrel take 8 people from the L2 station down to Luna by Rockhopper', () => {
    const g = starter();
    const v = voyage({
      id: 'coach_run', movers: ['kestrel'],
      setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [couple('rockhopper', 'hop'), couple('coach_8', 'sl'), { op: 'refuel' }, { op: 'load', car: 'hop', cargo: 'methalox', qty: 'fill' }, { op: 'load', car: 'sl', cargo: 'crew', qty: 8 }] }] },
      legs: [
        { edge: 'luna_l2-llo', variant: 'transfer', phases: [{ type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'shuttle', car: 'hop', with_car: 'sl', cargo: 'crew', qty: 8, node: 'luna_surface', dir: 'out' }] }] },
        { edge: 'llo-luna_l2', variant: 'transfer', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] },
      ],
    });
    expect(check(g, v).hardwareProblems).toEqual([]);
  });
});

describe('Ryugu by Chert', () => {
  const run = (movers: string[], cars: [string, string][], carbon: number): Voyage => voyage({
    id: 'ryugu_carbon', movers,
    setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [...cars.map(([t, a]) => couple(t, a)), { op: 'refuel' }] }] },
    legs: [
      { edge: 'luna_l2-ryugu_orbit', variant: 'low_thrust', mode: 'ion', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 30, ops: carbon ? [{ op: 'load', car: 'bulk', cargo: 'c_ore', qty: carbon }] : [] }] },
      { edge: 'ryugu_orbit-luna_l2', variant: 'low_thrust', mode: 'ion', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: carbon ? [{ op: 'unload', car: 'bulk', cargo: 'c_ore', qty: 'all' }] : [] }] },
    ],
  });

  it('one Chert can\'t make the round trip even bare: 4 t of argon is not quite enough', () => {
    const g = starter();
    expect(check(g, run(['chert'], [], 0)).hardwareProblems.join()).toMatch(/short by .* of Ar/);
    expect(check(g, run(['chert'], [['scoop_100', 'bulk']], 10)).status).toBe('blocked');
  });

  it('a pair, one with a bulk car and one with an argon tender, brings 75 t of carbonaceous ore home, slowly', () => {
    const g = starter();
    const r = check(g, run(['chert', 'chert'], [['scoop_100', 'bulk'], ['tender_ar_20', 'ar']], 75));
    expect(r.hardwareProblems).toEqual([]);
    const home = r.hardware.rows.filter(x => x.kind === 'transit')[1];
    expect(home.notes.join()).toContain('crossing time set by thrust');
    expect(home.durationD).toBeGreaterThan(1000);
    expect(check(g, run(['chert', 'chert'], [['scoop_100', 'bulk'], ['tender_ar_20', 'ar']], 90)).status).toBe('blocked');
  });
});

describe('Project Phlogiston: two Cherts fetch methane from Ryugu', () => {
  it('the hardware is fit for a full 40 t methane tank, and on argon the L2 station has the fuel today', async () => {
    const { phlogistonRyuguCarbon } = await import('../src/demo');
    const g = starter();
    const r = check(g, phlogistonRyuguCarbon());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.status).toBe('ok');
    expect(r.hardware.rows.find(x => x.label === 'arrive luna_l2' && !x.setup)!.massParts.some(p => p.label === 'methane' && p.contents?.methane === 40)).toBe(true);
  });
});

describe('cargo that comes in pieces', () => {
  const lift = (qty: number | 'fill', car = 'satellite_fairing') => voyage({ id: 'sps_lift', movers: ['kestrel'], assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'luna_surface', duration_d: 0, ops: [couple(car, 'f'), { op: 'load', car: 'f', cargo: 'solar_power_satellite', qty }] }] },
    legs: [{ edge: 'luna_surface-llo', variant: 'ascent', phases: [{ type: 'stay', node: 'llo', duration_d: 0 }] }] });
  it('loads whole satellites only: 8 t of one is refused, and filling a 100 t bulk car takes six (96 t)', () => {
    const g = starter();
    expect(check(g, lift(8)).hardwareProblems.join()).toMatch(/comes in whole 16.t pieces/);
    expect(check(g, lift(16)).hardwareProblems.some(p => p.includes('pieces'))).toBe(false);
    const bulk = check(g, lift('fill', 'bulk_100'));
    expect(bulk.hardware.rows[0].notes.join()).toContain('load 96');
  });
});

describe('Ixion Lines\' supply run to Iapetus', () => {
  it('flies: someone else\'s voyage is checked like any other', async () => {
    const { ixionIapetusRun } = await import('../src/demo');
    const g = starter();
    const r = check(g, ixionIapetusRun());
    expect(r.hardwareProblems).toEqual([]);
    // Cars are pulled off a station that offers them, and nobody offers any yet.
    expect(r.cargoNotes).toEqual(['stay leo: no 225 t LH2 tender on offer at leo today', 'stay leo: no 10 t parcel car on offer at leo today']);
  });
});

describe('the limax, a slug', () => {
  it('rides out as a car, is left at Ryugu, and the rig is handed to it, working', async () => {
    const { limaxRigToRyugu } = await import('../src/demo');
    const g = starter();
    const r = check(g, limaxRigToRyugu());
    expect(r.hardwareProblems).toEqual([]);
    const stay = r.hardware.rows.find(x => x.label === 'stay ryugu_orbit')!;
    expect(stay.notes.join()).toContain("hand prospecting rig to the Limax 'slug' (coupled, working)");
    expect(stay.massParts.some(p => /Limax|prospecting/.test(p.label))).toBe(false);
  });
  it('a car can only be handed to a mover left earlier in the same stay, with a free coupler', async () => {
    const { limaxRigToRyugu } = await import('../src/demo');
    const g = starter();
    const v = limaxRigToRyugu();
    const ops = (v.legs[0].phases![0] as { ops: Op[] }).ops;
    ops.reverse(); // the rig first: no limax there yet
    expect(check(g, v).hardwareProblems.join()).toContain("decouple to 'slug': no mover called that was left here earlier in this stay");
    const hc = g.catalog.mover_classes.find(m => m.id === 'limax')!;
    expect([hc.max_cars, hc.modes[0].tags]).toEqual([5, ['correction']]);
  });
});

describe('the Chert\'s tank takes argon or xenon, and xenon is a premium mode', () => {
  const pair = (xenon: boolean) => voyage({ id: 'chert_pair', movers: ['chert', 'chert'],
    setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [couple('scoop_100', 'bulk'), couple(xenon ? 'tender_xe_20' : 'tender_ar_20', 'gas'), { op: 'refuel', ...(xenon ? { cargo: 'xenon' } : {}) }] }] },
    legs: [
      { edge: 'luna_l2-ryugu_orbit', variant: 'low_thrust', mode: xenon ? 'ion_xe' : 'ion', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 30, ops: [{ op: 'load', car: 'bulk', cargo: 'c_ore', qty: 50 }] }] },
      { edge: 'ryugu_orbit-luna_l2', variant: 'low_thrust', mode: xenon ? 'ion_xe' : 'ion', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [{ op: 'unload', car: 'bulk', cargo: 'c_ore', qty: 'all' }] }] },
    ] });
  it('fills with xenon when told to, flies faster on it, and is advised that it is premium', () => {
    const g = starter();
    const ar = check(g, pair(false)), xe = check(g, pair(true));
    expect(ar.hardwareProblems).toEqual([]);
    expect(xe.hardwareProblems).toEqual([]);
    // Only the xenon the round trip needs, not the full 28 t (8 t in the two tanks and the 20 t tender).
    expect(xe.hardware.rows[0].propLeft.xenon).toBeGreaterThan(18);
    expect(xe.hardware.rows[0].propLeft.xenon).toBeLessThan(25);
    expect(ar.advisories.some(a => a.includes('premium'))).toBe(false);
    expect(xe.advisories.filter(a => a.includes('ion_xe is a premium mode')).length).toBe(2);
    const home = (r: typeof ar) => r.hardware.rows.filter(x => x.kind === 'transit')[1].durationD;
    expect(home(xe)).toBeLessThan(home(ar) * 0.8);
  });
  it('a tank still holding argon won\'t take xenon', () => {
    const g = starter();
    const v = pair(true);
    (v.setup.phases[0] as { ops: Op[] }).ops.splice(2, 0, { op: 'refuel', target: 'tanks', qty: 'fill' });
    const r = check(g, v);
    expect(r.hardware.rows[0].notes.join()).toContain('takes Xe only when empty');
  });
});

describe('the Galea\'s MPD drive', () => {
  // The Jupiter runs on a Galea: on argon its MPD takes an argon tender (in place of the Liburna's second
  // LH2 tender where there is one); on hydrogen it draws on its main tank and needs no second tender.
  const onGalea = (v: Voyage, mode: string) => {
    let s = JSON.stringify({ ...v, movers: v.movers.map(m => (m === 'liburna' ? 'galea' : m)) }).replace(/"mode":"met"/g, `"mode":"${mode}"`);
    const second = '{"op":"couple","car_type":"tender_lh2_225","as":"lh2b"}', first = '{"op":"couple","car_type":"tender_lh2_225","as":"lh2"}';
    const ar = '{"op":"couple","car_type":"tender_ar_20","as":"ar"}';
    if (mode === 'mpd') s = s.includes(second) ? s.replace(second, ar) : s.replace(first, `${first},${ar}`);
    else s = s.replace(new RegExp(`${second.replace(/[{}]/g, '\\$&')},?`), '');
    return JSON.parse(s) as Voyage;
  };
  const spiral = (r: ReturnType<typeof check>) => r.hardware.rows.find(x => x.label === "spiral to Callisto's orbit, at Callisto L2")!;
  it('spirals slower than the Liburna\'s microwave drive, on a fraction of the propellant', () => {
    const g = starter();
    for (const v of [heronDelivery(), tugDelivery(), iceHauler()]) {
      const lib = check(g, v), gal = check(g, onGalea(v, 'mpd'));
      expect(gal.hardwareProblems, v.id).toEqual([]);
      expect(spiral(gal).durationD).toBeGreaterThanOrEqual(spiral(lib).durationD);
      expect(spiral(gal).propUsed).toBeLessThan(spiral(lib).propUsed * 0.35);
    }
  });
  it('on hydrogen from its main tank it needs no argon tender or second LH2 tender, and flies all three Jupiter runs', () => {
    const g = starter();
    for (const v of [iceHauler(), heronDelivery(), tugDelivery()]) {
      const r = check(g, onGalea(v, 'mpd_h2'));
      expect(r.hardwareProblems, v.id).toEqual([]);
      expect(r.stock.rows[0].consist.filter(c => c === 'tender_lh2_225').length, v.id).toBe(1);
      expect(spiral(r).propUsedBy).toHaveProperty('lh2');
    }
  });
});

