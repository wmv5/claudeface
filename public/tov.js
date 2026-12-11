// True Overview (Overview > True Overview): every dashboard as a glass square, 4 to a row, each
// with a live mini version. Click one and it fills the page; the chips on top hop between them.
// It keeps its own DOM (built once), because app.js redraws the Overview on every session event and
// that would reload every embedded dashboard. Data comes from tov.js on the server ('tov').
/* global state, send, esc, ago, toast, render, miniHTML, machineHTML */
const TOV = (() => {
  const KEY = 'hub.tov';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  const T = { tab: saved.tab || 'overview', open: saved.open || null, data: null, root: null, polled: 0, nativeSig: {} };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ tab: T.tab, open: T.open })); } catch {} };

  const money = (n) => `$${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  const money2 = (n) => `$${Number(n || 0).toFixed(2)}`;
  const dash = (id) => T.data?.dash.find((d) => d.id === id);

  // ---------- tab switch (shown on both Overview tabs) ----------
  function switchHTML() {
    return `<div class="tov-switch">
      <button data-act="ovtab" data-v="overview" class="${T.tab === 'overview' ? 'on' : ''}">Overview</button>
      <button data-act="ovtab" data-v="true" class="${T.tab === 'true' ? 'on' : ''}">True Overview</button>
    </div>`;
  }

  // ---------- skeleton, built once ----------
  function build() {
    const root = document.createElement('div');
    root.className = 'tov';
    root.innerHTML = `<div class="tov-aurora"><i></i><i></i><i></i></div>
      <div class="tov-top">${switchHTML()}<span class="tov-meta"></span></div>
      <div class="tov-head"><h1>True Overview</h1><p>Every dashboard, live. Click a square to open it here.</p></div>
      <div class="tov-grid"></div>
      <div class="tov-full" hidden>
        <div class="tov-bar">
          <button class="tov-back" data-act="tov-close">← All dashboards</button>
          <div class="tov-chips"></div>
          <div class="tov-tools"></div>
        </div>
        <div class="tov-panel"></div>
      </div>`;
    T.root = root;
    new ResizeObserver(() => { fit(); place(); }).observe(root);
    return root;
  }

  // One square per dashboard. Its preview is either a scaled live iframe or a native mini panel.
  function ensureTiles() {
    const grid = T.root.querySelector('.tov-grid');
    for (const d of T.data.dash) {
      let tile = grid.querySelector(`[data-tile="${d.id}"]`);
      if (!tile) {
        tile = document.createElement('div');
        tile.className = 'tov-tile glass';
        tile.dataset.tile = d.id;
        tile.dataset.act = 'tov-open';
        tile.dataset.id = d.id;
        tile.style.setProperty('--acc', d.accent);
        tile.innerHTML = `<div class="tov-prev"></div>
          <div class="tov-info"><div class="tov-name"><i class="tov-dot"></i><b>${esc(d.name)}</b><span class="tov-where">${esc(d.where)}</span></div>
          <div class="tov-sub">${esc(d.sub)}</div><div class="tov-stats"></div></div>`;
        grid.appendChild(tile);
      }
      const prev = tile.querySelector('.tov-prev');
      tile.classList.toggle('off', !d.online);
      if (d.native) {
        // Only redraw when it changed (redrawing reloads the video thumbnails).
        const html = miniNative(d.id);
        if (prev.dataset.html !== html) { prev.innerHTML = html; prev.dataset.html = html; }
      }
      else if (d.online) {
        if (!prev.querySelector('iframe')) {
          prev.innerHTML = '';
          const f = document.createElement('iframe');
          f.src = d.url; f.loading = 'lazy'; f.dataset.for = d.id;
          f.setAttribute('allow', 'autoplay; microphone; clipboard-read; clipboard-write; fullscreen');
          prev.appendChild(f);
          const veil = document.createElement('div'); veil.className = 'tov-veil'; prev.appendChild(veil);
        }
      } else if (!prev.querySelector('.tov-offline')) {
        prev.innerHTML = `<div class="tov-offline"><b>Not running</b>${d.canStart
          ? `<button class="tov-btn" data-act="tov-start" data-id="${d.id}">Start it</button>` : '<span>Can\'t reach it right now</span>'}</div>`;
      }
      tile.querySelector('.tov-stats').innerHTML = statsFor(d);
    }
    fit();
  }

  // Scale each preview iframe (a 1440×900 page) down to its square.
  function fit() {
    if (!T.root) return;
    for (const prev of T.root.querySelectorAll('.tov-prev')) {
      const f = prev.querySelector('iframe');
      if (f && !f.classList.contains('full')) f.style.setProperty('--s', prev.clientWidth / 1440);
    }
  }

  // The open dashboard's iframe stays where it is and is pinned over the page (moving an iframe reloads it).
  function place() {
    if (!T.root) return;
    for (const f of T.root.querySelectorAll('iframe.full')) f.classList.remove('full');
    const d = T.open && dash(T.open);
    if (!d || d.native || !d.online) return;
    const f = T.root.querySelector(`iframe[data-for="${d.id}"]`);
    const panel = T.root.querySelector('.tov-panel');
    if (!f || !panel) return;
    const r = panel.getBoundingClientRect();
    f.classList.add('full');
    Object.assign(f.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
  }

  // ---------- the little numbers under each square ----------
  function statsFor(d) {
    const s = (n, l) => `<span><b>${n}</b>${l}</span>`;
    if (d.id === 'ebay') {
      const e = T.data.ebay;
      if (!e || e.error) return s('…', 'loading store');
      return s(money(e.totals.profit), 'profit') + s(e.totals.n, 'orders') + s(e.by_status.live || 0, 'live');
    }
    if (d.id === 'viral') {
      const v = T.data.viral;
      return v ? s(v.totals?.reels ?? '–', 'reels') + s(v.formats ?? '–', 'formats') + s(v.running ? 'Live' : 'Idle', 'session') : '';
    }
    if (d.id === 'snura') {
      const n = T.data.snura;
      if (!n || !d.online) return s(d.canStart ? 'Off' : 'Down', '');
      const bal = n.balance == null ? '–' : (n.balance < 0 ? '−' : '') + '$' + Math.abs(n.balance).toFixed(2);
      return s(bal, 'balance') + s(`${n.paid ?? 0}+${n.vine ?? 0}`, 'paid+Vine') + s(n.views ?? '–', 'views 30d');
    }
    if (d.id === 'etsy') {
      const n = T.data.etsy;
      if (!n || !d.online) return s(d.canStart ? 'Off' : 'Down', '');
      return s(n.live ?? '–', 'live') + s(n.views24 ?? '–', 'views 24h') + s(n.sales ?? '–', 'sales');
    }
    if (d.id === 'jobs') { const j = T.data.jobs; return s(j.rows.length, 'jobs') + s(j.rows[0]?.added?.slice(5) || '–', 'newest'); }
    if (d.id === 'videos') return s(T.data.videos.length, 'videos') + s(T.data.videos[0] ? ago(T.data.videos[0].at) : '–', 'latest');
    if (d.id === 'machines') {
      const m = state.mini;
      return m ? s(`${m.ok}/${m.total}`, 'checks ok') + s(m.overall === 'ok' ? 'Good' : m.overall === 'warn' ? 'Look' : 'Broken', 'Mini') : '';
    }
    return d.online ? s('Live', '') : s(d.canStart ? 'Off' : 'Down', '');
  }

  // ---------- native mini panels ----------
  function miniNative(id) {
    if (id === 'ebay') {
      const e = T.data.ebay;
      if (!e || e.error) return `<div class="mn mn-load">${e?.error ? `Can't reach the store: ${esc(e.error)}` : 'Loading the store…'}</div>`;
      const days = e.per_day || [];
      const max = Math.max(1, ...days.map((x) => x.profit));
      return `<div class="mn mn-ebay">
        <div class="mn-big">${money(e.totals.profit)}<span>profit so far</span></div>
        <div class="mn-row"><span><b>${money(e.week.profit)}</b> this week</span><span><b>${e.week.n}</b> orders</span><span><b>${e.by_status.live || 0}</b> live</span></div>
        <div class="mn-bars">${days.map((x) => `<i style="height:${Math.max(6, (x.profit / max) * 100)}%"></i>`).join('')}</div>
        ${e.paused ? '<div class="mn-pill">New products paused</div>' : ''}
      </div>`;
    }
    if (id === 'jobs') {
      return `<div class="mn mn-list">${T.data.jobs.rows.slice(0, 4).map((j) =>
        `<div><em>${j.fit}</em><b>${esc(j.title)}</b><span>${esc(j.company)}</span></div>`).join('') || '<div>No jobs yet</div>'}</div>`;
    }
    if (id === 'videos') {
      return `<div class="mn mn-vids">${T.data.videos.slice(0, 6).map((v) =>
        `<video muted preload="metadata" src="/tov/video?f=${encodeURIComponent(v.name)}&token=${window.HUB_TOKEN}#t=1"></video>`).join('')}</div>`;
    }
    if (id === 'machines') {
      const m = state.mini, d = state.mon.data;
      const runs = (x) => ((x && !x.error && x.jobs) || []).filter((j) => j.running).length;
      const bad = (m?.problems || []).filter((p) => p.level === 'fail').length;
      return `<div class="mn mn-mach">
        <div class="mn-big ${m?.overall === 'ok' ? 'ok' : bad ? 'bad' : 'warn'}">${m ? (m.overall === 'ok' ? 'All good' : bad ? `${bad} broken` : 'A few things to check') : '…'}<span>Mac Mini health</span></div>
        <div class="mn-row"><span><b>${d ? runs(d.mini) : '…'}</b> running on the Mini</span><span><b>${d ? runs(d.macbook) : '…'}</b> on the MacBook</span><span><b>${state.sessions.size}</b> Claudeface tabs</span></div>
      </div>`;
    }
    return '';
  }

  // ---------- native full panels ----------
  function fullNative(id) {
    if (id === 'ebay') return ebayFull();
    if (id === 'jobs') return jobsFull();
    if (id === 'videos') return videosFull();
    if (id === 'machines') return `<div class="tf tf-mach">${miniHTML()}${machineHTML('mini', 'Mac Mini', state.mon.data?.mini)}${machineHTML('macbook', 'This MacBook', state.mon.data?.macbook)}</div>`;
    return '';
  }

  function ebayFull() {
    const e0 = T.data.ebay;
    const e = e0 && !e0.error ? e0 : e0?.stale;
    if (!e) return `<div class="tf"><p class="tf-empty">${e0?.error ? `Can't reach the store on the Mini: ${esc(e0.error)}` : 'Loading the store…'}</p></div>`;
    const days = e.per_day || [];
    const max = Math.max(1, ...days.map((x) => x.sales));
    const kpi = (n, l, sub = '') => `<div class="tf-kpi glass"><b>${n}</b><span>${l}</span>${sub ? `<em>${sub}</em>` : ''}</div>`;
    const st = e.by_status;
    const ORD = { ordered: 'Bought from supplier', label: 'Label made', shipped: 'Shipped', delivered: 'Delivered', new: 'New, needs you' };
    return `<div class="tf tf-ebay">
      <div class="tf-title"><h2>Porchlight Goods</h2>
        <span class="tf-pill ${e.paused ? 'warn' : 'ok'}">${e.paused ? 'New products paused · orders still handled' : 'Adding new products'}</span>
        <span class="tf-muted">last activity ${e.last_tick ? ago(e.last_tick * 1000) : '–'}${e0.error ? ' · showing last good numbers' : ''}</span></div>
      <div class="tf-kpis">
        ${kpi(money2(e.totals.profit), 'Profit so far', `${money2(e.totals.sales)} in sales`)}
        ${kpi(money2(e.week.profit), 'Profit, last 7 days', `${e.week.n} order${e.week.n === 1 ? '' : 's'}`)}
        ${kpi(money2(e.month.profit), 'Profit, last 30 days', `${e.month.n} orders`)}
        ${kpi(e.totals.n, 'Orders', Object.entries(e.order_status).map(([k, v]) => `${v} ${k}`).join(' · '))}
        ${kpi(st.live || 0, 'Live listings', `${e.listed_week} listed this week`)}
        ${kpi(st.ready || 0, 'Ready to list', `${st.held || 0} held · ${st.needs_photos || 0} need photos`)}
      </div>
      <div class="tf-cols">
        <div class="tf-card glass"><h3>Sales per day <span>last 30 days</span></h3>
          <div class="tf-chart">${days.map((x) => `<div class="tf-col" title="${esc(x.d)}: ${x.n} order(s), ${money2(x.sales)} sales, ${money2(x.profit)} profit">
            <i style="height:${(x.sales / max) * 100}%"><u style="height:${(x.profit / Math.max(0.01, x.sales)) * 100}%"></u></i><span>${esc(x.d.slice(8))}</span></div>`).join('') || '<p class="tf-empty">No sales yet</p>'}</div>
          <div class="tf-legend"><span><i class="lg-sale"></i>Sales</span><span><i class="lg-profit"></i>Profit</span></div></div>
        <div class="tf-card glass"><h3>Listings</h3>
          ${Object.entries(st).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="tf-bar"><span>${esc(k.replace('_', ' '))}</span><i style="width:${(v / Math.max(...Object.values(st))) * 100}%"></i><b>${v}</b></div>`).join('')}</div>
      </div>
      <div class="tf-card glass"><h3>Orders <span>newest first</span></h3>
        <table class="tf-table"><thead><tr><th>When</th><th>Item</th><th>Status</th><th>Sale</th><th>Cost</th><th>Profit</th></tr></thead><tbody>
        ${e.orders.map((o) => `<tr><td>${new Date(o.created_at * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td>
          <td class="tf-item">${esc(o.title || o.order_id)}</td><td><span class="tf-st st-${esc(o.status)}">${esc(ORD[o.status] || o.status)}</span></td>
          <td>${money2(o.sale)}</td><td>${money2(o.cost)}</td><td class="tf-pos">${money2(o.profit)}</td></tr>`).join('')}
        </tbody></table></div>
      <div class="tf-cols">
        <div class="tf-card glass"><h3>Best sellers <span>live now</span></h3>
          ${e.top.map((p) => `<div class="tf-line"><b>${esc(p.title)}</b><span>${p.sales} sold · ${money2(p.price)} · ${money2(p.price - p.cost)} before fees</span></div>`).join('')}</div>
        <div class="tf-card glass"><h3>What the store did</h3>
          ${e.events.slice(0, 14).map((x) => `<div class="tf-line"><b>${esc(x.msg)}</b><span>${esc(x.kind)} · ${ago(x.ts * 1000)}</span></div>`).join('')}</div>
      </div>
    </div>`;
  }

  function jobsFull() {
    const j = T.data.jobs;
    return `<div class="tf tf-jobs">
      <div class="tf-title"><h2>AI Automation Jobs</h2><span class="tf-muted">Job Radar on the Mini, 7:00 and 15:00 · updated ${esc(j.updated || '–')} · ${esc(j.last)}</span>
        ${j.board ? `<a class="tov-btn" href="${esc(j.board)}" target="_blank">Job board ↗</a>` : ''}</div>
      <div class="tf-jobgrid">${j.rows.map((r) => `<a class="tf-job glass" href="${esc(r.url)}" target="_blank">
        <div class="tf-fit f${Math.min(9, r.fit)}">${r.fit}<span>fit</span></div>
        <div><b>${esc(r.title)}</b><span>${esc(r.company)} · ${esc(r.where)}</span><p>${esc(r.asks)}</p><em>found ${esc(r.added)}</em></div></a>`).join('') || '<p class="tf-empty">No jobs yet</p>'}</div>
    </div>`;
  }

  function videosFull() {
    const v = T.data.videos;
    return `<div class="tf tf-videos">
      <div class="tf-title"><h2>Videos</h2><span class="tf-muted">${v.length} finished videos in Desktop › Chad Videos</span></div>
      <div class="tf-vidgrid">${v.map((x) => `<div class="tf-vid glass">
        <video controls preload="metadata" src="/tov/video?f=${encodeURIComponent(x.name)}&token=${window.HUB_TOKEN}#t=1"></video>
        <div class="tf-vidinfo"><b>${esc(x.name.replace(/\.(mp4|mov|webm)$/i, ''))}</b><span>${ago(x.at)} · ${(x.size / 1e6).toFixed(1)} MB</span>
          <button class="tov-btn small" data-act="tov-reveal" data-v="${esc(x.name)}">Show in Finder</button></div></div>`).join('')}</div>
    </div>`;
  }

  // ---------- full view ----------
  function drawFull() {
    const full = T.root.querySelector('.tov-full');
    const grid = T.root.querySelector('.tov-grid'), head = T.root.querySelector('.tov-head');
    const d = T.open && dash(T.open);
    full.hidden = !d; grid.classList.toggle('away', !!d); head.hidden = !!d;
    T.root.classList.toggle('is-full', !!d);
    if (!d) { place(); return; }
    full.style.setProperty('--acc', d.accent);
    full.querySelector('.tov-chips').innerHTML = T.data.dash.map((x) =>
      `<button class="tov-chip${x.id === d.id ? ' on' : ''}${x.online ? '' : ' off'}" style="--acc:${x.accent}" data-act="tov-open" data-id="${x.id}"><i></i>${esc(x.name)}</button>`).join('');
    full.querySelector('.tov-tools').innerHTML = d.native
      ? `<button class="tov-btn" data-act="tov-refresh">Refresh</button>`
      : `<button class="tov-btn" data-act="tov-reload" data-id="${d.id}">Reload</button><button class="tov-btn" data-act="tov-window" data-id="${d.id}">Own window ↗</button>`;
    const panel = full.querySelector('.tov-panel');
    if (d.native) {
      // Redraw only when its data changed, so a playing video or scroll position isn't reset.
      const sig = d.id + JSON.stringify(d.id === 'ebay' ? T.data.ebay?.at : d.id === 'jobs' ? T.data.jobs.updated : d.id === 'videos' ? T.data.videos.map((x) => x.name) : [state.mon.data?.at, state.mini?.checked, state.mon.pending]);
      if (panel.dataset.sig !== sig) {
        const top = panel.dataset.for === d.id ? panel.scrollTop : 0;
        panel.innerHTML = fullNative(d.id); panel.dataset.sig = sig; panel.dataset.for = d.id; panel.scrollTop = top;
      }
    } else if (!d.online) {
      panel.innerHTML = `<div class="tf"><div class="tov-offline big"><b>${esc(d.name)} isn't running</b>${d.canStart ? `<button class="tov-btn" data-act="tov-start" data-id="${d.id}">Start it</button>` : '<span>Can\'t reach it right now. It will show up here when it\'s back.</span>'}</div></div>`;
      panel.dataset.sig = ''; panel.dataset.for = '';
    } else if (panel.dataset.for) { panel.innerHTML = ''; panel.dataset.sig = ''; panel.dataset.for = ''; }
    requestAnimationFrame(place);
  }

  // ---------- public ----------
  function draw(el) {
    if (!T.root) build();
    if (el.firstElementChild !== T.root) el.replaceChildren(T.root);
    if (Date.now() - T.polled > 30_000) poll(!T.data);
    if (!T.data) {
      // An older Claudeface server (started before this was added) never answers 'tov'.
      T.asked = T.asked || Date.now();
      const old = Date.now() - T.asked > 6000;
      T.root.querySelector('.tov-grid').innerHTML = old
        ? '<p class="tov-loading">Claudeface needs one restart to turn this on: quit Claudeface and open it again. Your tabs come back.</p>'
        : '<p class="tov-loading">Checking every dashboard…</p>';
      if (!old) setTimeout(render, 6500);
      return;
    }
    T.root.querySelector('.tov-loading')?.remove();
    ensureTiles();
    drawFull();
    T.root.querySelector('.tov-meta').textContent = `updated ${ago(T.data.at)} · ${T.data.dash.filter((d) => d.online).length} of ${T.data.dash.length} up`;
  }
  function poll(fresh) { T.polled = Date.now(); send({ t: 'tov', fresh }); }
  setInterval(() => { if (T.tab === 'true' && state.view === 'overview' && !document.hidden) poll(false); }, 30_000);
  window.addEventListener('resize', () => requestAnimationFrame(place));

  function onMsg(m) {
    if (m.t === 'tov') { T.data = m; if (T.tab === 'true') render(); return true; }
    if (m.t === 'tovStart') {
      toast(esc(m.msg));
      if (m.ok) [4000, 9000, 18000, 35000].forEach((ms) => setTimeout(() => poll(true), ms));
      return true;
    }
    return false;
  }

  function click(el, act) {
    const id = el.dataset.id;
    switch (act) {
      case 'ovtab':
        T.tab = el.dataset.v; save();
        if (T.tab !== 'true') { T.root?.remove(); T.root = null; } // unload the previews while on the other tab
        render(); return true;
      case 'tov-open':
        T.open = id; save();
        if (id === 'machines') send({ t: 'monitor', fresh: true });
        if (id === 'ebay') poll(true);
        render(); return true;
      case 'tov-close': T.open = null; save(); render(); return true;
      case 'tov-start': send({ t: 'tovStart', id }); return true;
      case 'tov-refresh': poll(true); if (T.open === 'machines') send({ t: 'monitor', fresh: true }); toast('Refreshing…'); return true;
      case 'tov-reload': { const f = T.root.querySelector(`iframe[data-for="${id}"]`); if (f) f.src = f.src; return true; }
      case 'tov-window': { const d = dash(id); if (d) window.open(d.url, '_blank'); return true; }
      case 'tov-reveal': send({ t: 'tovReveal', f: el.dataset.v }); return true;
    }
    return false;
  }

  return { draw, onMsg, click, switchHTML, get tab() { return T.tab; } };
})();
