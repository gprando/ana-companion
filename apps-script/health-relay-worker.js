/**
 * ANA Health relay (Cloudflare Worker, free plan)
 *
 * Why: Apps Script answers every POST with a 302 redirect. Some apps, such as
 * HC Webhook, follow it with another POST and get HTTP 405, so they mark the
 * sync as failed and keep re-sending. This worker takes the phone's POST,
 * forwards it to Apps Script without following the redirect as a POST, and
 * answers the phone with a clean 200 when the script stored the data.
 *
 * Secret (Worker › Settings › Variables and Secrets):
 *   SCRIPT_URL  your health Apps Script web app link ending in /exec
 *
 * Phone webhook URL:  https://<worker>.workers.dev/?token=YOUR_HEALTH_TOKEN
 */
export default {
  async fetch(req, env) {
    if (req.method === 'GET') return new Response('ANA health relay is running', { status: 200 });
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    if (!env.SCRIPT_URL) return json({ ok: false, error: 'SCRIPT_URL secret is missing' }, 500);

    const token = new URL(req.url).searchParams.get('token') || '';
    const target = new URL(env.SCRIPT_URL);
    target.searchParams.set('token', token);
    const body = await req.text();

    // 1) POST to Apps Script. It runs doPost, then answers 302 with the result's address.
    let res = await fetch(target.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'manual',
    });
    // 2) Read the result with GET, as browsers do.
    const loc = res.headers.get('Location');
    if (res.status >= 300 && res.status < 400 && loc) res = await fetch(loc);

    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (data && data.ok) return json(data, 200);
    if (data && data.error === 'unauthorized') return json(data, 401);
    return json({ ok: false, error: 'Apps Script answered ' + res.status, detail: text.slice(0, 300) }, 502);
  },
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}
