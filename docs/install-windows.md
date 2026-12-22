[DSA Gym](../README.md) › Install on Windows

# Install on Windows

The app runs inside **WSL 2**, Microsoft's built-in Linux. The app, the judge and the coach run in Ubuntu, and the app's window
opens on your Windows desktop like any other window.

You need Windows 11, or Windows 10 version 21H2 or newer, internet, and about 2 GB of free disk for the app.

> [!WARNING]
> Not tested on a Windows PC yet. If a step breaks, please [open an issue](https://github.com/justutsav/dsa-gym-starter/issues).

## 1. Install Ubuntu

Open **PowerShell as administrator**: Start, type "PowerShell", right-click it, "Run as administrator".

```powershell
wsl --install -d Ubuntu-22.04
```

Restart the PC when it asks. After the restart an Ubuntu window opens and asks for a new user name and password. They are for
Ubuntu only.

## 2. Update WSL

Still in PowerShell. This brings the part that shows Linux windows on Windows.

```powershell
wsl --update
```

## 3. Install DSA Gym inside Ubuntu

Open **Ubuntu** from the Start menu and follow [Install on Linux](install-linux.md), **steps 1 to 5**, exactly as written.

In its step 3, do install Google Chrome with the two commands shown, even if Windows has a browser. That Chrome is the app's
window, and it is where you sign in to leetcode.com for Submit.

## 4. Start it

From the Ubuntu window:

```bash
~/dsa-gym/app/launcher/gym-launch
```

**Next: [the first start](first-start.md)**, about five short questions.

> [!NOTE]
> Your files live inside Ubuntu. In File Explorer they are under
> `\\wsl$\Ubuntu-22.04\home\<your Ubuntu user>\dsa-gym`.
