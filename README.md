# ANA Companion

**Adaptive Neurodivergent Anchor**

> *A personalized smart home environment that co-regulates your nervous system — built for neurodivergent people who live alone.*

---

## What is ANA?

ANA Companion is a personal smart home assistant designed specifically for neurodivergent brains (ADHD, autism, dyslexia). It adapts your home environment — lights, music, TV, temperature — to support your nervous system through daily routines: waking up, focusing, transitioning, and winding down.

Unlike apps that give you lists, ANA changes your **physical environment** to reduce decision fatigue, lower stress, and anchor your routine.

---

## Core Modes

| Mode | Trigger | Environment |
|---|---|---|
| 🌅 Wake Up (`wake-up.html`) | 05:30 / sunrise | Bright light, day plan, habits, health/readiness, Fit AI & social co-pilot |
| 🧠 Focus (`focus.html`) | Work hours | Steady light, Pomodoro timer, TickTick main task, one-tap Calendar block |
| 🏋️ Gym | Workout time | High-energy lighting, Fit AI routine sync via Health Connect |
| 🌿 Decompress | Post-work | Soft warm light, nervous-system reset |
| 🌙 Wind Down (`evening.html`) | 20:30 | Dim amber light, closure reflection, tomorrow's anchor, Social Radar |
| 😴 Sleep | 21:30 | Lights off, silence |

---

## Tech Stack

- **Dashboard PWA:** Static HTML/CSS/JS on GitHub Pages (TV 1920×1080, Android phone, Boox e-ink `?view=eink`)
- **Smart Home:** Govee OpenAPI + Deltaco/Tuya via Cloudflare Worker relays, Google Home / SmartThings
- **Google Services (Apps Script):** Gmail + Gemini briefing, Google Calendar read + time-blocking write, Gmail **drafts only**, Samsung Health + Fit AI workouts (via Health Connect), private **Google Sheet Life Log**
- **AI Agents & Automations:** Unified **`ana-hub` Cloudflare Worker** providing both a **REST API** and a **remote MCP server** (`/mcp`) for Antigravity, Gemini, Claude, MacroDroid, and SmartThings
- **Tasks & Habits:** TickTick Open API (`https://api.ticktick.com/open/v1`)
- **Music:** Spotify Web API (with PKCE)

---

## Project Structure

```
ana-companion/
├── dashboard/              ← TV, phone & Boox PWA dashboard
│   ├── wake-up.html        ← Wake Up mode + tabbed ANA Co-Pilot
│   ├── focus.html          ← Focus / Pomodoro mode + Calendar time-blocking
│   ├── evening.html        ← Wind Down mode + reflection & tomorrow's anchor
│   ├── setup.html          ← Device token setup + encrypted QR transfer
│   ├── app.js / app.css    ← Responsive phone/tablet & Boox e-ink helpers
│   ├── calendar.js         ← Google Calendar reader (private IDs in Apps Script)
│   ├── ticktick.js         ← Shared TickTick Open API helper
│   ├── hub.js              ← Shared ANA Hub API client
│   ├── lights.js / deltaco.js / routine.js
│   ├── govee-relay/        ← Standalone Govee Cloudflare Worker relay
│   └── tuya-relay/         ← Standalone Deltaco/Tuya Cloudflare Worker relay
├── apps-script/            ← Serverless Google Workspace backends
│   ├── gmail-briefing.gs   ← Gmail+Gemini briefing, Calendar R/W, Gmail drafts
│   ├── health-sync.gs      ← Samsung Health + Fit AI (Health Connect) + readiness
│   ├── life-log.gs         ← Private Google Sheet permanent Life Log
│   └── health-relay-worker.js
├── ana-hub/                ← Unified Cloudflare Worker (REST API + Remote MCP)
│   ├── wrangler.jsonc
│   ├── src/                ← auth, connectors, scenes, planner, mcp, index
│   └── test/hub.test.js    ← Node 22 test suite
├── docs/                   ← Setup, Poco morning routine, Boox, Fit AI & MCP guides
└── README.md
```

---

## Status

🚧 **Phase 2: ANA Life OS (API + Remote MCP + Google Sheet Life Log)**
---

## Vision

This personal prototype is the foundation of **ANA Companion** — a consulting service that builds personalized smart home environments for neurodivergent people, in collaboration with psychologists and occupational therapists.

---

## License & Intellectual Property

© 2026 Gabriela A. Prando. All Rights Reserved.

This software and all associated concepts, methodologies, and documentation are proprietary. See [LICENSE](./LICENSE) for full terms. Unauthorized use, reproduction, or distribution is strictly prohibited.
