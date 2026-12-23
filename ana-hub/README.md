# ANA Hub (Cloudflare Worker — REST API + Remote MCP Server)

Unified backend that connects your **ANA Companion dashboard**, **Google services** (Calendar, Gmail drafts, Health/Fit AI workouts, Google Sheet Life Log), **TickTick**, **Govee / Deltaco lights**, and **external AI agents** (Antigravity, Gemini, Claude, MacroDroid, SmartThings).

> **Safety guarantees:**
> - Constant-time SHA-256 token verification (`Authorization: Bearer` or `X-Ana-Token`).
> - `ana_draft_email` creates **Gmail drafts only** — never sends email.
> - Raw Govee, Tuya, Google, TickTick, and Gemini keys live only as Cloudflare Worker secrets.
> - Graceful degradation: unconfigured integrations return `configured: false` instead of crashing.

---

## 1. Deploy (about 5 minutes)

From `ana-hub/`:

```bash
npx wrangler deploy
```

Then add your secrets (only add the ones you use; all are optional except `ANA_API_TOKEN`):

| Secret | Purpose |
|---|---|
| `ANA_API_TOKEN` | **Required.** Long random token for dashboard, REST API, and MCP clients |
| `GEMINI_API_KEY` | Enables Gemini AI daily planning & Lyfta-aware workout routines |
| `LYFTA_API_KEY` | Free personal key from <https://my.lyfta.app/community/api> — reads workouts/sets/progress & writes routines straight into Lyfta |
| `GMAIL_SCRIPT_URL` / `GMAIL_TOKEN` | `apps-script/gmail-briefing.gs` `/exec` URL + `DASHBOARD_TOKEN` |
| `CALENDAR_IDS` | Optional comma-separated calendar IDs (otherwise uses Apps Script `CALENDAR_IDS`) |
| `HEALTH_SCRIPT_URL` / `HEALTH_TOKEN` | `apps-script/health-sync.gs` `/exec` URL + `HEALTH_TOKEN` |
| `HEALTH_WEBHOOK_TOKEN` | Optional separate token for Android HC Webhook (`?token=…`) |
| `LIFE_LOG_URL` / `LIFE_LOG_TOKEN` | `apps-script/life-log.gs` `/exec` URL + `LIFE_TOKEN` |
| `TICKTICK_TOKEN` | TickTick Open API token |
| `GOVEE_API_KEY` | Govee OpenAPI key |
| `TUYA_RELAY_URL` / `TUYA_RELAY_TOKEN` | Your existing `ana-tuya` relay URL + `DASH_TOKEN` |

Example:

```bash
npx wrangler secret put ANA_API_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put LYFTA_API_KEY
```

Optional KV namespace to persist the active ANA mode across Worker restarts:

```bash
npx wrangler kv namespace create ANA_STATE
```

Uncomment `kv_namespaces` in `wrangler.jsonc` and paste the returned ID.

---

## 2. Connect AI Agents (Remote MCP)

Your MCP endpoint is:
`https://ana-hub.<your-subdomain>.workers.dev/mcp`

### Antigravity / Claude Code / MCP Clients
```json
{
  "mcpServers": {
    "ana": {
      "type": "http",
      "url": "https://ana-hub.<your-subdomain>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_ANA_API_TOKEN"
      }
    }
  }
}
```

### Available MCP Tools (15)
- `ana_get_context` — read sleep/HR readiness, calendar, tasks, email summary, Lyfta workouts/schedule, social radar, mode
- `ana_plan_day` — generate balanced daily time-management plan (Productivity, Body, Self-Care, Social)
- `ana_schedule_block` — add a time block to Google Calendar
- `ana_build_workout_routine` — generate weekly bodybuilding routine adapted to readiness + Lyfta history, save to Google Sheet, **and push straight into Lyfta**
- `ana_lyfta_search_exercises` — search Lyfta's official exercise catalog
- `ana_lyfta_progress` — fetch best-set & estimated 1RM progression for an `exercise_id`
- `ana_lyfta_push_routine` — push any custom workout days/exercises directly into Lyfta as a collection + templates
- `ana_log_workout` — log a workout to the Google Sheet
- `ana_social_checkin` — mark a friend/family check-in completed or add a contact
- `ana_log_selfcare` — log evening mood, energy, and reflection
- `ana_add_task` — add a task to TickTick Inbox
- `ana_organize_notes` — transcribe & organize typed or handwritten (base64 image) brain-dump notes into pillar-tagged tasks
- `ana_draft_email` — create a Gmail **draft** reply (never sends)
- `ana_set_mode` — switch between `wake`, `focus`, `gym`, `decompress`, `wind-down`, `sleep` (+ lights)
- `ana_control_lights` — list/control Govee and Deltaco (Tuya) lamps

### Available MCP Resources (4)
- `ana://context/today`
- `ana://workout/plan`
- `ana://lyfta/workouts`
- `ana://social/radar`

### Direct Lyfta & Notes REST Endpoints
- `GET /api/lyfta/workouts` — recent detailed workouts + schedule + templates
- `GET /api/lyfta/exercises?search=bench&limit=5` — catalog search
- `GET /api/lyfta/progress?exercise_id=123&duration=90` — best-set & 1RM history
- `POST /api/lyfta/push` — push a routine (`days[]`) directly to Lyfta
- `POST /api/notes/organize` — organize Boox handwritten (`imageBase64`) or typed (`text`) notes via Gemini Vision

---

## 3. MacroDroid / SmartThings / Custom Scripts (REST API)

Switch to **Wind Down** mode at 20:30:
```bash
curl -X POST https://ana-hub.<your-subdomain>.workers.dev/api/mode \
  -H "Authorization: Bearer YOUR_ANA_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"mode":"wind-down","applyLights":true}'
```

Point Android **HC Webhook** straight at `/api/health/webhook` (replaces standalone `health-relay-worker.js`):
`https://ana-hub.<your-subdomain>.workers.dev/api/health/webhook?token=YOUR_HEALTH_WEBHOOK_TOKEN`

---

## 4. Run Tests Locally

```bash
node --test test/hub.test.js
```
