# Gridlock desktop app

This folder turns the web game into a program for Windows, Mac and Linux (Steam Deck is Linux). It uses **Electron**: the game runs in its own window, with the same browser engine built in on every computer. That means the graphics look and behave the same on PC and Mac, which a Mac's built-in Safari engine can't promise. Electron also has a ready-made Steam connection for achievements and Steam Cloud later (`steamworks.js`).

Nothing here changes the game itself. The app shows exactly the files the website serves.

## What's in here

| File | What it does |
| --- | --- |
| `main.js` | The app: opens the window, serves the game files from inside the app, F11 or Alt+Enter for full screen (remembered). |
| `package.json` | The app's name and version, and the build settings. |
| `prepare.cjs` | Copies the game into `game/` before each build (done for you). |
| `icon.svg`, `icons.cjs`, `build/icon.png` | The icon (yellow crossroads sign). `node icons.cjs` redraws every icon size from `icon.svg`. |
| `smoke.cjs` | A quick check: starts the app twice, plays, saves, and finds the save again. |

## The easy way: let GitHub build it

You don't need to install anything. GitHub has Windows, Mac and Linux computers that build it for free:

1. On the repository's GitHub page, open the **Actions** tab.
2. Click **Desktop builds** on the left, then **Run workflow**, then the green **Run workflow** button.
3. Wait about 10 minutes until all three show a green tick.
4. Open the run. At the bottom, under **Artifacts**, download:
   - **Gridlock-win**: a zip holding `Gridlock-<version>-win-x64.zip`. Unzip it and double-click `Gridlock.exe`.
   - **Gridlock-mac**: holds `Gridlock-<version>-mac-universal.zip` with `Gridlock.app` (runs on both Apple Silicon and older Intel Macs).
   - **Gridlock-linux**: `Gridlock-<version>-linux-x64.tar.gz` (for Linux and Steam Deck).

GitHub wraps each download in one more zip, so unzip twice.

Note: if the repository is made private (planned before launch), Actions still works. Private repositories get 2,000 free build minutes a month, and a Mac minute counts as 10, so a full build uses about 150.

## Building on your own computer (optional)

1. Install **Node.js** (the "LTS" version from nodejs.org).
2. Open a terminal in this folder (`tools/package`).
3. Type `npm install` once (downloads Electron, about 150 MB).
4. `npm start` opens the game as an app, to try it.
5. To build: `npm run dist:win` on Windows, `npm run dist:mac` on a Mac. The result lands in `dist/`.

A Windows computer can only build the Windows version properly, and a Mac the Mac version. That's why the GitHub way is easier.

## Putting it on itch.io

1. Make an account at itch.io, then **Upload new project**.
2. Kind of project: **Downloadable** (for the desktop builds). Upload the Windows zip, the Mac zip and the Linux file, and tick the matching system under each.
3. For the web demo later: a separate project of kind **HTML**, with a zip of the website files (`index.html` and the rest; leave out `tools/` and `tests/`). Set the size to 1280 x 720 and tick "Fullscreen button".
4. Pricing: "No payments" for a demo, or set a price.

## Putting it on Steam

Steam doesn't take zips: you give it the unzipped folders through Steam's upload tool (**SteamPipe**). Once your Steamworks account is set up (see `RELEASE.md`):

1. In Steamworks, under your app: **Installation**, **General**: add a launch option for each system:
   - Windows: `Gridlock.exe`
   - Mac: `Gridlock.app`
   - Linux: `gridlock`
2. Download the **Steamworks SDK** from partner.steamgames.com. It contains `tools/ContentBuilder`, which uploads builds.
3. Unzip each build into its own folder under `ContentBuilder/content/` (`windows/`, `mac/`, `linux/`), make one "depot" per system in Steamworks, and run the upload script that comes with it. Steam's documentation page "Uploading to Steam" walks through it with pictures; it's a one-time setup, then each update is one command.
4. In Steamworks, set the new build live on the default branch (or a hidden beta branch first, to test).

## Before selling: signing (owner, costs money)

Without a "signature", Windows and Mac warn people about an unknown app when it's downloaded from a website:

- **Windows**: a blue "Windows protected your PC" box. Players click "More info", then "Run anyway". A code signing certificate removes it (roughly $100-300 a year). Through **Steam** this matters much less: Steam installs games without the warning.
- **Mac**: downloaded from a website, an unsigned app is refused ("can't be opened" or "damaged"). Players can right-click, Open, but many won't. The fix is an **Apple Developer** account ($99 a year): the build is then signed and "notarized" (checked by Apple). Steam's own downloads don't trigger the block, but Apple and Steam both recommend notarizing.

When you have either, Claude can add the signing to the GitHub build (the certificate goes into the repository's secret settings, never into files).

## Saves

The app keeps its own saves, separate from the browser's. To move a town between the web version and the app, use **Export** on the town card and **Import** on the other side. Saves as real files (so Steam Cloud can carry them between computers) come in a later round.

## Updating the app

Each build takes the game as it is in the repository at that moment, so after any change just run the build again. Raise `"version"` in `package.json` for each release you upload (for example 0.1.0, 0.2.0 ... 1.0.0 for launch), so players and Steam can tell builds apart.
