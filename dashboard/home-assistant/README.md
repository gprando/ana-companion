# Room sensor via Home Assistant

```
Aqara sensor ──Matter──▶ SmartThings TV hub
                └─(shared)─▶ Home Assistant ──push every 10 min──▶ Cloudflare relay ◀── dashboard reads
```

Home Assistant only sends readings out; it is never opened to the internet,
and the dashboard needs no Home Assistant key.

## 0. Check the sensor is a Matter device
SmartThings app → tap the sensor → **⋮ More** → is there **Share with other services**?
- Yes → continue.
- No → it is paired by Zigbee, and SmartThings can't share it. Then pair the sensor
  to Home Assistant directly instead (needs a Zigbee/Thread USB stick such as the
  Home Assistant Connect ZBT-2) and skip step 2.

## 1. Install Home Assistant
It needs a machine that stays on:
- **Home Assistant Green** (ready-made box), or a Raspberry Pi 4/5 — easiest, or
- a virtual machine on your Windows PC (only if the PC stays on):
  <https://www.home-assistant.io/installation/windows>

Open `http://homeassistant.local:8123` and create your account.

## 2. Share the sensor from SmartThings to Home Assistant
1. Home Assistant **Companion app** on your phone, logged in to your Home Assistant.
2. SmartThings app → sensor → **⋮ → Share with other services → Share device** → copy the **Setup Code**.
3. Home Assistant app → Settings → Devices & services → **Add integration → Matter** (if asked, let it install the Matter Server app).
4. Then **Add device → "Already in use" / "No, it's already in use"** → paste the Setup Code.
5. The sensor appears with a temperature and a humidity entity. Note their entity ids.

## 3. Cloudflare relay (free)
1. <https://dash.cloudflare.com> → **Workers & Pages → Create → Hello World**, name `ana-sensor` → Deploy.
2. **Edit code** → paste `worker.js` from this folder → Deploy.
3. **Storage & Databases → KV → Create** namespace `ana-sensor`. Worker → **Settings → Bindings → Add → KV namespace**: variable `SENSOR_KV`, namespace `ana-sensor`.
4. Worker → **Settings → Variables and Secrets → Add**: Secret `PUSH_TOKEN` = a long random text (e.g. from a password manager).
5. Your relay URL is `https://ana-sensor.<yourname>.workers.dev/climate`.

## 4. Tell Home Assistant to push
Follow the comments at the top of `ana-dashboard.yaml` (copy it to `/config/packages/`,
add two lines to `secrets.yaml`, put in your two entity ids, restart).
Check it works: open the relay URL in a browser — it should show your temperature.

## 5. Dashboard
`setup.html` → **Sensor relay URL** → paste the relay URL → Save → open `wake-up.html` (Ctrl+F5).

If Home Assistant stops pushing for an hour, the card says so instead of showing an old value.
