# Aqara sensor on the Home climate card

A small free Cloudflare Worker reads your Aqara sensor from the Aqara cloud and
refreshes its own token, so you never paste a new key on the dashboard.
One-time setup takes about 20 minutes. Your sensor must be in the **Aqara Home** app
(through an Aqara hub).

## 1. Aqara developer account (free)
1. Go to <https://developer.aqara.com>, sign up and log in with the **same Aqara account** as the Aqara Home app.
2. Open the console → **Project Management** → **Create project** (type: individual developer / personal use).
3. Choose the **Europe** data center (same as your Aqara Home app region).
4. Open the project → copy **App ID**, **Key ID** and **App Key**. Copy the Key ID exactly as shown.

The project may say "pending review" for a while. Until it's approved Aqara answers
`106 Illegal sign` even when everything is right, so just wait for approval.

## 2. Cloudflare Worker
1. Free account at <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Hello World** → name it `aqara-relay` → **Deploy**.
2. **Edit code** → replace everything with `worker.js` from this folder → **Deploy**.
3. **Storage & Databases → KV** → **Create** a namespace called `aqara`.
   Back in the worker: **Settings → Bindings → Add → KV namespace**, variable name `AQARA_KV`, namespace `aqara`.
4. **Settings → Variables and Secrets**, add:

   | Name | Type | Value |
   |---|---|---|
   | `AQARA_APP_ID` | Text | App ID |
   | `AQARA_KEY_ID` | Text | Key ID |
   | `AQARA_APP_KEY` | Secret | App Key |
   | `AQARA_ACCOUNT` | Text | the email you log in to Aqara Home with |
   | `AQARA_REGION` | Text | `ger` (Europe) |
   | `ADMIN_PASSWORD` | Secret | any password you choose |

5. Optional: **Settings → Triggers → Cron Triggers** → add `0 6 * * *` (keeps the token fresh even if the TV is off for weeks).

## 3. Link your Aqara account
1. Open `https://aqara-relay.<yourname>.workers.dev/setup`, enter your `ADMIN_PASSWORD`.
2. Press **Send me an Aqara code**. Aqara emails you a code; paste it and press **Link account**.
3. The page shows your current temperature and the relay URL ending in `/climate`.

## 4. Dashboard
Paste the `/climate` URL into **Aqara relay URL** in `setup.html` → **Save** → open `wake-up.html` (Ctrl+F5).

If you have more than one Aqara sensor, the relay uses the first one that reports
temperature. To pick another, add a Text variable `AQARA_DEVICE` with its device id.
