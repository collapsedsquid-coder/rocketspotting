# Rocketspotting web app: milestones 1–2

Milestone 1 is the data layer: types, loading, saving and validation.
Milestone 2 is the voyage walk at level 0: mass, Δv and propellant, segment by segment.

## Run it

1. Install Node.js 22 or newer from https://nodejs.org (the LTS installer is fine).
2. Unzip this folder, open a terminal in it, and run:

```
npm install      # once, downloads the libraries (~1 minute)
npm test         # runs the tests: starter validates, worked examples match the rulebook
npm run dev      # starts the app; open the address it prints (usually http://localhost:5173)
```

Shortcuts: on Windows, double-click `setup.bat` once, then `launcher.bat` to start the app and open it in your browser. On macOS or Linux, run `./setup.sh` once, then `./launcher.sh`.

`npm run build` makes a static site in `dist/` that you can host anywhere (GitHub Pages later).

## What's here

| Path | What it does |
|---|---|
| `scenarios/starter/*.json` | The starter scenario (catalog, world, plans, snapshot). These JSON files are canonical. |
| `src/data/schema.ts` | TypeScript types that mirror the JSON exactly. |
| `src/data/load.ts` | Reads a save bundle or any of the four files. A mod is just some of the files, loaded on top. |
| `src/data/voyage.ts` | Voyage structure: opening and closing stays, stays at the right ends of each leg. |
| `src/data/validate.ts` | Checks every reference resolves, plus rulebook rules (site kinds, one primary mode, tender holds one propellant…). |
| `src/model/model.ts`, `l0.ts` | The physics interface and the level-0 model (Δv lookup tables, launch windows, off-optimum penalty). |
| `src/planner/walk.ts` | `checkPlan` runs the hardware and stock checks. `walk` walks a voyage: stack mass, burns, tenders drawn first in consist order and then mover tanks, stay operations, aerocapture, shortfalls, hypotheticals. |
| `src/demo.ts` | The rulebook's example voyages (moon run, deuterium via Venus or Earth). |
| `src/App.tsx` | A bare page: validation results, voyage list, walk table, load/save, days/dates toggle. |
| `tests/` | Vitest tests. |

## Rules the planner follows (from the rulebook)

- Every voyage opens with a stay at its origin and closes with a stay at its destination. A repeatable voyage can set `"closing": "opening"`: its closing stay is the next run's opening stay.
- Each plan is walked twice:
  - **Hardware check:** every refuel and load gets what it asks for. Any problem here (a propellant shortfall, cargo that doesn't fit, the wrong thrust, a broken structure) blocks activation.
  - **Stock check:** the same walk against today's stocks. A fuel shortfall means that leg will scrub, so activating asks for confirmation. A cargo shortfall is only a note, because trains leave with whatever they could load.
- A draft assumes full mover tanks; tenders start full unless `assumed.contents` says otherwise.
- Each burn uses the leg's mode, or the movers' primary mode. Propellant comes from matching tenders in consist order, then from that mode's mover tank.
- Transit corrections: (20 m/s + 10 m/s per year in transit) ÷ the drive's `accuracy`, burned by the most accurate drive that has enough propellant (ion drives 2, NTR 1, chemical 0.5). Rates are in the world file; a variant's `transit_kms` overrides them, and a leg's `correction_mode` picks a different drive (no fallback).
- If the consist has an aeroshell car, the arrival burn is reduced by the edge's `aerocapture_kms` (shown as external Δv).
- Unload, deliver, decouple and deploy happen at the start of a stay; load and refuel at the end, unless an operation says `at`.
- Using a hypothetical edge, node or depot makes the plan draft-only.
- Lift, deploy and crew swap are listed in the table but not simulated yet.
