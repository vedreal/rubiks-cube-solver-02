![rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)
![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vedreal/rubiks-cube-solver-02/rank.svg)
![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vedreal/rubiks-cube-solver-02/reward.svg)

# Rubik's Cube solver

Entry for [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program, `main.ts` (Node 22, no dependencies), that solves all 10 cubes of a drawn set in a single run of at most 60 seconds.

## Practice score

**677,680** on the kit's practice set (official scorer; house baseline two-phase 1.0.0: 564,967).

Per-cube move lengths on the practice set: 19, 20, 20, 20, 19, 20, 20, 19, 20, 18 (average 19.5 moves; pars are 14-16). Every cube solved, every instance answered. Two runs produce byte-identical outputs. Runtime 14.7 seconds for the set on this machine (limit 60 seconds).

On 50 freshly drawn scrambles from the same generator distribution (16-18 moves, no cancelling neighbours), the solver averages 18.8 moves, for an estimated score of about 709,000.

## How it works

A Kociemba-style two-phase search, written from scratch in a single file:

- **Cube model**: cubie form (corner/edge permutation plus orientation), parsed from the 54-letter Kociemba facelet string.
- **Phase 1** reaches the subgroup H (all corners and edges oriented, UD-slice edges in the slice) over the coordinates twist (2187), flip (2048) and slice (495), guided by three combined pruning tables built at runtime by breadth-first search: slice x twist, slice x flip and twist x flip.
- **Phase 2** solves inside H over corner permutation (40320), U/D-edge permutation (40320) and slice permutation (24), guided by two more runtime-built pruning tables: corner x slice and edge x slice.
- **Search**: phase-1 depth is deepened one step at a time (IDA*); at every landing in H, phase 2 runs with iterative deepening and only ever looks for a solution strictly better than the incumbent, so the best solution improves monotonically within the node budget.
- **Three axes**: the whole search runs for the UD axis and again for the RL and FB axes (the cube's faces relabelled by a whole-cube rotation, the solution's moves mapped back), and the shortest of the three is kept. A single axis averages 20.3 moves on the practice set; the best of three averages 19.5.
- **Determinism**: every budget is a node count, never the wall clock, and the program reads no clock, environment or file outside `/bot`, `/input`, `/output` and `/tmp` as a source of variation, so two executions write byte-identical outputs. Verified locally: two runs on the practice set produce identical files.

The whole repository is a single `main.ts` plus this README, BENCHMARK.md and the LICENSE, far under the 1 MiB limit. No dependencies, no network, no tables shipped as data files: every pruning table is generated at runtime inside the 60-second budget (about 3 seconds of it).

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Then score the outputs with the kit scorer (`program/scorer/score.ts`) against `practice/reference/`.

## License

MIT. See LICENSE.
