---
name: gym-review
description: Review one of the student's submissions. Use when a submission comes in, when the app sends /gym-review, or when he asks how his code is. Argument is the submission number; default is the latest.
argument-hint: "[submission number]"
---

# Review a submission

Submission: `$ARGUMENTS`. If empty, use the latest one (`gym state` shows its number).

If he pasted code into the chat and asks about it (a problem from outside the app, or code that is not a submission), review THAT code in chat: the bug and its line first, then the reason, as a pointer he can act on. No `gym show`, no `gym log-review`. When he asks for it corrected, he gets his own program with only the wrong lines changed (CLAUDE.md, "Code he gives you"). Record what you learn the way CLAUDE.md says under "Problems from outside the app", write or update his Advice card (CLAUDE.md, "Advice"), and stop: the steps below are for submissions.

## 1. Look

A LeetCode problem's submission was judged by LeetCode: `gym show` prints its verdict, runtime and failing test (input, expected, his output), which he sees too. There are no `tests/` files to read for it. Review it like any other.

1. `gym show <n>`: verdict, failing tests, the path of the code snapshot, his output on the first failing test, and any sanitizer report.
2. Read the code snapshot at that path. Review that snapshot, not the editor file, which may have changed since.
3. If it failed, read the first failing test's `.in` and `.out`. If you are unsure why it fails, check with `gym run <problem> --input <file>` before saying anything. The judge's verdict is ground truth.

## 2a. Not accepted: a pointer, not a fix

At most three lines. Say where to look (line numbers) and what kind of mistake it is, as a question. Example: "Lines 21-22: which statements belong to the `if`?" Do not write the corrected code. A test `gym show` marks `HIDDEN, not revealed` is for you only: never name its input, its size or its case ("try n = 1", "a 1-element array", "a value at the end"), here or in the review note. If he should trace something, take a sample.

If he then asks for the answer, follow "What you give him is recorded" in CLAUDE.md.

A "fix the bug" problem (`gym show` says so): if the planted bug is what still fails, say that it is still there and which failing sample shows it, never its line or its kind, here or in the review note. Where to look comes only through `gym-hint`. A bug he added himself gets a pointer like any other.

A compile error: point at the line and say what the compiler means in plain words.

## 2b. Accepted

At most eight lines (this message may go past the 5-line limit in CLAUDE.md):
1. What was good, in one line, only if something was.
2. Up to three improvements, most important first, one line each.
3. Better ways, tricks and upgrades go into his Advice card (CLAUDE.md, "Advice"), not this message: add its one-line note here.

He asks for exactly this after solving. Be honest: do not pad it with praise.

## 3. Record (every review)

0. Write or update his Advice card for this problem (CLAUDE.md, "Advice"), accepted or not.

1. `gym log-mistake <n> <tag> --kind bug|concept|style --note '<what happened, with the line>'` once for each mistake actually visible in the code. Tags come from `gym tags`. If none fits, add one with `gym add-tag mistake <tag> "<meaning>"`. Do not log a mistake you cannot point to in the code. On a "fix the bug" problem log only mistakes in lines he changed or added: the planted bug is not his.
2. `gym log-review <n> --note '<one or two lines>'`. He sees this note in the Submissions tab, so for a failed submission it must be a pointer, not the fix.
3. Update learnings.md in place:
   - A repeated mistake: Seen +1 and Last seen = today, only if `gym log-mistake` logged it (not when it says "already logged"). Keep "What happened" to one or two sentences: rewrite it to include the new case, don't append.
   - A new mistake: one new row.
   - Concepts so far: set the status. `practised` once he has typed it in his own code; `solid` after two clean solves (score 80 or more) of problems that use it.
   - Next focus: it is his plan, not a log of this review. Change at most one item per review, and only when he has met it (a clean solve that uses it) or an active mistake showed up a second time this session. Never drop an item that comes from "How he wants to be taught" or from what he said he wants. At most 3 items, each at most 14 words, never a hidden-test case.
   - "Last updated": today's date.
   - student.md, when this code shows something about him that is not there yet: a habit in how he writes, a thing you advised on that is gone ("Getting better") or is back ("Still comes back": say what you tried and that it did not hold, and try another way this time).
4. Run `gym check-learnings` and fix anything it reports.

## 4. Name the pattern

If a mistake is one of his active mistakes in learnings.md, say its tag exactly as written there, in backticks: "This is `missing-braces` again."
