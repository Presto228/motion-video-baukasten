// Deterministic motion engine. Every visual value is a pure function of the time t (seconds):
// no CSS transitions, no timers, no carried state. render.py calls window.seekAndReady(t) per frame.
(function () {
  const D = window.DATA;
  const stage = document.getElementById('stage');
  const EVENTS = (window.EVENTS = []);        // sound effects: {t, type, gain} -> sound.py
  const MISSING = (window.MISSING_CUES = []);  // speech cues that were not found -> render aborts
  const CUES = (window.CUES = []);             // every cue that was found: [page, phrase, k, position between the page's first and last word 0..1, word] -> cue_check.py
  const pending = [];                          // image decodes the next capture must wait for
  const BROKEN = (window.BROKEN = []);         // pictures that did not load: render.py stops at the first one

  // ---------------- easing: closed-form spring with a tiny overshoot ----------------
  function spring(x, w = 11, z = 0.82) {
    if (x <= 0) return 0;
    if (z >= 0.999) return 1 - Math.exp(-w * x) * (1 + w * x);   // critically damped: no overshoot
    const wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * x) * (Math.cos(wd * x) + ((z * w) / wd) * Math.sin(wd * x));
  }
  function ease(x, c) {
    if (x <= 0) return 0;
    if (c.lin) return Math.min(1, x / c.lin);
    if (c.out) { const u = Math.min(1, x / c.out); return 1 - Math.pow(1 - u, 4); }
    if (c.in) { const u = Math.min(1, x / c.in); return u * u * u; }
    return spring(x, c.w || 11, c.z || 0.82);
  }
  // A value with many targets = sum of one spring per change.
  class Track {
    constructor(v0) { this.v0 = v0; this.k = []; }
    to(t, v, c = {}) {
      // a key without a real time would silently show the element from frame 0 -> fail the render instead
      if (!Number.isFinite(t) || !Number.isFinite(v)) MISSING.push(`key with t=${t}, v=${v}`);
      this.k.push([t, v, c]); this.k.sort((a, b) => a[0] - b[0]); return this;
    }
    at(t) {
      let prev = this.v0, val = this.v0;
      for (const [tk, v, c] of this.k) { val += (v - prev) * ease(t - tk, c); prev = v; }
      return val;
    }
  }

  // ---------------- elements ----------------
  const DEF = { x: 0, y: 0, sc: 1, sx: 1, sy: 1, op: 1, bl: 0, rot: 0, cr: 1, cl: 0 };
  class El {
    constructor(node) { this.node = node; this.tr = {}; this.fx = []; }
    p(k, v0) { if (!this.tr[k]) this.tr[k] = new Track(v0 !== undefined ? v0 : DEF[k]); return this.tr[k]; }
    init(props) { for (const k in props) this.p(k, props[k]).v0 = props[k]; return this; }
    to(t, props, c) { for (const k in props) this.p(k).to(t, props[k], c); return this; }
    v(k, t) { return this.tr[k] ? this.tr[k].at(t) : DEF[k]; }
    apply(t) {
      const s = this.node.style, tr = this.tr;
      if (tr.x || tr.y || tr.sc || tr.rot || tr.sx || tr.sy) {
        const sc = this.v('sc', t);
        s.transform = `translate(${this.v('x', t).toFixed(2)}px,${this.v('y', t).toFixed(2)}px) scale(${(sc * this.v('sx', t)).toFixed(4)},${(sc * this.v('sy', t)).toFixed(4)}) rotate(${this.v('rot', t).toFixed(3)}deg)`;
      }
      if (tr.op) s.opacity = Math.max(0, Math.min(1, this.v('op', t))).toFixed(3);
      if (tr.bl) { const b = this.v('bl', t); s.filter = b > 0.05 ? `blur(${b.toFixed(2)}px)` : 'none'; }
      if (tr.cr || tr.cl) {
        const r = Math.max(0, Math.min(1, this.v('cr', t))), l = Math.max(0, Math.min(1, this.v('cl', t)));
        s.clipPath = r >= 0.999 && l <= 0.001 ? 'none' : `inset(-20% ${((1 - r) * 100).toFixed(2)}% -20% ${(l * 100).toFixed(2)}%)`;
      }
      for (const f of this.fx) f(t);
    }
  }

  function node(parent, cls, style, html) {
    const n = document.createElement('div');
    if (cls) n.className = cls;
    // undefined options are skipped: style.fontFamily = undefined would set the font "undefined" (a valid name) -> serif
    if (style) for (const k in style) if (style[k] !== undefined && style[k] !== null) n.style[k] = style[k];
    if (html !== undefined) n.innerHTML = html;
    parent.appendChild(n);
    return n;
  }

  // ---------------- speech cues ----------------
  // letters and digits of any script (Latin, Cyrillic, ...): an a-z-only rule turned a Russian cue into '' and '' matches every word
  const norm = (s) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
  function page(n) { return D.pages.find((p) => p.n === n); }   // by script number: a style sample holds only some pages
  // A cue word of 5+ letters matches any spoken word that starts with it ("Versichert" -> "Versichertenkarte"); a shorter
  // one must be the whole word ("ein" never finds "eine"/"einer", "sein" never "seine"), unless it ends in * ("Impf*").
  // Short words were the one place a prefix silently hit the wrong word: 'ein' -> 'eine', 'sein' -> 'seine'.
  // 'Dr|Doktor': either spelling matches, for a word the recogniser may write one way or the other.
  const want = (phrase) => phrase.split(/\s+/).map((alt) => alt.split('|').map((w) => { const s = norm(w); if (!s) MISSING.push(`cue "${phrase}": a word without letters`); return { s, pre: w.endsWith('*') || s.length >= 5 }; }));
  // index of the k-th place in page n where `phrase` is spoken (-1 = not found)
  function find(n, phrase, k) {
    const W = page(n).words, ws = want(phrase);
    let hit = 0;
    for (let i = 0; i + ws.length <= W.length; i++) {
      if (ws.every((alts, j) => { const s = norm(W[i + j][2]); return alts.some((w) => (w.pre ? s.startsWith(w.s) : s === w.s)); })) { if (hit === k) return i; hit++; }
    }
    return -1;
  }
  function found(n, phrase, k, i) {
    const W = page(n).words;
    CUES.push([n, phrase, k, +((W[i][0] - W[0][0]) / Math.max(0.01, W[W.length - 1][0] - W[0][0])).toFixed(4), W[i][2], +(i / Math.max(1, W.length - 1)).toFixed(4)]);
  }
  // global time when `phrase` is spoken in page n (its first word); k = which occurrence
  function cue(n, phrase, k = 0, off = 0) {
    const p = page(n), i = find(n, phrase, k);
    if (i < 0) { MISSING.push(`S${n}: "${phrase}" #${k}`); return p.start + p.lead + off; }
    found(n, phrase, k, i);
    return p.start + p.lead + p.words[i][0] + off;
  }
  // the same, one time per word of the phrase: for a caption that shows exactly the words that are spoken
  function cueWords(n, phrase, k = 0, off = 0) {
    const p = page(n), i = find(n, phrase, k), len = phrase.split(/\s+/).length;
    if (i < 0) { MISSING.push(`S${n}: "${phrase}" #${k}`); return Array(len).fill(p.start + p.lead + off); }
    found(n, phrase, k, i);
    return p.words.slice(i, i + len).map((w) => p.start + p.lead + w[0] + off);
  }
  // per-word times for a sentence that is spoken word by word, searched from time `from` on
  function say(n, sentence, from) {
    const p = page(n), W = p.words, out = [];
    let i = W.findIndex((w) => p.start + p.lead + w[0] >= from - 0.05);
    if (i < 0) i = W.length;
    let last = from;
    for (const word of sentence.split(/\s+/)) {
      const target = norm(word);
      let j = i, found = -1;
      while (j < Math.min(W.length, i + 4)) { const w = norm(W[j][2]); if (target && (w.startsWith(target.slice(0, 4)) || target.startsWith(w) && w.length > 2)) { found = j; break; } j++; }
      if (found >= 0) { last = p.start + p.lead + W[found][0]; i = found + 1; } else { last += 0.12; }
      out.push(last);
    }
    return out;
  }

  // ---------------- layers (one per page, plus free layers spanning pages) ----------------
  const LAYERS = [];
  const world = node(stage, 'world');
  function layer(start, end, opts = {}) {
    const n = node(opts.fixed ? stage : world, 'layer');
    n.style.zIndex = opts.z || 10;
    const L = { start, end, node: n, els: [], box: new El(n), keep: opts.keep };
    // between pages: the old page lifts away and goes soft, the new one settles up into focus
    if (!opts.noExit) L.box.to(end - 0.32, { op: 0, y: -34, bl: 7 }, { out: 0.3 });
    if (!opts.noEnter && start > 0.1) { L.box.init({ y: 46, op: 0, bl: 7 }); L.box.to(start - 0.02, { y: 0, op: 1, bl: 0 }, { out: 0.55 }); }
    LAYERS.push(L);
    return L;
  }

  // ---------------- hero: the one container that never cuts ----------------
  const heroNode = node(world, 'hero');
  const heroImgs = node(heroNode, 'hero-imgs');
  const hero = { box: {}, fill: {}, layers: {}, swaps: [] };
  for (const k of ['x', 'y', 'w', 'h', 'r', 'op', 'sh']) hero.box[k] = new Track({ x: 860, y: 440, w: 200, h: 200, r: 100, op: 0, sh: 0 }[k]);
  for (const k of ['r', 'g', 'b']) hero.fill[k] = new Track(255);
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  let heroLast = null, heroImg = null;
  function heroTo(t, st) {
    const c = st.c || {};
    if (st.box) {
      const [x, y, w, h, r] = st.box;
      if (heroLast && Math.hypot(x - heroLast[0], y - heroLast[1], w - heroLast[2], h - heroLast[3]) > 260 && !st.quiet) sfx('whoosh', t, 0.9);
      for (const [k, v] of Object.entries({ x, y, w, h, r })) hero.box[k].to(t, v, c);
      heroLast = st.box;
    }
    if (st.op !== undefined) hero.box.op.to(t, st.op, c);
    if (st.shadow !== undefined) hero.box.sh.to(t, st.shadow, c);
    if (st.fill) { const [r, g, b] = hex(st.fill); hero.fill.r.to(t, r, c); hero.fill.g.to(t, g, c); hero.fill.b.to(t, b, c); }
    if (st.img !== undefined && st.img === heroImg && heroImg) {
      // same picture: move the camera inside it (zoom / focus are springs too)
      const L = hero.layers[heroImg + '@' + heroImg_t];
      if (st.zoom !== undefined) L.zt.to(t, st.zoom, c);
      if (st.focus) { L.fxT.to(t, st.focus[0], c); L.fyT.to(t, st.focus[1], c); }
    } else if (st.img !== undefined && st.img !== heroImg) {
      if (heroImg) hero.layers[heroImg + '@' + heroImg_t].op.to(t + 0.12, 0, { w: 9 });
      if (st.img) {
        const id = st.img + '@' + t;
        const n = document.createElement('img');
        n.className = 'hero-img';
        const f0 = st.focus || [0.5, 0.5];
        const L = { id: st.img, node: n, op: new Track(0), t0: t, zt: new Track(st.zoom || 1.04), fxT: new Track(f0[0]), fyT: new Track(f0[1]), kb: st.kb === undefined ? 0.012 : st.kb, seq: st.seq };
        if (st.seq) { L.frames = st.seq.frames; n.src = st.seq.path(1); }
        else { n.src = `assets/${st.img}.jpg`; L.size = D.photos[st.img]; }
        if (st.seq) L.size = st.seq.size;
        L.op.to(t, 1, { w: 10 });
        heroImgs.appendChild(n);
        hero.layers[id] = L;
        heroImg_t = t;
        hero.swaps.push(t);
      }
      heroImg = st.img;
    }
  }
  let heroImg_t = 0;
  function applyHero(t) {
    const b = {}; for (const k in hero.box) b[k] = hero.box[k].at(t);
    const s = heroNode.style;
    const w = Math.max(0, b.w), h = Math.max(0, b.h);
    s.transform = `translate(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px)`;
    s.width = w.toFixed(2) + 'px'; s.height = h.toFixed(2) + 'px';
    s.borderRadius = Math.max(0, Math.min(b.r, w / 2, h / 2)).toFixed(2) + 'px';
    s.opacity = Math.max(0, Math.min(1, b.op)).toFixed(3);
    const f = ['r', 'g', 'b'].map((k) => Math.round(Math.max(0, Math.min(255, hero.fill[k].at(t)))));
    s.backgroundColor = `rgb(${f.join(',')})`;
    const sh = Math.max(0, b.sh);
    s.boxShadow = sh > 0.01 ? `0 ${Math.round(40 * sh)}px ${Math.round(80 * sh)}px -${Math.round(30 * sh)}px rgba(20,25,30,${(0.35 * sh).toFixed(3)})` : 'none';
    // content swaps behind a short blur
    let bump = 0;
    for (const ts of hero.swaps) { const x = t - ts + 0.05; if (x > 0 && x < 0.45) bump = Math.max(bump, Math.sin((Math.PI * x) / 0.45)); }
    heroImgs.style.filter = bump > 0.02 ? `blur(${(14 * bump).toFixed(2)}px)` : 'none';
    for (const id in hero.layers) {
      const L = hero.layers[id], op = Math.max(0, Math.min(1, L.op.at(t)));
      if (op <= 0.001) { L.node.style.display = 'none'; continue; }
      L.node.style.display = 'block';
      L.node.style.opacity = op.toFixed(3);
      if (L.frames) {
        // seq.sync: real time from seq.t0 (a clip with its own sound), held on the first/last frame outside it;
        // otherwise slowed b-roll, forward then backward, so it never jumps
        const S = L.seq, span = L.frames - 1;
        let idx;
        if (S.sync) idx = 1 + Math.max(0, Math.min(span, Math.round((t - S.t0) * (S.fps || 30))));
        else {
          const k = Math.max(0, (t - L.t0) * (S.fps || 30) * (S.rate || 0.6)), ph = k % (2 * span);
          idx = 1 + Math.round(ph <= span ? ph : 2 * span - ph);
        }
        const src = L.seq.path(idx);
        if (!L.node.src.endsWith(src)) { L.node.src = src; pending.push(L.node.decode().catch(() => {})); }
      }
      const [iw, ih] = L.size, z = L.zt.at(t) + L.kb * Math.max(0, t - L.t0);
      const sc = Math.max(w / iw, h / ih) * z;
      const dw = iw * sc, dh = ih * sc;
      const fx = L.fxT.at(t), fy = L.fyT.at(t);
      L.node.style.width = dw.toFixed(1) + 'px'; L.node.style.height = dh.toFixed(1) + 'px';
      L.node.style.transform = `translate(${((w - dw) * fx).toFixed(2)}px,${((h - dh) * fy).toFixed(2)}px)`;
    }
  }

  // ---------------- camera ----------------
  // Scenes ask for a push with cam(t, cx, cy, z). The zoom they ask for is a wish: fitCamera()
  // lowers it until no visible text line would sit across a frame edge (every line either fully
  // in, with a margin, or fully out). A push can therefore never cut a title in half, whatever
  // the scene asks for. render.py crop measures the result independently on screen.
  const camT = { cx: new Track(960), cy: new Track(540), z: new Track(1) };
  const CAMKEYS = (window.CAMKEYS = []);   // the pushes as the scenes asked for them (cam_check reads them)
  const CAMFIT = (window.CAMFIT = []);   // {t, want, z} per push, for inspection
  function cam(t, cx, cy, z, c = { w: 4.5, z: 1 }) { CAMKEYS.push({ t, cx, cy, z, c }); }
  const camZoom = (t) => camT.z.at(t);
  const camAt = (t) => [camT.cx.at(t), camT.cy.at(t), camT.z.at(t)];   // render.py crop: is the camera travelling?
  // a slow push-in of 2 % over every page, so no frame of the film stands still; the jump back at a page border
  // falls into the page's own transition (a whip with motion blur). window.DRIFT = 0 switches it off.
  const DRIFT = window.DRIFT === undefined ? 0.02 : window.DRIFT;
  const drift = (t) => {
    if (!DRIFT) return 1;
    const p = D.pages.find((q) => t >= q.start && t < q.start + q.dur) || D.pages[D.pages.length - 1];
    return 1 + DRIFT * Math.min(1, Math.max(0, (t - p.start) / p.dur));
  };
  // top-left offset of the world for a camera looking at (cx, cy) with zoom z, edges clamped
  const camOffset = (cx, cy, z) => [Math.min(0, Math.max(1920 - 1920 * z, 960 - cx * z)), Math.min(0, Math.max(1080 - 1080 * z, 540 - cy * z))];
  // a hand-held camera: a slow float of a few pixels and a hair of rotation, always, as if someone held the camera.
  // The world is scaled up by HAND.s about the frame centre so the float never shows a panel edge. It and the stamp
  // shakes live on the CSS properties translate / rotate / scale; transform stays the camera alone (render.py crop
  // reads the camera back from it).
  const HAND = { a: 3.2, r: 0.07, s: 1.012 };
  const hand = (t, k = 1) => [
    k * HAND.a * (0.6 * Math.sin(t * 0.83 + 1.3) + 0.3 * Math.sin(t * 1.91 + 0.4) + 0.1 * Math.sin(t * 3.7 + 2.1)),
    k * HAND.a * (0.6 * Math.sin(t * 0.71 + 2.2) + 0.3 * Math.sin(t * 1.53 + 1.1) + 0.1 * Math.sin(t * 4.1 + 0.7)),
    k * HAND.r * (0.7 * Math.sin(t * 0.57 + 0.9) + 0.3 * Math.sin(t * 1.37)),
  ];
  const SHAKES = [];
  function shake(t, a = 6) { SHAKES.push({ t, a }); }
  function shakeAt(t) {
    let dx = 0, dy = 0;
    for (const s of SHAKES) { const u = t - s.t; if (u >= 0 && u < 0.4) { const k = s.a * Math.exp(-u * 13); dx += k * Math.sin(u * 95); dy += k * Math.cos(u * 71); } }
    return [dx, dy];
  }
  // CSS translate/rotate/scale for an element with transform-origin 0 0: float (hx, hy), rotation r (deg), scale s
  // about the frame centre
  function handCss(el, hx, hy, r, s) {
    const a = (r * Math.PI) / 180, rx = s * (Math.cos(a) * 960 - Math.sin(a) * 540), ry = s * (Math.sin(a) * 960 + Math.cos(a) * 540);
    el.style.translate = `${(960 - rx + hx).toFixed(2)}px ${(540 - ry + hy).toFixed(2)}px`;
    el.style.rotate = `${r.toFixed(4)}deg`;
    el.style.scale = s.toFixed(4);
  }
  function applyCamera(t) {
    const z = camT.z.at(t) * drift(t);
    const [x, y] = camOffset(camT.cx.at(t), camT.cy.at(t), z);
    world.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${z.toFixed(4)})`;
    const [hx, hy, hr] = hand(t), [sx, sy] = shakeAt(t);
    handCss(world, hx + sx, hy + sy, hr, HAND.s);
  }

  // world-space boxes of the visible text lines at time t (camera off). Texture words bleed on purpose.
  function textBoxes(t) {
    seek(t);
    world.style.transform = 'none'; world.style.translate = world.style.rotate = world.style.scale = '';
    const out = [], walker = document.createTreeWalker(world, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim() || n.parentElement.closest('.tex')) continue;
      let op = 1;
      for (let e = n.parentElement; e && e !== world; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') { op = 0; break; }
        op *= parseFloat(cs.opacity);
      }
      if (op < 0.5) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      const b = r.getBoundingClientRect();
      // only lines that sit wholly in the frame without the camera are the camera's business
      if (b.width < 1 || b.height < 1 || b.left < 0 || b.top < 0 || b.right > 1920 || b.bottom > 1080) continue;
      out.push(b);
    }
    return out;
  }
  const CAM_MARGIN = 90, CAM_STEP = 0.25, CAM_DZ = 0.005;   // screen px kept between a line and the edge; sample step (s); zoom search step
  function framesClean(boxes, cx, cy, z) {
    const [x, y] = camOffset(cx, cy, z), m = CAM_MARGIN / z;
    const x0 = -x / z, y0 = -y / z, x1 = x0 + 1920 / z, y1 = y0 + 1080 / z;
    return boxes.every((b) => b.right < x0 || b.left > x1 || b.bottom < y0 || b.top > y1 ||                    // fully out
      (b.left >= x0 + m && b.right <= x1 - m && b.top >= y0 + m && b.bottom <= y1 - m));                    // fully in
  }
  function fitCamera() {
    CAMKEYS.sort((a, b) => a.t - b.t);
    CAMKEYS.forEach((k, i) => {
      let z = k.z;
      if (z > 1) {
        const until = i + 1 < CAMKEYS.length ? CAMKEYS[i + 1].t : D.total;
        const samples = [];
        for (let s = k.t; s < until; s += CAM_STEP) samples.push([drift(s), textBoxes(s)]);
        while (z > 1 && !samples.every(([d, boxes]) => framesClean(boxes, k.cx, k.cy, z * d))) z = Math.max(1, z - CAM_DZ);
        CAMFIT.push({ t: +k.t.toFixed(2), want: +k.z.toFixed(3), z: +z.toFixed(3) });
      }
      camT.cx.to(k.t, k.cx, k.c); camT.cy.to(k.t, k.cy, k.c); camT.z.to(k.t, z, k.c);
    });
  }

  function sfx(type, t, gain = 1) { EVENTS.push({ t: +t.toFixed(3), type, gain }); }

  // ---------------- seek ----------------
  const GLOBAL = [];   // functions (t) => void, e.g. chrome
  function seek(t) {
    applyCamera(t);
    applyHero(t);
    for (const L of LAYERS) {
      const vis = t >= L.start - 0.02 && t < L.end + 0.02;
      L.node.style.display = vis ? 'block' : 'none';
      if (!vis) continue;
      L.box.apply(t);
      for (const e of L.els) e.apply(t);
    }
    for (const g of GLOBAL) g(t);
    if (window.DEBUG) window.DEBUG(t);
  }
  window.seek = seek;
  window.seekAndReady = async function (t) {
    seek(t);
    const p = pending.splice(0);
    if (p.length) await Promise.all(p);
  };

  // a frame the next capture must wait for. A decode is also rejected when the picture is swapped for the next one
  // before it finished (fast seeks while fitCamera measures): only a picture that still has this source and did not
  // load is broken
  const waitImg = (img) => {
    const src = img.getAttribute('src');
    const same = () => img.getAttribute('src') === src;
    // (A -> B -> A within one seek burst: A's first decode is rejected while A is loading again; decode once more)
    pending.push(img.decode().catch(() => (same() ? img.decode() : null)).catch(() => { if (same() && !(img.complete && img.naturalWidth > 0)) BROKEN.push(src); }));
  };
  window.M = { D, stage, world, cam, camZoom, camAt, camOffset, drift, hand, handCss, shake, HAND, fitCamera, waitImg, node, El, Track, spring, ease, cue, cueWords, say, page, layer, heroTo, sfx, GLOBAL, LAYERS, EVENTS, hex };
})();
