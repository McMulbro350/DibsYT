# Dibs

A watch-later list for YouTube. Paste or drag in links, pick up where you left off, and add videos straight from YouTube with the companion Chrome extension.

Dibs does not download videos. It can't, and YouTube's terms don't allow it. For offline viewing, download the video in the YouTube app (needs YouTube Premium), tick **Downloaded** in Dibs, and use **Open in YouTube** to play it from the app.

## Put it online (Vercel)

1. Keep `index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, `icons/` and the `api/` folder together at the root of your GitHub repo. `api/` must sit next to `index.html`.
2. In Vercel, open your project, go to **Storage**, and add an **Upstash Redis** database. Connect it to the project. This is what lets your phone and the extension share one list.
3. Redeploy so the new environment variables are picked up.

## Sync your devices

1. Open Dibs, tap the three dots, and turn on **Sync**. You get a secret code. Anyone with the code can see your list, so keep it private.
2. On your phone, open Dibs, tap the dots, and paste the code under **Join**.
3. Paste the same code into the extension settings (below).

## Install the extension

1. Unzip `dibs-extension.zip`.
2. In Chrome open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked**, and pick the folder.
3. The settings page opens. Paste your sync code and press Test.

On YouTube a small **+** appears when you hover a thumbnail. On a video page, a "Watch later" tab slides in from the right edge after about 12 seconds of real watching and tucks away again. Saved videos remember where you stopped and resume from there in Dibs.

## The 3-day rule

Every video is removed 3 days after you add it. Two things keep a video:

- It has the **Downloaded** status (open the video, tap More, tick it).
- It is in a playlist.

Videos about to clear show a red **Last day** tag. Turn the rule off in the menu under **Auto-clear**. Videos you saved before this version got a fresh 3 days.

## Look and font

Daylight palette with hard-shadow buttons. The display font is Cooper if it is installed on the device, otherwise Fraunces. Cooper BT is licensed, so to use it everywhere, put your copy at `fonts/CooperBT.woff2`.
