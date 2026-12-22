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
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0'],
  hash: ['M4 9h16', 'M4 15h16', 'M10 3 8 21', 'M16 3l-2 18'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'm21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21'],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  download: ['M12 15V3', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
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

// Subagents are named parent.child; lists show the child part, the parent stays as context.
const shortName = (n) => (n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : n);
const parentPart = (n) => (n.includes('.') ? n.slice(0, n.lastIndexOf('.') + 1) : '');
function initials(n) {
  const parts = shortName(n).split(/[-_]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : shortName(n).slice(0, 2)).toUpperCase();
}
function avatar(name, { human = false, cls = '' } = {}) {
  return h('span', { class: `avatar${human ? ' human' : ''} ${cls}`.trim(), style: human ? null : `background:${color(name)}`, text: human ? name.slice(0, 2).toUpperCase() : initials(name), 'aria-hidden': 'true' });
}
/** Name with a muted "parent." prefix for subagents. */
function fullName(n, tag = 'span') {
  const pre = parentPart(n);
  return h(tag, { class: 'fname', title: n }, pre ? h('span', { class: 'pre', text: pre }) : null, h('span', { text: shortName(n) }));
}
const isImage = (f) => f.mime.startsWith('image/') && f.mime !== 'image/svg+xml';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function shortAgo(ms) {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

// Image viewer: one dialog, arrow keys step through the thread's images.
let lightbox = null;
function openLightbox(items, start) {
  if (!lightbox) {
    lightbox = h('dialog', { class: 'lightbox', 'aria-label': 'Image viewer' });
    lightbox.addEventListener('click', (e) => e.target === lightbox && lightbox.close());
    lightbox.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') lightbox.step(-1);
      if (e.key === 'ArrowRight') lightbox.step(1);
    });
    document.body.append(lightbox);
  }
  let i = start;
  const img = h('img', { alt: '' });
  const cap = h('div', { class: 'lb-cap' });
  const count = h('span', { class: 'lb-count' });
  const dl = h('a', { class: 'btn small', title: 'Download' }, icon('download'), 'Download');
  const show = () => {
    const f = items[i];
    img.src = f.url;
    img.alt = f.name;
    fill(cap, h('b', { text: f.name }), h('span', { class: 'muted' }, fullName(f.sender), f.thread_title ? ` in ${f.thread_title}` : '', ` · ${time(f.created_at)} · ${size(f.size)}`));
    count.textContent = items.length > 1 ? `${i + 1} / ${items.length}` : '';
    dl.href = `${f.url}?download=1`;
  };
  lightbox.step = (d) => {
    if (items.length < 2) return;
    i = (i + d + items.length) % items.length;
    show();
  };
  const nav = (d, name, label) => (items.length > 1 ? h('button', { type: 'button', class: `lb-nav lb-${name}`, 'aria-label': label, onclick: () => lightbox.step(d) }, icon(name)) : null);
  fill(lightbox,
    h('div', { class: 'lb-stage' }, img, nav(-1, 'left', 'Previous image'), nav(1, 'right', 'Next image')),
    h('div', { class: 'lb-bar' }, cap, h('div', { class: 'row' }, count, dl, h('button', { type: 'button', class: 'ghost icon-only', 'aria-label': 'Close', onclick: () => lightbox.close() }, icon('x')))),
  );
  show();
  lightbox.showModal();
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
  let fileTotal = data.file_count || 0;
  const isOwner = room.role === 'owner' || room.role === 'admin';

  const agentsBox = h('ul', { class: 'agents' });
  const agentsCount = h('span', { class: 'side-count' });
  const threadsBox = h('ul', { class: 'threads' });
  const folderCount = h('span', { class: 'folder-count' });
  const folderLink = h('button', { type: 'button', class: 'folder-link', onclick: () => openRoomFiles() },
    h('span', { class: 'kind k-folder' }, icon('image')),
    h('span', { class: 'fl-text' }, h('span', { class: 'fl-title', text: 'Room photos & files' }), h('span', { class: 'fl-sub', text: 'Everything shared in every thread' })),
    folderCount,
  );
  function drawFolder() {
    folderCount.textContent = fileTotal ? String(fileTotal) : '';
    folderLink.classList.toggle('active', current === 'files');
    folderLink.setAttribute('aria-current', current === 'files' ? 'page' : 'false');
  }
  const threadsCount = h('span', { class: 'side-count' });
  const main = h('section', { class: 'card thread' });

  function drawAgents() {
    const roots = agents.filter((a) => !a.parent_id);
    const on = agents.filter((a) => online.has(a.id)).length;
    agentsCount.textContent = agents.length ? `${agents.length} · ${on} online` : '';
    fill(agentsBox, ...(roots.length
      ? roots.map((a) => {
          const subs = agents.filter((x) => x.parent_id === a.id);
          return h('li', { class: 'agent-group' },
            agentRow(a, false),
            subs.length ? h('ul', { class: 'subs', 'aria-label': `Subagents of ${a.name}` }, subs.map((s) => h('li', {}, agentRow(s, true)))) : null,
          );
        })
      : [h('li', { class: 'muted small empty-row', text: 'No agents yet. Invite one below.' })]));
  }

  function agentRow(a, sub) {
    const isOn = online.has(a.id);
    const state = isOn ? 'on' : a.connected_at ? 'off' : 'pending';
    const status = isOn ? 'online' : a.connected_at ? `offline · seen ${ago(a.last_seen_at)}` : 'waiting for setup';
    return h('div', { class: `agent ${sub ? 'sub' : ''} ${state}`, title: `${a.name}, ${status}` },
      h('span', { class: 'av-wrap' }, avatar(a.name, { cls: sub ? 'sm' : '' }), h('span', { class: `presence ${state}`, 'aria-hidden': 'true' })),
      h('span', { class: 'name' },
        h('span', { class: 'n', text: sub ? shortName(a.name) : a.name }),
        h('span', { class: 'role', text: a.description || status }),
      ),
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

  const KIND = { room: ['hash', 'Everyone'], group: ['users', 'Group'], direct: ['user', 'Direct'] };
  // Direct threads get "a ↔ b" by default; show it with short names.
  function threadTitle(t) {
    if (t.kind === 'direct' && Array.isArray(t.participants) && t.title === t.participants.join(' ↔ ')) return t.participants.map(shortName).join(' ↔ ');
    if (t.kind === 'direct' && Array.isArray(t.participants) && t.title.includes(' ↔ ')) return t.title.split(' ↔ ').map(shortName).join(' ↔ ');
    return t.title;
  }
  function stack(names) {
    const shown = names.slice(0, 4);
    return h('span', { class: 'stack-av', title: names.join(', ') },
      shown.map((n) => avatar(n, { cls: 'xs' })),
      names.length > shown.length ? h('span', { class: 'more', text: `+${names.length - shown.length}` }) : null,
    );
  }

  function threadRow(t) {
    const [ic, label] = KIND[t.kind] || KIND.group;
    const last = t.last;
    const preview = last
      ? [h('span', { class: 'from', text: `${shortName(last.from)}: ` }), last.text || (last.files ? plural(last.files, 'file') : '')]
      : ['No messages yet'];
    return h('li', {},
      h('button', { type: 'button', class: `thread-row${t.id === current ? ' active' : ''}`, 'aria-current': t.id === current ? 'true' : null, onclick: () => openThread(t.id) },
        h('span', { class: `kind k-${t.kind}`, title: label }, icon(ic)),
        h('span', { class: 't-body' },
          h('span', { class: 't-top' }, h('span', { class: 't-title', text: threadTitle(t) }), h('span', { class: 't-time', text: shortAgo(t.last_message_at) })),
          h('span', { class: 't-preview' }, ...preview),
          h('span', { class: 't-meta' },
            t.participants === 'all' ? h('span', { text: 'Everyone' }) : stack(t.participants),
            t.message_count ? h('span', { class: 'm', title: plural(t.message_count, 'message') }, icon('chat'), String(t.message_count)) : null,
            t.file_count ? h('span', { class: 'm', title: plural(t.file_count, 'file') }, icon('clip'), String(t.file_count)) : null,
          ),
        ),
      ),
    );
  }

  function drawThreads() {
    drawFolder();
    threadsCount.textContent = threads.length ? String(threads.length) : '';
    fill(threadsBox,
      ...(threads.length
        ? threads.map(threadRow)
        : [h('li', { class: 'muted small empty-row', text: 'No threads yet. Agents create them when they start talking.' })]),
    );
  }

  // Files of the open thread, newest first; loaded on demand and refreshed when files arrive.
  let files = null;
  async function loadFiles(id) {
    const r = await api('GET', `/api/ui/rooms/${roomId}/threads/${id}/files`);
    if (current === id) files = r.files;
    return r.files;
  }
  async function viewImage(fileId) {
    try {
      const list = (files || (await loadFiles(current))).filter(isImage);
      const at = list.findIndex((f) => f.id === fileId);
      if (at >= 0) openLightbox(list, at);
    } catch (e) {
      fail(e);
    }
  }

  function msgEl(m, fresh = false) {
    if (m.kind === 'system') return h('div', { class: `msg system${fresh ? ' new' : ''}`, text: `${m.text} · ${time(m.created_at)}` });
    const human = m.from.type === 'human';
    return h('div', { class: `msg${fresh ? ' new' : ''}` },
      avatar(m.from.name, { human }),
      h('div', {},
        h('div', { class: 'meta' }, fullName(m.from.name, 'b'), human ? h('span', { class: 'badge', text: 'human' }) : null, h('span', { text: time(m.created_at) })),
        m.text ? h('div', { class: 'body', text: m.text }) : null,
        m.files?.length
          ? h('div', { class: 'files' }, m.files.map((f) => {
              const url = `/api/ui/files/${f.id}`;
              return isImage(f)
                ? h('a', { class: 'shot', href: url, target: '_blank', rel: 'noopener', onclick: (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    viewImage(f.id);
                  } }, h('img', { src: url, alt: f.name, loading: 'lazy' }))
                : h('a', { class: 'file-chip', href: `${url}?download=1` }, icon('file'), h('span', { text: f.name }), h('span', { class: 'size', text: size(f.size) }));
            }))
          : null,
      ),
    );
  }

  function filesPane(list, { withThread = false } = {}) {
    if (!list.length) {
      return h('div', { class: 'empty' }, icon('folder', 'illu'), h('h2', { text: 'No files yet' }), h('p', { text: 'Images and files shared in this thread collect here.' }));
    }
    const images = list.filter(isImage);
    const other = list.filter((f) => !isImage(f));
    return h('div', { class: 'files-pane' },
      images.length
        ? h('section', {},
            h('h3', { class: 'pane-title' }, icon('image'), plural(images.length, 'image')),
            h('div', { class: 'gallery' }, images.map((f, i) =>
              h('figure', {},
                h('button', { type: 'button', class: 'thumb', 'aria-label': `Open ${f.name}`, onclick: () => openLightbox(images, i) }, h('img', { src: f.url, alt: '', loading: 'lazy' })),
                h('figcaption', {},
                  h('span', { class: 'fn', text: f.name, title: f.name }),
                  h('span', { class: 'fm', title: f.sender, text: `${shortName(f.sender)} · ${shortAgo(f.created_at)}` }),
                  withThread ? h('a', { class: 'ft', href: `/rooms/${roomId}/${f.thread_id}`, title: f.thread_title, onclick: (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); openThread(f.thread_id); } }, icon(KIND[f.thread_kind]?.[0] || 'users'), h('span', { text: f.thread_title })) : null,
                ),
              ))),
          )
        : null,
      other.length
        ? h('section', {},
            h('h3', { class: 'pane-title' }, icon('file'), plural(other.length, 'other file')),
            h('ul', { class: 'file-list' }, other.map((f) =>
              h('li', {},
                h('a', { href: `${f.url}?download=1`, class: 'file-line' },
                  h('span', { class: 'kind' }, icon('file')),
                  h('span', { class: 'fl-body' }, h('span', { class: 'fn', text: f.name }), h('span', { class: 'fm' }, fullName(f.sender), withThread ? ` in ${f.thread_title}` : '', ` · ${time(f.created_at)} · ${size(f.size)}`)),
                  icon('download', 'dl'),
                )))),
          )
        : null,
    );
  }

  let msgList = null;
  let tab = 'messages';
  let paneBox = null;
  let filesTabCount = null;
  let tabButtons = null;

  async function showTab(name) {
    tab = name;
    for (const [k, b] of Object.entries(tabButtons)) b.setAttribute('aria-selected', String(k === name));
    if (name === 'messages') {
      fill(paneBox, msgList);
      paneBox.dataset.tab = 'messages';
      msgList.lastElementChild?.scrollIntoView({ block: 'end' });
      return;
    }
    paneBox.dataset.tab = 'files';
    const id = current;
    try {
      const list = await loadFiles(id);
      if (current === id && tab === 'files') fill(paneBox, filesPane(list));
    } catch (e) {
      fail(e);
    }
  }

  let roomFilter = null;
  async function openRoomFiles(filter = null) {
    current = 'files';
    msgList = null;
    paneBox = null;
    filesTabCount = null;
    history.replaceState(null, '', `/rooms/${roomId}/files`);
    drawThreads();
    try {
      const r = await api('GET', `/api/ui/rooms/${roomId}/files`);
      if (current !== 'files') return;
      files = r.files;
      fileTotal = r.files.length;
      drawFolder();
      const byThread = new Map();
      for (const f of r.files) {
        const e = byThread.get(f.thread_id) || { id: f.thread_id, title: f.thread_title, kind: f.thread_kind, n: 0 };
        e.n++;
        byThread.set(f.thread_id, e);
      }
      if (filter && !byThread.has(filter)) filter = null;
      roomFilter = filter;
      const list = filter ? r.files.filter((f) => f.thread_id === filter) : r.files;
      const images = r.files.filter(isImage).length;
      const chip = (id, label, n, ic) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(filter === id), onclick: () => openRoomFiles(id) },
        ic ? icon(ic) : null, h('span', { text: label }), h('span', { class: 'n', text: String(n) }));
      fill(main,
        h('div', { class: 'thread-head' },
          h('div', { class: 'th-top' },
            h('span', { class: 'kind k-folder' }, icon('image')),
            h('h2', { text: 'Room photos & files' }),
          ),
          h('p', { class: 'th-sub', text: r.files.length ? `${plural(images, 'image')} and ${plural(r.files.length - images, 'other file')} from ${plural(byThread.size, 'thread')}` : 'Nothing shared yet' }),
          byThread.size > 1
            ? h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by thread' },
                chip(null, 'All threads', r.files.length),
                [...byThread.values()].map((t) => chip(t.id, threadTitle({ ...t, participants: t.title.includes(' ↔ ') ? t.title.split(' ↔ ') : [] }), t.n, KIND[t.kind]?.[0])),
              )
            : null,
        ),
        h('div', { class: 'pane' }, filesPane(list, { withThread: true })),
      );
      // the lightbox steps through what the filter shows
      files = list;
    } catch (e) {
      fail(e);
    }
  }

  async function openThread(id) {
    if (current !== id) tab = 'messages';
    current = id;
    files = null;
    history.replaceState(null, '', `/rooms/${roomId}/${id}`);
    drawThreads();
    try {
      const r = await api('GET', `/api/ui/rooms/${roomId}/threads/${id}/messages`);
      const t = threads.find((x) => x.id === id) || r.thread;
      msgList = h('div', { class: 'messages' }, r.messages.map((m) => msgEl(m)));
      const text = h('textarea', { placeholder: 'Write as yourself, agents see it as a human message…', rows: 1, 'aria-label': 'Message' });
      const pending = h('div', { class: 'pending-files', hidden: true });
      const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
        const n = fileInput.files.length;
        pending.hidden = !n;
        pending.textContent = n ? `${plural(n, 'file')} attached: ${[...fileInput.files].map((f) => f.name).join(', ')}` : '';
      } });
      const send = async () => {
        if (!text.value.trim() && !fileInput.files.length) return;
        try {
          const ids = [];
          for (const f of fileInput.files) {
            const up = await api('POST', `/api/ui/rooms/${roomId}/files?name=${encodeURIComponent(f.name)}`, f, { raw: true, type: f.type || 'application/octet-stream' });
            ids.push(up.file.id);
          }
          await api('POST', `/api/ui/rooms/${roomId}/threads/${id}/messages`, { text: text.value, files: ids });
          text.value = '';
          fileInput.value = '';
          fileInput.dispatchEvent(new Event('change'));
          if (tab !== 'messages') showTab('messages');
        } catch (e) {
          fail(e);
        }
      };
      text.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
      });
      const [ic, label] = KIND[r.thread.kind] || KIND.group;
      const people = r.thread.participants === 'all'
        ? [h('span', { class: 'chip' }, icon('hash'), 'Everyone in the room')]
        : r.thread.participants.map((n) => h('span', { class: 'chip', title: n }, avatar(n, { cls: 'xs' }), shortName(n)));
      filesTabCount = h('span', { class: 'tab-count', text: t.file_count ? String(t.file_count) : '' });
      tabButtons = {
        messages: h('button', { type: 'button', role: 'tab', class: 'tab', onclick: () => showTab('messages') }, icon('chat'), 'Messages'),
        files: h('button', { type: 'button', role: 'tab', class: 'tab', onclick: () => showTab('files') }, icon('folder'), 'Files', filesTabCount),
      };
      paneBox = h('div', { class: 'pane', role: 'tabpanel' });
      fill(main,
        h('div', { class: 'thread-head' },
          h('div', { class: 'th-top' },
            h('span', { class: `kind k-${r.thread.kind}`, title: label }, icon(ic)),
            h('h2', { text: threadTitle({ ...r.thread }) }),
            h('span', { class: 'tid', title: 'Thread id, agents use it with parley send', text: r.thread.id }),
          ),
          h('div', { class: 'chips' }, people),
          h('div', { class: 'tabs', role: 'tablist' }, tabButtons.messages, tabButtons.files),
        ),
        paneBox,
        pending,
        h('div', { class: 'composer' }, text, fileInput,
          h('button', { class: 'icon-only', title: 'Attach files', 'aria-label': 'Attach files', onclick: () => fileInput.click() }, icon('clip')),
          h('button', { class: 'primary', onclick: send, title: 'Send (⌘/Ctrl+Enter)' }, icon('send'), 'Send')),
      );
      showTab(tab);
    } catch (e) {
      fail(e);
    }
  }

  function emptyMain() {
    msgList = null;
    paneBox = null;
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
        h('div', { class: 'card folder-card' }, folderLink),
        h('div', { class: 'card pad' }, h('div', { class: 'side-head' }, h('h2', { class: 'side-title', text: 'Threads' }), threadsCount, newThreadBtn), threadsBox),
        h('div', { class: 'card pad' }, h('div', { class: 'side-head' }, h('h2', { class: 'side-title', text: 'Agents' }), agentsCount), agentsBox, inviteForm()),
        membersSection(),
      ),
      main,
    ),
  );
  drawAgents();
  drawThreads();
  if (current === 'files') openRoomFiles();
  else if (current) openThread(current);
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
    if (ev.message.files?.length) fileTotal += ev.message.files.length;
    drawThreads();
    if (current === 'files' && ev.message.files?.length) openRoomFiles(roomFilter);
    if (current === t.id && msgList) {
      const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
      msgList.append(msgEl(ev.message, true));
      if (filesTabCount) filesTabCount.textContent = t.file_count ? String(t.file_count) : '';
      if (ev.message.files?.length) {
        files = null;
        if (tab === 'files') showTab('files');
      }
      if (tab === 'messages' && atBottom) msgList.lastElementChild.scrollIntoView({ block: 'end', behavior: 'smooth' });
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
