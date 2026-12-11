'use strict';
// Saves what Claude sees through Claude in Chrome — its latest screenshot, the page it is on,
// and what it is doing there — so the hub can show a live browser view. Called by emit.sh.
const fs = require('fs');
const path = require('path');

const event = process.argv[2];
let d;
try { d = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
const target = require('./hubinfo')(d.session_id);
if (!target) process.exit(0);
const { sid, token } = target;
const PREFIX = 'mcp__claude-in-chrome__';
const tool = String(d.tool_name || '');
if (!tool.startsWith(PREFIX)) process.exit(0);

const liveRoot = path.join(__dirname, '..', 'public', 'live');
const dir = path.join(liveRoot, token);
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
  // Drop folders left behind by earlier hub runs.
  for (const old of fs.readdirSync(liveRoot)) {
    if (old !== token) fs.rmSync(path.join(liveRoot, old), { recursive: true, force: true });
  }
}
const file = path.join(dir, `${sid}.json`);
let live = {};
try { live = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
live.history = live.history || [];
const now = Date.now();

const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const host = (u) => { try { const x = new URL(/^\w+:/.test(u) ? u : `https://${u}`); return x.host + (x.pathname === '/' ? '' : x.pathname); } catch { return u; } };
const xy = (c) => (Array.isArray(c) && c.length === 2 ? { x: c[0], y: c[1] } : {});

function describe(name, i = {}) {
  name = String(name || '').replace(PREFIX, '');
  if (name === 'computer') {
    const a = i.action;
    if (/click$/.test(a)) return { kind: 'click', text: a === 'right_click' ? 'Right-clicking' : a === 'double_click' ? 'Double-clicking' : 'Clicking', ...xy(i.coordinate) };
    if (a === 'left_click_drag') return { kind: 'drag', text: 'Dragging', ...xy(i.coordinate) };
    if (a === 'hover') return { kind: 'hover', text: 'Hovering', ...xy(i.coordinate) };
    if (a === 'type') return { kind: 'type', text: `Typing “${clip(i.text, 60)}”` };
    if (a === 'key') return { kind: 'key', text: `Pressing ${clip(i.text, 30)}` };
    if (a === 'scroll' || a === 'scroll_to') return { kind: 'scroll', text: `Scrolling ${i.scroll_direction || ''}`.trim(), dir: i.scroll_direction, ...xy(i.coordinate) };
    if (a === 'screenshot') return { kind: 'look', text: 'Looking at the page' };
    if (a === 'zoom') return { kind: 'look', text: 'Zooming in for a closer look' };
    if (a === 'wait') return { kind: 'wait', text: `Waiting ${i.duration || ''}s`.replace(' s', '') };
    return { kind: 'other', text: clip(String(a || 'Acting').replace(/_/g, ' '), 40) };
  }
  if (name === 'navigate') {
    const u = String(i.url || '');
    return { kind: 'nav', text: u === 'back' ? 'Going back' : u === 'forward' ? 'Going forward' : `Opening ${clip(host(u), 60)}`, url: /^(back|forward)$/.test(u) ? undefined : u };
  }
  if (name === 'find') return { kind: 'read', text: `Finding “${clip(i.query, 50)}”` };
  if (name === 'read_page' || name === 'get_page_text') return { kind: 'read', text: 'Reading the page' };
  if (name === 'form_input') return { kind: 'type', text: 'Filling in a field' };
  if (name === 'javascript_tool') return { kind: 'run', text: 'Running a script on the page' };
  if (name === 'tabs_create_mcp') return { kind: 'nav', text: 'Opening a new tab' };
  if (name === 'tabs_close_mcp') return { kind: 'nav', text: 'Closing a tab' };
  if (name === 'gif_creator') return { kind: 'other', text: 'Recording a GIF' };
  if (name === 'read_console_messages') return { kind: 'read', text: 'Checking the console' };
  if (name === 'read_network_requests') return { kind: 'read', text: 'Checking network requests' };
  if (/upload/.test(name)) return { kind: 'other', text: 'Uploading a file' };
  if (/tabs_context|list_connected|select_browser|switch_browser|shortcuts_list/.test(name)) return null;
  return { kind: 'other', text: clip(name.replace(/_/g, ' '), 40) };
}

if (event === 'PreToolUse') {
  const steps = tool === `${PREFIX}browser_batch`
    ? (d.tool_input?.actions || []).map((a) => [a.name, a.input])
    : [[tool, d.tool_input]];
  for (const [name, input] of steps) {
    const a = describe(name, input);
    if (!a) continue;
    a.at = now;
    if (a.url) live.url = a.url;
    live.action = a;
    live.history.push({ kind: a.kind, text: a.text, at: now });
  }
  live.busy = true;
} else {
  const r = d.tool_response;
  const items = Array.isArray(r) ? r : Array.isArray(r?.content) ? r.content : [];
  const text = items.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') + (typeof r === 'string' ? r : '');
  const img = items.filter((x) => x && x.type === 'image').pop();
  const data = img && (img.source?.data || img.data);
  if (data) {
    const mime = img.source?.media_type || img.mimeType || 'image/png';
    const ext = /jpe?g/.test(mime) ? 'jpg' : /webp/.test(mime) ? 'webp' : 'png';
    const name = `${sid}.${ext}`;
    const tmp = path.join(dir, `.${name}.${process.pid}`);
    fs.writeFileSync(tmp, Buffer.from(data, 'base64'));
    fs.renameSync(tmp, path.join(dir, name));
    const frames = [...text.matchAll(/coordinate frame:\s*(\d+)x(\d+)/g)];
    const f = frames.pop();
    live.shot = { file: name, v: now, at: now, frame: f ? { w: +f[1], h: +f[2] } : null };
  }
  // Which page the tab is on, from the tab list Claude in Chrome appends to results.
  const exec = text.match(/Executed on tabId:\s*(\d+)/);
  if (exec) {
    const re = new RegExp(`tabId ${exec[1]}:\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*\\("([^"]*)"\\)`);
    const m = text.match(re);
    if (m) { live.title = m[1]; live.url = m[2]; }
  }
  live.busy = false;
  if (event === 'PostToolUseFailure') live.error = { text: clip(text || d.error || 'Browser action failed', 160), at: now };
}

live.history = live.history.slice(-8);
live.updatedAt = now;
const tmp = `${file}.${process.pid}`;
fs.writeFileSync(tmp, JSON.stringify(live));
fs.renameSync(tmp, file);
