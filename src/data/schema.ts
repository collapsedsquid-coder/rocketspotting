// Types for the four Rocketspotting game files: catalog, world, plans, snapshot.
// These mirror the JSON exactly. Units: days, tonnes, km/s, seconds (Isp), persons.

export type Id = string;
export type Day = number;

export interface FileHeader {
  file: 'catalog' | 'world' | 'plans' | 'snapshot';
  schema_version: string;
  model_level: number;
}

// ---------- catalog ----------

export type CargoClass = 'commodity' | 'mail' | 'samples' | 'special' | 'crew';

export interface CargoType {
  id: Id;
  name?: string; // display name, e.g. "power core"; the id is shown if missing
  abbr?: string; // short display name, e.g. "LH2", "Xe"
  class: CargoClass;
  unit?: 'person';
  t_per_unit?: number;
  piece_t?: number;
  max_g?: number; // the most acceleration it can take at launch, in g (a mass driver's throw)
  // Behaviour tags (see CARGO_TAGS). 'scoopable': it can be left loose anywhere, and picked up
  // again away from a station only by a scoop. Only the ores have it, for now.
  tags?: string[];
  note?: string;
}

/** Cargo tags the game knows: what each changes about how the cargo is handled. */
export const CARGO_TAGS: Record<string, string> = {
  scoopable: 'can be left loose anywhere, station or not, and picked up again away from a station by a scoop',
};

/**
 * Coupler sizes. A car couples only to a mover with couplers of its size. Almost everything uses
 * standard couplers; probes and their modules use extra-small ones ("hardpoints" in player-facing text:
 * see sizeLabel in couplers.ts); stations use large ones, for big
 * cars. Nothing stops a ship having large couplers, but large cars don't suit today's ship sizes.
 * Extra-large is found only on stations (the Acacia): less a coupler than a scaffold, with the feeds,
 * for structures too big to move (a torus, one day perhaps an O'Neill cylinder). Nothing with one has
 * a serious engine; that isn't enforced, it's just how they're built.
 */
export type CouplerSize = 'extra_small' | 'small' | 'standard' | 'large' | 'extra_large' | 'aeroshell';
export const COUPLER_SIZES: Record<CouplerSize, string> = {
  extra_small: 'probes and the modules and microtenders they carry',
  small: 'small craft (the Rockhopper and the Isopod) docked on a ship or station, and small tenders to fuel them or to fill the slot when no craft rides along',
  standard: 'nearly every ship and car',
  large: 'stations and the oversized cars they hold',
  extra_large: 'structures too big to move, held on a station\'s scaffold (the Acacia): none yet',
  aeroshell: 'a modular aeroshell, which only a ship designed for it can take (the long-haulers, with one each, besides their other couplers). On a station it is an aeroshell holder, parking a ship\'s aeroshell: a station can\'t aerocapture with it',
};

/**
 * How many couplers of each kind a mover class has. A kind is one size ("standard"), or, rarely, a
 * hybrid that takes either of two sizes ("standard|large": the Isambard's third coupler). Couplers are
 * generally one size; hybrids are the exception.
 */
export const couplersOf = (m: { coupler?: CouplerSize; couplers?: Record<string, number>; max_cars: number }): Record<string, number> =>
  m.couplers ?? (m.max_cars > 0 ? { [m.coupler ?? 'standard']: m.max_cars } : {});

export interface CarType extends Access {
  id: Id;
  name?: string; // display name, e.g. "100 t bulk"; the id is shown if missing
  kind: string; // tender, tank, cargo, parcel, crew, aeroshell, module
  dry_t: number;
  capacity_t?: number;
  capacity_persons?: number;
  holds?: Id[]; // cargo classes, cargo ids or class groups
  equipment?: Id[];
  carries?: Id[]; // a small craft docked as a car (made by craftType): the mover class it is
  coupler?: CouplerSize; // default 'standard'
  // An aeroshell's rating: the fastest entry it takes (km/s, at the top of the atmosphere) and the most
  // mass it can shield, itself and everything behind it (t). A pass outside either can't use it.
  max_entry_kms?: number;
  max_protected_t?: number;
  scoop?: boolean; // can pick up loose ore away from a station
  hypothetical?: boolean;
  note?: string;
}

export interface Mode {
  id: Id;
  kind: 'chemical' | 'nuclear_thermal' | 'fusion' | 'ion' | 'plasma' | 'electrothermal' | 'sail' | string; // what the drive is; whether it is low thrust is its function tag's (see driveFunction)
  primary?: boolean;
  accuracy?: number; // divides correction Δv; default 1. Lower-thrust drives are usually more accurate.
  isp_s?: number;
  thrust_kn?: number; // total thrust of one mover in this mode; for a sail, its push at 1 AU facing the Sun (it falls with 1/r²)
  propellant?: Id;
  tank_t?: number;
  // For a nuclear thermal drive: what state the fuel in the core is in, which sets how hot it can run
  // and so its Isp. Solid (NERVA's line, about 850-1,000 s), liquid (molten fuel held against a spinning
  // drum, about 1,300-1,500 s) or gas (1,500 s and up).
  core?: 'solid' | 'liquid' | 'gas';
  // What the drive is for: shown with it, and advisory only (see DRIVE_TAGS).
  tags?: string[];
  // The propellants this mode's tank can hold, one at a time (the Chert's takes argon or xenon). Other
  // modes of the mover that burn one of them draw on the tank when it holds theirs. Default: its own.
  tank_propellants?: Id[];
}

/** Mover categories, in the order the encyclopedia lists them: what each kind of mover is for. */
export const MOVER_CATEGORIES: Record<string, string> = {
  'long-haul': 'crossings between planets: the nuclear thermal ships',
  tug: 'moving cars between nearby places, quickly: orbits, L-points and stations, on high-thrust engines (chemical, or nuclear for the heaviest)',
  tractor: 'hauling heavy loads slowly on traction drives: months of steady thrust rather than a hard shove',
  lander: 'down to a surface and back up, usually carried to the world docked on a small coupler',
  utility: 'specialists: sails, asteroid workers and personnel transports',
  probe: 'small uncrewed buses that go one way',
  aerosled: 'disposable craft thrown down to a world with an atmosphere: no drive to speak of, they aim, steer through the entry and land their load',
  slug: 'dummy movers that power and guide something else: equipment left to run',
  station: 'stations in space: movers with a cargo shunter and many large couplers, whose cars hold what a stock would',
  installation: 'works in space that are not stations: a power array, an observatory. Movers in name; they stay put',
};

/** Drive tags the game knows. Advisory: they explain a drive and raise advice, never block. */
export const DRIVE_TAGS: Record<string, string> = {
  impulsive: 'a high-thrust drive (chemical or nuclear thermal): burns in minutes or hours, at a window, at the low point of an orbit',
  sail: 'a solar sail: no propellant, its push falling with the square of the distance from the Sun',
  sprint: 'a high-thrust mode for landings, lift-offs and short burns, at the cost of Isp',
  traction: 'an electric drive strong enough to spiral as well as correct a transit',
  correction: 'an electric drive for correcting a transit only: it will likely have trouble spiralling',
  offspec: 'not what the drive was built for, but it works: you use the propellant you have',
  // An automatic planner or recommender (when there is one) should avoid premium modes unless asked.
  premium: 'probably too good for this craft: it works better, but its propellant is dear or scarce, so consider whether the job needs it',
};

/** The function tags: every drive mode has one, saying what it is for (impulsive, traction, sail or correction). */
export const DRIVE_FUNCTIONS = ['impulsive', 'traction', 'sail', 'correction'] as const;
export type DriveFunction = (typeof DRIVE_FUNCTIONS)[number];
/** Kinds that are low thrust, for a mode with no function tag. */
const LOW_THRUST_KINDS = ['ion', 'plasma', 'electrothermal', 'sail'];
/**
 * What a mode is for: its function tag, or, with none, what its kind usually is (ion, plasma,
 * electrothermal: traction; sail; the rest impulsive). The tag decides, since one kind can do both
 * (a fusion drive's bare plume is traction, its hydrogen-augmented mode impulsive).
 */
export const driveFunction = (m: { kind: string; tags?: string[] }): DriveFunction =>
  (m.tags?.find(t => (DRIVE_FUNCTIONS as readonly string[]).includes(t)) as DriveFunction | undefined)
  ?? (m.kind === 'sail' ? 'sail' : LOW_THRUST_KINDS.includes(m.kind) ? 'traction' : 'impulsive');
/** Low thrust: anything but an impulsive mode (traction, sail, correction). */
export const isLowThrustMode = (m: { kind: string; tags?: string[] }) => driveFunction(m) !== 'impulsive';
/** A drive that can spiral: low thrust, but not a sail (whose push depends on the Sun). */
export const isTractionMode = (m: { kind: string; tags?: string[] }) => isLowThrustMode(m) && driveFunction(m) !== 'sail';

/**
 * How cargo reaches a car or hold without a shunter. "hatch": a pressurized interior, through which
 * people walk and crew and parcels (what a person or a forklift can handle) are carried, docked to
 * another hatch. `plumbed`: the fluids (cargo ids or class groups) it has hose hookups for; for a
 * module or manifold car, the whole train it is in. A mover's tanks, and a tender, are plumbed for the
 * propellants that train's movers burn. Anything else moves only by a station's shunter, or with its car.
 */
export interface Access { access?: 'hatch'; plumbed?: Id[] }

export interface Hold extends Access {
  capacity_t?: number;
  capacity_persons?: number;
  holds?: Id[];
}

export interface MoverClass {
  id: Id;
  name: string;
  // Its primary classification, for the encyclopedia and planning screens (see MOVER_CATEGORIES).
  category?: string;
  // What it is, in a few words, its main drive and its job ("Interplanetary NTER long-hauler"): the names are
  // themed, so the encyclopedia shows this beside them.
  subtitle?: string;
  dry_t: number;
  max_cars: number;
  modes: Mode[];
  hold?: Hold;
  equipment?: Id[];
  sail?: { wear_per_trip: number; refit_below: number; diameter_km?: number }; // diameter: for catching a beam
  // How one is built: at a structure of facility type `at`, from these cargoes (tonnes; cores are whole pieces).
  build?: { at: Id; from: Record<Id, number> };
  // Its couplers' size (default 'standard'): it takes only cars of that size, and is that size itself
  // when carried as a car.
  coupler?: CouplerSize;
  // Couplers of more than one kind (a station: large ones for its own cars, standard ones for parking
  // ships' cars), by size, or "a|b" for a hybrid that takes either. The counts add up to max_cars.
  // Without it, all max_cars couplers are `coupler`.
  couplers?: Record<string, number>;
  aeroshell?: boolean; // an entry shell built in, as an aeroshell car would be (the Pappus's)
  // The built-in shell's rating: the fastest entry it takes (km/s, at the top of the atmosphere). Unrated: any.
  aeroshell_max_entry_kms?: number;
  note?: string;
  hypothetical?: boolean;
}

export interface AssistMode {
  id: Id;
  dv_kms: number;
  g?: number; // peak acceleration on the track, in g: cargo with a lower max_g can't take it
  note?: string;
}

export interface FacilityType {
  id: Id;
  name?: string;
  kind: 'producer' | 'assist' | 'lift' | 'depot' | 'refit' | 'habitat' | 'power' | 'instrument' | 'shunter' | string;
  site: 'surface' | 'orbit' | 'atmosphere' | 'any';
  // A launcher fixed to the ground, like a mass driver: it always points one way (its structure's
  // heading), which only means something on a tidally locked body, so it can only be built on one.
  fixed_heading?: boolean;
  operates?: 'parked' | 'always';
  crew?: number;
  inputs?: Record<Id, number>;
  outputs?: Record<Id, number>;
  // What it makes instead on a body with one of these tags (a mining rig digs carbon on a carbonaceous asteroid).
  outputs_by_tag?: Record<string, Record<Id, number>>;
  dv_kms?: number;
  // An assist that can throw in more than one way (a mass driver: hard for metals, gentler for
  // satellites). A stream names one with launch_mode; the first is the default.
  modes?: AssistMode[];
  max_t?: number;
  uses_per_day?: number;
  payload_t?: number;
  launches_per_day?: number;
  lead_d?: number;
  per_launch?: Record<Id, number>;
  per_refit?: Record<Id, number>;
  duration_d?: number;
  crew_capacity?: number;
  cryo_capacity_t?: number;
  fuel_per_d?: Record<Id, number>;
  // A beam (laser) facility: power, and the optics that set how far its spot stays smaller than a sail.
  power_gw?: number;
  aperture_m?: number;
  wavelength_um?: number;
  hypothetical?: boolean;
  note?: string;
}

export interface Catalog extends FileHeader {
  file: 'catalog';
  cargo_types: CargoType[];
  class_groups?: Record<string, Id[]>;
  car_types: CarType[];
  mover_classes: MoverClass[];
  facility_types: FacilityType[];
  // The progression order: movers listed here come first, in this order, wherever order matters (the
  // leg planner's lists, the encyclopedia); the rest follow by name. Earlier and later ships can be
  // added at either end.
  mover_order?: Id[];
}

/** Movers in the catalog's progression order, then the rest by name. */
export function sortMovers<T extends { id: Id; name: string }>(cat: { mover_order?: Id[] }, list: T[]): T[] {
  const rank = (m: T) => { const i = cat.mover_order?.indexOf(m.id) ?? -1; return i < 0 ? Infinity : i; };
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// ---------- world ----------

export interface Position {
  model: string; // "L0", "L1", ...
  [key: string]: unknown;
}

export interface Body {
  id: Id;
  name?: string; // display name; default: the id, capitalised
  kind?: 'star' | 'planet' | 'moon' | 'asteroid' | 'dwarf_planet' | 'comet';
  // The Atlas groups bodies for the player: by default a planet with its moons (the Jupiter system);
  // `group` puts a body in a named group of the world's `groups` instead (an asteroid field).
  group?: Id;
  tags?: string[]; // for filtering later: 'major', 'metallic', ...
  parent: Id | null;
  atmosphere?: boolean;
  surface_g_ms2?: number; // surface gravity: landings and lift-offs need thrust to beat it
  tidally_locked?: boolean; // always shows its planet the same face (Luna, the Galilean moons)
  // A small body: too small for structures to stand on, by our categorization (mass informs it; the
  // code never checks mass). Its places are treated like open space: everything there is movers and cars.
  small_body?: boolean;
  position?: Position;
  hypothetical?: boolean;
  note?: string;
}

export type NodeKind = 'surface' | 'orbit' | 'lpoint' | 'asteroid' | 'atmosphere';

export interface WorldNode {
  id: Id;
  name?: string; // display name; default: from the id
  body: Id;
  kind: NodeKind;
  // For an orbit node that is an ellipse rather than a low circular parking orbit: its low and high
  // points, in km from the body's centre. Sets what capture into it and spirals from it cost.
  orbit_km?: { periapsis: number; apoapsis: number };
  // An orbit trains only pass through, like the fall from the Moon to a low perigee: nothing can stay
  // there or wait there, so any wait for the next leg's window happens at the stay before it.
  pass_through?: boolean;
  // A close approach, not an orbit: around a body too small to orbit (its planet pulls harder than it
  // does a little above its surface, or its gravity is too weak against sunlight, its shape and spin),
  // the train keeps station alongside, close enough to work it with arms or tethers. No landing rules.
  close_approach?: boolean;
  // A Lagrange point that exists in the maths but not as a place: other bodies' pull swamps it (moons
  // sharing an orbit, a heavy neighbour), so nothing can hold station there. Shown, so it isn't thought
  // forgotten, but never a stop; it has no edges. The value is why, for this one in particular: kept in
  // the data, not shown (the game shows the general NOTIONAL_REASON).
  notional?: string;
  hypothetical?: boolean;
  note?: string;
}

export interface Window {
  period_d: number;
  first_optimum_d: number;
  half_width_d: number;
  dv_slope_kms_per_d: number;
}

/**
 * A second, shorter cycle inside an edge's window, such as the Moon lining up for a throw. Counted from
 * each outer window's optimum, because it doesn't keep step with it: in the outer window k (0 for the
 * first), the inner optimums fall at first_optimum_d + k × shift_per_window_d (wrapped into one
 * period) + n × period_d, relative to that window's optimum. A departure must be inside both.
 */
export interface InnerWindow {
  period_d: number;
  first_optimum_d: number; // relative to the first outer window's optimum
  shift_per_window_d: number;
  half_width_d: number;
  dv_slope_kms_per_d: number;
}

export interface Variant {
  id: Id;
  thrust?: 'low';
  flyby?: boolean; // passes the destination without stopping; for now it can only end a voyage
  // Thrown by an assist: a launch assist gives departure_kms, a catcher at the far end arrival_kms.
  // Engineless pods in a stream fly it, and so can a voyage whose leg names its launch_assist.
  engineless?: boolean;
  heading?: Heading; // for an engineless variant: the way the launcher must point
  // For an engineless variant flown by a voyage: what the thrown train burns of its own on the way
  // (corrections, steering through an entry). With entry_kms it also comes down through an atmosphere.
  own_kms?: number;
  window?: Window | null; // null = always open, overrides the edge window
  lunar_window?: InnerWindow; // inside the window: when the Moon is in the right place (a mass-driver Oberth throw)
  // local edges
  dv_kms?: number;
  // A local hop down through an atmosphere to the surface: the air takes off entry_kms, which needs an
  // aeroshell (a car, or one built into a mover), and a parachute lands it, so no thrust-to-weight check.
  // dv_kms is then the train's own share: corrections on the way in and steering through the entry.
  entry_kms?: number;
  // interplanetary edges
  departure_kms?: number;
  transit_kms?: number; // optional override of the world's correction rule (at accuracy 1)
  arrival_kms?: number;
  aerocapture_kms?: number;
  time_d: number;
}

export interface Edge {
  id: Id;
  from: Id;
  to: Id;
  kind: 'local' | 'interplanetary';
  window?: Window;
  variants: Variant[];
  hypothetical?: boolean;
  note?: string;
}

/**
 * Which way a fixed launcher (a mass driver on a tidally locked moon) points, relative to the moon's
 * orbit around its planet. Built into the ground, it always points the same way, so its heading
 * decides what it can reach: retrograde, a strong throw falls to the planet and a gentle one drifts
 * ahead to L4; prograde, a gentle throw drifts behind to L5 and a strong one escapes the planet;
 * planetward and farside throws reach L1 and L2.
 */
export type Heading = 'prograde' | 'retrograde' | 'planetward' | 'farside';
export const HEADINGS: Heading[] = ['prograde', 'retrograde', 'planetward', 'farside'];

export interface Structure {
  id: Id;
  type: Id;
  node: Id;
  serves?: string;
  to?: Id;
  heading?: Heading; // a fixed launcher: which way it throws
  hypothetical?: boolean;
  // A hypothetical structure is by default unlimited: a source and sink for anything it can store,
  // so plans can ask "what if there were fuel here?" without made-up stock and capacity. The plan
  // reports what it takes from and gives to it. Set false to test a particular stock and capacity.
  unlimited?: boolean;
  note?: string;
}

export interface Colony {
  id: Id;
  node: Id;
  crew_needed: number;
  upkeep_per_d: Record<Id, number>;
  hypothetical?: boolean;
}

export interface World extends FileHeader {
  file: 'world';
  mode: 'sandbox' | 'campaign';
  epoch?: string;
  // Transit corrections at accuracy 1: base_kms + per_year_kms × years in transit.
  corrections?: { base_kms: number; per_year_kms: number };
  // World rules. min_surface_twr: the thrust-to-weight a train needs on the ground to land or lift
  // off (default 1.2: a lander needs headroom to hover and correct, not just to beat gravity).
  rules?: { min_surface_twr?: number };
  groups?: { id: Id; name: string; note?: string }[]; // player-facing groupings for the Atlas, beyond planetary systems
  bodies: Body[];
  nodes: WorldNode[];
  edges: Edge[];
  structures: Structure[];
  colonies: Colony[];
}

// ---------- plans ----------

export type OpKind = 'load' | 'unload' | 'lift' | 'deliver' | 'refuel' | 'couple' | 'decouple' | 'swap' | 'crew_swap' | 'shuttle' | 'pump';

export interface Op {
  op: OpKind;
  at?: 'start' | 'end';
  // A car is named by the handle its couple order gave it ('bulk'), or by its position in the
  // train at that moment (0 = first). Handles are better: positions shift as cars come and go.
  car?: CarRef | 'hold';
  car_type?: Id; // for couple: a car type, or a mover class to carry as a car
  // couple: take a real car, by its id in the snapshot, with whatever it holds, off the mover it is
  // coupled to (a parked ship, or a station's parking couplers) at this place; `off` names that
  // mover, and must match. Your own car, or one whose mover's park allows you to couple.
  take?: Id;
  off?: Id;
  // swap: exchange train car `car` for the real car `take` on a mover parked here (`off`, optional,
  // must match), in one go: each car goes where the other was, with what it holds. For movers with
  // no spare coupler (two Cherts trading an empty ore pod for a full one). The new car takes `as`,
  // or the old car's handle.
  // decouple: leave the car on a particular mover parked here (a station's parking couplers, or a
  // parked ship of yours), by its id in the snapshot, still holding what it holds.
  onto?: Id;
  as?: string; // for couple: the car's handle, unique among the cars in the train
  freight?: boolean; // for couple: a tender carried as cargo. Burns never draw on it and refuels never fill it, even if the movers burn its propellant; loads fill it
  cargo?: Id; // for refuel: only this propellant (with qty, up to that much of it)
  qty?: number | 'all' | 'fill';
  request?: Id;
  from?: 'stock';
  structure?: Id;
  into?: number | 'stock';
  target?: 'tanks' | 'tenders' | 'all'; // for refuel
  // shuttle: the small craft docked as `car` ferries `cargo` between car `with_car` and the stock at `node`,
  // a local hop away: 'out' takes it to the node, 'back' brings it from the node. As many trips as needed.
  node?: Id;
  dir?: 'out' | 'back';
  with_car?: CarRef;
  // decouple: hand the car to a mover left at this stay earlier (a limax, say) instead of leaving it
  // idle; the name is the dropped mover's handle. The car is then coupled to it, working.
  to?: string;
  // pump: move a fluid into car `car` (or a hold) from another train's car at the same place, which
  // needs no station: `source` is that car's id in the snapshot, or a mover's id (then the first of its
  // cars holding the cargo).
  source?: Id;
}

/** A car in the train: its handle, or its position at that moment. */
export type CarRef = string | number;

export interface StayPhase {
  type: 'stay';
  node: Id;
  duration_d: number;
  ops?: Op[];
}

export interface TransferMarker {
  type: 'transfer'; // where the edge's generated phases go
}

export type LegPhase = StayPhase | TransferMarker;

/** A hop along a local edge (an ascent, a landing, a move between orbits around one body). */
export interface LocalPhase {
  type: 'local';
  edge: Id; // must be a local edge
  variant: Id;
  mode?: Id;
}

/** Setup phases: stays and locals only. Bringing a train from another system is a separate (deadhead) voyage. */
export type SetupPhase = StayPhase | LocalPhase;

/**
 * A leg names a stored edge and its variant, or just its two ends (from, to): a leg worked out live
 * from the orbits, as the leg planner does, with no stored edge. The voyage planner flies only stored
 * edges so far, so a live leg can be saved and loaded but not yet checked or activated.
 */
export interface Leg {
  edge?: Id;
  variant?: Id;
  from?: Id;
  to?: Id;
  mode?: Id; // thruster mode; defaults to the movers' primary mode
  correction_mode?: Id; // drive for transit corrections; default: the most accurate drive with enough propellant
  depart_d?: Day; // requested departure; otherwise as soon as possible
  // On a live leg (from/to): the planets flown past on the way, in order, and the days each part of the
  // trip takes (one more than the flybys), as the Planner's leg optimizer found them. The route is
  // tied to its dates: depart_d is when it leaves.
  via?: Id[];
  tofs_d?: number[];
  // On such a route: a moon of the first planet passed on the way out, and one of the last planet's
  // passed on the way in, before the burn there (each lowers that burn).
  moon_out?: Id;
  moon_in?: Id;
  // On a live leg with no flybys: a crossing on fixed dates, as the leg optimizer chose it ("leave now",
  // or a faster crossing): it leaves on depart_d (or as soon as the train is ready, if later) and takes
  // tof_d days, without waiting for a window.
  tof_d?: number;
  // In a service: the crossing as a rule, its dates worked out each run (in place of depart_d and tof_d).
  rule?: CrossingRule;
  // With tof_d: loops round the Sun this many whole times on the way (phasing loops, for pairs on orbits
  // close together whose windows come decades apart). Default 0: under one loop.
  revs?: number;
  // On a leg into an orbit trains pass through: the pods a stream threw onto it are met and coupled on
  // the way, full. The stream must be timed to meet this voyage. `as` names the first pod (then as2, as3).
  pickup?: { stream: Id; as?: string };
  // On an engineless variant: the assist that throws the whole train (a mass driver), and its mode.
  launch_assist?: Id;
  launch_mode?: Id;
  // How the leg departs, as the Planner's leg optimizer chose it: an assist at the first stop (a
  // momentum-exchange tether) throws the train, taking up to its dv_kms off the departure burn; the
  // ship burns the rest. (A whole throw, with no burn of the ship's own, is launch_assist.)
  departure?: DeparturePlan;
  // How the leg arrives, in place of the plain capture burn, as the Planner's leg optimizer chose it:
  // pieces flown in order, each on its own kind of drive (see ArrivalPlan).
  arrival?: ArrivalPlan;
  // The leg doesn't stop at its `to`: the train passes through it, burning there (see PassPlan), and
  // the next leg starts from the pass. It has no stay there: its phases are empty.
  pass?: PassPlan;
  phases?: LegPhase[];
}

/**
 * A pass, as the Planner's leg optimizer chose it. 'fall': at a low orbit's height (the leg's `to`),
 * between a moon above it (its orbit, surface or L1/L2: the leg before's start, or the leg after's
 * end) and a far planet, the train burns at the perigee of the fall from the moon. The lunar fall at
 * LEO is the first. burn_d is the perigee burn's day, tof_d the crossing's trip time (to the far
 * planet leaving, from it arriving). The moon has to be lined up on burn_d; a train late for it can't
 * make the pass.
 */
export interface PassPlan {
  kind: 'fall'; burn_d?: number; tof_d?: number;
  // In a service: 'best' instead of dates: each run takes the cheapest lineup around its window.
  lineup?: 'best';
}
/**
 * A crossing as a rule, in a service, for each run to work its dates out from: 'window', leaving
 * offset_d days from its window's best day (negative: before it); 'ready', leaving when the train is
 * ready. Either way taking tof_scale times that window's trip.
 */
export interface CrossingRule { when: 'window' | 'ready'; offset_d?: number; tof_scale: number }

/**
 * One piece of an arrival. thrust: 'high' is a burn on an impulsive drive (the leg's mode, unless it
 * names one), 'low' a spiral on a traction drive (the first the movers have, unless it names one),
 * 'none' nothing of the ship's own: an aerocapture (ext_kms of speed shed by the atmosphere, entering at
 * entry_kms, which the aeroshell must be rated for; peak_g the deceleration) or a coast. days: a fixed time
 * (a tour, a coast); a spiral also takes Δv × mass ÷ thrust ÷ duty, duty being the fraction of the time
 * a spiral from a stretched orbit spends thrusting.
 */
export interface ArrivalPiece {
  kind: 'capture' | 'tour' | 'aerocapture' | 'spiral' | 'burn' | 'coast';
  label: string;
  dv_kms: number;
  thrust: 'high' | 'low' | 'none';
  mode?: Id;
  ext_kms?: number;
  days?: number;
  duty?: number;
  entry_kms?: number;
  peak_g?: number;
}

/** A departure helped by an assist: which option it was, its name, the assist (a structure at the leg's first stop). */
export interface DeparturePlan { option: string; name: string; assist: Id }

/** An arrival made of pieces: which option it was, its name, the arrival speed it was worked out for. */
export interface ArrivalPlan { option: string; name: string; vinf_kms: number; pieces: ArrivalPiece[] }

/** Who owns a mover, car or voyage: "player" for the player's own, any other name for someone else's. */
export type Owner = string;
export const PLAYER: Owner = 'player';
export const ownerOf = (x: { owner?: Owner }): Owner => x.owner ?? PLAYER;
/** Only the owner can manipulate a mover, car or voyage. */
export const canManipulate = (x: { owner?: Owner }, who: Owner = PLAYER): boolean => ownerOf(x) === who;

export interface Voyage {
  id: Id;
  owner?: Owner; // who runs it; only the owner can edit or activate it. Default: the player.
  notes?: string; // free text: what the voyage is for, reminders
  operation?: string; // the player's own grouping, any text ("Operation Laelaps"): for filtering, and for seeing what belongs together
  // draft: being planned. active: running. suspended: told not to repeat; the train finishes its current run and
  // parks at its closing stay. Once active a voyage can't be changed or aborted: not repeating is the only control.
  status: 'draft' | 'active' | 'suspended';
  priority?: number;
  repeatable?: boolean;
  // Mover class ids. A voyage starts with its movers only: cars are coupled by the setup's couple orders.
  // None: a pseudovoyage, a course with no consist, kept to try different consists on; it can be saved
  // and loaded, but none of the planner's checks can run on it.
  movers: Id[];
  // Setup: done once, before the first run, and never repeated. It starts and ends with a stay;
  // its last stay is at the first leg's origin and is the first run's prep (loading, fuelling).
  // Stays and locals only: bringing a train from another system is a separate (deadhead) voyage.
  setup: { phases: SetupPhase[]; notes?: string };
  // Legs: the first leg has no stay before it leaves (that is the setup's last stay). The last leg
  // closes with a stay at its destination, unless it ends in a flyby. A repeatable voyage closes at
  // its origin, and that closing stay is the next run's prep: whatever resets the train goes there.
  legs: Leg[];
  // Drafts with no specific movers assigned: the assumed state before the setup. The movers'
  // tanks start empty unless said otherwise.
  assumed?: { day?: Day; tanks?: 'full' | 'empty' };
  // Parking: when a voyage that doesn't repeat closes, at its last stop, its train parks there, and
  // these are the park's orders (see Park), spelled out: the cars offered by their handles in this
  // voyage, the cars accepted by type. The voyage is then done, not deleted.
  park?: ParkingOrders;
}

/** Cargo a park offers: how much of each, or "all" it holds; a plain list is "all" of each. */
export type OfferedCargo = Record<Id, number | 'all'> | Id[];
/** A park's orders as a voyage sets them for its train: what it offers and accepts, written out in full. */
export interface ParkingOrders { offers: { cargo: Record<Id, number | 'all'>; cars: Id[] }; accepts: { cargo: Id[]; cars: Id[] } }

export interface Operation { name: string; description?: string }

/** A train running a service: its own movers (by snapshot id, once assigned), its status, and when it joins. */
export interface ServiceTrain { id: Id; movers?: Id[]; status: 'draft' | 'active' | 'suspended'; joins_d?: Day }
/**
 * A service: a repeating plan that several trains can run at once, each on its own windows (one bound
 * out while another comes home). The plan is stored once: the setup each train runs once, to join, and
 * the cycle (legs and stays, closing at the start, the closing stay each next run's prep). Its legs are
 * date-free: at a window, or by a rule (see CrossingRule, PassPlan.lineup), each run working its own
 * dates out. Its trains each have their own status and movers.
 */
export interface Service {
  id: Id;
  owner?: Owner;
  notes?: string;
  operation?: string;
  movers: Id[]; // mover classes, as a voyage's
  setup: Voyage['setup'];
  legs: Leg[];
  trains: ServiceTrain[];
}

export interface Plans extends FileHeader {
  file: 'plans';
  voyages: Voyage[];
  // The player's operations: a voyage's `operation` names one. A short description says what it is for.
  operations?: Operation[];
  // Stations' standing stays: what visiting trains may do with each station.
  // Parks: standing orders for parked movers, chiefly what other owners may do with a station.
  parks?: Park[];
  services: Service[];
  feeders: unknown[];
  streams: Stream[];
}

/** What a visiting train may do with a parked mover: with a station's cars and store, or pumping from a tank. */
export type ParkOpKind = 'load' | 'unload' | 'pump' | 'refuel' | 'couple' | 'decouple';
export const PARK_OP_KINDS: ParkOpKind[] = ['load', 'unload', 'pump', 'refuel', 'couple', 'decouple'];

/**
 * A park: the do-nothing stay. A mover that is in no voyage sits parked at its place (its snapshot
 * `at` names a node and nothing else); a park records its standing orders, which only matter when
 * other owners come by. Its owner may do anything. Anyone else may do only what an `allows` entry for
 * their owner lists, so by default nobody else may do anything. Chiefly for stations: on a station
 * with a shunter, cargo moves freely between its cars, so its capacity is pooled by kind (all its tank
 * cars for LH2, say), unless cars themselves are being coupled or left.
 */
export interface Park {
  id: Id;
  mover: Id; // the parked mover, by its id in the snapshot
  // Its standing orders, for its owner's trains, spelled out in full: what cargo it makes available,
  // which of its cars may be taken, what cargo it takes in, and which car types may be left on its
  // couplers. Only what is listed: left out, or empty, is nothing. (The Planner starts a park's orders
  // at everything, written out, and the player cancels what they don't want.) A station's own cars are
  // its store, always open to its owner, whatever its orders.
  // Cars offered by type (any spare car of it: cars are interchangeable), or a particular car by id.
  // Cars accepted by type; `loaded` lists the types it takes as they are, cargo and all, parked with
  // it inside; any other car left on it is emptied into its store.
  // Cargo offered by amount: tonnes (people for crew) or "all" it holds. (A plain list is "all" of each.)
  offers?: { cargo?: OfferedCargo; cars?: Id[] };
  accepts?: { cargo?: Id[]; cars?: Id[]; loaded?: Id[] };
  allows?: { owner: Owner; ops: ParkOpKind[]; cargo?: Id[] }[]; // other owners; no cargo list: any cargo
  operation?: string; // the player's own grouping, as on a voyage
  notes?: string;
}

/**
 * A stream: launches on a schedule rather than runs. A pod stream throws engineless pods along an
 * engineless edge variant: a launch assist at the origin gives the departure Δv, a catcher at the
 * destination the arrival Δv. Each pod is used once and left at the destination. (Sail streams with
 * movers, mover_class and the rest, are in the rulebook but not simulated yet.)
 */
export interface Stream {
  id: Id;
  operation?: string;
  notes?: string;
  edge: Id;
  variant: Id;
  pod?: Id; // car type thrown, for a pod stream
  load?: { cargo: Id; qty: number };
  launch_every_d?: number; // a stream on its own schedule
  // Or a stream timed to meet a voyage: for each pass the voyage makes through the destination (an orbit
  // trains only pass through), pods_per_pass pods are thrown to arrive with it, and it picks them up.
  meets?: Id;
  pods_per_pass?: number; // default 1
  launch_assist?: Id; // structure at the origin
  launch_mode?: Id; // which of its modes, if it has several (default the first)
  arrival_assist?: Id; // structure at the destination
  [key: string]: unknown;
}

// ---------- snapshot ----------

export type Stock = Record<Id, number | { unlimited: true }>;

export interface Snapshot extends FileHeader {
  file: 'snapshot';
  now_d: Day;
  // Movers and cars have an owner; only the owner can manipulate them (fly, couple, load). Cargo has no
  // owner, only possession: whoever holds it. Stations in space are movers, so they have owners;
  // structures and colonies have none for now.
  // A mover's `at`: a node (parked there), a voyage or stream it is underway on, or the mover it is
  // docked to ({"docked": mover id}: a small craft, such as a lander, on one of that mover's couplers
  // of its size, wherever that mover is).
  movers: { id: Id; class: Id; owner: Owner; tanks: Record<Id, number>; at: Record<string, unknown>; hold?: Record<Id, number>; sail_condition?: number }[];
  cars: { id: Id; type: Id; owner: Owner; at: Record<string, unknown>; contents: Record<Id, number> }[];
  stocks: Record<Id, Stock>;
  // The part of `stocks` that is hypothetical (in a hypothetical fuel dump, say), by node. Included in
  // `stocks` so plans can use it; shown apart so a hypothetical amount is never taken for a real one.
  hypothetical_stocks?: Record<Id, Record<Id, number>>;
  structures: Record<Id, { active: boolean }>;
  feeders: Record<Id, unknown>;
  requests?: { id: Id; node: Id; from?: Id /* a structure or a mover (a station or installation) */; note?: string; needs: Record<Id, number>; delivered: Record<Id, number>; on_fulfil?: { build?: Id }; reward?: string; status: string }[]; // reward: free text, what fulfilling it is for
  log: { d: Day; event: string }[];
  rulings: { d: Day; question: string; ruling: string }[];
}

// ---------- a whole game ----------

export interface Game {
  catalog: Catalog;
  world: World;
  plans: Plans;
  snapshot: Snapshot;
}

export const SCHEMA_VERSION = '0.1';

/**
 * A mover class carried as a car: a small craft docked on a coupler of its size (a lander), or a
 * mover being delivered. It weighs nothing as a car; the craft itself and its fuel ride with it
 * (`carries`). Anything that looks up a car type by id falls back to this for a mover class.
 */
export function craftType(cat: { mover_classes: MoverClass[] }, id: Id): CarType | undefined {
  const m = cat.mover_classes.find(x => x.id === id);
  return m ? { id: m.id, name: m.name, kind: 'mover', dry_t: 0, coupler: m.coupler, carries: [m.id] } : undefined;
}
/** A car type by id, or a mover class carried as a car. */
export const carTypeOf = (cat: { car_types: CarType[]; mover_classes: MoverClass[] }, id: Id): CarType | undefined =>
  cat.car_types.find(x => x.id === id) ?? craftType(cat, id);

/** What the game says of every notional L-point (each one's own reason is kept in its notional field). */
export const NOTIONAL_REASON = 'A notional point: other bodies pull on it too strongly for anything to hold station there.';
