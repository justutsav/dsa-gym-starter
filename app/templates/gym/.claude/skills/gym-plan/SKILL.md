---
name: gym-plan
description: Tell the student how he is doing and plan the next problems. Use when he asks what to do next or how he is doing, and whenever what comes next changes (his class moved on, he wants another topic first, he parks one).
---

# Plan

When he only told you what he wants next ("we started recursion in class"), skip to step 5: set the plan, then say it in one line.

1. Run `gym plan` and `gym stats`, and read student.md (in your context): what he likes and what did not work before. Use only its numbers, each labelled measured. Do not invent numbers.
2. Say, in at most three lines, one line each:
   - what improved: problems solved cleanly, and a mistake that was a target (`meta.targets`) of a problem he then solved cleanly. `gym stats` keeps no mastery history, so never say mastery rose. A `fading` mistake is "not seen lately, not yet tested", not an improvement,
   - what is weak (lowest mastery among practised topics, the most frequent active mistake by its tag),
   - what is stale (topics marked stale), or "nothing stale yet".
3. Propose the next three to five problems, one line each: topic, level, and why. Mix in spaced return:
   - a fresh problem on the same idea for anything with status `studied`, one level lower,
   - a stale topic, a `fading` mistake, or an old active mistake (oldest "Last seen") before more new material,
   - levels per `gym-new`: up after two clean solves at a level, down after a give-up.
   Unsolved problems already in the list go first only if their level fits that rule; otherwise list them after.
   Propose a free LeetCode problem wherever LeetCode has that type (`gym-new`, "LeetCode first"; not for a student who codes in Java), and one of your own only where it does not: give its title, never a link. When he agrees, add it with `gym add-leetcode` (CLAUDE.md, "LeetCode problems"); it then sits in Problems with the LeetCode logo.
4. Put the problems that exist in the order of the plan before you ask: what he sees in the app is what you propose.
5. `gym plan set --why '<why this first, one line to him>' '<Stage>: <problems>' ...` in the same turn as any change of order, also when you add or build a problem later. Then Next focus in learnings.md. If he asks to see it, or the order of topics changed, rewrite `visuals/roadmap.md` as one `Roadmap` with the same stages.
6. No headings and no tables. This message (three lines, the proposals, the question) may go past the 5-line limit in CLAUDE.md. End with one question: does he agree? If he does, add the LeetCode ones with `gym add-leetcode` and build the new ones now with the `gym-new` skill, one after another, so there is a queue for days when Claude is not available.
