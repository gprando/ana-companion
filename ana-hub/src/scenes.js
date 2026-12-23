/**
 * ANA Hub — mode presets (scenes) coordinating Govee + Deltaco lamps and active state.
 */
import { listGoveeDevices, controlGovee, listTuyaDevices, controlTuya } from './connectors.js';

export const MODES = {
  wake: {
    id: 'wake',
    emoji: '🌅',
    label: 'Wake Up',
    description: 'Bright cool-warm morning light to gently lift alertness.',
    govee: { on: true, brightness: 85, kelvin: 4800 },
    tuya: { on: true, white: 'cool' },
  },
  focus: {
    id: 'focus',
    emoji: '🧠',
    label: 'Focus',
    description: 'Clean steady light for deep work and low sensory noise.',
    govee: { on: true, brightness: 75, kelvin: 4200 },
    tuya: { on: true, white: 'cool' },
  },
  gym: {
    id: 'gym',
    emoji: '🏋️',
    label: 'Gym',
    description: 'High-energy bright lighting for warm-up and training.',
    govee: { on: true, brightness: 100, kelvin: 5500 },
    tuya: { on: true, white: 'cool' },
  },
  decompress: {
    id: 'decompress',
    emoji: '🌿',
    label: 'Decompress',
    description: 'Soft warm glow after work or socializing to reset the nervous system.',
    govee: { on: true, brightness: 45, kelvin: 2700 },
    tuya: { on: true, white: 'warm' },
  },
  'wind-down': {
    id: 'wind-down',
    emoji: '🌙',
    label: 'Wind Down',
    description: 'Dim amber light for evening reflection and sleep prep.',
    govee: { on: true, brightness: 22, kelvin: 2200 },
    tuya: { on: true, white: 'warm' },
  },
  sleep: {
    id: 'sleep',
    emoji: '😴',
    label: 'Sleep',
    description: 'Lights off for restorative sleep.',
    govee: { on: false },
    tuya: { on: false },
  },
};

const STATE_KEY = 'ana_active_mode';

export async function getMode(env) {
  if (env?.ANA_STATE && typeof env.ANA_STATE.get === 'function') {
    const raw = await env.ANA_STATE.get(STATE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && MODES[parsed.mode]) return { ...MODES[parsed.mode], updatedAt: parsed.updatedAt || null };
      } catch { /* fall through */ }
    }
  }
  return { ...MODES.wake, updatedAt: null };
}

export async function setMode(env, modeId, applyLights = true) {
  const normalized = String(modeId || '').trim().toLowerCase();
  const scene = MODES[normalized];
  if (!scene) {
    return { ok: false, error: `Unknown mode "${modeId}". Valid modes: ${Object.keys(MODES).join(', ')}` };
  }
  const updatedAt = new Date().toISOString();
  if (env?.ANA_STATE && typeof env.ANA_STATE.put === 'function') {
    await env.ANA_STATE.put(STATE_KEY, JSON.stringify({ mode: scene.id, updatedAt }));
  }

  const lightResults = { govee: [], tuya: [] };
  if (applyLights) {
    const [gRes, tRes] = await Promise.allSettled([
      applyGoveeScene(env, scene.govee),
      applyTuyaScene(env, scene.tuya),
    ]);
    lightResults.govee = gRes.status === 'fulfilled' ? gRes.value : [{ ok: false, error: String(gRes.reason?.message || gRes.reason) }];
    lightResults.tuya = tRes.status === 'fulfilled' ? tRes.value : [{ ok: false, error: String(tRes.reason?.message || tRes.reason) }];
  }

  return {
    ok: true,
    mode: scene.id,
    label: scene.label,
    emoji: scene.emoji,
    description: scene.description,
    updatedAt,
    appliedLights: Boolean(applyLights),
    lightResults,
  };
}

async function applyGoveeScene(env, target) {
  const list = await listGoveeDevices(env);
  if (!list.configured || !list.devices.length) return [];
  const calls = list.devices.map(async d => {
    const powerRes = await controlGovee(env, {
      sku: d.sku,
      device: d.device,
      capability: {
        type: 'devices.capabilities.on_off',
        instance: 'powerSwitch',
        value: target.on ? 1 : 0,
      },
    });
    if (target.on && target.brightness && d.capabilities.includes('brightness')) {
      await controlGovee(env, {
        sku: d.sku,
        device: d.device,
        capability: {
          type: 'devices.capabilities.range',
          instance: 'brightness',
          value: target.brightness,
        },
      }).catch(() => {});
    }
    if (target.on && target.kelvin && d.capabilities.includes('colorTemperatureK')) {
      await controlGovee(env, {
        sku: d.sku,
        device: d.device,
        capability: {
          type: 'devices.capabilities.color_setting',
          instance: 'colorTemperatureK',
          value: target.kelvin,
        },
      }).catch(() => {});
    }
    return { device: d.name, ok: powerRes.ok };
  });
  return Promise.all(calls);
}

async function applyTuyaScene(env, target) {
  const list = await listTuyaDevices(env);
  if (!list.configured || !list.devices.length) return [];
  const lamps = list.devices.filter(d => d.kind === 'lamp');
  return Promise.all(
    lamps.map(async d => {
      const res = await controlTuya(env, d.id, target.on ? { on: true, white: target.white || 'warm' } : { on: false });
      return { device: d.name, ok: res.ok };
    })
  );
}
