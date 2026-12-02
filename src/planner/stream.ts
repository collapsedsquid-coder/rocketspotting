import type { Game, Id, Stream, Voyage } from '../data/schema';
import { holdsCargo } from './walk';
import { heldAt } from '../data/stations';

/**
 * A pod stream checked like a plan: engineless pods thrown along an engineless edge variant by a
 * launch assist at the origin and stopped by a catcher at the destination. No propellant: the
 * limits are the assists' Δv, mass limit and launches a day, the pods' capacity, and stock.
 */
export interface StreamCheck {
  stream: Id;
  status: 'blocked' | 'confirm' | 'ok';
  hardwareProblems: string[];
  notes: string[]; // stock and pod supply today: worth knowing, not blocking
  hypotheticals: string[];
  activatable: boolean;
  from?: Id; to?: Id;
  podT: number; cargoT: number; massT: number; // per launch
  departureKms: number; arrivalKms: number; timeD: number;
  perDay: number; // cargo delivered per day
  launchesPerDay: number;
  podsPerYear: number; // left at the destination
  launchMode?: Id; // the launch assist's mode, if it has several
  meets?: { voyage: Id; podsPerPass: number; cargoPerPass: number }; // a stream timed to a voyage's passes
}

const fmt = (n: number, d = 1) => n.toLocaleString('en-US', { maximumFractionDigits: d });

/** `voyages`: where to look for the voyage a meeting stream is timed to (default: the plans file's). */
export function checkStream(g: Game, s: Stream, voyages: Voyage[] = g.plans.voyages): StreamCheck {
  const hw: string[] = [];
  const notes: string[] = [];
  const hyps = new Set<string>();
  const out: StreamCheck = { stream: s.id, status: 'ok', hardwareProblems: hw, notes, hypotheticals: [], activatable: false, podT: 0, cargoT: 0, massT: 0, departureKms: 0, arrivalKms: 0, timeD: 0, perDay: 0, launchesPerDay: 0, podsPerYear: 0 };
  const edge = g.world.edges.find(e => e.id === s.edge);
  const v = edge?.variants.find(x => x.id === s.variant);
  if (!edge || !v) { hw.push(`unknown edge or variant: ${s.edge} ${s.variant}`); return finish(out, hyps); }
  out.from = edge.from; out.to = edge.to;
  if (edge.hypothetical) hyps.add(`edge ${edge.id}`);
  if (!s.pod) { hw.push('only pod streams are simulated yet (sail streams with movers are not)'); return finish(out, hyps); }
  if (!v.engineless) hw.push(`the ${v.id} variant of ${edge.id} isn't one engineless pods can fly: pods have no engine`);
  out.departureKms = v.departure_kms ?? v.dv_kms ?? 0;
  out.arrivalKms = v.arrival_kms ?? 0;
  out.timeD = v.time_d;

  const pod = g.catalog.car_types.find(c => c.id === s.pod);
  if (!pod) { hw.push(`unknown pod type ${s.pod}`); return finish(out, hyps); }
  out.podT = pod.dry_t;
  const load = s.load;
  if (load) {
    if (!holdsCargo(pod, load.cargo, g.catalog)) hw.push(`the ${pod.name ?? pod.id} can't hold ${load.cargo}`);
    const piece = g.catalog.cargo_types.find(c => c.id === load.cargo)?.piece_t;
    if (piece && Math.abs(load.qty / piece - Math.round(load.qty / piece)) > 1e-9) hw.push(`${load.cargo} comes in whole ${fmt(piece)} t pieces; ${fmt(load.qty)} t isn't a whole number of them`);
    if (load.qty > (pod.capacity_t ?? 0) + 1e-9) hw.push(`${fmt(load.qty)} t of ${load.cargo} doesn't fit a ${pod.name ?? pod.id} (${fmt(pod.capacity_t ?? 0)} t)`);
    out.cargoT = load.qty;
  }
  out.massT = out.podT + out.cargoT;
  const passThrough = !!g.world.nodes.find(n => n.id === edge.to)?.pass_through;
  if (s.meets) {
    // Timed to a voyage: all of a pass's pods are thrown the day it goes by, and it collects them.
    const n = s.pods_per_pass ?? 1;
    out.meets = { voyage: s.meets, podsPerPass: n, cargoPerPass: n * out.cargoT };
    out.launchesPerDay = n;
    if (!passThrough) hw.push(`${edge.to} isn't an orbit trains pass through: pods for a stay there want a catcher, not a voyage to meet`);
    const v = voyages.find(x => x.id === s.meets);
    if (!v) hw.push(`no voyage ${s.meets} to meet`);
    else {
      const leg = v.legs.find(l => l.pickup?.stream === s.id);
      const legEdge = leg && g.world.edges.find(e => e.id === leg.edge);
      if (!leg) hw.push(`${s.meets} has no leg that picks up from ${s.id}`);
      else if (legEdge && legEdge.to !== edge.to) hw.push(`${s.meets} picks up on its way to ${legEdge.to}, not ${edge.to}`);
      else if (legEdge) {
        const lv = legEdge.variants.find(x => x.id === leg.variant);
        if (lv && Math.abs(lv.time_d - v_time(edge, s)) > 0.5) notes.push(`the pods take ${v_time(edge, s)} d to ${edge.to}, ${s.meets} takes ${lv.time_d} d: they are thrown that much ${lv.time_d > v_time(edge, s) ? 'later' : 'earlier'} than it leaves`);
      }
    }
  } else {
    out.launchesPerDay = (s.launch_every_d ?? 0) > 0 ? 1 / s.launch_every_d! : 0;
    if (!((s.launch_every_d ?? 0) > 0)) hw.push('launch_every_d must be more than 0, or the stream must meet a voyage');
    if (passThrough) hw.push(`nothing can catch pods on ${edge.to}, an orbit trains only pass through: the stream must meet a voyage that picks them up`);
  }

  // The two assists: one at each end, each covering its share of the Δv, within its mass and rate.
  const assist = (id: Id | undefined, node: Id, need: number, role: 'launch' | 'arrival') => {
    const verb = role === 'launch' ? 'throw it' : 'catch it';
    if (need <= 1e-9) return;
    const st = id ? g.world.structures.find(x => x.id === id) : undefined;
    if (!st) { hw.push(`no ${role} assist named${id ? ` ${id}` : ''}: a pod has no engine for the ${fmt(need, 2)} km/s ${role === 'launch' ? 'departure' : 'arrival'}`); return; }
    if (st.node !== node) hw.push(`${st.id} is at ${st.node}, not ${node}, so it can't ${verb}`);
    if (st.hypothetical) hyps.add(`structure ${st.id}`);
    else if (g.snapshot.structures?.[st.id]?.active === false) hw.push(`${st.id} isn't active`);
    const f = g.catalog.facility_types.find(x => x.id === st.type);
    if (f?.kind !== 'assist') { hw.push(`${st.id} (${st.type}) isn't an assist`); return; }
    if (role === 'launch' && st.heading) {
      const body = g.world.bodies.find(b => b.id === g.world.nodes.find(n => n.id === st.node)?.body);
      if (body && !body.tidally_locked) hw.push(`${st.id} is on ${body.name ?? body.id}, which isn't tidally locked, so it has no steady heading`);
    }
    if (role === 'launch' && v.heading && st.heading !== v.heading) hw.push(`${st.id} ${st.heading ? `points ${st.heading}` : 'has no heading'}, but this route needs a ${v.heading} throw`);
    let dv = f.dv_kms ?? 0;
    let how = '';
    if (role === 'launch' && (f.modes?.length || s.launch_mode)) {
      const m = s.launch_mode ? f.modes?.find(x => x.id === s.launch_mode) : f.modes![0];
      if (!m) { hw.push(`${st.id} has no ${s.launch_mode} mode${f.modes?.length ? ` (it has ${f.modes.map(x => x.id).join(', ')})` : ''}`); return; }
      dv = m.dv_kms;
      how = ` in ${m.id} mode`;
      out.launchMode = m.id;
      const ct = load ? g.catalog.cargo_types.find(c => c.id === load.cargo) : undefined;
      if (ct?.max_g !== undefined && m.g !== undefined && m.g > ct.max_g + 1e-9) hw.push(`${st.id}'s ${m.id} mode throws at ${fmt(m.g)} g, more than ${ct.abbr ?? ct.id} can take (${fmt(ct.max_g)} g)`);
    }
    if (dv < need - 1e-9) hw.push(`${st.id} gives ${fmt(dv, 2)} km/s${how}, but the ${role} needs ${fmt(need, 2)}`);
    if (f.max_t !== undefined && out.massT > f.max_t + 1e-9) hw.push(`a loaded pod is ${fmt(out.massT)} t, over ${st.id}'s ${fmt(f.max_t)} t limit`);
    if (f.uses_per_day !== undefined && out.launchesPerDay > f.uses_per_day + 1e-9) hw.push(s.meets ? `${out.launchesPerDay} pods a pass is more than ${st.id} can throw in the day the voyage goes by (${f.uses_per_day}); pods thrown further apart ride paths too different to gather` : `${fmt(out.launchesPerDay, 2)} launches a day is more than ${st.id}'s ${f.uses_per_day} uses a day`);
  };
  assist(s.launch_assist, edge.from, out.departureKms, 'launch');
  assist(s.arrival_assist, edge.to, out.arrivalKms, 'arrival');

  out.perDay = s.meets ? 0 : out.cargoT * out.launchesPerDay;
  out.podsPerYear = s.meets ? 0 : out.launchesPerDay * 365.25;

  // Today: the cargo waiting, and the pods to throw it in. Not blocking: stock and pods come and go.
  if (load) {
    const have = heldAt(g, edge.from)[load.cargo];
    const q = typeof have === 'number' ? have : have ? Infinity : 0;
    if (q === Infinity) notes.push(`${edge.from} has unlimited ${load.cargo}`);
    else notes.push(s.meets ? `${edge.from} has ${fmt(q)} t of ${load.cargo} today: ${Math.floor(q / load.qty)} pods' worth` : `${edge.from} has ${fmt(q)} t of ${load.cargo} today: ${Math.floor(q / load.qty)} launches' worth, ${fmt(q / Math.max(out.perDay, 1e-9), 0)} d at this rate, without new production`);
  }
  const pods = g.snapshot.cars.filter(c => c.type === s.pod && c.at?.node === edge.from).length;
  notes.push(s.meets ? `${pods || 'No'} ${pod.name ?? pod.id}${pods === 1 ? '' : 's'} at ${edge.from} today; each pass uses ${s.pods_per_pass ?? 1}, and they travel on with ${s.meets}` : `${pods || 'No'} ${pod.name ?? pod.id}${pods === 1 ? '' : 's'} at ${edge.from} today; each launch uses one, left empty at ${edge.to} (${fmt(out.podsPerYear, 0)} a year), so they have to be brought back or made`);
  for (const n of [edge.from, edge.to]) if (g.world.nodes.find(x => x.id === n)?.hypothetical) hyps.add(`node ${n}`);
  return finish(out, hyps);
}

function finish(out: StreamCheck, hyps: Set<string>): StreamCheck {
  out.hypotheticals = [...hyps];
  out.status = out.hardwareProblems.length ? 'blocked' : 'ok';
  out.activatable = out.status === 'ok' && out.hypotheticals.length === 0;
  return out;
}

const v_time = (edge: { variants: { id: Id; time_d: number }[] }, s: Stream) => edge.variants.find(x => x.id === s.variant)?.time_d ?? 0;
