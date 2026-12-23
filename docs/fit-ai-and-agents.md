# Fit AI + AI Agents Guide (API & MCP)

## Can Gemini build routines directly inside Fit AI?

**Short answer:** Not directly over an API — **Fit AI does not expose a public third-party API** that lets Gemini or Claude write routines into the Fit AI app automatically.

**What works today (built into this repo):**
1. **Completed workouts flow *out* of Fit AI automatically:** Fit AI writes your finished workouts (type, start time, duration, name, weight) to **Android Health Connect**.
2. Your existing phone pipeline (`Health Connect → HC Webhook → apps-script/health-sync.gs`) now ingests **Exercise** sessions alongside sleep, steps, and resting heart rate, and calculates a daily **Readiness score** (`high` / `moderate` / `recover`).
3. `apps-script/life-log.gs` permanently archives your workouts and daily health in a private **Google Sheet (`ANA Life Log`)** — including a `WorkoutPlan` tab.
4. **Gemini / Claude via `ana-hub`** reads your real Fit AI workout history + sleep/resting HR and calls `ana_build_workout_routine` to generate a personalized hypertrophy/bodybuilding split (with busy-gym machine/dumbbell swaps for low friction), saving it straight to your Google Sheet.
5. **1-minute copy step:** Open the `WorkoutPlan` tab (or ask your AI agent) and add each day as a **Custom Routine** inside Fit AI. Whenever you log a workout in Fit AI, it flows right back into ANA automatically.

### Enable Fit AI → ANA workout sync (once)
1. **Fit AI app › Settings › Health Connect:** allow Fit AI to write **Workouts** (and weight).
2. **HC Webhook app:** grant permission for **Exercise**, enable Exercise in the synced data types, and point the webhook to either your `health-sync.gs` relay or `https://ana-hub.<yourname>.workers.dev/api/health/webhook?token=YOUR_HEALTH_WEBHOOK_TOKEN`.
3. **Health Apps Script (`health-sync.gs`):** deploy a new version; optionally add `LIFE_LOG_URL` and `LIFE_LOG_TOKEN` in Script Properties to auto-archive every day into Google Sheets.

---

## Connecting External AI Agents via MCP

Deploy `ana-hub/` (see [`ana-hub/README.md`](../ana-hub/README.md)) and point any Streamable HTTP MCP client at:

`https://ana-hub.<yourname>.workers.dev/mcp`

Header:
`Authorization: Bearer <YOUR_ANA_API_TOKEN>`

### Example MCP client configuration (Antigravity, Claude Code, compatible clients)
```json
{
  "mcpServers": {
    "ana": {
      "type": "http",
      "url": "https://ana-hub.<yourname>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_ANA_API_TOKEN"
      }
    }
  }
}
```

### Example prompts you can give Gemini / Antigravity / Claude
- *"Check `ana_get_context` and call `ana_plan_day` — I slept badly and want to protect my deep work and still stretch."*
- *"Use `ana_build_workout_routine` for a 4-day Upper/Lower hypertrophy split for a full gym, adapted to my last week of Fit AI workouts and readiness, and save it to my Google Sheet."*
- *"Who is overdue on my Social Radar? After I message them, log it with `ana_social_checkin`."*
- *"Draft a short calm reply to the high-priority email in my briefing using `ana_draft_email` (draft only, never send)."*
- *"Switch my room to wind-down mode with `ana_set_mode` and log my evening reflection."*

---

## Connecting MacroDroid / SmartThings / Scripts (REST API)

- **Switch mode & lights:** `POST /api/mode` with `{"mode": "focus" | "gym" | "decompress" | "wind-down" | "sleep", "applyLights": true}`
- **Read unified context:** `GET /api/context`
- **Build AI day plan:** `POST /api/plan/today`
- **Apply time blocks to Google Calendar:** `POST /api/plan/apply` with `{"blocks": [...]}`
- **Health Connect webhook relay:** `POST /api/health/webhook?token=<HEALTH_WEBHOOK_TOKEN>`

All endpoints except `/health` and `/api/health/webhook` require `Authorization: Bearer <ANA_API_TOKEN>` or `X-Ana-Token: <ANA_API_TOKEN>`.
