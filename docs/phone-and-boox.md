# ANA on your phone and Boox

The dashboard is an installable web app (PWA). Same site, same updates: every change pushed to
GitHub Pages shows up on the phone, the Boox and the TV.

## 1. Move your settings (once per device)
1. On the PC (or TV) where everything already works, open `setup.html`, scroll to
   **📲 Set up your phone or Boox**, choose a transfer password and tap **Make transfer code**.
2. Scan the QR code with the phone or Boox camera (or copy the link and open it there).
3. Type the setup PIN, then the transfer password. Done.
4. Tap **🎵 Connect Spotify** on the new device (Spotify logins are not copied, so devices
   don't log each other out).

The code is encrypted with your password (AES-GCM, PBKDF2) and travels after `#` in the link,
which browsers never send to any server.

## 2. Install as an app
- **Android phone:** open `wake-up.html` in Chrome › ⋮ › **Add to Home screen** › Install
  (or tap **⬇ Install** in the dashboard header when it appears).
- **Boox:** install Chrome from the Play Store (Boox Settings › Apps › turn on Google Play),
  open `wake-up.html?view=eink`, then ⋮ › **Add to Home screen**. In the Boox E-ink Center
  set Chrome's refresh mode to Balanced or Fast.

## Views
| Screen | What you get |
|---|---|
| TV, 1920×1080 | Unchanged 5-column layout |
| Phone / narrow window | One scrolling column, larger buttons; week list starts today |
| Portrait tablet (Boox) | Two columns |
| `?view=eink` | Black on white, no animations, Spotify progress hidden so the screen is not redrawn every second. Remembered per device; `?view=colour` or the **Colour view** button switches back. |

Installed apps have no browser bar, so the header has **↻** (refresh) and the view switch.

## 3. Handwritten To-Do Organizer (Boox E-ink only)
When you open the dashboard in `?view=eink` (Boox), a high-contrast **✍️ Handwritten To-Do** card appears right under the header. It stays completely hidden on your TV, PC, and colour phone.

- **✍️ Draw tab:** Write naturally with your Boox stylus (mixed English / Swedish / Portuguese is fine). Tick **Pen only** for palm rejection, use **↶ Undo** / **🗑 Clear**, then tap **✨ Organize with AI**. Your drawing is sent as a clean black-on-white PNG to Gemini Vision via `ana-hub` (`POST /api/notes/organize`), which transcribes your notes, ignores crossed-out lines, tags each task by pillar (`Work`, `Body`, `Self-Care`, `Social`), adds a 2-minute first step, and suggests a free calendar slot.
- **⌨️ Text tab:** Works with the Boox built-in handwriting keyboard or typing. Works with `ana-hub` Gemini AI when connected, or falls back to local line-by-line sorting so you can send items straight to TickTick anytime.
- **One-tap approval:** Nothing is added automatically — tap **+ TickTick** (or **+ Add all to TickTick**) and optional **📅 Block** per task.
