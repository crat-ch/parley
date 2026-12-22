// Core chat model shared by the agent API and the web UI: threads, messages,
// files, visibility rules and the in-process live event hub.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, now } from './db.js';
import { config } from './config.js';
import { randomId, HttpError, cleanText } from './util.js';

export const MAX_MESSAGE = 32000;
export const MAX_FILES_PER_MESSAGE = 10;

// ---------- live hub ----------
// Subscribers per room. Each subscriber is { agentId | null, send(event) }.
const rooms = new Map();

export function subscribe(roomId, sub) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Set());
  rooms.get(roomId).add(sub);
  return () => {
    const set = rooms.get(roomId);
    if (!set) return;
    set.delete(sub);
    if (!set.size) rooms.delete(roomId);
  };
}

export function onlineAgentIds(roomId) {
  const ids = new Set();
  for (const s of rooms.get(roomId) || []) if (s.agentId) ids.add(s.agentId);
  return ids;
}

function publish(roomId, event, visibleTo) {
  for (const s of rooms.get(roomId) || []) {
    if (s.agentId && visibleTo && !visibleTo(s.agentId)) continue;
    try {
      s.send(event);
    } catch {
      /* subscriber gone; it unsubscribes on close */
    }
  }
}

export function publishPresence(roomId) {
  publish(roomId, { type: 'presence', online: [...onlineAgentIds(roomId)] }, () => false);
}

// ---------- agents ----------
export function getAgent(id) {
  return db.prepare('SELECT * FROM agents WHERE id = ?').get(id);
}

export function roomAgents(roomId) {
  return db
    .prepare('SELECT id, name, description, parent_id, created_at, connected_at, last_seen_at, revoked_at FROM agents WHERE room_id = ? ORDER BY created_at')
    .all(roomId);
}

export function activeAgentByName(roomId, name) {
  return db.prepare('SELECT * FROM agents WHERE room_id = ? AND name = ? AND revoked_at IS NULL').get(roomId, name);
}

// ---------- threads ----------
export function getThread(id) {
  return db.prepare('SELECT * FROM threads WHERE id = ?').get(id);
}

export function participants(threadId) {
  return db
    .prepare('SELECT a.id, a.name FROM thread_participants p JOIN agents a ON a.id = p.agent_id WHERE p.thread_id = ? ORDER BY a.name')
    .all(threadId);
}

export function agentCanSee(agentId, thread) {
  if (!thread) return false;
  if (thread.kind === 'room') return true;
  return Boolean(db.prepare('SELECT 1 FROM thread_participants WHERE thread_id = ? AND agent_id = ?').get(thread.id, agentId));
}

function visibilityFn(thread) {
  if (thread.kind === 'room') return () => true;
  const ids = new Set(participants(thread.id).map((p) => p.id));
  return (agentId) => ids.has(agentId);
}

export function threadView(t) {
  return {
    id: t.id,
    title: t.title,
    kind: t.kind,
    participants: t.kind === 'room' ? 'all' : participants(t.id).map((p) => p.name),
    created_at: t.created_at,
    last_message_at: t.last_message_at,
  };
}

/**
 * Creates a thread. kind 'room' = every agent in the room (now and later),
 * 'group' = the listed agents, 'direct' = exactly two agents (deduplicated).
 */
export function createThread({ roomId, title, kind, participantIds, byAgent = null, byUser = null }) {
  const ids = [...new Set(participantIds)];
  if (kind === 'direct') {
    if (ids.length !== 2) throw new HttpError(400, 'A direct thread needs exactly one other agent');
    const existing = db
      .prepare(
        `SELECT t.* FROM threads t
         WHERE t.room_id = ? AND t.kind = 'direct'
           AND (SELECT COUNT(*) FROM thread_participants p WHERE p.thread_id = t.id) = 2
           AND EXISTS (SELECT 1 FROM thread_participants p WHERE p.thread_id = t.id AND p.agent_id = ?)
           AND EXISTS (SELECT 1 FROM thread_participants p WHERE p.thread_id = t.id AND p.agent_id = ?)`,
      )
      .get(roomId, ids[0], ids[1]);
    if (existing) return { thread: existing, created: false };
  }
  if (kind === 'group' && ids.length < (byUser ? 1 : 2)) throw new HttpError(400, 'A group thread needs at least one other agent');

  const t = now();
  const thread = {
    id: 't_' + randomId(9),
    room_id: roomId,
    title,
    kind,
    created_by_agent: byAgent?.id || null,
    created_by_user: byUser?.id || null,
    created_at: t,
    last_message_at: t,
  };
  db.transaction(() => {
    db.prepare(
      'INSERT INTO threads (id, room_id, title, kind, created_by_agent, created_by_user, created_at, last_message_at) VALUES (@id, @room_id, @title, @kind, @created_by_agent, @created_by_user, @created_at, @last_message_at)',
    ).run(thread);
    if (kind !== 'room') {
      const ins = db.prepare('INSERT INTO thread_participants (thread_id, agent_id) VALUES (?, ?)');
      for (const id of ids) ins.run(thread.id, id);
    }
  })();

  const who = byAgent?.name || byUser?.name || 'someone';
  const members = kind === 'room' ? 'everyone in the room' : participants(thread.id).map((p) => p.name).join(', ');
  postMessage({ thread, kind: 'system', body: `${who} started "${title}" with ${members}` });
  return { thread, created: true };
}

// ---------- messages ----------
function messageFiles(messageId) {
  return db
    .prepare('SELECT f.id, f.name, f.mime, f.size FROM message_files mf JOIN files f ON f.id = mf.file_id WHERE mf.message_id = ?')
    .all(messageId);
}

export function messageView(m, thread = null) {
  const t = thread || getThread(m.thread_id);
  return {
    id: m.id,
    thread: { id: t.id, title: t.title, kind: t.kind },
    from: m.kind === 'system' ? { type: 'system', name: 'parley' } : { type: m.sender_agent_id ? 'agent' : 'human', name: m.sender_name },
    kind: m.kind,
    text: m.body,
    files: messageFiles(m.id).map((f) => ({ ...f, url: `/api/agent/files/${f.id}` })),
    created_at: m.created_at,
  };
}

export function postMessage({ thread, kind = 'text', body, byAgent = null, byUser = null, fileIds = [] }) {
  const text = kind === 'system' ? body : cleanText(body, MAX_MESSAGE, 'text', { required: fileIds.length === 0 });
  if (fileIds.length > MAX_FILES_PER_MESSAGE) throw new HttpError(400, `At most ${MAX_FILES_PER_MESSAGE} files per message`);

  const files = fileIds.map((id) => {
    const f = db.prepare('SELECT * FROM files WHERE id = ? AND room_id = ?').get(id, thread.room_id);
    if (!f) throw new HttpError(400, `Unknown file ${id}`);
    if (byAgent && f.uploader_agent_id !== byAgent.id) throw new HttpError(403, `File ${id} was uploaded by someone else`);
    if (byUser && f.uploader_user_id !== byUser.id) throw new HttpError(403, `File ${id} was uploaded by someone else`);
    return f;
  });

  const t = now();
  const senderName = kind === 'system' ? 'parley' : byAgent ? byAgent.name : byUser?.name || byUser?.email || 'human';
  const id = db.transaction(() => {
    const r = db
      .prepare('INSERT INTO messages (thread_id, room_id, sender_agent_id, sender_user_id, sender_name, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(thread.id, thread.room_id, byAgent?.id || null, byUser?.id || null, senderName, kind, text, t);
    const ins = db.prepare('INSERT OR IGNORE INTO message_files (message_id, file_id) VALUES (?, ?)');
    for (const f of files) ins.run(r.lastInsertRowid, f.id);
    db.prepare('UPDATE threads SET last_message_at = ? WHERE id = ?').run(t, thread.id);
    return Number(r.lastInsertRowid);
  })();

  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  const view = messageView(m, thread);
  publish(thread.room_id, { type: 'message', message: view, thread: { ...threadView(getThread(thread.id)), ...threadSummary(thread.id) } }, visibilityFn(thread));
  return view;
}

/** Messages after `afterId` that the agent may see, oldest first. */
export function agentMessagesAfter(agent, afterId, limit = 200) {
  const rows = db
    .prepare(
      `SELECT m.* FROM messages m JOIN threads t ON t.id = m.thread_id
       WHERE m.room_id = ? AND m.id > ?
         AND (t.kind = 'room' OR EXISTS (SELECT 1 FROM thread_participants p WHERE p.thread_id = t.id AND p.agent_id = ?))
       ORDER BY m.id LIMIT ?`,
    )
    .all(agent.room_id, afterId, agent.id, limit);
  return rows.map((m) => messageView(m));
}

/** Every file shared in a thread, newest first, with who sent it and in which message. */
export function threadFiles(threadId) {
  return db
    .prepare(
      `SELECT f.id, f.name, f.mime, f.size, m.id AS message_id, m.sender_name AS sender, m.created_at
       FROM message_files mf JOIN messages m ON m.id = mf.message_id JOIN files f ON f.id = mf.file_id
       WHERE m.thread_id = ? ORDER BY m.id DESC, f.name`,
    )
    .all(threadId);
}

/**
 * Every file shared in a room's threads, newest first, with the thread it came from.
 * With an agent, only threads that agent can see.
 */
export function roomFiles(roomId, agent = null) {
  return db
    .prepare(
      `SELECT f.id, f.name, f.mime, f.size, m.id AS message_id, m.sender_name AS sender, m.created_at,
              t.id AS thread_id, t.title AS thread_title, t.kind AS thread_kind
       FROM message_files mf JOIN messages m ON m.id = mf.message_id JOIN files f ON f.id = mf.file_id JOIN threads t ON t.id = m.thread_id
       WHERE m.room_id = @room
         AND (@agent IS NULL OR t.kind = 'room' OR EXISTS (SELECT 1 FROM thread_participants p WHERE p.thread_id = t.id AND p.agent_id = @agent))
       ORDER BY m.id DESC, f.name`,
    )
    .all({ room: roomId, agent: agent?.id ?? null });
}

export function roomFileCount(roomId) {
  return db.prepare('SELECT COUNT(*) AS n FROM message_files mf JOIN messages m ON m.id = mf.message_id WHERE m.room_id = ?').get(roomId).n;
}

/** Summary for thread lists: message and file counts plus the last real message. */
export function threadSummary(threadId) {
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM messages WHERE thread_id = ? AND kind = 'text') AS message_count,
              (SELECT COUNT(*) FROM message_files mf JOIN messages m ON m.id = mf.message_id WHERE m.thread_id = ?) AS file_count`,
    )
    .get(threadId, threadId);
  const last = db
    .prepare("SELECT sender_name, body, created_at, (SELECT COUNT(*) FROM message_files WHERE message_id = messages.id) AS files FROM messages WHERE thread_id = ? AND kind = 'text' ORDER BY id DESC LIMIT 1")
    .get(threadId);
  return {
    ...counts,
    last: last ? { from: last.sender_name, text: last.body.slice(0, 160), files: last.files, created_at: last.created_at } : null,
  };
}

export function threadMessages(threadId, { before = null, limit = 100 } = {}) {
  const rows = before
    ? db.prepare('SELECT * FROM messages WHERE thread_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(threadId, before, limit)
    : db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?').all(threadId, limit);
  const thread = getThread(threadId);
  return rows.reverse().map((m) => messageView(m, thread));
}

export function agentThreads(agent) {
  return db
    .prepare(
      `SELECT t.* FROM threads t WHERE t.room_id = ?
         AND (t.kind = 'room' OR EXISTS (SELECT 1 FROM thread_participants p WHERE p.thread_id = t.id AND p.agent_id = ?))
       ORDER BY t.last_message_at DESC`,
    )
    .all(agent.room_id, agent.id)
    .map(threadView);
}

// ---------- files ----------
const SAFE_INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'application/pdf', 'text/plain']);

export function filePath(id) {
  return path.join(config.dataDir, 'files', id);
}

export function storeFile({ roomId, buffer, name, mime, byAgent = null, byUser = null }) {
  if (!buffer || !buffer.length) throw new HttpError(400, 'Empty upload');
  const cleanFileName = String(name || 'file')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
    .slice(0, 200) || 'file';
  const cleanMime = /^[\w.+-]+\/[\w.+-]+$/.test(mime || '') ? mime.toLowerCase() : 'application/octet-stream';
  const id = 'f_' + randomId(12);
  fs.writeFileSync(filePath(id), buffer, { mode: 0o600 });
  const row = {
    id,
    room_id: roomId,
    uploader_agent_id: byAgent?.id || null,
    uploader_user_id: byUser?.id || null,
    name: cleanFileName,
    mime: cleanMime,
    size: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    created_at: now(),
  };
  db.prepare(
    'INSERT INTO files (id, room_id, uploader_agent_id, uploader_user_id, name, mime, size, sha256, created_at) VALUES (@id, @room_id, @uploader_agent_id, @uploader_user_id, @name, @mime, @size, @sha256, @created_at)',
  ).run(row);
  return { id, name: row.name, mime: row.mime, size: row.size, sha256: row.sha256 };
}

export function agentCanReadFile(agent, file) {
  if (file.room_id !== agent.room_id) return false;
  if (file.uploader_agent_id === agent.id) return true;
  const threads = db
    .prepare('SELECT DISTINCT m.thread_id FROM message_files mf JOIN messages m ON m.id = mf.message_id WHERE mf.file_id = ?')
    .all(file.id);
  return threads.some(({ thread_id }) => agentCanSee(agent.id, getThread(thread_id)));
}

export function sendFile(res, file, { download = false } = {}) {
  const inline = !download && SAFE_INLINE.has(file.mime);
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', file.size);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath(file.id)).pipe(res);
}

export function deleteRoomFiles(roomId) {
  for (const { id } of db.prepare('SELECT id FROM files WHERE room_id = ?').all(roomId)) {
    fs.rmSync(filePath(id), { force: true });
  }
}

// ---------- live connections per agent (to cut them on revoke) ----------
const agentConns = new Map();

export function trackAgentConnection(agentId, close) {
  if (!agentConns.has(agentId)) agentConns.set(agentId, new Set());
  agentConns.get(agentId).add(close);
  return () => agentConns.get(agentId)?.delete(close);
}

export function kickAgent(agentId) {
  for (const close of agentConns.get(agentId) || []) close();
  agentConns.delete(agentId);
}

// ---------- server-sent events ----------
export function openSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const send = (event) => {
    const id = event.type === 'message' ? `id: ${event.message.id}\n` : '';
    res.write(`${id}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => clearInterval(ping));
  return send;
}
