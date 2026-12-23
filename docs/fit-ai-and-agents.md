# Workouts (Lyfta Free API) + AI Agents Guide (API & MCP)

## Recommended Setup: Lyfta (Free) + Galaxy Watch + Gemini/Claude

**Lyfta (Free)** gives you everything needed for **$0**:
- **Unlimited custom routines** (no 4-routine cap).
- **Free Samsung Galaxy Watch (Wear OS) app** with live set logging and Wear OS Tiles.
- **Free Android Health Connect sync** → Samsung Health → ANA Health Card.
- **Free personal REST API** (`https://my.lyfta.app/community/api`):
  - **Read:** every completed workout (sets, reps, kg, RIR), exercise catalog, best-set/1RM progression, and upcoming schedule.
  - **Write:** create collections and push workout templates straight into your phone & Galaxy Watch (`POST /api/v1/collections`, `POST /api/v1/templates`).

### 3-Step Lyfta Setup
1. **Generate your free API key:**
   - Sign in at <https://my.lyfta.app/community/api> and click **Generate API Key**.
   - Copy it right away (it is shown only once).
2. **Add it to `ana-hub`:**
   ```bash
   cd ana-hub
   npx wrangler secret put LYFTA_API_KEY
   ```
   *(Paste your Lyfta key when prompted — it stays encrypted inside Cloudflare, never in git.)*
3. **Connect Galaxy Watch & Health Connect:**
   - Install **Lyfta** on your Galaxy Watch (Wear OS) from Google Play.
   - In **Lyfta on phone › Settings › Health Connect**, allow Lyfta to write **Exercise** (and weight if desired).
   - In **HC Webhook**, allow **Exercise** read access so Samsung Health / `health-sync.gs` also sees finished sessions.

Once set up, **Gemini / Antigravity / Claude** can read your real lifts and push routines directly into Lyfta — zero copy-pasting!

> **Using Fit AI or another app without a public API?**
> Your existing `Health Connect → HC Webhook → apps-script/health-sync.gs` pipeline still works as a fallback: it captures workout summaries (source, title, duration) and readiness scores, and saves AI-built routines to your private Google Sheet `WorkoutPlan` tab.

---

## Connecting External AI Agents via MCP

Deploy `ana-hub/` (see [`ana-hub/README.md`](../ana-hub/README.md)) and point any Streamable HTTP MCP client at:

`https://ana-hub.<your-subdomain>.workers.dev/mcp`

Header:
`Authorization: Bearer <YOUR_ANA_API_TOKEN>`

### Example MCP client configuration (Antigravity, Claude Code, compatible clients)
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

### Example prompts you can give Gemini / Antigravity / Claude
- *"Check `ana_get_context` and call `ana_plan_day` — I slept badly and want to protect my deep work and still stretch."*
- *"Use `ana_build_workout_routine` for a 4-day Upper/Lower hypertrophy split for Nordic Wellness, adapted to my recent Lyfta lifts and readiness, and push it straight to Lyfta."*
- *"Check my progression on Lat Pulldown with `ana_lyfta_search_exercises` and `ana_lyfta_progress`."*
- *"Who is overdue on my Social Radar? After I message them, log it with `ana_social_checkin`."*
- *"Draft a short calm reply to the high-priority email in my briefing using `ana_draft_email` (draft only, never send)."*
- *"Switch my room to wind-down mode with `ana_set_mode` and log my evening reflection."*

---

## Connecting MacroDroid / SmartThings / Scripts (REST API)

- **Switch mode & lights:** `POST /api/mode` with `{"mode": "focus" | "gym" | "decompress" | "wind-down" | "sleep", "applyLights": true}`
- **Read unified context:** `GET /api/context`
- **Build AI day plan:** `POST /api/plan/today`
- **Apply time blocks to Google Calendar:** `POST /api/plan/apply` with `{"blocks": [...]}`
- **Lyfta workouts & schedule:** `GET /api/lyfta/workouts`
- **Push custom routine into Lyfta:** `POST /api/lyfta/push`
- **Health Connect webhook relay:** `POST /api/health/webhook?token=<HEALTH_WEBHOOK_TOKEN>`

All endpoints except `/health` and `/api/health/webhook` require `Authorization: Bearer <ANA_API_TOKEN>` or `X-Ana-Token: <ANA_API_TOKEN>`.
