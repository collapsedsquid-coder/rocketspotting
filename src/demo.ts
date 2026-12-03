import type { Stream, Game, Op, Operation, Voyage } from './data/schema';

// Example voyages from the rulebook, used by the app's demo list and by the tests.
// Every voyage starts with a setup, done once, whose last stay is the first run's prep; it closes
// with a stay (a repeating voyage at its origin, where it resets for the next run), except after a flyby.
// A voyage starts with its movers only: the setup couples the cars, each with a handle that later
// orders use to name it.

export const voyage = (v: Partial<Voyage> & Pick<Voyage, 'id' | 'movers' | 'setup' | 'legs'>): Voyage => ({ status: 'draft', ...v });

/** A couple order: a car type (or a mover class to carry), and the handle later orders call it by. */
export const couple = (car_type: string, as: string): Op => ({ op: 'couple', car_type, as });

/**
 * Rulebook worked example: Liburna LEO → LLO → LEO at 4.0 km/s each way, 100 t of metals
 * loaded at LEO and dropped at LLO. Repeatable: the closing stay at LEO refuels and reloads for the next run.
 */
export const moonRun = (tenders: number, id = 'moon_run', notes?: string): Voyage => {
  const bulk = 'bulk';
  return voyage({
    id,
    notes,
    repeatable: true,
    movers: ['liburna'],
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [
      ...Array.from({ length: tenders }, (_, i) => couple('tender_lh2_60', `lh2_${i + 1}`)),
      couple('bulk_100', bulk),
      { op: 'refuel', qty: 'fill' }, // the worked example fills to the brim, as the rulebook works it by hand
      { op: 'load', car: bulk, cargo: 'metals', qty: 100 },
    ] }] },
    legs: [
      { edge: 'leo-llo', variant: 'direct' },
      { edge: 'llo-leo', variant: 'direct', phases: [
        { type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'unload', car: bulk, cargo: 'metals', qty: 'all' }] },
        { type: 'transfer' },
        { type: 'stay', node: 'leo', duration_d: 2, ops: [{ op: 'refuel', qty: 'fill' }, { op: 'load', car: bulk, cargo: 'metals', qty: 100 }] },
      ] },
    ],
  });
};

/**
 * Deuterium for the Europa request: load at Iapetus (tugged up from the aerostat to a fuel dump),
 * Iapetus → Venus or Earth → Callisto, aerocapturing and refuelling at the middle stop.
 * The Liburna fills its own tanks at Iapetus; the 225 t tender stays empty, except that on the Earth route it takes 10 t.
 */
export const deuteriumRun = (via: 'venus' | 'earth'): Voyage => {
  const first = via === 'venus' ? 'iapetus_orbit-venus_orbit' : 'iapetus_orbit-leo';
  const second = via === 'venus' ? 'venus_orbit-callisto_l2' : 'leo-callisto_l2';
  const mid = via === 'venus' ? 'venus_orbit' : 'leo';
  return voyage({
    id: `deuterium_via_${via}`,
    operation: 'Operation Laelaps',
    notes: via === 'venus'
      ? 'Not viable: arriving from Saturn, it enters Venus\'s atmosphere at 16.6 km/s, just over the Earth aeroshell\'s 16.5 km/s rating, so it can\'t aerocapture and the arrival burn is far beyond its hydrogen. Deuterium for the Europa shafthead, routed through Venus: aerocapture there, refuel at a hypothetical dump, then on to Callisto. Tests aerocapture, mid-voyage decoupling and refuelling, and hypotheticals making a plan draft-only. Compare with the Earth route.'
      : 'Not viable: the real arrival from Saturn and the 35 t Earth aeroshell leave it 17.7 t of LH2 short getting into LEO, so the hardware check blocks it. Deuterium for the Europa shafthead, routed through Earth: aerocapture at LEO, refuel at the real LEO depot, then on to Callisto. Takes a little longer than the Venus route but needs no fuel dump at Venus.',
    movers: ['liburna'],
    setup: { phases: [{ type: 'stay', node: 'iapetus_orbit', duration_d: 2, ops: [
      couple('cryo_tank_40', 'cryo'),
      couple('earth_aeroshell', 'shell'),
      couple('tender_lh2_225', 'lh2'),
      { op: 'load', car: 'cryo', cargo: 'deuterium', qty: 5 },
      { op: 'refuel', target: 'tanks' },
      ...(via === 'earth' ? [{ op: 'refuel' as const, target: 'tenders' as const, qty: 10 }] : []),
    ] }] },
    legs: [
      { edge: first, variant: 'hohmann' },
      { edge: second, variant: 'hohmann', phases: [
        { type: 'stay', node: mid, duration_d: 10, ops: [{ op: 'decouple', car: 'shell' }, { op: 'refuel' }] },
        { type: 'transfer' },
        { type: 'stay', node: 'callisto_l2', duration_d: 2, ops: [{ op: 'unload', car: 'cryo', cargo: 'deuterium', qty: 'all' }] },
      ] },
    ],
  });
};

/**
 * A small one-way probe, loosely after Pioneer 10: a Plumbatae bus with a hydrolox microtender, loaded with what the trip needs,
 * and a trapped-radiation-detector pod, from LEO to a low-perijove Jupiter capture orbit,
 * or past Jupiter on a faster flyby (one-way: no closing stay).
 */
export const jupiterProbe = (ending: 'orbit' | 'flyby'): Voyage => voyage({
  id: ending === 'orbit' ? 'probe_jupiter_orbit' : 'probe_jupiter_flyby',
  operation: 'Operation Vanguard',
  notes: ending === 'orbit'
    ? 'A one-shot science probe after Pioneer 10: a Plumbatae bus, a small hydrolox tender and a radiation detector pod, captured into a low-perijove Jupiter orbit. Tests a mover under a tonne and the kilogram display.'
    : 'The same probe on a faster Pioneer-style flyby: no arrival burn and no closing stay. Tests the one-way flyby ending.',
  movers: ['plumbatae'],
  setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [
    couple('microtender_hx_850', 'hx'),
    couple('trd_pod', 'pod'),
    { op: 'refuel', qty: ending === 'orbit' ? 0.68 : 0.82 },
  ] }] },
  legs: [{
    edge: 'leo-jupiter_low_orbit',
    variant: ending === 'orbit' ? 'hohmann' : 'pioneer_flyby',
    phases: ending === 'orbit' ? [{ type: 'stay', node: 'jupiter_low_orbit', duration_d: 0 }] : [],
  }],
});

/**
 * Metals out, ice back: a Liburna loop based at the Luna L2 station. It never lands: Kestrels work
 * the Luna surface below (kestrelLunaShuttle). Out by LEO, where it refuels, then the NTR crossing
 * to a loose Jupiter capture orbit and a microwave-drive spiral to Callisto L2 (a second LH2 tender); metals swapped
 * for ice there, then home with aerocapture at Earth, a refuel at LEO, and up to L2.
 */
export const iceHauler = (): Voyage => voyage({
  id: 'callisto_ice_hauler',
  operation: 'Operation Laelaps',
  notes: 'Not viable since the Earth aeroshell (35 t) replaced the light one: carried out to Jupiter and back, it leaves the microwave spiral to Callisto 6.6 t of LH2 short, so the hardware check blocks it. The Galea version (callisto_ice_hauler_galea) flies the run. Loaded both ways: metals out to Callisto, ice back, based at the Luna L2 station. The train never lands: a Liburna can\'t put it on Luna (thrust-to-weight under 0.8), so Kestrels shuttle between L2 and the surface. Refuels at L2 and LEO each way, crosses on the NTR, spirals in to Callisto L2 on the microwave drive (about 90 days, on nearly 90 t of hydrogen, which is why it takes two 225 t LH2 tenders), and aerocaptures home. Tests per-leg drive choice, the spiral-time rule and a two-way loop.',
  repeatable: true,
  movers: ['liburna'],
  // First run only: made up at LEO, filled there, up to L2, where it loads metals.
  setup: { phases: [
    { type: 'stay', node: 'leo', duration_d: 5, ops: [
      couple('tender_lh2_225', 'lh2'),
      couple('bulk_100', 'bulk'),
      couple('tender_lh2_225', 'lh2b'),
      couple('earth_aeroshell', 'shell'),
      { op: 'refuel' },
    ] },
    { type: 'local', edge: 'leo-luna_l2', variant: 'direct' },
    { type: 'stay', node: 'luna_l2', duration_d: 3, ops: [{ op: 'refuel' }, { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 }] },
  ] },
  legs: [
    { edge: 'luna_l2-leo', variant: 'direct' },
    { edge: 'leo-jupiter_capture', variant: 'hohmann', phases: [{ type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] }] },
    { edge: 'jupiter_capture-callisto_l2', variant: 'spiral', mode: 'met' },
    { edge: 'callisto_l2-leo', variant: 'hohmann', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [
      { op: 'unload', car: 'bulk', cargo: 'metals', qty: 'all' },
      { op: 'load', car: 'bulk', cargo: 'water', qty: 100 },
      { op: 'refuel' },
    ] }] },
    { edge: 'leo-luna_l2', variant: 'direct', phases: [
      { type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] },
      { type: 'transfer' },
      { type: 'stay', node: 'luna_l2', duration_d: 3, ops: [
        { op: 'unload', car: 'bulk', cargo: 'water', qty: 'all' },
        { op: 'refuel' },
        { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 },
      ] },
    ] },
  ],
});

/**
 * The Luna L2 station's lander service: a Kestrel takes ice (as water) down from L2 to the Luna
 * surface and brings metals back up. Methalox both ways, from a tender: Luna has no native carbon
 * to make methalox (its methalox plant runs on methane shipped in), so the Kestrel brings its own.
 */
export const kestrelLunaShuttle = (load: number, id = 'kestrel_luna_shuttle', notes?: string): Voyage => voyage({
  id,
  operation: 'Project Rebis',
  notes: notes ?? `A Kestrel shuttling between the Luna L2 station and the surface: ${load} t of ice (water) down, ${load} t of metals up, with a 40 t methalox tender for the round trip (Luna has no native carbon to make methalox, so it brings its own).`,
  repeatable: true,
  movers: ['kestrel'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [
    couple('tender_mx_40', 'mx'),
    couple('bulk_100', 'bulk'),
    { op: 'refuel' },
    { op: 'load', car: 'bulk', cargo: 'water', qty: load },
  ] }] },
  legs: [
    { edge: 'luna_l2-luna_surface', variant: 'landing', phases: [{ type: 'stay', node: 'luna_surface', duration_d: 2, ops: [
      { op: 'unload', car: 'bulk', cargo: 'water', qty: 'all' },
      { op: 'load', car: 'bulk', cargo: 'metals', qty: load },
    ] }] },
    { edge: 'luna_surface-luna_l2', variant: 'ascent', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [
      { op: 'unload', car: 'bulk', cargo: 'metals', qty: 'all' },
      { op: 'refuel' },
      { op: 'load', car: 'bulk', cargo: 'water', qty: load },
    ] }] },
  ],
});

/**
 * Delivering a tug: a Liburna takes a fuelled Kestrel and a loaded 40 t methalox tender, both as
 * cars, from LEO to Callisto L2 on the ice hauler's route, leaves them there and comes back empty.
 * The methalox is cargo: the Liburna can't burn it, so it isn't voyage propellant.
 */
export const tugDelivery = (): Voyage => voyage({
  id: 'kestrel_delivery',
  operation: 'Operation Laelaps',
  notes: 'Delivers a Kestrel tug and a full methalox tender to Callisto L2 as cars, then returns to LEO empty. One trip, no loop. Tests a mover carried as a car, a tender carried as cargo (counted with the tenders, but not as voyage propellant), and refuelling that leaves cargo tenders alone.',
  movers: ['liburna'],
  setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 5, ops: [
    couple('tender_lh2_225', 'lh2'),
    couple('tender_lh2_225', 'lh2b'),
    couple('tender_mx_40', 'mx'),
    couple('kestrel', 'kestrel'),
    { op: 'refuel' },
    { op: 'load', car: 'mx', cargo: 'methalox', qty: 'fill' },
    { op: 'load', car: 'kestrel', cargo: 'methalox', qty: 'fill' },
  ] }] },
  legs: [
    { edge: 'leo-jupiter_capture', variant: 'hohmann' },
    { edge: 'jupiter_capture-callisto_l2', variant: 'spiral', mode: 'met' },
    { edge: 'callisto_l2-leo', variant: 'hohmann', phases: [
      { type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [{ op: 'decouple', car: 'kestrel' }, { op: 'decouple', car: 'mx' }, { op: 'refuel' }] },
      { type: 'transfer' },
      { type: 'stay', node: 'leo', duration_d: 1 },
    ] },
  ],
});

/**
 * Crew rotation to Europa: a Liburna takes 24 people from Luna to Europa orbit by way of Callisto L2,
 * where it refuels and fills a methalox tender for the rockhopper. The hopper ferries everyone down
 * in three trips, the ship waits out the season in orbit, the hopper brings everyone back up, and the
 * ship returns through Callisto to Luna, where the next crew boards.
 */
export const europaCrewRotation = (): Voyage => voyage({
  id: 'europa_crew_rotation',
  operation: 'Operation Laelaps',
  notes: 'A crew rotation from Luna to the Europa surface: 24 people out by way of Callisto L2, down to the surface by Rockhopper in three trips, back up at the end of the season, home to Luna. The Liburna never lands: it waits in low lunar orbit, by the Spruce there, while the Rockhopper docked on its small coupler brings the crew up from the Moon and later takes them home, fuelled from the Spruce\'s methalox tenders: a full tank, and more in the train\'s methalox tender for the top-ups before each trip. Three round trips to the surface take about 28 t each way the crew goes, more than twice the Rockhopper\'s 12 t tank, so the first run\'s visits take about 100 t: more than the Spruce\'s two tenders hold today, which is a fuel warning, not a block. At Europa the Rockhopper fuels from the train\'s own methalox tender, filled at Callisto L2. Tests crew as cargo, a small craft docked on a small coupler, the shuttle order and a hopper fuelled from a cargo tender. The faster variant does not close with one Liburna, and Callisto L2 does not stock enough LH2 for both visits yet.',
  repeatable: true,
  movers: ['liburna'],
  // First run only: made up at LEO, fuelled there, up to low lunar orbit, where the Rockhopper brings the first crew up.
  setup: { phases: [
    { type: 'stay', node: 'leo', duration_d: 5, ops: [
      couple('tender_lh2_225', 'lh2'),
      couple('crew_24', 'sleeper'),
      couple('rockhopper', 'hopper'),
      couple('tender_mx_40', 'mx'),
      { op: 'refuel' },
    ] },
    { type: 'local', edge: 'leo-llo', variant: 'direct' },
    { type: 'stay', node: 'llo', duration_d: 3, ops: [
      { op: 'load', car: 'hopper', cargo: 'methalox', qty: 'fill' },
      { op: 'load', car: 'mx', cargo: 'methalox', qty: 22 },
      { op: 'shuttle', car: 'hopper', with_car: 'sleeper', cargo: 'crew', qty: 24, node: 'luna_surface', dir: 'back' },
    ] },
  ] },
  legs: [
    { edge: 'llo-leo', variant: 'direct' },
    { edge: 'leo-callisto_l2', variant: 'hohmann', phases: [{ type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] }] },
    { edge: 'callisto_l2-europa_orbit', variant: 'transfer', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [
      { op: 'refuel' },
      { op: 'load', car: 'mx', cargo: 'methalox', qty: 'fill' },
      { op: 'load', car: 'hopper', cargo: 'methalox', qty: 'fill' },
    ] }] },
    { edge: 'europa_orbit-callisto_l2', variant: 'transfer', phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 170, ops: [
      { op: 'shuttle', car: 'hopper', with_car: 'sleeper', cargo: 'crew', qty: 'all', node: 'europa_surface', dir: 'out' },
      { op: 'shuttle', car: 'hopper', with_car: 'sleeper', cargo: 'crew', qty: 24, node: 'europa_surface', dir: 'back' },
    ] }] },
    { edge: 'callisto_l2-leo', variant: 'hohmann', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [{ op: 'refuel' }] }] },
    { edge: 'leo-llo', variant: 'direct', phases: [
      { type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] },
      { type: 'transfer' },
      { type: 'stay', node: 'llo', duration_d: 3, ops: [
        { op: 'load', car: 'hopper', cargo: 'methalox', qty: 'fill', at: 'start' },
        { op: 'load', car: 'mx', cargo: 'methalox', qty: 22, at: 'start' },
        { op: 'shuttle', car: 'hopper', with_car: 'sleeper', cargo: 'crew', qty: 'all', node: 'luna_surface', dir: 'out' },
        { op: 'load', car: 'hopper', cargo: 'methalox', qty: 'fill' },
        { op: 'load', car: 'mx', cargo: 'methalox', qty: 22 }, // enough for the trips, and little left to carry to Jupiter
        { op: 'shuttle', car: 'hopper', with_car: 'sleeper', cargo: 'crew', qty: 24, node: 'luna_surface', dir: 'back' },
      ] },
    ] },
  ],
});

/**
 * The same delivery with a Heron, the hydrolox tug. The Heron and its tender travel and are left empty:
 * fuelling them from Callisto L2's ice-cracker hydrolox is their intended use, not part of this voyage.
 */
export const heronDelivery = (): Voyage => voyage({
  id: 'heron_delivery',
  operation: 'Operation Laelaps',
  notes: 'The Kestrel delivery redone with a Heron hydrolox tug and an empty hydrolox tender, both left empty at Callisto L2. Intended use: they fill up from Callisto\'s ice-cracker hydrolox, so no tug fuel is hauled from the inner system. Compare the departure mass and margins with kestrel_delivery.',
  movers: ['liburna'],
  setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 5, ops: [
    couple('tender_lh2_225', 'lh2'),
    couple('tender_hx_40', 'hx'),
    couple('heron', 'heron'),
    { op: 'refuel' },
  ] }] },
  legs: [
    { edge: 'leo-jupiter_capture', variant: 'hohmann' },
    { edge: 'jupiter_capture-callisto_l2', variant: 'spiral', mode: 'met' },
    { edge: 'callisto_l2-leo', variant: 'hohmann', phases: [
      { type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [
        { op: 'decouple', car: 'heron' },
        { op: 'decouple', car: 'hx' },
        { op: 'refuel' },
      ] },
      { type: 'transfer' },
      { type: 'stay', node: 'leo', duration_d: 1 },
    ] },
  ],
});

/**
 * Metals for the Europa drilling request, hauled straight from Callisto L2 to the Europa surface by
 * a Heron, landing under its own power. Kept as a blocked draft on purpose: the round trip is
 * 5.5 km/s each way, a mass ratio of about 12 on hydrolox, and a fuelled Heron has about 4.3.
 */
export const heronMetalsToEuropa = (): Voyage => voyage({
  id: 'heron_metals_europa',
  operation: 'Operation Laelaps',
  notes: 'Metals for the Europa drilling request, hauled from Callisto L2 straight down to the Europa surface by a Heron landing under its own power, then back up for the next load. Kept as an example of a plan the hardware check blocks: 5.5 km/s each way is a mass ratio of about 12 on hydrolox, and even a fuelled Heron with nothing attached has about 4.3. Alternatives: the Heron as a lander between Europa orbit and the surface, supplied by a Liburna; hydrolox made on Europa; or lithobraking cargo, later. Needs a Heron at Callisto L2 to activate (heron_delivery takes one there).',
  repeatable: true,
  movers: ['heron'],
  setup: { phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [
    couple('tender_hx_40', 'hx'),
    couple('bulk_100', 'bulk'),
    { op: 'refuel' },
    { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 },
  ] }] },
  legs: [
    { edge: 'callisto_l2-europa_surface', variant: 'transfer_landing', phases: [
      { type: 'stay', node: 'europa_surface', duration_d: 2, ops: [{ op: 'deliver', car: 'bulk', request: 'europa_drilling', cargo: 'metals', qty: 'all' }] },
    ] },
    { edge: 'europa_surface-callisto_l2', variant: 'ascent_transfer', phases: [
      { type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [{ op: 'refuel' }, { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 }] },
    ] },
  ],
});

/** The example operations, with what each is for. Saved plans can rename or redescribe them. */
export const demoOperations = (): Operation[] => [
  { name: 'Operation Laelaps', description: 'Build a full underground human habitat on Europa, one that can reach and explore the subcrustal sea, and possibly more. Step one, under way: start drilling the ice shaft, by delivering deuterium, metals, crew and the driller to the Europa shafthead and setting up the tugs and supply runs at Callisto L2 that it depends on.' },
  { name: 'Project Rebis', description: 'Construct and deploy space-based solar power satellites from the Moon, using asteroid metal and lunar silicon. The early equipment was designed around it and around each other: the Luna mass driver, the satellite fairing, the solar power satellite, the Kestrel and the Pelican. The works on the Moon builds a satellite every 10 days; the driver throws each one up, a Kestrel catches it and brings it to the L2 station, and a Pelican takes them three at a time to Rebis Station One in GEO, which beams power to a rectenna on Earth. Not fully simulated yet: production is not, and nor are the station\'s power and the supply runs between the L2 station and the surface' },
  { name: 'Project Ea-Nasir', description: 'Precious metals from the Moon to the ground on Earth: the smelter separates platinum-group metals and gold from asteroid ore, and Arions, built on the Moon mostly of glass fibre, are loaded with them and thrown by the long retrograde driver down to Earth\'s atmosphere, one at a time as the metals accumulate.' },
  { name: 'Project Phlogiston', description: 'Methane for the Moon\'s methalox, from Ryugu. A Blue Dragon there digs carbonaceous ore and refines it into liquid methane, 75% carbon against the ore\'s 4%. Montgolfières, methane-hauling sails, or Chert pairs with a cryo tank bring it to the Luna L2 station, and methalox plants at L2 and on the Moon turn it and water into methalox. Raw ore can still go to the chewer on the surface for carbon. Methane is the scarce part: the methalox plants want far more than one Dragon makes.' },
  { name: 'Operation Vanguard', description: 'Build a full radiation observatory and research centre. It starts with robotic probes sent ahead of crews: Plumbatae probes to look at Jupiter and its radiation belts.' },
];

/**
 * The same haul made viable: the Heron stops at a hypothetical hydrolox depot in Europa orbit on the
 * way down and on the way back up. The 4.1 km/s crossing from Callisto L2 is the limit: full tanks
 * and tender carry at most about 24 t of metals, so it takes 20 t a trip (ten trips for the request).
 */
export const heronMetalsViaEuropaOrbit = (): Voyage => voyage({
  id: 'heron_metals_via_europa_orbit',
  operation: 'Operation Laelaps',
  notes: 'The Heron metals haul made viable by a hypothetical hydrolox depot in Europa orbit: refuel there on the way down and on the way back up. The 4.1 km/s crossing from Callisto L2 limits the load to about 24 t with full tanks and tender, so 20 t a trip: ten trips for the 200 t the drilling request needs. The tender is left at the depot while the Heron lands: with it aboard, thrust-to-weight on the Europa surface would be 0.94, under the 1.2 a landing needs. Wasteful of time and hydrolox, but in Jupiter space there\'s plenty of both. Draft-only until the depot exists; compare heron_metals_europa, which tries it without the depot.',
  repeatable: true,
  movers: ['heron'],
  setup: { phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [
    couple('tender_hx_40', 'hx'),
    couple('bulk_100', 'bulk'),
    { op: 'refuel' },
    { op: 'load', car: 'bulk', cargo: 'metals', qty: 20 },
  ] }] },
  legs: [
    // The tender stays in orbit: with it, the Heron's thrust-to-weight on Europa is only 0.94.
    { edge: 'callisto_l2-europa_orbit', variant: 'transfer', phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 1, ops: [{ op: 'decouple', car: 'hx' }, { op: 'refuel' }] }] },
    { edge: 'europa_orbit-europa_surface', variant: 'landing', phases: [
      { type: 'stay', node: 'europa_surface', duration_d: 2, ops: [{ op: 'deliver', car: 'bulk', request: 'europa_drilling', cargo: 'metals', qty: 20 }] },
    ] },
    { edge: 'europa_surface-europa_orbit', variant: 'ascent', phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 1, ops: [couple('tender_hx_40', 'hx'), { op: 'refuel' }] }] },
    { edge: 'europa_orbit-callisto_l2', variant: 'transfer', phases: [
      { type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [{ op: 'refuel' }, { op: 'load', car: 'bulk', cargo: 'metals', qty: 20 }] },
    ] },
  ],
});

/**
 * A Heron hauling hydrolox to the hypothetical Europa orbit depot, in a cryo tank (freight the Heron
 * can't burn). A test of unloading into a hypothetical station, and a lesson: the 4.1 km/s crossing
 * burns about 60% of the stack, so the Heron must take fuel back from the depot to get home, and
 * delivers only about a tonne net per trip. Hydrolox for Europa orbit should come on a nuclear tug.
 */
export const heronHydroloxToEuropaOrbit = (): Voyage => voyage({
  id: 'heron_hydrolox_to_europa_orbit',
  operation: 'Operation Laelaps',
  notes: 'A Heron hauls hydrolox from Callisto L2 to the hypothetical Europa orbit depot in a 40 t cryo tank (freight, so the Heron cannot burn it), unloads it into the depot and takes back just enough to get home. Tests unloading into a hypothetical station. A lesson too: the 4.1 km/s crossing burns about 60% of the stack, so 25 t delivered less 24 t taken back is about a tonne net per trip. Hydrolox for Europa orbit is better carried by a Liburna, whose NTR has twice the Isp.',
  repeatable: true,
  movers: ['heron'],
  setup: { phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [
    couple('tender_hx_40', 'hx'),
    couple('cryo_tank_40', 'cargo'),
    { op: 'refuel' },
    { op: 'load', car: 'cargo', cargo: 'hydrolox', qty: 25 },
  ] }] },
  legs: [
    { edge: 'callisto_l2-europa_orbit', variant: 'transfer', phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 1, ops: [
      { op: 'unload', car: 'cargo', cargo: 'hydrolox', qty: 25 },
      { op: 'refuel', target: 'tanks', qty: 24 }, // just enough to get home
    ] }] },
    { edge: 'europa_orbit-callisto_l2', variant: 'transfer', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 3, ops: [
      { op: 'refuel' },
      { op: 'load', car: 'cargo', cargo: 'hydrolox', qty: 25 },
    ] }] },
  ],
});

/**
 * Two Herons landing the 80 t ice shaft driller from the hypothetical Europa orbit depot: the one piece
 * of the drilling request that has to go down whole. Fuel is not the limit, thrust is: one Heron with
 * its tender could carry the fuel (47 t to land, 11 t to spare) but has a thrust-to-weight of 0.61 on
 * the ground. Two Herons with no tender land at 1.26 with about 4 t to spare after the climb back.
 */
export const heronDrillerToEuropa = (): Voyage => voyage({
  id: 'heron_driller_to_europa',
  operation: 'Operation Laelaps',
  notes: 'Two Herons land the 80 t ice shaft driller on Europa from the hypothetical Europa orbit depot, deliver it to the drilling request and climb back to the depot to refuel. One piece, one trip. Thrust is the limit, not fuel: one Heron with a full 40 t tender has the fuel but only 0.61 thrust-to-weight on the ground, under the 1.2 a landing needs. Two Herons, no tender, touch down at 1.26 and get back up with about 4 t of hydrolox to spare. Draft-only until the depot exists, and the driller would have to get to the depot first (it is on the Luna surface today).',
  movers: ['heron', 'heron'],
  setup: { phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 2, ops: [
    couple('bulk_100', 'bulk'),
    { op: 'refuel' },
    { op: 'load', car: 'bulk', cargo: 'ice_shaft_driller', qty: 80 },
  ] }] },
  legs: [
    { edge: 'europa_orbit-europa_surface', variant: 'landing', phases: [
      { type: 'stay', node: 'europa_surface', duration_d: 2, ops: [{ op: 'deliver', car: 'bulk', request: 'europa_drilling', cargo: 'ice_shaft_driller', qty: 'all' }] },
    ] },
    { edge: 'europa_surface-europa_orbit', variant: 'ascent', phases: [{ type: 'stay', node: 'europa_orbit', duration_d: 1, ops: [{ op: 'refuel' }] }] },
  ],
});

/**
 * The ice hauler on a Galea: the liquid core makes the direct crossing to Callisto L2 (11.2 km/s) on
 * hydrogen alone, so it needs no second tender and no spiral, and carries the full 100 t both ways.
 * The Liburna has to go by the capture orbit and a spiral with two tenders; on this direct route it is over 100 t of LH2 short.
 */
export const iceHaulerGalea = (): Voyage => voyage({
  id: 'callisto_ice_hauler_galea',
  operation: 'Operation Laelaps',
  notes: 'The Callisto ice hauler on a Galea, the liquid-core NTER. The Liburna does this run by the Jupiter capture orbit and a microwave spiral with two 225 t LH2 tenders (callisto_ice_hauler), and flying direct it would be over 100 t of LH2 short. The Galea flies direct from LEO to Callisto L2 on its liquid core: one tender, no spiral, 100 t of metals out and 100 t of water back. It takes only the hydrogen the crossing needs, plus 5%, and arrives with about 13 t of it to spare. Galeas are scarce and dear, so this is the job to spend one on.',
  repeatable: true,
  movers: ['galea'],
  setup: { phases: [
    { type: 'stay', node: 'leo', duration_d: 5, ops: [
      couple('tender_lh2_225', 'lh2'),
      couple('bulk_100', 'bulk'),
      couple('earth_aeroshell', 'shell'),
      { op: 'refuel' },
    ] },
    { type: 'local', edge: 'leo-luna_l2', variant: 'direct' },
    { type: 'stay', node: 'luna_l2', duration_d: 3, ops: [{ op: 'refuel' }, { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 }] },
  ] },
  legs: [
    { edge: 'luna_l2-leo', variant: 'direct' },
    { edge: 'leo-callisto_l2', variant: 'hohmann', phases: [{ type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] }] },
    { edge: 'callisto_l2-leo', variant: 'hohmann', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 10, ops: [
      { op: 'unload', car: 'bulk', cargo: 'metals', qty: 'all' },
      { op: 'load', car: 'bulk', cargo: 'water', qty: 100 },
      { op: 'refuel' },
    ] }] },
    { edge: 'leo-luna_l2', variant: 'direct', phases: [
      { type: 'stay', node: 'leo', duration_d: 5, ops: [{ op: 'refuel' }] },
      { type: 'transfer' },
      { type: 'stay', node: 'luna_l2', duration_d: 3, ops: [
        { op: 'unload', car: 'bulk', cargo: 'water', qty: 'all' },
        { op: 'refuel' },
        { op: 'load', car: 'bulk', cargo: 'metals', qty: 100 },
      ] },
    ] },
  ],
});

/**
 * The mass-driver Oberth route to Callisto, flown by a Liburna: out of LLO onto the fall, where it meets
 * a pod of metals the retrograde driver threw down the same path, and the departure burn at a 400 km
 * perigee, timed to the Moon's lineup inside the Jupiter window.
 */
export const oberthToCallisto = (): Voyage => voyage({
  id: 'oberth_to_callisto',
  operation: 'Operation Laelaps',
  notes: 'The mass-driver Oberth route to Callisto L2: a Liburna leaves LLO onto the fall from the Moon, meets the pod of metals the retrograde driver threw down the same path (stream oberth_pods_to_callisto), and burns for Jupiter at a 400 km perigee, where the burn buys the most. It has to leave when the Moon lines up inside the Jupiter window, about once every 26 days and for only a few hours. The empty pod is left at Callisto L2.',
  movers: ['liburna'],
  setup: { phases: [
    { type: 'stay', node: 'luna_l2', duration_d: 2, ops: [
      couple('tender_lh2_225', 'lh2'),
      { op: 'refuel' },
    ] },
    { type: 'local', edge: 'luna_l2-llo', variant: 'transfer' },
    { type: 'stay', node: 'llo', duration_d: 1, ops: [] },
  ] },
  legs: [
    { edge: 'llo-earth_lunar_fall', variant: 'fall', pickup: { stream: 'oberth_pods_to_callisto', as: 'pod' } },
    { edge: 'earth_lunar_fall-callisto_l2', variant: 'perigee', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 5, ops: [
      { op: 'unload', car: 'pod', cargo: 'metals', qty: 'all' },
      { op: 'decouple', car: 'pod' },
    ] }] },
  ],
});

/** The pods for oberth_to_callisto: thrown retrograde onto the fall, one a pass, to meet the Liburna. */
export const oberthPodsToCallisto = (): Stream => ({
  id: 'oberth_pods_to_callisto',
  operation: 'Operation Laelaps',
  notes: 'A retrograde mass driver on the Moon throws an 18 t pod of metals onto the fall to a low Earth perigee, timed so the Liburna of oberth_to_callisto, leaving LLO the same day, meets it on the way down. Nothing catches the pod: if the voyage misses it, it is lost. It takes the long retrograde driver (2.52 km/s), not the farside one that throws to L2 (2.4).',
  edge: 'luna_surface-earth_lunar_fall',
  variant: 'driver',
  pod: 'driver_pod_18',
  load: { cargo: 'metals', qty: 18 },
  meets: 'oberth_to_callisto',
  pods_per_pass: 1,
  launch_assist: 'luna_driver_retro_1',
});

/**
 * Project Phlogiston's carbon run: two Cherts, one with a 40 t cryo tank and one with an argon
 * tender, from the Luna L2 station to Ryugu, where the Blue Dragon refines carbonaceous ore into
 * liquid methane, and back with a full tank: 40 t of methane, 30 t of carbon. Thrust sets the pace:
 * 3 N between them.
 */
export const phlogistonRyuguCarbon = (): Voyage => voyage({
  id: 'phlogiston_ryugu_carbon',
  operation: 'Project Phlogiston',
  notes: 'Methane from Ryugu, refined there by the Blue Dragon, for the Moon. Two Cherts fly as a pair, one coupling a 40 t cryo tank and the other a 20 t argon tender, since one Chert can\'t carry both or make the trip alone. Out from the Luna L2 station to Ryugu, where the Dragon digs carbonaceous ore and refines it into liquid methane, then back with a full tank: 40 t of methane holds 30 t of carbon, ten times what 75 t of raw ore did. Slow: 3 N between them on argon. The methane goes into the L2 depot, where the methalox plant turns it and water into methalox; a Montgolfière does the same run by sail in about a year (montgolfiere_methane_run).',
  repeatable: true,
  movers: ['chert', 'chert'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [couple('cryo_tank_40', 'tank'), couple('tender_ar_20', 'ar'), { op: 'refuel' }] }] },
  legs: [
    { edge: 'luna_l2-ryugu_orbit', variant: 'low_thrust', mode: 'ion', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 30, ops: [{ op: 'pump', source: 'bdr_01', car: 'tank', cargo: 'methane', qty: 40 }] }] },
    { edge: 'ryugu_orbit-luna_l2', variant: 'low_thrust', mode: 'ion', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [{ op: 'unload', car: 'tank', cargo: 'methane', qty: 'all' }, { op: 'refuel' }] }] },
  ],
});

/**
 * Project Phlogiston by sail: a Montgolfière from the Luna L2 station to Ryugu and back with 40 t of
 * liquid methane from the Blue Dragon, in its sail-shaded tank. No window, and no propellant but a
 * little argon for corrections.
 */
export const montgolfiereMethaneRun = (): Voyage => voyage({
  id: 'montgolfiere_methane_run',
  operation: 'Project Phlogiston',
  notes: 'A Montgolfière, a methane-hauling sail, out from the Luna L2 station to Ryugu empty, about 300 days, and back with 40 t of liquid methane from the Blue Dragon, about 420. The methane goes into the L2 depot, where the methalox plant turns it and water into methalox. 30 t of carbon a trip, about one round trip a year, and no propellant but a little argon for corrections: the Chert pair takes about eight years for the same 40 t.',
  repeatable: true,
  movers: ['montgolfiere'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [{ op: 'refuel' }] }] },
  legs: [
    { edge: 'luna_l2-ryugu_orbit', variant: 'sail', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 10, ops: [{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 40 }] }] },
    { edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [{ op: 'unload', car: 'hold', cargo: 'methane', qty: 'all' }, { op: 'refuel' }] }] },
  ],
});

/**
 * Someone else's voyage: Ixion Lines, a freight company, runs supplies out to the Saturn system on
 * its own Liburna. You can see it and check it, but not change or activate it.
 */
export const ixionIapetusRun = (): Voyage => voyage({
  id: 'ixion_iapetus_run',
  owner: 'Ixion Lines',
  notes: 'Ixion Lines\' supply run to Iapetus: electronics for the deuterium works at Saturn, on its own Liburna with a 225 t LH2 tender and a parcel car. Not yours: you can see it, but only Ixion Lines can change or activate it.',
  movers: ['liburna'],
  setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 2, ops: [
    couple('tender_lh2_225', 'lh2'),
    couple('mail_10', 'parcel'),
    { op: 'load', car: 'parcel', cargo: 'electronics', qty: 10 },
    { op: 'refuel' },
  ] }] },
  legs: [
    { edge: 'leo-iapetus_orbit', variant: 'hohmann', phases: [{ type: 'stay', node: 'iapetus_orbit', duration_d: 5, ops: [
      { op: 'unload', car: 'parcel', cargo: 'electronics', qty: 'all' },
    ] }] },
  ],
});

/**
 * A limax (a slug) and a mining rig taken out to Ryugu by a Pelican and left there: the rig coupled to the
 * limax, working, without tying up a Chert. Project Phlogiston's second rig.
 */
export const limaxRigToRyugu = (): Voyage => voyage({
  id: 'limax_rig_to_ryugu',
  operation: 'Project Phlogiston',
  notes: 'A rig for Ryugu\'s carbonaceous ore without tying up a Chert: a Pelican hauls a limax, a slug, and a prospecting rig out from the Luna L2 station with an argon tender, leaves the limax at Ryugu and hands it the rig (coupled to the slug, the rig is working, not parked), and comes home with the tender. The limax can\'t make the trip itself: its ion engine is for manoeuvring.',
  movers: ['pelican'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [
    couple('limax', 'slug'),
    couple('prospecting_rig', 'rig'),
    couple('tender_ar_20', 'ar'),
    { op: 'load', car: 'slug', cargo: 'argon', qty: 'fill' },
    { op: 'refuel' },
  ] }] },
  legs: [
    { edge: 'luna_l2-ryugu_orbit', variant: 'low_thrust', mode: 'vasimr', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 5, ops: [
      { op: 'decouple', car: 'slug' },
      { op: 'decouple', car: 'rig', to: 'slug' },
    ] }] },
    { edge: 'ryugu_orbit-luna_l2', variant: 'low_thrust', mode: 'vasimr', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [{ op: 'refuel' }] }] },
  ],
});

/**
 * Precious metals to Earth: an Arion, loaded on the Moon, thrown retrograde by the long driver onto
 * the fall, and down through the atmosphere to a landing zone. One-way: the Arion is spent.
 */
export const arionPreciousMetals = (): Voyage => voyage({
  id: 'arion_precious_metals',
  operation: 'Project Ea-Nasir',
  notes: 'An Arion loaded with 13.8 t of precious metals from the Moon\'s smelter and half a tonne of methalox, 20 t in all, thrown retrograde by the long mass driver onto the fall towards Earth. Five days down, it corrects its aim into the entry corridor, enters at 11 km/s behind its shell, and lands under a parafoil. One-way: the Arion is spent.',
  movers: ['arion'],
  setup: { phases: [{ type: 'stay', node: 'luna_surface', duration_d: 1, ops: [
    { op: 'load', car: 'hold', cargo: 'precious_metals', qty: 13.8 },
    { op: 'refuel', qty: 'fill' },
  ] }] },
  legs: [
    { edge: 'luna_surface-earth_lunar_fall', variant: 'driver', launch_assist: 'luna_driver_retro_1' },
    { edge: 'earth_lunar_fall-earth_surface', variant: 'entry', phases: [{ type: 'stay', node: 'earth_surface', duration_d: 1, ops: [
      { op: 'unload', car: 'hold', cargo: 'precious_metals', qty: 'all' },
    ] }] },
  ],
});

export const demoVoyages = (): Voyage[] => [
  moonRun(1, 'moon_run_one_tender', "The rulebook's worked example: 100 t of metals from LEO to low lunar orbit and back on one tender. It would have to bring 7.1 t more LH2 for the return, so the hardware check blocks it."),
  moonRun(2, 'moon_run_two_tenders', 'The fix for the worked example: a second tender gets it home with about 17 t to spare. Like the worked example, it fills to the brim ("qty": "fill"); a refuel with no qty would take only what the round trip needs and come home with about 8 t. LEO has no metals in the starter, so today it would fly empty (a cargo note, not a block).'),
  deuteriumRun('venus'),
  deuteriumRun('earth'),
  jupiterProbe('orbit'),
  jupiterProbe('flyby'),
  iceHauler(),
  iceHaulerGalea(),
  oberthToCallisto(),
  phlogistonRyuguCarbon(),
  montgolfiereMethaneRun(),
  limaxRigToRyugu(),
  rebisKestrelCatch(),
  rebisPelicanToGeo(),
  ixionIapetusRun(),
  kestrelLunaShuttle(20, 'kestrel_luna_shuttle', 'A Kestrel shuttling between the Luna L2 station and the surface: 20 t of ice (water) down, 20 t of metals up, with a 40 t methalox tender for the round trip (Luna has no native carbon to make methalox, so it brings its own). Blocked: 2.5 km/s each way on a 360 s engine, carrying its own fuel for the climb back, and 90 kN against Luna\'s gravity. It can neither land nor lift off with 54 t on the ground (thrust-to-weight 1.03, needs 1.2), and it is 25.5 t of methalox short for the climb. See kestrel_luna_shuttle_3t for what one Kestrel can actually do.'),
  kestrelLunaShuttle(3, 'kestrel_luna_shuttle_3t', 'The Kestrel Luna shuttle cut down to what one Kestrel can do: 3 t of ice down and 3 t of metals up per trip. About 3.5 t is the limit, set by fuel for the climb back (the Kestrel carries all of it from L2) with thrust nearly as tight. Viable, but a poor way to move metals: the Luna mass driver, or a lander that refuels on Luna\'s own hydrolox, would do far better.'),
  tugDelivery(),
  heronDelivery(),
  europaCrewRotation(),
  heronMetalsToEuropa(),
  heronMetalsViaEuropaOrbit(),
  heronHydroloxToEuropaOrbit(),
  heronDrillerToEuropa(),
  arionPreciousMetals(),
];

/**
 * Hypothetical fuel dumps: Iapetus and Venus orbit (the deuterium runs), Europa orbit (the Heron
 * hauls). Unlimited, as hypothetical structures are by default: a source and sink for anything a
 * depot can store, so a plan's check reports what it would take from them and give to them.
 */
export function withHypotheticalDumps(g: Game): Game {
  const out = structuredClone(g);
  const add = (node: string, note: string) => {
    if (out.world.structures.some(s => s.id === `${node}_dump`)) return;
    out.world.structures.push({ id: `${node}_dump`, type: 'depot', node, hypothetical: true, note });
  };
  add('iapetus_orbit', 'fuel dump (hypothetical): LH2, and deuterium tugged up from the aerostat');
  add('venus_orbit', 'fuel dump (hypothetical): LH2');
  add('europa_orbit', 'fuel dump (hypothetical): hydrolox');
  return out;
}

/**
 * The Luna mass driver throwing metals to the L2 station in engineless pods: 18 t of metals in a 2 t
 * pod (the driver's 20 t limit), one every 3 days, about the smelter's 6 t a day. The driver gives
 * 2.4 km/s, the L2 catcher stops it (0.1 km/s); nothing burns propellant. The empty pods pile up at L2.
 */
export const lunaDriverMetalsToL2 = (): Stream => ({
  id: 'luna_driver_metals_to_l2',
  operation: 'Project Rebis',
  notes: 'The Luna mass driver throws metals up to the L2 station in engineless 18 t pods, one every 3 days, which is about what the smelter makes (6 t a day). The driver gives 2.4 km/s; the catcher at L2 takes the last 0.1. No propellant at all, where a Kestrel manages 3 t a trip on its own methalox. The pods are left empty at L2, about 120 a year: they need bringing back down (2 t each, a light load for a Kestrel) or making new on the Moon.',
  edge: 'luna_surface-luna_l2',
  variant: 'driver',
  pod: 'driver_pod_18',
  load: { cargo: 'metals', qty: 18 },
  launch_every_d: 3,
  launch_assist: 'luna_driver_1',
  launch_mode: 'metals',
  arrival_assist: 'luna_l2_catcher_1',
});

/**
 * Project Rebis proper: the Luna mass driver throwing solar power satellites, one 16 t satellite
 * in a 4 t fairing per launch (the driver's 20 t limit, by design). The satellite mode holds the
 * throw to 20 g, which only reaches 2.0 km/s: short of L2. Each is timed to meet the Kestrel of
 * rebis_kestrel_catch at the top of its arc.
 */
export const lunaDriverSpsToL2 = (): Stream => ({
  id: 'luna_driver_sps_to_l2',
  operation: 'Project Rebis',
  notes: 'The Luna mass driver throws a solar power satellite for each pass of the Kestrel catching them: one folded 16 t satellite in a 4 t fairing, 20 t, the driver\'s limit, which is what they were designed around. Satellite mode holds the throw to the 20 g a satellite can take, and that only reaches 2.0 km/s: the fairing coasts up to about 2,500 km above the Moon and would fall back. The Kestrel of rebis_kestrel_catch meets it at the top and brings it to L2.',
  edge: 'luna_surface-luna_throw_apex',
  variant: 'driver',
  pod: 'satellite_fairing',
  load: { cargo: 'solar_power_satellite', qty: 16 },
  meets: 'rebis_kestrel_catch',
  pods_per_pass: 1,
  launch_assist: 'luna_driver_1',
  launch_mode: 'satellite',
});

/**
 * The Kestrel's part in Project Rebis: down from the L2 station to the top of a satellite throw,
 * coupling the fairing there, and back up to L2, where the satellite goes into stock for the Pelican
 * to take on to GEO. About 0.72 km/s each way, 10 to 16 t of methalox a round trip.
 */
export const rebisKestrelCatch = (): Voyage => voyage({
  id: 'rebis_kestrel_catch',
  operation: 'Project Rebis',
  notes: 'The Kestrel catches the satellites the Luna mass driver throws short of L2. It drops from the L2 station to the top of the throw, 2,500 km above the Moon, matching the fairing\'s speed there as it arrives (0.72 km/s), couples it, and climbs back to L2 with it (0.72 km/s again, now 20 t heavier): about 10 t of methalox a round trip of seven days, or 16 t carried as a full tank, well inside its 30 t either way. At L2 the satellite is unloaded for the Pelican, and the empty fairing is left there. The early equipment was designed around jobs like this: a short hop of under a kilometre a second with 20 t on the coupler.',
  repeatable: true,
  movers: ['kestrel'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [{ op: 'refuel' }] }] },
  legs: [
    { edge: 'luna_l2-luna_throw_apex', variant: 'transfer', pickup: { stream: 'luna_driver_sps_to_l2', as: 'f' } },
    { edge: 'luna_throw_apex-luna_l2', variant: 'transfer', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [
      { op: 'unload', car: 'f', cargo: 'solar_power_satellite', qty: 'all' },
      { op: 'decouple', car: 'f' },
      { op: 'refuel' },
    ] }] },
  ],
});

/**
 * The Pelican's part in Project Rebis: three satellites at a time from the L2 station down to the
 * station in GEO, each in a fairing, on argon from its own tank, and the empty fairings back to L2.
 */
export const rebisPelicanToGeo = (): Voyage => voyage({
  id: 'rebis_pelican_to_geo',
  operation: 'Project Rebis',
  notes: 'The Pelican takes the satellites on from the L2 station to Rebis Station One in GEO: three at a time, one per coupler, each still in a fairing, spiralling down on argon from its own 11 t tank (about 6.4 t a round trip). About two months a round trip for three satellites, half the rate the works makes them: it takes two Pelicans to keep up. The satellites go to the station\'s request for more. The Pelican keeps its three fairings and brings them back empty to load again at L2; the Kestrel\'s fairings pile up there, waiting to go back down to the Moon.',
  repeatable: true,
  movers: ['pelican'],
  setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [
    couple('satellite_fairing', 'f1'), couple('satellite_fairing', 'f2'), couple('satellite_fairing', 'f3'),
    { op: 'load', car: 'f1', cargo: 'solar_power_satellite', qty: 16 },
    { op: 'load', car: 'f2', cargo: 'solar_power_satellite', qty: 16 },
    { op: 'load', car: 'f3', cargo: 'solar_power_satellite', qty: 16 },
    { op: 'refuel' },
  ] }] },
  legs: [
    { edge: 'luna_l2-geo', variant: 'spiral', mode: 'vasimr', phases: [{ type: 'stay', node: 'geo', duration_d: 3, ops: [
      { op: 'deliver', car: 'f1', request: 'rebis_station_expansion', cargo: 'solar_power_satellite', qty: 'all' },
      { op: 'deliver', car: 'f2', request: 'rebis_station_expansion', cargo: 'solar_power_satellite', qty: 'all' },
      { op: 'deliver', car: 'f3', request: 'rebis_station_expansion', cargo: 'solar_power_satellite', qty: 'all' },
    ] }] },
    { edge: 'geo-luna_l2', variant: 'spiral', mode: 'vasimr', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 2, ops: [
      { op: 'load', car: 'f1', cargo: 'solar_power_satellite', qty: 16 },
      { op: 'load', car: 'f2', cargo: 'solar_power_satellite', qty: 16 },
      { op: 'load', car: 'f3', cargo: 'solar_power_satellite', qty: 16 },
      { op: 'refuel' },
    ] }] },
  ],
});

export const demoStreams = (): Stream[] => [lunaDriverMetalsToL2(), lunaDriverSpsToL2(), oberthPodsToCallisto()];
