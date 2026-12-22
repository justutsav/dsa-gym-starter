[DSA Gym](../README.md) › Getting problems

# Getting problems

| You want | Do this |
|---|---|
| a problem at your level | press **New problem** above the chat, or ask the coach |
| a LeetCode problem | give the coach its number or link |
| a problem from Codeforces, CodeChef, AtCoder or another site | press the green **+** of a browser extension on its page |

## LeetCode

The coach runs this for you. You can also run it yourself:

```bash
gym add-leetcode <number, slug or link>
```

The problem arrives in Problems with its statement and LeetCode's `class Solution` template, in C++ and in Java. Pick the language
beside the file name.

- **Run** judges the examples on your laptop and shows your `cout` or `System.out` lines. Custom input also gets LeetCode's
  expected answer.
- **Submit** sends the code to LeetCode. Your `cout` and `System.out` lines are switched off when it is sent.
- Submit and the expected answer use the login of your Brave or Chrome, so sign in to leetcode.com there first. On Windows, that
  is the Chrome inside Ubuntu.
- Problems with trees, linked lists or graphs: Submit works. Run on the laptop is not built yet.

## Codeforces, CodeChef, AtCoder and other sites

1. Add the [Competitive Companion](https://github.com/jmerle/competitive-companion) extension to your browser. Links and steps are
   in **Settings**, Extensions.
2. Open a problem page and press the extension's green **+**.

The problem arrives in the gym with its limits and sample tests, ready to Run.

- The gym has no hidden tests for it, so a pass is not a verdict and it is not scored. Submit on the site.
- It works beside CPH in VS Code, with nothing to set.
- Only programs on your computer can reach this, and a switch in the same place turns it off.
