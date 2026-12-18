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
