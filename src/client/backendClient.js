import { BackendError } from '../utils/errors.js';

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL || 'http://localhost:3001';
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS) || 8000;
const MAX_RETRIES = 1;

const TRANSIENT_CODES = new Set(['ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT']);

function log(level, msg, meta) {
  const logLevel = process.env.LOG_LEVEL || 'info';
  const levels = { debug: 0, info: 1, warn: 2, error: 3 };
  if (levels[level] >= (levels[logLevel] ?? 1)) {
    console.error(JSON.stringify({ level, msg, ...meta, ts: new Date().toISOString() }));
  }
}

async function request(method, path, { body, retries = 0 } = {}) {
  const url = `${BACKEND_BASE_URL}${path}`;
  log('debug', `${method} ${path}`, { attempt: retries + 1 });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    };
    if (body) opts.body = JSON.stringify(body);

    const res = await fetch(url, opts);

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new BackendError(`Backend responded ${res.status}: ${text}`, {
        status: res.status,
        endpoint: path,
      });
    }

    return await res.json();
  } catch (err) {
    if (err instanceof BackendError) {
      // Don't retry 4xx/5xx
      if (err.status && err.status < 500) throw err;
      if (err.status >= 500 && retries < MAX_RETRIES) {
        log('warn', `Retrying ${path} after 5xx`, { status: err.status });
        return request(method, path, { body, retries: retries + 1 });
      }
      throw err;
    }

    // Transient network errors — retry once
    const code = err.cause?.code || err.code;
    if (TRANSIENT_CODES.has(code) && retries < MAX_RETRIES) {
      log('warn', `Retrying ${path} after ${code}`);
      return request(method, path, { body, retries: retries + 1 });
    }

    throw new BackendError(`Request to ${path} failed: ${err.message}`, {
      endpoint: path,
      cause: err,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch multiple endpoints in parallel. Returns { name: { data?, error? } }.
 */
export async function fetchParallel(endpoints) {
  const entries = Object.entries(endpoints);
  const results = await Promise.allSettled(
    entries.map(([, path]) => request('GET', path))
  );

  const out = {};
  entries.forEach(([name], i) => {
    const r = results[i];
    out[name] = r.status === 'fulfilled'
      ? { data: r.value }
      : { error: r.reason };
  });
  return out;
}

export async function get(path) {
  return request('GET', path);
}

export async function post(path, body) {
  return request('POST', path, { body });
}
