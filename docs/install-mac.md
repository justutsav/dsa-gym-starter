[DSA Gym](../README.md) › Install on a Mac

# Install on a Mac

For Macs with Apple Silicon (M1 or newer). Intel Macs are not tested. You need internet and about 2 GB of free disk.

> [!WARNING]
> Tested on GitHub's macOS 15 machines, not on a personal Mac yet, and the newest versions have not been tried on a Mac.
> If a step breaks, please [open an issue](https://github.com/justutsav/dsa-gym-starter/issues).

Open Terminal (<kbd>Cmd</kbd>+<kbd>Space</kbd>, type "Terminal") and paste one block at a time.

## 1. Apple's command line tools

The compiler, git and python3. A window asks to install them.

```bash
xcode-select --install
```

## 2. Homebrew and GCC

The judge compiles with GCC, as on Linux. With Apple's own compiler `cin` stays slow even after
`ios::sync_with_stdio(false)`, so time limits would not mean the same.

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Run the commands Homebrew prints under "Next steps" (they add `brew` to your PATH), then:

```bash
brew install gcc
```

Optional, to solve in Java (written for the Mac, not tested on one yet): `brew install --cask temurin`

## 3. Node.js 20

```bash
touch ~/.zshrc
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 20
nvm alias default 20
node -v   # should print v20.something
```

## 4. A browser

Google Chrome, Brave, Edge or Chromium, in Applications. Submit to LeetCode reads your LeetCode login from Brave or Chrome.

## 5. One coding agent, then DSA Gym

Follow [step 4](install-linux.md#4-one-coding-agent-your-coach) and [step 5](install-linux.md#5-dsa-gym) of the Linux guide, as
written. On a Mac, `npm run install-launcher` puts **DSA Gym** in `~/Applications`.

Open it with Spotlight (<kbd>Cmd</kbd>+<kbd>Space</kbd>, type "DSA Gym") or Launchpad.

**Next: [the first start](first-start.md)**, about five short questions.

## What is different on a Mac

- The judge has no memory limit (macOS cannot set one). Its sandbox is Apple's `sandbox-exec`.
- **Debug** and playing your code line by line work on Linux and on Windows, not on a Mac.
- Submit to LeetCode asks for your Mac password, to read the key your browser keeps logins under ("Chrome Safe Storage").
  "Allow" asks again next time. "Always Allow" stops asking, for any program that asks the same way.
- The Dock shows Chrome's icon for the app's window.
- `brew upgrade gcc` needs nothing else: the judge finds the newest `g++` each time the app starts.
