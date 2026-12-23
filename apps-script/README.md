# Gmail + Gemini briefing (Apps Script)

The Wake Up dashboard's **Email briefing** card reads from this small Google Apps Script web app.
Your Gmail stays in Google; your Gemini key lives in Script Properties, never in this repo.

## Set up (about 10 minutes)
1. Go to <https://script.google.com> → **New project**. Name it `ANA Gmail briefing`.
2. Replace the code with [`gmail-briefing.gs`](gmail-briefing.gs) and save.
3. **Project Settings › Script Properties › Add**:
   - `GEMINI_API_KEY` = your key from <https://aistudio.google.com/apikey>
   - `DASHBOARD_TOKEN` = a long random string (for example from a password generator)
   - optional `GEMINI_MODEL` (default `gemini-3.8-flash`), `GMAIL_QUERY` (default `in:inbox is:unread newer_than:1d`)
4. Back in the editor choose `testBriefing` → **Run**. Allow the Gmail and external-request permissions. Check the log shows a summary.
5. **Deploy › New deployment › Web app**: Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
6. Open `dashboard/setup.html`, paste the `/exec` URL and the same `DASHBOARD_TOKEN` under **Email briefing**, and save.

"Anyone" only means the URL can be called without a Google sign-in (the TV can't sign in). Without the right token the script returns `unauthorized` and reads nothing.
If Gemini is busy (503) or rate-limited (429), the script retries, then tries lighter models (`gemini-3.6-flash`, `gemini-3.5-flash-lite`). If all are busy it reuses the last AI briefing from the past 3 hours, or shows a plain list of your newest unread emails, so the card never breaks. Good briefings are cached 15 minutes, so the TV doesn't call Gemini on every refresh.

After changing the code, use **Deploy › Manage deployments › Edit › New version** so the same URL keeps working.

## Calendar

The same script can read your Google Calendar for the dashboard. It runs as you, so there is no sign-in that expires. The link and token on your devices stay the same.

1. Open your `ANA Gmail briefing` project at <https://script.google.com>. Replace the code with the current [`gmail-briefing.gs`](gmail-briefing.gs) and save.
2. **Project Settings**: check that the time zone is Stockholm.
3. In the editor choose `testCalendar` → **Run**, and allow the calendar permission. The log shows how many events it found.
4. **Deploy › Manage deployments › Edit › New version › Deploy**.
5. `setup.html` → **Google Calendar** → **Test the calendar**.

The script must belong to the Google account that has your calendar. Anyone who has both the link and the token can read your calendar events as well as the briefing.

### Private calendar IDs & AI write actions (optional)
- Add `CALENDAR_IDS` in Script Properties (comma-separated calendar IDs) so you never have to put personal calendar emails into the public GitHub repo. If omitted, it reads your default calendar.
- The updated `gmail-briefing.gs` also adds a token-guarded `doPost` endpoint supporting:
  - `createEvent` (time-blocking focus, gym, self-care, or social blocks on your default calendar)
  - `createDraft` (**drafts only — never sends mail**)

---

# Health summary & Fit AI workouts (Apps Script)

Samsung Health and **Fit AI** have no public write API, so the data takes this route:
**Galaxy Watch / Fit AI → Health Connect (on the phone) → Health Connect Webhook app → this script → dashboard + ANA Hub.**
Only a compact summary is stored in your own Google account (sleep, daily steps, resting/lowest heart rate, readiness score, and last 20 workouts).

## 1. The script (about 5 minutes)
1. <https://script.google.com> → **New project**, name it `ANA Health`. Paste [`health-sync.gs`](health-sync.gs) and save.
2. **Project Settings › Script Properties › Add**:
   - `HEALTH_TOKEN` = a long random string (letters and digits only, it goes in a URL).
   - optional `LIFE_LOG_URL` and `LIFE_LOG_TOKEN` (from **ANA Life Log** below) to automatically keep permanent history in Google Sheets.
3. Optional: choose `testSample` → **Run** to see a fake summary in the log, then run `clearHealthData` to remove it.
4. **Deploy › New deployment › Web app**: Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
5. In `dashboard/setup.html` › **Health (Samsung Health)** paste the `/exec` URL and the token, and save.

## 2. The phone (about 5 minutes)
1. Samsung Health › **Settings › Health Connect**: allow Samsung Health to write steps, sleep, heart rate, and exercise.
2. Fit AI › **Settings › Health Connect**: allow Fit AI to write completed **workouts** (and weight).
3. Install **Health Connect Webhook** by Naveen MC (package `com.hcwebhook.app`). Either:
   - Google Play (paid, one-time): <https://play.google.com/store/apps/details?id=com.hcwebhook.app>, or
   - free: install **Obtainium** (<https://github.com/ImranR98/Obtainium>), tap **Add app**, paste `https://github.com/mcnaveen/health-connect-webhook` and install the APK from the project's GitHub releases.
4. In HC Webhook: **Grant permissions** for Steps, Sleep, Heart rate, Resting heart rate, and **Exercise**.
5. Add a webhook URL: your `/exec` URL followed by `?token=` and your token, for example
   `https://script.google.com/macros/s/AKfy.../exec?token=YOUR_TOKEN`
   (or point it straight at your `ana-hub` worker: `https://ana-hub.<your-name>.workers.dev/api/health/webhook?token=YOUR_HEALTH_TOKEN`).
6. Data types: Steps (resolution **Daily** or **60 min**, keep "Count overlapping apps once" on), Sleep, Heart rate (**15 min**), Resting heart rate, **Exercise**.
7. Sync: **Interval 60 min**, or **Scheduled** at for example 07:00, 12:00, 18:00, 22:00. Tap **Sync now** once and check the Webhook log shows `200`.
8. Android Settings › Apps › HC Webhook › Battery › **Unrestricted**, so syncs aren't skipped.

If Samsung Health doesn't write resting heart rate, the card shows the lowest heart rate of the night instead.
After changing the script, use **Deploy › Manage deployments › Edit › New version** so the same URL keeps working.

## If HC Webhook says "HTTP 405"
Apps Script answers POSTs with a redirect, and HC Webhook follows it with another POST, which Google refuses (405). Put [`health-relay-worker.js`](health-relay-worker.js) — or the unified [`ana-hub`](../ana-hub/README.md) worker — in between:
1. <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Hello World** worker, name it `ana-health`.
2. **Edit code**, replace everything with [`health-relay-worker.js`](health-relay-worker.js), **Deploy**.
3. Worker → **Settings → Variables and Secrets** → add a **Secret** `SCRIPT_URL` = your health `/exec` link (without `?token=`).
4. In HC Webhook change the webhook URL to `https://ana-health.<your-name>.workers.dev/?token=YOUR_HEALTH_TOKEN`, then **Sync now**. The log should show 200.

The dashboard keeps reading the Apps Script `/exec` link as before; only the phone uses the worker.

---

# ANA Life Log — Private Google Sheet (Apps Script)

Permanent history for **DailyHealth**, **Workouts** (including Fit AI syncs), **WorkoutPlan** (AI-built routines), **SocialRadar** (gentle friend/family check-in cadences), and **SelfCareLog** (evening reflections).

1. <https://script.google.com> → **New project**, name it `ANA Life Log`. Paste [`life-log.gs`](life-log.gs) and save.
2. **Project Settings › Script Properties › Add**:
   - `LIFE_TOKEN` = a long random string (letters/digits).
   - optional `TIMEZONE` (default `Europe/Stockholm`).
3. Choose `setupLifeSheet` → **Run** once. It creates the private Google Sheet `ANA Life Log` with all 5 tabs, saves `LIFE_SHEET_ID` automatically, and logs the spreadsheet link.
4. **Deploy › New deployment › Web app**: Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
5. Add `LIFE_LOG_URL` and `LIFE_LOG_TOKEN` to both your `ANA Health` Apps Script (for auto-archiving) and your `ana-hub` Cloudflare Worker (for API, MCP, and dashboard access).
