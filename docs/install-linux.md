[DSA Gym](../README.md) › Install on Linux

# Install on Linux

Built and tested on Ubuntu 22.04, 64-bit (Intel/AMD). Other Linux systems with the same tools should work but are not
tested. You need internet and about 2 GB of free disk.

Open a terminal (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>T</kbd>) and paste one block at a time.

## 1. System packages

The compiler, git, the sandbox the judge uses, and the Python modules that Submit to LeetCode needs.

```bash
sudo apt update
sudo apt install -y git curl build-essential python3 python3-secretstorage python3-cryptography bubblewrap
```

Optional, add them now or later:

```bash
sudo apt install -y openjdk-21-jdk   # to solve in Java
sudo apt install -y gdb              # to debug C++ step by step, and to play your code line by line
```

## 2. Node.js 20

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 20
nvm alias default 20
node -v   # should print v20.something
```

## 3. A browser

The app opens in its own window of Chrome, Chromium, Brave or Edge. **Skip this step if you have one.** Submit to LeetCode
reads your LeetCode login from Brave or Chrome.

```bash
wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo apt install -y ./google-chrome-stable_current_amd64.deb
```

Brave instead: [brave.com/linux](https://brave.com/linux/).

## 4. One coding agent, your coach

Pick **one**. Install it, then run it once in the terminal to sign in. Not sure which? [Compare them](coach.md#which-agent).

| Agent | Install | Then run once |
|---|---|---|
| **Antigravity CLI**, the default | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy` |
| **Claude Code** | `npm install -g @anthropic-ai/claude-code` | `claude`, sign in, type `/exit` |
| **Codex** | `npm install -g @openai/codex` | `codex` |
| **OpenCode 2**, free models without an account | `curl -fsSL https://opencode.ai/v2/install \| bash` | nothing to sign in to |
| **Gemini CLI**, paid API key or company licence | `npm install -g @google/gemini-cli` | `gemini` |

## 5. DSA Gym

```bash
git clone https://github.com/justutsav/dsa-gym-starter.git ~/dsa-gym
cd ~/dsa-gym/app
npm install
npm run build
npm run install-launcher   # creates ~/dsa-gym/gym (your data) and adds "DSA Gym" to the app grid
```

Press the <kbd>Super</kbd> key, type **DSA Gym**, open it.

**Next: [the first start](first-start.md)**, about five short questions.

> [!NOTE]
> Changed your Node version later? Run `npm run install-launcher` again: the launcher uses the absolute paths stored in
> `gym/config.json`.
