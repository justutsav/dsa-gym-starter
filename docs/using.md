[DSA Gym](../README.md) › Using the app

# Using the app

- [Solve a problem](#solve-a-problem)
- [The pages](#the-pages)
- [See your code run](#see-your-code-run)
- [Score](#score)
- [C++ or Java](#c-or-java)
- [Keys](#keys)

## Solve a problem

| Button | What it does |
|---|---|
| **Run** | compiles, then runs the samples, and your custom input if there is any |
| **Submit** | runs every test. Hidden tests stay hidden. "Show failing test" reveals the first one and costs 5 points |
| **Debug** | stops at your breakpoints and shows your variables |
| **Hint** | asks the coach for a hint |
| **Approach** | nudges that open one at a time. The first one opened before you solve it costs 5 points, once |
| **Solution** | unlocks on Accepted, or with "Give up and view". The problem then counts as studied |

## The pages

| Page | What is there |
|---|---|
| **Dashboard** | the progress map, the activity calendar, topics by level, mistakes by week, the score sheet, and the day's SmartInterviews problems as links you can copy. `gym stats` prints the same numbers |
| **Practice** | the open problem, the editor and the judge |
| **Problems** | every problem you have, and [how to get more](problems.md) |
| **Notes** | one markdown file per topic in `gym/notes/`, shown as a graph. Headings are the branches. The coach edits them when you ask |
| **Learnings** | the coach's notebook about you, `gym/learnings.md` |
| **Contests** | the next contests of four platforms, with a "Rated only" filter |
| **Weekly** | your week as a trail of videos, problems and contests: ask the coach to plan it. The videos play in the app. Below it, from Friday 18:00, a revision set of five problems on what you have practised (made by itself with Claude Code as the coach, and a switch turns it off) |
| **Code** | your own C++ and Java files in folders, with an input box and Run. No problem, no score |

## See your code run

Open **Visuals** in the coach's pane.

- **Your code, line by line**: your saved C++ code plays with what each line did. It needs `gdb` and works on
  Linux and on Windows, not on a Mac.
- **Drawings**: the coach draws what it explains: arrays with their pointers, trees, graphs, linked lists, grids, bits, a
  roadmap of your plan, and walk-throughs you step with the arrow keys. Ask in the chat, or press **My code**, **The idea** or
  **My roadmap**.
- Pin a drawing to keep it on top. Remove has an Undo.

## Score

```
score = max(30, 100 − 10 × wrong submits − hint − 5 × reveals)
```

It is fixed at the first Accepted. The hint part is 0, 5, 15 or 30, for the highest hint level you used.

## C++ or Java

Choose the language beside the file name in the editor: `main.cpp` or `Main.java`. Run, Submit and the hidden tests work the same
for both.

- In Java your code must declare `public class Main`. On a LeetCode problem it is LeetCode's `class Solution`, as in C++.
- **Debug** uses gdb for C++ and jdb (part of the JDK) for Java. It works on Linux and on Windows through WSL, not on a Mac.

## Keys

| Keys | What they do |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Run |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd> | Submit |
| <kbd>Ctrl</kbd>+<kbd>H</kbd> | Hint |
| <kbd>Ctrl</kbd>+<kbd>N</kbd> | New problem |
| <kbd>Alt</kbd>+<kbd>1</kbd> to <kbd>8</kbd> | the pages |
| <kbd>Ctrl</kbd>+<kbd>1</kbd> to <kbd>8</kbd> | the tabs of the coach's pane |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Settings, where all the other keys are listed |
