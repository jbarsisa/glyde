// Local stand-in for the Supabase API gateway, used only for end-to-end testing.
// /auth/v1  -> real Supabase Auth (GoTrue) on :9999
// /rest/v1  -> real PostgREST on :3000
// /storage/v1 -> minimal storage API that enforces the same storage.objects RLS policies
// /realtime/v1 -> minimal Phoenix-protocol realtime: postgres_changes checked against RLS, plus broadcast
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { WebSocketServer } from 'ws';

const SECRET = process.env.JWT_SECRET;
const DB = process.env.DB_URL;
const DATA = '/tmp/sb/storage-data';
fs.mkdirSync(DATA, { recursive: true });
const pool = new pg.Pool({ connectionString: DB, max: 10 });

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD');
  res.setHeader('Access-Control-Expose-Headers', '*');
}

function proxy(req, res, port, prefix) {
  const target = req.url.slice(prefix.length) || '/';
  const p = http.request({ host: '127.0.0.1', port, path: target, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
    const headers = { ...r.headers };
    delete headers['access-control-allow-origin'];
    res.writeHead(r.statusCode, headers);
    r.pipe(res);
  });
  p.on('error', (e) => {
    res.writeHead(502);
    res.end(String(e));
  });
  req.pipe(p);
}

function claims(req) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!tok) return null;
  try {
    return jwt.verify(tok, SECRET);
  } catch {
    return null;
  }
}

async function asUser(sub, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub]);
    await c.query('set local role authenticated');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function storage(req, res) {
  const cl = claims(req);
  if (!cl?.sub) return send(res, 401, { message: 'Unauthorized' });
  const m = req.url.match(/^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/([^?]+)/);
  if (!m) return send(res, 404, { message: 'Not found' });
  const bucket = decodeURIComponent(m[1]);
  const name = decodeURIComponent(m[2]);
  const file = path.join(DATA, bucket, name.replace(/\.\./g, ''));
  if (req.method === 'POST' || req.method === 'PUT') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try {
      await asUser(cl.sub, (c) => c.query('insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)', [bucket, name, cl.sub]));
    } catch (e) {
      return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat(chunks));
    return send(res, 200, { Key: `${bucket}/${name}`, Id: name });
  }
  if (req.method === 'GET') {
    const rows = await asUser(cl.sub, (c) => c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name])).catch(() => ({ rows: [] }));
    if (!rows.rows.length || !fs.existsSync(file)) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(fs.readFileSync(file));
  }
  send(res, 405, {});
}

function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.url.startsWith('/auth/v1')) return proxy(req, res, 9999, '/auth/v1');
  if (req.url.startsWith('/verify')) return proxy(req, res, 9999, '');
  if (req.url.startsWith('/rest/v1')) return proxy(req, res, 3000, '/rest/v1');
  if (req.url.startsWith('/storage/v1')) return storage(req, res).catch((e) => send(res, 500, { message: String(e) }));
  send(res, 404, { message: 'no route' });
});

// ---------- realtime ----------
const wss = new WebSocketServer({ noServer: true });
const sockets = new Set();
server.on('upgrade', (req, sock, head) => {
  if (!req.url.startsWith('/realtime/v1/websocket')) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const v2 = /vsn=2/.test(req.url);
  const state = { ws, topics: new Map(), v2 };
  sockets.add(state);
  const out = (topic, event, payload, ref = null, joinRef = null) => {
    ws.send(v2 ? JSON.stringify([joinRef, ref, topic, event, payload]) : JSON.stringify({ topic, event, payload, ref, join_ref: joinRef }));
  };
  state.out = out;
  ws.on('message', async (raw, isBinary) => {
    let msg;
    if (isBinary) {
      // realtime-js "user broadcast push": kind, lengths, then join_ref, ref, topic, event, metadata, payload
      const b = Buffer.from(raw);
      if (b[0] !== 3) return;
      const [jl, rl, tl, el, ml, encType] = [b[1], b[2], b[3], b[4], b[5], b[6]];
      let o = 7;
      const take = (n) => b.subarray(o, (o += n)).toString('utf8');
      const jr = take(jl), r = take(rl), topic = take(tl), ev = take(el);
      take(ml);
      const body = b.subarray(o);
      const userPayload = encType === 1 ? JSON.parse(body.toString('utf8') || '{}') : {};
      msg = { join_ref: jr || null, ref: r || null, topic, event: 'broadcast', payload: { type: 'broadcast', event: ev, payload: userPayload } };
    } else try {
      const j = JSON.parse(raw.toString());
      msg = Array.isArray(j) ? { join_ref: j[0], ref: j[1], topic: j[2], event: j[3], payload: j[4] } : j;
    } catch {
      return;
    }
    const { topic, event, payload, ref, join_ref } = msg;
    if (topic === 'phoenix' && event === 'heartbeat') return out('phoenix', 'phx_reply', { status: 'ok', response: {} }, ref);
    if (event === 'phx_join') {
      const cfg = payload?.config ?? {};
      let sub = null;
      try {
        sub = jwt.verify(payload?.access_token ?? '', SECRET).sub;
      } catch {}
      const changes = (cfg.postgres_changes ?? []).map((c, i) => ({ ...c, id: 1000 + i }));
      state.topics.set(topic, { sub, changes, joinRef: join_ref ?? ref, selfBroadcast: Boolean(cfg.broadcast?.self) });
      out(topic, 'phx_reply', { status: 'ok', response: { postgres_changes: changes } }, ref, join_ref);
      if (changes.length) out(topic, 'system', { status: 'ok', message: 'Subscribed to PostgreSQL', extension: 'postgres_changes', channel: topic.replace('realtime:', '') }, null, join_ref);
      return;
    }
    if (event === 'access_token') {
      const t = state.topics.get(topic);
      try {
        if (t) t.sub = jwt.verify(payload?.access_token ?? '', SECRET).sub;
      } catch {}
      return;
    }
    if (event === 'phx_leave') {
      state.topics.delete(topic);
      return out(topic, 'phx_reply', { status: 'ok', response: {} }, ref, join_ref);
    }
    if (event === 'broadcast') {
      for (const s of sockets) {
        const t = s.topics.get(topic);
        if (!t || (s === state && !t.selfBroadcast)) continue;
        s.out(topic, 'broadcast', payload, null, t.joinRef);
      }
      if (ref) out(topic, 'phx_reply', { status: 'ok', response: {} }, ref, join_ref);
    }
  });
  ws.on('close', () => sockets.delete(state));
});

// Postgres changes: a trigger NOTIFYs new message ids; each subscriber only hears about rows RLS lets them read.
const listener = new pg.Client({ connectionString: DB });
await listener.connect();
await listener.query('listen glyde_messages');
listener.on('notification', async (n) => {
  const id = n.payload;
  for (const s of sockets) {
    for (const [topic, t] of s.topics) {
      const hit = t.changes.find((c) => c.table === 'messages' && (c.event === 'INSERT' || c.event === '*'));
      if (!hit || !t.sub) continue;
      const { rows } = await asUser(t.sub, (c) => c.query('select * from public.messages where id = $1', [id])).catch(() => ({ rows: [] }));
      if (!rows.length) continue;
      const record = rows[0];
      if (hit.filter) {
        const [col, op, val] = hit.filter.split(/=|\./);
        if (op === 'eq' && String(record[col]) !== val) continue;
      }
      s.out(
        topic,
        'postgres_changes',
        {
          ids: [hit.id],
          data: {
            type: 'INSERT',
            schema: 'public',
            table: 'messages',
            commit_timestamp: new Date().toISOString(),
            errors: null,
            columns: Object.keys(record).map((k) => ({ name: k })),
            record: { ...record, created_at: new Date(record.created_at).toISOString() },
          },
        },
        null,
        t.joinRef,
      );
    }
  }
});

server.listen(54321, () => console.log('gateway on :54321'));
