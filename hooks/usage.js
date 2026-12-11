'use strict';
// Totals a hub session's token usage from its transcript (and its subagents'), for the
// hub's usage meter. Called by emit.sh in the background.
const fs = require('fs');
const path = require('path');

const [event, transcript] = process.argv.slice(2);
const target = transcript ? require('./hubinfo')(path.basename(transcript, '.jsonl')) : null;
const sid = target ? target.sid : '';
const token = target ? target.token : '';
if (!/^[\w-]+$/.test(sid) || !/^[a-f0-9]+$/.test(token) || !transcript || !transcript.endsWith('.jsonl')) process.exit(0);

const liveRoot = path.join(__dirname, '..', 'public', 'live');
const dir = path.join(liveRoot, token);
const out = path.join(dir, `${sid}.usage.json`);
// Tool calls come quickly; recount at most every few seconds between replies.
if (event === 'PostToolUse') {
  try { if (Date.now() - fs.statSync(out).mtimeMs < 6000) process.exit(0); } catch {}
}

function tally(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const byId = new Map(); // streamed replies repeat the same message id; keep the last
  let model = '', last = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const m = d.message;
    if (d.type !== 'assistant' || !m || !m.usage) continue;
    byId.set(m.id || d.uuid, m.usage);
    last = m.usage;
    if (m.model && m.model !== '<synthetic>') model = m.model;
  }
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: byId.size, model };
  for (const u of byId.values()) {
    t.input += u.input_tokens || 0;
    t.output += u.output_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0;
    t.cacheWrite += u.cache_creation_input_tokens || 0;
  }
  t.context = last ? (last.input_tokens || 0) + (last.cache_read_input_tokens || 0) + (last.cache_creation_input_tokens || 0) + (last.output_tokens || 0) : 0;
  return t;
}

const main = tally(transcript);
if (!main) process.exit(0);
const agents = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, count: 0 };
const subDir = path.join(path.dirname(transcript), path.basename(transcript, '.jsonl'), 'subagents');
try {
  for (const f of fs.readdirSync(subDir)) {
    if (!f.endsWith('.jsonl')) continue;
    const t = tally(path.join(subDir, f));
    if (!t || !t.turns) continue;
    agents.count++;
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) agents[k] += t[k];
  }
} catch {}

const contextLimit = /\[1m\]/.test(main.model) || main.context > 200000 ? 1000000 : 200000;
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(liveRoot)) {
    if (old !== token) fs.rmSync(path.join(liveRoot, old), { recursive: true, force: true });
  }
}
const tmp = `${out}.${process.pid}`;
fs.writeFileSync(tmp, JSON.stringify({ updatedAt: Date.now(), model: main.model, context: main.context, contextLimit, main, agents }));
fs.renameSync(tmp, out);
