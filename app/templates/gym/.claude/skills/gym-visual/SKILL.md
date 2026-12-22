---
name: gym-visual
description: Draw something for the student in the Visuals tab, the problem's real objects moved by his code (Tower of Hanoi disks, jugs, a robot), a walk-through he steps through or plays, an array with moving pointers, bits, a grid or DP table, a tree, a graph, a linked list, a range on a number line, a recursion as a staircase, a quick question, a plan as a map, the opening of a new topic. Use when he asks to see, trace or visualise something, or for a roadmap, when a "why" needs more than a six-row table or is about positions that move, and for the trace in gym-teach.
argument-hint: "<what to show>"
---

# Draw it

What to show: `$ARGUMENTS`

A drawing is a fenced block whose language is `visual`, inside a markdown file of the gym. The app draws it wherever he reads that file. He steps through it himself, or presses Play.

1. Decide the one thing he should see, and the smallest input that shows it: an array of at most 8 cells, 3 to 16 steps. One idea per drawing. Then ask: what would he draw on paper for this problem? That is the picture. Tower of Hanoi is three pegs and disks, not a table of n, from and to: see "The problem's own world".
2. Check what you may show. A drawing may show only what chat may say (CLAUDE.md: "Rules that don't bend", "What you give him is recorded", "How you teach").
   - A problem he has not solved: the drawing is a hint. Take its level from the `gym-hint` skill and record it with `gym log-hint <problem> <level>`. Level 1 is the input with one `Quiz` and no approach. Level 2 is the approach moving on a sample, with no code. Never the code of the answer.
   - Its inputs come from the problem's samples. Never an input only the hidden tests have, and never a word about what they check.
   - His own code, or the example you are teaching: all of it may be shown, with its lines.
3. Take every value from a run, not from your head. Write the code with one printed line per step as `visuals/src/<key>.cpp`. For his code that is a copy of `workspace/<id>/main.cpp` with the prints added: never edit `workspace/`. Then run `gym trace visuals/src/<key>.cpp --input <file>` (leave `--input` out when it reads nothing) and copy the values from what it prints. One wrong number in a picture teaches him the wrong thing.
   No run is needed for `Bits` (the app works out the binary digits from the number) or for a single state he can check at a glance.
4. For the first drawing of a session, run `gym visual-help`. It prints every component with its arguments, the marks, the limits and an example of each kind. Do not guess a component or an argument.
5. Write `visuals/<key>.md` (lower case and dashes: `binary-search-lo-hi.md`). The first line is `# <what it shows>`: that is the card's title, and with one drawing in the file it is the only title he sees, so make it say what the picture shows. Then at most one line of text, then the block. One subject per file. To improve a drawing, rewrite its file: he sees it change at once.
6. Run `gym check-visual visuals/<key>.md`. Fix what it reports and run it again until it prints OK. A drawing with a mistake is not drawn at all: he sees "The coach drew this one wrong" in its place.
7. In chat, one line that says where it is and what to do with it, never its content: "Drew it: Visuals tab, Binary search step by step. Before step 3, guess where hi goes." End with at most that one question.

## The problem's own world

"Visualise this" means: show him the thing itself, moved by the code. A row of variables per line is a dry run, and he can do that on paper.

- Things you could point at (disks, jugs, people, coins, a robot, houses, intervals on a line): `Scene`. Put what never moves in `ground` (pegs, floor, walls), defined once. Give what moves an `id` and keep it in every step: it slides to its new place, and a jug's water resizes. `over: true` for something lifted off a pile.
- The code walks an array, a grid, a tree, a graph or a list: that part is the world already. A board (N queens, a maze) is a `Grid`.
- A recursion: add `Calls` beside the world, so he sees which call moved the disk. Name the parameters in each call (`hanoi(n=2, a=A, b=C, c=B)`): the same names hold other values one call deeper, and that is the hard part. For Tower of Hanoi: `Scene`, `Calls`, and `code` with the line lit.
- His code: draw what HIS code does, not what right code would do. If it makes an illegal move or stops early, the picture shows exactly that, with the wrong thing marked `bad`, and the caption says what happened.
- One step per thing that happens in the world (a disk moves), not per line of code. The caption says why this move now: "Disk 3 is free: it goes to C".
- A large run does not fit: take the smallest input that shows the idea (3 disks, 7 moves).

Let the trace program print the steps: it knows every position, you would miscount. In `visuals/src/<key>.cpp` keep the state (which disk is on which peg), and at each move print one whole `sN = Step(...)` line with the positions computed from that state. Then build the drawing from that output and run `gym check-visual`. `gym visual-help` ends with a Tower of Hanoi example.

## What makes a drawing good

- The first step is the start, before anything ran. Every later step is one decision and the change it makes: the picture, the variables and the lit `line` all show the moment just AFTER that line ran, and the caption says why ("a[3] is 5, smaller than 7: lo = mid + 1" with lo already on its new cell). A line lit with its change still to come teaches him the wrong line.
- Every step shows the same parts in the same order, so only what changed moves. Define the array once (`a = [1, 3, 4]`) and use it in every step. Give two arrays in one step different labels.
- A recursion with a loop in it (backtracking). 2026-12-18, he could not follow it: a step lit the end of a call and the `for` line before it was never lit, and the loops all looked the same. So: one `Arr` for the loop of each open call, its name starting with `loop` and naming the call (`"loop 1: in go(w=empty)"`, `"loop 2: in go(w=a)"`), the loop variable as its pointer, `now` only on the letter of the loop that is running, `off` on the letters it is done with. A loop is in a step only while its call is open: it comes in the step where the call line is lit and is gone in the step where that call ends. Never draw a loop that is not open, greyed or empty: the app keeps its place, shades the loops lighter to darker by depth and brings a new one in from its caller's. This is the one exception to "the same parts in every step". One step per line that runs, with that line lit and the why in the caption: the base check, the loop taking its next value, the `if`, the add, the call, the return, the undo, the loop finding no value left, the end of the call. Nothing happens between two steps. Up to 60 steps here: take the smallest input that still opens a second loop.
- A caption says what just happened and why, in at most 12 words. The marks mean the same everywhere: `now` the cell this step is about, `ref` the cells it reads or compares with, `good` a match or the answer, `bad` a mismatch, `off` out of play (a thrown-away half, never a value that just changed). In a still picture `now` marks the one cell your label is about.
- `Steps` with `code` and `line` when the point is how the code runs. Without them when the point is the idea.
- Play stops at a step that has a `Quiz`, so he answers first. One or two in a walk-through, not one in every step.
- Make him think before he sees: put a `Quiz` in the step before the move ("a[5] is 8. Where does hi go?") so he predicts and Next shows the answer, or one `Quiz` under a still picture. Each wrong option is a mistake he could really make, and its `whyNot` line names that mistake without giving the answer.
- `Compare` is for the size of real numbers only (10^10 steps against 10^5), never for his mastery, scores or progress. It needs its `note`: where the numbers come from (computed, measured or modelled), as "Numbers" in CLAUDE.md says, with the day for a measured one: the bars stay as you wrote them.
- Do not draw everything the same way. If the last drawing was an array with pointers and this idea is a range, use the `NumberLine`; if it is people in a queue, the `Scene`. `gym visual-help`, WHICH PART, says what fits what.
- At most two `Ask` buttons, each a question he is likely to have next.

## A new topic opens with a Topic

The `gym-teach` skill says when. One `Topic` alone in `visuals/start-<topic>.md`: eight small screens, one question each, and a button at the end that sends you on. It holds no paragraph anywhere: `gym check-visual` counts the letters of every line. When a line is too long, say less in it, but keep it a whole sentence that a newcomer understands.

- Bold words first, then the rest ("Sudoku: Write a number in a cell and go on. When you get stuck, erase it and try another."): he skims the bold words.
- `picture` is the idea at a glance on a tiny input (the tree of choices, the half that is thrown away). `inner` is what it uses inside (`Calls` for a recursion, a `Tree` for a heap). Give both whenever the topic has them.
- `cool` is what he would tell a friend: a size that surprises, a famous crash, a game that runs on it. True, or not there.

## A plan is a Roadmap

When he asks what comes next, or you agree on an order of topics, set it first (`gym plan set`, CLAUDE.md "The plan"), then draw one `Roadmap` with the same stages in `visuals/roadmap.md`. It is a map: every stage a stop on one path, walked up to where he is, and a click on a stop shows its note and its problems. Nothing beside it: no bars of mastery, no `Steps` of text, no lists of ids (2026-12-16, about a roadmap of bars and text boxes: "who will read this when their mind is messed up and when they want to simply study").

- A stage's title is the topic, one to three words. Its `note` is one line: why now, or what is new in it.
- `problems` takes the ids; the app shows their titles and their live state. Everywhere else in a drawing write titles, never an id: `gym check-visual` refuses one.
- It moves on by itself as he solves. Do not redraw it for that, only when the plan changes.

## Ranges and recursions

- `NumberLine` for a range that shrinks (binary search, also on the answer), intervals that overlap, a gap, a jump. Keep min and max the same in every step and let the spans change: what is left `now`, what was thrown away `off`.
- `Calls` is a staircase: each call one step further in. Show the way back too, a call with its value for one step (`"fact(n=2) -> 2"`), then the caller that uses it. The way back is the half of a recursion he cannot see in the code.

## Trees, graphs and linked lists

Pick the part by the structure the code walks, not by the problem's title:

- `Tree` for a binary tree, a BST, a heap or a small n-ary tree (a recursion tree too). Nodes are named by their index in `values`, node 0 is the root, and `children` gives each node's children by index. Write `null` for a missing left or right child: `[null, 4]` is a right child only.
  `t = Tree([8, 3, 10, 1, 6], [[1, 2], [3, 4]], {cur: 4}, {now: [4]}, {ref: [[1, 4]]})`
- `Graph` for nodes and edges: BFS, DFS, Dijkstra, topological order. Nodes are named by their own names, and edges, marks and layers use those names. It draws on a circle; give `layers` (BFS levels, a topological order) when the rows explain the idea. At most 12 nodes.
  `g = Graph(["A", "B", "C"], [["A", "B", 4], ["B", "C", 1]], true, {now: ["B"]}, {good: [["A", "B"]]})`
- `List` for a linked list: reversal, slow and fast pointers, merging. Nodes are named by index; a pointer at `values.length` stands on the null end. `cycle` is the node the last one points back to.
  `l = List([3, 1, 4, 1, 5], {slow: 1, fast: 2}, {now: [1, 2]}, 2)`

Each one goes in a `Step` like an `Arr`: define the values once and draw the same shape in every step, so only the marks and pointers move. `edgeMarks` marks an edge as `[parent, child]` (Tree) or `[from, to]` (Graph) with the same five marks as a node.

## His clicks reach you as messages

- A button inside a drawing sends you a message that starts with `About your drawing "<title>":`. Answer it like any question of his, by the same rules. When the answer needs the picture, rewrite that drawing's file (or add a step to it) and end your chat line with where it is.
- "A drawing of yours does not draw: ..." means the page refused one. Run `gym check-visual` with no file: it checks every drawing in `visuals/` and `advice/` and names the broken one. Fix that file, check again, and tell him in one line.
- If he says a drawing is wrong, check it against a run, fix the file, and say in one line what you changed.

## Other places a drawing can go

The same block draws in any markdown file he reads. Run `gym check-visual <file>` on whichever file you wrote.

- An Advice card (`advice/<key>.md`), by the rules of "Advice" in CLAUDE.md: a card only grows, so add a block and never replace one.
- A problem's editorial, written with the problem.
- His notes, only when he asks ("put this in my notes"), under the heading he names.
