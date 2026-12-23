/**
 * ANA Hub — authentication and CORS helpers (Web Standards, Worker + Node 22 compatible).
 */

const encoder = new TextEncoder();

async function sha256Bytes(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(value || ''))));
}

/**
 * Constant-time token comparison by hashing both inputs to 32-byte SHA-256 digests first.
 */
export async function verifyToken(provided, expected) {
  if (!expected || !provided) return false;
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expected)]);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  // Constant-time fallback when running under Node 22 Web Crypto without subtle.timingSafeEqual
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Extract bearer token from Authorization header or X-Ana-Token header.
 */
export function extractToken(request) {
  const auth = request.headers.get('Authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (match && match[1]) return match[1].trim();
  const xTok = request.headers.get('X-Ana-Token');
  return xTok ? xTok.trim() : '';
}

/**
 * Build CORS headers allowing configured comma-separated origins (default: https://gprando.github.io).
 */
export function corsHeaders(origin, allowedOriginEnv) {
  const raw = allowedOriginEnv || 'https://gprando.github.io';
  const allowed = raw.split(',').map(s => s.trim()).filter(Boolean);
  const match = origin && (allowed.includes('*') || allowed.includes(origin)) ? origin : 'null';
  return {
    'Access-Control-Allow-Origin': match,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Ana-Token, Mcp-Session-Id',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}
