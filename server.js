'use strict';
// Claudeface — local mission control for Claude Code sessions.
// Runs real `claude` processes in PTYs, streams them to the browser UI, and
// listens to Claude Code hooks to show live agent activity and summaries.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');

const PORT = Number(process.env.HUB_PORT) || 4777;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PUBLIC = path.join(ROOT, 'public');
const SCRATCH = path.join(DATA, 'scratch');
const UPLOADS = path.join(DATA, 'uploads');
const TOKEN = crypto.randomBytes(16).toString('hex');
const HOME = os.homedir();
const PALETTE = ['#ffffff', '#e6e6e6', '#cccccc', '#b3b3b3', '#999999', '#f2f2f2', '#d9d9d9', '#bfbfbf'];
const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'SubagentStart', 'SubagentStop', 'Notification', 'Stop',
];
const INTERNAL_TOOLS = new Set(['SubagentHandback']);
const BUF_MAX = 1_500_000; // characters of scrollback kept per session for replay
const EVENTS_MAX = 400;

fs.mkdirSync(SCRATCH, { recursive: true });
// Files dropped into Claudeface are kept for a week, then cleaned up.
try {
  for (const day of fs.readdirSync(UPLOADS)) {
    const dir = path.join(UPLOADS, day);
    if (Date.now() - fs.statSync(dir).mtimeMs > 7 * 86400_000) fs.rmSync(dir, { recursive: true, force: true });
  }
} catch {}

// ---------------------------------------------------------------------------
// Environment: find claude, and strip variables that belong to whatever Claude
// session may have launched this server so child sessions start clean.
// ---------------------------------------------------------------------------
const INHERITED_SESSION_VARS = [
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_SSE_PORT',
];
const baseEnv = { ...process.env };
for (const k of INHERITED_SESSION_VARS) delete baseEnv[k];
// Sessions run inside Claudeface, not whatever terminal or app started the server. Without this,
// Claude thinks it's in Terminal.app and asks macOS for permission to control Terminal.
for (const k of Object.keys(baseEnv)) {
  if (/^(TERM_PROGRAM|TERM_PROGRAM_VERSION|TERM_SESSION_ID|__CFBundleIdentifier|ITERM_.*|LC_TERMINAL.*|KITTY_.*|WEZTERM_.*|GHOSTTY_.*|VSCODE_.*|WARP_.*)$/.test(k)) delete baseEnv[k];
}
baseEnv.TERM_PROGRAM = 'Claudeface';

function findClaude() {
  const candidates = [path.join(HOME, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  // A login shell can take many seconds to load, so only ask it when no usual install exists.
  const known = candidates.find((c) => fs.existsSync(c));
  if (known) return known;
  try {
    const shell = process.env.SHELL || '/bin/zsh';
    const p = execFileSync(shell, ['-lc', 'command -v claude'], { encoding: 'utf8', timeout: 8000 }).trim();
    if (p && fs.existsSync(p)) return p;
  } catch {}
  return candidates.find((c) => fs.existsSync(c)) || 'claude';
}
const CLAUDE_BIN = findClaude();

// Hook settings passed to each session with --settings; merged with the user's own.
const HOOK_SETTINGS = path.join(DATA, 'hub-settings.json');
const EMIT = path.join(ROOT, 'hooks', 'emit.sh');
fs.chmodSync(EMIT, 0o755);
fs.writeFileSync(HOOK_SETTINGS, JSON.stringify({
  // Claude Code passes the status line the account's plan limits; Claudeface's usage meter reads them.
  statusLine: { type: 'command', command: `'${process.execPath}' '${path.join(ROOT, 'hooks', 'statusline.js')}'` },
  // Claude's fullscreen renderer keeps the whole chat and scrolls it with the mouse wheel, so long
  // chats can be scrolled all the way up (the terminal's own scrollback is capped).
  tui: 'fullscreen',
  env: { TERM_PROGRAM: 'Claudeface', TERM_SESSION_ID: '', __CFBundleIdentifier: '' },
  hooks: Object.fromEntries(HOOK_EVENTS.map((ev) => [ev, [{
    matcher: '',
    hooks: [{ type: 'command', command: `'${EMIT}' ${ev}`, timeout: 5 }],
  }]])),
}, null, 2));

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')); } catch { return fallback; }
}
let projects = readJSON('projects.json', []);   // {id, name, path, color}
let history = readJSON('history.json', []);     // {claudeId, projectId, title, summary, updatedAt}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(path.join(DATA, 'projects.json'), JSON.stringify(projects, null, 2));
    fs.writeFileSync(path.join(DATA, 'history.json'), JSON.stringify(history.slice(-300), null, 2));
  }, 250);
}

const expand = (p) => (p || '').trim().replace(/^~(?=$|\/)/, HOME);
const trim = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const base = (p) => (p ? path.basename(String(p)) : '');

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
const sessions = new Map();

function meta(s) {
  return {
    id: s.id, projectId: s.projectId, claudeId: s.claudeId, title: s.title, status: s.status,
    notice: s.notice, startedAt: s.startedAt, lastActivity: s.lastActivity, summary: s.summary,
    summarizing: s.summarizing, agents: s.agents, exited: s.exited, account: s.account, moveWhenIdle: !!s.moveWhenIdle,
    stats: { tools: s.stats.tools, prompts: s.stats.prompts, errors: s.stats.errors, files: [...s.stats.files].slice(-30) },
  };
}

function isDir(d) { try { return fs.statSync(d).isDirectory(); } catch { return false; } }

// ---------------------------------------------------------------------------
// Claude accounts. "main" is the normal login (~/.claude). Each folder in ~/.claude-accounts is another
// login: Claude Code keeps a separate sign-in for each config folder, and the folder links back to
// ~/.claude for everything shared (chats, settings, skills, plugins, CLAUDE.md), so a tab can move
// between accounts and pick up the same conversation. New tabs use the chosen account; switching moves
// open tabs over (idle ones right away, busy ones when their reply finishes).
// ---------------------------------------------------------------------------
const ACCOUNTS_DIR = path.join(HOME, '.claude-accounts');
const SHARED = ['CLAUDE.md', 'settings.json', 'settings.local.json', 'skills', 'plugins', 'projects', 'history.jsonl',
  'file-history', 'plans', 'paste-cache', 'shell-snapshots', 'todos', 'agents', 'commands', 'hooks', 'output-styles',
  'chrome', 'ide', 'keybindings.json', 'rules'];
function loginOf(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).oauthAccount?.emailAddress || ''; } catch { return ''; }
}
function listAccounts() {
  const out = [{ id: 'main', dir: null, email: loginOf(path.join(HOME, '.claude.json')) }];
  try {
    for (const d of fs.readdirSync(ACCOUNTS_DIR).sort()) {
      const dir = path.join(ACCOUNTS_DIR, d);
      if (/^[\w.-]+$/.test(d) && isDir(dir)) out.push({ id: d, dir, email: loginOf(path.join(dir, '.claude.json')) });
    }
  } catch {}
  return out.map((a) => ({ ...a, name: a.email ? a.email.split('@')[0] : a.id, signedIn: !!a.email }));
}
let accountId = readJSON('account.json', {}).current || 'main';
if (!listAccounts().some((a) => a.id === accountId)) accountId = 'main';
const accountInfo = () => ({ current: accountId, accounts: listAccounts().map(({ id, name, signedIn }) => ({ id, name, signedIn })) });
function accountEnv(id) {
  const a = listAccounts().find((x) => x.id === id);
  if (!a || !a.dir) return { CLAUDE_CONFIG_DIR: undefined };
  for (const n of SHARED) {   // link anything new in ~/.claude that should be shared
    const link = path.join(a.dir, n), real = path.join(HOME, '.claude', n);
    if (fs.existsSync(real) && !fs.existsSync(link)) { try { fs.symlinkSync(real, link); } catch {} }
  }
  return { CLAUDE_CONFIG_DIR: a.dir };
}
function setAccount(id, projectId) {
  const a = listAccounts().find((x) => x.id === id);
  if (!a) return { error: 'Unknown account' };
  if (!a.signedIn) {
    // First time: open one tab on that account so Wendell can sign in there (/login).
    const p = projects.find((x) => x.id === projectId) || projects[0];
    const ns = p && startSession(p.id, { account: id });
    return { signIn: true, sid: ns?.id };
  }
  accountId = id;
  fs.writeFileSync(path.join(DATA, 'account.json'), JSON.stringify({ current: id }));
  let moved = 0, later = 0;
  for (const s of [...sessions.values()]) {
    if (s.exited || s.account === id) { s.moveWhenIdle = false; continue; }
    if (s.status === 'working' || s.status === 'needs-you') { s.moveWhenIdle = true; later++; pushMeta(s); }
    else { moveTab(s); moved++; }
  }
  broadcast({ t: 'account', ...accountInfo() });
  return { moved, later };
}
// Restart a tab on the current account, resuming the same conversation in the same tab.
function moveTab(s) {
  if (sessions.get(s.id) !== s || s.account === accountId) return;
  s.moveWhenIdle = false;
  const r = {
    cwd: s.cwd, title: s.title, customTitle: s.customTitle, summary: s.summary, events: s.events, agents: s.agents,
    bgSeen: [...s.bgSeen], bg: [...s.bg],
    stats: { tools: s.stats.tools, prompts: s.stats.prompts, errors: s.stats.errors, files: [...s.stats.files] },
  };
  const resume = s.claudeId && /^[\w-]+$/.test(s.claudeId) && hasTranscript(s.claudeId) ? latestConversation(s.claudeId) : null;
  const cols = s.pty?.cols, rows = s.pty?.rows;
  sessions.delete(s.id);   // the old process's exit is ignored from here on
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    const ns = startSession(s.projectId, { id: s.id, resume, restore: r, cols, rows });
    if (ns) s.bg.forEach((x) => ns.bg.add(x));
  };
  if (s.exited) return go();
  s.pty.onExit(() => setTimeout(go, 300));   // let the old Claude finish writing before resuming
  setTimeout(go, 4000);
  try { s.pty.kill('SIGHUP'); } catch { go(); }
}

function startSession(projectId, opts = {}) {
  const project = projects.find((p) => p.id === projectId);
  if (!project) return;
  const id = opts.id && /^[\w-]{1,40}$/.test(opts.id) && !sessions.has(opts.id) ? opts.id : crypto.randomUUID().slice(0, 8);
  const claudeId = opts.resume || (opts.continue ? null : crypto.randomUUID());
  const args = opts.resume ? ['--resume', opts.resume] : opts.continue ? ['--continue'] : ['--session-id', claudeId];
  args.push('--settings', HOOK_SETTINGS);

  const prior = opts.resume && history.find((h) => h.claudeId === opts.resume);
  // A tab keeps the folder it started in, even after it is moved to another project.
  const cwd = [opts.restore?.cwd, prior?.cwd].find((d) => typeof d === 'string' && isDir(d)) || project.path;
  const s = {
    id, projectId, claudeId, cwd, title: prior?.title || (opts.continue ? 'Continued session' : 'New session'),
    customTitle: false, status: 'starting', notice: '', startedAt: Date.now(), lastActivity: Date.now(),
    summary: prior?.summary || '', summarizing: false, summarizedAt: 0, exited: false,
    buf: '', events: [], prompts: [], lastMessage: '', pendingAgentCalls: [], seq: 0,
    agents: [{ id: 'main', type: 'main', label: 'Claude', status: 'idle', current: null, startedAt: Date.now() }],
    stats: { tools: 0, prompts: 0, errors: 0, files: new Set() },
    bgSeen: new Set(), bg: new Set(), scan: '', account: opts.account || accountId, moveWhenIdle: false,
  };
  if (opts.restore) {
    const r = opts.restore;
    if (r.title) { s.title = r.title; s.customTitle = !!r.customTitle; }
    if (r.summary) s.summary = r.summary;
    if (Array.isArray(r.events)) { s.events = r.events.slice(-EVENTS_MAX); s.seq = s.events.length + 1000; }
    if (r.stats) Object.assign(s.stats, { tools: r.stats.tools || 0, prompts: r.stats.prompts || 0, errors: r.stats.errors || 0, files: new Set(r.stats.files || []) });
    if (Array.isArray(r.bgSeen)) r.bgSeen.forEach((x) => s.bgSeen.add(x));
    if (Array.isArray(r.bg)) r.bg.forEach((x) => s.bg.add(x));
    if (Array.isArray(r.agents)) s.agents = [s.agents[0], ...r.agents.filter((a) => a.id !== 'main').map((a) => ({ ...a, status: a.status === 'working' ? 'done' : a.status }))];
  }

  try {
    s.pty = pty.spawn(CLAUDE_BIN, args, {
      name: 'xterm-256color', cols: opts.cols || 120, rows: opts.rows || 36, cwd,
      env: Object.fromEntries(Object.entries({ ...baseEnv, ...accountEnv(s.account), TERM: 'xterm-256color', COLORTERM: 'truecolor', HUB_SID: id, HUB_TOKEN: TOKEN, HUB_PORT: String(PORT) }).filter(([, v]) => v !== undefined)),
    });
  } catch (err) {
    console.error('spawn failed', err);
    return;
  }
  sessions.set(id, s);
  writeLive();

  s.pty.onData((data) => {
    noteBackground(s, data);
    s.buf += data;
    if (s.buf.length > BUF_MAX) s.buf = s.buf.slice(-BUF_MAX * 0.8);
    broadcast({ t: 'out', sid: id, data });
  });
  s.pty.onExit(({ exitCode }) => {
    if (sessions.get(id) !== s) return;   // replaced (moved to another account) or closed
    s.exited = true;
    s.status = 'ended';
    s.agents.forEach((a) => { if (a.status === 'working') a.status = 'done'; });
    remember(s);
    pushMeta(s);
    broadcast({ t: 'exit', sid: id, code: exitCode });
  });
  // Before Claude finishes loading it may be asking something (folder trust, login); that's on the user.
  setTimeout(() => { if (s.status === 'starting' && !s.exited) { s.status = 'idle'; pushMeta(s); } }, 5000);
  broadcast({ t: 'session', s: meta(s) });
  return s;
}

function closeSession(sid) {
  const s = sessions.get(sid);
  if (!s) return;
  if (!s.exited) { try { s.pty.kill('SIGHUP'); } catch {} }
  remember(s);
  sessions.delete(sid);
  writeLive();
  broadcast({ t: 'closed', sid });
}

function remember(s) {
  if (!s.claudeId || (!s.stats.prompts && !s.summary)) return;
  const rec = history.find((h) => h.claudeId === s.claudeId);
  const data = { claudeId: s.claudeId, projectId: s.projectId, cwd: s.cwd, title: s.title, summary: s.summary, updatedAt: Date.now() };
  if (rec) Object.assign(rec, data); else history.push(data);
  save();
  broadcast({ t: 'history', history });
}

const metaTimers = new Map();
function pushMeta(s) {
  if (metaTimers.has(s.id)) return;
  metaTimers.set(s.id, setTimeout(() => {
    metaTimers.delete(s.id);
    if (sessions.has(s.id)) broadcast({ t: 'session', s: meta(s) });
  }, 60));
}

function addEvent(s, ev) {
  ev.id = ev.id || `e${++s.seq}`;
  ev.ts = Date.now();
  s.events.push(ev);
  if (s.events.length > EVENTS_MAX) s.events.splice(0, s.events.length - EVENTS_MAX);
  broadcast({ t: 'event', sid: s.id, ev });
  return ev;
}
function updateEvent(s, id, patch) {
  const ev = s.events.find((e) => e.id === id);
  if (!ev) return;
  Object.assign(ev, patch);
  broadcast({ t: 'event', sid: s.id, ev });
}

// Turn a tool call into a colored category + short human label.
function describeTool(name, input = {}) {
  const i = input || {};
  if (name.startsWith('mcp__')) {
    const [, server, ...rest] = name.split('__');
    return { cat: 'mcp', text: `${server.replace(/^claude_ai_|^plugin_/, '').replace(/_/g, ' ')} · ${rest.join(' ').replace(/[_-]/g, ' ')}` };
  }
  switch (name) {
    case 'Read': return { cat: 'read', text: base(i.file_path) };
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit':
      return { cat: 'edit', text: base(i.file_path || i.notebook_path) };
    case 'Bash': return { cat: 'run', text: trim(i.description || i.command, 90) };
    case 'Grep': case 'Glob': return { cat: 'search', text: trim(i.pattern, 80) };
    case 'WebFetch': return { cat: 'web', text: trim(i.url, 80) };
    case 'WebSearch': return { cat: 'web', text: trim(i.query, 80) };
    case 'Agent': case 'Task': return { cat: 'agent', text: trim(i.description || i.subagent_type, 80) };
    case 'Skill': return { cat: 'skill', text: trim(i.skill, 60) };
    case 'TodoWrite': return { cat: 'plan', text: 'updated to-do list' };
    default: return { cat: 'other', text: trim(Object.values(i).find((v) => typeof v === 'string') || '', 80) };
  }
}

function mainWaiting(s) {
  const n = s.agents.filter((x) => x.id !== 'main' && x.status === 'working').length;
  return n ? { cat: 'agent', text: `coordinating ${n} agent${n > 1 ? 's' : ''}` } : { cat: 'think', text: 'thinking' };
}

function agentFor(s, agentId) {
  return s.agents.find((a) => a.id === agentId) || s.agents[0];
}

// Hook helpers find the current token and each conversation's tab here. Claude Code's
// background sessions run in its own helper process, which keeps the HUB_* values of
// whichever Claudeface run started it, so those values can't be trusted on their own.
const LIVE_FILE = path.join(DATA, 'hub-live.json');
function writeLive() {
  const map = {};
  for (const s of sessions.values()) {
    for (const b of s.bg) map[b] = s.id;
    if (s.claudeId) map[s.claudeId] = s.id;
  }
  try {
    const tmp = `${LIVE_FILE}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ token: TOKEN, port: PORT, sessions: map }), { mode: 0o600 });
    fs.renameSync(tmp, LIVE_FILE);
  } catch (err) { console.error('could not write hub-live.json', err); }
}

// A tab that opens a background session prints its id ("running in the background (5157f4a3)");
// that session's hooks then belong to the tab.
function noteBackground(s, data) {
  s.scan = (s.scan + data).slice(-800);
  if (!s.scan.includes('background')) return;
  const plain = s.scan.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '');
  for (const m of plain.matchAll(/background\s*\(([0-9a-f]{8})\)/g)) s.bgSeen.add(m[1]);
}

// Which tab a hook belongs to: the tab whose own Claude process sent it, otherwise the tab
// a background conversation belongs to.
function hookTab(sid, d, pids) {
  if (pids.length) {
    for (const s of sessions.values()) if (!s.exited && pids.includes(s.pty.pid)) return { s, own: true };
  } else if (sessions.has(sid)) return { s: sessions.get(sid), own: true }; // hook from before this change
  const id = d.session_id;
  if (!id) return null;
  for (const s of sessions.values()) if (s.claudeId === id || s.bg.has(id)) return { s, own: false };
  for (const s of sessions.values()) {
    if ([...s.bgSeen].some((p) => id.startsWith(p))) { s.bg.add(id); writeLive(); return { s, own: false }; }
  }
  const s = continuedFrom(id, d.transcript_path);
  if (s) { s.bg.add(id); writeLive(); return { s, own: false }; }
  return null;
}

// When a tab's conversation moves into a background agent, Claude Code ends the old transcript
// with {"type":"continued-in","continuedInSessionId": <new id>}. Look for that in the transcripts
// of the conversations each tab already follows.
const notContinued = new Map(); // conversation id -> when we last looked and found nothing
function continuedFrom(id, transcript) {
  if (!/^[\w-]+$/.test(id) || typeof transcript !== 'string') return null;
  const now = Date.now();
  if (now - (notContinued.get(id) || 0) < 5000) return null;
  const dir = path.dirname(transcript);
  const needle = `"continuedInSessionId":"${id}"`;
  for (const s of sessions.values()) {
    if (s.exited) continue;
    for (const cid of [s.claudeId, ...s.bg]) {
      if (!cid || !/^[\w-]+$/.test(cid)) continue;
      if (tailOf(path.join(dir, `${cid}.jsonl`), 65536).includes(needle)) { notContinued.delete(id); return s; }
    }
  }
  notContinued.set(id, now);
  if (notContinued.size > 500) notContinued.delete(notContinued.keys().next().value);
  return null;
}
function tailOf(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString('utf8');
  } catch { return ''; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

function onHook(sid, event, d, pids = []) {
  const hit = hookTab(sid, d, pids);
  if (!hit) return;
  const { s } = hit;
  const now = Date.now();
  s.lastActivity = now;
  const agentId = d.agent_id || 'main';
  // The tab's own Claude switched conversations (/resume, /clear): follow it.
  if (hit.own && d.session_id && !d.agent_id && s.claudeId !== d.session_id) { s.claudeId = d.session_id; writeLive(); }
  const main = s.agents[0];

  switch (event) {
    case 'SessionStart':
      if (s.status === 'starting') s.status = 'idle';
      break;
    case 'UserPromptSubmit': {
      s.status = 'working';
      s.notice = '';
      main.status = 'working';
      main.current = { cat: 'think', text: 'thinking' };
      // Background subagent results come back as synthetic prompts; they are not the user talking.
      if (/^\s*<(agent-message|task-notification|subagent)/i.test(d.prompt || '')) {
        const from = (d.prompt.match(/from="([^"]+)"/) || [])[1];
        const a = from && s.agents.find((x) => x.id === from);
        addEvent(s, { kind: 'handback', cat: 'agent', text: a ? `${a.label} reported back` : 'A subagent reported back' });
        break;
      }
      s.stats.prompts++;
      s.prompts.push(trim(d.prompt, 400));
      if (s.prompts.length > 20) s.prompts.shift();
      if (!s.customTitle && /^(New session|Continued session)$/.test(s.title)) s.title = trim(d.prompt, 40);
      addEvent(s, { kind: 'prompt', text: trim(d.prompt, 220) });
      break;
    }
    case 'PreToolUse': {
      if (INTERNAL_TOOLS.has(d.tool_name)) break;
      s.status = 'working';
      s.notice = '';
      s.stats.tools++;
      const desc = describeTool(d.tool_name || '', d.tool_input);
      if (desc.cat === 'edit' && d.tool_input) s.stats.files.add(d.tool_input.file_path || d.tool_input.notebook_path);
      if (desc.cat === 'agent') s.pendingAgentCalls.push({ desc: desc.text, type: d.tool_input?.subagent_type });
      addEvent(s, { id: d.tool_use_id, kind: 'tool', tool: d.tool_name, cat: desc.cat, text: desc.text, agent: agentId, state: 'run' });
      const a = agentFor(s, agentId);
      a.current = desc;
      if (a.status !== 'done') a.status = 'working';
      break;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const failed = event === 'PostToolUseFailure';
      if (failed) s.stats.errors++;
      if (s.status === 'needs-you') { s.status = 'working'; s.notice = ''; }
      if (d.tool_use_id) updateEvent(s, d.tool_use_id, { state: failed ? 'error' : 'ok' });
      const a = agentFor(s, agentId);
      if (a.status === 'working') a.current = a.id === 'main' ? mainWaiting(s) : { cat: 'think', text: 'thinking' };
      break;
    }
    case 'SubagentStart': {
      const call = s.pendingAgentCalls.shift();
      s.agents.push({
        id: d.agent_id, type: d.agent_type || 'agent', label: call?.desc || d.agent_type || 'Subagent',
        status: 'working', current: null, startedAt: now,
      });
      addEvent(s, { kind: 'agent-start', cat: 'agent', text: call?.desc || d.agent_type, agent: d.agent_id });
      break;
    }
    case 'SubagentStop': {
      const a = s.agents.find((x) => x.id === d.agent_id);
      if (!a) break; // Claude Code's own internal helpers stop without ever starting visibly
      a.status = 'done';
      a.current = null;
      a.endedAt = now;
      a.result = trim(d.last_assistant_message, 280);
      addEvent(s, { kind: 'agent-stop', cat: 'agent', text: a.label, agent: d.agent_id });
      if (main.status === 'working' && main.current?.cat === 'agent') main.current = mainWaiting(s);
      if (main.status !== 'working' && s.status === 'working' && !s.agents.some((x) => x.id !== 'main' && x.status === 'working')) {
        s.status = 'idle';
      }
      break;
    }
    case 'Notification': {
      if (d.notification_type === 'idle_prompt' || /waiting for your input/i.test(d.message || '')) break;
      s.status = 'needs-you';
      s.notice = trim(d.message, 160);
      addEvent(s, { kind: 'notice', text: s.notice });
      break;
    }
    case 'Stop': {
      s.status = 'idle';
      s.notice = '';
      s.lastMessage = String(d.last_assistant_message || '').slice(0, 6000);
      main.status = 'idle';
      main.current = null;
      addEvent(s, { kind: 'reply', text: trim(s.lastMessage, 220) });
      scheduleSummary(s);
      if (s.moveWhenIdle) setTimeout(() => moveTab(s), 1500);
      break;
    }
  }
  pushMeta(s);
}

// ---------------------------------------------------------------------------
// Summaries — a quick, isolated Haiku call after each turn ends.
// ---------------------------------------------------------------------------
const summaryQueue = [];
let summariesRunning = 0;

function scheduleSummary(s, force) {
  clearTimeout(s.summaryTimer);
  s.summaryTimer = setTimeout(() => {
    const mark = s.stats.tools + s.stats.prompts;
    if (!force && mark === s.summaryMark) return;
    s.summaryMark = mark;
    if (!summaryQueue.includes(s)) summaryQueue.push(s);
    pumpSummaries();
  }, force ? 0 : 1500);
}

function pumpSummaries() {
  while (summariesRunning < 2 && summaryQueue.length) {
    const s = summaryQueue.shift();
    if (!sessions.has(s.id)) continue;
    summariesRunning++;
    summarize(s).finally(() => { summariesRunning--; pumpSummaries(); });
  }
}

function summarize(s) {
  const project = projects.find((p) => p.id === s.projectId);
  const actions = s.events.filter((e) => e.kind === 'tool' || e.kind === 'agent-start').slice(-30)
    .map((e) => `- ${e.tool || 'subagent'}: ${e.text}`).join('\n');
  const ctx = [
    `Project: ${project?.name}`,
    `What the user asked (oldest to newest):\n${s.prompts.slice(-6).map((p) => '- ' + p).join('\n') || '- (nothing yet)'}`,
    `Recent actions:\n${actions || '- none'}`,
    `Files changed: ${[...s.stats.files].slice(-15).map(base).join(', ') || 'none'}`,
    `Claude's latest reply:\n${s.lastMessage.slice(0, 3000) || '(none)'}`,
  ].join('\n\n');
  const prompt = 'You write status cards for a dashboard that tracks Claude Code sessions. ' +
    'Reply with JSON only, no markdown fences: {"title": "3-5 word name for what this session is working on", ' +
    '"summary": "1-2 short, plain-English sentences: what got done, and what is next or what Claude is waiting on from the user"}.\n\n' +
    `<session>\n${ctx}\n</session>`;

  s.summarizing = true;
  pushMeta(s);
  return new Promise((resolve) => {
    const child = spawn(CLAUDE_BIN, ['-p', '--model', 'haiku', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'], {
      cwd: SCRATCH, env: baseEnv, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.stdout.on('data', (b) => { out += b; });
    child.on('error', () => {});
    child.on('close', () => {
      clearTimeout(timer);
      s.summarizing = false;
      const json = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1);
      try {
        const r = JSON.parse(json);
        if (r.summary) s.summary = trim(r.summary, 400);
        if (r.title && !s.customTitle) s.title = trim(r.title, 48);
      } catch {
        if (out.trim()) s.summary = trim(out, 400);
      }
      s.summarizedAt = Date.now();
      remember(s);
      pushMeta(s);
      resolve();
    });
    child.stdin.end(prompt);
  });
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
function addProject(p) {
  const dir = path.resolve(expand(p));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { error: `Folder not found: ${dir}` };
  const existing = projects.find((x) => x.path === dir);
  if (existing) return { project: existing };
  const project = {
    id: crypto.randomUUID().slice(0, 8), name: path.basename(dir) || dir, path: dir,
    color: PALETTE[projects.length % PALETTE.length],
  };
  projects.push(project);
  save();
  return { project };
}

// Folders Claude Code has been used in recently, read from ~/.claude/projects.
function suggestions() {
  const root = path.join(HOME, '.claude', 'projects');
  const seen = new Set(projects.map((p) => p.path));
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return out; }
  for (const d of dirs) {
    try {
      const full = path.join(root, d);
      const files = fs.readdirSync(full).filter((f) => f.endsWith('.jsonl'))
        .map((f) => ({ f, m: fs.statSync(path.join(full, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      if (!files.length) continue;
      const fd = fs.openSync(path.join(full, files[0].f), 'r');
      const chunk = Buffer.alloc(256 * 1024);
      const n = fs.readSync(fd, chunk, 0, chunk.length, 0);
      fs.closeSync(fd);
      const m = chunk.toString('utf8', 0, n).match(/"cwd":"((?:[^"\\]|\\.)+)"/);
      if (!m) continue;
      const cwd = JSON.parse(`"${m[1]}"`);
      if (seen.has(cwd) || /^\/(private\/)?(tmp|var)\/|\/\.claude-mem\//.test(cwd) || !fs.existsSync(cwd)) continue;
      seen.add(cwd);
      out.push({ path: cwd, name: path.basename(cwd) || cwd, lastUsed: files[0].m, sessions: files.length });
    } catch {}
  }
  out.sort((a, b) => b.lastUsed - a.lastUsed);
  // Then folders in ~ and ~/Projects that look like projects, most recently touched first.
  const MARKERS = ['.git', 'package.json', 'CLAUDE.md', 'pyproject.toml', 'requirements.txt', '.claude', 'Cargo.toml', 'go.mod', 'index.html'];
  const found = [];
  for (const parent of [HOME, path.join(HOME, 'Projects'), path.join(HOME, 'Developer'), path.join(HOME, 'code')]) {
    let entries = [];
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const dir = path.join(parent, e.name);
      if (seen.has(dir) || !MARKERS.some((m) => fs.existsSync(path.join(dir, m)))) continue;
      seen.add(dir);
      try { found.push({ path: dir, name: e.name, lastUsed: fs.statSync(dir).mtimeMs }); } catch {}
    }
  }
  return out.concat(found.sort((a, b) => b.lastUsed - a.lastUsed)).slice(0, 30);
}

function listDirs(p) {
  const dir = path.resolve(expand(p) || HOME);
  try {
    return {
      path: dir,
      dirs: fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort().slice(0, 200),
    };
  } catch { return { path: dir, dirs: [], error: 'Cannot read folder' }; }
}

// ---------------------------------------------------------------------------
// Monitor (Overview > Everything running): this MacBook's and the Mac Mini's own jobs, Claude
// processes and local servers, from ~/computer-setup/bin/jobctl (run over ssh for the Mini).
// ---------------------------------------------------------------------------
const { execFile } = require('child_process');
const TOV = require('./tov.js');
const JOBCTL = path.join(HOME, 'computer-setup/bin/jobctl');
const MINI_JOBCTL = '~/computer-setup/bin/jobctl';
function runJobctl(machine, args) {
  return new Promise((resolve) => {
    const [cmd, argv] = machine === 'mini'
      ? ['ssh', ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'mini', [MINI_JOBCTL, ...args.map((a) => `'${String(a).replace(/'/g, '')}'`)].join(' ')]]
      : [JOBCTL, args];
    execFile(cmd, argv, { timeout: 25_000, env: { ...baseEnv, HUB_PID: String(process.pid) } }, (err, out, errOut) => {
      try { resolve(JSON.parse(out)); } catch { resolve({ error: (errOut || err?.message || 'no answer').trim().slice(0, 200) }); }
    });
  });
}
let monitorCache = null, monitorAt = 0, monitorBusy = null;
function monitorSnapshot(fresh) {
  if (!fresh && monitorCache && Date.now() - monitorAt < 8000) return Promise.resolve(monitorCache);
  if (monitorBusy) return monitorBusy;
  monitorBusy = Promise.all([runJobctl('macbook', ['list']), runJobctl('mini', ['list'])]).then(([macbook, mini]) => {
    monitorCache = { macbook, mini, at: Date.now() }; monitorAt = Date.now(); monitorBusy = null;
    return monitorCache;
  });
  return monitorBusy;
}
async function monitorAct(m) {
  const machine = m.machine === 'mini' ? 'mini' : 'macbook';
  if (!['stop', 'pause', 'resume', 'run', 'kill'].includes(m.action)) return { ok: false, msg: 'unknown action' };
  if (m.action === 'kill' && machine === 'macbook' && Number(m.target) === process.pid) return { ok: false, msg: "that's Claudeface itself" };
  const r = await runJobctl(machine, [m.action, String(m.target)]);
  return { ok: !!r.ok, msg: r.msg || r.error || 'no answer', machine, action: m.action, target: m.target };
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket
// ---------------------------------------------------------------------------
const VENDOR = {
  '/vendor/xterm.js': '@xterm/xterm/lib/xterm.js',
  '/vendor/xterm.css': '@xterm/xterm/css/xterm.css',
  '/vendor/addon-fit.js': '@xterm/addon-fit/lib/addon-fit.js',
  '/vendor/addon-webgl.js': '@xterm/addon-webgl/lib/addon-webgl.js',
  '/vendor/addon-web-links.js': '@xterm/addon-web-links/lib/addon-web-links.js',
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json' };
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  // Reject anything not addressed to localhost (DNS-rebinding guard).
  if (!ALLOWED_HOSTS.has(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'POST' && url.pathname.startsWith('/hook/')) {
    if (url.searchParams.get('token') !== TOKEN) { res.writeHead(403); return res.end(); }
    let body = '';
    req.on('data', (c) => { if (body.length < 4_000_000) body += c; });
    req.on('end', () => {
      res.writeHead(204); res.end();
      if (process.env.HUB_DEBUG) fs.appendFileSync(path.join(DATA, 'hooks.log'), `--- ${url.pathname} pids=${url.searchParams.get('pids')}\n${body}\n`);
      const pids = String(url.searchParams.get('pids') || '').split(',').map(Number).filter((n) => n > 1);
      try { onHook(url.searchParams.get('sid'), url.pathname.slice(6), JSON.parse(body), pids); } catch (err) { console.error('hook error', err); }
    });
    return;
  }
  // A file dropped or pasted into a session: save it and return its path for Claude.
  if (req.method === 'POST' && url.pathname === '/upload') {
    if (url.searchParams.get('token') !== TOKEN) { res.writeHead(403); return res.end(); }
    const raw = path.basename(String(url.searchParams.get('name') || 'file')).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
    const dir = path.join(UPLOADS, new Date().toISOString().slice(0, 10));
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(raw), stem = raw.slice(0, raw.length - ext.length);
    let file = path.join(dir, raw);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stem} ${i}${ext}`);
    const out = fs.createWriteStream(file);
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 4 * 1024 ** 3) { req.destroy(); out.destroy(); fs.rm(file, () => {}); } });
    req.pipe(out);
    out.on('finish', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ path: file })); });
    out.on('error', () => { res.writeHead(500); res.end(); });
    return;
  }
  // True Overview: finished videos from ~/Desktop/Chad Videos (token-checked, Range for seeking).
  if (url.pathname === '/tov/video') {
    if (url.searchParams.get('token') !== TOKEN) { res.writeHead(403); return res.end(); }
    return TOV.serveVideo(req, res, url.searchParams.get('f'));
  }
  if (url.pathname === '/api/ping') { res.writeHead(200); return res.end('claude-hub'); }
  if (url.pathname === '/') {
    return fs.readFile(path.join(PUBLIC, 'index.html'), 'utf8', (err, html) => {
      if (err) { res.writeHead(500); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(html.replace('__HUB_TOKEN__', TOKEN));
    });
  }
  if (VENDOR[url.pathname]) return sendFile(res, path.join(ROOT, 'node_modules', VENDOR[url.pathname]));
  const file = path.normalize(path.join(PUBLIC, url.pathname));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  sendFile(res, file);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const origin = req.headers.origin || '';
  const okOrigin = [...ALLOWED_HOSTS].some((h) => origin === `http://${h}`);
  if (!ALLOWED_HOSTS.has(req.headers.host) || !okOrigin || url.searchParams.get('token') !== TOKEN) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
}
const reply = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

wss.on('connection', (ws) => {
  reply(ws, {
    t: 'hello', projects, history, home: HOME, account: accountInfo(),
    // Only the tail: tabs run Claude's fullscreen view, which repaints on the resize the page sends
    // after writing this, so older output only made reloads slow (about 20 MB with many tabs).
    sessions: [...sessions.values()].map((s) => ({ ...meta(s), buf: s.buf.slice(-300_000), events: s.events })),
  });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const s = m.sid && sessions.get(m.sid);
    switch (m.t) {
      case 'in':
        if (s && !s.exited) {
          s.pty.write(m.data);
          // Esc interrupts a turn without firing Stop; settle the status if nothing else happens.
          if (m.data === '\x1b' && s.status === 'working') {
            const mark = s.lastActivity;
            setTimeout(() => {
              if (s.lastActivity === mark && s.status === 'working') {
                s.status = 'idle';
                s.agents[0].status = 'idle';
                s.agents[0].current = null;
                pushMeta(s);
              }
            }, 2000);
          }
        }
        break;
      case 'resize':
        if (s && !s.exited && m.cols > 0 && m.rows > 0) { try { s.pty.resize(m.cols, m.rows); } catch {} }
        break;
      case 'newSession': {
        const ns = startSession(m.projectId, m);
        if (ns) reply(ws, { t: 'focus', sid: ns.id });
        break;
      }
      case 'closeSession': closeSession(m.sid); break;
      case 'setAccount': {
        const r = setAccount(String(m.id || ''), m.projectId);
        reply(ws, { t: 'accountResult', ...r });
        if (r.sid) reply(ws, { t: 'focus', sid: r.sid });
        break;
      }
      case 'accounts': reply(ws, { t: 'account', ...accountInfo() }); break;
      case 'rename':
        if (s) { s.title = trim(m.title, 60) || s.title; s.customTitle = true; remember(s); pushMeta(s); }
        break;
      case 'summarize': if (s) scheduleSummary(s, true); break;
      case 'moveSession': {
        if (!s) break;
        let target = projects.find((p) => p.id === m.projectId);
        if (!target && m.newName) {
          target = { id: crypto.randomUUID().slice(0, 8), name: trim(m.newName, 40), path: s.cwd, color: PALETTE[projects.length % PALETTE.length] };
          projects.push(target);
          broadcast({ t: 'projects', projects });
        }
        if (!target || target.id === s.projectId) break;
        s.projectId = target.id;
        save();
        remember(s);
        broadcast({ t: 'session', s: meta(s) });
        reply(ws, { t: 'moved', sid: s.id, projectId: target.id });
        break;
      }
      case 'addProject': {
        const r = addProject(m.path);
        reply(ws, { t: 'addProject', ...r });
        if (r.project) broadcast({ t: 'projects', projects });
        break;
      }
      case 'updateProject': {
        const p = projects.find((x) => x.id === m.id);
        if (p) {
          if (m.name) p.name = trim(m.name, 40);
          if (m.color) p.color = m.color;
          save();
          broadcast({ t: 'projects', projects });
        }
        break;
      }
      case 'removeProject':
        for (const x of [...sessions.values()]) if (x.projectId === m.id) closeSession(x.id);
        projects = projects.filter((p) => p.id !== m.id);
        save();
        broadcast({ t: 'projects', projects });
        break;
      case 'forget':
        history = history.filter((h) => h.claudeId !== m.claudeId);
        save();
        broadcast({ t: 'history', history });
        break;
      case 'reveal': {
        const p = projects.find((x) => x.id === m.id);
        if (p) spawn('open', [p.path], { stdio: 'ignore' }).on('error', () => {});
        break;
      }
      case 'suggest': reply(ws, { t: 'suggest', items: suggestions() }); break;
      case 'ls': reply(ws, { t: 'ls', ...listDirs(m.path) }); break;
      case 'tov': TOV.snapshot(m.fresh).then((snap) => reply(ws, { t: 'tov', ...snap })); break;
      case 'tovStart': reply(ws, { t: 'tovStart', id: m.id, ...TOV.startApp(m.id) }); break;
      case 'tovReveal': TOV.revealVideo(m.f); break;
      case 'monitor': monitorSnapshot(m.fresh).then((snap) => reply(ws, { t: 'monitor', ...snap })); break;
      case 'monitorAct': monitorAct(m).then((r) => {
        reply(ws, { t: 'monitorAct', ...r });
        monitorSnapshot(true).then((snap) => broadcast({ t: 'monitor', ...snap }));
      }); break;
    }
  });
});

// Open tabs are saved on shutdown and reopened (with claude --resume) on the next start,
// keeping their ids so the window comes back on the same project, tab and brain.
const OPEN_FILE = path.join(DATA, 'open-sessions.json');
function saveOpen() {
  const open = [...sessions.values()].filter((s) => !s.exited).map((s) => ({
    id: s.id, projectId: s.projectId, cwd: s.cwd, claudeId: s.claudeId, title: s.title, customTitle: s.customTitle,
    summary: s.summary, events: s.events, agents: s.agents, bgSeen: [...s.bgSeen], bg: [...s.bg],
    stats: { tools: s.stats.tools, prompts: s.stats.prompts, errors: s.stats.errors, files: [...s.stats.files] },
  }));
  const tmp = `${OPEN_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(open));
  fs.renameSync(tmp, OPEN_FILE);
}

function hasTranscript(claudeId) {
  const root = path.join(HOME, '.claude', 'projects');
  try { return fs.readdirSync(root).some((d) => fs.existsSync(path.join(root, d, `${claudeId}.jsonl`))); } catch { return false; }
}
function transcriptOf(claudeId) {
  const root = path.join(HOME, '.claude', 'projects');
  try {
    for (const d of fs.readdirSync(root)) { const f = path.join(root, d, `${claudeId}.jsonl`); if (fs.existsSync(f)) return f; }
  } catch {}
  return null;
}
// The newest conversation in a chain: when a tab's work moved into a background agent, the old
// transcript ends with a "continued-in" record naming it.
function latestConversation(claudeId) {
  let id = claudeId;
  for (let i = 0; i < 10; i++) {
    const f = transcriptOf(id);
    const next = f && (tailOf(f, 65536).match(/"continuedInSessionId":"([\w-]+)"/g) || []).pop()?.slice(24, -1);
    if (!next || next === id || !hasTranscript(next)) break;
    id = next;
  }
  return id;
}
function restoreOpen() {
  const open = readJSON('open-sessions.json', []);
  const linked = readJSON('hub-live.json', {}).sessions || {}; // conversations each tab followed last run
  for (const r of Array.isArray(open) ? open : []) {
    if (!projects.find((p) => p.id === r.projectId)) continue;
    const resume = r.claudeId && /^[\w-]+$/.test(r.claudeId) && hasTranscript(r.claudeId) ? latestConversation(r.claudeId) : null;
    const s = startSession(r.projectId, { id: r.id, resume, restore: r });
    if (s) for (const [cid, sid] of Object.entries(linked)) if (sid === r.id && cid !== s.claudeId && cid !== r.claudeId && /^[\w-]+$/.test(cid)) s.bg.add(cid);
  }
}

function shutdown() {
  try { saveOpen(); } catch (err) { console.error('could not save open sessions', err); }
  for (const s of sessions.values()) { remember(s); if (!s.exited) { try { s.pty.kill('SIGHUP'); } catch {} } }
  clearTimeout(saveTimer);
  fs.writeFileSync(path.join(DATA, 'projects.json'), JSON.stringify(projects, null, 2));
  fs.writeFileSync(path.join(DATA, 'history.json'), JSON.stringify(history.slice(-300), null, 2));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '127.0.0.1', () => {
  restoreOpen();
  writeLive();
  // Saved every few seconds too, so the tabs come back even if the hub is stopped without warning.
  setInterval(() => { try { saveOpen(); } catch (err) { console.error('could not save open sessions', err); } }, 10000).unref();
  console.log(`Claudeface running at http://127.0.0.1:${PORT}  (claude: ${CLAUDE_BIN})`);
});
