[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/tronolllanj-creator/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/tronolllanj-creator/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# CubeSolve — Rubik's Cube solver

An original Kociemba two-phase solver in one Node 22 program (`main.ts`, no
dependencies, no network). It answers all 10 scrambled cubes in one run,
inside the 60-second wall, deterministically: the search is cut off by a
node count, never by the clock, so two runs write the same bytes.

## How it works

- **Cube model**: corner/edge permutation and orientation (Kociemba's
  standard cubie representation), with the 18 face turns.
- **Phase 1** searches (twist, flip, slice) coordinates down to subgroup H,
  guided by the combined pruning tables Slice_Twist (495x2187) and
  Slice_Flip (495x2048), which carry far more information than the three
  coordinates alone.
- **Phase 2** finishes inside H with the combined Slice_CornerPerm and
  Slice_EdgePerm tables, by iterative deepening, so the shortest completion
  for each phase-1 leaf is found first.
- **Improvement pass**: every phase-1 leaf is tried with a phase-2 limit of
  best-minus-one, so only strictly shorter solutions replace the current
  best. A quick pass first secures a valid answer in the baseline's range.
- **Verification**: every solution is replayed on the scrambled cube and
  only written when it leaves the cube solved.

## Practice set

On the kit's practice set it averages about 19-20 moves per cube
(house baseline: 21-22), scoring about 662,000 of 1,000,000 against the
baseline's 564,967, in about 10 seconds for all 10 cubes.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

<sub>Entered on [make.fun](https://make.fun/?ref=3bm3ytwk&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
