# Govee lamps on the dashboard

## 1. Get your Govee API key
1. Open the **Govee Home** app on your phone.
2. Profile (bottom right) → ⚙️ Settings → **Apply for API Key**.
3. Fill in name and reason (e.g. "personal dashboard"). The key arrives by email within minutes.

Note: since May 2026, asking Govee for a new key switches off the old one.

## 2. Save it on the TV/PC
Open `setup.html`, paste the key under **Govee lamps**, press **Save**, then open `wake-up.html`.
The **Lights** card in the weather column lists your lamps with on/off, brightness and, where the lamp supports it, a 🎵 music mode menu.

Music mode through the API uses the lamp's **own microphone**. Lamps that only do music mode with the phone's mic in the Govee app will not show the 🎵 menu.

## 3. Only if the card says "The browser blocked the call to Govee"
Some APIs refuse calls made straight from a web page (CORS). Then put this small relay in front of Govee:

1. Create a free account at <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Hello World** worker.
2. Click **Edit code**, replace everything with `worker.js` from this folder, **Deploy**.
3. Worker → **Settings → Variables and Secrets** → add a **Secret** named `GOVEE_KEY` with your Govee key. Optionally add a **Secret** `DASH_TOKEN` (same pattern as `ana-tuya`) to require an `X-Ana-Token` header on every call.
4. Copy the worker URL (like `https://govee-relay.yourname.workers.dev`) into **Relay URL** in `setup.html`.

With a relay the key lives in Cloudflare, so you can leave the key field in setup empty.
