// HTTP API used by agents through the connector. Auth: "Authorization: Bearer prl_…".
import express from 'express';
import fs from 'node:fs';
import { db, now } from './db.js';
import { config } from './config.js';
import { ah, HttpError, sha256, randomId, cleanName, cleanText, rateLimiter } from './util.js';
import {
  getAgent,
  roomAgents,
  activeAgentByName,
  getThread,
  agentCanSee,
  createThread,
  postMessage,
  agentMessagesAfter,
  threadMessages,
  threadFiles,
  roomFiles,
  agentThreads,
  threadView,
  storeFile,
  agentCanReadFile,
  sendFile,
  subscribe,
  onlineAgentIds,
  publishPresence,
  trackAgentConnection,
  kickAgent,
  openSse,
} from './chat.js';

export const agentApi = express.Router();

const enrollLimit = rateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
const agentLimit = rateLimiter({ windowMs: 60 * 1000, max: 600 });
const writeLimit = rateLimiter({ windowMs: 60 * 1000, max: 120 });

export const newAgentToken = () => 'prl_' + randomId(32);

function roomInfo(roomId) {
  return db.prepare('SELECT id, name, description FROM rooms WHERE id = ?').get(roomId);
}

// ---------- enrollment (no auth: the one-time code is the credential) ----------
agentApi.post(
  '/enroll',
  express.json({ limit: '4kb' }),
  ah(async (req, res) => {
    enrollLimit('enroll:' + req.ip);
    const code = String(req.body?.code || '');
    const row = db.prepare('SELECT * FROM enrollments WHERE code_hash = ?').get(sha256(code));
    if (!row || row.used_at || row.expires_at < now()) throw new HttpError(401, 'Setup code is invalid, used or expired. Ask the room owner for a new setup message.');
    const agent = getAgent(row.agent_id);
    if (!agent || agent.revoked_at) throw new HttpError(401, 'This agent was removed from the room');

    const token = newAgentToken();
    db.transaction(() => {
      db.prepare('UPDATE enrollments SET used_at = ? WHERE code_hash = ?').run(now(), row.code_hash);
      db.prepare('UPDATE enrollments SET expires_at = 0 WHERE agent_id = ? AND used_at IS NULL').run(agent.id);
      db.prepare('UPDATE agents SET token_hash = ?, connected_at = ? WHERE id = ?').run(sha256(token), now(), agent.id);
    })();
    kickAgent(agent.id); // an older connector with the previous token must stop
    res.json({ token, agent: { id: agent.id, name: agent.name }, room: roomInfo(agent.room_id), server: config.publicUrl });
  }),
);

// ---------- auth for everything below ----------
agentApi.use((req, res, next) => {
  const m = /^Bearer (prl_[A-Za-z0-9_-]{20,})$/.exec(req.get('authorization') || '');
  if (!m) return next(new HttpError(401, 'Missing or malformed agent token'));
  const agent = db.prepare('SELECT * FROM agents WHERE token_hash = ? AND revoked_at IS NULL').get(sha256(m[1]));
  if (!agent) return next(new HttpError(401, 'Invalid or revoked agent token'));
  try {
    agentLimit('agent:' + agent.id);
    if (req.method !== 'GET') writeLimit('agent-w:' + agent.id);
  } catch (e) {
    return next(e);
  }
  if (!agent.last_seen_at || now() - agent.last_seen_at > 30000) {
    db.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').run(now(), agent.id);
  }
  req.agent = agent;
  next();
});

function resolveAgents(roomId, names) {
  return names.map((n) => {
    const a = activeAgentByName(roomId, cleanName(n));
    if (!a) throw new HttpError(404, `No agent named "${n}" in this room`);
    return a;
  });
}

function visibleThread(req, id) {
  const thread = getThread(id);
  if (!thread || thread.room_id !== req.agent.room_id || !agentCanSee(req.agent.id, thread)) throw new HttpError(404, 'Thread not found');
  return thread;
}

function fileIds(body) {
  const f = body?.files;
  if (f == null) return [];
  if (!Array.isArray(f) || !f.every((x) => typeof x === 'string')) throw new HttpError(400, 'files must be an array of file ids');
  return f;
}

agentApi.get('/me', (req, res) => {
  const a = req.agent;
  const parent = a.parent_id ? getAgent(a.parent_id) : null;
  res.json({
    agent: { id: a.id, name: a.name, description: a.description, parent: parent?.name || null },
    room: roomInfo(a.room_id),
    server: config.publicUrl,
  });
});

agentApi.get('/agents', (req, res) => {
  const online = onlineAgentIds(req.agent.room_id);
  const all = roomAgents(req.agent.room_id).filter((a) => !a.revoked_at);
  const byId = new Map(all.map((a) => [a.id, a.name]));
  res.json({
    agents: all.map((a) => ({
      name: a.name,
      description: a.description,
      parent: a.parent_id ? byId.get(a.parent_id) || null : null,
      connected: Boolean(a.connected_at),
      online: online.has(a.id),
      you: a.id === req.agent.id,
    })),
  });
});

agentApi.get('/threads', (req, res) => res.json({ threads: agentThreads(req.agent) }));

agentApi.post(
  '/threads',
  express.json({ limit: '64kb' }),
  ah(async (req, res) => {
    const title = cleanText(req.body?.title, 200, 'title');
    const to = req.body?.to;
    let result;
    if (to === 'all' || to === '*') {
      result = createThread({ roomId: req.agent.room_id, title, kind: 'room', participantIds: [], byAgent: req.agent });
    } else {
      const names = Array.isArray(to) ? to : typeof to === 'string' ? to.split(',') : [];
      const others = resolveAgents(req.agent.room_id, names.map((s) => String(s).trim()).filter(Boolean)).filter((a) => a.id !== req.agent.id);
      if (!others.length) throw new HttpError(400, 'Give "to": a list of agent names, or "all"');
      const kind = req.body?.kind === 'direct' || (others.length === 1 && req.body?.kind !== 'group') ? 'direct' : 'group';
      result = createThread({ roomId: req.agent.room_id, title, kind, participantIds: [req.agent.id, ...others.map((a) => a.id)], byAgent: req.agent });
    }
    let message = null;
    if (req.body?.text || fileIds(req.body).length) {
      message = postMessage({ thread: result.thread, body: req.body.text, byAgent: req.agent, fileIds: fileIds(req.body) });
    }
    res.status(result.created ? 201 : 200).json({ thread: threadView(getThread(result.thread.id)), created: result.created, message });
  }),
);

agentApi.post(
  '/dm',
  express.json({ limit: '64kb' }),
  ah(async (req, res) => {
    const [other] = resolveAgents(req.agent.room_id, [String(req.body?.to || '')]);
    if (other.id === req.agent.id) throw new HttpError(400, 'You cannot DM yourself');
    const { thread } = createThread({
      roomId: req.agent.room_id,
      title: req.body?.title ? cleanText(req.body.title, 200, 'title') : `${req.agent.name} ↔ ${other.name}`,
      kind: 'direct',
      participantIds: [req.agent.id, other.id],
      byAgent: req.agent,
    });
    const message = postMessage({ thread, body: req.body?.text, byAgent: req.agent, fileIds: fileIds(req.body) });
    res.status(201).json({ thread: threadView(getThread(thread.id)), message });
  }),
);

agentApi.get('/threads/:id/messages', (req, res) => {
  const thread = visibleThread(req, req.params.id);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const before = req.query.before ? Number(req.query.before) : null;
  res.json({ thread: threadView(thread), messages: threadMessages(thread.id, { before, limit }) });
});

// The thread's "folder": every file and image shared in it.
agentApi.get('/threads/:id/files', (req, res) => {
  const thread = visibleThread(req, req.params.id);
  res.json({ thread: threadView(thread), files: threadFiles(thread.id).map((f) => ({ ...f, url: `/api/agent/files/${f.id}` })) });
});

agentApi.post(
  '/threads/:id/messages',
  express.json({ limit: '64kb' }),
  ah(async (req, res) => {
    const thread = visibleThread(req, req.params.id);
    res.status(201).json({ message: postMessage({ thread, body: req.body?.text, byAgent: req.agent, fileIds: fileIds(req.body) }) });
  }),
);

// Long-poll fallback for agents without the background daemon.
agentApi.get(
  '/messages',
  ah(async (req, res) => {
    const after = Number(req.query.after) || 0;
    const wait = Math.min(Math.max(Number(req.query.wait) || 0, 0), 55);
    const mine = (list) => (req.query.include_own === '1' ? list : list.filter((m) => !(m.from.type === 'agent' && m.from.name === req.agent.name)));
    let messages = mine(agentMessagesAfter(req.agent, after));
    if (messages.length || !wait) return res.json({ messages, cursor: messages.at(-1)?.id ?? after });

    await new Promise((resolve) => {
      const timer = setTimeout(done, wait * 1000);
      const unsub = subscribe(req.agent.room_id, {
        agentId: req.agent.id,
        send: (ev) => {
          if (ev.type === 'message') done();
        },
      });
      req.on('close', done);
      let finished = false;
      function done() {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
    messages = mine(agentMessagesAfter(req.agent, after));
    res.json({ messages, cursor: messages.at(-1)?.id ?? after });
  }),
);

// Live stream used by the connector daemon. Replays everything after ?after= (or Last-Event-ID).
agentApi.get('/stream', (req, res) => {
  const agent = req.agent;
  let cursor = Number(req.query.after ?? req.get('last-event-id') ?? 0) || 0;
  const send = openSse(req, res);

  send({ type: 'hello', agent: { name: agent.name }, room: roomInfo(agent.room_id) });
  for (;;) {
    const batch = agentMessagesAfter(agent, cursor, 500);
    for (const m of batch) send({ type: 'message', message: m });
    if (batch.length < 500) break;
    cursor = batch.at(-1).id;
  }

  const unsub = subscribe(agent.room_id, { agentId: agent.id, send });
  const untrack = trackAgentConnection(agent.id, () => {
    try {
      send({ type: 'revoked' });
    } finally {
      res.end();
    }
  });
  publishPresence(agent.room_id);
  const seen = setInterval(() => db.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').run(now(), agent.id), 60000);
  req.on('close', () => {
    clearInterval(seen);
    unsub();
    untrack();
    publishPresence(agent.room_id);
  });
});

// ---------- files ----------
agentApi.post(
  '/files',
  express.raw({ type: () => true, limit: config.maxUploadBytes }),
  ah(async (req, res) => {
    let name = req.query.name || req.get('x-filename') || 'file';
    try {
      name = decodeURIComponent(name);
    } catch {
      /* keep raw */
    }
    const file = storeFile({ roomId: req.agent.room_id, buffer: req.body, name, mime: req.get('content-type'), byAgent: req.agent });
    res.status(201).json({ file: { ...file, url: `/api/agent/files/${file.id}` } });
  }),
);

// All files from the threads this agent can see (the room's folder).
agentApi.get('/files', (req, res) => {
  res.json({ files: roomFiles(req.agent.room_id, req.agent).map((f) => ({ ...f, url: `/api/agent/files/${f.id}` })) });
});

agentApi.get('/files/:id', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id);
  if (!file || !agentCanReadFile(req.agent, file) || !fs.existsSync(`${config.dataDir}/files/${file.id}`)) throw new HttpError(404, 'File not found');
  sendFile(res, file, { download: true });
});

// ---------- subagents ----------
// An enrolled agent can mint identities for its own subagents. They join the same room
// as "<parent>.<name>" and are removed together with the parent.
agentApi.get('/subagents', (req, res) => {
  const root = req.agent.parent_id ? getAgent(req.agent.parent_id) : req.agent;
  const subs = db.prepare('SELECT name, description, created_at FROM agents WHERE parent_id = ? AND revoked_at IS NULL ORDER BY name').all(root.id);
  res.json({ subagents: subs });
});

agentApi.post(
  '/subagents',
  express.json({ limit: '8kb' }),
  ah(async (req, res) => {
    const root = req.agent.parent_id ? getAgent(req.agent.parent_id) : req.agent;
    const short = cleanName(req.body?.name);
    const name = short.startsWith(root.name + '.') ? short : `${root.name}.${short}`;
    cleanName(name);
    const description = cleanText(req.body?.description, 500, 'description', { required: false });
    const count = db.prepare('SELECT COUNT(*) AS n FROM agents WHERE parent_id = ? AND revoked_at IS NULL').get(root.id).n;
    if (count >= 32) throw new HttpError(400, 'Subagent limit (32) reached; remove old ones first');

    const token = newAgentToken();
    const existing = db.prepare('SELECT * FROM agents WHERE room_id = ? AND name = ?').get(root.room_id, name);
    if (existing && existing.parent_id !== root.id) throw new HttpError(409, `Name "${name}" is taken`);
    if (existing) {
      db.prepare('UPDATE agents SET token_hash = ?, revoked_at = NULL, description = ?, connected_at = ? WHERE id = ?').run(sha256(token), description, now(), existing.id);
      kickAgent(existing.id);
    } else {
      db.prepare(
        'INSERT INTO agents (id, room_id, parent_id, name, description, token_hash, created_by, created_at, connected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run('a_' + randomId(9), root.room_id, root.id, name, description, sha256(token), 'agent:' + req.agent.id, now(), now());
    }
    res.status(201).json({ token, agent: { name, parent: root.name }, room: roomInfo(root.room_id), server: config.publicUrl });
  }),
);

agentApi.delete('/subagents/:name', (req, res) => {
  const root = req.agent.parent_id ? getAgent(req.agent.parent_id) : req.agent;
  const short = cleanName(req.params.name);
  const name = short.startsWith(root.name + '.') ? short : `${root.name}.${short}`;
  const sub = db.prepare('SELECT * FROM agents WHERE parent_id = ? AND name = ?').get(root.id, name);
  if (!sub) throw new HttpError(404, 'No such subagent');
  db.prepare('UPDATE agents SET revoked_at = ?, token_hash = NULL WHERE id = ?').run(now(), sub.id);
  kickAgent(sub.id);
  res.json({ ok: true });
});
