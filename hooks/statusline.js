'use strict';
// Claude Code status line for Claudeface sessions. Claude Code hands this script the
// session's live data, including the account's real plan limits (5-hour session and
// weekly); it is saved for the Claudeface usage meter and shown as a short line in Claude.
const fs = require('fs');
const path = require('path');

let d = {};
try { d = JSON.parse(fs.readFileSync(0, 'utf8')); } catch {}
const target = require('./hubinfo')(d.session_id);
const sid = target ? target.sid : '';
const token = target ? target.token : '';
const rl = d.rate_limits || null;
const cw = d.context_window || null;

if (/^[\w-]+$/.test(sid) && /^[a-f0-9]+$/.test(token)) {
  try {
    const liveRoot = path.join(__dirname, '..', 'public', 'live');
    const dir = path.join(liveRoot, token);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      for (const old of fs.readdirSync(liveRoot)) if (old !== token) fs.rmSync(path.join(liveRoot, old), { recursive: true, force: true });
    }
    const file = path.join(dir, `${sid}.limits.json`);
    const tmp = `${file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ updatedAt: Date.now(), rateLimits: rl, context: cw, cost: d.cost || null, model: d.model || null }));
    fs.renameSync(tmp, file);
    if (rl) saveAccount(dir, rl);
  } catch {}
}

// Plan limits per account, so Claudeface can show a bar for each account in use (tabs opened before a
// /login keep the old account). Claude Code doesn't say which account a session uses, but every account's
// weekly limit resets at its own fixed time of the week, so that time tells the accounts apart. A new one
// is named after the account signed in when it first shows up (a tab opened right after the login).
function saveAccount(dir, rl) {
  const wk = rl.seven_day?.resets_at;
  if (!wk) return;
  const fp = `w${Math.round((wk % 604800) / 3600)}`;
  const store = path.join(__dirname, '..', 'data', 'plan-accounts.json');
  let all = {};
  try { all = JSON.parse(fs.readFileSync(store, 'utf8')).accounts || {}; } catch {}
  const signedIn = signedInEmail();
  const prev = all[fp] || {};
  all[fp] = { email: prev.email || signedIn || 'Other account', updatedAt: Date.now(), rateLimits: rl };
  const out = { signedIn, accounts: all };
  for (const f of [store, path.join(dir, 'plan-accounts.json')]) {
    const t = `${f}.${process.pid}`;
    fs.writeFileSync(t, JSON.stringify(out));
    fs.renameSync(t, f);
  }
}
function signedInEmail() {
  const cfg = process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(require('os').homedir(), '.claude.json');
  try { return JSON.parse(fs.readFileSync(cfg, 'utf8')).oauthAccount?.emailAddress || ''; } catch { return ''; }
}

const parts = [];
if (rl?.five_hour) parts.push(`session ${Math.round(rl.five_hour.used_percentage)}%`);
if (rl?.seven_day) parts.push(`week ${Math.round(rl.seven_day.used_percentage)}%`);
if (cw && Number.isFinite(cw.used_percentage)) parts.push(`context ${Math.round(cw.used_percentage)}%`);
process.stdout.write(parts.length ? `\x1b[97m◆\x1b[0m \x1b[2m${parts.join(' · ')}\x1b[0m` : '');
