/**
 * ANA Hub — Lyfta REST API connector (free personal API key).
 * Docs: https://my.lyfta.app/community/api
 *
 * Reads detailed workouts (sets, reps, weight, RIR), exercise catalog, progress,
 * collections, templates, and upcoming schedule.
 * Writes workout collections and templates directly into the user's Lyfta app.
 *
 * NOTE: Lyfta intentionally uses the legacy spelling `excercise_name` in both
 * workout responses and POST /api/v1/templates payloads. Keep that spelling exact!
 */

const LYFTA_BASE = 'https://my.lyfta.app';

function durationToMinutes(hhmmss) {
  if (!hhmmss) return 0;
  const parts = String(hhmmss).split(':').map(Number);
  if (parts.length === 3 && parts.every(n => Number.isFinite(n))) {
    return Math.round(parts[0] * 60 + parts[1] + parts[2] / 60);
  }
  if (parts.length === 2 && parts.every(n => Number.isFinite(n))) {
    return Math.round(parts[0] + parts[1] / 60);
  }
  return 0;
}

export async function lyftaFetch(env, path, opts = {}) {
  const apiKey = env?.LYFTA_API_KEY;
  if (!apiKey) {
    throw new Error('LYFTA_API_KEY is not configured');
  }
  const res = await fetch(LYFTA_BASE + path, {
    ...opts,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    signal: opts.signal || AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(`Lyfta ${path} returned non-JSON (HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new Error(`Lyfta ${path} -> HTTP ${res.status}: ${data?.message || text.slice(0, 140)}`);
  }
  if (data && data.status === false) {
    throw new Error(String(data.message || `Lyfta ${path} returned status=false`));
  }
  return data;
}

export async function getLyftaWorkouts(env, limit = 10, page = 1) {
  if (!env?.LYFTA_API_KEY) return { configured: false, workouts: [] };
  const qs = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))), page: String(page) });
  const data = await lyftaFetch(env, `/api/v1/workouts?${qs.toString()}`);
  const workouts = (data.workouts || []).map(w => ({
    id: String(w.id ?? ''),
    title: String(w.title || 'Workout'),
    start: w.workout_perform_date || null,
    duration: w.workout_duration || null,
    durationMin: durationToMinutes(w.workout_duration),
    totalVolume: Number(w.total_volume ?? w.totalLiftedWeight ?? 0) || 0,
    weightUnit: w.weight_unit || 'kg',
    source: 'lyfta',
    type: 'strength',
    exercises: (w.exercises || []).map(ex => ({
      exerciseId: ex.exercise_id,
      name: ex.excercise_name || ex.exercise_name || 'Exercise',
      type: ex.exercise_type || 'weight_reps',
      restSec: Number(ex.exercise_rest_time) || 0,
      sets: (ex.sets || []).map(s => ({
        weight: s.weight ?? '',
        reps: s.reps ?? '',
        rir: s.rir ?? '',
        completed: s.is_completed !== false,
      })),
    })),
  }));
  return {
    configured: true,
    totalRecords: data.total_records ?? workouts.length,
    workouts,
  };
}

export async function getLyftaSchedule(env, from, to) {
  if (!env?.LYFTA_API_KEY) return { configured: false, workouts: [] };
  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  const path = qs.toString() ? `/api/v1/schedule?${qs.toString()}` : '/api/v1/schedule';
  const data = await lyftaFetch(env, path);
  return { configured: true, workouts: data.workouts || [] };
}

export async function getLyftaCollections(env, limit = 20, page = 1) {
  if (!env?.LYFTA_API_KEY) return { configured: false, collections: [] };
  const qs = new URLSearchParams({ limit: String(limit), page: String(page) });
  const data = await lyftaFetch(env, `/api/v1/collections?${qs.toString()}`);
  return { configured: true, collections: data.collections || [] };
}

export async function getLyftaTemplates(env, limit = 20, page = 1) {
  if (!env?.LYFTA_API_KEY) return { configured: false, templates: [] };
  const qs = new URLSearchParams({ limit: String(limit), page: String(page) });
  const data = await lyftaFetch(env, `/api/v1/templates?${qs.toString()}`);
  return { configured: true, templates: data.templates || [] };
}

export async function searchLyftaExercises(env, search = '', limit = 5, offset = 0) {
  if (!env?.LYFTA_API_KEY) return { configured: false, results: [] };
  const qs = new URLSearchParams({
    search: String(search || '').trim(),
    limit: String(Math.min(50, Math.max(1, Number(limit) || 5))),
    offset: String(Math.max(0, Number(offset) || 0)),
  });
  const data = await lyftaFetch(env, `/api/v1/exercises/library?${qs.toString()}`);
  const results = data?.data?.results || data?.results || [];
  return { configured: true, results, pagination: data?.data?.pagination || null };
}

export async function getLyftaExerciseProgress(env, exerciseId, duration = 90) {
  if (!env?.LYFTA_API_KEY) return { configured: false, data: [] };
  if (!exerciseId) return { ok: false, configured: true, error: 'exercise_id is required' };
  const qs = new URLSearchParams({
    exercise_id: String(exerciseId),
    duration: String(Math.max(1, Number(duration) || 90)),
  });
  const data = await lyftaFetch(env, `/api/v1/exercises/progress?${qs.toString()}`);
  return {
    configured: true,
    weightUnit: data.weight_unit || 'kg',
    data: data.data || [],
  };
}

export async function createLyftaCollection(env, { title, description = '', goal = 'hypertrophy' }) {
  if (!env?.LYFTA_API_KEY) return { ok: false, configured: false, error: 'LYFTA_API_KEY not configured' };
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return { ok: false, error: 'collection title is required' };
  const data = await lyftaFetch(env, '/api/v1/collections', {
    method: 'POST',
    body: JSON.stringify({
      collection: {
        title: cleanTitle.slice(0, 100),
        description: String(description || '').slice(0, 400),
        goal: String(goal || 'hypertrophy').slice(0, 60),
      },
    }),
  });
  return { ok: true, data: data.data || data };
}

export async function createLyftaTemplate(env, { collectionId, workout }) {
  if (!env?.LYFTA_API_KEY) return { ok: false, configured: false, error: 'LYFTA_API_KEY not configured' };
  const colId = Number(collectionId);
  if (!Number.isFinite(colId) || colId <= 0) return { ok: false, error: 'valid integer collectionId is required' };
  if (!workout || typeof workout !== 'object') return { ok: false, error: 'workout object is required' };
  const data = await lyftaFetch(env, '/api/v1/templates', {
    method: 'POST',
    body: JSON.stringify({ collectionId: colId, workout }),
  });
  return { ok: true, data: data.data || data };
}

/**
 * Parse a rep specification such as "8-12", "10", or "10 each" into Lyfta's string-typed fields.
 */
export function parseRepSpec(repsStr) {
  const s = String(repsStr ?? '').trim();
  const range = s.match(/(\d+)\s*[-–to]+\s*(\d+)/i);
  if (range) {
    return { isRange: true, from_reps: range[1], to_reps: range[2] };
  }
  const single = s.match(/(\d+)/);
  if (single) {
    return { isRange: false, reps: single[1] };
  }
  return { isRange: false, reps: '10' };
}

function pickBestCatalogMatch(results, query) {
  if (!Array.isArray(results) || !results.length) return null;
  const q = String(query || '').trim().toLowerCase();
  const exact = results.find(r => String(r.name || '').trim().toLowerCase() === q);
  if (exact) return exact;
  const starts = results.find(r => String(r.name || '').trim().toLowerCase().startsWith(q));
  if (starts) return starts;
  const contains = results.find(r => String(r.name || '').trim().toLowerCase().includes(q));
  if (contains) return contains;
  return results[0];
}

export async function resolveLyftaExercise(env, name) {
  const clean = String(name || '').trim();
  if (!clean) return null;

  const first = await searchLyftaExercises(env, clean, 5);
  const direct = pickBestCatalogMatch(first.results, clean);
  if (direct) return direct;

  // Retry once using the last 2 words (e.g. "Incline Dumbbell Press" -> "Dumbbell Press")
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    const fallbackQuery = words.slice(-2).join(' ');
    const retry = await searchLyftaExercises(env, fallbackQuery, 5);
    return pickBestCatalogMatch(retry.results, fallbackQuery);
  }
  return null;
}

/**
 * Push a multi-day routine object (from planner.js or custom agent payload) directly to Lyfta.
 * Creates a new collection unless opts.collectionId is supplied, resolves exercise names against
 * the Lyfta catalog, formats sets with string values per Lyfta's contract, and creates templates.
 */
export async function pushRoutineToLyfta(env, routine, opts = {}) {
  if (!env?.LYFTA_API_KEY) {
    return { ok: false, configured: false, error: 'LYFTA_API_KEY not configured' };
  }
  const days = Array.isArray(routine?.days) ? routine.days : [];
  if (!days.length) {
    return { ok: false, configured: true, error: 'routine.days must be a non-empty array' };
  }

  let collectionId = Number(opts.collectionId || 0);
  let collectionTitle = opts.collectionTitle || `ANA · ${routine.goal || 'AI Plan'}`.slice(0, 60);
  if (!Number.isFinite(collectionId) || collectionId <= 0) {
    const created = await createLyftaCollection(env, {
      title: collectionTitle,
      description: routine.recoveryNote || 'Generated by ANA Companion AI',
      goal: 'hypertrophy',
    });
    if (!created.ok) return { ok: false, configured: true, error: created.error || 'Could not create Lyfta collection' };
    collectionId = Number(created.data?.id);
    if (!Number.isFinite(collectionId) || collectionId <= 0) {
      return { ok: false, configured: true, error: 'Lyfta did not return a valid collection id' };
    }
  }

  const createdTemplates = [];
  const unmatchedExercises = [];

  for (const day of days.slice(0, 7)) {
    const lyftaExercises = [];
    for (const ex of Array.isArray(day.exercises) ? day.exercises : []) {
      const match = await resolveLyftaExercise(env, ex.name).catch(() => null);
      if (!match) {
        unmatchedExercises.push({ day: day.splitName || day.dayOfWeek, name: ex.name });
        continue;
      }

      const setCount = Math.min(10, Math.max(1, Number(ex.sets) || 3));
      const repSpec = parseRepSpec(ex.reps);
      const sets = Array.from({ length: setCount }, () => {
        const setObj = {
          set_type_id: 0,
          weight: ex.weight !== undefined && ex.weight !== null ? String(ex.weight) : '',
        };
        if (repSpec.isRange) {
          setObj.from_reps = repSpec.from_reps;
          setObj.to_reps = repSpec.to_reps;
        } else {
          setObj.reps = repSpec.reps;
        }
        if (ex.rir !== undefined && ex.rir !== null && ex.rir !== '') {
          setObj.rir = String(ex.rir);
        }
        return setObj;
      });

      const noteParts = [];
      if (ex.progressionCue) noteParts.push(String(ex.progressionCue));
      if (ex.swapOption) noteParts.push(`Swap: ${ex.swapOption}`);

      lyftaExercises.push({
        exercise_id: Number(match.id) || 0,
        excercise_name: String(match.name || ex.name), // intentional Lyfta legacy spelling
        exercise_type: String(match.exercise_type || 'weight_reps'),
        exercise_image: String(match.image_name || ''),
        exercise_note: noteParts.join(' · ').slice(0, 300),
        exercise_rest_time: Math.max(0, Math.round(Number(ex.restSec) || 90)),
        exercise_superset_id: 0,
        is_rep_range_active: repSpec.isRange,
        sets,
      });
    }

    const title = [day.dayOfWeek, day.splitName].filter(Boolean).join(' — ').slice(0, 100) || 'ANA Workout';
    const tplRes = await createLyftaTemplate(env, {
      collectionId,
      workout: {
        title,
        description: String(day.focusMuscles || '').slice(0, 200),
        note: routine.recoveryNote ? String(routine.recoveryNote).slice(0, 300) : '',
        exercises: lyftaExercises,
      },
    });
    if (tplRes.ok) {
      createdTemplates.push({
        id: tplRes.data?.id,
        title,
        exerciseCount: lyftaExercises.length,
      });
    }
  }

  return {
    ok: createdTemplates.length > 0,
    configured: true,
    collectionId,
    collectionTitle,
    createdTemplates,
    unmatchedExercises,
  };
}
