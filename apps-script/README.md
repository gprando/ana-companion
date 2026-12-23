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

---

# Health summary from Samsung Health (Apps Script)

Samsung Health has no web API, so the data takes this route:
**Galaxy Watch → Samsung Health → Health Connect (on the phone) → Health Connect Webhook app → this script → dashboard.**
Only a small summary is stored in your own Google account (sleep, daily steps, resting and lowest heart rate, last 10 days).

## 1. The script (about 5 minutes)
1. <https://script.google.com> → **New project**, name it `ANA Health`. Paste [`health-sync.gs`](health-sync.gs) and save.
2. **Project Settings › Script Properties › Add** `HEALTH_TOKEN` = a long random string (letters and digits only, it goes in a URL).
3. Optional: choose `testSample` → **Run** to see a fake summary in the log, then run `clearHealthData` to remove it.
4. **Deploy › New deployment › Web app**: Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
5. In `dashboard/setup.html` › **Health (Samsung Health)** paste the `/exec` URL and the token, and save.

## 2. The phone (about 5 minutes)
1. Samsung Health › **Settings › Health Connect**: allow Samsung Health to write steps, sleep and heart rate.
2. Install **Health Connect Webhook** by Naveen MC (package `com.hcwebhook.app`). Either:
   - Google Play (paid, one-time): <https://play.google.com/store/apps/details?id=com.hcwebhook.app>, or
   - free: install **Obtainium** (<https://github.com/ImranR98/Obtainium>), tap **Add app**, paste `https://github.com/mcnaveen/health-connect-webhook` and install the APK from the project's GitHub releases.
3. In HC Webhook: **Grant permissions** for Steps, Sleep, Heart rate, Resting heart rate.
4. Add a webhook URL: your `/exec` URL followed by `?token=` and your token, for example
   `https://script.google.com/macros/s/AKfy.../exec?token=YOUR_TOKEN`
5. Data types: Steps (resolution **Daily** or **60 min**, keep "Count overlapping apps once" on), Sleep, Heart rate (**15 min**), Resting heart rate.
6. Sync: **Interval 60 min**, or **Scheduled** at for example 07:00, 12:00, 18:00, 22:00. Tap **Sync now** once and check the Webhook log shows `200`.
7. Android Settings › Apps › HC Webhook › Battery › **Unrestricted**, so syncs aren't skipped.

If Samsung Health doesn't write resting heart rate, the card shows the lowest heart rate of the night instead.
After changing the script, use **Deploy › Manage deployments › Edit › New version** so the same URL keeps working.

## If HC Webhook says "HTTP 405"
Apps Script answers POSTs with a redirect, and HC Webhook follows it with another POST, which Google refuses (405). Put this free relay in between:
1. <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Hello World** worker, name it `ana-health`.
2. **Edit code**, replace everything with [`health-relay-worker.js`](health-relay-worker.js), **Deploy**.
3. Worker → **Settings → Variables and Secrets** → add a **Secret** `SCRIPT_URL` = your health `/exec` link (without `?token=`).
4. In HC Webhook change the webhook URL to `https://ana-health.<your-name>.workers.dev/?token=YOUR_HEALTH_TOKEN`, then **Sync now**. The log should show 200.

The dashboard keeps reading the Apps Script `/exec` link as before; only the phone uses the worker.

## ANA assistant (calendar and Claude)

[`ana-assistant.gs`](ana-assistant.gs) does two things for the dashboard:

- **Calendar:** reads your Google Calendar as you. The older sign-in in `setup.html` stops after 7 days while the Google Cloud app is in "Testing"; this one does not.
- **Break it down:** asks Claude to split a task into steps with minutes. The API key stays in Script Properties.

1. <https://script.google.com> → **New project**, name it `ANA assistant`. Paste [`ana-assistant.gs`](ana-assistant.gs) and save. Use the Google account that has your calendar.
2. **Project Settings**: set the time zone to Stockholm. Under **Script Properties** add:
   - `ASSISTANT_TOKEN` = a long random text you make up
   - `ANTHROPIC_API_KEY` = a key from <https://platform.claude.com> (only for "Break it down"; the calendar works without it). API use is paid separately from a Claude subscription, so add a little credit there and set a monthly spend limit.
3. Back in the editor, choose the function `testSetup` and press **Run**. Allow the permissions. The log shows how many events it found.
4. **Deploy → New deployment → Web app**: Execute as **Me**, Who has access **Anyone** → copy the URL that ends in `/exec`.
5. `setup.html` → **ANA assistant** → paste the URL and the same token → **Save and test the calendar**.

"Anyone" means the link can be called without a Google sign-in. Without the token it answers `unauthorized`. Anyone who has both can read your calendar events and use your Claude credit, up to `DAILY_LIMIT` breakdowns a day (40 unless you change it).

Optional properties: `CLAUDE_MODEL` (default `claude-opus-5-6`; `claude-haiku-5-5` costs far less) and `DAILY_LIMIT`.

After a change to the script: paste the new version, then **Deploy → Manage deployments → Edit → New version**.
