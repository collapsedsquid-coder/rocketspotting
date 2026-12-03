# Moon tour spike: Jupiter

An experiment (`src/model/tour.ts`, run by `npx tsx scripts/tour-spike.ts`; env SAMPLES, BEAM,
DEPTH). Nothing in the game uses it yet.

## The model

- **Capture:** at Jupiter into a loose orbit (periapsis 6–20, apoapsis 60–200 Jupiter radii). The
  first moon met is free to time, since the arrival can be aimed to meet it.
- **Flybys:** of Europa, Ganymede and Callisto (Io left out). Each turns the ship's velocity
  relative to the moon by a fraction of the most it can.
- **Real timing:** each flyby waits until the moon is actually at the crossing, from where the moons
  start. A trim burn at periapsis, at most 30 m/s, nudges the period to meet it.
- **The end:** a stop at the target moon, burning into low orbit (100 km).
- **The search:** a beam search (600 wide, up to 18 flybys), best tour within each time budget, over
  20 start days spread across a year of moon arrangements.
- **Simplifications:** planar, circular coplanar moon orbits, no deep-space burns, and no moon pass
  before the capture burn.

## Results (median over 20 start days; 10–90% spread)

**Callisto** (the game's direct arrival into low orbit: 3.53 km/s at v∞ 5.5, 3.94 at v∞ 6.5; with
the optimizer's single Ganymede pass, as now: 2.96 and 3.40):

| Budget | v∞ 5.5 | v∞ 6.5 | Typical time |
|---|---|---|---|
| 120 d | 3.67 (3.65–4.10) | 4.03 | 109 d |
| 240 d | 3.38 (2.95–3.39) | 3.74 | 235 d |
| 365 d | 2.82 (2.81–2.84) | 3.18 | 352 d |
| 730 d | 2.81 (2.81–2.82) | 3.17 | 453 d |

**Ganymede** (direct: 4.18 / 4.51; with the single Io pass: 3.76 / 4.10):

| Budget | v∞ 5.5 | v∞ 6.5 | Typical time |
|---|---|---|---|
| 120 d | 4.12 | 4.47 | 93 d |
| 240 d | 3.55 | 3.90 | 192 d |
| 365 d | 3.54 | 3.15 (3.14–3.68) | 315–357 d |
| 730 d | 3.13 | 3.06 | 643–680 d |

## Reading

- **Callisto, the game's main run:** a year-long tour saves about 0.7 km/s against the direct
  arrival, but only 0.15–0.25 km/s against the single Ganymede pass the optimizer already does. Short
  tours do worse than that pass. On these numbers, tours to Callisto are marginal.
- **Ganymede:** deeper in Jupiter's well, it gains more: 0.2 km/s over the single pass in 6–12 months,
  0.6–1.0 km/s in 1–2 years.
- **Spread over start days:** small for long budgets (a few hundredths of a km/s), so a median is an
  honest stand-in there. Short budgets spread more, since there it matters which moon is where.
- **The table stays small:** per moon, arrival speed and budget, with no dependence on where the ship
  came from. Each search takes about 1.5 s, so a full table is minutes offline.

## Caveats (each would make tours look better)

- The tour leaves out the moon pass before capture that the single-pass option gets. Adding it would
  lower every tour, so the comparison above is unfair to tours.
- No deep-space burns. Real tours lean on small burns between flybys (v∞ leveraging) for large
  savings.
- The search hasn't converged: a wider, deeper search kept finding cheaper tours.
- Planar only.
