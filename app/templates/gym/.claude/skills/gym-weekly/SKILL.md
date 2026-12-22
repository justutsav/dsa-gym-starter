---
name: gym-weekly
description: Make the week's revision set, five items on what he has already practised, shown in the app's Weekly view. Use when the app sends /gym-weekly or he asks for this week's set. The argument is the week's key, the date of its Friday.
argument-hint: "<YYYY-MM-DD>"
---

# The weekly set

Week: `$ARGUMENTS`. If it is empty, the key is the date of the last Friday whose 18:00 has passed.

He may be away while you work: ask him nothing, and finish the set in this turn.

## 1. What is there already

`gym stats` marks the items of a set with `[weekly <key>]`. This request can come twice: count this week's items and make only what is missing. A draft you began earlier in this chat is not in `gym stats`: finish it first.

## 2. Choose the five

Read `gym stats`, learnings.md and student.md first. This is revision, not new ground: only topics he has practised, at the level he is at there, never higher. Five different ideas, from at least three topics when he has practised that many.

1. **Two problems aimed at his active mistakes**, one mistake each. Prefer one `gym stats` marks `fading`, else the one with the oldest "Last seen". Steps 2 to 4 of the `gym-new` skill, without its "LeetCode first": these need hidden tests of yours.
2. **Two "fix the bug" problems** (section 3).
3. **One LeetCode problem**, new or an old classic, free, that prints `Run on this laptop: ready`: `gym add-leetcode <slug> --why '<why>' --set <key>`. It refuses a problem the gym already has: pick another. If LeetCode cannot be reached, write one more of kind 1, so the set still has five.

Every item carries the week, or it lands in Problems: `gym new-problem <slug> --topic <topic> --level <n> --set <key>`.

`why` stands on the item's row and over the statement, and he reads it before he starts: what the program has to do, in at most ten words ("Find the last train before a given time"). Never the topic, the method or an older problem it is like, since seeing by himself which idea it needs is half of the revision. Never the mistake it aims at, and never what kind of bug it has.

## 3. A "fix the bug" problem

The steps of `gym-new` (3 and 4), with these differences:

- `problem.md` says what the program must do, and in one sentence that the code in the editor has one bug to find and fix. Never where it is or what kind it is.
- `starter.cpp` in the problem's folder (`starter.java` when he codes in Java): a short whole program, 15 to 40 lines, in his style, right except for one bug of a kind he makes. One bug only, and no comment or name that points at it. `gym build-problem` checks that it compiles without a warning, fails at least one test and passes at least one, so a bug the compiler warns about cannot be used.
- `ref/bug.md`: the line, what is wrong, the fix. The build asks for it. Put the bug's tag in `meta.targets`.
- Level 1 or 2: one sample may fail on the starter, so he has a wrong answer to begin from. Higher: both samples pass.
- `approach.md`: two or three nudges on how to look for a bug (trace a sample by hand, say what each variable should hold after the loop). Never the line or the case.
- No `ref/naive.cpp`: the limits need not defeat a slow solution.
- `editorial.md`: the bug, the fix, and how to catch that kind next time.

## 4. Keep it apart

The set is shown in Weekly and nowhere else. Do not put its items in the plan (`gym plan set`), and do not change Next focus for it.

## 5. Tell him

Two lines: the set is ready in Weekly, and what is in it ("two problems, two bugs to find, one from LeetCode"). Nothing about what the items aim at.
