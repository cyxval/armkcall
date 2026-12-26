// ARMKCALL Web Push Worker
// D1 binding: DB. Cron: * * * * * (Cloudflare Cron uses UTC).
// Each Push endpoint stores its OWN language, timezone, preferences and sent-state.

const SITE_ORIGIN = 'https://cyxval.github.io';
const APP_URL = 'https://cyxval.github.io/armkcall/';
const VAPID_SUBJECT = APP_URL;
const PAGE_SIZE = 1000;                 // round-robin scan size per Cron run
const MAX_SENDS_PER_RUN = 500;          // bounded push traffic per minute
const SEND_CONCURRENCY = 20;
const DUE_WINDOW_MINUTES = 10;
const MAX_BODY_BYTES = 12000;

const enc = (s) => new TextEncoder().encode(String(s));
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
const b64url = (value) => {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};
const fromB64url = (value) => {
  let s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const ES = { name: 'ECDSA', namedCurve: 'P-256' };

async function ensureSchema(db) {
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, data TEXT, sent TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, data TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  ]);
}

async function getVapidKeys(db) {
  let row = await db.prepare('SELECT data FROM keys WHERE id = 1').first();
  if (row?.data) {
    const parsed = JSON.parse(row.data);
    if (parsed?.priv?.d && parsed?.pub) return parsed;
    throw new Error('VAPID key record is incomplete; do not delete it without a backup.');
  }

  const pair = await crypto.subtle.generateKey(ES, true, ['sign', 'verify']);
  const created = {
    priv: await crypto.subtle.exportKey('jwk', pair.privateKey),
    pub: b64url(await crypto.subtle.exportKey('raw', pair.publicKey))
  };
  await db.prepare('INSERT OR IGNORE INTO keys (id, data) VALUES (1, ?)')
    .bind(JSON.stringify(created)).run();

  // Re-read after INSERT OR IGNORE, so concurrent first requests use the same pair.
  row = await db.prepare('SELECT data FROM keys WHERE id = 1').first();
  const persisted = JSON.parse(row.data);
  if (!persisted?.priv?.d || !persisted?.pub) throw new Error('Could not initialize VAPID keys.');
  return persisted;
}

async function init(db) {
  if (!db) throw new Error('D1 binding DB is missing.');
  await ensureSchema(db);
  return getVapidKeys(db);
}

async function hkdf(salt, ikm, info, length) {
  const material = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info }, material, length * 8
  );
  return new Uint8Array(bits);
}

async function encryptPush(subscription, text) {
  const userPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (userPublic.length !== 65 || authSecret.length < 16) {
    throw new Error('Invalid Push subscription encryption keys.');
  }

  const serverPair = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverPair.publicKey));
  const importedUserPublic = await crypto.subtle.importKey('raw', userPublic, EC, false, []);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: importedUserPublic }, serverPair.privateKey, 256
  );
  const shared = new Uint8Array(sharedBits);
  const ikm = await hkdf(
    authSecret,
    shared,
    join(enc('WebPush: info\0'), userPublic, serverPublic),
    32
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const iv = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, aesKey, join(enc(text), new Uint8Array([2]))
  ));

  // RFC 8291 aes128gcm record: salt(16) + rs(4096) + keyid length(65) + sender key + ciphertext.
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), serverPublic, ciphertext);
}

async function sendPush(keys, subscription, message) {
  const endpoint = new URL(subscription.endpoint);
  const header = b64url(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc(JSON.stringify({
    aud: endpoint.origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: VAPID_SUBJECT
  })));
  const unsigned = `${header}.${claims}`;
  const privateKey = await crypto.subtle.importKey('jwk', keys.priv, ES, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc(unsigned));
  const jwt = `${unsigned}.${b64url(signature)}`;

  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${keys.pub}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'normal'
    },
    body: await encryptPush(subscription, JSON.stringify(message))
  });
  return { status: response.status, retryAfter: response.headers.get('Retry-After') || '' };
}

const TEXT = [
  ['Запишите завтрак', 'Запишите обед', 'Запишите ужин', 'Пора выпить воды', 'Сегодня тренировка', 'Уведомления работают'],
  ['Log your breakfast', 'Log your lunch', 'Log your dinner', 'Time to drink water', 'Workout day today', 'Notifications work'],
  ['Գրանցեք նախաճաշը', 'Գրանցեք ճաշը', 'Գրանցեք ընթրիքը', 'Ժամանակն է ջուր խմել', 'Այսօր մարզման օր է', 'Ծանուցումներն աշխատում են']
];

function languageIndex(value) {
  if (value === 1 || value === '1' || value === 'en' || value === 'EN') return 1;
  if (value === 2 || value === '2' || value === 'hy' || value === 'HY' || value === 'hy-AM') return 2;
  return 0;
}

function makeMessage(lang, textIndex, tag, day) {
  const language = TEXT[languageIndex(lang)] || TEXT[0];
  const body = language[textIndex] || language[5];
  return {
    title: 'armkcall',
    body,
    tag: `armkcall-${tag}-${String(day || 'test').replace(/-/g, '')}`,
    url: APP_URL
  };
}

function validTime(value, fallback) {
  const time = String(value || fallback || '').trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : fallback;
}

function validTimezone(value) {
  const timezone = String(value || 'UTC').trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch (_) {
    return 'UTC';
  }
}

function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const defaults = ['09:00', '13:00', '19:00'];
  const meals = Array.isArray(cfg.meals) ? cfg.meals.slice(0, 3) : defaults;
  while (meals.length < 3) meals.push(defaults[meals.length]);
  const days = Array.isArray(cfg.days)
    ? [...new Set(cfg.days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))]
    : [];
  return {
    on: cfg.on !== false,
    meal: cfg.meal !== false,
    meals: meals.map((value, i) => validTime(value, defaults[i])),
    water: cfg.water !== false,
    every: Math.min(6, Math.max(1, Number(cfg.every) || 2)),
    from: validTime(cfg.from, '10:00'),
    to: validTime(cfg.to, '20:00'),
    goal: Math.min(10000, Math.max(250, Number(cfg.goal) || 2000)),
    workout: cfg.workout !== false,
    time: validTime(cfg.time, '12:00'),
    smart: cfg.smart !== false,
    days
  };
}

function normalizeDone(raw) {
  const done = raw && typeof raw === 'object' ? raw : {};
  const mealValues = Array.isArray(done.m)
    ? [...new Set(done.m.map(Number).filter((n) => [0, 2, 4].includes(n)))]
    : [];
  return {
    d: /^\d{4}-\d{2}-\d{2}$/.test(String(done.d || '')) ? String(done.d) : '',
    m: mealValues,
    w: Math.max(0, Math.min(50000, Number(done.w) || 0)),
    t: !!done.t
  };
}

function normalizePayload(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid sync payload.');
  const subscription = input.sub;
  const endpoint = String(subscription?.endpoint || input.endpoint || '');
  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.push.apple.com')) {
    throw new Error('Only Apple Web Push endpoints are accepted.');
  }
  if (!subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Push subscription is missing encryption keys.');
  }
  const p256dh = fromB64url(subscription.keys.p256dh);
  const auth = fromB64url(subscription.keys.auth);
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length < 16) {
    throw new Error('Push subscription contains invalid encryption keys.');
  }
  const lang = languageIndex(input.lang);
  return {
    endpoint,
    data: {
      sub: { endpoint, keys: { p256dh: String(subscription.keys.p256dh), auth: String(subscription.keys.auth) } },
      tz: validTimezone(input.tz),
      lang,
      cfg: normalizeConfig(input.cfg),
      done: normalizeDone(input.done)
    }
  };
}

const timeToMinutes = (time) => {
  const [hours, minutes] = validTime(time, '00:00').split(':').map(Number);
  return hours * 60 + minutes;
};

function due(subscriptionData, sentState, now = new Date()) {
  const x = subscriptionData;
  const timezone = validTimezone(x.tz);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const minuteNow = Number(parts.hour) * 60 + Number(parts.minute);
  const cfg = normalizeConfig(x.cfg);
  const done = x.done?.d === day ? normalizeDone(x.done) : { d: day, m: [], w: 0, t: false };
  const sent = sentState && typeof sentState === 'object' ? sentState : {};
  const output = [];

  const add = (id, at, textIndex, shouldSkip, legacyId = '') => {
    const minute = timeToMinutes(at);
    const alreadySent = sent[id] === day || (legacyId && sent[legacyId] === day);
    if (minuteNow >= minute && minuteNow < minute + DUE_WINDOW_MINUTES && !alreadySent && !(cfg.smart && shouldSkip)) {
      output.push({ id, day, textIndex });
    }
  };

  if (cfg.meal) {
    const mealCodes = [0, 2, 4];
    cfg.meals.forEach((time, index) => add(`meal-${index}`, time, index, done.m.includes(mealCodes[index]), `m${index}`));
  }

  if (cfg.water) {
    const start = timeToMinutes(cfg.from);
    const end = timeToMinutes(cfg.to);
    const interval = cfg.every * 60;
    if (end >= start) {
      for (let minute = start; minute <= end; minute += interval) {
        const hour = String(Math.floor(minute / 60)).padStart(2, '0');
        const min = String(minute % 60).padStart(2, '0');
        add(`water-${minute}`, `${hour}:${min}`, 3, done.w >= cfg.goal, `w${minute}`);
      }
    }
  }

  if (cfg.workout && cfg.days.length) {
    const utcDay = new Date(`${day}T12:00:00Z`).getUTCDay();
    const weekday = utcDay === 0 ? 7 : utcDay; // website format: Mon=1 ... Sun=7
    if (cfg.days.includes(weekday)) add('workout', cfg.time, 4, done.t, 't');
  }

  return output;
}

async function runWithConcurrency(items, concurrency, handler) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = index++;
      if (current >= items.length) return;
      await handler(items[current]);
    }
  });
  await Promise.all(workers);
}

async function scanBatch(db, cursor) {
  const first = await db.prepare(
    'SELECT endpoint, data, sent FROM subs WHERE endpoint > ? ORDER BY endpoint LIMIT ?'
  ).bind(cursor, PAGE_SIZE).all();
  const rows = [...(first.results || [])];
  if (rows.length < PAGE_SIZE && cursor) {
    const remaining = PAGE_SIZE - rows.length;
    const wrapped = await db.prepare(
      'SELECT endpoint, data, sent FROM subs WHERE endpoint <= ? ORDER BY endpoint LIMIT ?'
    ).bind(cursor, remaining).all();
    rows.push(...(wrapped.results || []));
  }
  return rows;
}

async function cron(env, scheduledTime) {
  const keys = await init(env.DB);
  const db = env.DB;
  const scheduledAt = new Date(Number(scheduledTime) || Date.now());
  const cursorRow = await db.prepare("SELECT value FROM meta WHERE key = 'scan_cursor'").first();
  const oldCursor = String(cursorRow?.value || '');
  const rows = await scanBatch(db, oldCursor);
  if (!rows.length) return { scanned: 0, sent: 0, expired: 0 };

  const queue = [];
  const perEndpoint = new Map();
  let nextCursor = oldCursor;

  for (const row of rows) {
    let data;
    let sent;
    try {
      data = JSON.parse(row.data || '{}');
      sent = JSON.parse(row.sent || '{}');
    } catch (error) {
      console.log('Invalid subscription row', row.endpoint, error.message);
      nextCursor = row.endpoint;
      continue;
    }
    const reminders = due(data, sent, scheduledAt);
    if (queue.length + reminders.length > MAX_SENDS_PER_RUN) break;
    nextCursor = row.endpoint;
    if (!reminders.length) continue;
    perEndpoint.set(row.endpoint, { sent, data });
    for (const reminder of reminders) queue.push({ endpoint: row.endpoint, reminder });
  }

  let sentCount = 0;
  let expiredCount = 0;
  const touched = new Set();
  const expired = new Set();

  await runWithConcurrency(queue, SEND_CONCURRENCY, async (job) => {
    if (expired.has(job.endpoint)) return;
    const record = perEndpoint.get(job.endpoint);
    if (!record) return;
    try {
      const result = await sendPush(
        keys,
        record.data.sub,
        makeMessage(record.data.lang, job.reminder.textIndex, job.reminder.id, job.reminder.day)
      );
      if (result.status >= 200 && result.status < 300) {
        record.sent[job.reminder.id] = job.reminder.day;
        touched.add(job.endpoint);
        sentCount++;
      } else if (result.status === 404 || result.status === 410) {
        expired.add(job.endpoint);
        expiredCount++;
      } else {
        console.log('Push delivery failed', result.status, result.retryAfter || '');
      }
    } catch (error) {
      console.log('Push send error', job.endpoint, error.message);
    }
  });

  const writes = [];
  for (const endpoint of expired) {
    writes.push(db.prepare('DELETE FROM subs WHERE endpoint = ?').bind(endpoint));
  }
  for (const endpoint of touched) {
    if (!expired.has(endpoint)) {
      writes.push(db.prepare('UPDATE subs SET sent = ? WHERE endpoint = ?')
        .bind(JSON.stringify(perEndpoint.get(endpoint).sent), endpoint));
    }
  }
  if (writes.length) await db.batch(writes);

  await db.prepare(
    "INSERT INTO meta (key, value) VALUES ('scan_cursor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(nextCursor).run();

  return { scanned: rows.length, queued: queue.length, sent: sentCount, expired: expiredCount };
}

function response(body, status, origin) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  if (origin === SITE_ORIGIN) headers.set('Access-Control-Allow-Origin', SITE_ORIGIN);
  return new Response(JSON.stringify(body), { status, headers });
}

function plain(text, status, origin) {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  if (origin === SITE_ORIGIN) headers.set('Access-Control-Allow-Origin', SITE_ORIGIN);
  return new Response(text, { status, headers });
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env, event?.scheduledTime).catch((error) => {
      console.log('Cron error', error?.stack || error?.message || String(error));
    }));
  },

  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') {
      if (origin !== SITE_ORIGIN) return plain('forbidden', 403, '');
      return plain('', 204, origin);
    }
    if (origin && origin !== SITE_ORIGIN) return plain('forbidden', 403, '');

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      const keys = await init(env.DB);
      if (request.method === 'GET' && path === '/key') return plain(keys.pub, 200, origin || SITE_ORIGIN);
      if (request.method === 'GET' && path === '/') return plain('armkcall push ok', 200, origin || SITE_ORIGIN);
      if (request.method === 'GET' && path === '/health') {
        const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM subs').first();
        return response({ ok: true, service: 'armkcall-push', subscriptions: Number(count?.count || 0) }, 200, origin);
      }
      if (request.method !== 'POST') return plain('method not allowed', 405, origin);
      if (origin !== SITE_ORIGIN) return plain('forbidden: expected ARMKCALL site origin', 403, '');

      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return plain('too big', 413, origin);
      const input = JSON.parse(raw || '{}');

      if (path === '/sync') {
        const normalized = normalizePayload(input);
        await env.DB.prepare(
          "INSERT INTO subs (endpoint, data, sent) VALUES (?, ?, '{}') ON CONFLICT(endpoint) DO UPDATE SET data = excluded.data"
        ).bind(normalized.endpoint, JSON.stringify(normalized.data)).run();
        return plain('ok', 200, origin);
      }

      if (path === '/off') {
        const endpoint = String(input.endpoint || input.sub?.endpoint || '');
        const parsed = new URL(endpoint);
        if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.push.apple.com')) {
          return plain('invalid endpoint', 400, origin);
        }
        await env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(endpoint).run();
        return plain('ok', 200, origin);
      }

      if (path === '/test') {
        const endpoint = String(input.endpoint || input.sub?.endpoint || '');
        const row = await env.DB.prepare('SELECT data FROM subs WHERE endpoint = ?').bind(endpoint).first();
        if (!row) return plain('subscription not found; sync first', 404, origin);
        const data = JSON.parse(row.data);
        const result = await sendPush(keys, data.sub, makeMessage(data.lang, 5, 'test', Date.now()));
        if (result.status === 404 || result.status === 410) {
          await env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(endpoint).run();
        }
        if (result.status >= 200 && result.status < 300) return plain('ok', 200, origin);
        return response({ error: 'push delivery failed', status: result.status, retryAfter: result.retryAfter || null }, 502, origin);
      }

      return plain('not found', 404, origin);
    } catch (error) {
      console.log('Request error', error?.stack || error?.message || String(error));
      return response({ error: error?.message || 'internal error' }, 500, origin);
    }
  }
};
