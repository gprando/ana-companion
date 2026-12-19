# Deltaco lamps and socket on the dashboard (free, no IFTTT credits)

```
dashboard ──▶ Cloudflare relay (holds your Tuya secret) ──▶ Tuya cloud ──▶ Deltaco devices
```

Deltaco smart devices are made on the Tuya platform, so they work in the free
**Smart Life** app, and Tuya's cloud API can switch them.

## 1. Put the devices in Smart Life
1. Install **Smart Life** (Tuya) on your phone and create an account (region: Sweden).
2. Add the 2 Deltaco lamps and the socket (**+ → Add device**). If they are in the
   Deltaco app now, remove them there first, then reset each one (usually: switch
   power off/on 3 times, or hold the button until it blinks fast).
3. Give them clear names ("Desk lamp", "Coffee socket"…) — the dashboard uses these.

## 2. Tuya developer project (free)
1. Sign up at <https://platform.tuya.com> (desktop browser).
2. **Cloud → Development → Create Cloud Project**:
   Development method **Smart Home**, Data center **Central Europe**.
   Accept the default API services (IoT Core, Authorization, Smart Home Basic Service).
3. In the project: **Devices → Link App Account → Add App Account** → scan the QR code
   with Smart Life (**Me → ⊡ scan icon** top right). Your 3 devices appear in the list.
4. **Overview** tab: copy **Access ID/Client ID** and **Access Secret/Client Secret**.

The IoT Core service is a free trial that has to be extended about every 6 months:
**Cloud → Cloud Services → IoT Core → View details → extend trial** (free, approved in minutes).
If the Deltaco card suddenly shows a Tuya error about permissions or an expired plan, extend it.

## 3. Cloudflare relay
1. <https://dash.cloudflare.com> → **Workers & Pages → Create → Hello World**, name `ana-tuya` → Deploy.
2. **Edit code** → paste `worker.js` from this folder → Deploy.
3. **Settings → Variables and Secrets**, add:

   | Name | Type | Value |
   |---|---|---|
   | `TUYA_CLIENT_ID` | Text | Access ID |
   | `TUYA_CLIENT_SECRET` | Secret | Access Secret |
   | `TUYA_REGION` | Text | `eu` |
   | `DASH_TOKEN` | Secret | a long random text you make up |

## 4. Dashboard
`setup.html` → **Deltaco lamps & socket** → paste `https://ana-tuya.<yourname>.workers.dev`
and the same `DASH_TOKEN` → Save → open `wake-up.html` (Ctrl+F5).

The **Deltaco** card (under Lights) lists the devices with an on/off button and
refreshes every 5 minutes. It stays hidden until these two fields are saved.

## Updating the relay (for example to get lamp colours)
When `worker.js` changes, the dashboard needs the new version on Cloudflare:
1. <https://dash.cloudflare.com> → **Workers & Pages** → `ana-tuya` → **Edit code**.
2. Select all the old code, delete it, paste the new `worker.js` from this folder → **Deploy**.
3. Reload the dashboard (Ctrl+F5). Your settings and secrets stay as they are.

Lamps that report a colour or white-temperature setting get a 🎨 button in the Deltaco card
(colours, Warm/Cool white, and "More…" for any colour). Sockets and plain lamps don't.
