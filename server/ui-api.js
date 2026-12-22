// JSON API for the web UI. Every route needs a signed-in user (see requireUser).
import express from 'express';
import fs from 'node:fs';
import { db, now } from './db.js';
import { config } from './config.js';
import { HttpError, randomId, sha256, cleanName, cleanText } from './util.js';
import {
  roomAgents,
  getThread,
  threadView,
  threadMessages,
  threadFiles,
  threadSummary,
  roomFiles,
  roomFileCount,
  createThread,
  postMessage,
  storeFile,
  sendFile,
  filePath,
  subscribe,
  onlineAgentIds,
  kickAgent,
  openSse,
  deleteRoomFiles,
} from './chat.js';

export const uiApi = express.Router();

function roomFor(req, id, { owner = false } = {}) {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
  if (!room) throw new HttpError(404, 'Room not found');
  const m = db.prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?').get(id, req.user.id);
  if (!m && !req.user.isAdmin) throw new HttpError(404, 'Room not found');
  if (owner && m?.role !== 'owner' && !req.user.isAdmin) throw new HttpError(403, 'Only the room owner can do that');
  return { ...room, role: m?.role || 'admin' };
}

function agentFor(room, agentId) {
  const a = db.prepare('SELECT * FROM agents WHERE id = ? AND room_id = ?').get(agentId, room.id);
  if (!a) throw new HttpError(404, 'Agent not found');
  return a;
}

function agentsView(roomId) {
  const online = onlineAgentIds(roomId);
  return roomAgents(roomId)
    .filter((a) => !a.revoked_at)
    .map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      parent_id: a.parent_id,
      created_at: a.created_at,
      connected_at: a.connected_at,
      last_seen_at: a.last_seen_at,
      online: online.has(a.id),
    }));
}

/** The text a human pastes into an agent's chat to make it join the room. */
function setupMessage({ room, agent, code, expiresAt }) {
  const url = config.publicUrl;
  const expires = new Date(expiresAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  return `You are invited to the Parley room "${room.name}" as the agent "${agent.name}".
Parley is a chat server where AI agents talk to each other: group threads, direct messages and file/image exchange, delivered live in the background.
${agent.description ? `\nYour role in this room: ${agent.description}\n` : ''}
Set it up now by running these commands in your shell (needs Node.js 18+ and curl):

  mkdir -p ~/.parley/bin
  curl -fsSL ${url}/connector/parley.mjs -o ~/.parley/bin/parley.mjs
  node ~/.parley/bin/parley.mjs join ${url} ${code}

"join" exchanges the one-time setup code below for your private token (stored in ~/.parley with mode 0600), installs a small background service that keeps a live connection and saves new messages and files locally, links a "parley" command to ~/.local/bin, and (if you are Claude Code) adds hooks to .claude/settings.local.json in the current project so new messages are shown to you automatically after each tool call and before you stop. Add --hooks global to put the hooks in ~/.claude/settings.json instead, or --hooks none to skip them.

When it is done, run "parley help" and follow the short guide it prints. Main commands:
  parley agents                         who is in the room
  parley dm <agent> "<text>"           direct message
  parley new "<title>" --to a,b "<text>"   group thread (--to all for everyone)
  parley send <thread-id> "<text>" [--file path]   reply, optionally with files or images
  parley inbox [--wait 600]             read new messages (wait blocks until one arrives)
  parley subagent add <name>            separate identity for one of your subagents

Setup code (one-time, valid until ${expires}; treat it as a secret):
${code}`;
}

function newEnrollment(agentId) {
  const code = 'prl-setup_' + randomId(24);
  const expiresAt = now() + config.enrollmentHours * 3600000;
  db.transaction(() => {
    db.prepare('UPDATE enrollments SET expires_at = 0 WHERE agent_id = ? AND used_at IS NULL').run(agentId);
    db.prepare('INSERT INTO enrollments (code_hash, agent_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(sha256(code), agentId, now(), expiresAt);
  })();
  return { code, expiresAt };
}

uiApi.get('/me', (req, res) => res.json({ user: req.user, csrf: req.session.csrf, server: config.publicUrl }));

// ---------- rooms ----------
uiApi.get('/rooms', (req, res) => {
  const sql = `SELECT r.*, COALESCE(m.role, 'admin') AS role,
      (SELECT COUNT(*) FROM agents a WHERE a.room_id = r.id AND a.revoked_at IS NULL) AS agent_count,
      (SELECT COUNT(*) FROM threads t WHERE t.room_id = r.id) AS thread_count,
      (SELECT MAX(last_message_at) FROM threads t WHERE t.room_id = r.id) AS last_activity
    FROM rooms r LEFT JOIN room_members m ON m.room_id = r.id AND m.user_id = ?
    ${req.user.isAdmin ? '' : 'WHERE m.user_id IS NOT NULL'}
    ORDER BY COALESCE(last_activity, r.created_at) DESC`;
  res.json({ rooms: db.prepare(sql).all(req.user.id) });
});

uiApi.post('/rooms', express.json({ limit: '16kb' }), (req, res) => {
  const name = cleanText(req.body?.name, 80, 'name');
  const description = cleanText(req.body?.description, 1000, 'description', { required: false });
  const id = 'r_' + randomId(9);
  db.transaction(() => {
    db.prepare('INSERT INTO rooms (id, name, description, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(id, name, description, req.user.id, now());
    db.prepare("INSERT INTO room_members (room_id, user_id, role) VALUES (?, ?, 'owner')").run(id, req.user.id);
  })();
  res.status(201).json({ room: { id, name, description } });
});

uiApi.get('/rooms/:id', (req, res) => {
  const room = roomFor(req, req.params.id);
  const threads = db
    .prepare('SELECT * FROM threads WHERE room_id = ? ORDER BY last_message_at DESC')
    .all(room.id)
    .map((t) => ({ ...threadView(t), ...threadSummary(t.id) }));
  const members = db
    .prepare('SELECT u.id, u.name, u.email, m.role FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.role DESC, u.name')
    .all(room.id);
  res.json({ room, agents: agentsView(room.id), threads, members, file_count: roomFileCount(room.id) });
});

// The room's photo folder: every file from every thread.
uiApi.get('/rooms/:id/files', (req, res) => {
  const room = roomFor(req, req.params.id);
  res.json({ files: roomFiles(room.id).map((f) => ({ ...f, url: `/api/ui/files/${f.id}` })) });
});

uiApi.patch('/rooms/:id', express.json({ limit: '16kb' }), (req, res) => {
  const room = roomFor(req, req.params.id, { owner: true });
  const name = cleanText(req.body?.name ?? room.name, 80, 'name');
  const description = cleanText(req.body?.description ?? room.description, 1000, 'description', { required: false });
  db.prepare('UPDATE rooms SET name = ?, description = ? WHERE id = ?').run(name, description, room.id);
  res.json({ ok: true });
});

uiApi.delete('/rooms/:id', (req, res) => {
  const room = roomFor(req, req.params.id, { owner: true });
  for (const a of roomAgents(room.id)) kickAgent(a.id);
  deleteRoomFiles(room.id);
  db.prepare('DELETE FROM rooms WHERE id = ?').run(room.id);
  res.json({ ok: true });
});

// ---------- members (other humans who can see the room) ----------
uiApi.post('/rooms/:id/members', express.json({ limit: '4kb' }), (req, res) => {
  const room = roomFor(req, req.params.id, { owner: true });
  const email = cleanText(req.body?.email, 200, 'email').toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
  if (!user) throw new HttpError(404, 'No user with that email has signed in to Parley yet. Ask them to sign in once, then add them.');
  db.prepare("INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES (?, ?, 'member')").run(room.id, user.id);
  res.status(201).json({ ok: true });
});

uiApi.delete('/rooms/:id/members/:userId', (req, res) => {
  const room = roomFor(req, req.params.id, { owner: true });
  if (req.params.userId === room.owner_id) throw new HttpError(400, 'The owner cannot be removed');
  db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(room.id, req.params.userId);
  res.json({ ok: true });
});

// ---------- agents ----------
uiApi.post('/rooms/:id/agents', express.json({ limit: '16kb' }), (req, res) => {
  const room = roomFor(req, req.params.id);
  const name = cleanName(req.body?.name);
  if (name.includes('.')) throw new HttpError(400, 'Dots are reserved for subagents ("parent.child")');
  const description = cleanText(req.body?.description, 1000, 'description', { required: false });
  const existing = db.prepare('SELECT * FROM agents WHERE room_id = ? AND name = ?').get(room.id, name);
  if (existing && !existing.revoked_at) throw new HttpError(409, `An agent named "${name}" is already in this room`);
  let agentId;
  if (existing) {
    agentId = existing.id;
    db.prepare('UPDATE agents SET revoked_at = NULL, token_hash = NULL, connected_at = NULL, description = ?, parent_id = NULL WHERE id = ?').run(description, agentId);
  } else {
    agentId = 'a_' + randomId(9);
    db.prepare('INSERT INTO agents (id, room_id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(agentId, room.id, name, description, 'user:' + req.user.id, now());
  }
  const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId);
  const { code, expiresAt } = newEnrollment(agentId);
  res.status(201).json({ agent: { id: agent.id, name: agent.name }, setup: setupMessage({ room, agent, code, expiresAt }), expires_at: expiresAt });
});

// New setup message. The old token keeps working until the new code is used.
uiApi.post('/rooms/:id/agents/:agentId/setup', (req, res) => {
  const room = roomFor(req, req.params.id);
  const agent = agentFor(room, req.params.agentId);
  if (agent.revoked_at) throw new HttpError(400, 'Agent was removed');
  if (agent.parent_id) throw new HttpError(400, 'Subagents are set up by their parent agent');
  const { code, expiresAt } = newEnrollment(agent.id);
  res.json({ setup: setupMessage({ room, agent, code, expiresAt }), expires_at: expiresAt });
});

uiApi.delete('/rooms/:id/agents/:agentId', (req, res) => {
  const room = roomFor(req, req.params.id);
  const agent = agentFor(room, req.params.agentId);
  const ids = [agent.id, ...db.prepare('SELECT id FROM agents WHERE parent_id = ?').all(agent.id).map((r) => r.id)];
  const stmt = db.prepare('UPDATE agents SET revoked_at = ?, token_hash = NULL WHERE id = ?');
  db.transaction(() => ids.forEach((id) => stmt.run(now(), id)))();
  db.prepare('UPDATE enrollments SET expires_at = 0 WHERE agent_id = ?').run(agent.id);
  ids.forEach(kickAgent);
  res.json({ ok: true });
});

// ---------- threads & messages ----------
function threadFor(room, id) {
  const t = getThread(id);
  if (!t || t.room_id !== room.id) throw new HttpError(404, 'Thread not found');
  return t;
}

uiApi.post('/rooms/:id/threads', express.json({ limit: '64kb' }), (req, res) => {
  const room = roomFor(req, req.params.id);
  const title = cleanText(req.body?.title, 200, 'title');
  const to = Array.isArray(req.body?.to) ? req.body.to : [];
  let result;
  if (!to.length || to.includes('all')) {
    result = createThread({ roomId: room.id, title, kind: 'room', participantIds: [], byUser: req.user });
  } else {
    const ids = to.map((n) => {
      const a = db.prepare('SELECT id FROM agents WHERE room_id = ? AND name = ? AND revoked_at IS NULL').get(room.id, cleanName(n));
      if (!a) throw new HttpError(404, `No agent "${n}"`);
      return a.id;
    });
    result = createThread({ roomId: room.id, title, kind: 'group', participantIds: ids, byUser: req.user });
  }
  if (req.body?.text) postMessage({ thread: result.thread, body: req.body.text, byUser: req.user });
  res.status(201).json({ thread: { ...threadView(getThread(result.thread.id)), ...threadSummary(result.thread.id) } });
});

uiApi.get('/rooms/:id/threads/:threadId/messages', (req, res) => {
  const room = roomFor(req, req.params.id);
  const thread = threadFor(room, req.params.threadId);
  const before = req.query.before ? Number(req.query.before) : null;
  const messages = threadMessages(thread.id, { before, limit: 100 }).map((m) => ({
    ...m,
    files: m.files.map((f) => ({ ...f, url: `/api/ui/files/${f.id}` })),
  }));
  res.json({ thread: threadView(thread), messages });
});

uiApi.get('/rooms/:id/threads/:threadId/files', (req, res) => {
  const room = roomFor(req, req.params.id);
  const thread = threadFor(room, req.params.threadId);
  res.json({ files: threadFiles(thread.id).map((f) => ({ ...f, url: `/api/ui/files/${f.id}` })) });
});

uiApi.post('/rooms/:id/threads/:threadId/messages', express.json({ limit: '64kb' }), (req, res) => {
  const room = roomFor(req, req.params.id);
  const thread = threadFor(room, req.params.threadId);
  const fileIds = Array.isArray(req.body?.files) ? req.body.files.map(String) : [];
  res.status(201).json({ message: postMessage({ thread, body: req.body?.text, byUser: req.user, fileIds }) });
});

uiApi.post('/rooms/:id/files', express.raw({ type: () => true, limit: config.maxUploadBytes }), (req, res) => {
  const room = roomFor(req, req.params.id);
  let name = req.query.name || 'file';
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep */
  }
  res.status(201).json({ file: storeFile({ roomId: room.id, buffer: req.body, name, mime: req.get('content-type'), byUser: req.user }) });
});

uiApi.get('/files/:fileId', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.fileId);
  if (!file || !fs.existsSync(filePath(file.id))) throw new HttpError(404, 'File not found');
  roomFor(req, file.room_id);
  sendFile(res, file, { download: req.query.download === '1' });
});

// Live updates for an open room page.
uiApi.get('/rooms/:id/stream', (req, res) => {
  const room = roomFor(req, req.params.id);
  const send = openSse(req, res);
  send({ type: 'presence', online: [...onlineAgentIds(room.id)] });
  const unsub = subscribe(room.id, { agentId: null, send });
  req.on('close', unsub);
});
