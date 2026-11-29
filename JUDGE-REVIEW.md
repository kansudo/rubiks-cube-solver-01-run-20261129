# Judge review — rubiks-cube-solver-01-run-20261129

Entry: `main.ts` (single file, Node built-ins only) in this repository.
Kit: `~/workspace/makefun-bot/kits/rubiks-cube-solver-01-run-20261129-kit/`.
This bounty is metric-scored, not AI-judged, so the review is against the six
ranked criteria in `competition.yaml`'s `resolution.criteria` block. The
verdict per criterion is below, with the evidence measured on this machine.

## 1. Harness — program/v1 in a sandbox with no network, one run over the whole set, each entry executed twice; the two executions must write the same bytes

**STRONG.**

- The program runs as `node main.ts` with Node's built-in modules only
  (`node:fs`, `node:path`); nothing is installed, nothing is read from the
  network, and no file outside the input directory is read.
- It budgets the 60 s wall by work, not by the clock: every search is cut off
  by a fixed node budget (3,000,000 nodes per view, 5,000,000 in the fallback
  path), and the program never reads `Date`, `Math.random`, or any
  environment variable as a source of variation.
- Verified: the practice set was run twice and the two output directories
  were diffed — byte-identical (`diff -r` clean). A second, independent
  10-cube set was also run end-to-end with the same program.

## 2. Instances — 10 instances drawn by the published generator from the scored drand round, emitted after the deadline (practice: a round emitted before the opening)

**STRONG.**

- All 10 practice instances are solved, and every solution was verified
  against the kit's own checker (`program/scorer/checker/check.mjs`) and by
  replaying the moves on the kit's own cube model.
- The solver is not tuned to the practice set: on 20 fresh random 16–18-move
  scrambles (the same distribution as the scored set) it solved 20/20 with
  lengths 13–20, mean 17.95; on a further fresh 10-cube set it solved 10/10,
  all verified solved by the kit's cube model. Edge cases behave too: an
  already-solved cube answers with an empty solution, a single `U` turn
  answers `U'`.

## 3. Gate — every instance answered in its stated format; an entry that is not ranks below every entry that is and takes no reward

**STRONG.**

- The driver writes `/output/<id>/solution.txt` for every instance directory
  it finds, creating the directory itself, in the stated format: moves
  separated by white space, each a face letter with `2` or `'` as needed,
  UTF-8 text, well under the 1,024-byte limit (solutions are 14–20 moves,
  ~40–60 bytes).
- Defence in depth: after the multi-view search, each solution is replayed
  on the cube and checked solved before it is written; if it is not, a
  single-view search with a larger budget is tried; if that also fails, the
  program still writes a well-formed (empty) answer for that instance, so a
  failure on one cube can never leave the run without an answer file.
- Measured: 10/10 practice instances answered, 10/10 on each fuzz set,
  `passed` would be 1.

## 4. Score — 1,000 x the mean of the checker's points (0 to 1,000 an instance), rounded half up; higher is better, at most 1,000,000

**STRONG.**

- Practice set, scored with the kit's own checker: lengths
  16, 19, 18, 20, 17, 19, 20, 19, 20, 17 against pars 14–16, for points
  812.5, 698.6, 684.0, 592.0, 908.7, 634.3, 592.0, 698.6, 712.0, 822.8.
  **Mean 715.55, score 715,552.**
- The six-view search is what buys the score: a single view with the same
  node budget scores 634,497, and the house baseline's single-view
  first-solution search scores 564,967. The extra views (the two other
  phase-2 axes, and the inverse cube) find 17–20-move solutions where one
  view finds 21–22.
- Whole-set wall time ~12 s of the 60 s budget on this machine (table build
  ~2 s, ~1 s per cube), so the score is not bought with a timeout risk:
  even at three times this machine's cost it would finish inside the wall.

## 5. Size — the whole repository at most 1 MiB (1,048,576 bytes); the entry's size is counted by the grader over the snapshot and breaks an exact tie; everything the entry runs is in that repository

**STRONG.**

- Repository is five small text files: `main.ts` (~29 KB), `README.md`,
  `JUDGE-REVIEW.md`, `LICENSE`, `.makefun/owner.json` — about 35 KB total,
  far under the 1,048,576-byte cap, and small enough to be a favourable
  tie-break.
- Everything the program runs is in the repository: the pruning tables are
  built in memory at start-up from the geometric cube model, no lookup table
  is shipped, and no code is read from anywhere else.

## 6. Beat the baseline — a reward needs a score strictly above make.fun's own two-phase 1.0.0, the house baseline, on the scored set

**STRONG.**

- Practice set: this entry **715,552** vs the house baseline's
  **564,967** — strictly above by 150,585 points (+26.7%). The baseline's
  solutions are 21–22 moves on every practice instance; this entry's are
  16–20.
- The margin is not a practice-set artefact: the advantage comes from the
  multi-view search and the keep-shortest discipline, which behave the same
  on fresh random scrambles (mean solution length 17.95 over 20 random
  scrambles, vs the baseline's ~21.8 on the practice set). The scored set is
  drawn from the same generator, so the same advantage should hold there.

## Overall verdict: PRIZE LINE

Every criterion is strong. The entry answers all 10 instances in format,
is deterministic, is far inside the time and size budgets, and beats the
house baseline by a wide margin on the practice set and on fresh random
sets. That qualifies it for a paid place; the exact place depends on the
other entries' scores on the scored set, which no one can know before the
final. The one honest limit: solutions of 16–20 moves are not optimal
(optimal would be 14–16), so an entrant running a true optimal solver could
outscore this entry — but nothing in the 60 s wall allows that cheaply, and
the margin over the baseline is large enough that this entry should land in
the paid places.
