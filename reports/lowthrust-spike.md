# Slow spirals and sails: how good are the game's sums?

Each case flown numerically (the push integrated step by step) against the shortcut the game uses.
Run by `npx tsx scripts/lowthrust-spike.ts`. Pushes compared: 0.1 mm/s² (a Chert-sized ion drive) and
2.5 mm/s² (a lightly loaded Pelican).

## Inside a planet's system

| Case | Flown | Game's sum | Verdict |
|---|---|---|---|
| LEO → GEO | 4.598 km/s (both pushes) | Edelbaum 4.598 km/s | exact |
| LEO → escape | 7.31 km/s (0.1 mm/s²), 6.87 km/s (2.5 mm/s²) | 7.67 km/s (LEO's circular speed) | 5–10% high |
| LEO → LLO | three-body: 7.58 km/s (0.1), 7.43 km/s (2.5) | 8.29 km/s (patched) | 0.7–0.9 km/s (about 10%) high |

LEO → LLO is where the three-body model pays. A spiral only needs enough energy to slip through near
L1, not to match the Moon's circle and then escape from it. The three-body figure barely depends on
the push (7.4–7.6 km/s), so it could be computed once per planet–moon pair and stored.

## Round the Sun

Δv is fine. A circle-to-circle trip lies between Hohmann's 5.59 km/s (strong push, coasting) and
Edelbaum's 5.66 km/s (weak push, always thrusting) for Earth to Mars: within about 1%.

**Time is the problem.** The game's time is Δv × mass ÷ thrust, the slow-spiral assumption. That holds
only while the push is a few per cent of the Sun's pull (5.93 mm/s² at 1 AU, 0.22 at Jupiter):

- **0.1 mm/s² (2%):** fine. It reaches Mars's orbit size in 648 days against Edelbaum's 655.
- **1 mm/s² (17%):** the formula gives 65 days to Mars. Pushing along the velocity, the ship has
  pumped its orbit up to Mars's size in 55 days, but it is still only 1.05 AU from the Sun, on an
  eccentric orbit. It is nowhere near Mars. A real rendezvous takes much longer, likely Hohmann-like
  months.
- **The game's sails are far outside the range.** The Montgolfière (2.3 mm/s², 39% of the Sun's pull)
  and the Coracle (3.2 mm/s², 54%) get 114 and 82 days to Mars from the formula. Ambitious real sail
  designs are around 0.3 mm/s² (5%): the formula gives 877 days.
- **Outer planets:** at Jupiter's distance the Sun pulls only 0.22 mm/s², so even modest drives break
  the assumption there.

## What would tighten it, in patched conics

1. Escape and capture spirals: a correction to Edelbaum's "LEO's circular speed" from the
   push-to-gravity ratio (a 5–10% saving).
2. Inside moon systems: three-body spiral costs, computed offline once per pair and stored (LEO → LLO
   about 7.5 km/s, not 8.3). That is a small piece of the three-body model without adopting it.
3. Heliocentric time for strong drives: never faster than a Hohmann-like transfer (and windows come
   back for strong drives), with proper optimised times computed offline (Sims–Flanagan, as in ESA's
   pykep) for a table.
4. Sails near planets: their push direction is fixed by the Sun, so in orbit they can only use part
   of each orbit, and lose all push in shadow. That needs its own factor, or tugs to escape.
5. Sail thrust: check what the game's sail pushes mean. At 2–3 mm/s² they are far beyond real sails,
   which may be intended (future tech), but then they don't spiral: they fly fast, open arcs like a
   strong electric drive.

## What the three-body model would add

- Moon systems: item 2, the spiral savings. Also cheap captures through L1 and L2.
- Sun–planet: sails in a Sun–Earth model with sunlight pressure can hover at "displaced" L-points and
  leave Earth through the L1/L2 region. A niche, and the model is on hold.
- Round the Sun: nothing. The gap there is optimal control (when to thrust, which way), not the
  gravity model.
