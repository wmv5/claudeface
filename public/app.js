'use strict';
/* global Terminal, FitAddon, WebLinksAddon */

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Everything is shades of orange on black.
const PALETTE = ['#ffffff', '#e6e6e6', '#cccccc', '#b3b3b3', '#999999', '#f2f2f2', '#d9d9d9', '#bfbfbf'];
const CAT = {
  read: { color: '#e4edf5', label: 'Read' },
  search: { color: '#cfdce8', label: 'Search' },
  web: { color: '#bccddc', label: 'Web' },
  edit: { color: '#93aac0', label: 'Edit' },
  run: { color: '#7f99b2', label: 'Run' },
  mcp: { color: '#a8bccf', label: 'Tool' },
  skill: { color: '#eef4f9', label: 'Skill' },
  plan: { color: '#d8e3ee', label: 'Plan' },
  agent: { color: '#6c879f', label: 'Agent' },
  think: { color: '#8d9aa7', label: 'Think' },
  other: { color: '#9eacba', label: 'Tool' },
};
const STATUS = {
  starting: { label: 'Starting', cls: 'starting' },
  working: { label: 'Working', cls: 'working' },
  'needs-you': { label: 'Needs you', cls: 'needs' },
  idle: { label: 'Your turn', cls: 'idle' },
  ended: { label: 'Ended', cls: 'ended' },
};
const st = (s) => STATUS[s?.status] || STATUS.starting;

const ICON = {
  grid: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="5" height="5" rx="1.3"/><rect x="9" y="2" width="5" height="5" rx="1.3"/><rect x="2" y="9" width="5" height="5" rx="1.3"/><rect x="9" y="9" width="5" height="5" rx="1.3"/></svg>',
  single: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.6"/></svg>',
  split: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.6"/><path d="M8 2.5v11"/></svg>',
  plus: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
  clock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4" stroke-linecap="round"/></svg>',
  web: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"/><path d="M8 4.5l2.5 1 1 2.5-1 2.5-2.5 1-2.5-1-1-2.5 1-2.5z"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/></svg>',
  shrink: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 8h8"/></svg>',
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
function loadPrefs() { try { return JSON.parse(localStorage.getItem('hub.prefs')) || {}; } catch { return {}; } }
const prefs = loadPrefs();
const state = {
  projects: [], sessions: new Map(), events: new Map(), history: [], home: '',
  view: prefs.view || 'overview', projectId: prefs.projectId || null, active: prefs.active || {},
  layout: prefs.layout || 'tabs', renaming: null, armed: null, fold: prefs.fold || {},
  bubble: { shown: prefs.bubbleShown !== false, open: !!prefs.bubbleOpen },
  bv: { min: !!prefs.bvMin, big: !!prefs.bvBig }, limitsMin: !!prefs.limitsMin,
  chromeSids: new Set(), live: new Map(), usage: new Map(), limits: null, ctx: new Map(),
};
function savePrefs() {
  try {
    localStorage.setItem('hub.prefs', JSON.stringify({
      view: state.view, projectId: state.projectId, active: state.active, layout: state.layout, fold: state.fold,
      bubbleShown: state.bubble.shown, bubbleOpen: state.bubble.open, bvMin: state.bv.min, bvBig: state.bv.big, limitsMin: state.limitsMin,
    }));
  } catch {}
}
const currentProject = () => (state.view === 'project' ? state.projects.find((p) => p.id === state.projectId) : null);
const projectOf = (s) => state.projects.find((p) => p.id === s?.projectId);
const colorOf = (p) => (!p ? PALETTE[0] : PALETTE.includes(p.color) ? p.color : PALETTE[Math.max(0, state.projects.indexOf(p)) % PALETTE.length]);
const projectSessions = (pid) => [...state.sessions.values()].filter((s) => s.projectId === pid).sort((a, b) => a.startedAt - b.startedAt);
const tilde = (p) => (state.home && p?.startsWith(state.home) ? '~' + p.slice(state.home.length) : p);
const initials = (name) => {
  const words = String(name).split(/[^a-zA-Z0-9]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
};
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------
let ws;
const waiters = {};
// Heartbeat: a connection can die silently (sleep, Wi-Fi change) without ever firing "close", which
// left the page frozen. Any message counts as life; when it's quiet we ask the server something tiny,
// and if nothing comes back in time we drop the socket and reconnect.
const BEAT_PATH = '/private/var/empty';
let lastMsgAt = Date.now(), beatSentAt = 0, failedConnects = 0;
function connect() {
  const sock = new WebSocket(`ws://${location.host}/ws?token=${window.HUB_TOKEN}`);
  ws = sock;
  let opened = false;
  sock.onopen = () => { opened = true; failedConnects = 0; lastMsgAt = Date.now(); beatSentAt = 0; $('#conn').hidden = true; };
  sock.onmessage = (e) => {
    lastMsgAt = Date.now(); beatSentAt = 0;
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    try { handle(m); } catch (err) { diag('handle-error', String(err && err.stack || err)); }
  };
  sock.onclose = async () => {
    if (ws !== sock) return; // an old socket we already replaced
    $('#conn').hidden = false;
    if (!opened) failedConnects++;
    // Only reload when the server is up but keeps refusing us (it restarted with a new token).
    if (failedConnects >= 2) {
      try {
        const r = await fetch('/api/ping', { cache: 'no-store' });
        if (r.ok) { location.reload(); return; }
      } catch {}
    }
    setTimeout(connect, 1000);
  };
}
function dropAndReconnect(why) {
  diag('reconnect', why);
  const old = ws;
  ws = null;
  try { old.onclose = old.onmessage = null; old.close(); } catch {}
  $('#conn').hidden = false;
  connect();
}
setInterval(() => {
  if (!ws || ws.readyState !== 1) return;
  const now = Date.now();
  if (beatSentAt && now - beatSentAt > 8000) { dropAndReconnect('no reply to heartbeat'); return; }
  if (!beatSentAt && now - lastMsgAt > 15000) { beatSentAt = now; ws.send(JSON.stringify({ t: 'ls', path: BEAT_PATH })); }
}, 2000);

// Freeze log: notes main-thread stalls and reconnects in localStorage ("cf-diag") and the console,
// so the next freeze leaves evidence.
function diag(kind, detail) {
  const row = { at: new Date().toISOString(), kind, detail, hidden: document.hidden, dormant, terms: terms.size };
  console.warn('[claudeface]', row);
  try {
    const log = JSON.parse(localStorage.getItem('cf-diag') || '[]');
    log.push(row);
    localStorage.setItem('cf-diag', JSON.stringify(log.slice(-200)));
  } catch {}
}
let tickAt = performance.now();
setInterval(() => {
  const now = performance.now(), gap = now - tickAt - 1000;
  tickAt = now;
  if (gap > 1500 && !document.hidden) diag('stall', `page was stuck ~${Math.round(gap)} ms`);
}, 1000);
// Pulse: what the page is doing right now, every 2 s ("cf-alive"), so a freeze can be told apart
// from a page that runs but stopped drawing (frames per second drop to 0) or stopped hearing the server.
let frames = 0;
(function countFrame() { frames++; requestAnimationFrame(countFrame); })();
setInterval(() => {
  const active = document.activeElement;
  const row = { at: new Date().toISOString(), fps: frames / 2, sinceServerMs: Date.now() - lastMsgAt, ws: ws?.readyState,
    hidden: document.hidden, focused: document.hasFocus(), dormant, typingIn: active?.className || active?.tagName,
    pending: [...terms.values()].reduce((n, t) => n + t.pending.length, 0) };
  frames = 0;
  try { localStorage.setItem('cf-alive', JSON.stringify(row)); } catch {}
}, 2000);
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.duration > 700) diag('long-task', `${Math.round(e.duration)} ms`);
  }).observe({ type: 'longtask', buffered: false });
} catch {}
window.addEventListener('error', (e) => diag('error', String(e.error?.stack || e.message)));
window.addEventListener('unhandledrejection', (e) => diag('rejection', String(e.reason?.stack || e.reason)));
const send = (m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

function handle(m) {
  if (typeof TOV !== 'undefined' && TOV.onMsg(m)) return;
  switch (m.t) {
    case 'hello': {
      if (m.account) state.account = m.account;
      send({ t: 'monitor' });
      for (const sid of [...terms.keys()]) disposeTerm(sid);
      state.projects = m.projects;
      state.history = m.history;
      state.home = m.home;
      state.sessions.clear();
      state.events.clear();
      for (const s of m.sessions) {
        const { buf, events, ...meta } = s;
        state.sessions.set(s.id, meta);
        state.events.set(s.id, events);
        if (events.some(isChrome)) noteChrome(s.id);
        ensureTerm(s.id).pending = buf; // written once the terminal is on screen at its real size
      }
      if (!state.projects.find((p) => p.id === state.projectId)) { state.projectId = null; state.view = 'overview'; }
      render();
      if (currentProject()) focusSoon(state.active[state.projectId]);
      break;
    }
    case 'out': termWrite(m.sid, m.data); break;
    case 'session': {
      const prev = state.sessions.get(m.s.id);
      state.sessions.set(m.s.id, m.s);
      if (!state.events.has(m.s.id)) state.events.set(m.s.id, []);
      ensureTerm(m.s.id);
      if (prev && prev.status !== m.s.status) statusChanged(m.s, prev.status);
      render();
      break;
    }
    case 'event': {
      const list = state.events.get(m.sid) || [];
      const i = list.findIndex((e) => e.id === m.ev.id);
      if (i >= 0) list[i] = m.ev; else { list.push(m.ev); if (list.length > 400) list.shift(); }
      state.events.set(m.sid, list);
      vizHit(m.sid, m.ev, i < 0);
      if (isChrome(m.ev)) { noteChrome(m.sid); pollSoon(); }
      render();
      break;
    }
    case 'exit': render(); break;
    case 'closed':
      state.sessions.delete(m.sid);
      state.events.delete(m.sid);
      vizStates.delete(m.sid);
      brains.delete(m.sid);
      disposeTerm(m.sid);
      render();
      break;
    case 'focus': {
      const s = state.sessions.get(m.sid);
      if (s) openSession(s.projectId, s.id);
      break;
    }
    case 'projects': state.projects = m.projects; render(); break;
    case 'monitor': state.mon.data = m; state.mon.pending = {}; if (state.view === 'overview') render(); break;
    case 'monitorAct':
      toast(`${m.ok ? '✓' : '✗'} ${esc(m.msg)}`);
      delete state.mon.pending[`${m.machine}:${m.target}`];
      break;
    case 'account': state.account = { current: m.current, accounts: m.accounts }; render(); break;
    case 'accountResult':
      state.accountNote = m.error || (m.signIn ? 'Sign in to that account in the new tab: type /login and pick it. Then press the switch again.'
        : m.later ? `Switched. ${m.moved} tab${m.moved === 1 ? '' : 's'} moved; ${m.later} will move when ${m.later === 1 ? 'it finishes' : 'they finish'}.`
        : `Switched. ${m.moved} tab${m.moved === 1 ? '' : 's'} moved.`);
      clearTimeout(state.accountNoteTimer);
      state.accountNoteTimer = setTimeout(() => { state.accountNote = ''; render(); }, 9000);
      render();
      break;
    case 'moved': openSession(m.projectId, m.sid); break;
    case 'history': state.history = m.history; render(); break;
    default:
      if (m.t === 'ls' && m.path === BEAT_PATH) break; // heartbeat reply
      waiters[m.t]?.(m);
  }
}

// ---------------------------------------------------------------------------
// Terminals
// ---------------------------------------------------------------------------
const TERM_THEME = {
  background: '#070707', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#070707', selectionBackground: '#ffffff40',
  black: '#1a1a1a', red: '#f0f0f0', green: '#d6d6d6', yellow: '#e6e6e6', blue: '#bdbdbd', magenta: '#cfcfcf', cyan: '#dedede', white: '#e8e8e8',
  brightBlack: '#6a6a6a', brightRed: '#ffffff', brightGreen: '#eeeeee', brightYellow: '#f5f5f5', brightBlue: '#d4d4d4',
  brightMagenta: '#e2e2e2', brightCyan: '#efefef', brightWhite: '#ffffff',
};
const terms = new Map();
const PENDING_MAX = 800_000;

function ensureTerm(sid) {
  if (terms.has(sid)) return terms.get(sid);
  const el = document.createElement('div');
  el.className = 'term';
  el.innerHTML = '<div class="term-head"></div><div class="term-body"></div><div class="term-ended" hidden></div>' +
    `<button class="term-add" data-act="add-files" data-sid="${sid}" title="Add files from anywhere on your Mac (Photos too)">+</button>`;
  const t = { sid, term: null, fit: null, el, opened: false, pending: '', headKey: '', sizeTimer: 0, fitQueued: false, visible: false, parkTimer: 0 };
  makeXterm(t);
  el.addEventListener('mousedown', () => { if (state.layout === 'grid' && state.active[state.projectId] !== sid) setActive(sid, false); });
  new ResizeObserver(() => queueFit(t)).observe(el.querySelector('.term-body'));
  terms.set(sid, t);
  $('#stage').appendChild(el);
  return t;
}

// One xterm per tab. Hidden tabs give theirs up (see parkTerm), so this can run again for the same tab.
function makeXterm(t) {
  const { sid } = t;
  const term = new Terminal({
    fontFamily: '"SF Mono", Menlo, Monaco, monospace', fontSize: 13, lineHeight: 1.15, theme: TERM_THEME,
    cursorBlink: true, scrollback: 10000, allowProposedApi: true,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => window.open(uri, '_blank')));
  // Claude's fullscreen view asks for every mouse move; hover-only moves just make it repaint, so
  // they are dropped (clicks, drags and the wheel still go through).
  term.onData((data) => { if (!HOVER_ONLY.test(data)) send({ t: 'in', sid, data }); });
  // Tell Claude about size changes once things settle, not on every intermediate frame.
  term.onResize(({ cols, rows }) => {
    clearTimeout(t.sizeTimer);
    t.sizeTimer = setTimeout(() => { if (!dormant && t.term === term) send({ t: 'resize', sid, cols, rows }); }, 90);
  });
  term.attachCustomKeyEventHandler((e) => {
    if (e.key === 'Enter' && e.shiftKey) { // newline inside Claude's prompt
      if (e.type === 'keydown') send({ t: 'in', sid, data: '\x1b\r' });
      return false;
    }
    return !isHotkey(e);
  });
  t.term = term; t.fit = fit; t.opened = false; t.visible = false;
}

// A tab hidden for a while closes its xterm and only keeps a short text buffer. With 20+ tabs
// open, every hidden xterm kept parsing Claude's constant repaints and the page froze for 10-40 s.
// Showing the tab again opens a fresh xterm and has Claude redraw (fullscreen tabs redraw fully).
const PARK_AFTER_MS = 20_000;
const PARKED_MAX = 300_000;
function parkTerm(t) {
  clearTimeout(t.parkTimer); t.parkTimer = 0;
  if (!t.opened || t.el.classList.contains('show')) return;
  clearTimeout(t.sizeTimer);
  try { t.term.dispose(); } catch {}
  t.el.querySelector('.term-body').replaceChildren();
  t.pending = '';
  makeXterm(t);
  t.parked = true;
}

const HOVER_ONLY = /^(?:\x1b\[<(?:35|39|43|47|51|55|59|63);\d+;\d+M)+$/;

function termWrite(sid, data) {
  const t = terms.get(sid);
  if (!t) return;
  t.paintBytes = (t.paintBytes || 0) + data.length;
  if (t.opened) { t.term.write(data); return; }
  t.pending += data;
  const max = t.parked ? PARKED_MAX : PENDING_MAX;
  if (t.pending.length > max) t.pending = t.pending.slice(-max * 0.8);
}

function queueFit(t) {
  if (t.fitQueued) return;
  t.fitQueued = true;
  requestAnimationFrame(() => { t.fitQueued = false; fitTerm(t); });
}

// Size the terminal to its box. Skips mid-layout measurements (tiny or hidden boxes),
// which is what used to squeeze text into a thin column.
function fitTerm(t) {
  if (!t || !t.el.isConnected || !t.el.classList.contains('show')) return;
  const body = t.el.querySelector('.term-body');
  if (body.clientWidth < 120 || body.clientHeight < 60) return;
  const first = !t.opened;
  if (first) { t.term.open(body); t.opened = true; t.parked = false; t.needsPaint = true; }
  const dims = t.fit.proposeDimensions();
  if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows) || dims.cols < 20 || dims.rows < 5) return;
  const changed = dims.cols !== t.term.cols || dims.rows !== t.term.rows;
  if (changed) t.term.resize(dims.cols, dims.rows);
  // A fresh xterm (first open, or reopened after parking) starts blank even when nothing new
  // arrived, so it always gets the screen modes and a full repaint from Claude.
  if (t.pending || t.needsPaint) {
    const buf = withScreenModes(t, t.pending);
    t.pending = '';
    t.needsPaint = false;
    if (buf) t.term.write(buf);
    // Saved output was drawn at whatever size the session had before; have Claude repaint at this size.
    redraw(t);
  }
  if (!t.visible) { t.visible = true; t.term.refresh(0, t.term.rows - 1); }
}

// Replays are only the tail of a tab's output, so they can miss the codes Claude sent at startup to
// switch to its fullscreen screen and turn on the mouse. Without them the tab draws in the wrong mode
// (no input box, no status line, no clicks). Put them back unless the tail itself sets them.
function withScreenModes(t, buf) {
  const s = state.sessions.get(t.sid);
  if (!s || s.exited) return buf;
  let pre = '';
  if (!/\x1b\[\?(?:1049|1047|47)[hl]/.test(buf)) pre += '\x1b[?1049h\x1b[2J\x1b[H';
  if (!/\x1b\[\?1006[hl]/.test(buf)) pre += '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
  return pre + buf;
}

// Make Claude repaint the whole screen by nudging its size down a row and back. A busy or swapping
// Claude can miss a quick nudge (it reads the size once and sees no change), which left tabs black
// with no input box. So wait between the steps, then check a full repaint actually arrived and retry.
function redraw(t, tries = 0) {
  const s = state.sessions.get(t.sid);
  if (!s || s.exited || dormant || !t.opened) return;
  clearTimeout(t.redrawTimer);
  const { cols, rows } = t.term;
  send({ t: 'resize', sid: t.sid, cols, rows: rows - 1 });
  t.redrawTimer = setTimeout(() => {
    t.paintBytes = 0;
    send({ t: 'resize', sid: t.sid, cols: t.term.cols, rows: t.term.rows });
    t.redrawTimer = setTimeout(() => {
      if (t.paintBytes < 1500 && tries < 3 && t.el.classList.contains('show')) redraw(t, tries + 1);
    }, 1500);
  }, 350);
}

function disposeTerm(sid) {
  const t = terms.get(sid);
  if (!t) return;
  clearTimeout(t.sizeTimer); clearTimeout(t.parkTimer); clearTimeout(t.redrawTimer);
  t.term.dispose();
  t.el.remove();
  terms.delete(sid);
}

function focusSoon(sid) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = terms.get(sid);
    if (!t) return;
    fitTerm(t);
    if (t.opened && !document.querySelector('.modal-back, .pop input')) t.term.focus();
  }));
}

function termSize() {
  const t = terms.get(state.active[state.projectId]);
  if (t?.opened) return { cols: t.term.cols, rows: t.term.rows };
  const stage = $('#stage');
  return { cols: Math.max(60, Math.floor((stage.clientWidth - 30) / 7.9)), rows: Math.max(20, Math.floor((stage.clientHeight - 20) / 17.5)) };
}

// If Claudeface is open in more than one window, the one you're using owns the terminal
// sizes and the animations; the others go quiet instead of fighting over size and the GPU.
let dormant = false;
const windowBus = 'BroadcastChannel' in window ? new BroadcastChannel('claudeface-window') : null;
function claimWindow() {
  windowBus?.postMessage({ t: 'claim' });
  const wasDormant = dormant;
  if (dormant) { dormant = false; document.body.classList.remove('dormant'); wakeViz(); }
  for (const t of terms.values()) {
    if (!t.opened || !t.el.classList.contains('show')) continue;
    fitTerm(t);
    if (wasDormant) redraw(t); // it missed output while another window had it, so repaint fully
    else send({ t: 'resize', sid: t.sid, cols: t.term.cols, rows: t.term.rows });
  }
}
if (windowBus) windowBus.onmessage = (e) => { if (e.data?.t === 'claim') { dormant = true; document.body.classList.add('dormant'); } };
window.addEventListener('focus', claimWindow);
// Looping CSS animations (status dots, spinners) rest while another app is in front.
const markBlur = () => document.body.classList.toggle('blurred', !document.hasFocus());
window.addEventListener('focus', markBlur);
window.addEventListener('blur', markBlur);
window.addEventListener('pointerdown', () => { if (dormant) claimWindow(); }, true);
document.fonts?.ready.then(() => { for (const t of terms.values()) queueFit(t); });

// ---------------------------------------------------------------------------
// The brain: a 3D cloud of neurons per session. Each kind of work is a cluster;
// every action fires a signal from Claude's core into its cluster, and it
// cascades through the network. Agents show up as big neurons wired in.
// ---------------------------------------------------------------------------
const SPOKES = ['read', 'search', 'web', 'tools', 'edit', 'run', 'skill', 'agent'];
const SPOKE_LABEL = { read: 'read', search: 'search', web: 'web', tools: 'tools', edit: 'edit', run: 'run', skill: 'skills', agent: 'agents' };
const SPOKE_COLOR = { read: '#e4edf5', search: '#cfdce8', web: '#bccddc', tools: '#a8bccf', edit: '#93aac0', run: '#7f99b2', skill: '#eef4f9', agent: '#6c879f' };
const spokeOf = (cat) => (SPOKES.includes(cat) ? cat : cat === 'plan' ? 'skill' : 'tools');
const vizStates = new Map();
const brains = new Map(); // sid → the session's growing brain, shared by every view of it

function vizState(sid) {
  let v = vizStates.get(sid);
  if (!v) {
    v = { energy: Object.fromEntries(SPOKES.map((k) => [k, 0])), waves: [], errAt: 0, yaw: 0, pitch: 0 };
    vizStates.set(sid, v);
  }
  return v;
}

function vizHit(sid, ev, fresh) {
  const v = vizState(sid);
  const now = performance.now();
  if (ev.kind === 'tool' && ev.state === 'error') v.errAt = now;
  if (!fresh) return;
  if (ev.kind === 'tool') { const k = isChrome(ev) ? 'web' : spokeOf(ev.cat); v.energy[k] = Math.min(3, v.energy[k] + 1); }
  else if (ev.kind === 'prompt') v.waves.push({ t0: now, strong: true });
  else if (ev.kind === 'reply') v.waves.push({ t0: now, strong: false });
  else if (ev.kind === 'agent-start' || ev.kind === 'agent-stop') v.energy.agent = Math.min(3, v.energy.agent + 1);
  // A brain that already exists grows live; one built later replays the whole history.
  const brain = brains.get(sid);
  if (brain) grow(brain, ev, now, true);
  wakeViz();
}

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
};
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The brain starts as just Claude's core and grows from what actually happens:
// the first action of a kind sprouts that area, every action after it grows a
// neuron there, agents grow in as big neurons, and each prompt and reply knits
// links between areas. It is rebuilt from the session's history on reload.
const BRAIN_MAX = 450;
function brainLink(b, i, j) {
  if (i == null || j == null || i === j || b.adj[i].includes(j)) return;
  b.adj[i].push(j);
  b.adj[j].push(i);
  b.edges.push([i, j]);
}
const dist3 = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
function clusterDir(k) {
  const i = SPOKES.indexOf(k), K = SPOKES.length;
  const y = 1 - ((i + 0.5) / K) * 2, rad = Math.sqrt(1 - y * y), th = i * 2.39996;
  return { x: Math.cos(th) * rad, y, z: Math.sin(th) * rad };
}
function newBrain(sid) {
  return {
    nodes: [{ x: 0, y: 0, z: 0, k: 'core', a: 0, size: 1.6, core: true, d: 0, born: -1e9 }],
    edges: [], adj: [[]], hubs: {}, members: {}, agents: new Map(), signals: [],
    r: seeded(hashStr(sid)), last: performance.now(), dt: 0, rot: (hashStr(sid) % 628) / 100,
  };
}
function getBrain(sid) {
  let b = brains.get(sid);
  if (!b) {
    b = newBrain(sid);
    for (const ev of state.events.get(sid) || []) grow(b, ev, 0, false);
    brains.set(sid, b);
  }
  return b;
}
const travel = (b, i, j) => 160 + dist3(b.nodes[i], b.nodes[j]) * 560;
function addNode(b, n, now, bornAt) {
  n.a = bornAt > 0 ? 1 : 0;
  n.born = bornAt;
  n.d = dist3(n, b.nodes[0]);
  b.nodes.push(n);
  b.adj.push([]);
  return b.nodes.length - 1;
}
function nearestIn(b, n, list, count) {
  return list.map((j) => [j, dist3(n, b.nodes[j])]).sort((p, q) => p[1] - q[1]).slice(0, count).map((p) => p[0]);
}
function clampIn(p, max) {
  const L = Math.hypot(p.x, p.y, p.z);
  if (L > max) { p.x *= max / L; p.y *= max / L; p.z *= max / L; }
  return p;
}
function sendSignal(b, from, to, now, stage, depth, next) {
  b.signals.push({ a: from, b: to, t0: now, dur: travel(b, from, to), stage, depth, next });
}

function ensureHub(b, k, now, animate, from) {
  if (b.hubs[k] != null) return b.hubs[k];
  const d = clusterDir(k), r = b.r;
  const p = { x: d.x * 0.5 + (r() - 0.5) * 0.08, y: d.y * 0.5 + (r() - 0.5) * 0.08, z: d.z * 0.5 + (r() - 0.5) * 0.08 };
  const bornAt = animate ? now + 160 + dist3(b.nodes[from], p) * 560 : -1e9;
  const idx = addNode(b, { ...p, k, size: 1, hub: true }, now, bornAt);
  b.hubs[k] = idx;
  b.members[k] = [idx];
  brainLink(b, 0, idx);
  if (from !== 0) brainLink(b, from, idx);
  return idx;
}

function bridge(b, k, now, animate) {
  const others = Object.keys(b.members).filter((x) => x !== k);
  if (!others.length || !b.members[k]) return;
  const o = others[Math.floor(b.r() * others.length)];
  const A = b.members[k][Math.floor(b.r() * b.members[k].length)];
  const B = nearestIn(b, b.nodes[A], b.members[o], 1)[0];
  if (B == null) return;
  brainLink(b, A, B);
  if (animate) sendSignal(b, A, B, now, 'bridge', 1);
}

function grow(b, ev, now, animate) {
  const r = b.r;
  if (ev.kind === 'tool') {
    const k = isChrome(ev) ? 'web' : spokeOf(ev.cat);
    const from = ev.agent && ev.agent !== 'main' && b.agents.has(ev.agent) ? b.agents.get(ev.agent) : 0;
    const hub = ensureHub(b, k, now, animate, from);
    const mem = b.members[k];
    if (b.nodes.length >= BRAIN_MAX) { // full grown: actions still fire into their area
      if (animate) { b.nodes[from].a = 1; sendSignal(b, from, hub, now, 'hub', 0, mem[Math.floor(r() * mem.length)]); }
      return;
    }
    const c = b.nodes[hub], d = clusterDir(k);
    const spread = 0.07 + 0.035 * Math.sqrt(mem.length);
    const p = clampIn({
      x: c.x + (r() - 0.5) * 2 * spread + d.x * spread * 0.7 * r(),
      y: c.y + (r() - 0.5) * 2 * spread + d.y * spread * 0.7 * r(),
      z: c.z + (r() - 0.5) * 2 * spread + d.z * spread * 0.7 * r(),
    }, 1.02);
    // it appears when the signal reaches it: core (or agent) → area → new neuron
    const bornAt = animate ? now + travel(b, from, hub) + 160 + dist3(c, p) * 560 : -1e9;
    const idx = addNode(b, { ...p, k, size: 0.3 + r() * 0.45 }, now, bornAt);
    for (const j of nearestIn(b, b.nodes[idx], mem, mem.length > 3 ? 2 : 1)) brainLink(b, idx, j);
    if (from) brainLink(b, idx, from);
    mem.push(idx);
    if (mem.length % 6 === 0) bridge(b, k, now, animate);
    if (animate) { b.nodes[from].a = 1; sendSignal(b, from, hub, now, 'hub', 0, idx); }
  } else if (ev.kind === 'agent-start' && ev.agent && !b.agents.has(ev.agent)) {
    const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1), rad = 0.3 + r() * 0.2;
    const p = { x: Math.sin(ph) * Math.cos(th) * rad, y: Math.cos(ph) * rad, z: Math.sin(ph) * Math.sin(th) * rad };
    const bornAt = animate ? now + 160 + Math.hypot(p.x, p.y, p.z) * 560 : -1e9;
    const idx = addNode(b, { ...p, k: 'agent', size: 1.35, agent: ev.agent }, now, bornAt);
    brainLink(b, 0, idx);
    const others = b.nodes.map((_, j) => j).filter((j) => j !== 0 && j !== idx);
    for (const j of nearestIn(b, b.nodes[idx], others, 2)) brainLink(b, idx, j);
    b.agents.set(ev.agent, idx);
    if (animate) sendSignal(b, 0, idx, now, 'grow', 1);
  } else if (ev.kind === 'prompt' || ev.kind === 'reply') {
    // every exchange knits the areas of the brain closer together
    const ks = Object.keys(b.members);
    if (ks.length >= 2) for (let q = 0; q < (ev.kind === 'prompt' ? 1 : 2); q++) bridge(b, ks[Math.floor(r() * ks.length)], now, animate);
  }
}

// The core's own branches: dendrites forking off the cell body with little boutons at
// their tips, plus one longer axon. Fixed per session, they turn with the brain.
function makeDendrites(r) {
  const out = [];
  const dir = () => { const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1); return { x: Math.sin(ph) * Math.cos(th), y: Math.cos(ph), z: Math.sin(ph) * Math.sin(th) }; };
  const branch = (start, d, len, steps, width, depth) => {
    const pts = [start];
    let p = start, dd = { ...d };
    for (let i = 0; i < steps; i++) {
      dd = { x: dd.x + (r() - 0.5) * 0.7, y: dd.y + (r() - 0.5) * 0.7, z: dd.z + (r() - 0.5) * 0.7 };
      const L = Math.hypot(dd.x, dd.y, dd.z) || 1;
      dd = { x: dd.x / L, y: dd.y / L, z: dd.z / L };
      p = { x: p.x + dd.x * (len / steps), y: p.y + dd.y * (len / steps), z: p.z + dd.z * (len / steps) };
      pts.push(p);
      if (depth < 2 && i >= 1 && i < steps - 1 && r() < 0.45) branch(p, { x: dd.x + (r() - 0.5) * 1.4, y: dd.y + (r() - 0.5) * 1.4, z: dd.z + (r() - 0.5) * 1.4 }, len * (0.45 + r() * 0.2), Math.max(2, steps - 2), width * 0.6, depth + 1);
    }
    out.push({ pts, width, tip: depth > 0 || r() < 0.7, phase: r() * Math.PI * 2 });
  };
  const n = 7 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const d = dir();
    branch({ x: d.x * 0.03, y: d.y * 0.03, z: d.z * 0.03 }, d, 0.11 + r() * 0.08, 4, 1, 0);
  }
  const a = dir(); // the axon: longer, thinner, ending in a small spray of terminals
  const before = out.length;
  branch({ x: a.x * 0.03, y: a.y * 0.03, z: a.z * 0.03 }, a, 0.34, 8, 0.75, 1);
  for (let i = before; i < out.length; i++) out[i].axon = true;
  return out;
}

function stepBrain(b, now) {
  const dt = Math.min(300, now - b.last);
  b.last = now;
  b.dt = dt;
  const fade = Math.exp(-dt / 450);
  for (const n of b.nodes) n.a *= fade;
  const keep = [];
  for (const sg of b.signals) {
    if (now < sg.t0 + sg.dur) { keep.push(sg); continue; }
    const tgt = b.nodes[sg.b];
    tgt.a = 1;
    if (sg.stage === 'hub' && sg.next != null) {
      keep.push({ a: sg.b, b: sg.next, t0: now, dur: travel(b, sg.b, sg.next), stage: 'grow', depth: 0 });
    } else if (sg.stage === 'grow' && sg.depth < 1) {
      // the new neuron's arrival lights its direct neighbours of the same kind
      for (const j of b.adj[sg.b]) {
        if (j !== sg.a && j !== 0 && b.nodes[j].k === tgt.k && b.r() < 0.5) keep.push({ a: sg.b, b: j, t0: now, dur: travel(b, sg.b, j), stage: 'grow', depth: 1 });
      }
    }
  }
  b.signals = keep.length > 260 ? keep.slice(-260) : keep;
}

function drawBrain(canvas, now) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, w, h);
  const s = state.sessions.get(canvas.dataset.viz);
  if (!s) return;
  const mode = canvas.dataset.mode;
  const full = mode === 'full', tab = mode === 'tab';
  const b = getBrain(s.id);
  const v = vizState(s.id);
  stepBrain(b, now);

  const t = now / 1000;
  const status = s.exited ? 'ended' : s.status;
  const working = status === 'working', needs = status === 'needs-you', ended = status === 'ended';
  b.rot += (working ? 0.7 : ended ? 0.12 : 0.38) * (b.dt / 1000);
  const yaw = b.rot + v.yaw;
  const pitch = 0.35 + 0.16 * Math.sin(t * 0.21) + v.pitch;
  const cx = w / 2, cy = h / 2;
  const R = (Math.min(w, h) / 2) * (full ? 0.9 : tab ? 0.95 : 0.9);
  const D = 2.6, cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  for (const n of b.nodes) {
    const x1 = n.x * cyw - n.z * syw, z1 = n.x * syw + n.z * cyw;
    const y2 = n.y * cp - z1 * sp, z2 = n.y * sp + z1 * cp;
    const sc = D / (D + z2);
    n.px = cx + x1 * sc * R;
    n.py = cy + y2 * sc * R;
    n.ps = sc;
    n.fog = 1 - 0.62 * Math.min(1, Math.max(0, (z2 + 0.9) / 1.8));
  }

  // waves of light rolling out from the core: your prompt, Claude's reply, and a hot heartbeat when it needs you
  const fronts = v.waves.map((wv) => ({ f: ((now - wv.t0) / 1400) * 1.15, amt: wv.strong ? 0.85 : 0.5, hot: false }));
  if (needs) fronts.push({ f: ((t * 0.85) % 1) * 1.15, amt: 0.8, hot: true });
  const boost = (n) => {
    let a = 0, hot = false;
    for (const fr of fronts) {
      const k = Math.max(0, 1 - Math.abs(n.d - fr.f) / 0.11) * fr.amt;
      if (k > a) { a = k; hot = fr.hot; }
    }
    return [a, hot];
  };

  // ambient glow
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.15);
  glow.addColorStop(0, rgba(needs ? '#678aad' : '#7998b7', ended ? 0.02 : working ? 0.12 : needs ? 0.14 : 0.06));
  glow.addColorStop(1, rgba('#7998b7', 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // synapses
  ctx.lineWidth = full ? 0.6 : 0.5;
  ctx.strokeStyle = rgba('#91abc4', ended ? 0.05 : full ? 0.1 : 0.13);
  ctx.beginPath();
  for (const [i, j] of b.edges) {
    if (b.nodes[i].born > now || b.nodes[j].born > now) continue;
    ctx.moveTo(b.nodes[i].px, b.nodes[i].py);
    ctx.lineTo(b.nodes[j].px, b.nodes[j].py);
  }
  ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  for (const [i, j] of b.edges) {
    const A = b.nodes[i], B = b.nodes[j];
    const act = Math.max(A.a, B.a);
    if (act < 0.12 || A.born > now || B.born > now) continue;
    ctx.strokeStyle = rgba(SPOKE_COLOR[B.k] || '#aec1d3', act * 0.5 * Math.min(A.fog, B.fog));
    ctx.lineWidth = (full ? 0.7 : 0.5) + act * (full ? 1.1 : 0.6);
    ctx.beginPath();
    ctx.moveTo(A.px, A.py);
    ctx.lineTo(B.px, B.py);
    ctx.stroke();
  }

  // signals racing along axons
  for (const sg of b.signals) {
    const q = (now - sg.t0) / sg.dur;
    if (q < 0 || q > 1) continue;
    const A = b.nodes[sg.a], B = b.nodes[sg.b];
    const x = A.px + (B.px - A.px) * q, y = A.py + (B.py - A.py) * q;
    const q0 = Math.max(0, q - 0.4);
    const x0 = A.px + (B.px - A.px) * q0, y0 = A.py + (B.py - A.py) * q0;
    const col = SPOKE_COLOR[B.k] || '#aec1d3';
    const fog = A.fog + (B.fog - A.fog) * q;
    const tail = ctx.createLinearGradient(x0, y0, x, y);
    tail.addColorStop(0, rgba(col, 0));
    tail.addColorStop(1, rgba(col, 0.9 * fog));
    ctx.strokeStyle = tail;
    ctx.lineWidth = (full ? 1.7 : tab ? 0.8 : 1.1) * (sg.stage === 'hub' ? 1.4 : 1);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x, y);
    ctx.stroke();
    const hr = (full ? 4.5 : tab ? 1.8 : 2.8) * (sg.stage === 'hub' ? 1.5 : 1);
    const hg = ctx.createRadialGradient(x, y, 0, x, y, hr * 2.5);
    hg.addColorStop(0, rgba('#eef2f6', 0.95 * fog));
    hg.addColorStop(0.35, rgba(col, 0.7 * fog));
    hg.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(x, y, hr * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // neurons, far to near
  const order = b.nodes.map((_, i) => i).sort((i, j) => b.nodes[i].ps - b.nodes[j].ps);
  const baseR = full ? 2.4 : tab ? 0.9 : 1.5;
  for (const i of order) {
    const n = b.nodes[i];
    if (n.core || n.born > now) continue;
    const g = Math.min(1, (now - n.born) / 420);
    const swell = g < 1 ? 1 - (1 - g) ** 3 : 1;
    const [wb, hot] = boost(n);
    const agent = n.agent && s.agents.find((x) => x.id === n.agent);
    const live = agent && agent.status === 'working';
    const a = Math.min(1, Math.max(n.a, wb) + (v.energy[n.k] || 0) * 0.07 + (live ? 0.35 + 0.25 * Math.sin(t * 5 + i) : 0));
    const rr = baseR * n.size * n.ps * (1 + a * 0.9) * swell * (g < 1 ? 1 + (1 - g) * 1.5 : 1);
    const col = hot && wb > n.a ? '#678aad' : SPOKE_COLOR[n.k] || '#9db3ca';
    if (a > 0.15 && !ended) {
      const g = ctx.createRadialGradient(n.px, n.py, 0, n.px, n.py, rr * 4.5);
      g.addColorStop(0, rgba(col, a * 0.55 * n.fog));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(n.px, n.py, rr * 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = a > 0.5 ? rgba('#eef2f6', (0.5 + a * 0.5) * n.fog) : rgba(col, (a > 0.12 ? 0.55 + a : 0.32) * n.fog);
    ctx.beginPath();
    ctx.arc(n.px, n.py, Math.max(0.5, rr), 0, Math.PI * 2);
    ctx.fill();
    if (agent && !live && !tab) { // finished agent: hollow ring
      ctx.strokeStyle = rgba('#c4d2df', 0.5 * n.fog);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(n.px, n.py, rr + 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
  }
  ctx.globalCompositeOperation = 'source-over';

  // labels in the big view
  if (full) {
    ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'middle';
    for (const k of Object.keys(b.hubs)) {
      const n = b.nodes[b.hubs[k]];
      if (n.born > now) continue;
      const dx = n.px - cx, dy = n.py - cy, len = Math.hypot(dx, dy) || 1;
      ctx.textAlign = dx >= 0 ? 'left' : 'right';
      ctx.fillStyle = rgba('#c4d2df', (0.28 + Math.min(0.5, v.energy[k] * 0.25)) * n.fog + 0.08);
      ctx.fillText(SPOKE_LABEL[k].toUpperCase(), n.px + (dx / len) * 16, n.py + (dy / len) * 10);
    }
    ctx.font = '500 10px -apple-system, BlinkMacSystemFont, sans-serif';
    for (const [id, idx] of b.agents) {
      const a = s.agents.find((x) => x.id === id);
      if (!a) continue;
      const n = b.nodes[idx];
      if (n.born > now) continue;
      const label = a.label.length > 22 ? a.label.slice(0, 21) + '…' : a.label;
      ctx.textAlign = n.px >= cx ? 'left' : 'right';
      ctx.fillStyle = rgba('#e8edf2', (a.status === 'working' ? 0.9 : 0.4) * n.fog);
      ctx.fillText(label, n.px + (n.px >= cx ? 10 : -10), n.py);
    }
  }

  if (full && b.nodes.length === 1) {
    ctx.font = '500 11.5px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = rgba('#c4d2df', 0.45);
    ctx.fillText('The brain grows as Claude works', cx, cy + Math.max(46, R * 0.42));
  }

  // the core: Claude's cell body, with dendrites and an axon branching off it
  if (!b.dend) b.dend = makeDendrites(seeded(hashStr(s.id + ':dendrites')));
  const fireLvl = Math.min(1, b.nodes[0].a + (working ? 0.25 : 0) + (needs ? 0.35 : 0));
  if (!tab) {
    const proj = (q) => {
      const x1 = q.x * cyw - q.z * syw, z1 = q.x * syw + q.z * cyw;
      const y2 = q.y * cp - z1 * sp, z2 = q.y * sp + z1 * cp;
      const sc = D / (D + z2);
      return { x: cx + x1 * sc * R, y: cy + y2 * sc * R, f: 1 - 0.5 * Math.min(1, Math.max(0, (z2 + 0.4) / 0.8)) };
    };
    const tint = ended ? '#3b556e' : needs ? '#678aad' : '#9db3ca';
    ctx.lineCap = 'round';
    for (const dn of b.dend) {
      const P = dn.pts.map(proj);
      for (let i = 1; i < P.length; i++) {
        const taper = 1 - (i - 1) / P.length;
        ctx.strokeStyle = rgba(tint, (0.28 + fireLvl * 0.4) * P[i].f * (dn.axon ? 0.85 : 1));
        ctx.lineWidth = Math.max(0.4, (full ? 2.2 : 1.2) * dn.width * taper);
        ctx.beginPath();
        ctx.moveTo(P[i - 1].x, P[i - 1].y);
        ctx.lineTo(P[i].x, P[i].y);
        ctx.stroke();
      }
      if (dn.tip) {
        const q = P[P.length - 1];
        const glowT = 0.35 + 0.65 * fireLvl * (0.6 + 0.4 * Math.sin(t * 4 + dn.phase));
        const br = (full ? 2 : 1.2) * (dn.axon ? 0.9 : 1);
        ctx.fillStyle = rgba(fireLvl > 0.4 ? '#dce4ec' : tint, glowT * q.f);
        ctx.beginPath();
        ctx.arc(q.x, q.y, br, 0, Math.PI * 2);
        ctx.fill();
      }
      // a spark runs out along each branch when Claude fires
      if (fireLvl > 0.5 && !ended) {
        const u = ((t * 1.3 + dn.phase) % 1) * (P.length - 1), i = Math.floor(u), f = u - i;
        if (P[i + 1]) {
          const x = P[i].x + (P[i + 1].x - P[i].x) * f, y = P[i].y + (P[i + 1].y - P[i].y) * f;
          ctx.fillStyle = rgba('#eef2f6', 0.8 * (fireLvl - 0.4));
          ctx.beginPath();
          ctx.arc(x, y, full ? 1.6 : 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  const coreBase = Math.max(tab ? 2.6 : full ? 5 : 3.2, R * (tab ? 0.11 : 0.045));
  const beat = working ? 0.13 * Math.sin(t * 6) : needs ? 0.22 * Math.abs(Math.sin(t * 4)) : ended ? 0 : 0.05 * Math.sin(t * 1.6);
  const rc = coreBase * (1 + beat + b.nodes[0].a * 0.25);
  const stops = ended ? ['#466483', '#28394a', '#000000'] : needs ? ['#eef2f6', '#678aad', '#678aad'] : working ? ['#eef2f6', '#9db3ca', '#678aad'] : ['#eef2f6', '#c4d2df', '#9db3ca'];
  if (!ended) {
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(cx, cy, rc * 0.4, cx, cy, rc * (working || needs ? 3 : 2.2));
    halo.addColorStop(0, rgba(stops[2], working || needs ? 0.5 : 0.28));
    halo.addColorStop(1, rgba(stops[2], 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, rc * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  const core = ctx.createRadialGradient(cx - rc * 0.25, cy - rc * 0.25, 0, cx, cy, rc);
  core.addColorStop(0, stops[0]);
  core.addColorStop(0.55, stops[1]);
  core.addColorStop(1, stops[2]);
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, rc, 0, Math.PI * 2);
  ctx.fill();
  if (working && !tab) {
    ctx.strokeStyle = rgba('#c4d2df', 0.75);
    ctx.lineWidth = full ? 1.6 : 1.1;
    ctx.beginPath();
    ctx.arc(cx, cy, rc * 2.2, t * 3.2, t * 3.2 + 1.3);
    ctx.stroke();
  }
  if (now - v.errAt < 700) {
    ctx.strokeStyle = rgba('#678aad', 0.9 * (1 - (now - v.errAt) / 700));
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, rc * 2.3, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// Drag the big brain to spin it.
let spinDrag = null;
document.addEventListener('pointerdown', (e) => {
  const c = e.target.closest?.('canvas[data-mode="full"]');
  if (!c || e.button !== 0) return;
  spinDrag = { sid: c.dataset.viz, x: e.clientX, y: e.clientY };
  c.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', (e) => {
  if (!spinDrag) return;
  const v = vizState(spinDrag.sid);
  wakeViz(1500);
  v.yaw += (e.clientX - spinDrag.x) * 0.012;
  v.pitch = Math.max(-1.2, Math.min(1.2, v.pitch + (e.clientY - spinDrag.y) * 0.012));
  spinDrag.x = e.clientX;
  spinDrag.y = e.clientY;
});
document.addEventListener('pointerup', () => { spinDrag = null; });

// The big brain repaints at ~15fps and the small ones at ~4fps; all pause while you scroll, so the
// terminal stays smooth.
let lastVizFrame = performance.now(), lastPaint = 0, lastSmallPaint = 0, wheelAt = 0;
document.addEventListener('wheel', () => { wheelAt = performance.now(); }, { passive: true, capture: true });
function paintViz(now, onlyBig) {
  document.querySelectorAll(onlyBig ? 'canvas[data-viz][data-mode="full"]:not(.paused)' : 'canvas[data-viz]:not(.paused)').forEach((c) => drawBrain(c, now));
}
let vizAwakeUntil = 0;
const wakeViz = (ms = 3500) => { vizAwakeUntil = Math.max(vizAwakeUntil, performance.now() + ms); };
function vizBusy(now) {
  if (now < vizAwakeUntil || spinDrag) return true;
  for (const s of state.sessions.values()) if (!s.exited && (s.status === 'working' || s.status === 'needs-you')) return true;
  for (const b of brains.values()) if (b.signals.length) return true;
  return false;
}
function vizLoop(now) {
  const dt = now - lastVizFrame;
  lastVizFrame = now;
  const decay = Math.exp(-dt / 2600);
  for (const v of vizStates.values()) {
    for (const k of SPOKES) v.energy[k] *= decay;
    if (v.waves.length && now - v.waves[0].t0 > 1600) v.waves = v.waves.filter((wv) => now - wv.t0 <= 1600);
  }
  // Full speed only while Claude is doing something and this window is the one you're using.
  // Idle, in the background, or while you scroll, it stops redrawing entirely.
  const frame = dormant || document.hidden ? Infinity : !document.hasFocus() ? 500 : 66;
  // Busy: the small brains animate too, a few times a second. Idle: only the big brain keeps
  // slowly turning, and in the background it drops to two frames a second.
  const busy = vizBusy(now);
  if (now - lastPaint >= frame && now - wheelAt > 250) {
    const small = busy && now - lastSmallPaint >= Math.max(frame, 250);
    if (small) lastSmallPaint = now;
    lastPaint = now;
    paintViz(now, !small);
  }
  requestAnimationFrame(vizLoop);
}
requestAnimationFrame(vizLoop);

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function openProject(pid) {
  state.view = 'project';
  state.projectId = pid;
  render();
  focusSoon(state.active[pid]);
}
function openSession(pid, sid) {
  state.view = 'project';
  state.projectId = pid;
  state.active[pid] = sid;
  render();
  focusSoon(sid);
}
function setActive(sid, focus = true) {
  state.active[state.projectId] = sid;
  render();
  if (focus) focusSoon(sid);
}
function newSession(pid, mode) {
  pid = pid || state.projectId;
  if (!pid) return openAddProject();
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  if (state.view !== 'project' || state.projectId !== pid) openProject(pid);
  requestAnimationFrame(() => send({ t: 'newSession', projectId: pid, continue: mode === 'continue', ...termSize() }));
}
function resume(pid, claudeId) {
  const live = [...state.sessions.values()].find((s) => s.claudeId === claudeId && !s.exited);
  if (live) return openSession(live.projectId, live.id);
  if (state.view !== 'project' || state.projectId !== pid) openProject(pid);
  requestAnimationFrame(() => send({ t: 'newSession', projectId: pid, resume: claudeId, ...termSize() }));
}
function closeClick(sid) {
  const s = state.sessions.get(sid);
  if (s && !s.exited && s.status === 'working' && state.armed !== sid) {
    state.armed = sid;
    render();
    setTimeout(() => { if (state.armed === sid) { state.armed = null; render(); } }, 3000);
    return;
  }
  state.armed = null;
  send({ t: 'closeSession', sid });
}

function statusChanged(s, prev) {
  const p = projectOf(s);
  const watching = document.hasFocus() && state.view === 'project' && state.active[state.projectId] === s.id;
  let msg = null;
  if (s.status === 'needs-you') msg = `<b>${esc(p?.name)}</b> needs you — ${esc(s.notice || s.title)}`;
  else if (prev === 'working' && s.status === 'idle') msg = `<b>${esc(p?.name)}</b> finished · ${esc(s.title)} — your turn`;
  if (!msg || watching) return;
  toast(msg, () => openSession(s.projectId, s.id));
  if (!document.hasFocus() && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(`${p?.name || 'Claude'} · ${s.status === 'needs-you' ? 'needs you' : 'your turn'}`, { body: s.notice || s.summary || s.title, icon: '/icon.svg' });
    n.onclick = () => { window.focus(); openSession(s.projectId, s.id); n.close(); };
  }
}

function toast(html, onClick) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${html}</span>`;
  el.onclick = () => { onClick?.(); el.remove(); };
  $('#toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), 7000);
  setTimeout(() => el.remove(), 7500);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
let raf = 0;
function render() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
function draw() {
  if (!state.renaming) drawSidebar();
  drawMain();
  drawDrawer();
  drawBrowser();
  paintViz(performance.now()); // repaint fresh canvases right away so nothing flickers
  const needs = [...state.sessions.values()].filter((s) => s.status === 'needs-you').length;
  document.title = needs ? `(${needs}) Claudeface` : 'Claudeface';
  savePrefs();
}

function drawSidebar() {
  const live = [...state.sessions.values()];
  const running = live.filter((s) => s.status === 'working' || s.status === 'needs-you').length;
  $('#sidebar').innerHTML = `
    <div class="brand"><img src="/icon.svg" alt=""><span class="glow-text">Claudeface</span></div>
    <button class="nav ${state.view === 'overview' ? 'on' : ''}" data-act="overview">${ICON.grid}<span>Overview</span>${running ? `<span class="count">${running} live</span>` : ''}</button>
    <div class="side-label"><span>Projects</span><button class="icon-btn" data-act="add-project" title="Add project">${ICON.plus}</button></div>
    <div class="plist">
      ${state.projects.map((p) => {
        const ss = projectSessions(p.id);
        const cur = currentProject()?.id === p.id;
        // Open by default for the project you're in; the arrow remembers your choice.
        const open = ss.length > 0 && (state.fold[p.id] ?? cur);
        return `<div class="pitem ${cur ? 'on' : ''}" data-act="project" data-id="${p.id}" style="--c:${colorOf(p)}">
          <span class="pbadge">${esc(initials(p.name))}</span>
          <span class="pname">${esc(p.name)}</span>
          ${open ? '' : `<span class="pdots">${ss.slice(0, 6).map((s) => `<i class="sdot ${st(s).cls}" title="${esc(s.title)}"></i>`).join('')}</span>`}
          <button class="pmore" data-act="project-menu" data-id="${p.id}" title="Project options">⋯</button>
          ${ss.length ? `<button class="pfold ${open ? 'open' : ''}" data-act="project-fold" data-id="${p.id}" data-v="${open ? '' : '1'}" title="${open ? 'Hide' : 'Show'} tabs">▸</button>` : ''}
        </div>
        ${open ? `<div class="psubs" style="--c:${colorOf(p)}">${ss.map((s, i) => `
          <div class="psub ${cur && state.active[p.id] === s.id ? 'on' : ''}" data-act="open-session" data-sid="${s.id}" title="${esc(s.title)} · ⌥${i + 1}">
            <i class="sdot ${st(s).cls}"></i><span class="pname" data-rename="${s.id}">${esc(s.title)}</span>
            <button class="pmore" data-act="session-menu" data-sid="${s.id}" title="Rename">⋯</button>
          </div>`).join('')}
          <div class="psub add" data-act="new-session" data-id="${p.id}">+ New session</div>
        </div>` : ''}`;
      }).join('') || '<p class="side-empty">No projects yet</p>'}
    </div>
    ${limitsHTML()}
    <div class="side-foot"><kbd>⌥N</kbd> new <kbd>⌥1–9</kbd> tabs <kbd>⌥[ ]</kbd> projects <kbd>⌥O</kbd> overview <kbd>⌥B</kbd> web</div>`;
}

function drawMain() {
  const p = currentProject();
  document.body.classList.toggle('mode-overview', !p);
  if (!p) { drawOverview(); syncStage(null, [], null); return; }
  const ss = projectSessions(p.id);
  let sid = state.active[p.id];
  if (!ss.find((s) => s.id === sid)) sid = state.active[p.id] = ss[ss.length - 1]?.id;
  drawTopbar(p, ss);
  if (!state.renaming) drawTabs(p, ss, sid);
  syncStage(p, ss, sid);
}

function drawTopbar(p, ss) {
  const hist = state.history.filter((h) => h.projectId === p.id);
  $('#topbar').innerHTML = `
    <div class="crumb" style="--c:${colorOf(p)}">
      <span class="pbadge lg">${esc(initials(p.name))}</span>
      <div><h1>${esc(p.name)}</h1><div class="path">${esc(tilde(p.path))}</div></div>
    </div>
    <div class="actions">
      ${ss.length > 1 ? `<div class="seg">
        <button data-act="layout" data-v="tabs" class="${state.layout === 'tabs' ? 'on' : ''}" title="One at a time">${ICON.single}</button>
        <button data-act="layout" data-v="grid" class="${state.layout === 'grid' ? 'on' : ''}" title="Side by side">${ICON.split}</button>
      </div>` : ''}
      ${hist.length ? `<button class="btn ghost" data-act="recent-menu">${ICON.clock} Recent</button>` : ''}
      <button class="btn primary" data-act="new-session">${ICON.plus} New session</button>
      <button class="icon-btn ${state.bubble.shown ? 'on' : ''}" data-act="toggle-bubble" title="Show or hide the web">${ICON.web}</button>
    </div>`;
}

function drawTabs(p, ss, sid) {
  $('#tabs').innerHTML = ss.map((s, i) => `
    <div class="tab ${s.id === sid ? 'on' : ''}" data-act="tab" data-sid="${s.id}" title="${esc(s.title)} · ⌥${i + 1}">
      <i class="sdot ${st(s).cls}"></i>
      <span class="ttl" data-rename="${s.id}">${esc(s.title)}</span>
      <button class="x ${state.armed === s.id ? 'armed' : ''}" data-act="close" data-sid="${s.id}" title="Close session">${state.armed === s.id ? 'Stop it?' : '×'}</button>
    </div>`).join('') + `<button class="tab-add" data-act="new-session" title="New session (⌥N)">+</button>`;
}

function syncStage(p, ss, sid) {
  const stage = $('#stage');
  const cls = `stage layout-${state.layout}`;
  if (stage.className !== cls) stage.className = cls;
  const shown = !p ? [] : state.layout === 'grid' ? ss : ss.filter((s) => s.id === sid);
  const ids = new Set(shown.map((s) => s.id));
  stage.style.setProperty('--cols', shown.length <= 1 ? 1 : shown.length <= 4 ? 2 : 3);
  for (const [id, t] of terms) {
    const vis = ids.has(id);
    if (t.el.classList.contains('show') !== vis) {
      t.el.classList.toggle('show', vis);
      if (vis) { clearTimeout(t.parkTimer); t.parkTimer = 0; t.visible = false; queueFit(t); }
      else if (t.opened && !t.parkTimer) t.parkTimer = setTimeout(() => parkTerm(t), PARK_AFTER_MS);
    }
    t.el.classList.toggle('active', id === sid);
    if (!vis) continue;
    const s = state.sessions.get(id);
    t.el.style.order = ss.indexOf(s);
    const now = s.status === 'needs-you' ? `<span style="color:var(--o5)">${esc(s.notice)}</span>` : esc(currentAction(s));
    const key = `${s.title}|${s.status}|${now}`;
    if (key !== t.headKey) {
      t.headKey = key;
      t.el.querySelector('.term-head').innerHTML = `<i class="sdot ${st(s).cls}"></i><span class="ttl">${esc(s.title)}</span><span class="now">${now}</span>`;
    }
    const ended = t.el.querySelector('.term-ended');
    if (s.exited && ended.hidden) {
      ended.innerHTML = `<span style="color:var(--muted)">Session ended</span>
        ${s.claudeId ? `<button class="btn small primary" data-act="resume" data-id="${s.projectId}" data-cid="${s.claudeId}" data-replace="${s.id}">Resume</button>` : ''}
        <button class="btn small ghost" data-act="close" data-sid="${s.id}">Close</button>`;
    }
    ended.hidden = !s.exited;
  }
  let empty = $('#empty');
  if (p && !ss.length) {
    if (!empty) { empty = document.createElement('div'); empty.id = 'empty'; stage.appendChild(empty); }
    const key = p.id + state.history.length;
    if (empty.dataset.key !== key) { empty.dataset.key = key; empty.innerHTML = emptyHTML(p); }
  } else if (empty) empty.remove();
}

function currentAction(s) {
  if (s.exited) return 'Session ended';
  if (s.status === 'idle') return 'Your turn';
  if (s.status !== 'working') return st(s).label;
  const busy = s.agents.filter((a) => a.status === 'working' && a.current);
  const a = busy[busy.length - 1];
  if (!a || a.current.cat === 'think') return 'Thinking…';
  if (a.current.text.startsWith('claude-in-chrome')) {
    const live = state.live.get(s.id);
    return live?.busy && live.action ? `Browser: ${live.action.text}` : 'Using the browser';
  }
  return `${CAT[a.current.cat]?.label || ''} ${a.current.text}`.trim();
}

function histRows(items, withProject) {
  return items.map((h) => {
    const p = state.projects.find((x) => x.id === h.projectId);
    if (!p) return '';
    return `<div class="hrow">
      <div class="hmain">
        <div class="htitle">${withProject ? `<span class="chip" style="--c:${colorOf(p)}">${esc(p.name)}</span> ` : ''}${esc(h.title)}</div>
        ${h.summary ? `<div class="hsum">${esc(h.summary)}</div>` : ''}
      </div>
      <span class="hwhen">${ago(h.updatedAt)}</span>
      <button class="btn small ghost" data-act="resume" data-id="${p.id}" data-cid="${h.claudeId}">Resume</button>
      <button class="forget" data-act="forget" data-cid="${h.claudeId}" title="Remove from list">×</button>
    </div>`;
  }).join('');
}

function emptyHTML(p) {
  const hist = state.history.filter((h) => h.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
  return `<div class="empty-card">
    <div class="empty-orb"></div>
    <h2>Nothing running in ${esc(p.name)}</h2>
    <p>Start a fresh Claude session here, or pick up where you left off.</p>
    <div class="row">
      <button class="btn primary" data-act="new-session" data-id="${p.id}">${ICON.plus} New session</button>
      <button class="btn ghost" data-act="new-session" data-id="${p.id}" data-v="continue">Continue last conversation</button>
    </div>
    ${hist.length ? `<div class="hist">${histRows(hist, false)}</div>` : ''}
  </div>`;
}

function drawOverview() {
  const el = $('#overview');
  if (TOV.tab === 'true' && !state.mon.open) { TOV.draw(el); return; }
  if (state.mon.open) { el.innerHTML = monitorHTML(); return; }
  if (!state.projects.length) {
    el.innerHTML = `<div class="hero">
      <div class="empty-orb"></div>
      <h1>Welcome to <span class="glow-text">Claudeface</span></h1>
      <p>All your Claude sessions in one window. Add the folders you work in, then start as many sessions as you like and watch them work side by side.</p>
      <button class="btn primary" data-act="add-project">${ICON.plus} Add your first project</button>
    </div>`;
    return;
  }
  const live = [...state.sessions.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  const count = (k) => live.filter((s) => s.status === k).length;
  const projCount = new Set(live.map((s) => s.projectId)).size;
  const h = new Date().getHours();
  const greet = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const recent = [...state.history].sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((x) => !live.some((s) => s.claudeId === x.claudeId)).slice(0, 8);

  el.innerHTML = `
    ${TOV.switchHTML()}
    <div class="ov-head">
      <h1>${greet}, <span class="glow-text">here's everything</span></h1>
      <p>${live.length ? `${live.length} session${live.length > 1 ? 's' : ''} open across ${projCount} project${projCount > 1 ? 's' : ''}` : 'No sessions running right now'}</p>
    </div>
    <div class="tiles">
      <div class="tile"><i class="sdot working big-dot"></i><div><div class="n">${count('working')}</div><div class="l">Working now</div></div></div>
      <div class="tile"><i class="sdot needs big-dot"></i><div><div class="n">${count('needs-you')}</div><div class="l">Need your OK</div></div></div>
      <div class="tile"><i class="sdot idle big-dot"></i><div><div class="n">${count('idle')}</div><div class="l">Your turn</div></div></div>
    </div>
    ${monitorCardHTML()}
    ${miniHTML()}
    ${live.length ? `<div class="ov-section"><h2>Live sessions</h2><span>click to jump in</span></div>
    <div class="cards">${live.map(cardHTML).join('')}</div>` : ''}
    <div class="ov-section"><h2>Projects</h2><span><button class="btn small ghost" data-act="add-project">${ICON.plus} Add project</button></span></div>
    <div class="pcards">${state.projects.map((p) => {
      const ss = live.filter((s) => s.projectId === p.id);
      return `<div class="pcard" data-act="project" data-id="${p.id}" style="--c:${colorOf(p)}">
        <div class="ph"><span class="pbadge">${esc(initials(p.name))}</span><b>${esc(p.name)}</b></div>
        <div class="pp">${esc(tilde(p.path))}</div>
        <div class="pf"><span>${ss.length ? `${ss.map((s) => `<i class="sdot ${st(s).cls}"></i>`).join(' ')} ${ss.length} open` : 'idle'}</span>
        <button class="btn small ghost" data-act="new-session" data-id="${p.id}">${ICON.plus} New</button></div>
      </div>`;
    }).join('')}</div>
    ${recent.length ? `<div class="ov-section"><h2>Pick up where you left off</h2><span>past sessions</span></div>
    <div class="hist">${histRows(recent, true)}</div>` : ''}`;
}

// ---------------------------------------------------------------------------
// Mac Mini health card (Overview). The Mini checks itself every 15 min
// (~/computer-setup/bin/mini-health); the MacBook copies that status into
// public/mini/health.json every 5 min (com.wendell.mini-status-pull).
// ---------------------------------------------------------------------------
state.mini = null;
async function pullMini() {
  try {
    const r = await fetch(`/mini/health.json?t=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) { state.mini = await r.json(); render(); }
  } catch {}
}
pullMini();
setInterval(pullMini, 60_000);

function miniHTML() {
  const m = state.mini;
  if (!m) return '';
  const checked = m.checked ? new Date(m.checked) : null;
  const stale = !m.reachable || !checked || Date.now() - checked > 45 * 60_000;
  const lvl = stale ? 'warn' : m.overall;
  const head = !m.reachable ? "Can't reach the Mac Mini"
    : stale ? 'Mac Mini status is out of date'
    : m.overall === 'ok' ? 'Mac Mini: all good'
    : m.overall === 'warn' ? 'Mac Mini: running, a few things to look at'
    : 'Mac Mini: something is broken';
  const sec = { ok: 'Security: nothing suspicious', warn: 'Security: worth a look', fail: 'Security: ALERT' }[m.security] || '';
  const probs = (m.problems || []).slice().sort((a, b) => (a.level === 'fail' ? -1 : 1) - (b.level === 'fail' ? -1 : 1));
  return `<div class="ov-section"><h2>Mac Mini</h2><span>always-on box · checks itself every 15 min</span></div>
  <div class="mini-card lvl-${esc(lvl)}">
    <div class="mini-top"><i class="mdot ${esc(lvl)}"></i><b>${esc(head)}</b>
      <span class="mini-meta">${m.ok ?? '?'}/${m.total ?? '?'} checks ok · ${esc(sec)} · ${m.disk_free_gb ?? '?'} GB free · checked ${checked ? ago(checked.getTime()) : 'never'}</span></div>
    ${probs.length ? `<ul class="mini-probs">${probs.slice(0, 6).map((p) =>
      `<li><i class="mdot ${esc(p.level)}"></i><span class="mini-area">${esc(p.area)}</span>${esc(p.msg)}</li>`).join('')}
      ${probs.length > 6 ? `<li class="mini-more">…and ${probs.length - 6} more (full list: Obsidian › Computer Setup › Mini health)</li>` : ''}</ul>` : ''}
  </div>`;
}

// ---------------------------------------------------------------------------
// Monitor: everything running on this MacBook and the Mac Mini, with stop / pause / resume / run.
// Data comes from ~/computer-setup/bin/jobctl via the server ('monitor' / 'monitorAct').
// ---------------------------------------------------------------------------
state.mon = { open: false, data: null, pending: {}, armed: null };
let monPolled = 0;
setInterval(() => {
  const watching = state.mon.open && state.view === 'overview';
  if (watching || Date.now() - monPolled > 60_000) { monPolled = Date.now(); send({ t: 'monitor', fresh: watching }); }
}, 10_000);

function monCounts(d) {
  const j = (d && !d.error && d.jobs) || [];
  return { run: j.filter((x) => x.running).length, paused: j.filter((x) => x.paused).length,
    failed: j.filter((x) => !x.running && !x.paused && x.last_exit && x.last_exit !== 0 && x.last_exit !== -15).length,
    total: j.length, procs: ((d && d.procs) || []).filter((p) => !p.self).length };
}
function monitorCardHTML() {
  const d = state.mon.data;
  const tabs = state.sessions.size;
  const mb = monCounts(d?.macbook), mi = monCounts(d?.mini);
  const failed = mb.failed + mi.failed;
  return `<div class="ov-section"><h2>Everything running</h2><span>both Macs · stop, pause or close anything</span></div>
  <div class="mon-card" data-act="monitor-open">
    <div class="mon-stat"><b>${tabs}</b><span>Claudeface tabs</span></div>
    <div class="mon-stat"><b>${d ? mi.run : '…'}</b><span>running on the Mini${d && mi.paused ? ` · ${mi.paused} paused` : ''}</span></div>
    <div class="mon-stat"><b>${d ? mb.run : '…'}</b><span>running on this MacBook${d && mb.paused ? ` · ${mb.paused} paused` : ''}</span></div>
    <div class="mon-stat"><b>${d ? mb.procs + mi.procs : '…'}</b><span>other Claude sessions &amp; servers</span></div>
    ${failed ? `<div class="mon-stat bad"><b>${failed}</b><span>last run failed</span></div>` : ''}
    <div class="mon-go">Open monitor →</div>
  </div>`;
}

function monBtn(machine, action, target, label, opts = {}) {
  const key = `${machine}:${target}`;
  const busy = state.mon.pending[key];
  const armed = state.mon.armed === `${key}:${action}`;
  return `<button class="btn small ${opts.danger ? 'danger' : 'ghost'}${armed ? ' armed' : ''}" data-act="mon" data-m="${machine}" data-a="${action}" data-t="${esc(String(target))}"${opts.confirm ? ' data-confirm="1"' : ''}${busy ? ' disabled' : ''}>${armed ? 'Click again' : label}</button>`;
}
function monitorClick(el) {
  const { m, a, t, confirm } = el.dataset;
  const key = `${m}:${t}:${a}`;
  if (a === 'close-tab') { closeClick(t); return; }
  if (a === 'open-tab') { const s = state.sessions.get(t); if (s) { state.mon.open = false; openSession(s.projectId, s.id); } return; }
  if (confirm && state.mon.armed !== key) {
    state.mon.armed = key; render();
    setTimeout(() => { if (state.mon.armed === key) { state.mon.armed = null; render(); } }, 3000);
    return;
  }
  state.mon.armed = null;
  state.mon.pending[`${m}:${t}`] = a;
  send({ t: 'monitorAct', machine: m, action: a, target: t });
  render();
}
function jobRow(machine, j) {
  const failed = !j.running && !j.paused && j.last_exit && j.last_exit !== 0 && j.last_exit !== -15;
  const cls = j.paused ? 'paused' : j.running ? 'on' : failed ? 'bad' : 'idle';
  const status = j.paused ? 'Paused' : j.running ? (j.kind === 'always' ? 'Running' : 'Running now')
    : failed ? `Last run failed (exit ${j.last_exit})` : j.kind === 'always' ? 'Not running' : 'Waiting for next run';
  const pend = state.mon.pending[`${machine}:${j.label}`];
  let btns = '';
  if (j.locked) btns = `<span class="mon-lock" title="${esc(j.locked)}">🔒 ${esc(j.locked)}</span>`;
  else {
    if (j.paused) btns += monBtn(machine, 'resume', j.label, 'Resume');
    else {
      if (j.kind !== 'always' && !j.running) btns += monBtn(machine, 'run', j.label, 'Run now');
      if (j.running) btns += monBtn(machine, 'stop', j.label, j.kind === 'always' ? 'Restart' : 'Stop', { confirm: true });
      btns += monBtn(machine, 'pause', j.label, 'Pause', { confirm: true, danger: true });
    }
  }
  return `<div class="mon-row"><i class="mon-dot ${cls}"></i>
    <div class="mon-main"><b>${esc(j.name)}</b><span>${esc(j.schedule)} · ${pend ? `<em>${esc(pend)}…</em>` : esc(status)}</span>
      <code title="${esc(j.command)}">${esc(j.command)}</code></div>
    <div class="mon-btns">${btns}</div></div>`;
}
function procRow(machine, p) {
  const what = p.kind === 'local server' ? `port ${esc(p.port)}` : esc(p.kind);
  return `<div class="mon-row"><i class="mon-dot on"></i>
    <div class="mon-main"><b>${esc(p.cwd || p.command.split(' ')[0])}</b><span>${what} · up ${esc(p.age)}${p.self ? ' · this is Claudeface' : ''}</span>
      <code title="${esc(p.command)}">${esc(p.command)}</code></div>
    <div class="mon-btns">${p.self ? '' : monBtn(machine, 'kill', p.pid, 'End', { confirm: true, danger: true })}</div></div>`;
}
function machineHTML(machine, title, d) {
  if (!d) return `<div class="mon-sec"><h3>${title}</h3><p class="mon-empty">Loading…</p></div>`;
  if (d.error) return `<div class="mon-sec"><h3>${title}</h3><p class="mon-empty">Can't reach it: ${esc(d.error)}</p></div>`;
  const order = (j) => (j.running ? 0 : j.paused ? 2 : 1);
  const jobs = [...d.jobs].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  return `<div class="mon-sec"><h3>${title}</h3>
    <h4>Jobs <span>${jobs.filter((j) => j.running).length} running · ${jobs.filter((j) => j.paused).length} paused · ${jobs.length} total</span></h4>
    ${jobs.map((j) => jobRow(machine, j)).join('') || '<p class="mon-empty">No jobs</p>'}
    ${d.procs.length ? `<h4>Claude sessions &amp; servers <span>${d.procs.length}</span></h4>${d.procs.map((p) => procRow(machine, p)).join('')}` : ''}
  </div>`;
}
function monitorHTML() {
  const d = state.mon.data;
  const tabs = [...state.sessions.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  return `<div class="mon">
    <div class="mon-head"><button class="btn small ghost" data-act="monitor-close">← Overview</button>
      <h1>Everything running</h1>
      <span class="mon-meta">${d ? `updated ${ago(d.at)}` : 'loading…'} · refreshes every 10 s</span>
      <button class="btn small ghost" data-act="monitor-refresh">Refresh</button></div>
    <p class="mon-help"><b>Stop</b> ends the current run (always-on jobs start again by themselves). <b>Pause</b> keeps a job off, even after a restart, until you press <b>Resume</b>. Buttons that end something ask you to click twice.</p>
    <div class="mon-sec"><h3>Claudeface tabs</h3>
      ${tabs.length ? tabs.map((s) => `<div class="mon-row"><i class="sdot ${st(s).cls}"></i>
        <div class="mon-main"><b>${esc(s.title)}</b><span>${esc(projectOf(s)?.name || '')} · ${esc(st(s).label)} · ${ago(s.lastActivity)}</span></div>
        <div class="mon-btns"><button class="btn small ghost" data-act="mon" data-a="open-tab" data-t="${s.id}">Open</button>
        <button class="btn small danger" data-act="mon" data-a="close-tab" data-t="${s.id}">${state.armed === s.id ? 'Click again' : 'Close'}</button></div></div>`).join('')
      : '<p class="mon-empty">No tabs open</p>'}
    </div>
    ${machineHTML('mini', 'Mac Mini', d?.mini)}
    ${machineHTML('macbook', 'This MacBook', d?.macbook)}
  </div>`;
}

function cardHTML(s) {
  const p = projectOf(s);
  return `<div class="card st-${st(s).cls}" data-act="open-session" data-sid="${s.id}">
    <canvas data-viz="${s.id}" data-mode="mini"></canvas>
    <div class="card-body">
      <div class="card-top"><span class="chip" style="--c:${colorOf(p)}">${esc(p?.name)}</span><span class="pill ${st(s).cls}"><i class="sdot ${st(s).cls}"></i>${st(s).label}</span></div>
      <h3>${esc(s.title)}</h3>
      <p class="sum">${s.status === 'needs-you' ? `<span class="notice">${esc(s.notice)}</span>` : esc(s.summary || currentAction(s))}</p>
      <div class="when">${ago(s.lastActivity)}${state.usage.get(s.id) ? ` · context ${ctxPct(state.usage.get(s.id))}%` : ''}</div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Right sidebar: a slim strip that opens into the brain, usage and trail.
// It is a layout column, so it pushes the terminals over instead of covering them.
// ---------------------------------------------------------------------------
function drawDrawer() {
  const el = $('#drawer');
  const p = currentProject();
  const s = p && state.sessions.get(state.active[p.id]);
  const show = !!s && state.bubble.shown;
  const open = show && state.bubble.open;
  document.body.classList.toggle('has-side', show);
  document.body.classList.toggle('side-open', open);
  if (!show) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `st-${st(s).cls}`;
  if (el.dataset.sid !== s.id) {
    el.dataset.sid = s.id;
    el.innerHTML = `<div class="side-strip" data-act="drawer-toggle" title="Open activity (⌥B)">
        <canvas data-viz="${s.id}" data-mode="tab"></canvas><i class="sdot"></i><span class="tab-label">Activity</span></div>
      <div class="web-panel">
        <div class="wp-head"><i class="sdot"></i><span class="ttl"></span>
          <button class="icon-btn" data-act="drawer-toggle" title="Close (⌥B)">${ICON.shrink}</button></div>
        <div class="wp-web"><canvas data-viz="${s.id}" data-mode="full"></canvas></div>
        <div class="wp-body"><div class="wp-now"></div><div class="wp-trail"></div><div class="wp-files"></div></div>
      </div>`;
  }
  $('.side-strip .sdot', el).className = `sdot ${st(s).cls}`;
  $('.side-strip canvas', el).classList.toggle('paused', open);
  $('.wp-web canvas', el).classList.toggle('paused', !open);
  if (!open) return;
  $('.wp-head .sdot', el).className = `sdot ${st(s).cls}`;
  $('.wp-head .ttl', el).textContent = s.title;
  const now = $('.wp-now', el);
  now.className = `wp-now ${s.status === 'needs-you' ? 'needs' : ''}`;
  now.innerHTML = `<i class="sdot ${st(s).cls}"></i><span>${esc(s.status === 'needs-you' ? (s.notice || 'Claude needs your answer') : currentAction(s))}</span>`;
  const evs = (state.events.get(s.id) || []).slice(-9).reverse();
  $('.wp-trail', el).innerHTML = evs.length ? `<div class="wp-h">Trail</div><div class="trail">${evs.map((e, i) => trailHTML(e, s, i)).join('')}</div>` : '';
  const files = s.stats.files;
  $('.wp-files', el).innerHTML = files.length ? `<div class="wp-h">Files changed</div><div class="files">${files.slice(-8).reverse().map((f) => `<div title="${esc(f)}"><bdi>${esc(tilde(f))}</bdi></div>`).join('')}</div>` : '';
}

// ---------------------------------------------------------------------------
// Usage meter: real token counts from the session's transcript (written by hooks/usage.js)
// ---------------------------------------------------------------------------
const ctxPct = (u) => Math.min(100, Math.round((u.context / u.contextLimit) * 100));
function fmtTok(n) {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}
function modelName(id) {
  const m = String(id || '').match(/claude-([a-z]+)-(\d+)-(\d+)/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : String(id || '');
}
// Plan limits (account-wide, from Claude Code's status line data) and this chat's context.
function resetText(sec) {
  if (!sec) return '';
  const d = new Date(sec * 1000), now = new Date();
  const mins = Math.round((d - now) / 60000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (mins <= 0) return 'resetting now';
  if (mins < 60) return `resets in ${mins}m`;
  if (d.toDateString() === now.toDateString()) return `resets ${time}`;
  return `resets ${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}
function limitBar(label, l, big) {
  if (!l) return '';
  const pct = Math.min(100, Math.round(l.used_percentage));
  return `<div class="lim ${pct >= 80 ? 'hot' : ''} ${big ? 'big' : ''}">
    <div class="lim-top"><span>${label}</span><b>${pct}%</b></div>
    <div class="use-bar"><i style="width:${pct}%"></i></div>
    <div class="lim-reset">${resetText(l.resets_at)}</div></div>`;
}
// One bar group per account in use (hooks/statusline.js writes plan-accounts.json). The signed-in account
// comes first; a limit whose reset time has passed shows as 0%.
function accountList() {
  const pa = state.planAccounts;
  if (!pa || !pa.accounts) return null;
  const now = Date.now() / 1000;
  const fresh = (l) => (l && l.resets_at && l.resets_at < now ? { ...l, used_percentage: 0 } : l);
  const list = Object.values(pa.accounts).map((a) => {
    const rl = a.rateLimits || {};
    const name = String(a.email || 'Other account').split('@')[0];
    return { ...a, name, current: state.account ? name === currentAccountName() : a.email === pa.signedIn,
      rl: { five_hour: fresh(rl.five_hour), seven_day: fresh(rl.seven_day), seven_day_opus: fresh(rl.seven_day_opus), seven_day_sonnet: fresh(rl.seven_day_sonnet) } };
  });
  return list.sort((a, b) => b.current - a.current || b.updatedAt - a.updatedAt);
}
// The sidebar plan box folds down to one line (the account in use and its session %); tap the header to toggle.
function limitsHTML() {
  const full = limitsFullHTML().replace('<div class="limits-h">Plan usage</div>',
    `<button class="limits-h fold" data-act="limits-fold" title="Hide or show plan usage">Plan usage<span class="chev">▾</span></button>`);
  if (!state.limitsMin) return full;
  const cur = (accountList() || []).find((a) => a.current);
  const rl = cur ? cur.rl : state.limits?.rateLimits;
  const pct = rl?.five_hour ? Math.min(100, Math.round(rl.five_hour.used_percentage)) : null;
  const who = cur ? cur.name : currentAccountName();
  return `<div class="limits min"><button class="limits-h fold" data-act="limits-fold" title="Show plan usage and the account switch">Plan usage
    <span class="lim-sum">${who ? esc(who) : ''}${pct != null ? ` · <b class="${pct >= 80 ? 'hot' : ''}">${pct}%</b>` : ''}</span><span class="chev">▸</span></button></div>`;
}
// The account switch: one tap moves new and open tabs to the other Claude account.
function accountSwitchHTML() {
  const ac = state.account;
  if (!ac || !ac.accounts || ac.accounts.length < 2) return '';
  return `<div class="acct-switch" title="Which Claude account the tabs use. Switching moves open tabs over and they carry on the same chat; busy tabs move when they finish.">
    ${ac.accounts.map((a) => `<button class="${a.id === ac.current ? 'on' : ''}" data-act="set-account" data-id="${esc(a.id)}">${esc(a.name)}${a.signedIn ? '' : ' · sign in'}</button>`).join('')}
  </div>${state.accountNote ? `<div class="acct-note">${esc(state.accountNote)}</div>` : ''}`;
}
function currentAccountName() {
  const ac = state.account;
  return ac?.accounts?.find((a) => a.id === ac.current)?.name || '';
}
function accountHead(a) {
  const old = Date.now() - a.updatedAt > 15 * 60000 ? ` · seen ${ago(a.updatedAt)}` : '';
  return `${esc(a.name)}<em>${a.current ? 'in use' : 'other account'}${old}</em>`;
}
function limitsFullHTML() {
  const accts = accountList();
  if (accts && accts.length > 1) {
    return `<div class="limits" title="Your Claude plan limits, one block per account. Tabs opened before a login keep the account they started with.">
      <div class="limits-h">Plan usage</div>
      ${accountSwitchHTML()}
      ${accts.map((a) => `<div class="lim-acct">${accountHead(a)}</div>
        ${limitBar('Session (5 hr)', a.rl.five_hour)}
        ${limitBar('Week', a.rl.seven_day)}
        ${a.rl.seven_day_opus ? limitBar('Week · Opus', a.rl.seven_day_opus) : ''}`).join('')}
    </div>`;
  }
  const rl = state.limits?.rateLimits;
  if (!rl) return `<div class="limits"><div class="limits-h">Plan usage</div>${accountSwitchHTML()}<div class="use-empty">Appears after Claude's next reply in any session.</div></div>`;
  return `<div class="limits" title="Your Claude plan limits (shared by all sessions). Updated ${ago(state.limits.updatedAt)}.">
    <div class="limits-h">Plan usage</div>
    ${accountSwitchHTML()}
    ${limitBar('Session (5 hr)', rl.five_hour)}
    ${limitBar('Week', rl.seven_day)}
    ${rl.seven_day_opus ? limitBar('Week · Opus', rl.seven_day_opus) : ''}
    ${rl.seven_day_sonnet ? limitBar('Week · Sonnet', rl.seven_day_sonnet) : ''}
  </div>`;
}
function usageHTML(u, sid) {
  const rl = state.limits?.rateLimits;
  const cw = state.ctx.get(sid);
  let html = '';
  const accts = accountList();
  if (accts && accts.length > 1) {
    for (const a of accts) html += `<div class="wp-h">Plan · ${accountHead(a)}</div><div class="lims">${limitBar('Session (5 hr)', a.rl.five_hour, true)}${limitBar('Week', a.rl.seven_day, true)}${a.rl.seven_day_opus ? limitBar('Week · Opus', a.rl.seven_day_opus, true) : ''}</div>`;
  } else html += `<div class="wp-h">Plan usage<em>all sessions</em></div>` + (rl ? `<div class="lims">${limitBar('Session (5 hr)', rl.five_hour, true)}${limitBar('Week', rl.seven_day, true)}${rl.seven_day_opus ? limitBar('Week · Opus', rl.seven_day_opus, true) : ''}</div>`
    : `<div class="use-empty">Appears after Claude's next reply.</div>`);
  const ctxUsed = cw ? Math.round(cw.used_percentage) : u ? ctxPct(u) : null;
  if (ctxUsed != null) {
    const size = cw?.context_window_size || u?.contextLimit;
    const used = cw?.current_usage ? Object.values(cw.current_usage).reduce((x, y) => x + (y || 0), 0) : u?.context;
    html += `<div class="wp-h">This chat's memory<em>${esc(modelName(u?.model || ''))}</em></div>
      <div class="use-bar ctx"><i style="width:${ctxUsed}%"></i></div>
      <div class="use-row"><span>${used ? `${fmtTok(used)} of ${fmtTok(size)}` : ''}</span><b>${ctxUsed}% full</b></div>
      ${ctxUsed >= 80 ? '<div class="use-note">Getting full. Claude will compact older parts of the conversation soon.</div>' : ''}`;
  }
  if (u) {
    const m = u.main, a = u.agents;
    html += `<div class="use-stats">
      <div><b>${fmtTok(m.output + a.output)}</b><span>tokens written</span></div>
      <div><b>${m.turns}</b><span>replies</span></div>
      <div><b>${a.count}</b><span>agent${a.count === 1 ? '' : 's'}</span></div></div>`;
  }
  return html;
}
async function pollUsage() {
  const p = currentProject();
  const active = p ? state.active[p.id] : null;
  let changed = false;
  try {
    const r = await fetch(`/live/${window.HUB_TOKEN}/plan-accounts.json?t=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) {
      const pa = await r.json();
      const key = JSON.stringify(pa);
      if (key !== state.planAccountsKey) { state.planAccounts = pa; state.planAccountsKey = key; changed = true; }
    }
  } catch {}
  await Promise.all([...state.sessions.keys()].map(async (sid) => {
    try {
      const r = await fetch(`/live/${window.HUB_TOKEN}/${sid}.limits.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const l = await r.json();
        if (l.context) state.ctx.set(sid, l.context);
        if (l.rateLimits && (!state.limits || l.updatedAt > state.limits.updatedAt)) { state.limits = l; changed = true; }
      }
    } catch {}
    if (sid !== active && p) return;
    try {
      const r = await fetch(`/live/${window.HUB_TOKEN}/${sid}.usage.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const u = await r.json();
      if (state.usage.get(sid)?.updatedAt !== u.updatedAt) { state.usage.set(sid, u); changed = true; }
    } catch {}
  }));
  if (changed) render();
  setTimeout(pollUsage, dormant || document.hidden ? 15000 : 4000);
}

function trailHTML(e, s, i) {
  let text = e.text, color, cls = '';
  if (e.kind === 'prompt') { text = `You: ${e.text}`; color = '#ffffff'; cls = 'you'; }
  else if (e.kind === 'reply') { text = `Claude: ${e.text}`; color = '#ffffff'; }
  else if (e.kind === 'notice') { color = '#cccccc'; }
  else if (e.kind === 'agent-start') { text = `Sent an agent: ${e.text}`; color = '#cccccc'; }
  else if (e.kind === 'agent-stop') { text = `Agent finished: ${e.text}`; color = '#ffffff'; }
  else if (e.kind === 'handback') { color = '#ffffff'; }
  else if (isChrome(e)) { text = `Browser: ${CHROME_STEP[e.tool.slice(23)] || e.tool.slice(23).replace(/_/g, ' ')}`; color = SPOKE_COLOR.web; }
  else { text = `${CAT[e.cat]?.label || 'Tool'} ${e.text}`; color = CAT[e.cat]?.color; }
  if (e.state === 'error') cls = 'err';
  return `<div class="${cls}" style="--c:${color};opacity:${(1 - i * 0.08).toFixed(2)}" title="${esc(e.text)}"><i></i><span>${esc(text)}</span><small>${clock(e.ts)}</small></div>`;
}

// ---------------------------------------------------------------------------
// Claude's browser: what Claude is looking at in Claude in Chrome (bottom right)
// ---------------------------------------------------------------------------
const isChrome = (e) => typeof e.tool === 'string' && e.tool.startsWith('mcp__claude-in-chrome__');
const CHROME_STEP = {
  computer: 'clicked, typed or looked', navigate: 'opened a page', browser_batch: 'ran several steps', read_page: 'read the page',
  get_page_text: 'read the page text', find: 'searched the page', form_input: 'filled in a field', javascript_tool: 'ran a script',
  tabs_create_mcp: 'opened a tab', tabs_close_mcp: 'closed a tab', tabs_context_mcp: 'checked its tabs', gif_creator: 'recorded a GIF',
  read_console_messages: 'checked the console', read_network_requests: 'checked network requests',
};
let liveTimer = 0;

function noteChrome(sid) {
  if (state.chromeSids.has(sid)) return;
  state.chromeSids.add(sid);
  pollSoon();
}
function pollSoon() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(pollLive, 150);
}
async function pollLive() {
  clearTimeout(liveTimer);
  const p = currentProject();
  const sid = p && state.active[p.id];
  let delay = 3000;
  if (sid && state.chromeSids.has(sid)) {
    try {
      const r = await fetch(`/live/${window.HUB_TOKEN}/${sid}.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const live = await r.json();
        if (state.live.get(sid)?.updatedAt !== live.updatedAt) { state.live.set(sid, live); drawBrowser(); }
      }
    } catch {}
    delay = state.sessions.get(sid)?.status === 'working' ? 600 : 2500;
  }
  liveTimer = setTimeout(pollLive, delay);
}

function drawBrowser() {
  const el = $('#browser');
  const p = currentProject();
  const sid = p && state.active[p.id];
  if (!sid || !state.chromeSids.has(sid)) { el.hidden = true; document.body.classList.remove('bv-docked'); return; }
  el.hidden = false;
  if (el.dataset.sid !== sid) {
    el.dataset.sid = sid;
    el.dataset.shot = '';
    el.innerHTML = `<div class="bv-bar" data-act="bv-restore" title="Claude's browser">
        <span class="bv-dots"><i></i><i></i><i></i></span><div class="bv-url"><span></span></div>
        <button class="icon-btn" data-act="bv-size" title="Bigger / smaller">⤢</button>
        <button class="icon-btn" data-act="bv-min" title="Minimize">–</button></div>
      <div class="bv-screen"><img alt=""><div class="bv-empty">Claude hasn't looked at a page yet</div><div class="bv-mark" hidden><i></i></div><div class="bv-scan"></div></div>
      <div class="bv-cap"><i class="sdot"></i><span></span><small></small></div>`;
  }
  const live = state.live.get(sid) || {};
  const s = state.sessions.get(sid);
  const now = Date.now();
  const act = live.action;
  const working = s?.status === 'working';
  el.classList.toggle('live', working && (live.busy || (act && now - act.at < 4000)));
  el.classList.toggle('looking', working && !!live.busy && act?.kind === 'look');
  el.classList.toggle('min', state.bv.min);
  el.classList.toggle('big', state.bv.big && !state.bv.min);
  const docked = document.body.classList.contains('side-open');
  document.body.classList.toggle('bv-docked', docked);
  if (docked) requestAnimationFrame(() => document.documentElement.style.setProperty('--bv-h', `${el.offsetHeight}px`));

  let shown = live.url || '';
  try { const u = new URL(live.url); shown = u.host + (u.pathname === '/' ? '' : u.pathname); } catch {}
  $('.bv-url span', el).textContent = state.bv.min ? `Claude's browser${shown ? ' · ' + shown : ''}` : (shown || 'Claude’s browser');
  $('.bv-url', el).title = [live.title, live.url].filter(Boolean).join('\n');

  const img = $('.bv-screen img', el);
  const shot = live.shot;
  $('.bv-empty', el).hidden = !!shot;
  if (shot) {
    const key = `${shot.file}?v=${shot.v}`;
    if (el.dataset.shot !== key) {
      el.dataset.shot = key;
      const next = new Image();
      next.onload = () => {
        if (el.dataset.shot !== key) return;
        img.classList.add('fading');
        setTimeout(() => {
          img.src = next.src;
          $('.bv-screen', el).style.aspectRatio = `${next.naturalWidth} / ${next.naturalHeight}`;
          img.classList.remove('fading');
          placeMark(el, live);
        }, 120);
      };
      next.src = `/live/${window.HUB_TOKEN}/${key}`;
    }
  }
  placeMark(el, live);

  const cap = $('.bv-cap', el);
  const err = live.error && now - live.error.at < 6000 && (!act || live.error.at >= act.at);
  cap.className = `bv-cap${err ? ' err' : ''}`;
  $('.sdot', cap).className = `sdot ${working ? (live.busy ? 'working' : 'idle') : st(s).cls}`;
  $('span', cap).textContent = err ? live.error.text : act ? act.text : (live.title || 'Watching for browser activity');
  $('small', cap).textContent = act ? ago(act.at) : '';
}

// Ring where Claude is clicking/scrolling, scaled from Claude's screenshot coordinates.
function placeMark(el, live) {
  const mark = $('.bv-mark', el);
  const img = $('.bv-screen img', el);
  const act = live.action;
  const frame = live.shot?.frame || (img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
  const show = act && Number.isFinite(act.x) && Number.isFinite(act.y) && frame && img.src && Date.now() - act.at < 10000;
  mark.hidden = !show;
  if (!show) return;
  mark.className = `bv-mark ${act.kind}`;
  mark.style.left = `${Math.min(100, (act.x / frame.w) * 100)}%`;
  mark.style.top = `${Math.min(100, (act.y / frame.h) * 100)}%`;
}

// ---------------------------------------------------------------------------
// Popovers & modals
// ---------------------------------------------------------------------------
function closePops() { $('#pop-root').innerHTML = ''; }
function popover(anchor, html) {
  closePops();
  const r = anchor.getBoundingClientRect();
  const pop = document.createElement('div');
  pop.className = 'pop';
  pop.innerHTML = html;
  $('#pop-root').appendChild(pop);
  const w = pop.offsetWidth;
  pop.style.top = `${Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 10)}px`;
  pop.style.left = `${Math.max(10, Math.min(r.left, innerWidth - w - 10))}px`;
  return pop;
}

function projectMenu(pid, anchor) {
  const p = state.projects.find((x) => x.id === pid);
  const pop = popover(anchor, `
    <div style="padding:4px 4px 6px"><input value="${esc(p.name)}" data-rename-project="${p.id}" spellcheck="false"></div>
    <div class="swatches">${PALETTE.map((c) => `<button class="${c === colorOf(p) ? 'on' : ''}" style="--c:${c}" data-act="project-color" data-id="${p.id}" data-v="${c}"></button>`).join('')}</div>
    <div class="sep"></div>
    <button class="item" data-act="open-finder" data-id="${p.id}">Open in Finder<small>${esc(tilde(p.path))}</small></button>
    <button class="item danger" data-act="remove-project" data-id="${p.id}">Remove from hub<small>Closes its sessions. Your files are not touched.</small></button>`);
  const input = pop.querySelector('input');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { send({ t: 'updateProject', id: p.id, name: input.value }); closePops(); }
  });
}

// Rename a session or move it to another project. Moving only changes which project it is
// listed under: Claude keeps running in the same folder, mid-conversation.
function sessionMenu(sid, anchor) {
  const s = state.sessions.get(sid);
  if (!s) return;
  // Rename only (Wendell 2026-12-03): the old menu also listed every project to move to, and with
  // dozens of projects it grew taller than the window and pushed the rename box off the top.
  const pop = popover(anchor, `
    <div class="pop-label">Rename</div>
    <div style="padding:2px 4px 6px"><input value="${esc(s.title)}" data-session-name spellcheck="false"></div>
    <div class="pop-note">Return to save, Esc to cancel.</div>`);
  const name = pop.querySelector('[data-session-name]');
  const save = () => { if (name.value.trim() && name.value.trim() !== s.title) send({ t: 'rename', sid, title: name.value.trim() }); };
  name.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { save(); closePops(); }
    if (e.key === 'Escape') closePops();
  });
  name.focus();
  name.select();
}

function recentMenu(anchor) {
  const p = currentProject();
  const hist = state.history.filter((h) => h.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
  popover(anchor, `
    <button class="item" data-act="new-session" data-id="${p.id}" data-v="continue">Continue last conversation<small>Same as running claude --continue here</small></button>
    <div class="sep"></div>
    ${hist.map((h) => `<button class="item" data-act="resume" data-id="${p.id}" data-cid="${h.claudeId}">${esc(h.title)}<small>${ago(h.updatedAt)}${h.summary ? ' · ' + esc(h.summary) : ''}</small></button>`).join('') || '<div class="empty">No past sessions yet</div>'}`);
}

function openAddProject() {
  closePops();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog">
    <h2>Add a project</h2>
    <p>Pick a folder you work in with Claude. Sessions you start here open in that folder.</p>
    <div class="path-row"><input id="path-in" spellcheck="false" autocomplete="off" placeholder="~/projects/my-app"><button class="btn primary" id="path-add">Add project</button></div>
    <div class="err" id="path-err"></div>
    <div class="browser"><div class="bh"><button class="btn small ghost" id="up">↑ Up</button><span id="bpath"></span></div><div class="bl" id="blist"></div></div>
    <div class="sugg-h">Suggestions</div>
    <div class="sugg" id="sugg"><span style="color:var(--faint)">Looking…</span></div>
  </div>`;
  $('#pop-root').appendChild(back);
  const input = $('#path-in', back);
  input.value = (tilde(state.home) || '~') + '/';
  input.focus();
  let browsing = '';

  const browse = (p) => send({ t: 'ls', path: p });
  waiters.ls = (m) => {
    browsing = m.path;
    $('#bpath', back).innerHTML = `<bdi>${esc(tilde(m.path))}</bdi>`;
    $('#blist', back).innerHTML = m.dirs.map((d) => `<button data-dir="${esc(d)}">${esc(d)}</button>`).join('') || '<div class="more">No folders inside</div>';
  };
  waiters.suggest = (m) => {
    $('#sugg', back).innerHTML = m.items.map((x) => `<button data-path="${esc(x.path)}">${esc(x.name)}<small>${esc(tilde(x.path))}</small></button>`).join('') || '<span style="color:var(--faint)">None found</span>';
  };
  waiters.addProject = (m) => {
    if (m.error) { $('#path-err', back).textContent = m.error; return; }
    close();
    openProject(m.project.id);
  };
  const add = (p) => send({ t: 'addProject', path: (p || input.value).replace(/\/+$/, '') || '/' });
  const close = () => { back.remove(); delete waiters.ls; delete waiters.suggest; delete waiters.addProject; };

  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    $('#path-err', back).textContent = '';
    timer = setTimeout(() => { const v = input.value; browse(v.endsWith('/') ? v : v.slice(0, v.lastIndexOf('/') + 1) || '~'); }, 150);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  $('#path-add', back).onclick = () => add();
  $('#up', back).onclick = () => { const up = browsing.replace(/\/[^/]+\/?$/, '') || '/'; input.value = tilde(up).replace(/\/?$/, '/'); browse(up); };
  $('#blist', back).onclick = (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b) return;
    const next = browsing.replace(/\/$/, '') + '/' + b.dataset.dir;
    input.value = tilde(next) + '/';
    browse(next);
    input.focus();
  };
  $('#sugg', back).onclick = (e) => { const b = e.target.closest('[data-path]'); if (b) add(b.dataset.path); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  browse(input.value);
  send({ t: 'suggest' });
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) { if (!e.target.closest('.pop')) closePops(); return; }
  const { act, id, sid, v, cid } = el.dataset;
  if (act !== 'project-menu' && !el.closest('.pop')) closePops();
  if ((act === 'ovtab' || act.startsWith('tov-')) && TOV.click(el, act)) return;
  switch (act) {
    case 'overview': state.view = 'overview'; state.mon.open = false; render(); break;
    case 'monitor-open': state.mon.open = true; send({ t: 'monitor', fresh: true }); render(); break;
    case 'monitor-close': state.mon.open = false; render(); break;
    case 'monitor-refresh': send({ t: 'monitor', fresh: true }); toast('Refreshing…'); break;
    case 'mon': monitorClick(el); break;
    case 'limits-fold': state.limitsMin = !state.limitsMin; savePrefs(); render(); break;
    case 'set-account': send({ t: 'setAccount', id, projectId: state.projectId }); break;
    case 'project': openProject(id); break;
    case 'add-project': openAddProject(); break;
    case 'project-menu': e.stopPropagation(); projectMenu(id, el); break;
    case 'add-files': pickFiles(sid); break;
    case 'session-menu': e.stopPropagation(); sessionMenu(sid, el); break;
    case 'move-session': send({ t: 'moveSession', sid, projectId: id }); closePops(); break;
    case 'project-fold': state.fold[id] = !!v; render(); break;
    case 'project-color': send({ t: 'updateProject', id, color: v }); closePops(); break;
    case 'remove-project':
      if (el.dataset.armed) {
        send({ t: 'removeProject', id });
        if (state.projectId === id) state.view = 'overview';
        closePops();
      } else { el.dataset.armed = '1'; el.firstChild.textContent = 'Click again to remove'; }
      break;
    case 'open-finder': send({ t: 'reveal', id }); closePops(); break;
    case 'tab': if (!e.target.closest('input')) setActive(sid); break;
    case 'close': closeClick(sid); break;
    case 'new-session': closePops(); newSession(id, v); break;
    case 'resume':
      closePops();
      if (el.dataset.replace) send({ t: 'closeSession', sid: el.dataset.replace });
      resume(id, cid);
      break;
    case 'forget': send({ t: 'forget', claudeId: cid }); break;
    case 'open-session': { const s = state.sessions.get(sid); if (s) openSession(s.projectId, sid); break; }
    case 'layout': state.layout = v; render(); focusSoon(state.active[state.projectId]); break;
    case 'toggle-bubble': state.bubble.shown = !state.bubble.shown; render(); break;
    case 'drawer-toggle': state.bubble.open = !state.bubble.open; render(); break;
    case 'bv-min': state.bv.min = true; render(); break;
    case 'bv-restore': if (state.bv.min) { state.bv.min = false; render(); } break;
    case 'bv-size': state.bv.big = !state.bv.big; render(); break;
    case 'recent-menu': e.stopPropagation(); recentMenu(el); break;
    case 'summarize': send({ t: 'summarize', sid }); break;
  }
});

// Right-click a tab, at the top or in the sidebar, for rename and move.
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.tab[data-sid], .psub[data-sid]');
  if (!row || e.target.closest('input')) return;
  e.preventDefault();
  sessionMenu(row.dataset.sid, row);
});

// Double-click a tab title to rename the session.
document.addEventListener('dblclick', (e) => {
  const span = e.target.closest('[data-rename]');
  if (!span) return;
  const sid = span.dataset.rename;
  const s = state.sessions.get(sid);
  state.renaming = sid;
  const input = document.createElement('input');
  input.value = s.title;
  span.replaceWith(input);
  input.focus();
  input.select();
  const done = (save) => {
    if (state.renaming !== sid) return;
    state.renaming = null;
    if (save && input.value.trim()) send({ t: 'rename', sid, title: input.value.trim() });
    render();
    focusSoon(sid);
  };
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); });
  input.addEventListener('blur', () => done(true));
});

const HOTKEYS = new Set(['KeyN', 'KeyO', 'KeyB', 'BracketLeft', 'BracketRight', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9']);
function isHotkey(e) { return e.altKey && !e.metaKey && !e.ctrlKey && HOTKEYS.has(e.code); }

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#pop-root .pop')) { closePops(); e.preventDefault(); return; }
  if (!isHotkey(e) || document.querySelector('.modal-back')) return;
  e.preventDefault();
  e.stopPropagation();
  const p = currentProject();
  if (e.code === 'KeyN') newSession(p?.id);
  else if (e.code === 'KeyO') { state.view = 'overview'; render(); }
  else if (e.code === 'KeyB') { state.bubble.shown = true; state.bubble.open = !state.bubble.open; render(); }
  else if (e.code.startsWith('Bracket')) {
    if (!state.projects.length) return;
    const i = state.projects.findIndex((x) => x.id === p?.id);
    const next = (i + (e.code === 'BracketRight' ? 1 : -1) + state.projects.length) % state.projects.length;
    openProject(state.projects[i < 0 ? 0 : next].id);
  } else if (p) {
    const s = projectSessions(p.id)[Number(e.code.slice(5)) - 1];
    if (s) setActive(s.id);
  }
}, true);

// The layout itself never scrolls; if dictation or other input drags a container sideways, snap it back.
const FIXED_FRAMES = '#app, #main, .stage, .term, .term-body, .xterm, .xterm-screen';
document.addEventListener('scroll', (e) => {
  const el = e.target;
  if (el === document) { if (scrollX || scrollY) scrollTo(0, 0); return; }
  if (!(el instanceof Element)) return;
  if (el.classList.contains('xterm-viewport')) { if (el.scrollLeft) el.scrollLeft = 0; return; }
  if (el.matches(FIXED_FRAMES)) { if (el.scrollLeft) el.scrollLeft = 0; if (el.scrollTop) el.scrollTop = 0; }
}, true);

// ---------------------------------------------------------------------------
// Drag & drop files (and paste images): the browser can't see a dropped file's
// real location, so the file is copied into ~/claude-hub/data/uploads and its
// path is typed into Claude, the same way dropping onto a terminal does.
// ---------------------------------------------------------------------------
const shellQuote = (p) => p.replace(/([^A-Za-z0-9_\-.,:\/@%+=])/g, '\\$1');
function dropTarget(e) {
  const p = currentProject();
  if (!p) return null;
  const hit = e.target.closest?.('.term.show');
  for (const [sid, t] of terms) if (t.el === hit) return sid;
  return state.active[p.id] || null;
}
async function uploadFiles(sid, files) {
  const s = state.sessions.get(sid);
  if (!s || s.exited || !files.length) return;
  const label = files.length === 1 ? files[0].name || 'image' : `${files.length} files`;
  toast(`Adding <b>${esc(label)}</b>…`);
  const paths = [];
  for (const f of files) {
    try {
      const name = f.name || `pasted-${new Date().toISOString().replace(/[:.]/g, '-')}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
      const r = await fetch(`/upload?token=${window.HUB_TOKEN}&name=${encodeURIComponent(name)}`, { method: 'POST', body: f });
      if (!r.ok) throw new Error(r.status === 404 ? 'Restart Claudeface once to turn on file drops (claudeface restart).' : `Upload failed (${r.status})`);
      paths.push((await r.json()).path);
    } catch (err) {
      toast(esc(err.message || 'Could not add that file'));
    }
  }
  const t = terms.get(sid);
  if (!paths.length || !t) return;
  t.term.paste(paths.map(shellQuote).join(' ') + ' ');
  focusSoon(sid);
}
// The + on a terminal: pick files from anywhere on the Mac (the picker's sidebar has Photos
// under Media) and hand them to that session like a drop.
function pickFiles(sid) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.addEventListener('change', () => uploadFiles(sid, [...input.files]));
  input.click();
}
function draggingFiles(e) { return [...(e.dataTransfer?.types || [])].includes('Files'); }
document.addEventListener('dragover', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  const sid = dropTarget(e);
  e.dataTransfer.dropEffect = sid ? 'copy' : 'none';
  for (const [id, t] of terms) t.el.classList.toggle('drop-over', id === sid);
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) for (const t of terms.values()) t.el.classList.remove('drop-over'); });
document.addEventListener('drop', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  for (const t of terms.values()) t.el.classList.remove('drop-over');
  const sid = dropTarget(e);
  if (!sid) { toast('Open a session first, then drop files on it.'); return; }
  const items = [...(e.dataTransfer.items || [])];
  if (items.some((it) => it.webkitGetAsEntry?.()?.isDirectory)) toast('Folders can’t be dropped. Drop the files inside it instead.');
  const files = [...e.dataTransfer.files].filter((f, i) => !items[i]?.webkitGetAsEntry?.()?.isDirectory);
  uploadFiles(sid, files);
});
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length || e.clipboardData.getData('text/plain') || !e.target.closest?.('.term')) return;
  e.preventDefault();
  e.stopPropagation();
  uploadFiles(dropTarget(e), files);
}, true);

window.addEventListener('resize', () => render());
setInterval(() => render(), 20_000); // keep relative times fresh
setInterval(() => { if (!$('#browser').hidden) drawBrowser(); }, 2000); // keep the browser caption's time and marker fresh

// Coming back to the window: make sure the connection is alive and the visible terminals repaint,
// so a picture left over from while the window was covered never sticks.
function wakeUp() {
  if (document.hidden) return;
  if (!ws || ws.readyState > 1) dropAndReconnect('dead socket on return');
  else if (Date.now() - lastMsgAt > 15000 && !beatSentAt) { beatSentAt = Date.now(); ws.send(JSON.stringify({ t: 'ls', path: BEAT_PATH })); }
  for (const t of terms.values()) {
    if (!t.opened || !t.el.classList.contains('show')) continue;
    fitTerm(t);
    t.term.refresh(0, t.term.rows - 1);
  }
  render();
}
document.addEventListener('visibilitychange', wakeUp);
window.addEventListener('focus', wakeUp);
window.addEventListener('pageshow', wakeUp);

connect();
claimWindow();
pollLive();
pollUsage();
