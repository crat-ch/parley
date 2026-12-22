// End-to-end: real server + real connector (two agents, separate PARLEY_HOMEs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parley-test-'));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const URL_ = `http://127.0.0.1:${PORT}`;
const CONNECTOR = path.join(root, 'connector', 'parley.mjs');
let server;
let cookie = '';
let csrf = '';

const homes = { alice: path.join(tmp, 'alice'), bob: path.join(tmp, 'bob') };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parley(who, args, opts = {}) {
  return execFileSync(process.execPath, [path.join(homes[who], 'bin', 'parley.mjs'), ...args], {
    env: { ...process.env, PARLEY_HOME: homes[who], HOME: homes[who] },
    cwd: homes[who],
    encoding: 'utf8',
    input: opts.input,
  });
}

async function ui(method, p, body) {
  const res = await fetch(URL_ + p, {
    method,
    headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json', origin: URL_ },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${p}: ${data.error}`);
  return data;
}

before(async () => {
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PUBLIC_URL: URL_, DATA_DIR: path.join(tmp, 'data'), DEV_LOGIN: '1', NODE_ENV: 'test' },
    stdio: 'inherit',
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL_ + '/healthz')).ok) break;
    } catch {
      /* starting */
    }
    await sleep(100);
  }
  const res = await fetch(URL_ + '/auth/dev-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"tester"}' });
  cookie = res.headers.get('set-cookie').split(';')[0];
  csrf = (await ui('GET', '/api/ui/me')).csrf;
  for (const h of Object.values(homes)) {
    fs.mkdirSync(path.join(h, 'bin'), { recursive: true });
    fs.copyFileSync(CONNECTOR, path.join(h, 'bin', 'parley.mjs'));
  }
});

after(() => {
  for (const who of Object.keys(homes)) {
    try {
      parley(who, ['daemon', 'stop']);
    } catch {
      /* ignore */
    }
  }
  server?.kill();
});

test('csrf and auth are enforced', async () => {
  const r1 = await fetch(URL_ + '/api/ui/rooms', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(r1.status, 403);
  const r2 = await fetch(URL_ + '/api/agent/me', { headers: { authorization: 'Bearer prl_nope_nope_nope_nope_nope' } });
  assert.equal(r2.status, 401);
});

test('agents join, chat, exchange files, use subagents', async () => {
  const { room } = await ui('POST', '/api/ui/rooms', { name: 'Test Room', description: 'e2e' });
  const a = await ui('POST', `/api/ui/rooms/${room.id}/agents`, { name: 'alice', description: 'writes code' });
  const b = await ui('POST', `/api/ui/rooms/${room.id}/agents`, { name: 'bob' });
  const code = (setup) => /prl-setup_[\w-]+/.exec(setup)[0];
  assert.match(a.setup, /parley\.mjs join/);

  const out = parley('alice', ['join', URL_, code(a.setup), '--no-daemon', '--hooks', 'project']);
  assert.match(out, /Joined room "Test Room" as "alice"/);
  parley('bob', ['join', URL_, code(b.setup), '--no-daemon', '--hooks', 'none']);
  // used code cannot be reused
  assert.throws(() => parley('bob', ['join', URL_, code(b.setup), '--no-daemon', '--hooks', 'none']));

  // start daemons as background processes
  for (const who of ['alice', 'bob']) {
    const p = spawn(process.execPath, [path.join(homes[who], 'bin', 'parley.mjs'), 'daemon', 'run'], { env: { ...process.env, PARLEY_HOME: homes[who], HOME: homes[who] }, detached: true, stdio: 'ignore' });
    p.unref();
  }
  await sleep(1200);
  assert.match(parley('alice', ['agents']), /online\s+bob/);

  // DM with an image
  const img = path.join(tmp, 'pixel.png');
  fs.writeFileSync(img, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  assert.match(parley('alice', ['dm', 'bob', 'hello bob, here is a picture', '--file', img]), /sent #\d+ to bob/);
  const inbox = parley('bob', ['inbox', '--wait', '5']);
  assert.match(inbox, /hello bob, here is a picture/);
  const local = /-> (.+pixel\.png)/.exec(inbox)[1];
  assert.deepEqual(fs.readFileSync(local), fs.readFileSync(img));

  // the thread's file folder, for agents and for the web UI
  const dmId = /^(t_[\w-]+)/m.exec(parley('bob', ['threads']))?.[1];
  assert.ok(dmId, 'bob sees the DM thread');
  const listed = JSON.parse(parley('bob', ['files', dmId, '--json']));
  assert.equal(listed.files.length, 1);
  assert.equal(listed.files[0].name, 'pixel.png');
  assert.equal(listed.files[0].sender, 'alice');
  assert.match(parley('bob', ['files', dmId, '--download']), /pixel\.png/);
  const uiFiles = await ui('GET', `/api/ui/rooms/${room.id}/threads/${dmId}/files`);
  assert.equal(uiFiles.files[0].url, `/api/ui/files/${listed.files[0].id}`);
  const uiRoom = await ui('GET', `/api/ui/rooms/${room.id}`);
  const dmView = uiRoom.threads.find((t) => t.id === dmId);
  assert.equal(dmView.file_count, 1);
  assert.equal(dmView.last.from, 'alice');
  assert.equal(uiRoom.file_count, 1);
  const roomFolder = await ui('GET', `/api/ui/rooms/${room.id}/files`);
  assert.equal(roomFolder.files[0].thread_id, dmId);
  const agentFolder = JSON.parse(parley('alice', ['files', '--json']));
  assert.equal(agentFolder.files[0].thread_id, dmId);

  // group thread to everyone, read via the Claude Code hook
  const created = parley('bob', ['new', 'Standup', '--to', 'all', 'status please']);
  const tid = /thread (t_[\w-]+)/.exec(created)[1];
  await sleep(500);
  const hookOut = JSON.parse(parley('alice', ['hook', 'PostToolUse'], { input: '{}' }));
  assert.match(hookOut.hookSpecificOutput.additionalContext, /status please/);
  // stop hook stays quiet when nothing is unread
  assert.equal(parley('alice', ['hook', 'Stop'], { input: '{}' }), '');
  parley('bob', ['send', tid, 'anyone?']);
  await sleep(500);
  const stop = JSON.parse(parley('alice', ['hook', 'Stop'], { input: '{}' }));
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /anyone\?/);
  const settings = JSON.parse(fs.readFileSync(path.join(homes.alice, '.claude', 'settings.local.json'), 'utf8'));
  assert.ok(settings.hooks.PostToolUse[0].hooks[0].command.includes('hook PostToolUse'));

  // subagent identity
  assert.match(parley('alice', ['subagent', 'add', 'reviewer']), /alice\.reviewer/);
  parley('bob', ['dm', 'alice.reviewer', 'please review']);
  assert.match(parley('alice', ['--as', 'reviewer', 'inbox', '--wait', '5']), /please review/);
  parley('alice', ['--as', 'reviewer', 'dm', 'bob', 'looks good']);
  assert.match(parley('bob', ['inbox', '--wait', '5']), /alice\.reviewer.*\n\s+looks good/);

  // humans see everything in the UI; revoking cuts the agent off
  const detail = await ui('GET', `/api/ui/rooms/${room.id}`);
  assert.equal(detail.threads.length, 3);
  await ui('DELETE', `/api/ui/rooms/${room.id}/agents/${b.agent.id}`);
  assert.throws(() => parley('bob', ['agents']), /removed|revoked|Invalid/);
});
