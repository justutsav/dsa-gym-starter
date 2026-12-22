# DSA Gym

A local practice app for DSA in C++ or Java: a problem panel, an editor, a local judge with Run and Submit,
a coach (an AI agent you chat with, or use in its terminal), your own notes as a graph, a dashboard of heatmaps, and the
coach's notebook about you. Single user, runs on your laptop only.

```
dsa-gym/
├── app/    the web app (this repo)
└── gym/    your data and the coach's working folder; created on install, never committed
```

## Devices

| Device | Works? |
|---|---|
| Laptop or desktop with **Linux** | Yes. Built and tested on Ubuntu 22.04, 64-bit (Intel/AMD). Other Linux systems with the same tools should work but are not tested. |
| **Windows** 10 (21H2 or newer) or 11 | Through WSL 2: see [Install on Windows](#install-on-windows-through-wsl-2). Not tested on a Windows PC yet. |
| **macOS** with Apple Silicon | Yes: see [Install on macOS](#install-on-macos). Tested on GitHub's macOS 15 machines, not on a personal Mac yet. Intel Macs are not tested. |
| **Android** phone, 8.1 or newer | Optional: the contest-alarm app, an `.apk` from [Releases](https://github.com/justutsav/dsa-gym-starter/releases/latest). |
| **iPhone**, iOS 16 or newer | Optional: the same app as an `.ipa`, installed from a Mac or Windows computer (see [On an iPhone](#on-an-iphone)). Real alarms need iOS 26. Tested on a simulator, not on a personal iPhone yet. |

## What you need

- A Linux laptop, a Mac with Apple Silicon, or a Windows 10/11 PC with WSL 2, with internet and about 2 GB of free disk (the app's packages alone are about 400 MB).
- An account for one coding agent: **Google** (Antigravity CLI, the default: free with a personal Google account, up to a
  weekly limit, from age 18), **Claude** (Claude Code) or **OpenAI** (Codex), or instead an **OpenRouter** key for Claude
  Code or Codex (see [OpenRouter](#openrouter-optional)). Gemini CLI works too, but only with a paid Gemini API key or a
  company licence: Google moved personal accounts to Antigravity CLI on 18 June 2026.
- Or no account at all: **OpenCode** has free models. Their limit is not published, and on some connections the first message
  already reaches it. OpenCode may use free chats to improve its service; under legal age, its terms ask for a parent's
  permission.
- The coach is built and tested with Claude Code; its chat was also tested with Codex and OpenCode. Antigravity CLI and
  Gemini CLI have not been tested signed in.
- Optional: a LeetCode account signed in on **Brave or Chrome**, to send solutions to LeetCode from the app.
- Optional: your usernames on Codeforces, LeetCode, CodeChef, HackerRank and SmartInterviews, for the activity calendar.

## Install (Ubuntu: copy and paste)

Open a terminal (Ctrl+Alt+T) and paste one block at a time.

**1. System packages:** compiler, git, the sandbox the judge uses, and the Python modules LeetCode Submit needs.

```bash
sudo apt update
sudo apt install -y git curl build-essential python3 python3-secretstorage python3-cryptography bubblewrap
```

Optional: `sudo apt install -y openjdk-21-jdk` to solve in Java, and `sudo apt install -y gdb` to debug C++ step by step.

**2. Node.js 20** (through nvm):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 20
nvm alias default 20
node -v   # should print v20.something
```

**3. A browser.** The app opens in its own window of Chrome, Chromium, Brave or Edge; skip this if you have one.
LeetCode Submit reads your LeetCode login from Brave or Chrome. Brave: [brave.com/linux](https://brave.com/linux/).
Google Chrome:

```bash
wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo apt install -y ./google-chrome-stable_current_amd64.deb
```

**4. One coding agent.** Pick one, install it, then run it once in a terminal to sign in (OpenCode: nothing to sign in to).

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash   # Antigravity CLI, the default. Then run: agy
```

```bash
npm install -g @anthropic-ai/claude-code   # Claude Code. Then run: claude   (sign in, then type /exit)
```

```bash
npm install -g @openai/codex               # Codex. Then run: codex
```

```bash
npm install -g @google/gemini-cli          # Gemini CLI (paid API key or company licence). Then run: gemini
```

```bash
curl -fsSL https://opencode.ai/v2/install | bash   # OpenCode 2, free models without an account
```

**5. DSA Gym:**

```bash
git clone https://github.com/justutsav/dsa-gym-starter.git ~/dsa-gym
cd ~/dsa-gym/app
npm install
npm run build
npm run install-launcher   # creates ~/dsa-gym/gym (your data) and adds "DSA Gym" to the app grid
```

Run `npm run install-launcher` again after changing your Node version (nvm): the launcher uses the
absolute paths stored in `gym/config.json`.

## Install on Windows (through WSL 2)

On Windows the app runs inside WSL 2, Microsoft's built-in Linux: the app, the judge and the coach run in Ubuntu, and
the app's window opens on your Windows desktop like any other window. Needs Windows 11, or Windows 10 version 21H2 or
newer. Not tested on a Windows PC yet: if a step breaks, open an issue.

**1.** Open **PowerShell as administrator** (Start, type "PowerShell", right-click it, "Run as administrator"):

```powershell
wsl --install -d Ubuntu-22.04
```

Restart the PC when it asks. After the restart an Ubuntu window opens and asks for a new user name and password
(they are for Ubuntu only).

**2.** Still in PowerShell, make sure WSL is current (this brings the part that shows Linux windows on Windows):

```powershell
wsl --update
```

**3.** Open **Ubuntu** from the Start menu and run the Linux steps above, **1 to 5**, exactly as written. In step 3,
install Google Chrome there with the two commands shown: that Chrome is the app's window, and it is where you sign
in to leetcode.com for Submit.

**4.** Start the app from the Ubuntu window:

```bash
~/dsa-gym/app/launcher/gym-launch
```

Your files live inside Ubuntu. In File Explorer they are under `\\wsl$\Ubuntu-22.04\home\<your Ubuntu user>\dsa-gym`.

## Install on macOS

Tested on GitHub's macOS 15 machines (Apple Silicon), not on a personal Mac yet: if a step breaks, open an issue. Open
Terminal (Cmd+Space, type "Terminal") and paste one block at a time.

**1. Apple's command line tools** (compiler, git, python3). A window asks to install them:

```bash
xcode-select --install
```

**2. Homebrew and GCC.** The judge compiles with GCC, as on Linux: with Apple's own compiler `cin` stays slow even after
`ios::sync_with_stdio(false)`, so time limits would not mean the same.

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Run the commands Homebrew prints under "Next steps" (they add `brew` to your PATH), then:

```bash
brew install gcc
```

Optional: `brew install --cask temurin` to solve in Java (written for the Mac, not tested on one yet).

**3. Node.js 20** (through nvm):

```bash
touch ~/.zshrc
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 20
nvm alias default 20
node -v   # should print v20.something
```

**4. A browser.** Google Chrome, Brave, Edge or Chromium, in Applications. LeetCode Submit reads your LeetCode login
from Brave or Chrome.

**5. One coding agent, then DSA Gym:** steps 4 and 5 of the Ubuntu install, as written. `npm run install-launcher` puts
**DSA Gym** in `~/Applications`.

On a Mac:
- The judge has no memory limit (macOS cannot set one), and its sandbox is Apple's `sandbox-exec`.
- LeetCode Submit asks for your Mac password, to read the key your browser keeps logins under ("Chrome Safe Storage").
  "Allow" asks again next time; "Always Allow" stops asking, for any program that asks the same way.
- The Dock shows Chrome's icon for the app's window.
- `brew upgrade gcc` needs nothing else: the judge finds the newest `g++` each time the app starts.

## Start the app

Click **DSA Gym** in the app grid (press the Super key and type "DSA Gym"), or run `~/dsa-gym/app/launcher/gym-launch`.
On a Mac, open it with Spotlight (Cmd+Space, type "DSA Gym") or Launchpad.
The first start builds the three seed problems (under a minute).

The first time, the coach's agent asks if it may trust the `gym/` folder, and only its terminal shows that question.
Press **Open the terminal** in the chat and answer it (Claude Code: Down, then Enter), then switch back to **Chat** at the
bottom of the pane. The Hint, Review and New problem buttons work after that.

## First start

Five short steps, each of which you can skip: your name; the language you code in, C++ or Java (new problems open in
it); your handles on Codeforces, LeetCode, CodeChef, HackerRank and
SmartInterviews (leave one empty and it is not linked); which agent is your coach (Antigravity CLI, Claude Code, Codex,
Gemini CLI, OpenCode, or a command of your own, and optionally an API key, below); and extras: a QR code for the phone app and two browser
extensions. Change any of it later in Settings, "Profile, handles and agent". Your data stays in `~/dsa-gym/gym` on your
laptop.

## OpenRouter (optional)

With an [OpenRouter](https://openrouter.ai) key, Claude Code and Codex in the coach pane run on OpenRouter, billed to
that key, so you do not need a Claude or ChatGPT subscription. OpenCode does too when its Model field names a model as
`openrouter/...`. Antigravity CLI and Gemini CLI cannot use it.

1. Make a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) (it starts with `sk-or-`). Give it a
   credit limit there.
2. Paste it under **API key** on the setup screen, or later in Settings, "Profile, handles and agent".
3. Optional: a model, such as `~anthropic/claude-sonnet-latest` or `openai/gpt-5`. Blank means the agent's default.

How the key is kept: in `~/.config/dsa-gym/openrouter.key`, a file only your user can read (mode 600), outside the
gym folder and the app folder, so no backup commit or update touches it. The app never shows it again (only its last
four characters), never logs it, and gives it only to the coach's agent, in its environment. The trash button in
Settings deletes it. If Claude Code was signed in to a Claude account before, run `/logout` once in the coach pane so
the key is used.

## Claude API key (optional)

An Anthropic key (`sk-ant-`) goes in the same field and is kept the same way. The coach is then billed to that key, with the
model and effort you pick; your Claude tabs stay on your own plan. The button under the chat switches between key and plan.

## Phone app (optional)

A notification 1 hour before each coding contest and an alarm 15 minutes before it (Codeforces, LeetCode, CodeChef,
HackerRank). It reads the public contest lists by itself; the laptop can be off. The button at the top right opens
Options: the notification and the alarm each have their own switch and time, and there are snooze, how long it rings,
a list of the day's contests each morning (on, at 8:00), the platforms, and "Rated only".

### On Android

1. Scan the QR code on the app's setup screen (also in Settings, "Phone") with the phone's
   camera, or open [github.com/justutsav/dsa-gym-starter/releases/latest](https://github.com/justutsav/dsa-gym-starter/releases/latest).
2. Under **Assets**, tap `dsa-gym-<version>.apk` to download it, then open the download.
3. Android asks to let your browser install apps: allow it, go back and tap **Install**. If Play Protect warns about
   an unknown app, choose to install anyway (it is built from this repository, not from the Play Store).
4. Open **DSA Gym** and allow notifications and alarms when it asks.

### On an iPhone

Apple installs no app from a link outside its store, so this takes a Mac or Windows computer and your own Apple ID.

1. On the computer, download the newest `.ipa` in [Releases](https://github.com/justutsav/dsa-gym-starter/releases) (today
   [version 0.1.9](https://github.com/justutsav/dsa-gym-starter/releases/tag/v0.1.9)), and install [Sideloadly](https://sideloadly.io).
   On Windows it also needs Apple's own iTunes and iCloud, not the Microsoft Store ones: [get both here](https://sideloadly.io/#download).
2. Connect the iPhone, open the `.ipa` in Sideloadly and sign it with your Apple ID.
3. On the iPhone, trust your Apple ID in Settings, General, VPN & Device Management, and turn on Developer Mode in
   Settings, Privacy & Security.
4. Open **DSA Gym** and allow alarms and notifications.

With a free Apple ID the app runs for 7 days; then repeat step 2. On iOS 26 it sets real alarms with Snooze and Stop
(the Snooze button has not been tried on a real iPhone yet; if it does nothing, use Stop).
On iOS 16 to 18 it sends a normal notification, which Silent mode mutes.

## Updates

When a new version is out, the app shows a card. Install moves this folder to the new release (`git` fast-forward,
then a build) and the app restarts on its own. A folder with your own changes is left alone: update it by hand.

The phone app tells you too. On Android, **Update now** opens the new `.apk` in your browser: install it as in step 3 of
[On Android](#on-android). An iPhone opens the release page. (Version 0.1.7 installed its updates itself; Play Protect
blocked it for that, so 0.1.8 went back to the browser.)

## C++ or Java

Choose the language beside the file name in the editor: `main.cpp` or `Main.java`. Run, Submit and the hidden tests work
the same for both. In Java, your code must declare `public class Main`; on a LeetCode problem it is LeetCode's
`class Solution`, as in C++.

**Debug** stops at your breakpoints and shows your variables, with gdb for C++ and jdb (part of the JDK) for Java. It works
on Linux and on Windows through WSL, not on a Mac.

## LeetCode problems

`gym add-leetcode <number, slug or link>` (the coach runs it for you) puts a LeetCode problem in Problems with its
statement and LeetCode's `class Solution` template, in C++ and in Java (pick the language beside the file name). Run
judges the examples on your laptop and shows your `cout` or `System.out` lines.
Custom input also gets LeetCode's expected answer, and Submit sends the code to LeetCode; both use the login of your
Brave or Chrome (sign in to leetcode.com there first; on Windows, the Chrome inside Ubuntu). Your `cout` and `System.out` lines are switched off when it is sent.
Problems with trees, linked lists or graphs: Submit works, Run on the laptop is not built yet.

## Problems from Codeforces, CodeChef, AtCoder and other sites

Add the [Competitive Companion](https://github.com/jmerle/competitive-companion) extension to your browser (links and
steps are in Settings, Extensions). Open a problem page and press its green **+**: the problem arrives in the gym with
its limits and sample tests, ready to Run. The gym has no hidden tests for it, so a pass is not a verdict and it is not
scored: submit on the site. It works beside CPH in VS Code, nothing to set. Only programs on your computer can reach this,
and a switch in the same place turns it off.

## The coach

The coach is the agent you picked, running in `gym/` and following `gym/CLAUDE.md`. On the first session it asks
your name, your level and the language you want explanations in, then starts `gym/learnings.md`,
its notebook about you.

It runs in the pane on the right of the app, as a chat. **Chat | Terminal** at the bottom of the pane switches between the
chat and the agent's own terminal: one conversation, two views (a command of your own has the
terminal only). Pick another agent during the day and today's chat stays: the new coach is told how it ended.
Paste or drop images into the chat (Claude Code and Codex). To talk to it from a terminal of your own, open your agent in `gym/`, for Claude Code:

```bash
cd ~/dsa-gym/gym && claude
```

## Using it

- **Run** (Ctrl+Enter) compiles and runs the samples, plus the custom input box if it has text.
- **Submit** (Ctrl+Shift+Enter) runs every test. Hidden tests stay hidden; "Show failing test"
  reveals the first one and costs 5 points.
- **Solution** unlocks on Accepted, or with "Give up and view" (the problem then counts as studied).
- **Approach**: nudges that open one at a time (the first one opened before solving costs 5 points, once).
- **Coach**: chat with it, or use Hint, Review and New problem. It never
  edits your code: a permission rule blocks writes to `workspace/`. Asked for corrected code,
  it changes only the wrong lines of yours; a faster way goes to the Advice tab. Problems you bring from outside
  the app are coached the same way and never touch a score.
- **Notes**: one markdown file per topic in `gym/notes/`, headings are the branches. The coach edits
  them when you ask.
- **Dashboard**: progress map, activity calendar, the day's SmartInterviews problems as links you can copy, topic by level,
  mistakes by week, score sheet.
  `gym stats` prints the same numbers.
- **Learnings**: `gym/learnings.md`, kept by the coach.
- **Weekly**: ask the coach to plan your week, and seven days show as a trail of videos, problems and contests; the videos
  play in the app. Below it, from Friday 18:00, a revision set of five problems on what you have practised (made by itself
  with Claude Code as the coach; the switch turns it off).
- **Code**: your own C++ and Java files in folders, with an input box and Run. No problem, no score.
- **Contests**: the next contests of four platforms, with a "Rated only" filter.
- **Visuals**: the coach draws what it explains: arrays with their pointers, trees, graphs, linked lists, grids, bits, a
  roadmap of your plan, and walk-throughs you step with the arrow keys. Ask in the chat, or press My code, The idea or
  My roadmap in the Visuals tab. Pin a drawing to keep it on top; Remove has an Undo. Your saved C++ code plays there
  line by line, with what each line did (Linux, needs `gdb`).
- Shortcuts: Alt+1 to Alt+8 switch views, Ctrl+1 to Ctrl+8 the tabs of the coach's pane, Ctrl+N new problem, Ctrl+H hint,
  Ctrl+, settings (all of them are in Settings, Shortcuts).

Score = max(30, 100 − 10 × wrong − hint − 5 × reveals), fixed at the first Accepted.
Hint cost is 0, 5, 15 or 30 for the highest hint level used.

## Settings: `gym/config.json`

| Key | Meaning |
|---|---|
| `port` | Local port (default 4517) |
| `coachReviews` | Ask the coach to review each Submit |
| `greetOnLaunch` | Coach greets you on the first launch of the day |
| `rememberChats` | Coach continues its last conversation (`claude --continue`). Restart gives a fresh chat |
| `model` | Model for the coach, passed as `--model`. `null` uses your account's default |
| `coachArgs` | Extra arguments for `claude`. The default keeps your global Claude Code hooks, skills, CLAUDE.md and MCP servers out of the coach |
| `useApiKeyFromEnv` | `false` (default) removes `ANTHROPIC_API_KEY` from the coach so your subscription login is used |
| `scoring` | The constants behind score and mastery |

Close the window and open the app again after editing it.

## Back up and reset

Everything personal is in `~/dsa-gym/gym/`. Each server start makes one local git commit of `gym/` if
anything changed. It never pushes.

- One problem: delete `gym/workspace/<id>/` to get the starter code back.
- Everything: move `gym/` away and run `npm run install-launcher` again for a fresh one.

## Without Claude

The judge never depends on Claude. With no internet or no usage left, every problem on disk still
runs and submits.

## Changing the app

Use a separate Claude Code session started in `~/dsa-gym` (not in `gym/`, which is the coach).

```bash
npm run build   # server + client (an open app picks the new build up by itself)
npm test        # judge, CLI, server, coach (with a stub), launcher; uses a throwaway gym folder
```

The design system is `app/design/DESIGN.md`.
