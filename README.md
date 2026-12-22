<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/mark-dark.svg">
  <img src="docs/media/mark-light.svg" width="76" alt="">
</picture>

# DSA Gym

**Practise DSA on your own laptop, with a coach.**<br>
Problems, hidden tests and hints, in C++ and Java. Linux, Windows and Mac.

[**Install**](#install) &nbsp;·&nbsp; [What it does](#what-it-does) &nbsp;·&nbsp; [The coach](#the-coach) &nbsp;·&nbsp; [Guides](#guides) &nbsp;·&nbsp; [Update](docs/settings.md#update)

<a href="https://cdn.jsdelivr.net/gh/justutsav/dsa-gym-starter@main/docs/media/film.mp4"><img src="docs/media/film.webp" width="100%" alt="The film: one wrong character in a binary search. The samples pass, the hidden tests do not. The coach answers a hint with a question, the code plays line by line, one character is fixed, and the answer is accepted."></a>

[Watch the film with sound](https://cdn.jsdelivr.net/gh/justutsav/dsa-gym-starter@main/docs/media/film.mp4), 39 seconds

</div>

## Install

Pick your computer. Each guide is copy and paste, from nothing to the running app.

| Device | Guide | Good to know |
|---|---|---|
| **Linux** | [Install on Linux](docs/install-linux.md) | Built and tested on Ubuntu 22.04 |
| **Windows** 10 or 11 | [Install on Windows](docs/install-windows.md) | Runs in WSL 2. Not tested on a Windows PC yet |
| **Mac** with Apple Silicon | [Install on a Mac](docs/install-mac.md) | Tested on GitHub's Macs, not yet with the newest versions |
| **Phone**, optional | [Contest alarms](docs/phone.md) | Android 8.1 or newer, iPhone with iOS 16 or newer |

You already have Node 20, git, g++, bubblewrap and a coding agent? Then this is all:

```bash
git clone https://github.com/justutsav/dsa-gym-starter.git ~/dsa-gym
cd ~/dsa-gym/app
npm install
npm run build
npm run install-launcher   # makes your gym folder and adds "DSA Gym" to your apps
```

## What it does

Each picture opens its guide.

<p align="center">
<a href="docs/using.md#solve-a-problem"><img src="docs/media/judge.webp" width="410" alt="Hidden tests decide. The judge says: wrong answer, 5 of 12 passed."></a>
<a href="docs/coach.md"><img src="docs/media/coach.webp" width="410" alt="Ask for a hint. Get a question. The coach's answer ends with: did mid ever land on that index?"></a>
<a href="docs/using.md#see-your-code-run"><img src="docs/media/player.webp" width="410" alt="Watch your code run. Line 17 is lit: 7 == 7, yes, first becomes 5. The array and its pointer stand below."></a>
<a href="docs/using.md#the-pages"><img src="docs/media/week.webp" width="410" alt="The coach plans your week. A trail of problems, videos and contests, one stop done."></a>
<a href="docs/using.md#the-pages"><img src="docs/media/map.webp" width="410" alt="Every solve fills the map. Topics as squares that get brighter with practice."></a>
<a href="docs/using.md#the-pages"><img src="docs/media/notes.webp" width="410" alt="Your notes, as a graph. The topic binary-search with its four branches."></a>
<a href="docs/using.md#the-pages"><img src="docs/media/contests.webp" width="410" alt="Four contest sites, one list. CodeChef, Codeforces, HackerRank and LeetCode above the days of the week."></a>
<a href="docs/phone.md"><img src="docs/media/phone.webp" width="410" alt="And an alarm on your phone: a notification at 19:00, an alarm at 19:45, the contest at 20:00."></a>
</p>

## The coach

The coach is a coding agent on your laptop. It gives hints, reviews your code and plans your week. It never edits your code.
You pick the agent, and change it any time in **Settings**:

| Agent | What it costs | Tested |
|---|---|---|
| **Antigravity CLI**, the default | Free with a personal Google account, weekly limit | Not with an account yet |
| **OpenCode** | Free models, no account | Yes, the chat |
| **Claude Code** | Your Claude plan, or an API key | Yes, built with it |
| **Codex** | Your ChatGPT plan, or an OpenRouter key | Yes, the chat |
| **Gemini CLI** | A paid Gemini API key, or a company licence | Not with an account yet |

[Compare them](docs/coach.md#which-agent), or see [how to use an API key](docs/coach.md#use-an-api-key). The judge needs neither the
coach nor the internet. Only a LeetCode problem goes online: you submit it to LeetCode.

## Guides

| I want to | Guide |
|---|---|
| open the app for the first time | [First start](docs/first-start.md) |
| run, submit, debug, learn the keys | [Using the app](docs/using.md) |
| add problems, also from LeetCode and Codeforces | [Getting problems](docs/problems.md) |
| choose or change my coach | [The coach](docs/coach.md) |
| get an alarm before a contest | [Contest alarms on your phone](docs/phone.md) |
| update, back up, reset, or change a setting | [Updates, backup and settings](docs/settings.md) |

**Your data.** Your problems, code, notes and scores are files in `~/dsa-gym/gym` on your laptop. The app never pushes them
anywhere. What you ask the coach, and the files it reads for the answer, go to the company of the agent you picked.

**Something does not work?** [Open an issue](https://github.com/justutsav/dsa-gym-starter/issues).
