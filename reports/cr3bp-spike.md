# CR3BP spike: Earth–Moon

An experiment: a planar circular restricted three-body model of Earth and the Moon
(`src/model/cr3bp.ts`), run by `npx tsx scripts/cr3bp-spike.ts`. Nothing in the game uses it yet.

## What it does

- An adaptive Dormand–Prince 5(4) integrator with event detection, in the rotating frame.
- The five Lagrange points and the Jacobi constant.
- Planar Lyapunov orbits round L1 and L2, by differential correction with the state transition
  matrix, grown into families by continuation.
- Their stability (monodromy matrix) and stable and unstable manifolds.
- The L1→L2 connection: L1's unstable manifold matched against L2's stable manifold on a
  section through the Moon, at the same energy.
- Point-to-point transfers from LEO and LLO to the L-points. The search scans departure angles,
  refines with Newton's method, and minimises Δv over departure speed, with a cap on flight time.

## Results, against the stored edges

| Route | CR3BP (fastest cheap one) | Cheapest found within 15 d | Stored |
|---|---|---|---|
| LEO → L1 | 3.77 km/s, 3.7 d | 3.77 km/s, 11.5 d | 3.8 km/s, 4 d |
| LEO → L2 | 4.00 km/s, 5.1 d | 3.99 km/s, 14.8 d | 3.8 km/s, 5 d |
| LEO → L4 | 3.92 km/s, 4.9 d | 3.92 km/s, 5.2 d | 4.0 km/s, 7 d |
| LLO → L1 | 0.76 km/s, 2.8 d | 0.71 km/s, 7.5 d | 0.65 km/s, 1.5 d |
| LLO → L2 | 0.78 km/s, 3.1 d | 0.68 km/s, 15.6 d | 0.8 km/s, 2 d |
| LLO → L4 | 1.07 km/s, 8.4 d | 0.75 km/s, 15.2 d | 1.0 km/s, 6 d |
| L1 → L2 | — | **about 0 m/s, 25 d** (Lyapunov orbit to orbit, by manifolds) | 0.15 km/s, 14 d |

Each L-point route here stops dead at the point. Arriving into an orbit round L1 or L2 (where a
station would really be) costs less. LEO → L2 by a lunar flyby, the usual real route at about
3.4–3.5 km/s, wasn't found: the search only tries direct departures.

Station keeping: the Lyapunov orbits are strongly unstable. A small error grows e-fold every
1.5–2 days near L1 and every 2–3 days near L2, so a station there must correct its course often,
in small burns.

## Timings (one core, Node)

| Step | Time |
|---|---|
| Lagrange points | under 1 ms |
| 60-orbit Lyapunov family round each point (120 orbits) | about 0.4 s |
| One energy's manifolds (2 × 200 paths) and the L1→L2 match | about 0.3 s |
| One point-to-point search (one flight-time cap) | 2–20 s |

## Reading

- **Speed.** The physics is cheap: orbits and manifolds take fractions of a second. The searches
  are what cost, and only because this one is brute force. A smarter search would be much faster,
  but either way searches suit precomputing per moon system, or a Web Worker.
- **The stored edges hold up.** They are mostly within about 0.1 km/s. The LLO → L1 trip time is
  too short, and L1 ↔ L2 is wrong in kind: it is nearly free and slow, not 0.15 km/s in 14 days.
- **What it adds** is the choice between time and Δv: a cheap, slow manifold route beside a quicker
  direct one, as with LLO → L4 (1.07 km/s in 8 days, or 0.75 km/s in 15).
- **Not yet:** 3D (halo orbits), routes using flybys, arriving into an L-point orbit instead of at
  the point, and other systems (Jupiter's moons, chained).
