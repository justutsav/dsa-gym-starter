---
name: gym-new
description: Give a new practice problem, LeetCode's own when it has that type, else one you write, at the student's level. Use when he asks for a new problem or the app sends /gym-new. Arguments are optional: topic and level.
argument-hint: "[topic] [level]"
---

# New problem

Arguments: `$ARGUMENTS` (topic, then level; either may be missing).

## 1. Choose topic and level

Run `gym stats`. If a topic or level is missing, choose the first that applies:

1. a problem with status `studied` (he gave up or was shown the solution): a fresh problem on the same idea, one level lower;
2. a topic he has just learned (status `explained` in "Concepts so far", or an item in "Next focus");
3. a topic `gym stats` marks stale, so old skills come back before they fade;
4. his weakest practised topic;
5. a topic he has never tried.

Level: a new topic starts at 1. Move up one level after two clean solves (score 80 or more) at the current level. Move down one level after a give-up (status `studied`). Otherwise stay. Levels: 1 = one idea, applied directly. 2 = one idea plus one edge case that bites. 3 = two ideas combined, or choosing the data structure is the problem. 4 = a non-obvious insight. 5 = interview-hard.

Topics must come from `gym tags`.

### LeetCode first

Before you write anything, ask: does LeetCode have a free problem of this type, at this level? If it does, add that one and do not write your own: he solves it here and the same Submit counts on his LeetCode too (his rule, 2026-12-15).

1. Look at the folder names in `problems/` and pass over any he already has. Pick the LeetCode problem whose main idea is this topic, not one that only touches it.
2. `gym add-leetcode <slug> --why '<why this problem now>'` (CLAUDE.md, "LeetCode problems"). Use the slug, not a number from memory: a wrong number adds another problem. Check that the id it prints is the problem you meant.
3. When two fit, take one that prints `Run on this laptop: ready`. If the one you added is not built for Run, tell him that problem needs trees, graphs or linked lists, which still have to be built in the app; Submit works.
4. Go to step 5 and skip the rest. Never give him a link.

Write your own (steps 2 to 4) only when:

- he codes in Java: a LeetCode problem runs in C++ only here;
- LeetCode has no free problem of this type at his level (a pattern to print, plain input and output, one STL tool on its own), or he has them all;
- a mistake he keeps making needs hidden tests aimed at it, and he has already solved a LeetCode problem on this idea;
- he asks for one of yours, or `gym add-leetcode` fails because LeetCode cannot be reached.

When you write your own, say in one short clause why LeetCode was not used.

## 2. Choose what the hidden tests aim at

Pick one or two **active** mistakes from learnings.md that fit this topic. Prefer one that `gym stats` marks `fading`, else the one he has not hit for the longest time (oldest "Last seen"), so old mistakes come back and get tested. Build hidden tests around them. Record their tags in `meta.targets`.

Never reveal the targets or the cases they test: not in `problem.md`, `why`, `approach.md`, the samples, your message to him, or learnings.md.

## 3. Write the problem

1. `gym new-problem <slug> --topic <topic> --level <n>` prints the draft folder.
2. `problem.md`, in the house format (copy the shape of `problems/p0001-find-in-sorted/problem.md`): an original statement in plain words, two to four short paragraphs; a small real-world setting is fine. Never copy a statement from another site or reword a famous one. Then the sections `## Input Format`, `## Output Format`, `## Constraints`, `## Explanation`. No sample input or output in it and no code blocks: the app renders the samples from the test files. The Explanation walks through sample 1 in words.
3. Constraints: large enough that the approach he already knows is too slow. Work it out: the naive cost at the largest N and Q must be well over 10^8 simple steps (for example N = Q = 2·10^5 with a scan per query is 4·10^10), while your solution stays far under it.
4. `meta.json`: set `title`, `targets`, `why` (one sentence he will see: why this problem now, in terms of what he learned or practised; no trap, no method) and, if needed, `timeLimitMs`.
5. `tests/`: write inputs only.
   - `sample-1.in`, `sample-2.in` (at least two samples). Samples show ordinary cases; keep the target cases for the hidden tests.
   - At least eight hidden tests named `NN-label.in` in this order: small cases, edge cases, large cases. Cover: the smallest legal input (label contains `min`), each target case, values at both ends and outside the range, repeats if the statement allows them, and the largest legal input (label contains `max`). Example: `02-min-n1.in`, `04-appears-once.in`, `10-max.in`.
   - Use `ref/gen.py` for large or random inputs. It runs from the problem folder, writes into `tests/`, and must call `random.seed(<fixed number>)`. Make two or more large tests, so a slow solution fails clearly.
   - Keep any single output under 1 MB.
6. `ref/solution.cpp`: the reference solution, in his style (`#include <bits/stdc++.h>`, `using namespace std;`, stdin/stdout). It must compile with no warnings. Begin `main` with `ios::sync_with_stdio(false);` and `cin.tie(nullptr);`: the build times it against the limit, and on a Mac plain `cin` took 14 times as long to read a 3 MB input.
7. `ref/naive.cpp`: the approach that should NOT pass (for example a linear scan per query). Without it he can pass with the loop he already knows.
8. `ref/brute.cpp` (optional): an obviously-correct slow solution to cross-check the reference.
9. `approach.md`: three to five nudges he may open before solving, each a `## ` heading phrased as a question with one or two sentences under it. Each makes him think; none states the answer. Order them from vaguest to most specific: what makes the obvious way too slow, what the input gives for free, a small case from the samples to try by hand. Never the algorithm's name, never code, never an input or edge case that only the hidden tests show (no "try N = 1", "a value at the end", "appears once"), no "before you submit" checklist.
10. `editorial.md`: `## Approach`, `## Complexity`, `## Common traps`. You may name the classic problem this corresponds to by title; add a LeetCode number only if you are certain.

## 4. Build

Run `gym build-problem <id>`. It generates every expected output by running your reference solution and checks the problem. If it fails, read the message and fix the problem itself: if `naive.cpp` passes, raise the constraints and the large tests; never weaken the naive. Never write a `.out` file by hand and never work around a check. The app shows the problem only after the build prints `status: ready`.

## 5. Tell him

First put it in the plan (`gym plan`, then `gym plan set` with the problem in its stage, or in a new stage where it belongs): a problem outside the plan is one the app never sends him to.

Two lines: what the problem is, and why you chose it. No hint about the trap or the method. The app shows him an "Open now" button.
