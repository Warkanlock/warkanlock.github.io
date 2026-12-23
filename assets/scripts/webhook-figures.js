/* Interactive figures for "Every webhook is a row". No dependencies.
   Each <figure class="wf" data-figure="..."> holds a still image, which is
   replaced by the live figure when this script runs. */
(() => {
  'use strict';

  const css = `
.wf{margin:36px 0}
.wf canvas,.wf svg{display:block;width:100%;touch-action:pan-y}
.wf img{width:100%}
.wf-controls{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin-top:12px;font-size:15px;line-height:1.35}
.wf-controls label{display:flex;gap:8px;align-items:center}
.wf-range{flex:1 1 260px}
.wf-range input{flex:1;min-width:120px;height:44px;margin:0;accent-color:var(--red,#B3261E);cursor:pointer}
.wf-range output{min-width:4.2em;font-variant-numeric:tabular-nums;font-weight:600}
.wf-pick{display:flex;border:1px solid var(--ink,#1A1614);border-radius:4px;overflow:hidden}
.wf-pick button{border:0;border-radius:0;background:transparent}
.wf-pick button[aria-pressed=true]{background:var(--ink,#1A1614);color:var(--paper,#FBF8F1)}
.wf button{font:inherit;font-size:15px;min-height:44px;padding:0 14px;border:1px solid var(--ink,#1A1614);border-radius:4px;background:transparent;color:var(--ink,#1A1614);cursor:pointer}
.wf .wf-pick button{border:0}
.wf button:disabled{opacity:.45;cursor:default}
.wf button:focus-visible,.wf input:focus-visible{outline:3px solid var(--blue,#1D4A8A);outline-offset:2px}
.wf-legend{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:10px;font-size:14px;line-height:1.4;color:var(--ink-2,#3F3A34)}
.wf-legend span{display:inline-flex;align-items:center;gap:7px}
.wf-legend svg{width:16px;height:16px;flex:none}
.wf-say{margin:12px 0 0;font-size:16px;line-height:1.5;min-height:3em}
.wf figcaption{margin-top:8px;font-size:14px;line-height:1.45;color:var(--muted,#78716C)}
@media(max-width:520px){.wf-pick{width:100%}.wf-pick button{flex:1;padding:0 6px}.wf-say{min-height:4.5em}}`;

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = getComputedStyle(document.documentElement);
  const color = (name, fallback) => root.getPropertyValue('--' + name).trim() || fallback;
  const C = {
    paper: color('paper', '#FBF8F1'), paper2: color('paper-2', '#F3EDDF'), paper3: color('paper-3', '#E8DFCB'),
    ink: color('ink', '#1A1614'), ink2: color('ink-2', '#3F3A34'), rule: color('rule', '#D6CDB8'),
    red: color('red', '#B3261E'), blue: color('blue', '#1D4A8A'), green: color('green', '#2E6B3E'),
    amber: color('amber', '#8B5A0B'),
  };
  const FONT = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const k in attrs) k.startsWith('on') ? n.addEventListener(k.slice(2), attrs[k]) : n.setAttribute(k, attrs[k]);
    n.append(...kids);
    return n;
  };
  const mount = (fig, ...nodes) => {
    fig.querySelector('img')?.remove();
    fig.prepend(...nodes);
  };
  // Calls step(dt) on every frame, but only while the figure is on screen.
  const animate = (node, step) => {
    let last = 0, seen = false, id = 0;
    const frame = t => {
      id = requestAnimationFrame(frame);
      const dt = last ? Math.min(50, t - last) : 16;
      last = t;
      step(dt);
    };
    new IntersectionObserver(e => {
      const now = e[e.length - 1].isIntersecting;
      if (now === seen) return;
      seen = now;
      if (seen) { last = 0; id = requestAnimationFrame(frame); } else cancelAnimationFrame(id);
    }).observe(node);
  };
  const canvas = (label, heightFor, draw) => {
    const c = el('canvas', { role: 'img', 'aria-label': label }), g = c.getContext('2d');
    const view = { c, w: 0, h: 0, draw: () => { if (view.w) { g.clearRect(0, 0, view.w, view.h); draw(g, view.w, view.h); } } };
    const fit = () => {
      const w = c.clientWidth;
      if (!w || w === view.w) return;
      const r = Math.min(3, devicePixelRatio || 1);
      view.w = w; view.h = heightFor(w);
      c.width = w * r; c.height = view.h * r; c.style.height = view.h + 'px';
      g.setTransform(r, 0, 0, r, 0, 0);
      view.draw();
    };
    new ResizeObserver(fit).observe(c);
    return view;
  };
  const text = (g, s, x, y, { size = 14, weight = 400, fill = C.ink, align = 'left' } = {}) => {
    g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = fill; g.textAlign = align; g.textBaseline = 'alphabetic';
    g.fillText(s, x, y);
  };
  const dot = (g, x, y, r, fill, stroke) => {
    g.beginPath(); g.arc(x, y, r, 0, 7);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); }
  };
  const box = (g, x, y, w, h, fill, stroke) => {
    g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 4) : g.rect(x, y, w, h);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); }
  };
  const ms = v => v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;

  /* 1. The connection pool. Same settings as the benchmark: 10 connections,
     40 workers, 100 API requests per second, 3 seconds of patience. One step
     of the model is one millisecond. */
  const POOL = 10, WORKERS = 40, EVERY = 10, PATIENCE = 3000, QUERY = 3, FLASH = 160;

  function poolModel() {
    const m = { hold: true, delay: 250, t: 0, t0: 0, conns: [], workers: [], queue: [], done: [], events: [] };
    let due = 0;
    m.reset = () => {
      m.conns = Array.from({ length: POOL }, (_, i) => ({ i, who: null, left: 0, flash: 0, api: false }));
      m.workers = Array.from({ length: WORKERS }, () => ({ conn: null, phase: 'claim', p: 0, fresh: true }));
      m.queue = m.workers.slice();
      m.done = [];
      m.events = [];
      m.t0 = m.t;
    };
    m.setHold = hold => { m.hold = hold; m.reset(); };
    const free = c => { c.who.conn = null; c.who = null; };
    const note = e => { if (m.events.length < 80) m.events.push(e); };
    m.step = () => {
      m.t++;
      if (--due <= 0) { due = EVERY; m.queue.push({ api: true, since: m.t }); }
      m.queue = m.queue.filter(q => {
        if (!q.api || m.t - q.since < PATIENCE) return true;
        m.done.push({ t: m.t, wait: Infinity });
        note({ gone: true });
        return false;
      });
      for (const w of m.workers) {
        if (w.phase !== 'post') continue;
        w.p += 1 / m.delay;
        if (w.p < 1) continue;
        w.p = 0;
        if (w.conn) { free(w.conn); w.phase = 'claim'; } else w.phase = 'record';
        m.queue.push(w);
      }
      for (const c of m.conns) {
        if (c.flash > 0) c.flash--;
        if (!c.who || c.who.phase === 'post' || --c.left > 0) continue;
        const w = c.who;
        if (w.api) { free(c); continue; }
        if (w.phase === 'record') { free(c); w.phase = 'claim'; m.queue.push(w); continue; }
        w.phase = 'post';
        if (w.fresh) { w.fresh = false; w.p = Math.random(); } // so they don't all move in step
        if (!m.hold) free(c);
      }
      for (const c of m.conns) {
        if (c.who || !m.queue.length) continue;
        const q = m.queue.shift();
        c.who = q; c.left = QUERY; q.conn = c;
        if (q.api) {
          const wait = m.t - q.since;
          c.flash = FLASH; c.api = true;
          m.done.push({ t: m.t, wait });
          if (wait > 40) note({ gone: false });
        } else if (!m.hold) { c.flash = FLASH; c.api = false; }
      }
      while (m.done.length && m.t - m.done[0].t > 3000) m.done.shift();
    };
    m.stats = () => {
      const w = m.done.map(d => d.wait).sort((a, b) => a - b), n = w.length;
      const failed = w.filter(x => x === Infinity).length, span = Math.max(250, Math.min(3000, m.t - m.t0)) / 1000;
      return { n, failed: n ? failed / n : 0, p95: n ? w[Math.min(n - 1, Math.floor(n * .95))] : 0,
        ok: Math.round((n - failed) / span), lost: Math.round(failed / span) };
    };
    m.reset();
    return m;
  }

  function pool(fig) {
    const m = poolModel();
    const lerp = (a, b, k) => a + (b - a) * k;
    const ease = k => k * k * (3 - 2 * k);
    const hex = /^#[0-9a-f]{6}$/i;
    const rgb = (h, fallback) => [1, 3, 5].map(i => parseInt((hex.test(h) ? h : fallback).slice(i, i + 2), 16));
    const mix = (a, b, k) => `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], k))).join()})`;
    const blue = rgb(C.blue, '#1D4A8A'), red = rgb(C.red, '#B3261E'), idle = rgb(C.paper2, '#F3EDDF'), edge = rgb(C.rule, '#D6CDB8');
    const age = k => mix(blue, red, Math.max(0, Math.min(1, k)));

    // Everything the drawing needs to know about where things are.
    const lay = w => {
      const s = w < 520, one = w >= 640;
      const cols = s ? 30 : 60, rows = 300 / cols, rowH = s ? 11.5 : 12, top = s ? 54 : 34;
      const ry = top + rows * rowH + 32, ch = 30, cw = w / POOL;
      const R = one ? 6 : s ? 5 : 6.5, kw = s ? 9 : 12, kh = s ? 7 : 9;
      const wy = ry + ch + 82, ww = w / (one ? WORKERS : WORKERS / 2), half = WORKERS / 2;
      // With two rows the second one is shifted, so each worker has its own way down to the server.
      const at = i => one ? [ww * (i + .5), wy] : [4 + (w - 8) * (2 * (i % half) + (i < half ? .5 : 1.5)) / WORKERS, wy + (i < half ? 0 : 34)];
      const sy = wy + (one ? 80 : s ? 94 : 110);
      return { s, one, cols, rows, rowH, top, gap: w / cols, ry, ch, cw, R, kw, kh, wy, at, sy, sh: 38, H: sy + 40,
        cell: i => [w / cols * (i % cols + .5), top + Math.floor(i / cols) * rowH],
        home: i => [cw * (i + .5), ry + ch / 2],
        lane: Math.min(12, (one ? ww : ww / 2) - 3) };
    };

    let vdt = Infinity, quiet = 1, fx = [], shown = { ok: 0, lost: 0 };
    const view = canvas('Animation: API requests waiting for one of 10 database connections, which they share with 40 delivery workers calling a customer’s server.',
      w => lay(w).H,
      (g, w) => {
        const L = lay(w), snap = vdt === Infinity, k = snap ? 1 : 1 - Math.exp(-vdt / 30);

        // The waiting room.
        text(g, L.s ? 'API requests waiting for a connection' : 'Requests to your API, waiting for a connection', 0, 15, { weight: 600 });
        const tally = `${shown.ok} answered per second, ${shown.lost} gave up`;
        L.s ? text(g, tally, 0, 35, { size: 13, fill: C.ink2 }) : text(g, tally, w, 15, { size: 13, fill: C.ink2, align: 'right' });
        const waiting = m.queue.filter(q => q.api);
        for (let i = 0; i < L.cols * L.rows; i++) {
          const [x, y] = L.cell(i), q = waiting[i];
          q ? dot(g, x, y, 4, age((m.t - q.since) / PATIENCE)) : dot(g, x, y, 1, C.rule);
        }
        quiet += ((waiting.length ? 0 : 1) - quiet) * (snap ? 1 : 1 - Math.exp(-vdt / 250));
        if (quiet > .02) {
          const label = 'Nobody is waiting', y = L.top + (L.rows - 1) * L.rowH / 2;
          g.globalAlpha = quiet;
          g.font = `400 13px ${FONT}`;
          box(g, w / 2 - g.measureText(label).width / 2 - 10, y - 12, g.measureText(label).width + 20, 24, C.paper);
          text(g, label, w / 2, y + 5, { size: 13, fill: C.ink2, align: 'center' });
          g.globalAlpha = 1;
        }

        // The rack: an empty place for each connection, the connections go on top at the end.
        text(g, L.s ? 'The 10 database connections' : 'The 10 database connections, shared by the API and the workers', 0, L.ry - 12, { weight: 600 });
        g.setLineDash([3, 4]);
        for (let i = 0; i < POOL; i++) box(g, L.cw * i + 3.75, L.ry + .75, L.cw - 7.5, L.ch - 1.5, null, C.rule);
        g.setLineDash([]);

        // The customer's server, with a small window for each call it is answering.
        text(g, 'The 40 delivery workers', 0, L.wy - 34, { weight: 600 });
        box(g, 0, L.sy, w, L.sh, C.ink);
        text(g, `The customer’s server, ${ms(m.delay)} to answer`, w / 2, L.sy + 27, { weight: 600, fill: C.paper, align: 'center' });

        // The workers and their calls.
        const fast = m.delay < 120, f = Math.min(.2, 150 / m.delay);
        m.workers.forEach((wk, i) => {
          if (wk.phase !== 'post') return;
          const [x, y] = L.at(i), a = y + L.R + 4, b = L.sy - 5, p = wk.p;
          g.strokeStyle = C.rule; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, a); g.lineTo(x, b + 5); g.stroke();
          if (fast || (p >= f && p <= 1 - f)) { g.fillStyle = C.paper; g.fillRect(x - L.lane / 2, L.sy + 4, L.lane, 4); }
          if (fast) return;
          if (p < f) {
            const ey = lerp(a + 3, b - 2, ease(p / f)), ew = L.lane > 9 ? 5 : 3.5, eh = ew * .7;
            g.fillStyle = C.ink2; g.fillRect(x - ew, ey - eh, ew * 2, eh * 2);
            g.strokeStyle = C.paper; g.lineWidth = 1; g.beginPath(); g.moveTo(x - ew, ey - eh); g.lineTo(x, ey + .5); g.lineTo(x + ew, ey - eh); g.stroke();
          } else if (p > 1 - f) {
            dot(g, x, lerp(b - 2, a + 3, ease((p - 1 + f) / f)), L.lane > 9 ? 3.5 : 2.5, C.green);
          }
        });
        m.workers.forEach((wk, i) => {
          const [x, y] = L.at(i);
          if (wk.phase !== 'post') return dot(g, x, y, L.R - .75, C.paper, C.ink2);
          const col = wk.conn ? C.red : C.amber;
          dot(g, x, y, L.R - .75, C.paper, col);
          g.beginPath(); g.moveTo(x, y);
          g.arc(x, y, L.R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (fast ? 1 : Math.max(.04, wk.p)));
          g.closePath(); g.fillStyle = col; g.fill();
        });

        // The connections. One that a worker keeps during the POST leaves the rack and goes with the worker.
        m.conns.forEach(c => {
          const [hx, hy] = L.home(c.i), kept = m.hold && c.who && !c.who.api;
          let tx = hx, ty = hy;
          if (kept) { const [px, py] = L.at(m.workers.indexOf(c.who)); tx = px; ty = py - L.R - L.kh / 2 - 4; }
          if (snap || c.x === undefined) { c.x = tx; c.y = ty; c.hot = kept ? 1 : 0; }
          c.x += (tx - c.x) * k; c.y += (ty - c.y) * k; c.hot += ((kept ? 1 : 0) - c.hot) * k;
          const e = ease(Math.min(1, Math.hypot(c.x - hx, c.y - hy) / 60));
          const bw = lerp(L.cw - 6, L.kw, e), bh = lerp(L.ch, L.kh, e);
          box(g, c.x - bw / 2, c.y - bh / 2, bw, bh, mix(idle, red, c.hot), mix(edge, red, c.hot));
          if (c.flash > 0 && c.hot < .5) {
            g.globalAlpha = ease(c.flash / FLASH) * (1 - c.hot * 2);
            box(g, c.x - bw / 2, c.y - bh / 2, bw, bh, c.api ? C.blue : C.amber, c.api ? C.blue : C.amber);
            g.globalAlpha = 1;
          }
        });

        // At the head of the line: a green ring when a request that waited gets its connection, a red one when it gives up.
        const [qx, qy] = L.cell(0);
        fx = fx.filter(p => (p.a += (snap ? 0 : vdt) / 420) < 1);
        for (const p of fx) {
          g.globalAlpha = 1 - p.a; g.strokeStyle = p.gone ? C.red : C.green; g.lineWidth = 2;
          g.beginPath(); g.arc(qx, qy, 4 + 9 * p.a, 0, 7); g.stroke(); g.globalAlpha = 1;
        }
      });

    const say = el('p', { class: 'wf-say' }), out = el('output');
    const range = el('input', { type: 'range', min: 0, max: 100, step: 1, value: 35, 'aria-label': 'Time the customer’s server takes to answer' });
    const setDelay = () => {
      const v = 50 * Math.pow(100, range.value / 100);
      m.delay = v < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
      out.textContent = ms(m.delay);
      range.setAttribute('aria-valuetext', ms(m.delay));
    };
    const report = () => {
      const s = m.stats();
      shown = s;
      say.textContent = !s.n ? 'Every request is still waiting for its first connection.'
        : s.failed > .995 ? 'Your API is down. Every request gave up after 3 seconds without a connection.'
        : s.failed > 0 ? `${Math.max(1, Math.round(s.failed * 100))}% of the API requests in the last 3 seconds gave up without a connection.`
        : s.p95 < 10 ? 'The API doesn’t notice. Its requests get a connection in a few milliseconds.'
        : `The API still works, but 1 in 20 requests waits ${ms(s.p95)} or more for a connection.`;
    };
    let on = !still, tick = 0;
    const settle = () => { if (!on) { for (let i = 0; i < 6000; i++) m.step(); m.events = []; fx = []; report(); view.draw(); } };
    const pick = [true, false].map(hold => el('button', {
      type: 'button', 'aria-pressed': hold === m.hold,
      onclick: () => { m.setHold(hold); fx = []; pick.forEach((b, i) => b.setAttribute('aria-pressed', (i === 0) === hold)); report(); settle(); },
    }, hold ? 'Hold the lock' : 'Release it first'));
    const play = el('button', { type: 'button', onclick: () => { on = !on; play.textContent = on ? 'Pause' : 'Play'; } }, on ? 'Pause' : 'Play');
    range.addEventListener('input', () => { setDelay(); settle(); });
    setDelay();
    for (let i = 0; i < 4000; i++) m.step();
    m.events = [];
    report();
    const swatch = (col, part) => `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="${C.paper}" stroke="${col}" stroke-width="1.5"/>${part ? `<path d="M8 8V1.25A6.75 6.75 0 1 1 1.25 8Z" fill="${col}"/>` : ''}</svg>`;
    const legend = el('div', { class: 'wf-legend' });
    const chip = col => `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="3.5" width="14" height="9" rx="2" fill="${col}"/></svg>`;
    legend.innerHTML = `<span>${swatch(C.ink2)}In line for a connection</span><span>${swatch(C.red, 1)}Waiting for the customer, connection in hand</span><span>${swatch(C.amber, 1)}Waiting for the customer, no connection</span><span>${chip(C.blue)}A query from the API</span><span>${chip(C.amber)}A short query from a worker</span>`;
    mount(fig, view.c, legend, el('div', { class: 'wf-controls' },
      el('div', { class: 'wf-pick', role: 'group', 'aria-label': 'What the worker does with the lock during the POST' }, ...pick),
      el('label', { class: 'wf-range' }, 'Fast', range, 'Slow', out), play), say);
    animate(view.c, dt => {
      if (!on) return;
      for (let i = 0; i < dt; i++) m.step();
      // One ring of each colour at a time is enough, they come 100 times per second.
      for (const e of m.events) if (!fx.some(p => p.gone === e.gone && p.a < .5)) fx.push({ gone: e.gone, a: 0 });
      m.events = [];
      if ((tick += dt) > 400) { tick = 0; report(); }
      vdt = dt; view.draw(); vdt = Infinity;
    });
  }

  /* 2. When does the worker die? Times are in slider units, not to scale. */
  const T = { claim: 14, send: 26, arrive: 46, answer: 66, record: 82, end: 100 };

  function crash(fig) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('role', 'img');
    svg.style.cursor = 'ew-resize';
    const range = el('input', { type: 'range', min: 0, max: 100, step: 1, value: 60, 'aria-label': 'Moment in which the worker dies' });
    const say = el('p', { class: 'wf-say', 'aria-live': 'polite' });
    let W = 0, split = 0;

    const draw = () => {
      if (!W) return;
      const s = W < 520, c = +range.value, H = 316;
      const left = 0, tail = s ? 112 : 230, gapW = s ? 46 : 84;
      split = W - tail - gapW;
      const x = t => left + t / 100 * split, x2 = t => split + gapW + (t - T.claim) / (T.record + 14 - T.claim) * tail;
      const saved = c >= T.record, sent = c >= T.send, claimed = c >= T.claim;
      const Y = { row: 46, worker: 138, customer: 236 };
      const out = [];
      const t = (str, px, py, o = {}) => out.push(`<text x="${px}" y="${py}" font-size="${o.size || 14}" font-weight="${o.weight || 400}" text-anchor="${o.anchor || 'start'}" fill="${o.fill || C.ink}">${str}</text>`);
      const bar = (a, b, y, fill, label, ink) => {
        if (b - a < 1) return;
        out.push(`<rect x="${a}" y="${y}" width="${b - a}" height="28" rx="4" fill="${fill}"/>`);
        if (label && b - a > label.length * 7.6 + 8) t(label, (a + b) / 2, y + 19, { anchor: 'middle', fill: ink, size: 13 });
      };
      const line = (x1, y1, a, b, col, dash) => out.push(`<line x1="${x1}" y1="${y1}" x2="${a}" y2="${b}" stroke="${col}" stroke-width="2"${dash ? ' stroke-dasharray="3 5"' : ''}/>`);
      const msg = (px, dup) => {
        out.push(`<rect x="${px - 9}" y="${Y.customer + 1}" width="18" height="13" rx="2" fill="${dup ? C.paper : C.ink2}" stroke="${C.ink2}" stroke-width="1.5"/><path d="M${px - 9} ${Y.customer + 2}l9 6 9-6" fill="none" stroke="${dup ? C.ink2 : C.paper}" stroke-width="1.5"/>`);
        t('ID 7c1e', px, Y.customer + 32, { anchor: 'middle', size: 13 });
        if (dup) t(s ? 'ignored' : 'same ID, ignored', px, Y.customer + 50, { anchor: 'middle', size: 13 });
      };
      t('The row', 0, Y.row - 10, { weight: 600 });
      t('The worker', 0, Y.worker - 10, { weight: 600 });
      t('The customer', 0, Y.customer + 72, { weight: 600 });
      line(0, Y.customer + 7, W, Y.customer + 7, C.rule);

      const again = !saved, second = claimed ? '15 min' : 'soon';
      const done = saved ? x(T.record) : x2(T.record);
      const firstEnd = again ? split + gapW : x(T.record);
      bar(0, claimed ? x(T.claim) : firstEnd, Y.row, C.paper3, 'pending', C.ink);
      if (claimed) bar(x(T.claim), firstEnd, Y.row, C.amber, 'processing', C.paper);
      if (again) bar(split + gapW, done, Y.row, C.amber, 'processing', C.paper);
      bar(done, W, Y.row, C.green, 'delivered', C.paper);

      const cross = x(c);
      bar(0, cross, Y.worker, C.ink2);
      if (sent) {
        line(x(T.send), Y.worker + 28, x(T.arrive), Y.customer, C.ink2);
        if (c >= T.answer) line(x(T.arrive), Y.customer, x(T.answer), Y.worker + 28, C.ink2, true);
        msg(x(T.arrive), false);
      }
      if (again) {
        bar(split + gapW, W, Y.worker, C.ink2, s ? '' : 'another worker', C.paper);
        line(x2(T.send), Y.worker + 28, x2(T.arrive), Y.customer, C.ink2);
        line(x2(T.arrive), Y.customer, x2(T.answer), Y.worker + 28, C.ink2, true);
        msg(x2(T.arrive), sent);
        t(second, split + gapW / 2, Y.worker + 19, { anchor: 'middle', size: 13 });
      }
      line(cross, Y.row - 4, cross, Y.customer + 14, C.red);
      out.push(`<circle cx="${cross}" cy="${Y.worker + 14}" r="13" fill="${C.red}"/><path d="M${cross - 5} ${Y.worker + 9}l10 10m0-10l-10 10" stroke="${C.paper}" stroke-width="2.5" stroke-linecap="round"/>`);
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.style.height = H + 'px';
      svg.innerHTML = out.join('');

      const story = !claimed ? 'It dies before taking the row. The row is still pending, so another worker takes it. The customer gets the event once.'
        : !sent ? 'It dies with the row in its hands, before sending anything. After 15 minutes the sweeper takes the row back. The customer gets the event once, a bit late.'
        : !saved ? 'The POST is already out, but the worker dies before saving the result. We can’t tell the difference, so we send it again. The customer gets it twice with the same ID and ignores the second one.'
        : 'It dies after saving the result. Nobody notices.';
      if (say.textContent !== story) { say.textContent = story; svg.setAttribute('aria-label', 'Timeline of one delivery. ' + story); }
    };
    const drag = e => {
      if (e.type === 'pointermove' && !(e.buttons & 1)) return;
      const p = (e.clientX - svg.getBoundingClientRect().left) / split * 100;
      if (p > 104 && e.type === 'pointerdown') return;
      range.value = Math.max(0, Math.min(100, p));
      draw();
    };
    svg.addEventListener('pointerdown', drag);
    svg.addEventListener('pointermove', drag);
    range.addEventListener('input', draw);
    mount(fig, svg, el('div', { class: 'wf-controls' }, el('label', { class: 'wf-range' }, 'Dies early', range, 'late')), say);
    new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== W) { W = w; draw(); } }).observe(svg);
  }

  /* 3. The gap between the commit and the insert, and the job that closes it. */
  function gap(fig) {
    let items = [], n = 0, x = 0, since = 0, kill = false, want = false, scan = -1, found = 0, lost = 0, on = !still, note = '';
    const size = 46, count = w => Math.ceil(w / size) + 1;
    const part = (t, from, len) => { const k = Math.max(0, Math.min(1, (t - from) / len)); return k * k * (3 - 2 * k); };
    const add = () => {
      items.push({ n: ++n, row: kill ? null : 'sent', dead: kill, pop: 0, fix: 0 });
      if (kill) { lost++; note = `The process died after saving change ${n}. The order changed, there is no row, and nobody knows.`; kill = false; btn.disabled = false; }
    };
    const view = canvas('Animation: changes saved in the audit log, each with a webhook row below it, except where the process died in between.',
      () => 206,
      (g, w) => {
        text(g, 'Audit log', 0, 15, { weight: 600 });
        text(g, 'Webhook rows', 0, 199, { weight: 600 });
        const cross = (cx, k) => {
          dot(g, cx, 104, 12 * k, C.red);
          g.strokeStyle = C.paper; g.lineWidth = 2.5; g.beginPath();
          g.moveTo(cx - 5 * k, 104 - 5 * k); g.lineTo(cx + 5 * k, 104 + 5 * k); g.moveTo(cx + 5 * k, 104 - 5 * k); g.lineTo(cx - 5 * k, 104 + 5 * k); g.stroke();
        };
        const row = (px, cw, col, label, k) => {
          if (k <= 0) return;
          const d = (1 - k) * 8;
          g.globalAlpha = k;
          box(g, px + d, 140 + d, cw - 2 * d, 40 - 2 * d, col);
          if (k > .6) text(g, label, px + cw / 2, 165, { size: 13, fill: C.paper, align: 'center' });
          g.globalAlpha = 1;
        };
        const wire = (cx, col, k, to = 138) => {
          if (k <= 0) return;
          g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx, 70); g.lineTo(cx, 70 + (to - 70) * k); g.stroke();
        };
        items.forEach((it, i) => {
          const px = w - (items.length - i) * size + x + 3, cw = size - 8, cx = px + cw / 2;
          if (px < -size) return;
          // First the change is saved, then the row is created. That order is the whole figure.
          const saved = part(it.pop, 0, 200), down = part(it.pop, 200, 300), made = part(it.pop, 500, 220);
          g.globalAlpha = saved;
          box(g, px, 28 + (1 - saved) * -6, cw, 40, C.ink2);
          text(g, String(it.n), cx, 53 + (1 - saved) * -6, { size: 13, fill: C.paper, align: 'center' });
          g.globalAlpha = 1;
          if (!it.dead) { wire(cx, C.ink2, down); row(px, cw, C.green, 'sent', made); return; }
          const back = it.row ? part(it.fix, 0, 300) : 0, late = it.row ? part(it.fix, 300, 220) : 0;
          if (late < 1) {
            g.globalAlpha = made * (1 - late);
            g.setLineDash([4, 4]); box(g, px, 140, cw, 40, null, C.red); g.setLineDash([]);
            g.globalAlpha = 1;
          }
          wire(cx, C.ink2, down * (1 - back), 92);
          wire(cx, C.amber, back);
          if (made * (1 - back) > 0) cross(cx, made * (1 - back));
          row(px, cw, C.amber, 'late', late);
        });
        // Old changes fade out on the left instead of being cut by the edge.
        const fade = g.createLinearGradient(0, 0, 44, 0);
        fade.addColorStop(0, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalCompositeOperation = 'destination-out'; g.fillStyle = fade; g.fillRect(0, 24, 44, 160); g.globalCompositeOperation = 'source-over';
        if (scan >= 0) { g.fillStyle = C.blue; g.fillRect(scan - 1.5, 22, 3, 164); dot(g, scan, 22, 5, C.blue); }
      });
    const say = el('p', { class: 'wf-say', 'aria-live': 'polite' });
    const tell = s => { if (say.textContent !== s) say.textContent = s; };
    const btn = el('button', { type: 'button', onclick: () => { kill = true; btn.disabled = true; if (!on) { add(); items[items.length - 1].pop = 999; tell(note); view.draw(); } } }, 'Kill the process');
    const fix = el('button', { type: 'button', onclick: () => {
      found = 0;
      // Changes that already left the screen are repaired too.
      items.slice(0, Math.max(0, items.length - count(view.w))).forEach(repair);
      if (!on) { items.forEach(repair); items.forEach(it => { if (it.row === 'late') it.fix = 999; }); finish(); view.draw(); return; }
      want = true; fix.disabled = btn.disabled = true;
    } }, 'Run the repair job');
    const repair = it => { if (!it.row) { it.row = 'late'; found++; lost--; } };
    const finish = () => {
      scan = -1; fix.disabled = false; btn.disabled = kill;
      tell(found ? `The job added ${found} missing ${found === 1 ? 'row' : 'rows'}. The customer gets ${found === 1 ? 'that event' : 'those events'} late. Run it again and it finds nothing.`
        : 'The job added 0 rows. All the IDs were already there, so the unique index ignored every insert.');
    };
    const play = el('button', { type: 'button', onclick: () => { on = !on; play.textContent = on ? 'Pause' : 'Play'; } }, on ? 'Pause' : 'Play');
    for (let i = 0; i < 24; i++) { kill = i === 19; add(); items[i].pop = 999; }
    btn.disabled = false;
    tell('Change 20 has no row. The process died between the commit and the insert.');
    mount(fig, view.c, el('div', { class: 'wf-controls' }, btn, fix, play), say);
    animate(view.c, dt => {
      if (!on) return;
      items.forEach(i => { i.pop += dt; if (i.row === 'late') i.fix += dt; });
      if (want && !x) { want = false; scan = 0; }
      if (scan >= 0) {
        scan += dt * view.w / 1800;
        items.forEach((it, i) => { if (view.w - (items.length - i) * size + x + size / 2 < scan) repair(it); });
        if (scan > view.w) { items.forEach(repair); finish(); }
      } else {
        // The strip slides one cell, then the next change is saved.
        since += dt;
        const period = 1500, slide = 420, k = Math.max(0, (since - period + slide) / slide);
        x = -size * k * k * (3 - 2 * k);
        if (since >= period) {
          since = 0; x = 0;
          const before = lost;
          add();
          if (lost > before) tell(note);
          while (items.length > 400) { if (!items[0].row) break; items.shift(); }
        }
      }
      view.draw();
    });
  }

  const start = () => {
    document.head.append(el('style', {}, css));
    const kinds = { pool, crash, gap };
    document.querySelectorAll('figure.wf').forEach(f => kinds[f.dataset.figure]?.(f));
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
