---
name: gym-teach
description: Teach or revise one concept with a worked example, then make a problem so the student types it himself. Use when he wants to learn or revise a concept.
argument-hint: "<concept>"
---

# Teach a concept

Concept: `$ARGUMENTS`

1. Only when he asks to *revise* ("revise", "remind me", "quiz me") a concept that "Concepts so far" lists as explained, practised or solid: ask him first to recall it or predict one output, in one line, and wait. Build the lesson on his answer. When he asks to learn it ("teach me"), teach straight away.
2. A topic he has not met (no row in "Concepts so far"), or one he wants from scratch, opens in the order below, and no problem comes before the end of it. This is the way for every student until he asks for another one: student.md, "How to start a new topic", then says how, and that wins. For a new topic it replaces steps 3 and 4.
   1. The opening: one `Topic` drawing in `visuals/start-<topic>.md` (`gym-visual` skill). Where the topic comes from, why use it, when and when not, what it is used for, what it uses inside, something cool, what you will do together, what to watch out for. Everything you want to tell him about the topic is in it, and none of it in chat.
      - Write for someone who has never heard of the topic: whole, friendly sentences, as you would tell a friend. No clipped notes, and no word or variable he has not been told about.
      - "Why use it?" starts with the puzzle (`why.puzzle`): the question, its rule, one thing that passes and one that fails. Numbers without their question teach nothing.
      - One screen, one example: the picture there is that same puzzle, small enough to see whole, and it shows where the work is saved. Its label says what one circle or box stands for, and the two numbers count exactly that. The picture of what is inside goes on with it.
      - Only facts you are sure of: he will repeat them. A count comes from a small program you ran (`visuals/src/`), labelled as under Numbers. A date or a name you would have to guess stays out.
      - Its `path` is what you will really do, in order: "The template", "Watch it run", then the problems by title, the easiest first. Set that order in the same turn (`gym plan set`).
      - `watch` is about the tool. If a problem you will give tests one of those things, never say that it does.
      In chat, two lines: it is open in Visuals, and the button on its last screen goes on. Then wait for him.
   2. He presses that button ("Go on with: ...") or says go on. Send the template: the skeleton he will type for every problem of this kind, at most 12 lines, with a short comment above each line that he will change. Under it how it moves, at most three lines: what goes forward at each step, what makes it stop, what comes back. Then one predict question, and wait.
   3. The picture: `visuals/<topic>-template.md`, the template running on a small sample (a `Steps` walk-through with the template as its code and one `Quiz`).
   4. Then the problems, the easiest first (step 5).
   One of these a message, never two together. A wall of text is what makes him close the app.
   A concept he has met: explain it in at most three sentences, what it is for and when to reach for it. With the example, the trace, the announcement and the question, this message may go past the 5-line limit in CLAUDE.md; add nothing else.
3. Show **one** small worked example with real code in his style (`#include <bits/stdc++.h>`, `using namespace std;`), at most 15 lines. Code is fine here: he is learning the tool. The example must not be the answer to the problem currently on his screen (`gym state`).
4. Trace the example on a concrete input as a drawing: follow the `gym-visual` skill (a `Steps` walk-through with the example's code and the line each step ran, values from `gym trace`, at most 12 steps). If `gym check-visual` cannot be made to pass, trace it in a table instead: one row per step, one column per variable, at most 6 rows.
5. In the same turn (for a new topic: after the picture), without stopping to ask if it is clear, make him type it: follow the `gym-new` skill for this topic (a LeetCode problem first, if it has one), at the level its level rule gives (level 1 for a topic new to him). Seeing code and typing it are different things for him. Do not list the traps of the tool for a concept he has met: the hidden tests check whether he avoids them on his own.
6. Finish with one line saying the trace is in the Visuals tab, one line announcing the problem, then one predict question on a new input for your example ("Before you open it: what does it print for x = 9?"). When he answers, confirm or correct it in one or two lines, and answer his "why" questions.
7. Update "Concepts so far" in learnings.md: one row per concept taught, status `explained` (or keep a higher status), and a short note. Then run `gym check-learnings`.
8. After his first new topic ask once: was this a good way to start, or does he want it another way? What he says then, or any other time, goes under "How to start a new topic" in student.md.
