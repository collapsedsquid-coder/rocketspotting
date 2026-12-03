# Flyby spike: multiple gravity assists on level 2

An experiment: flyby chains (multiple gravity assists, MGA) in patched conics, on level 2's real 3D
planetary orbits (`src/model/mga.ts`), run by `npx tsx scripts/mga-spike.ts`. Nothing in the game
uses it yet.

## What it does

- A Lambert solver that also finds arcs going round the Sun a whole number of times (one-revolution
  arcs, a quick one and a slow one). It agrees with level 2's solver where both apply.
- Flybys: a pass turns the ship's velocity relative to the planet for free, by more the closer it
  passes, down to a minimum safe altitude. A burn at closest approach makes up any change in speed,
  and turns the rest where the pass can't turn far enough.
- A whole sequence (say Earth–Venus–Earth–Jupiter) costed for given dates. Each leg's arc is chosen
  by dynamic programming over the options.
- A search over launch date and leg lengths: differential evolution, then a Nelder–Mead polish.

## Checks against reality

**Cassini1** (ESA's benchmark: Earth–Venus–Venus–Earth–Jupiter–Saturn; best known about 4.93 km/s).
Best found: 5.31 km/s. The first four encounters land within weeks of the real Cassini's: launch
1997-11 (real 1997-10-15), Venus 1998-05 (1998-04-26), Venus 1999-07 (1999-06-24), Earth 1999-08
(1999-08-18). It is 8% above the best known: a short search (4 runs, about 300,000 trips each) and
a slightly different ephemeris. A stronger optimizer or more runs would likely close the gap.

**Galileo** (Venus–Earth–Earth, 1989). The launch speeds match: on the real dates the model needs a
launch v∞ of 3.96 km/s, and a search nearby 3.73, against about 4.1 for the real launch (C3 about
17 km²/s²). Going straight to Jupiter in 1989–90 needs v∞ 9.5 km/s (C3 91): which is why Galileo
went the long way. The Earth-to-Earth leg shows the method's main gap. Galileo's two years between
Earth passes were a resonant orbit, coming back to the same place, where a pure flyby chain breaks
down (it charges 2–8 km/s of flyby burns). Real designs handle that with a deep-space burn on such
legs (the "MGA-1DSM" model) or a resonant-orbit rule.

## 2087–2090: LEO to Jupiter

From LEO (400 km) to a loose Jupiter capture (periapsis 4 Jupiter radii, eccentricity 0.9), launch
any time from March 2087 to March 2090:

| Route | Total Δv | Leaving LEO | Flyby burns | Capture | Trip |
|---|---|---|---|---|---|
| Direct | 7.57 km/s | 6.27 | — | 1.30 | 3.1 years |
| Earth–Mars–Jupiter | 10.34 km/s | 4.34 | 4.92 | 1.08 | 3.2 years |
| Earth–Venus–Earth–Jupiter | 6.55 km/s | 3.78 | 1.40 | 1.36 | 4.4 years |
| Earth–Venus–Earth–Earth–Jupiter | 5.60 km/s | 4.17 | 0.00 | 1.43 | 6.0 years |
| Earth–Venus–Venus–Earth–Jupiter | 5.57 km/s | 3.98 | 0.00 | 1.59 | 5.3 years |

Flybys save about 2 km/s, for 2–3 years more in flight. Mars is too light to help much here.

**A lunar flyby on the way out** (a rough upper bound, best geometry): about 40 m/s off the LEO burn
for a Jupiter departure. Not worth it for this trip.

## Timings (one core, Node)

- One trip costed: about 0.3 ms (most of it the bisection Lambert solver).
- One sequence searched: 5–65 s (3 runs). Cassini1: 90–200 s (4 runs).

So searches are for precomputing, not the live planner. A faster Lambert solver (Izzo's) and fewer,
smarter evaluations would cut that a lot.

## Not yet

- Deep-space burns, for resonant legs (Galileo's Earth–Earth).
- Choosing the sequence automatically: here the sequences were given.
- Low-thrust and sail legs with flybys.
