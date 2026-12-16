# Dibs

A watch-later shelf for YouTube. Drag links in, browse them like a streaming service, watch on your phone.

## Put it online (needed once)
Installing to a phone, the offline app shell and the copy button all need https.
- Easiest: go to https://app.netlify.com/drop and drag this whole folder onto the page. You get a link.
- Or push the folder to GitHub and turn on GitHub Pages.
- Local testing only: `python3 -m http.server 8000` then open http://localhost:8000

## Install on your phone
- iPhone: open the link in Safari, tap Share, then Add to Home Screen. Open Dibs from the Home Screen from then on.
- Android: open in Chrome, tap Install. You can then share videos straight from the YouTube app to Dibs.

## Adding videos
- Drag a thumbnail or link onto the page.
- Paste a link anywhere on the page.
- Phone: paste into the bar at the top.

## Playlists and creators
- Hold a video (mouse: press and move; phone: press and hold for a moment) and drag it. A tray of your playlists slides up. Drop it on one, or on New playlist.
- Inside a playlist, drag a video onto another to reorder it, or onto "Take out of this playlist".
- No dragging? Open a video and tap the playlist chips under its buttons.
- Sort by Creator A to Z groups everything under each creator. Tap a creator in the Creators row to see only theirs.

## The font
Dibs is set in Cooper BT Medium, but that font is licensed so it isn't included. If it is installed on your device it is used. To use it everywhere, put your copy at `fonts/CooperBT-Medium.woff2` (convert your .ttf/.otf to woff2 first). Until then a rounded serif stands in.

## Offline
Dibs does not download videos. Download them in the YouTube app (needs Premium), then open the video in Dibs and tick "Downloaded". It shows up under Offline. Dibs itself, its fonts and thumbnails work without a connection.

## Moving your list
The list lives on each device. Use "Send list" to copy a link, open the installed app on the other device and paste it into the top bar. Playlists travel with it. You can also download and restore a backup file.
