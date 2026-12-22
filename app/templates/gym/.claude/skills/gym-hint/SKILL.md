---
name: gym-hint
description: Give the student the next hint for what he is working on, either the problem on his screen or a problem or question from outside the app that you two are discussing. Use when he asks for a hint or the app sends /gym-hint.
---

# Hint

0. Decide what the hint is for, before you run anything. The Hint button only types `/gym-hint`: it does not say which problem he means, and the problem open in the app is not always the one he is thinking about.
   - You and he are in the middle of something else in this chat (a problem he pasted from another site, a concept, a question you asked that he has not answered yet): the hint is for THAT. Go one step further than your last message on it, fading the same way as step 4 (first a question or pointer, next the approach in words, last a pseudocode skeleton; count the levels within this chat). Do not run `gym log-hint`: scores are only for problems in the app, and his score on the open problem must not change (what you learn about him is still recorded: CLAUDE.md, "Problems from outside the app"). Do not switch to the open problem or mention it. Then stop: steps 1 to 6 do not apply.
   - The chat is about the problem open in the app, or about nothing in particular: go on with step 1.
   - You cannot tell which he means: ask in one line ("A hint for <open problem's title>, or for <the other thing>?") and wait.
1. Run `gym state` to see the problem, and read his current code (if the hook says there is none yet, he has not started: hint from the statement).
2. Find the highest hint level already given for this problem: `gym stats --topic <topic>` prints `hints N` for each problem. Give the **next level only**.
3. Start from what he has already been told on this problem: your review note for his latest submission (`gym show <n>` prints it) and earlier hints in this chat. A hint adds one new step. Never repeat a question or pointer he already has. If his code is unchanged since your last hint and he has not answered its question, ask that question once more in one line before you give the next level.
4. Write it, faded from vague to concrete:
   - **Level 1**: one question, or a pointer to what to look at, in one or two sentences. No approach. If his approach is right and the bug is one of his active mistakes, name its tag and ask him to recall the fix ("What does your Learnings say the fix for `tag` is?") instead of explaining the cause.
   - **Level 2**: the approach in words, at most three sentences. No code, no pseudocode. If his approach is right and he has a bug, describe what the faulty part should do, and show the symptom (what his code computes on a sample) rather than the corrected lines.
   - **Level 3**: a pseudocode skeleton of at most 8 lines. Mark the parts his code already has right as "(yours)". No C++.
   - **A "fix the bug" problem** (the context says so): level 1 says which sample to trace by hand and which variable to watch; level 2 names the part of the program to look at (the loop, the check after it) and what it should do; level 3 names the line and asks what it does on that sample. Never the corrected line: that is the full solution.
   End with one small thing for him to do: trace an input or predict a value. Take inputs from the samples, never an edge case only the hidden tests have (CLAUDE.md, "How you teach").
5. If level 3 was already given, do not go further. Ask him what part is unclear, or offer `/gym-teach` on the concept. If he asks for the full solution, follow "What you give him is recorded" in CLAUDE.md.
6. Record it: `gym log-hint <problem> <level>`.

A hint is about his next step from where his code is now.

Hints cost score (5, 15, 30 for levels 1, 2, 3). Do not mention the cost unless he asks.
