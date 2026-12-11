// True Overview: every dashboard in one place (Overview > True Overview).
// Status checks, eBay numbers (read-only from the Mini's store.db), the AI Automation Jobs list
// (from the Obsidian note the Mini keeps updated), the finished-videos gallery, and starters for
// the local apps. Nothing here changes any project's data.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const HOME = os.homedir();
const MINI = process.env.MINI_URL || 'http://localhost';
const VIDEOS_DIR = path.join(HOME, 'Desktop', 'Chad Videos');
const JOBS_NOTE = path.join(HOME, 'Obsidian Brain', 'Projects', 'Job Radar', 'AI Automation Jobs.md');
const SNURA = `${MINI}:8447/`;
const ETSY = 'http://127.0.0.1:8795/';
const NEST_ENV = path.join(HOME, 'Projects', 'the-nest', '.env');

function readEnv(file) {
  try {
    return Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
  } catch { return {}; }
}
const nest = readEnv(NEST_ENV);
const NEST = nest.NEST_URL || process.env.NEST_URL || '';
const tap = readEnv(path.join(HOME, 'tap-labels-demo', '.dev.vars'));
const TAP = process.env.TAP_URL || '';
const TAP_KEY = (tap.ADMIN_KEY || '').replace(/^["']|["']$/g, '');

// Each dashboard. url = what opens full-page; check = what the status ping hits.
// start = how to start a local app that isn't running (fixed list, nothing from the page).
const DASH = [
  { id: 'ebay', name: 'eBay Store', sub: 'Porchlight Goods · orders, profit, listings', native: true, accent: '#ffb020', where: 'Mac Mini' },
  { id: 'ebay-team', name: 'eBay Team', sub: 'Porchlight exec team: CEO, listings, market, ops · money, orders, conversion log', url: `${MINI}:8448/`, check: `${MINI}:8448/api/status`, accent: '#f5b14c', where: 'Mac Mini' },
  { id: 'snura', name: 'SNÜRA Amazon', sub: 'Pillow store: money, Vine, orders, traffic, stock', url: SNURA, check: `${SNURA}api/status`, accent: '#7dd3fc', where: 'Mac Mini' },
  { id: 'etsy', name: 'Etsy Shop', sub: 'TheGoodHouseStore: live items, views, favorites, sales', url: ETSY, check: `${ETSY}api/snapshot`, accent: '#f1641e', where: 'MacBook',
    start: { cwd: path.join(HOME, 'etsy-store'), cmd: '/usr/bin/python3', args: ['-m', 'dash.server'], log: 'data/dash/server.log' } },
  { id: 'viral', name: 'Viral Lab', sub: 'What is going viral and why', url: `${MINI}:8445/`, accent: '#338ced', where: 'Mac Mini' },
  { id: 'nest', name: 'The Nest', sub: 'Founders Club board, live copy of the TV', url: `${NEST}/?mirror`, check: `${NEST}/version.txt`, accent: '#5ee0b5', where: 'Cloudflare' },
  { id: 'nest-admin', name: 'Nest Admin & Remote', sub: 'Members, sales, TV remote, say anything', url: nest.ADMIN_KEY ? `${NEST}/admin#key=${encodeURIComponent(nest.ADMIN_KEY)}` : `${NEST}/admin`, check: `${NEST}/version.txt`, accent: '#ff7ab6', where: 'Cloudflare' },
  { id: 'taplabels', name: 'Tap Labels HQ', sub: 'NFC shelf tags: pitch, store pipeline, demo links to copy', url: TAP_KEY ? `${TAP}/hq?k=${encodeURIComponent(TAP_KEY)}` : `${TAP}/board`, check: `${TAP}/board`, accent: '#d4b47a', where: 'Cloudflare' },
  { id: 'chad', name: 'Chad Studio', sub: 'Video generation: prompt to finished video', url: 'http://127.0.0.1:4790/', accent: '#ff5a1f', where: 'MacBook',
    start: { cwd: path.join(HOME, 'Projects/chad-studio/app'), cmd: 'node', args: ['server.js'], log: 'cache/server.log' } },
  { id: 'videos', name: 'Videos', sub: 'Every finished video, newest first', native: true, accent: '#f5d547', where: 'Desktop › Chad Videos' },
  { id: 'voice', name: 'Voice Changer', sub: 'Your voice into any voice, and voice clones', url: 'http://127.0.0.1:7865/', check: 'http://127.0.0.1:7865/api/status', accent: '#a78bfa', where: 'MacBook',
    start: { cwd: path.join(HOME, 'Projects/voice-changer'), cmd: './.venv/bin/python', args: ['-W', 'ignore', 'server.py'], log: '/tmp/voice-changer.log', env: { HF_HUB_DISABLE_TELEMETRY: '1' } } },
  { id: 'canva', name: 'Canvaface', sub: 'Your own Canva with a chat', url: 'http://127.0.0.1:4791/', check: 'http://127.0.0.1:4791/api/ping', accent: '#22d3ee', where: 'MacBook',
    start: { cwd: path.join(HOME, 'canvaface'), cmd: 'node', args: ['server.js'], log: 'data/server.log', env: { CANVAFACE_PORT: '4791' } } },
  { id: 'jobs', name: 'AI Automation Jobs', sub: 'Job Radar finds, twice a day', native: true, accent: '#34d399', where: 'Mac Mini' },
  { id: 'machines', name: 'Machines & Jobs', sub: 'Mac Mini health and everything running', native: true, accent: '#94a3b8', where: 'Both Macs' },
  { id: 'seo', name: 'SEO Engine', sub: 'Find threads, draft replies, approve', url: `${MINI}:8446/`, accent: '#f472b6', where: 'Mac Mini' },
  { id: 'ae', name: 'Animated Estate', sub: 'Agent outreach machine and kill switch', url: `${MINI}:8444/`, accent: '#60a5fa', where: 'Mac Mini' },
  { id: 'courtside', name: 'Courtside', sub: 'Live sports trading from the stands', url: `${MINI}:8443/`, accent: '#fb923c', where: 'Mac Mini' },
  { id: 'brief', name: 'Morning Brief', sub: 'World news globe, fact-checked daily', url: 'http://127.0.0.1:4890/dashboard/', check: 'http://127.0.0.1:4890/api/ping', accent: '#38bdf8', where: 'MacBook',
    start: { cwd: path.join(HOME, 'morning-brief'), cmd: '/bin/zsh', args: ['-c', 'git pull -q --ff-only origin main 2>/dev/null; exec /usr/bin/python3 server.py'], log: '.chat-server.log' } },
  { id: 'voicestudio', name: 'VoiceStudio', sub: 'Designed voices and TTS', url: 'http://localhost:3900/', accent: '#c084fc', where: 'MacBook', start: { app: 'VoiceStudio' } },
];

// ---- status pings ----
let status = {}, statusAt = 0, statusBusy = null;
async function ping(url) {
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    try { await r.body?.cancel(); } catch {}
    return r.status > 0 && r.status < 500;
  } catch { return false; }
}
function checkAll(fresh) {
  if (!fresh && Date.now() - statusAt < 30_000) return Promise.resolve(status);
  if (statusBusy) return statusBusy;
  statusBusy = Promise.all(DASH.filter((d) => d.url).map(async (d) => [d.id, await ping(d.check || d.url)]))
    .then((pairs) => { status = Object.fromEntries(pairs); statusAt = Date.now(); statusBusy = null; return status; });
  return statusBusy;
}

// ---- eBay (read-only query over ssh) ----
const EBAY_PY = String.raw`
import json, sqlite3, time
db = sqlite3.connect('file:' + __import__('os').path.expanduser('~/ebay-autostore/data/store.db') + '?mode=ro', uri=True)
db.row_factory = sqlite3.Row
q = lambda s, *a: [dict(r) for r in db.execute(s, a)]
now = time.time(); day = 86400
cfg = json.load(open(__import__('os').path.expanduser('~/ebay-autostore/config.json')))
out = {
  'by_status': {r['status']: r['n'] for r in q("select status, count(*) n from products group by status")},
  'orders': q("select o.order_id, o.status, o.sale, o.cost, o.profit, o.created_at, o.tracking, p.title from orders o left join products p on p.sku = substr(o.sku, 1, 13) or p.sku = o.sku order by o.created_at desc limit 40"),
  'totals': q("select count(*) n, coalesce(sum(sale),0) sales, coalesce(sum(profit),0) profit from orders")[0],
  'week': q("select count(*) n, coalesce(sum(sale),0) sales, coalesce(sum(profit),0) profit from orders where created_at > ?", now - 7*day)[0],
  'month': q("select count(*) n, coalesce(sum(sale),0) sales, coalesce(sum(profit),0) profit from orders where created_at > ?", now - 30*day)[0],
  'per_day': q("select date(created_at, 'unixepoch', 'localtime') d, count(*) n, sum(sale) sales, sum(profit) profit from orders where created_at > ? group by d order by d", now - 30*day),
  'order_status': {r['status']: r['n'] for r in q("select status, count(*) n from orders group by status")},
  'listed_week': q("select count(*) n from products where live_at > ?", now - 7*day)[0]['n'],
  'top': q("select title, price, cost, sales, views from products where status='live' order by sales desc, views desc limit 8"),
  'events': q("select ts, kind, msg from events where kind != 'messages' order by ts desc limit 25"),
  'last_tick': q("select max(ts) t from events")[0]['t'],
  'paused': cfg.get('daily_new_products', 0) == 0,
  'daily_new_products': cfg.get('daily_new_products'),
  'prune_paused_until': cfg.get('prune_paused_until'),
}
print(json.dumps(out, default=str))
`;
let ebay = null, ebayAt = 0, ebayBusy = null;
function getEbay(fresh) {
  if (!fresh && ebay && Date.now() - ebayAt < 120_000) return Promise.resolve(ebay);
  if (ebayBusy) return ebayBusy;
  ebayBusy = new Promise((resolve) => {
    const child = execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', 'mini', '/usr/bin/python3', '-'],
      { timeout: 25_000, maxBuffer: 8 << 20 }, (err, out, errOut) => {
        try { ebay = { ...JSON.parse(out), at: Date.now() }; ebayAt = Date.now(); }
        catch { ebay = { error: (errOut || err?.message || 'no answer').trim().slice(0, 200), at: Date.now(), ...(ebay && !ebay.error ? { stale: ebay } : {}) }; }
        ebayBusy = null; resolve(ebay);
      });
    child.stdin.end(EBAY_PY);
  });
  return ebayBusy;
}

// ---- Viral Lab numbers ----
let viral = null, viralAt = 0;
async function getViral() {
  if (viral && Date.now() - viralAt < 120_000) return viral;
  try {
    const [s, l] = await Promise.all([
      fetch(`${MINI}:8445/api/state`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()),
      fetch(`${MINI}:8445/api/live`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => ({})),
    ]);
    viral = { totals: s.totals, formats: s.library?.formats, studied: s.library?.studied, latest: s.library?.latest, next_run: s.next_run, running: !!l.running, winners: (s.winners || []).length };
    viralAt = Date.now();
  } catch { /* keep the last good one */ }
  return viral;
}

// ---- SNÜRA numbers (its own snapshot, read-only) ----
let snura = null, snuraAt = 0;
async function getSnura() {
  if (snura && Date.now() - snuraAt < 60_000) return snura;
  try {
    const j = await fetch(`${SNURA}api/snapshot`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    snura = { balance: j.money?.total, orders: j.orders?.total, paid: j.orders?.paid?.orders, vine: j.orders?.vine?.orders, views: j.traffic?.d30?.views };
    snuraAt = Date.now();
  } catch { /* keep the last good one */ }
  return snura;
}

// ---- Etsy numbers (its own snapshot, read-only) ----
let etsy = null, etsyAt = 0;
async function getEtsy() {
  if (etsy && Date.now() - etsyAt < 60_000) return etsy;
  try {
    const j = await fetch(`${ETSY}api/snapshot`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
    const T = j.snap?.totals;
    if (T) { etsy = { live: T.live, views24: T.views_24h, favs: T.favs, sales: T.sales }; etsyAt = Date.now(); }
  } catch { /* keep the last good one */ }
  return etsy;
}

// ---- AI Automation Jobs (Obsidian note, kept fresh by brain-sync) ----
function getJobs() {
  try {
    const md = fs.readFileSync(JOBS_NOTE, 'utf8');
    const updated = (md.match(/Updated ([0-9-]+ [0-9:]+)/) || [])[1] || '';
    const last = (md.match(/Last run: ([^\n]+)/) || [])[1] || '';
    const board = (md.match(/https:\/\/claude\.ai\/artifact\/[A-Za-z0-9]+/) || [])[0] || '';
    const rows = md.split('\n').filter((l) => /^\| 20\d\d-/.test(l)).map((l) => {
      const c = l.split('|').slice(1, -1).map((x) => x.trim());
      const m = c[2].match(/^\[(.*)\]\((.*)\)$/);
      return { added: c[0], fit: Number(c[1]) || 0, title: m ? m[1] : c[2], url: m ? m[2] : '', company: c[3], where: c[4], asks: c[5] };
    });
    return { updated, last, board, rows };
  } catch (e) { return { error: 'Job list note not found', rows: [] }; }
}

// ---- Videos ----
function getVideos() {
  try {
    return fs.readdirSync(VIDEOS_DIR).filter((f) => /\.(mp4|mov|webm)$/i.test(f)).map((f) => {
      const st = fs.statSync(path.join(VIDEOS_DIR, f));
      return { name: f, size: st.size, at: st.mtimeMs };
    }).sort((a, b) => b.at - a.at).slice(0, 60);
  } catch { return []; }
}
// Serves one file from the videos folder, with Range support so the player can seek.
function serveVideo(req, res, name) {
  const file = path.join(VIDEOS_DIR, path.basename(String(name || '')));
  let st;
  try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end(); }
  const type = /\.webm$/i.test(file) ? 'video/webm' : /\.mov$/i.test(file) ? 'video/quicktime' : 'video/mp4';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': st.size });
  fs.createReadStream(file).pipe(res);
}
function revealVideo(name) {
  const file = path.join(VIDEOS_DIR, path.basename(String(name || '')));
  if (fs.existsSync(file)) execFile('open', ['-R', file]);
}

// ---- Start a local app ----
function startApp(id) {
  const d = DASH.find((x) => x.id === id);
  if (!d?.start) return { ok: false, msg: 'nothing to start' };
  const s = d.start;
  if (s.app) { execFile('open', ['-ga', s.app]); return { ok: true, msg: `Starting ${d.name}…` }; }
  const logFile = path.isAbsolute(s.log) ? s.log : path.join(s.cwd, s.log);
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); } catch {}
  const fd = fs.openSync(logFile, 'a');
  const env = { ...process.env, ...(s.env || {}) };
  for (const k of Object.keys(env)) if (/^(CLAUDE|HUB_)/.test(k)) delete env[k];
  const child = spawn(s.cmd, s.args, { cwd: s.cwd, env, detached: true, stdio: ['ignore', fd, fd] });
  child.unref();
  return { ok: true, msg: `Starting ${d.name}…` };
}

async function snapshot(fresh) {
  const [st, eb, vl, sn, et] = await Promise.all([checkAll(fresh), getEbay(fresh), getViral(), getSnura(), getEtsy()]);
  return {
    dash: DASH.map(({ start, check, ...d }) => ({ ...d, canStart: !!start, online: d.native ? true : !!st[d.id] })),
    ebay: eb, viral: vl, snura: sn, etsy: et, jobs: getJobs(), videos: getVideos(), at: Date.now(),
  };
}

module.exports = { snapshot, serveVideo, revealVideo, startApp };
