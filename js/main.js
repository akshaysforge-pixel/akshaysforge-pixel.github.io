/* SIGNAL: scroll engine for the Akshay UI/UX & Visual Design portfolio.
   One requestAnimationFrame loop reads the scroll position and drives
   both films, the 3D type world and every section after it. */
(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const norm = (v, a, b) => clamp((v - a) / (b - a));
  const sstep = (a, b, v) => { const t = norm(v, a, b); return t * t * (3 - 2 * t); };
  const fract = (v) => v - Math.floor(v);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // 0 → 1 → 0 across [a, b] with the top at `peak`
  const bell = (v, a, peak, b) => (v <= a || v >= b ? 0 : v < peak ? sstep(a, peak, v) : 1 - sstep(peak, b, v));
  const rng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const f1 = (v) => v.toFixed(1);
  const f2 = (v) => v.toFixed(2);

  const html = document.documentElement;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Phones get a native vertical case stack instead of the scroll-driven deck.
  const stackedWork = matchMedia('(max-width: 640px), (max-width: 950px) and (max-height: 450px) and (orientation: landscape)');

  const S = {
    W: innerWidth, H: innerHeight, y: 0, vel: 0,
    mx: 0, my: 0, smx: 0, smy: 0, cx: innerWidth / 2, cy: innerHeight / 2,
    t: 0, entered: true, lastP: 0, workCase: 0,
  };

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  scrollTo(0, 0);

  // ---------- frame sequences ----------
  const FALL_N = 360;   // 15 s at 24 fps
  const PORTAL_N = 360; // 15 s at 24 fps

  class Seq {
    constructor(dir, count) {
      this.count = count;
      this.urls = Array.from({ length: count }, (_, i) => `${dir}/${String(i).padStart(3, '0')}.webp`);
      this.imgs = new Array(count);
      this.ok = new Uint8Array(count);
      this.loaded = 0;
      // Coarse-to-fine order, so scrubbing works before every frame has arrived
      const seen = new Uint8Array(count);
      this.order = [];
      const push = (i) => { if (!seen[i]) { seen[i] = 1; this.order.push(i); } };
      push(0);
      for (const s of [32, 16, 8]) for (let i = 0; i < count; i += s) push(i);
      push(count - 1);
      this.gate = this.order.length;
      for (const s of [4, 2, 1]) for (let i = 0; i < count; i += s) push(i);
    }
    load(conc, onTick) {
      let next = 0;
      let gateDone = false;
      let resolveGate;
      const gateP = new Promise((r) => { resolveGate = r; });
      const pump = () => {
        if (next >= this.order.length) return;
        const i = this.order[next++];
        const img = new Image();
        img.decoding = 'async';
        const fin = (ok) => {
          if (ok) { this.imgs[i] = img; this.ok[i] = 1; }
          this.loaded++;
          if (onTick) onTick(Math.min(1, this.loaded / this.gate));
          if (!gateDone && this.loaded >= this.gate) { gateDone = true; resolveGate(); }
          pump();
        };
        // decode ahead of drawing, but never let a stalled decode (background tabs) block the queue
        img.onload = () => { if (img.decode) img.decode().catch(() => {}); fin(true); };
        img.onerror = () => fin(false);
        img.src = this.urls[i];
      };
      for (let k = 0; k < conc; k++) pump();
      return gateP;
    }
    has(i) { return this.ok[i] === 1; }
    get(i) {
      i = clamp(Math.round(i), 0, this.count - 1);
      if (this.ok[i]) return this.imgs[i];
      for (let d = 1; d < this.count; d++) {
        if (i - d >= 0 && this.ok[i - d]) return this.imgs[i - d];
        if (i + d < this.count && this.ok[i + d]) return this.imgs[i + d];
      }
      return null;
    }
  }

  function drawCover(ctx, img, w, h, ax, ay) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const s = Math.max(w / iw, h / ih);
    const dw = iw * s, dh = ih * s;
    ctx.drawImage(img, (w - dw) * ax, (h - dh) * ay, dw, dh);
  }

  // Draws a fractional frame: frame n, then frame n+1 on top at the leftover alpha
  class Film {
    constructor(canvas, seq, ax, ay, maxDpr) {
      this.c = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
      this.seq = seq; this.ax = ax; this.ay = ay; this.maxDpr = maxDpr; this.key = '';
    }
    resize() {
      const r = this.c.getBoundingClientRect();
      const d = Math.min(devicePixelRatio || 1, this.maxDpr);
      this.c.width = Math.max(2, Math.round(r.width * d));
      this.c.height = Math.max(2, Math.round(r.height * d));
      this.key = '';
    }
    render(f) {
      const { seq, ctx, c } = this;
      const i0 = Math.floor(f), fr = f - i0;
      const a = seq.get(i0);
      if (!a) return null;
      const i1 = Math.min(i0 + 1, seq.count - 1);
      const blend = fr > 0.03 && i1 !== i0 && seq.has(i0) && seq.has(i1);
      const key = a.src + (blend ? '|' + fr.toFixed(2) : '');
      if (key === this.key) return a;
      this.key = key;
      ctx.globalAlpha = 1;
      drawCover(ctx, a, c.width, c.height, this.ax, this.ay);
      if (blend) {
        ctx.globalAlpha = fr;
        drawCover(ctx, seq.imgs[i1], c.width, c.height, this.ax, this.ay);
        ctx.globalAlpha = 1;
      }
      return a;
    }
  }

  // Tiny blurred copy of the current frame stretched behind everything
  class Ambient {
    constructor(canvas) { this.c = canvas; this.ctx = canvas.getContext('2d'); this.img = null; }
    resize() { this.c.width = 72; this.c.height = Math.max(2, Math.round(72 * S.H / S.W)); this.img = null; }
    draw(img) {
      if (!img || img === this.img) return;
      this.img = img;
      const { ctx, c } = this;
      ctx.filter = 'blur(3px)';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      // scale the frame up so its golden core spreads to the screen edges
      const s = 1.6;
      ctx.save();
      ctx.translate(c.width / 2, c.height / 2);
      ctx.scale(s, 1.1);
      ctx.translate(-c.width / 2, -c.height / 2);
      drawCover(ctx, img, c.width, c.height, 0.5, 0.5);
      ctx.restore();
      ctx.filter = 'none';
    }
  }

  const fall = new Seq('assets/fall', FALL_N);
  const portal = new Seq('assets/portal', PORTAL_N);
  const filmFall = new Film($('#filmCanvas'), fall, 0.5, 0.5, 1.75);
  const filmPortal = new Film($('#portalCanvas'), portal, 0.5, 0.45, 1.5);
  const ambient = new Ambient($('#ambient'));

  // ---------- story timeline (in story progress 0..1) ----------
  const CUT = 0.47;     // hard cut from the shaft to the crowd, hidden in the flash
  const SHOCK = 0.585;  // pulse ring leaves the figure
  const FRAME_KEYS = [[0, 0], [0.42, 162], [CUT, 173], [0.58, 218], [0.67, 258], [0.86, 359], [1, 359]];
  const frameAt = (p) => {
    for (let i = 1; i < FRAME_KEYS.length; i++) {
      const [p1, v1] = FRAME_KEYS[i];
      if (p <= p1) { const [p0, v0] = FRAME_KEYS[i - 1]; return lerp(v0, v1, (p - p0) / (p1 - p0)); }
    }
    return FALL_N - 1;
  };

  // ---------- 3D type world ----------
  const WORLD = {
    fall: {
      back: [
        ['User Flows', 'xl ghost'], ['start with the friction', 'serif'], ['Information Architecture', 'tag'], ['Wireframes', 'xl'],
        ['every detail earns its place', 'serif molten'], ['Design Systems', 'l ghost molten'], ['Interaction Design', 'tag'],
        ['Clarity first', 'xl molten'], ['prototype before polish', 'serif'], ['Usability', 'tag'], ['Structure', 'l ghost'],
      ],
      front: [['UX', 'xxl ghost'], ['Flow', 'xxl ghost']],
    },
    crowd: {
      back: [
        ['put it all above the fold', 'serif ash'], ['Noise', 'xl ghost ash'], ['just add a modal', 'serif ash'],
        ['copy the competitor', 'serif ash'], ['Friction', 'l ash'], ['skip the user flows', 'serif ash'], ['clutter', 'm ash'],
        ['ship without testing?', 'serif ash'], ['Chaos', 'l ghost ash'], ['make it pop more', 'serif ash'], ['more gradients', 'm ash'],
      ],
      front: [['Noise', 'xxl ghost']],
    },
    rise: {
      back: [
        ['Hierarchy', 'xl ghost ember'], ['built to scale', 'serif'], ['Clarity', 'xl molten'], ['form follows flow', 'serif molten'],
        ['Systems', 'l ghost'], ['tested, not guessed', 'serif'], ['Intentional', 'l ember'],
      ],
      front: [],
    },
  };
  const LINES = [
    ['Every product brief begins in ambiguity.', 0.035, 0.17, -0.1],
    ['Scattered requirements, edge cases, and competing constraints.', 0.13, 0.27, 0.12],
    ['You map the real user flow on the way in.', 0.24, 0.38, -0.08],
    ['Then the structure comes into focus.', 0.34, 0.47, 0.06],
    ['And you sort through the surrounding noise.', 0.485, 0.6, 0],
    ['The clutter clears. One coherent system holds.', 0.62, 0.74, 0],
    ['Good UX is whatever feels effortless at speed.', 0.765, 0.88, 0],
  ];
  const CTAS = [
    ['Selected work', 'work', 'fall', -0.3], ['Approach', 'about', 'fall', 0.32],
    ['Selected work', 'work', 'rise', 0.3], ['Approach', 'about', 'rise', -0.28],
  ];

  const P = 900; // must match .world perspective
  const items = [];
  const rand = rng(11);

  function makeItem(cam, text, kind, o) {
    const el = document.createElement(o.jump ? 'a' : 'div');
    el.className = 'wi ' + kind;
    const span = document.createElement('span');
    span.textContent = text;
    el.appendChild(span);
    if (o.jump) {
      el.href = '#' + o.jump;
      el.dataset.jump = o.jump;
    }
    cam.appendChild(el);
    items.push(Object.assign({ el, vis: false, ry: 0 }, o));
  }

  function buildWorld() {
    const back = $('.world--back .cam'), front = $('.world--front .cam'), ui = $('.world--ui .cam');
    for (const [set, def] of Object.entries(WORLD)) {
      def.back.forEach(([text, kind], i, arr) => {
        const side = i % 2 ? 1 : -1;
        const depth = rand();
        makeItem(back, text, kind, {
          set, loop: true, depth, cap: 0.72,
          xs: side * (0.16 + rand() * 0.28),
          z: -120 - depth * 1300, zIn: 260, zOut: -700,
          rate: lerp(1.15, 0.6, depth), phase: i / arr.length + rand() * 0.03,
          ry: Math.round((rand() * 22 + 6) * -side),
        });
      });
      // big outlined words that rush past the lens, mostly off the figure
      def.front.forEach(([text, kind], i, arr) => {
        makeItem(front, text, kind, {
          set, loop: true, depth: 0,
          xs: (i % 2 ? 1 : -1) * (0.12 + rand() * 0.12),
          z: 60, zIn: 320, zOut: -260,
          rate: 2.2, phase: i / arr.length + 0.17, cap: 0.75,
          ry: Math.round((rand() - 0.5) * 20),
        });
      });
    }
    LINES.forEach(([text, p0, p1, xs]) => {
      makeItem(front, text, 'line', { set: 'line', loop: false, p0, p1, xs, z: 0, zIn: 180, zOut: -420 });
    });
    CTAS.forEach(([text, jump, set, xs], i) => {
      makeItem(ui, text, 'cta', {
        set: 'ui-' + set, loop: true, jump, xs,
        z: -60, zIn: 200, zOut: -420, rate: 0.55, phase: i * 0.5 + 0.12,
        ry: xs > 0 ? -14 : 14,
      });
    });
  }

  function placeWorld(p, travel, alpha, shockT) {
    const { W, H } = S;
    const stretch = 1 + Math.min(Math.abs(S.vel), 70) * 0.004;
    const skew = clamp(S.vel * 0.05, -5, 5);
    for (const it of items) {
      let a = alpha[it.set] || 0;
      let t;
      if (it.loop) t = fract(it.phase + travel * it.rate);
      else { t = (p - it.p0) / (it.p1 - it.p0); if (t <= 0 || t >= 1) a = 0; }
      if (a > 0) a *= sstep(0, 0.1, t) * (1 - sstep(0.86, 1, t)) * (it.cap || 1) * (1 - (it.depth || 0) * 0.55);

      let z = it.z + lerp(it.zIn, it.zOut, t);
      let xs = it.xs, rz = 0;
      if (it.set === 'crowd' && shockT > 0) {
        // the fire ring blows the crowd's voices out of frame
        const dir = xs >= 0 ? 1 : -1;
        const e = easeOut(shockT);
        xs += dir * (0.35 + Math.abs(xs)) * e * 1.2;
        z += e * 650;
        rz = dir * e * 38;
        a *= 1 - shockT;
      }
      if (a <= 0.004) {
        if (it.vis) { it.el.style.visibility = 'hidden'; it.vis = false; }
        continue;
      }
      if (!it.vis) { it.el.style.visibility = 'visible'; it.vis = true; }
      z = Math.min(z, P - 140);
      const k = (P - z) / P;
      const x = xs * W * k;
      const y = lerp(0.72, -0.72, t) * H * k;
      const rx = lerp(-16, 34, t);
      it.el.style.opacity = f2(a);
      it.el.style.transform =
        `translate3d(${f1(x)}px,${f1(y)}px,${f1(z)}px) rotateX(${f2(rx)}deg) rotateY(${it.ry}deg) rotateZ(${f2(rz)}deg) skewY(${f2(skew)}deg) scaleY(${stretch.toFixed(3)})`;
    }
  }

  // ---------- DOM refs ----------
  const stageInner = $('.stage-inner');
  const filmEl = $('#film');
  const vignette = $('.vignette');
  const ambientEl = $('#ambient');
  const cams = $$('.world .cam');
  const hero = $('#hero');
  const flash = $('.flash:not(.flash--ember)');
  const flashWord = $('.flash b');
  const flashEmber = $('.flash--ember');
  const shock = $('.shock');
  const riseEls = $$('.rise span');
  const riseSeeds = riseEls.map((_, i) => ({
    x: (i - 1.5) * 0.5 + (rand() - 0.5) * 0.3, y: (rand() - 0.5) * 1.2, rx: (rand() - 0.5) * 160, ry: (rand() - 0.5) * 120,
  }));
  const indexName = $('.index-name');
  const tilesEl = $('#tiles');
  const tiles = $$('.tile', tilesEl).map((el) => ({
    el, x: +el.dataset.x, y: +el.dataset.y, s: +el.dataset.s, ar: +el.dataset.ar, z: +el.dataset.z, d: +el.dataset.d, vis: false,
  }));
  const hud = $('.hud');
  const hudNum = $('.hud-num'), hudName = $('.hud-name'), hudRead = $('.hud-read'), hudBar = $('.hud-bar i');

  const screens = $$('.screen').map((el) => ({
    el,
    copy: $('.case-copy', el),
    title: $('.case-title', el),
    figure: $('.case-figure', el),
    ghost: $('.case-ghost', el),
    stamp: $('.case-stamp svg', el),
    vis: true,
  }));
  const workStatus = $('#workStatus');

  function resetScreen(sc) {
    sc.vis = true;
    sc.el.style.visibility = '';
    sc.el.style.pointerEvents = '';
    sc.el.style.zIndex = '';
    sc.el.style.transform = '';
    sc.el.style.removeProperty('--dim');
    sc.el.style.removeProperty('--focus');
    sc.el.inert = false;
    sc.copy.style.transform = '';
    sc.figure.style.transform = '';
    sc.ghost.style.transform = '';
    sc.title.style.transform = '';
    sc.stamp.style.transform = '';
  }

  // Start in a valid state before the work section first enters the viewport.
  // Phones and reduced motion show every case in the stacked layout; the deck
  // only hides the waiting cases on desktop and tablet.
  function resetWorkLayout() {
    screens.forEach(resetScreen);
    if (!reduce && !stackedWork.matches) {
      screens.forEach((sc, i) => {
        const active = i === 0;
        sc.vis = active;
        sc.el.style.visibility = active ? 'visible' : 'hidden';
        sc.el.style.pointerEvents = active ? 'auto' : 'none';
        sc.el.style.zIndex = active ? '2' : '1';
        sc.el.inert = !active;
      });
    }
  }
  resetWorkLayout();

  function setWorkCase(value) {
    const next = clamp(Math.round(value), 0, screens.length - 1);
    if (S.workCase === next) return;
    S.workCase = next;
    workStatus.textContent = `Case ${next + 1} of ${screens.length}: ${screens[next].title.textContent.trim()}`;
  }
  const portalCanvas = $('#portalCanvas');
  const tunnelCam = $('.tunnel-cam');
  const portalLines = $$('.portal-line').map((el) => {
    const [a, b] = el.dataset.w.split(',').map(Number);
    return { el, a, b };
  });
  const portalCta = $('.portal-cta');

  const layout = {};
  let baseFeather = 18;

  // ---------- arches for the portal tunnel ----------
  const arches = [];
  (() => {
    const words = ['discovery', '', 'user flow', '', 'wireframe', '', 'prototype', '', 'clarity', ''];
    words.forEach((w) => {
      const el = document.createElement('div');
      el.className = 'arch';
      if (w) { const s = document.createElement('span'); s.textContent = w; el.appendChild(s); }
      tunnelCam.appendChild(el);
      arches.push({ el });
    });
  })();

  // ---------- manifesto words ----------
  const manifesto = $('#manifesto');
  const words = [];
  (() => {
    const text = manifesto.textContent.trim().split(/\s+/);
    manifesto.textContent = '';
    text.forEach((w, i) => {
      const s = document.createElement('span');
      s.className = 'w';
      s.textContent = w;
      manifesto.appendChild(s);
      if (i < text.length - 1) manifesto.appendChild(document.createTextNode(' '));
      words.push({ el: s, o: -1 });
    });
  })();

  // ---------- marquee ----------
  const marquees = $$('.marquee-row').map((row) => {
    const track = $('.marquee-track', row);
    const clone = track.innerHTML;
    track.insertAdjacentHTML('beforeend', clone);
    $$('span', track).slice(track.children.length / 2).forEach((s) => s.setAttribute('aria-hidden', 'true'));
    return { track, dir: +row.dataset.dir, x: 0, half: 0 };
  });

  // ---------- measure ----------
  function measure() {
    S.W = innerWidth; S.H = innerHeight;
    for (const id of ['story', 'work', 'about', 'portal', 'contact']) {
      const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      layout[id] = { top: r.top + scrollY, h: r.height };
    }
    filmFall.resize(); filmPortal.resize(); ambient.resize();
    baseFeather = S.W / S.H < 0.8 ? 0 : 22;

    const base = Math.min(S.H, S.W * 1.25);
    tiles.forEach((tl) => {
      const w = tl.s * base;
      tl.el.style.width = f1(w) + 'px';
      tl.el.style.height = f1(w / tl.ar) + 'px';
    });

    // the pulse ring sits where the figure lands in the courtyard shot (50% down the frame)
    const fw = Math.min(S.W, S.H * 0.72), fh = S.H;
    const sc = Math.max(fw / 750, fh / 900);
    const dh = 900 * sc;
    shock.style.top = f1((fh - dh) / 2 + 0.5 * dh) + 'px';

    // the portal's centre in the doorway shot
    const ps = Math.max(S.W / 1600, S.H / 900);
    const pdh = 900 * ps;
    tunnelCam.style.top = f1((S.H - pdh) * 0.45 + 0.46 * pdh) + 'px';

    marquees.forEach((m) => { m.half = m.track.scrollWidth / 2; });
  }

  // ---------- story update ----------
  function updateStory() {
    const L = layout.story;
    if (S.y > L.top + L.h) return;
    const p = clamp((S.y - L.top) / (L.h - S.H));
    const { W, H } = S;

    // film + ambient
    const img = filmFall.render(frameAt(p));
    if (img) ambient.draw(img);

    // camera follows the pointer
    const camT = `rotateX(${f2(-S.smy * 7)}deg) rotateY(${f2(S.smx * 10)}deg)`;
    for (const c of cams) c.style.transform = camT;

    // the type world
    const travel = (S.y - L.top) / H * 0.2 + S.t * 0.004;
    const shockT = norm(p, SHOCK, 0.64);
    const alpha = {
      fall: sstep(0.02, 0.06, p) * (1 - sstep(CUT - 0.03, CUT, p)),
      crowd: sstep(CUT, CUT + 0.03, p),
      rise: sstep(0.655, 0.7, p) * (1 - sstep(0.84, 0.875, p)),
      line: 1,
      'ui-fall': sstep(0.04, 0.07, p) * (1 - sstep(0.42, 0.45, p)),
      'ui-rise': sstep(0.68, 0.71, p) * (1 - sstep(0.84, 0.87, p)),
    };
    placeWorld(p, travel, alpha, shockT);

    // hero tips backwards into the shaft
    const he = sstep(0, 0.05, p);
    hero.style.transform = `perspective(900px) translate3d(0,${f1(-he * 26)}vh,${f1(-he * 700)}px) rotateX(${f1(he * 48)}deg)`;
    hero.style.opacity = f2(1 - sstep(0.012, 0.05, p));
    hero.style.visibility = p > 0.06 ? 'hidden' : 'visible';

    // impact flash at the cut
    const fl = bell(p, 0.435, CUT, 0.51);
    flash.style.opacity = f2(fl);
    if (fl > 0) {
      flashWord.style.opacity = f2(bell(p, 0.452, CUT, 0.492));
      flashWord.style.transform = `scale(${f2(lerp(0.72, 1.28, norm(p, 0.44, 0.51)))})`;
      stageInner.style.transform = fl > 0.2 && !reduce
        ? `translate(${f1((Math.random() - 0.5) * 18 * fl)}px,${f1((Math.random() - 0.5) * 18 * fl)}px)` : '';
    } else if (stageInner.style.transform) stageInner.style.transform = '';

    // fire ring shockwave
    flashEmber.style.opacity = f2(bell(p, SHOCK - 0.004, SHOCK + 0.01, 0.625) * 0.42);
    if (shockT > 0 && shockT < 1) {
      const e = easeOut(shockT);
      shock.style.opacity = f2((1 - shockT) * sstep(0, 0.06, shockT));
      shock.style.transform = `scale(${f2(lerp(0.12, 7.5, e))}, ${f2(lerp(0.12, 7.5, e) * 0.5)})`;
    } else shock.style.opacity = '0';

    // R I S E assembles out of the depth, then tips back and away
    const rq = norm(p, 0.685, 0.8), ex = sstep(0.815, 0.865, p);
    riseEls.forEach((el, i) => {
      const lt = easeOut(norm(rq, i * 0.1, i * 0.1 + 0.6));
      if (lt <= 0 || ex >= 1) { el.style.opacity = '0'; return; }
      const r = riseSeeds[i];
      const tx = lerp(r.x * W, 0, lt), ty = lerp(r.y * H, 0, lt) - ex * H * 0.5;
      const tz = lerp(-2600, 0, lt) - ex * 1600;
      el.style.transform = `translate3d(${f1(tx)}px,${f1(ty)}px,${f1(tz)}px) rotateX(${f1(lerp(r.rx, 0, lt) + ex * 55)}deg) rotateY(${f1(lerp(r.ry, 0, lt))}deg)`;
      el.style.opacity = f2(lt * (1 - ex));
    });

    // index: the film shrinks into one tile among the work
    const iq = easeInOut(norm(p, 0.86, 0.97));
    const drift = norm(p, 0.975, 1);
    filmEl.style.transform = `translateX(-50%) translate3d(${f1(S.smx * -14 * iq)}px,${f1(-drift * H * 0.08)}px,0) scale(${(lerp(1, 0.36, iq)).toFixed(4)})`;
    filmEl.style.setProperty('--f', f1(lerp(baseFeather, 0, iq)) + '%');
    vignette.style.opacity = f2(1 - iq * 0.7);
    ambientEl.style.opacity = f2(0.5 * (1 - iq * 0.75));

    const q = norm(p, 0.865, 0.975);
    indexName.style.opacity = f2(q * 0.9);
    if (q > 0) indexName.style.transform = `translate(-50%,-50%) translate3d(${f1(S.smx * -26)}px,${f1(S.smy * -14 - drift * H * 0.1)}px,0) scale(${f2(lerp(1.35, 1, easeOut(q)))})`;
    tilesEl.classList.toggle('is-live', q > 0.7);
    const TP = 1200;
    for (const tl of tiles) {
      const tq = easeOut(norm(q, tl.d, tl.d + 0.55));
      if (tq <= 0) { if (tl.vis) { tl.el.style.opacity = '0'; tl.vis = false; } continue; }
      tl.vis = true;
      const z = lerp(-3200, tl.z, tq) + drift * 500 * (1 + tl.d);
      const k = (TP - z) / TP;
      const x = tl.x * W * k + S.smx * (30 + tl.d * 90);
      const y = (tl.y * H - drift * H * (0.12 + tl.d * 0.2)) * k + S.smy * (20 + tl.d * 60);
      tl.el.style.opacity = f2(tq);
      tl.el.style.transform = `translate(-50%,-50%) translate3d(${f1(x)}px,${f1(y)}px,${f1(z)}px) rotateY(${f2(S.smx * -9)}deg) rotateX(${f2(S.smy * 7)}deg)`;
    }

    // one-shot hits when crossing the cut and the shockwave going down
    if (S.lastP < CUT && p >= CUT && p - S.lastP < 0.05) impact(1);
    if (S.lastP < SHOCK && p >= SHOCK && p - S.lastP < 0.05) impact(0.7);
    S.lastP = p;
    S.storyP = p;
  }

  function impact(power) {
    if (!reduce) {
      stageInner.classList.remove('is-shake');
      void stageInner.offsetWidth;
      stageInner.classList.add('is-shake');
    }
    hud.classList.remove('is-pulse');
    void hud.offsetWidth;
    hud.classList.add('is-pulse');
  }

  // ---------- work: left → right case deck ----------
  // The sequence reads 01 → 02 → 03 from left to right. Each next case
  // waits just outside the right edge, so advancing through the deck
  // follows the same left-to-right direction as the index.
  function updateStackedWork() {
    // Phones scroll the cards vertically. Follow the case nearest the middle
    // of the viewport so the fixed HUD keeps a truthful reading.
    const mid = S.H * 0.5;
    let best = 0;
    let bestDist = Infinity;
    screens.forEach((sc, i) => {
      const r = sc.el.getBoundingClientRect();
      const center = r.top + Math.min(r.height, S.H) * 0.5;
      const dist = Math.abs(center - mid);
      if (dist < bestDist) { bestDist = dist; best = i; }
    });
    setWorkCase(best);
  }

  function updateWork() {
    const L = layout.work;
    if (!L) return;
    if (stackedWork.matches) {
      if (S.y + S.H >= L.top && S.y <= L.top + L.h) updateStackedWork();
      return;
    }
    if (S.y + S.H < L.top || S.y > L.top + L.h) return;
    const w = clamp((S.y - L.top) / (L.h - S.H));
    const n = screens.length;
    if (reduce) {
      setWorkCase(norm(w, 0, 0.88) * (n - 1));
      return;
    }
    const k = norm(w, 0, 0.88) * (n - 1);
    setWorkCase(k);
    screens.forEach((sc, i) => {
      const d = k - i;
      if (d < -1.1 || d > 1.1) {
        if (sc.vis) { sc.el.style.visibility = 'hidden'; sc.el.style.pointerEvents = 'none'; sc.el.inert = true; sc.vis = false; }
        return;
      }
      if (!sc.vis) { sc.el.style.visibility = 'visible'; sc.vis = true; }
      const ad = Math.abs(d);
      const e = easeInOut(clamp(ad));
      // Cases read left → right: the next case waits off the right edge,
      // while passed cases clear to the left.
      const tx = d > 0 ? -e * 105 : e * 105;
      const ry = d > 0 ? e * 7 : -e * 7;
      const scale = lerp(1, 0.94, e);
      const dim = e * (d > 0 ? 0.6 : 0.48);
      const focus = 1 - clamp(ad);
      sc.el.style.transform = `translate3d(${f2(tx)}%,0,0) rotateY(${f1(ry)}deg) scale(${scale.toFixed(3)})`;
      // Keep the incoming case above the outgoing sheet while they cross.
      sc.el.style.zIndex = d > 0 ? '1' : '2';
      sc.el.style.setProperty('--dim', f2(dim));
      sc.el.style.setProperty('--focus', f2(focus));
      sc.el.style.pointerEvents = focus > 0.55 ? 'auto' : 'none';
      sc.el.inert = focus <= 0.55;
      // Inner layers trail opposite the travel so the slide keeps its depth.
      const lag = clamp(ad) * 26;
      sc.copy.style.transform = `translate3d(${f1(lag)}px,0,0)`;
      sc.figure.style.transform = `translate3d(${f1(lag * 1.9)}px,0,0)`;
      sc.ghost.style.transform = `translateY(-50%) translate3d(${f1(lag * 3)}px,0,0)`;
      sc.title.style.transform = `skewX(${f2(clamp(-S.vel * 0.08, -5, 5))}deg)`;
      sc.stamp.style.transform = `rotate(${f1(S.y * 0.055 + i * 38)}deg)`;
    });
  }

  // ---------- about ----------
  function updateAbout() {
    const L = layout.about;
    if (S.y + S.H < L.top || S.y > L.top + L.h) return;
    const m = norm(S.y, L.top - S.H * 0.7, L.top + L.h * 0.5 - S.H * 0.35);
    const N = words.length;
    const head = m * (N + 5);
    for (let i = 0; i < N; i++) {
      const o = Math.round(lerp(0.38, 1, clamp((head - i) / 5)) * 50) / 50;
      if (o !== words[i].o) { words[i].o = o; words[i].el.style.opacity = o; }
    }
  }

  // ---------- marquee: speeds up and flips with your scroll ----------
  let marqueeDir = 1;
  function updateMarquee(dt) {
    if (Math.abs(S.vel) > 0.5) marqueeDir = S.vel > 0 ? 1 : -1;
    const speed = (reduce ? 0 : 0.7) + Math.min(Math.abs(S.vel), 80) * 0.35;
    for (const m of marquees) {
      if (!m.half) continue;
      m.x += speed * m.dir * marqueeDir * (dt / 16.67);
      if (m.x <= -m.half) m.x += m.half;
      if (m.x > 0) m.x -= m.half;
      m.track.style.transform = `translate3d(${f1(m.x)}px,0,0)`;
    }
  }

  // ---------- portal: doorway threshold ----------
  function updatePortal() {
    const L = layout.portal;
    if (S.y + S.H < L.top || S.y > L.top + L.h) { S.portalOpen = 0; return; }
    const w = clamp((S.y - L.top) / (L.h - S.H));
    filmPortal.render(norm(w, 0.02, 0.76) * (PORTAL_N - 1));

    const push = sstep(0.76, 1, w);
    portalCanvas.style.transform = `scale(${(1 + push * 0.72).toFixed(4)}) translate3d(${f1(S.smx * -10)}px,${f1(S.smy * -8)}px,0)`;

    // the tunnel shows while the door opens, steps aside while he walks out,
    // then returns and speeds up as you push through the door yourself
    const open = Math.max(sstep(0.1, 0.24, w) * (1 - sstep(0.4, 0.52, w)), sstep(0.78, 0.9, w));
    S.portalOpen = Math.max(open, sstep(0.1, 0.3, w) * (1 - sstep(0.9, 1, w)));
    const rush = w * 2.4 + push * 3;
    for (let i = 0; i < arches.length; i++) {
      const a = arches[i];
      const z = -3600 + fract(i / arches.length + rush + S.t * 0.012) * 4300;
      const o = open * sstep(-3600, -2300, z) * (1 - sstep(220, 680, z));
      a.el.style.opacity = f2(o);
      if (o > 0) a.el.style.transform = `translate3d(${f1(S.smx * -40)}px,${f1(S.smy * -26)}px,${f1(z)}px)`;
    }

    for (const l of portalLines) {
      const t = norm(w, l.a, l.b);
      const o = sstep(0, 0.25, t) * (1 - sstep(0.75, 1, t));
      l.el.style.opacity = f2(o);
      l.el.style.transform = `translate3d(-50%,${f1(lerp(50, -50, t))}px,0)`;
    }

    const c = sstep(0.8, 0.9, w);
    portalCta.style.opacity = f2(c);
    portalCta.style.transform = `translateY(${f1((1 - c) * 50)}px)`;
    portalCta.classList.toggle('is-live', c > 0.5);
  }

  // ---------- HUD ----------
  const CHAPTERS = ['The brief', 'Clarity', 'The noise', 'Structure', 'Index', 'Selected work', 'Approach', 'Threshold', 'Contact'];
  const hudState = { ch: -1, read: '', bar: -1 };
  function updateHud() {
    const L = layout.story;
    const mid = S.y + S.H * 0.5;
    const p = clamp((S.y - L.top) / (L.h - S.H));
    let ch;
    if (mid < L.top + L.h) ch = p < 0.44 ? 0 : p < 0.5 ? 1 : p < 0.66 ? 2 : p < 0.86 ? 3 : 4;
    else if (mid < layout.about.top) ch = 5;
    else if (mid < layout.portal.top) ch = 6;
    else if (mid < layout.contact.top) ch = 7;
    else ch = 8;

    if (ch !== hudState.ch) {
      hudState.ch = ch;
      hudNum.textContent = String(ch + 1).padStart(2, '0');
      hudName.textContent = CHAPTERS[ch];
    }
    const total = document.documentElement.scrollHeight - S.H;
    const pct = clamp(S.y / total);
    let read;
    if (ch <= 1) read = `Clarity ${Math.round(lerp(0, 100, clamp(p / CUT)))}%`;
    else if (ch <= 3) read = 'System focus';
    else if (ch === 4) read = 'Index of work';
    else if (ch === 5) read = `Case ${(S.workCase || 0) + 1} of 3`;
    else read = `${Math.round(pct * 100)}% read`;
    if (read !== hudState.read) { hudState.read = read; hudRead.textContent = read; }
    const b = Math.round(pct * 1000);
    if (b !== hudState.bar) { hudState.bar = b; hudBar.style.transform = `scaleX(${b / 1000})`; }
  }

  // ---------- pointer tracking for 3D camera parallax ----------
  addEventListener('pointermove', (e) => {
    S.cx = e.clientX; S.cy = e.clientY;
    S.mx = (e.clientX / S.W) * 2 - 1;
    S.my = (e.clientY / S.H) * 2 - 1;
  }, { passive: true });

  // ---------- magnetic buttons ----------
  if (fine) {
    $$('.magnet').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
        el.classList.add('is-pull');
        el.style.transform = `translate(${f1(x * 0.22)}px,${f1(y * 0.34)}px)`;
      });
      el.addEventListener('pointerleave', () => { el.classList.remove('is-pull'); el.style.transform = ''; });
    });
  }

  // ---------- smooth scroll ----------
  const lenis = typeof window.Lenis === 'function'
    ? new window.Lenis({
      duration: 1.3,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: !reduce,
      wheelMultiplier: 0.85,
      touchMultiplier: 1.4,
    })
    : null;
  // handy from the console: freefall.jump('work'), freefall.step() renders one frame
  window.freefall = { lenis, jump: (key) => jump(key), step: () => step(performance.now()) };

  // ---------- navigation ----------
  const nav = $('.nav');
  const menu = $('#menu');
  const menuBtn = $('#menuBtn');
  const menuImg = $('.menu-preview img');
  const menuLinks = $$('.menu-list a');

  function setMenu(open) {
    if (open === html.classList.contains('menu-open')) return;
    html.classList.toggle('menu-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-hidden', String(!open));
    menu.inert = !open;
    menuBtn.textContent = open ? 'Close' : 'Menu';
    if (open) {
      if (lenis && S.entered) lenis.stop();
      requestAnimationFrame(() => menuLinks[0]?.focus());
    } else {
      if (lenis && S.entered) lenis.start();
      menuBtn.focus();
    }
  }
  menuBtn.addEventListener('click', () => setMenu(!html.classList.contains('menu-open')));
  addEventListener('keydown', (e) => {
    if (!html.classList.contains('menu-open')) return;
    if (e.key === 'Escape') { setMenu(false); return; }
    if (e.key !== 'Tab' || !menuLinks.length) return;
    const first = menuLinks[0], last = menuLinks[menuLinks.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !menu.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !menu.contains(active))) { e.preventDefault(); first.focus(); }
  });
  menuLinks.forEach((a) => {
    const preview = () => { menuImg.src = a.dataset.img; };
    a.addEventListener('pointerenter', preview);
    a.addEventListener('focus', preview);
  });

  function targetY(key) {
    if (key === 'top') return 0;
    if (key.startsWith('story:')) {
      const L = layout.story;
      return L.top + parseFloat(key.slice(6)) * (L.h - S.H);
    }
    if (key.startsWith('case:')) {
      const L = layout.work;
      const i = +key.slice(5);
      if (stackedWork.matches || reduce) {
        // Stacked cards have no deck progress; land the case just below the nav.
        const r = screens[i].el.getBoundingClientRect();
        return scrollY + r.top - 72;
      }
      return L.top + (i / (screens.length - 1)) * 0.88 * (L.h - S.H);
    }
    if (key === 'contact') return document.documentElement.scrollHeight - S.H;
    return layout[key] ? layout[key].top : 0;
  }
  function jump(key) {
    if (!S.entered) return;
    const y = targetY(key);
    const dist = Math.abs(y - scrollY);
    if (lenis) lenis.scrollTo(y, { duration: clamp((dist / S.H) * 0.22, 1.2, 5), easing: easeInOut, force: true });
    else scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
  }
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    const a = e.target.closest('[data-jump]');
    if (!go && !a) return;
    e.preventDefault();
    if (html.classList.contains('menu-open')) setMenu(false);
    if (go) {
      const g = go.dataset.go;
      jump(/^\d+$/.test(g) ? 'case:' + g : g);
    } else jump(a.dataset.jump);
  });

  // ---------- immediate frame preload (no blocking loader) ----------
  $$('.hn').forEach((el, i) => { el.style.transitionDelay = `${0.15 + i * 0.05}s`; });
  fall.load(8).then(() => portal.load(4));

  // ---------- main loop ----------
  buildWorld();
  measure();
  addEventListener('resize', () => { clearTimeout(measure.t); measure.t = setTimeout(measure, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  addEventListener('load', measure);
  const onWorkMode = () => { resetWorkLayout(); measure(); };
  if (stackedWork.addEventListener) stackedWork.addEventListener('change', onWorkMode);
  else if (stackedWork.addListener) stackedWork.addListener(onWorkMode);

  let last = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    step(now);
  }
  function step(now) {
    const dt = Math.min(64, now - last);
    last = now;
    if (lenis) lenis.raf(now);
    const y = window.scrollY;
    S.vel = lerp(S.vel, y - S.y, 0.3);
    S.y = y;
    S.t = now / 1000;
    // On phones the fixed header becomes a solid scrim once content can pass
    // underneath it; the hero itself keeps the lighter gradient.
    nav.classList.toggle('is-solid', S.y > 32);
    if (!fine) { S.mx = Math.sin(S.t * 0.4) * 0.35; S.my = Math.cos(S.t * 0.3) * 0.25; }
    S.smx = lerp(S.smx, S.mx, 0.06);
    S.smy = lerp(S.smy, S.my, 0.06);

    updateStory();
    updateWork();
    updateAbout();
    updateMarquee(dt);
    updatePortal();
    updateHud();
  }
  requestAnimationFrame(loop);
})();
