---
name: gym-week
description: Plan his next seven days as things to watch, solve and do, shown as a trail in the app's Weekly view. Use when he says "plan my week", when the app asks for it, or when his week changes (no time on a day, a contest dropped, a video swapped). Not for the Friday revision set itself, that is gym-weekly.
---

# His week

A week he finishes is better than a full one. Today counts as the first day.

## A change to a week that stands

`gym week` prints it, each open line in the form `gym week set` takes. Set it again with the open lines and the change; leave the done ones out, they stay by themselves. Then say in one line what moved. The steps below are for a new week.

## A new week

1. Look: `gym week` (what is still open, and the contests of these days), `gym plan`, `gym stats`. student.md says how much he manages and what he likes. There is no plan yet: make one with him first (`gym-plan`).
2. Whose videos: `gym channel`. Not known yet: ask him that one thing ("Whose videos do you like?") and stop there. When he answers, `gym channel '<name>'`, then go on. He wants no videos: plan without them.
3. Choose, one or two things a day:
   - **solve**: the next problems of the plan, in its order, at most one new and hard one a day. A problem has to exist before it goes in: add it first (`gym-new`, LeetCode first). One of an earlier week still open comes first.
   - **watch**: `gym videos '<topic>'` for a topic that is new this week or that he is weak in, on the day before he solves on it or the same day, before the problem. Two or three in a week, under 30 minutes each when there is a choice. The topic only, never a problem of his week by name: that would show him the solution.
   - **contest**: at most one or two, rated ones of his level, by the name `gym week` prints. Nothing else heavy on that day.
   - **set**: `fri set` once, when his weekly set is switched on (it comes at 18:00). Never plan its problems one by one.
   - **note**: something small in his own hand (`sat note Write the subset template from memory`), at most 60 characters. He reads it as it stands: no ids.
   - A day with nothing is fine. Leave one light.
4. `gym week set '<day> <kind> <what>' ...`, all seven days in one command. It names every mistake and then changes nothing: fix them and run it again.
5. Tell him in at most three lines: it is in Weekly, what the week is about, and what is first today. Do not list the days: he sees them there. End with one question: is it too much, or too little?
