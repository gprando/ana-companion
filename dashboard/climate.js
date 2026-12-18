/* ══════════════════════════════════════════════
   CLIMATE — room temperature + humidity
   Sources, first one configured wins:
     1. Sensor relay URL (ana_sensor_url, e.g. the Home Assistant relay in
        dashboard/home-assistant/ or the Aqara relay) or ANA_CONFIG.sensorUrl,
        returning {temperature, humidity, label}
     2. SmartThings (Samsung TV hub): ana_st_token, optional ana_st_device
        API: https://developer.smartthings.com/docs/api/public
   window.anaReadClimate() resolves to {temperature, humidity, label}
   or throws an Error whose message is shown on the card.
══════════════════════════════════════════════ */
(function () {
  const ST = 'https://api.smartthings.com/v1';
  const ls = window.localStorage;

  async function st(path) {
    const token = (ls.getItem('ana_st_token') || '').trim();
    let res;
    try {
      res = await fetch(ST + path, { headers: { Authorization: 'Bearer ' + token } });
    } catch {
      throw new Error('SmartThings unreachable');
    }
    if (res.status === 401) throw new Error('SmartThings key expired — new one in setup');
    if (res.status === 403) throw new Error('SmartThings key needs the devices read scope');
    if (!res.ok) throw new Error('SmartThings error ' + res.status);
    return res.json();
  }

  // Find a device that reports temperature; remember it so we only search once.
  async function findSensor() {
    const saved = (ls.getItem('ana_st_device') || '').trim();
    if (saved) return saved;
    const data = await st('/devices?capability=temperatureMeasurement');
    const items = data.items || [];
    if (!items.length) throw new Error('No temperature sensor in SmartThings');
    // Prefer one that also has humidity
    const best = items.find(d => JSON.stringify(d.components || []).includes('relativeHumidityMeasurement')) || items[0];
    ls.setItem('ana_st_device', best.deviceId);
    ls.setItem('ana_st_device_label', best.label || best.name || '');
    return best.deviceId;
  }

  async function fromSmartThings() {
    const id = await findSensor();
    const s = await st('/devices/' + encodeURIComponent(id) + '/status');
    const main = (s.components && s.components.main) || {};
    const t = main.temperatureMeasurement && main.temperatureMeasurement.temperature;
    const h = main.relativeHumidityMeasurement && main.relativeHumidityMeasurement.humidity;
    if (!t || t.value == null) throw new Error('Sensor has no temperature yet');
    let temp = Number(t.value);
    if (t.unit === 'F') temp = (temp - 32) * 5 / 9;
    return {
      temperature: Math.round(temp * 10) / 10,
      humidity: h && h.value != null ? Math.round(Number(h.value)) : null,
      label: ls.getItem('ana_st_device_label') || '',
    };
  }

  async function fromUrl(url) {
    let res;
    try { res = await fetch(url); } catch { throw new Error('Sensor relay unreachable'); }
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.error) throw new Error(d.error || ('Sensor relay error ' + res.status));
    return { temperature: d.temperature, humidity: d.humidity, label: d.label || '' };
  }

  window.anaReadClimate = async function () {
    const url = (ls.getItem('ana_sensor_url') || '').trim() ||
                (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.sensorUrl);
    if (url) return fromUrl(url);
    if ((ls.getItem('ana_st_token') || '').trim()) return fromSmartThings();
    throw new Error('Sensor offline');
  };
})();
