# Rubik's Cube Solver

A solver for the make.fun bounty
[rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
one program answers all 10 instances of a set in one run, each a scrambled
3x3x3 cube, with a move string that solves it as short as it can find in the
half-turn metric.

## How it works

Kociemba's two-phase algorithm, built from a geometric model of the cube:

- **Cube model from 3D geometry.** Each of the 54 facelets has a normal and a
  position; that derives the cubie groupings, the six face turns, whole-cube
  rotations, and the facelet/cubie conversions. Nothing is hard-coded from a
  table of permutations — the tables are built from the geometry at run time.
- **Phase 1** reaches the subgroup `<U, D, R2, F2, L2, B2>` (twist, flip and
  slice all zero), guided by two combined pruning tables built by
  breadth-first search: (twist, slice) and (flip, slice).
- **Phase 2** solves inside the subgroup, guided by (corner permutation,
  slice permutation) and (U/D-edge permutation, slice permutation).
- Both phases are iterative-deepening search with the standard move
  restrictions (no face twice running, opposite faces in one order), and the
  search keeps the shortest solution it finds instead of stopping at the
  first.
- **Six views.** Each cube is tried from the three choices of phase-2 axis,
  each on the cube and on its inverse, with the solution mapped back to the
  original cube. The shortest over all views wins.

## Determinism and budget

The search is cut off by a fixed node budget per view (3,000,000 nodes),
never by the wall clock, so two executions write the same bytes. The program
reads no clock, no environment variable as a source of variation, and no file
outside the input directory. It uses only the Node standard library and runs
as `node main.ts`.

## Measured results

Practice set from the kit (10 instances, scored with the kit's own checker):

| instance | moves | par | points |
|----------|------:|----:|-------:|
| i001 | 16 | 14 | 812.5 |
| i002 | 19 | 15 | 698.6 |
| i003 | 18 | 14 | 684.0 |
| i004 | 20 | 14 | 592.0 |
| i005 | 17 | 16 | 908.7 |
| i006 | 19 | 14 | 634.3 |
| i007 | 20 | 14 | 592.0 |
| i008 | 19 | 15 | 698.6 |
| i009 | 20 | 16 | 712.0 |
| i010 | 17 | 15 | 822.8 |

**Score 715,552** (mean 715.6 points per instance). The house baseline,
make.fun's own two-phase 1.0.0, scores **564,967** on the same set with
solutions of 21–22 moves — this entry beats it by 150,585 points (+26.7%).

- Whole set runs in ~12 s of the 60 s wall (table build ~2 s, search ~1 s
  per cube on this machine).
- Two runs on the practice set write byte-identical output.
- Generalisation: 20 fresh random 16–18-move scrambles, all 20 solved
  (lengths 13–20, mean 17.95); a further 10-cube set, all 10 solved and
  verified against the kit's own cube model. Edge cases: an already-solved
  cube answers with an empty solution, a single `U` turn answers `U'`.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt> \
MAKEFUN_OUTPUT_DIR=<dir to write i001..i010/solution.txt> \
node main.ts
```

## Files

- `main.ts` — the whole solver and driver (single file, Node built-ins only)
- `LICENSE` — MIT
- `README.md` — this file
- `JUDGE-REVIEW.md` — review against each ranked criterion in the kit's
  `competition.yaml`
