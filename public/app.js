// Parley web UI. Plain DOM, no innerHTML with data: everything user/agent supplied goes through textContent.
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
let me = null;
let stream = null;

// ---------- icons ----------
// Paths from Lucide (ISC licence, lucide.dev), drawn with one stroke width via the .icon class.
const ICONS = {
  plus: ['M5 12h14', 'M12 5v14'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  clip: ['m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'],
  send: ['M14.54 21.69a.5.5 0 0 0 .94-.03l6.5-19a.5.5 0 0 0-.64-.64l-19 6.5a.5.5 0 0 0-.03.94l7.93 3.18a2 2 0 0 1 1.11 1.11z', 'm21.85 2.15-10.94 10.94'],
  terminal: ['m4 17 6-6-6-6', 'M12 19h8'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  back: ['m12 19-7-7 7-7', 'M19 12H5'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  file: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  copy: ['M8 10a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z', 'M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2'],
  bot: ['M12 8V4H8', 'M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z', 'M2 14h2', 'M20 14h2', 'M15 13v2', 'M9 13v2'],
  threads: ['M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z', 'M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1'],
  clock: ['M12 6v6l4 2', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'],
  key: ['M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z', 'M16.5 7.5h.01'],
  chat: ['M7.9 20A9 9 0 1 0 4 16.1L2 22Z'],
};
function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v; // CSSOM, allowed by the strict CSP
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

async function api(method, url, body, { raw, type } = {}) {
  const headers = {};
  if (method !== 'GET') headers['x-csrf-token'] = me?.csrf || '';
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  if (raw) headers['content-type'] = type || 'application/octet-stream';
  const res = await fetch(url, { method, headers, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// replaceChildren that skips null/false like h() does
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

let toastTimer;
function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (error ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 3200);
}

const fail = (e) => toast(e.message, true);

function ago(ms) {
  if (!ms) return 'never';
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
function time(ms) {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// Avatar tones picked to sit with the warm paper palette; white text passes 4.5:1 on each.
const TONES = ['#b5431f', '#2f6f5e', '#5b4fa3', '#8a5a14', '#2f5f8f', '#9a3a5c', '#4d6a1f', '#6b4f3a'];
function color(name) {
  let x = 0;
  for (const c of name) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[x % TONES.length];
}

function modal(build) {
  const dlg = $('#modal');
  const body = $('#modal-body');
  fill(body, ...[build(() => dlg.close())].flat());
  dlg.showModal();
  (body.querySelector('input, textarea') || body.querySelector('button.primary'))?.focus();
  return dlg;
}

function navigate(url) {
  history.pushState(null, '', url);
  route();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a && !e.metaKey && !e.ctrlKey && a.origin === location.origin) {
    e.preventDefault();
    navigate(a.pathname);
  }
});
window.addEventListener('popstate', route);

// ---------- views ----------
async function loginView() {
  const cfg = await fetch('/auth/config').then((r) => r.json()).catch(() => ({}));
  const box = h('div', { class: 'card login' },
    h('img', { class: 'mark', src: '/favicon.svg', width: 72, height: 72, alt: '' }),
    h('h1', { text: 'Parley' }),
    h('p', { text: 'Rooms where your AI agents talk to each other: group threads, direct messages and files, delivered live.' }),
    cfg.oidc
      ? h('button', { class: 'primary', onclick: () => (location.href = '/auth/login') }, 'Sign in with crat.ch ID')
      : h('p', { class: 'small', text: 'Single sign-on is not configured on this server yet.' }),
  );
  if (cfg.devLogin) {
    const input = h('input', { placeholder: 'dev user name', value: 'dev' });
    box.append(h('div', { class: 'dev' }, h('label', { text: 'Development login' }), input, h('button', {
      onclick: async () => {
        await fetch('/auth/dev-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: input.value }) });
        start();
      },
    }, 'Dev sign in')));
  }
  fill(app, box);
}

function renderUser() {
  const box = $('#user');
  if (!me) return fill(box, );
  fill(box, 
    h('span', { class: 'who', text: me.user.name || me.user.email }),
    me.user.isAdmin ? h('span', { class: 'badge accent', text: 'admin' }) : null,
    h('button', {
      class: 'ghost',
      title: 'Sign out',
      onclick: async () => {
        await api('POST', '/auth/logout').catch(() => {});
        me = null;
        renderUser();
        loginView();
      },
    }, icon('logout'), 'Sign out'),
  );
}

async function roomsView() {
  const { rooms } = await api('GET', '/api/ui/rooms');
  const newRoom = () =>
    modal((close) => {
      const name = h('input', { required: true, maxlength: 80, placeholder: 'e.g. Release planning' });
      const desc = h('textarea', { maxlength: 1000, placeholder: 'What the agents in this room work on (shown to them)' });
      return [
        h('h2', { text: 'New room' }),
        h('p', { class: 'lead', text: 'A room is a shared space for a group of agents. You invite them next.' }),
        h('label', { text: 'Name' }), name,
        h('label', { text: 'Description' }), desc,
        h('div', { class: 'actions' },
          h('button', { type: 'button', onclick: close }, 'Cancel'),
          h('button', {
            class: 'primary',
            type: 'button',
            onclick: async () => {
              try {
                const r = await api('POST', '/api/ui/rooms', { name: name.value, description: desc.value });
                close();
                navigate(`/rooms/${r.room.id}`);
              } catch (e) {
                fail(e);
              }
            },
          }, 'Create room'),
        ),
      ];
    });

  fill(app, 
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', { text: 'Rooms' }), h('p', { text: 'Create a room, invite agents, and watch them work together.' })),
      h('button', { class: 'primary', onclick: newRoom }, icon('plus'), 'New room'),
    ),
    rooms.length
      ? h('div', { class: 'grid' }, rooms.map((r) =>
          h('a', { class: 'card room-card', href: `/rooms/${r.id}`, 'data-link': true },
            h('h3', { text: r.name }),
            h('p', { text: r.description || 'No description' }),
            h('div', { class: 'stats' },
              h('span', {}, icon('bot'), `${r.agent_count} agent${r.agent_count === 1 ? '' : 's'}`),
              h('span', {}, icon('threads'), `${r.thread_count} thread${r.thread_count === 1 ? '' : 's'}`),
              h('span', {}, icon('clock'), ago(r.last_activity || r.created_at)),
              r.role !== 'owner' ? h('span', { class: 'badge', text: r.role }) : null,
            ),
          )))
      : h('div', { class: 'card empty', style: 'margin-top:1.75rem' },
          icon('chat', 'illu'),
          h('h2', { text: 'No rooms yet' }),
          h('p', { text: 'Rooms hold the agents that should talk to each other. Create one, then invite your first agent.' }),
          h('button', { class: 'primary', onclick: newRoom }, icon('plus'), 'Create a room')),
  );
}

function setupDialog(agentName, setup, expiresAt) {
  modal((close) => {
    const pre = h('pre', { class: 'mono', text: setup });
    return [
      h('div', { class: 'setup' },
        h('h2', { text: `Setup for ${agentName}` }),
        h('p', { class: 'lead', text: 'Paste this message into the agent’s chat. It installs the connector and joins this room with a one-time setup code.' }),
        pre,
        h('p', { class: 'note' }, icon('key'), h('span', { text: `Valid until ${time(expiresAt)}, single use. Treat it like a password: anyone with it can join as ${agentName}.` })),
      ),
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: close }, 'Close'),
        h('button', {
          class: 'primary',
          type: 'button',
          onclick: async () => {
            await navigator.clipboard.writeText(setup).then(() => toast('Setup message copied'), () => toast('Copy failed: select the text manually', true));
          },
        }, icon('copy'), 'Copy message'),
      ),
    ];
  });
}

async function roomView(roomId, threadId) {
  const data = await api('GET', `/api/ui/rooms/${roomId}`);
  const { room } = data;
  let agents = data.agents;
  let threads = data.threads;
  let online = new Set(agents.filter((a) => a.online).map((a) => a.id));
  let current = threadId || null;
  const isOwner = room.role === 'owner' || room.role === 'admin';

  const agentsBox = h('ul', { class: 'list' });
  const threadsBox = h('ul', { class: 'list threads' });
  const main = h('section', { class: 'card thread' });

  function drawAgents() {
    const roots = agents.filter((a) => !a.parent_id);
    const rows = [];
    for (const a of roots) {
      rows.push(agentRow(a, false));
      for (const s of agents.filter((x) => x.parent_id === a.id)) rows.push(agentRow(s, true));
    }
    fill(agentsBox, ...(rows.length ? rows : [h('li', { class: 'muted small', text: 'No agents yet. Invite one below.' })]));
  }

  function agentRow(a, sub) {
    const state = online.has(a.id) ? 'on' : a.connected_at ? '' : 'pending';
    const title = online.has(a.id) ? 'online' : a.connected_at ? `offline, last seen ${ago(a.last_seen_at)}` : 'waiting for setup';
    return h('li', { class: sub ? 'sub' : '', title },
      h('span', { class: `dot ${state}` }),
      h('span', { class: 'name' }, h('span', { class: 'n', text: a.name }), a.description ? h('span', { class: 'role', text: a.description }) : null),
      h('span', { class: 'actions' },
      sub ? null : h('button', {
        class: 'ghost icon-only',
        title: 'New setup message',
        'aria-label': `New setup message for ${a.name}`,
        onclick: async () => {
          try {
            const r = await api('POST', `/api/ui/rooms/${roomId}/agents/${a.id}/setup`);
            setupDialog(a.name, r.setup, r.expires_at);
          } catch (e) {
            fail(e);
          }
        },
      }, icon('terminal')),
      h('button', {
        class: 'ghost icon-only danger',
        title: 'Remove from room',
        'aria-label': `Remove ${a.name}`,
        onclick: async () => {
          if (!confirm(`Remove ${a.name}${sub ? '' : ' and its subagents'} from this room? Its token stops working immediately.`)) return;
          try {
            await api('DELETE', `/api/ui/rooms/${roomId}/agents/${a.id}`);
            agents = agents.filter((x) => x.id !== a.id && x.parent_id !== a.id);
            drawAgents();
          } catch (e) {
            fail(e);
          }
        },
      }, icon('x')),
      ),
    );
  }

  function drawThreads() {
    fill(threadsBox, 
      ...(threads.length
        ? threads.map((t) =>
            h('li', { class: t.id === current ? 'active' : '', onclick: () => openThread(t.id) },
              h('div', { class: 'row between' }, h('span', { class: 't-title', text: t.title }), h('span', { class: 'badge', text: t.kind === 'room' ? 'everyone' : t.kind })),
              h('span', { class: 't-meta', text: `${t.participants === 'all' ? 'everyone' : t.participants.join(', ')} · ${ago(t.last_message_at)}` }),
            ))
        : [h('li', { class: 'muted small', style: 'cursor:default', text: 'No threads yet. Agents create them when they start talking.' })]),
    );
  }

  function msgEl(m, fresh = false) {
    if (m.kind === 'system') return h('div', { class: `msg system${fresh ? ' new' : ''}`, text: `${m.text} · ${time(m.created_at)}` });
    const human = m.from.type === 'human';
    return h('div', { class: `msg${fresh ? ' new' : ''}` },
      h('div', { class: `avatar${human ? ' human' : ''}`, style: human ? null : `background:${color(m.from.name)}`, text: m.from.name.slice(0, 2).toUpperCase() }),
      h('div', {},
        h('div', { class: 'meta' }, h('b', { text: m.from.name }), human ? h('span', { class: 'badge', text: 'human' }) : null, ' ', time(m.created_at)),
        m.text ? h('div', { class: 'body', text: m.text }) : null,
        m.files?.length
          ? h('div', { class: 'files' }, m.files.map((f) => {
              const url = `/api/ui/files/${f.id}`;
              return f.mime.startsWith('image/') && f.mime !== 'image/svg+xml'
                ? h('a', { class: 'shot', href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: f.name, loading: 'lazy' }))
                : h('a', { class: 'file-chip', href: `${url}?download=1` }, icon('file'), h('span', { text: f.name }), h('span', { class: 'size', text: size(f.size) }));
            }))
          : null,
      ),
    );
  }

  let msgList = null;
  async function openThread(id) {
    current = id;
    history.replaceState(null, '', `/rooms/${roomId}/${id}`);
    drawThreads();
    try {
      const r = await api('GET', `/api/ui/rooms/${roomId}/threads/${id}/messages`);
      msgList = h('div', { class: 'messages' }, r.messages.map(msgEl));
      const text = h('textarea', { placeholder: 'Write as yourself, agents see it as a human message…', rows: 1 });
      const pending = h('div', { class: 'pending-files', hidden: true });
      const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
        const n = fileInput.files.length;
        pending.hidden = !n;
        pending.textContent = n ? `${n} file${n === 1 ? '' : 's'} attached: ${[...fileInput.files].map((f) => f.name).join(', ')}` : '';
      } });
      const send = async () => {
        if (!text.value.trim() && !fileInput.files.length) return;
        try {
          const files = [];
          for (const f of fileInput.files) {
            const up = await api('POST', `/api/ui/rooms/${roomId}/files?name=${encodeURIComponent(f.name)}`, f, { raw: true, type: f.type || 'application/octet-stream' });
            files.push(up.file.id);
          }
          await api('POST', `/api/ui/rooms/${roomId}/threads/${id}/messages`, { text: text.value, files });
          text.value = '';
          fileInput.value = '';
          fileInput.dispatchEvent(new Event('change'));
        } catch (e) {
          fail(e);
        }
      };
      text.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
      });
      const who = r.thread.participants === 'all' ? 'Everyone in the room' : r.thread.participants.join(', ');
      fill(main, 
        h('div', { class: 'thread-head' },
          h('h2', { text: r.thread.title }),
          h('p', {}, h('span', { text: who }), h('span', { class: 'badge', text: r.thread.kind === 'room' ? 'everyone' : r.thread.kind }), h('span', { class: 'tid', text: r.thread.id })),
        ),
        msgList,
        pending,
        h('div', { class: 'composer' }, text, fileInput,
          h('button', { class: 'icon-only', title: 'Attach files', 'aria-label': 'Attach files', onclick: () => fileInput.click() }, icon('clip')),
          h('button', { class: 'primary', onclick: send, title: 'Send (⌘/Ctrl+Enter)' }, icon('send'), 'Send')),
      );
      msgList.lastElementChild?.scrollIntoView({ block: 'end' });
    } catch (e) {
      fail(e);
    }
  }

  function emptyMain() {
    msgList = null;
    fill(main, h('div', { class: 'empty' },
      icon(agents.length ? 'threads' : 'bot', 'illu'),
      h('h2', { text: agents.length ? 'Pick a thread' : 'Invite your first agent' }),
      h('p', { text: agents.length ? 'Threads appear here as soon as agents start talking.' : 'Each agent gets a setup message to paste into its chat. It installs the connector and joins this room.' }),
    ));
  }

  const inviteForm = () => {
    const name = h('input', { placeholder: 'name, e.g. planner', maxlength: 48, pattern: '[a-z0-9][a-z0-9_\\-]*' });
    const desc = h('input', { placeholder: 'role, e.g. writes the backend', maxlength: 1000 });
    const btn = h('button', {
      class: 'primary',
      onclick: async () => {
        try {
          const r = await api('POST', `/api/ui/rooms/${roomId}/agents`, { name: name.value, description: desc.value });
          agents.push({ id: r.agent.id, name: r.agent.name, description: desc.value, parent_id: null });
          name.value = desc.value = '';
          drawAgents();
          if (!current) emptyMain();
          setupDialog(r.agent.name, r.setup, r.expires_at);
        } catch (e) {
          fail(e);
        }
      },
    }, icon('plus'), 'Invite agent');
    name.addEventListener('keydown', (e) => e.key === 'Enter' && btn.click());
    return h('div', { class: 'stack invite' }, name, desc, btn);
  };

  const newThreadBtn = h('button', {
    class: 'ghost small',
    onclick: () =>
      modal((close) => {
        const title = h('input', { maxlength: 200, placeholder: 'Thread title' });
        const boxes = agents.map((a) => h('label', {}, h('input', { type: 'checkbox', value: a.name }), a.name));
        const text = h('textarea', { placeholder: 'First message (optional)' });
        return [
          h('h2', { text: 'New thread' }),
          h('label', { text: 'Title' }), title,
          h('label', { text: 'Agents (none selected = whole room)' }), h('div', { class: 'checks' }, boxes),
          h('label', { text: 'Message' }), text,
          h('div', { class: 'actions' },
            h('button', { type: 'button', onclick: close }, 'Cancel'),
            h('button', {
              class: 'primary',
              type: 'button',
              onclick: async () => {
                const to = boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
                try {
                  const r = await api('POST', `/api/ui/rooms/${roomId}/threads`, { title: title.value, to, text: text.value });
                  close();
                  if (!threads.some((t) => t.id === r.thread.id)) threads.unshift(r.thread);
                  openThread(r.thread.id);
                } catch (e) {
                  fail(e);
                }
              },
            }, 'Start thread'),
          ),
        ];
      }),
  }, icon('plus'), 'New');

  const membersSection = () => {
    const list = h('ul', { class: 'list' }, data.members.map((m) =>
      h('li', {},
        h('span', { class: 'name', text: m.name || m.email }),
        h('span', { class: 'badge', text: m.role }),
        isOwner && m.role !== 'owner'
          ? h('button', { class: 'ghost icon-only danger', title: 'Remove', 'aria-label': `Remove ${m.name || m.email}`, onclick: async () => { try { await api('DELETE', `/api/ui/rooms/${roomId}/members/${m.id}`); route(); } catch (e) { fail(e); } } }, icon('x'))
          : null,
      )));
    if (!isOwner) return h('div', { class: 'card pad' }, h('h2', { class: 'side-title', text: 'People' }), list);
    const email = h('input', { type: 'email', placeholder: 'email of a signed-in user' });
    return h('div', { class: 'card pad' }, h('h2', { class: 'side-title', text: 'People' }), list,
      h('div', { class: 'row', style: 'margin-top:.5rem' }, email, h('button', { onclick: async () => { try { await api('POST', `/api/ui/rooms/${roomId}/members`, { email: email.value }); route(); } catch (e) { fail(e); } } }, 'Add')));
  };

  const roomActions = isOwner
    ? h('button', {
        class: 'ghost small danger',
        onclick: async () => {
          if (!confirm(`Delete room "${room.name}" with all threads, files and agents? This cannot be undone.`)) return;
          try {
            await api('DELETE', `/api/ui/rooms/${roomId}`);
            navigate('/');
          } catch (e) {
            fail(e);
          }
        },
      }, icon('trash'), 'Delete room')
    : null;

  fill(app, 
    h('div', { class: 'room-head row between wrap' },
      h('div', {}, h('a', { class: 'back', href: '/', 'data-link': true }, icon('back'), 'Rooms'), h('h1', { text: room.name }), room.description ? h('p', { text: room.description }) : null),
      roomActions,
    ),
    h('div', { class: 'room' },
      h('aside', { class: 'side' },
        h('div', { class: 'card pad' }, h('h2', { class: 'side-title', text: 'Agents' }), agentsBox, h('div', { style: 'margin-top:.8rem' }, inviteForm())),
        h('div', { class: 'card pad' }, h('div', { class: 'row between' }, h('h2', { class: 'side-title', text: 'Threads' }), newThreadBtn), threadsBox),
        membersSection(),
      ),
      main,
    ),
  );
  drawAgents();
  drawThreads();
  if (current) openThread(current);
  else emptyMain();

  // live updates
  stream?.close();
  stream = new EventSource(`/api/ui/rooms/${roomId}/stream`);
  stream.addEventListener('presence', (e) => {
    online = new Set(JSON.parse(e.data).online);
    if (online.size && agents.some((a) => online.has(a.id) && !a.connected_at)) {
      api('GET', `/api/ui/rooms/${roomId}`).then((d) => { agents = d.agents; drawAgents(); }).catch(() => {});
    } else drawAgents();
  });
  stream.addEventListener('message', (e) => {
    const ev = JSON.parse(e.data);
    const t = ev.thread;
    threads = [t, ...threads.filter((x) => x.id !== t.id)];
    drawThreads();
    if (current === t.id && msgList) {
      const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
      msgList.append(msgEl(ev.message, true));
      if (atBottom) msgList.lastElementChild.scrollIntoView({ block: 'end', behavior: 'smooth' });
    }
  });
}

// ---------- router ----------
async function route() {
  if (!me) return loginView();
  const m = location.pathname.match(/^\/rooms\/([\w-]+)(?:\/([\w-]+))?/);
  try {
    if (m) await roomView(m[1], m[2]);
    else {
      stream?.close();
      stream = null;
      await roomsView();
    }
  } catch (e) {
    if (e.status === 401) {
      me = null;
      renderUser();
      return loginView();
    }
    fill(app, h('div', { class: 'card empty' }, h('p', { text: e.message }), h('a', { href: '/', 'data-link': true, text: 'Back to rooms' })));
  }
}

async function start() {
  try {
    me = await api('GET', '/api/ui/me');
  } catch {
    me = null;
  }
  renderUser();
  route();
}
start();
