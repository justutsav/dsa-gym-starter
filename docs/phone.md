[DSA Gym](../README.md) › Contest alarms on your phone

# Contest alarms on your phone

Optional. A notification 1 hour before each coding contest and an alarm 15 minutes before it, for Codeforces, LeetCode, CodeChef and
HackerRank. The phone reads the public contest lists by itself, so the laptop can be off.

- [Android](#android), 8.1 or newer
- [iPhone](#iphone), iOS 16 or newer, needs a Mac or Windows computer once
- [Options](#options)
- [Updates](#updates)

## Android

1. Open the [newest release](https://github.com/justutsav/dsa-gym-starter/releases/latest) on the phone, or scan the QR code in the
   app (setup screen, or **Settings**, "Phone").
2. Under **Assets**, tap `dsa-gym-<version>.apk`, then open the download.
3. Android asks to let your browser install apps: allow it, go back and tap **Install**.
4. Open **DSA Gym** and allow notifications and alarms when it asks.

If Play Protect warns about an unknown app, choose to install anyway. It is built from this repository, not from the Play Store.

## iPhone

Apple installs no app from a link outside its store, so this takes a Mac or Windows computer and your own Apple ID.

1. On the computer, download the newest `.ipa`: today it is in
   [version 0.1.9](https://github.com/justutsav/dsa-gym-starter/releases/tag/v0.1.9).
2. Install [Sideloadly](https://sideloadly.io). On Windows it also needs Apple's own iTunes and iCloud, not the Microsoft Store
   ones: [get both here](https://sideloadly.io/#download).
3. Connect the iPhone, open the `.ipa` in Sideloadly and sign it with your Apple ID.
4. On the iPhone, trust your Apple ID in Settings, General, VPN & Device Management. Turn on Developer Mode in Settings, Privacy &
   Security.
5. Open **DSA Gym** and allow alarms and notifications.

Good to know:

- With a free Apple ID the app runs for **7 days**. Then repeat step 3.
- On **iOS 26** it sets real alarms with Snooze and Stop. The Snooze button has not been tried on a real iPhone yet: if it does
  nothing, use Stop.
- On **iOS 16 to 18** it sends a normal notification, which Silent mode mutes.
- Tested on a simulator, not on a personal iPhone yet.

## Options

The button at the top right opens them:

- the notification and the alarm, each with its own switch and time
- snooze, and how long it rings
- a list of the day's contests each morning (on, at 8:00)
- the platforms, and "Rated only"

## Updates

The app tells you when a new version is out.

- **Android**: **Update now** opens the new `.apk` in your browser. Install it as in [Android](#android), step 3.
- **iPhone**: it opens the release page.

Version 0.1.7 installed its updates itself. Play Protect blocked it for that, so 0.1.8 went back to the browser.
