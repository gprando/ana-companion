/**
 * ANA Hub — Remote MCP (Model Context Protocol) JSON-RPC 2.0 server over Streamable HTTP.
 * Lets Antigravity, Gemini, Claude Desktop/Web/Code, and custom agents interact safely with ANA.
 */
import {
  getUnifiedContext,
  createCalendarEvent,
  createEmailDraft,
  getLifeLogSnapshot,
  postLifeLog,
  addTickTickTask,
  listGoveeDevices,
  controlGovee,
  listTuyaDevices,
  controlTuya,
} from './connectors.js';
import { MODES, getMode, setMode } from './scenes.js';
import { buildDailyPlan, buildWorkoutRoutine, organizeHandwrittenNotes } from './planner.js';
import {
  getLyftaWorkouts,
  getLyftaSchedule,
  searchLyftaExercises,
  getLyftaExerciseProgress,
  pushRoutineToLyfta,
} from './lyfta.js';

export const MCP_SERVER_INFO = {
  name: 'ana-companion-hub',
  version: '1.0.0',
};

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const MCP_TOOLS = [
  {
    name: 'ana_get_context',
    description: 'Read today\'s unified ANA context: sleep/HR readiness, calendar events, TickTick tasks, recent Lyfta / Health Connect workouts, workout plan, social radar due check-ins, active mode, and email briefing summary.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'ana_plan_day',
    description: 'Generate a balanced AI daily time-management plan across productivity, body building, self-care, and social life without overlapping calendar events.',
    inputSchema: {
      type: 'object',
      properties: {
        workoutFocus: { type: 'string', description: 'Optional workout preference for today (e.g. Upper A, mobility, rest).' },
        energyNote: { type: 'string', description: 'Optional note about how the user is feeling today.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_schedule_block',
    description: 'Create a single time-block event on the user\'s default Google Calendar (focus, gym, self-care, or social).',
    inputSchema: {
      type: 'object',
      required: ['title', 'start', 'end'],
      properties: {
        title: { type: 'string', description: 'Event title (e.g. Focus: Paper revision).' },
        start: { type: 'string', description: 'ISO 8601 start timestamp.' },
        end: { type: 'string', description: 'ISO 8601 end timestamp.' },
        description: { type: 'string', description: 'Optional short description or pillar tag.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_build_workout_routine',
    description: 'Build a personalized weekly bodybuilding/hypertrophy routine adapted to sleep/readiness and recent Lyfta workouts. Saves to the Google Sheet WorkoutPlan tab and pushes directly into Lyfta when LYFTA_API_KEY is configured.',
    inputSchema: {
      type: 'object',
      properties: {
        split: { type: 'string', description: 'Split style, e.g. Upper / Lower, Push Pull Legs, Full Body.' },
        daysPerWeek: { type: 'number', description: 'Training days per week (2 to 6).' },
        equipment: { type: 'string', description: 'Available equipment (e.g. full gym (Nordic Wellness), dumbbells at home).' },
        focus: { type: 'string', description: 'Primary physique/strength focus.' },
        notes: { type: 'string', description: 'Injuries, time limits, or preferences.' },
        saveToSheet: { type: 'boolean', description: 'Save the generated plan to the ANA Life Log Google Sheet (default true).' },
        pushToLyfta: { type: 'boolean', description: 'Push directly into Lyfta as a collection + templates when LYFTA_API_KEY is set (default true).' },
        collectionId: { type: 'number', description: 'Optional existing Lyfta collectionId to append templates to.' },
        collectionTitle: { type: 'string', description: 'Optional title when creating a new Lyfta collection.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_lyfta_search_exercises',
    description: 'Search Lyfta\'s official exercise catalog by name (useful before pushing a custom routine).',
    inputSchema: {
      type: 'object',
      required: ['search'],
      properties: {
        search: { type: 'string', description: 'Exercise name or keyword, e.g. bench press, lat pulldown.' },
        limit: { type: 'number', description: 'Max results (default 5, max 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_lyfta_progress',
    description: 'Get best-set and estimated 1RM progression from Lyfta for a specific exercise_id over N days.',
    inputSchema: {
      type: 'object',
      required: ['exercise_id'],
      properties: {
        exercise_id: { type: 'number', description: 'Lyfta exercise catalog ID.' },
        duration: { type: 'number', description: 'Lookback window in days (default 90).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_lyfta_push_routine',
    description: 'Push a structured workout routine (collection + day templates) directly into Lyfta. Automatically resolves exercise names against Lyfta\'s catalog.',
    inputSchema: {
      type: 'object',
      required: ['days'],
      properties: {
        goal: { type: 'string', description: 'Optional program goal/name.' },
        recoveryNote: { type: 'string', description: 'Optional note saved on the collection and templates.' },
        collectionId: { type: 'number', description: 'Optional existing Lyfta collectionId.' },
        collectionTitle: { type: 'string', description: 'Optional title for a new Lyfta collection.' },
        days: {
          type: 'array',
          items: {
            type: 'object',
            required: ['splitName', 'exercises'],
            properties: {
              dayOfWeek: { type: 'string' },
              splitName: { type: 'string' },
              focusMuscles: { type: 'string' },
              exercises: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_log_workout',
    description: 'Log a completed workout session to the private ANA Life Log Google Sheet.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        type: { type: 'string', description: 'e.g. strength, hypertrophy, cardio, mobility.' },
        durationMin: { type: 'number' },
        muscleGroup: { type: 'string' },
        rpe: { type: 'number', description: 'Optional perceived exertion 1-10.' },
        source: { type: 'string', description: 'e.g. lyfta, manual, samsung-health.' },
        notes: { type: 'string' },
        exercises: { type: 'array', items: { type: 'object' } },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_social_checkin',
    description: 'Mark a friend/family check-in completed (or add/update a contact) on the Social Radar Google Sheet.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        note: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD (defaults to today).' },
        cadenceDays: { type: 'number', description: 'Optional cadence in days when adding a new contact.' },
        relation: { type: 'string', description: 'Optional relationship label when adding a new contact.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_log_selfcare',
    description: 'Record mood, energy (1-5), wind-down completion, and a calm reflection in the private Google Sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string' },
        mood: { type: 'string' },
        energy: { type: 'number', description: '1 to 5.' },
        reflection: { type: 'string' },
        windDownDone: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_add_task',
    description: 'Create a task in TickTick Inbox (or specified project).',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        priority: { type: 'number', description: '0 none, 1 low, 3 medium, 5 high.' },
        tags: { type: 'array', items: { type: 'string' } },
        dueDate: { type: 'string', description: 'Optional ISO due date.' },
        projectId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_draft_email',
    description: 'Create a Gmail DRAFT reply (never sends email automatically).',
    inputSchema: {
      type: 'object',
      required: ['body'],
      properties: {
        to: { type: 'string' },
        threadId: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_set_mode',
    description: `Switch ANA's active mode and optionally apply the matching smart-home lighting scene. Valid modes: ${Object.keys(MODES).join(', ')}.`,
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: {
        mode: { type: 'string', enum: Object.keys(MODES) },
        applyLights: { type: 'boolean', description: 'Default true.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_organize_notes',
    description: 'Transcribe and organize messy typed or handwritten notes (base64 image) into clear, pillar-tagged tasks with 2-minute starter steps and suggested time slots.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Optional typed or Boox keyboard brain-dump notes.' },
        imageBase64: { type: 'string', description: 'Optional base64 PNG/JPEG/WebP image of handwritten notes (data URL prefix allowed).' },
        mimeType: { type: 'string', description: 'Optional image MIME type (default image/png).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ana_control_lights',
    description: 'List or control Govee and Deltaco (Tuya) lamps directly.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'govee_control', 'tuya_control'] },
        sku: { type: 'string' },
        device: { type: 'string' },
        capability: { type: 'object' },
        tuyaDeviceId: { type: 'string' },
        tuyaBody: { type: 'object', description: 'e.g. {"on": true, "white": "warm"} or {"colour": "#ffaa44"}' },
      },
      additionalProperties: false,
    },
  },
];

export const MCP_RESOURCES = [
  {
    uri: 'ana://context/today',
    name: 'Today Context',
    description: 'Unified snapshot of health readiness, calendar, TickTick tasks, email briefing, workouts, and social radar.',
    mimeType: 'application/json',
  },
  {
    uri: 'ana://workout/plan',
    name: 'Workout Plan',
    description: 'Saved weekly hypertrophy/bodybuilding plan and recent workouts.',
    mimeType: 'application/json',
  },
  {
    uri: 'ana://lyfta/workouts',
    name: 'Lyfta Workouts & Schedule',
    description: 'Recent detailed Lyfta workouts (sets, reps, kg, RIR) and upcoming scheduled workouts.',
    mimeType: 'application/json',
  },
  {
    uri: 'ana://social/radar',
    name: 'Social Radar',
    description: 'Contacts due for a gentle check-in and full cadence list.',
    mimeType: 'application/json',
  },
];

async function runTool(env, name, args = {}) {
  switch (name) {
    case 'ana_get_context':
      return getUnifiedContext(env, getMode);
    case 'ana_plan_day': {
      const ctx = await getUnifiedContext(env, getMode);
      return buildDailyPlan(env, ctx, args);
    }
    case 'ana_schedule_block':
      return createCalendarEvent(env, args);
    case 'ana_build_workout_routine': {
      const ctx = await getUnifiedContext(env, getMode);
      const routine = await buildWorkoutRoutine(env, ctx, args);
      if (args.saveToSheet !== false && env.LIFE_LOG_URL) {
        const saved = await postLifeLog(env, 'saveWorkoutPlan', {
          days: routine.days,
          updatedBy: routine.source === 'gemini' ? 'gemini' : 'ana-hub',
        });
        routine.sheetSaved = Boolean(saved.ok);
      }
      if (args.pushToLyfta !== false && env.LYFTA_API_KEY) {
        routine.lyfta = await pushRoutineToLyfta(env, routine, {
          collectionId: args.collectionId,
          collectionTitle: args.collectionTitle,
        });
      }
      return routine;
    }
    case 'ana_lyfta_search_exercises':
      return searchLyftaExercises(env, args.search, args.limit);
    case 'ana_lyfta_progress':
      return getLyftaExerciseProgress(env, args.exercise_id, args.duration);
    case 'ana_lyfta_push_routine':
      return pushRoutineToLyfta(env, args, {
        collectionId: args.collectionId,
        collectionTitle: args.collectionTitle,
      });
    case 'ana_log_workout':
      return postLifeLog(env, 'logWorkout', args);
    case 'ana_social_checkin':
      return postLifeLog(env, 'logSocialCheckin', args);
    case 'ana_log_selfcare':
      return postLifeLog(env, 'logSelfCare', args);
    case 'ana_add_task':
      return addTickTickTask(env, args);
    case 'ana_organize_notes': {
      const ctx = await getUnifiedContext(env, getMode);
      return organizeHandwrittenNotes(env, ctx, {
        imageBase64: args.imageBase64,
        mimeType: args.mimeType,
        text: args.text,
      });
    }
    case 'ana_draft_email':
      return createEmailDraft(env, args);
    case 'ana_set_mode':
      return setMode(env, args.mode, args.applyLights !== false);
    case 'ana_control_lights': {
      if (args.action === 'list') {
        const [g, t] = await Promise.allSettled([listGoveeDevices(env), listTuyaDevices(env)]);
        return {
          govee: g.status === 'fulfilled' ? g.value : { error: String(g.reason?.message || g.reason) },
          tuya: t.status === 'fulfilled' ? t.value : { error: String(t.reason?.message || t.reason) },
        };
      }
      if (args.action === 'govee_control') {
        return controlGovee(env, { sku: args.sku, device: args.device, capability: args.capability });
      }
      if (args.action === 'tuya_control') {
        return controlTuya(env, args.tuyaDeviceId, args.tuyaBody || {});
      }
      throw new Error(`Unsupported lights action: ${args.action}`);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function readResource(env, uri) {
  if (uri === 'ana://context/today') {
    return getUnifiedContext(env, getMode);
  }
  if (uri === 'ana://workout/plan') {
    const snap = await getLifeLogSnapshot(env, 'snapshot');
    return { plan: snap.workoutPlan || [], recentWorkouts: snap.workoutsRecent || [] };
  }
  if (uri === 'ana://lyfta/workouts') {
    const [w, s] = await Promise.allSettled([getLyftaWorkouts(env, 10), getLyftaSchedule(env)]);
    return {
      workouts: w.status === 'fulfilled' ? w.value : { error: String(w.reason?.message || w.reason) },
      schedule: s.status === 'fulfilled' ? s.value : { error: String(s.reason?.message || s.reason) },
    };
  }
  if (uri === 'ana://social/radar') {
    return getLifeLogSnapshot(env, 'social');
  }
  throw new Error(`Unknown resource URI: ${uri}`);
}

export async function handleMcpRequest(env, rpc) {
  const id = rpc?.id ?? null;
  const method = rpc?.method;
  const params = rpc?.params || {};

  // Notifications carry no id and expect no JSON-RPC response body
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'tools/call') {
      const toolName = params.name;
      if (!MCP_TOOLS.some(t => t.name === toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }
      const data = await runTool(env, toolName, params.arguments || {});
      const isErr = data && data.ok === false;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          isError: Boolean(isErr),
        },
      };
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES } };
    }

    if (method === 'resources/read') {
      const uri = params.uri;
      const data = await readResource(env, uri);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(err?.message || err) }) }],
        isError: true,
      },
    };
  }
}
