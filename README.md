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

`npm run build` makes a static site in `dist/` that you can host anywhere (GitHub Pages later).

## What's here

| Path | What it does |
|---|---|
| `scenarios/starter/*.json` | The starter scenario (catalog, world, plans, snapshot). These JSON files are canonical. |
| `src/data/schema.ts` | TypeScript types that mirror the JSON exactly. |
| `src/data/load.ts` | Reads a save bundle or any of the four files. A mod is just some of the files, loaded on top. |
| `src/data/validate.ts` | Checks every reference resolves, plus rulebook rules (site kinds, one primary mode, tender holds one propellant…). |
| `src/model/model.ts`, `l0.ts` | The physics interface and the level-0 model (Δv lookup tables, launch windows, off-optimum penalty). |
| `src/planner/walk.ts` | Walks a voyage: stack mass, burns, tenders drawn first in consist order and then mover tanks, stay operations, aerocapture, shortfalls, hypotheticals. |
| `src/demo.ts` | The rulebook's example voyages (moon run, deuterium via Venus or Earth). |
| `src/App.tsx` | A bare page: validation results, voyage list, walk table, load/save, days/dates toggle. |
| `tests/` | Vitest tests. |

## Rules the walk follows (worth checking against the rulebook)

- Mover tanks start full unless `start.tanks` is `"empty"`. Tenders with no `start.contents` entry also start full.
- Each burn uses the leg's mode, or the movers' primary mode. Propellant comes from matching tenders in consist order, then from that mode's mover tank.
- If the consist has an aeroshell car, the arrival burn is reduced by the edge's `aerocapture_kms` (shown as external Δv).
- Unload, deliver, decouple and deploy happen at the start of a stay. Load and refuel happen at the end.
- A shortfall is reported and the walk keeps going, so one plan shows all of its problems.
- Using a hypothetical edge, node or depot makes the plan draft-only: it can be viable but not activatable.
- Lift, deploy and crew swap are listed in the table but not simulated yet.
