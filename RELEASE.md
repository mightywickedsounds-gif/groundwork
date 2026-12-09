# Getting Gridlock onto Steam

The plan: sell the full game on Steam (PC and Mac, a one-time price), with a free web demo that sends players to the Steam page. This file lists everything that has to happen, who does it, and in what order. Tick things off as they're done.

**Who does what.** Anything marked **(owner)** needs you: payments, your ID, bank and tax details, and signing agreements. Everything else can be done in these rounds.

## 1. Before anything else

- [x] **Nothing loads from other websites.** The 3D engine (three.js) used to come from a public code site. It's now packed inside the game (`lib/three/`), which Steam and offline play need. (Round 30)
- [x] **First-play tutorial.** A new player is walked through moving the map, collecting a coin, upgrading a shop, drawing a road and opening a business. (Round 30)
- [x] **(owner) Decided: the repository goes private before launch.** The full game shouldn't stay free next to a paid copy. As of round 30 nobody has forked (copied) it, so going private does cut off the free version. Anyone who simply saved the files still has them, though, so the sooner the better once the demo exists.
  - [ ] When: once the demo build is ready (section 4), and before the Steam "Coming soon" page goes up.
  - [ ] **(owner)** In the repository's Settings on GitHub: Danger zone, "Change visibility", Private. Claude keeps working on it as before.
  - [ ] The free demo then lives on **itch.io** (free hosting for web games) and as a Steam demo. The GitHub Pages address stops working on a private repository unless you pay for GitHub Pro (about $4 a month), so the itch.io page becomes the link to share.
- [ ] **(owner) Check the name.** The game is now called **Gridlock** (round 30). It's a common word, so other games have probably used it, and a plain word is hard to find in search. Search Steam, the app stores and a trademark search (the US trademark office's website) for "Gridlock" before the store page goes up. If it's taken, a short add-on keeps the name (for example "Gridlock: Hill Country" or "Gridlock Town"). Changing it after launch loses search traffic.

## 2. Steam account and paperwork (owner)

- [ ] Sign up at partner.steamgames.com (Steamworks), sign the distribution agreement.
- [ ] Bank details, tax interview (US: a W-9 form), identity check.
- [ ] Pay the Steam Direct fee: **$100** for this game. Steam pays it back once the game has sold $1,000.
- [ ] Steam makes you wait **30 days** after paying before you can release, and the store page has to be up as "Coming soon" for at least **2 weeks** before release. Start this early: the waiting can run alongside the work below.
- [ ] Optional: a small business (an LLC) for the income. Not needed to start. Ask an accountant if you're unsure.

## 3. Turning the web game into a desktop game

- [x] **Desktop app version** (Electron: the same game inside its own window, with the same browser engine on every computer, so the graphics behave the same on PC and Mac). Windows, Mac (Apple Silicon + Intel) and Linux/Steam Deck builds, made by GitHub's "Desktop builds" action. Steps in `tools/package/README.md`. (Round 32)
- [x] **Installable web game that plays offline** (icon, home screen / desktop install, every file kept for offline play). (Round 32)
- [ ] **(owner) Signing:** an Apple Developer account ($99/year) so Macs open the app when downloaded from a website, and optionally a Windows code signing certificate. See `tools/package/README.md`.
- [ ] **Saves as files** instead of browser storage, so **Steam Cloud** can carry a city between computers.
- [ ] **Steam achievements** from the goals (collect, first road, police station, 200 people, and so on), using the Steamworks connection for Electron (`steamworks.js`).
- [ ] **Desktop settings:** ~~full screen / window switch~~ (F11 or Alt+Enter, round 32), quit button, pause when the window loses focus.
- [ ] **Check on real computers:** a mid-range Windows laptop and a Mac (frame rate, fan noise, no crashes in a 2-hour session).

## 4. The free demo

- [ ] Decide the limit. Suggested: the starting town and the first day or two (the first goals), then a "Get the full game on Steam" sign with a wishlist link. Buying land, overpasses and the bigger buildings come with the full game.
- [ ] Same demo on the web (itch.io and/or the GitHub site) and as a Steam demo (Steam demos get their own page and help a lot in **Steam Next Fest**, a free week-long demo festival held three times a year).

## 5. Store page (needs to look great: it's what sells the game)

- [ ] **Trailer**, 30 to 60 seconds: start with the best shot (a busy junction at sunset), show building a road and the traffic reacting, then the town growing. No logo intro.
- [ ] **Screenshots**, at least 5, at 1920 x 1080. Real gameplay with the screen signs showing.
- [ ] **Capsule images** (the boxes Steam shows in lists), in Steam's sizes: header 920 x 430, small 462 x 174, main 1232 x 706, vertical 748 x 896, library 600 x 900, library hero 3840 x 1240, logo.
- [ ] **Description:** a short line ("Build the roads. Keep a Texas town moving.") and a few short paragraphs. Tags: City Builder, Simulation, Traffic, Relaxing, Building, Strategy, Singleplayer.
- [ ] **System requirements** (from the real-computer checks).
- [ ] **Content survey** (Steam's age-rating questions). Gridlock has police chases and crashes but nothing graphic.
- [ ] **Privacy policy:** the game collects nothing, which keeps this short.

## 6. Making it worth paying for

What players will judge in reviews:
- [x] **Milestone ladder:** ten unlocks (traffic lights up to a stadium) as the town grows, the next one shown on the screen. Paced for about 5 minutes to the first and 3 hours to the tenth. (Round 40)
- [x] **Town events:** football, grand openings, road work, a light out, cattle on the highway and a parade, each called an hour ahead with a bonus for keeping gridlock under a line. (Round 44)
- [ ] **The first hour** must be clear and rewarding: always a next goal, and enough coins coming in to act on it. Needs real play-testers (friends and family, then a small group from itch.io or Reddit).
- [x] **Something to aim for after hour 3:** six challenges with stars and best scores (Round 45). Star lines need play-testing.
- [x] **No crashes or lost saves.** A backup of each save is kept when it loads; a damaged save loads the backup (Round 45).
- [ ] **Bug reports:** a simple way for players to send feedback (an email address or a Discord server).

## 7. Price and launch

- Suggested price: **$9.99 to $14.99**. Steam keeps 30 %.
- Build a wishlist count before launch: post short clips (traffic jams, police chases, the town at night) on Reddit (r/CityBuilders, r/IndieGaming), TikTok and YouTube Shorts. Steam shows new games to people who wishlisted them.
- Launch at full price with a launch discount of 10-15 % for the first week.

## Honest expectations

Most games on Steam sell fewer than 1,000 copies. The ones that do well in this genre have a trailer that looks great in 10 seconds and thousands of wishlists before launch. Gridlock's strengths are the living town (everyone has a name and somewhere to be), the realistic look, and the police and crash stories. Those should lead every screenshot and clip.

## Order of work (suggested rounds)

1. Release basics: packed engine, tutorial, this checklist. **(Round 30, done)**
2. Play-test and balance the first hours; save backup.
3. Desktop app version (Electron) with file saves, full screen, achievements. **(Round 32: the app, full screen and offline web play done; file saves and achievements next)**
4. Demo build and the "get the full game" sign.
5. Store art: screenshots, capsules, trailer shots.
6. Steam setup, Coming Soon page, wishlists, Next Fest demo, launch.
