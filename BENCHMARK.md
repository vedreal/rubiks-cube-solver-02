# Benchmarks

All runs on this machine (Node 24.22.1; the grader runs Node 22.23.4).
The solver is deterministic: budgets are node counts, never the clock.

## Practice set (kit, official scorer)

- Score: **677,680** of 1,000,000 (passed 1, answered 10/10).
- House baseline two-phase 1.0.0 on the same set: 564,967.
- Move lengths: 19, 20, 20, 20, 19, 20, 20, 19, 20, 18 (average 19.5).
- Per-instance points (x1,000): i001 767,313; i002 592,000; i003 650,000;
  i004 592,000; i005 767,313; i006 592,000; i007 712,000; i008 698,615;
  i009 650,000; i010 755,556.
- Runtime: 14.7 seconds for the set (limit 60 seconds).
- Two runs produce byte-identical outputs (verified with diff -r).

## Ablation (practice set, average moves)

- Single UD axis, phase-1 depth at most 12: 20.3.
- Best of three axes (UD, RL, FB), same budget: 19.5.
- Best of three axes plus a phase-1 depth 13 pass: 19.5 (no further gain at
  this budget; the depth-13 pass was dropped).
- Phase-1 depth 13 on a single axis with a 100M-node budget: 19.5, but about
  6 seconds per cube, too slow to fit the wall.

## Fresh scrambles (same generator distribution)

50 scrambles drawn with the kit generator's rules (length 16-18, no
cancelling neighbours, opposite faces only in U D / R L / F B order),
solved with the final configuration (3 axes, 7M nodes per axis, depth 12):

- Average length 18.84 moves; estimated score about 709,000.
- No failures, every solution verified to solve its cube.
- Length distribution: one 15, two 16, three 17, two 18, twenty-eight 19,
  eleven 20, three 21.
- At 5M nodes per axis the same 50 average 19.04 (about 698,000); at 10M
  they average 18.78 (about 712,000), but the set takes about 23 seconds,
  past the one-third-of-budget guidance, so 7M was chosen.

## Table build time

- Coordinate move tables: about 0.34 seconds.
- Pruning tables by BFS: about 2.5 seconds (slice x twist 0.14, slice x flip
  0.35, twist x flip 1.8, corner x slice 0.20, edge x slice 0.22).
- Total setup about 2.8 seconds, inside the run, every run.
