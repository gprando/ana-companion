# ⏰ Morning routine with the Poco

At your wake time the lamps fade in like a sunrise, the TV switches on showing the dashboard,
and your morning playlist starts on the Poco, which plays through the Bluetooth speaker.

```
06:10  Poco (dashboard open all night) starts the sunrise on the Govee lamps
06:10  SmartThings Routine switches the TV on → TV browser shows the dashboard
06:30  Spotify on the Poco plays the playlist, volume rising slowly, to the Bluetooth speaker
       Snooze 9 min / ⏹ Stop / Turn the routine off — on the Poco or any dashboard screen
```

## How it works

- The **⏰ button** under the clock opens the routine settings. Next to it, **⏻ On / Off**
  switches the whole routine on or off (it remembers your settings).
- Only one screen **runs** the routine: the Poco. On the TV, Boox and PC the ⏰ button only shows
  the routine and has a **⏹ Stop** button.
- While the routine runs, the Poco shows a banner with **😴 Snooze 9 min**, **⏹ Stop** and
  **Turn the routine off**.
- **Stop from any screen:** ⏹ Stop on the TV or Boox pauses Spotify. When the Poco sees the music
  was paused somewhere else (the TV, the Spotify app, the speaker's button), it ends the routine
  and stops the sunrise. The lamps stay as they are.
- The music plays through the **Spotify app on the Poco** (a Spotify Connect device), not the web
  page, so Chrome's autoplay block doesn't matter.

## 1. Set up the Poco (once)

1. **Charger and Wi-Fi:** keep the Poco plugged in on the TV stand. Settings › Battery › turn
   **Battery saver** off; Settings › Apps › Chrome and Spotify › Battery saver › **No restrictions**
   (Xiaomi kills background apps otherwise). Also turn on **Autostart** for Chrome, Spotify and
   MacroDroid (Settings › Apps › Permissions › Autostart).
2. **Bluetooth speaker:** pair it in Settings › Bluetooth. Most speakers reconnect by themselves when
   switched on. Leave the speaker on standby, or plug it in.
3. **Spotify app:** sign in, play any song once on the speaker, and lock the Spotify app in the
   recent-apps screen (long-press › 🔒) so MIUI/HyperOS doesn't close it.
4. **Dashboard:** in Chrome open `https://gprando.github.io/ana-companion/dashboard/setup.html`,
   move your settings with the QR code (see `phone-and-boox.md`), then **🎵 Connect Spotify**.
   Install it as an app (⋮ › Add to Home screen).
5. Open the dashboard, tap **⏰**, tick **This screen runs the routine**, then set:
   - Music starts at (your wake time), the days (Mon–Fri is the default)
   - Sunrise starts 20 min before (or 10, 15, 30, or none)
   - **Play on:** open Spotify on the Poco first, tap ↻ and choose the Poco
   - Playlist (empty = the ☀️ morning playlist from setup), volume, "Volume rises slowly"
   - **Keep this screen on** (the page must stay open for the sunrise to run)
6. Tap **Test (2 min)**: lamps fade in over 2 minutes, then the music starts.
7. On the **TV and the PC**, turn the Lights card's **🌅 Sunrise** to **Off**, so only the Poco
   runs it.

## 2. MacroDroid: open the dashboard every morning (free)

The page runs the routine by itself while it is open. MacroDroid makes sure it is open and Spotify
is awake. Install **MacroDroid** from the Play Store (the free version allows 5 macros).

**Macro "ANA morning"**
- Trigger: **Date/Time › Day/Time trigger**, Mon–Fri, 5 minutes before the sunrise (e.g. 06:05).
- Actions:
  1. **Device settings › Screen on** (Keep awake: on)
  2. **Applications › Launch application › Spotify** (wakes Spotify so the dashboard can find it)
  3. **Wait 10 seconds**
  4. **Applications › Open website / HTTP GET › Open URL**:
     `https://gprando.github.io/ana-companion/dashboard/wake-up.html`
     (to start everything right away instead, use `…/wake-up.html?routine=now`)

**Macro "ANA night"** (optional): at 23:00, **Screen brightness › 0 %**, and in the morning macro
add **Screen brightness › 60 %** first.

Other links MacroDroid or a home-screen shortcut can open:
- `wake-up.html?routine=now` starts the whole routine now
- `wake-up.html?routine=music` starts only the music now
- `wake-up.html?routine=stop` stops this morning's routine

## 3. Turn the TV on and show the dashboard

**Recommended: SmartThings Routine (free)** — your Samsung TV is already in SmartThings.
1. On the TV: Settings › General › Network › Expert Settings › **Power On with Mobile** › On
   (the TV keeps listening on the network while off).
2. SmartThings app › Routines › **+** › If: **Time** (same time as the sunrise, Mon–Fri) ›
   Then: **TV › Power On**.
3. **Showing the dashboard on the TV:** open the dashboard in the TV's **Internet** browser and
   leave it there when you turn the TV off. On most Samsung TVs, Settings › General ›
   Smart Features › **Autorun Last App** reopens it when the TV turns on. The TV's dashboard is
   only a display; the Poco runs the routine.

**Alternatives**
- **Poco IR blaster:** many Poco/Xiaomi phones have one (Mi Remote app). MacroDroid can't press
  IR buttons by itself, so SmartThings is simpler.
- **Mirror the Poco to the TV** (Poco: Cast / Screen mirroring, TV: Screen Mirroring). It works,
  but you usually have to reconnect it by hand after the TV was off, so it doesn't suit an
  automatic morning.

## If something doesn't work

| What you see | What to do |
|---|---|
| "Waiting for Spotify on POCO…" | Spotify was asleep. Check the Spotify battery setting (No restrictions) and the MacroDroid "Launch Spotify" step. The dashboard keeps trying for 5 minutes. |
| No sunrise | The dashboard must be open on the Poco with the screen on. Check "Keep this screen on" and the Govee key on the Poco. |
| Sunrise twice / lamps jumping | Turn 🌅 Sunrise Off on the TV and PC (step 1.7). |
| Music on the wrong device | ⏰ › Play on › ↻ › choose the Poco again. |
| Holiday | ⏰ › **Skip next morning**, or ⏻ Off. |

Settings are saved on the Poco only (`ana_routine…` keys) and are not copied by the transfer QR code,
so the Boox never runs the routine by mistake.
