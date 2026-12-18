// Building blocks for the scenes. Every value is a pure function of the time t (engine.js): no CSS transitions, no
// timers. Scenes never type a time by hand: they take it from the page (s.t(seconds) or s.t('spoken word')).
// Elements live on "panels" (full-frame layers). A panel without bg is transparent: the living background
// (kulisse.js) shows through and text on it is light (.nacht). Panels change with whip pans (motion blur), not slides.
(function () {
  const { D, world, stage, node, El, Track, spring, sfx, GLOBAL, waitImg, cam, shake, cue } = window.M;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const FREE = [];
  const USED = new Set();   // every photo a scene or the background shows: a sources page can credit exactly these
  const px = (v) => (typeof v === 'number' ? v + 'px' : v);

  // ---------------- pages and scenes ----------------
  // A scene is SZENEN[page id] = (s) => { ... }. s.t(x, off): x = seconds from the page start, or a phrase that is
  // spoken on this page (its first word; needs a recording in ton/). s.cue(phrase, k, off): the k-th time it is said.
  const SZENEN = (window.SZENEN = {});
  function seite(id) {
    const p = D.pages.find((q) => q.id === id);
    if (!p) throw new Error('no page ' + id);
    const s = { p, id, n: p.n, a: p.start, end: p.start + p.dur, dur: p.dur };
    s.cue = (phrase, k = 0, off = 0) => {
      if (!p.words.length) { window.MISSING_CUES.push(`${id}: cue "${phrase}" but this page has no recording (ton/${id}.*): use s.t(seconds)`); return p.start + off; }
      return cue(p.n, phrase, k, off);
    };
    s.t = (x, off = 0) => (typeof x === 'number' ? p.start + x + off : s.cue(x, 0, off));
    return s;
  }
  window.buildScenes = function () {
    for (const p of D.pages) {
      const f = SZENEN[p.id];
      if (!f) { window.MISSING_CUES.push(`page ${p.n}: no scene SZENEN.${p.id} in szenen.js`); continue; }
      f(seite(p.id));
    }
  };

  // ---------------- lifetime of one element ----------------
  // enter: none | fade | pop | up | down | left | right | drop | stamp | swing ; exit: fade | none | down | left | shrink
  function live(n, t0, t1, o = {}) {
    if (!(t1 > t0)) throw new Error(`live: no valid end (${t0} .. ${t1}) for "${(n.textContent || n.className).slice(0, 40)}"`);
    const e = new El(n), r = o.rot || 0, ent = o.enter || 'pop';
    e.init({ rot: r });
    if (ent === 'fade') e.init({ op: 0 }).to(t0, { op: 1 }, { out: o.fadeIn || 0.4 });
    else if (ent === 'pop') e.init({ op: 0, sc: 0.55, rot: r + (o.spin === undefined ? 7 : o.spin) }).to(t0, { sc: 1, rot: r }, { w: 15, z: 0.6 }).to(t0, { op: 1 }, { lin: 0.07 });
    else if (ent === 'up' || ent === 'down') { const d = (o.dy || 70) * (ent === 'up' ? 1 : -1); e.init({ op: 0, y: d }).to(t0, { y: 0 }, { w: 11, z: 0.8 }).to(t0, { op: 1 }, { lin: 0.12 }); }
    else if (ent === 'left' || ent === 'right') { const d = (o.dx || 260) * (ent === 'right' ? 1 : -1); e.init({ op: 0, x: d, rot: r + d / 80 }).to(t0, { x: 0, rot: r }, { w: 9, z: 0.78 }).to(t0, { op: 1 }, { lin: 0.1 }); }
    else if (ent === 'drop') { e.init({ y: -1250, rot: r - 9 }).to(t0, { y: 0, rot: r }, { w: 8.5, z: 0.72 }); if (!o.mute) sfx('wisch', t0, 0.8); }
    else if (ent === 'stamp') e.init({ op: 0, sc: 1.9, rot: r - 6 }).to(t0, { sc: 1, rot: r }, { w: 30, z: 0.8 }).to(t0, { op: 1 }, { lin: 0.04 });
    else if (ent === 'swing') e.init({ op: 0, y: -50, rot: r - 14 }).to(t0, { y: 0, rot: r }, { w: 9, z: 0.42 }).to(t0, { op: 1 }, { lin: 0.08 });
    let tail = 0.3;
    const ex = o.exit || 'fade';
    if (ex === 'fade') e.to(t1, { op: 0 }, { out: 0.25 });
    else if (ex === 'down') e.to(t1, { y: 80, op: 0 }, { out: 0.3 });
    else if (ex === 'shrink') e.to(t1, { sc: 0.6, op: 0 }, { out: 0.22 });
    else if (ex === 'left') { e.to(t1, { x: -2300, rot: r - 6 }, { in: 0.45 }); tail = 0.5; }
    else if (ex === 'none') tail = o.linger === undefined ? 0 : o.linger;
    const pre = ent === 'drop' ? 0.9 : 0.04;
    FREE.push({ e, t0: t0 - pre, t1: t1 + tail, shown: n.style.display });
    return e;
  }
  GLOBAL.push((t) => FREE.forEach((f) => { const on = t >= f.t0 && t < f.t1; f.e.node.style.display = on ? f.shown || '' : 'none'; if (on) f.e.apply(t); }));

  // ---------------- panels: full-frame layers, each later one lies on top ----------------
  // A panel is transparent unless o.bg is given. right / left / up are whip pans: the new panel and the one it
  // replaces move in lockstep, fast in the middle, with motion blur, like a camera flung to the next subject.
  let Z = 10;
  const PANELS = [];
  const WHIPS = [];                          // {t, axis}: kulisse.js smears the background there too
  const WHIP_PRE = 0.24, WHIP_POST = 0.28;   // s before / after the panel's start time
  const MB = [6, 12, 20, 30, 42, 56];        // motion blur steps (px), one SVG filter per step and axis
  {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), defs = document.createElementNS(NS, 'defs');
    svg.setAttribute('width', 0); svg.setAttribute('height', 0); svg.style.position = 'absolute';
    for (const L of MB) for (const ax of ['x', 'y']) {
      const f = document.createElementNS(NS, 'filter');
      f.id = `mb${ax}${L}`;
      for (const [k, v] of Object.entries(ax === 'x' ? { x: '-8%', y: '0%', width: '116%', height: '100%' } : { x: '0%', y: '-8%', width: '100%', height: '116%' })) f.setAttribute(k, v);
      const g = document.createElementNS(NS, 'feGaussianBlur');
      g.setAttribute('stdDeviation', ax === 'x' ? `${L} 0` : `0 ${L}`);
      f.appendChild(g); defs.appendChild(f);
    }
    svg.appendChild(defs); stage.appendChild(svg);
  }
  const whipU = (t, tc) => { const x = clamp((t - (tc - WHIP_PRE)) / (WHIP_PRE + WHIP_POST), 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  // offset of a panel from its whips at time t: entering from (dx, dy) to 0, leaving from 0 to (-dx, -dy)
  const whipAt = (W, t) => { let x = 0, y = 0; for (const w of W) { const u = whipU(t, w.tc), k = w.ein ? 1 - u : -u; x += w.dx * k; y += w.dy * k; } return [x, y]; };
  // the motion blur filter for a move of d px in one frame on an axis (a 180° shutter smears half the move; the
  // gaussian's deviation is about a third of the smear)
  const mbFilter = (d, ax) => {
    const want = Math.min(MB[MB.length - 1], Math.abs(d) * 0.16);
    if (want < MB[0] * 0.6) return 'none';
    let L = MB[0]; for (const m of MB) if (Math.abs(m - want) < Math.abs(L - want)) L = m;
    return `url(#mb${ax}${L})`;
  };
  // enter: right | left | up (whips) | cut | iris | zoom ; bg: 'paper' | 'dark' | css colour | none (transparent)
  function panel(t0, t1, o = {}) {
    const opak = o.bg !== undefined;
    const cls = !opak ? 'full nacht' : o.bg === 'paper' ? 'full paper' : 'full';
    const n = node(world, cls, { zIndex: o.z || ++Z, background: o.bg === 'dark' ? '#16191F' : opak && o.bg !== 'paper' ? o.bg : undefined });
    if (opak && o.shadow !== false) n.style.boxShadow = '0 0 80px rgba(10,12,18,.45)';
    const e = new El(n), ent = o.enter || 'right', linger = o.linger === undefined ? 1.0 : o.linger;
    const P = { n, e, t0, t1, opak, whips: [], end: t1 + linger };
    const whip = { right: [1920, 0], left: [-1920, 0], up: [0, 1080] }[ent];
    if (whip) {
      // the panels this one replaces leave in lockstep
      for (const q of PANELS) if (q.t0 < t0 - 0.05 && q.end > t0 && !q.weg) { q.whips.push({ tc: t0, dx: whip[0], dy: whip[1], ein: false }); q.weg = true; }
      P.whips.push({ tc: t0, dx: whip[0], dy: whip[1], ein: true });
      WHIPS.push({ t: t0, axis: whip[0] ? 'x' : 'y' });
      if (!o.mute) sfx('wisch', t0 - 0.1, 1);
    } else {
      // a cut, an iris or a zoom: a transparent panel that lay there goes (it would show through)
      for (const q of PANELS) if (q.t0 < t0 - 0.05 && q.end > t0 && !q.weg && !q.opak) { q.e.to(t0 + (ent === 'cut' ? 0 : 0.15), { op: 0 }, { lin: ent === 'cut' ? 0.001 : 0.3 }); q.weg = true; }
    }
    if (ent === 'zoom') { e.init({ sc: 1.3, op: 0 }).to(t0, { sc: 1 }, { w: 6, z: 1 }).to(t0, { op: 1 }, { lin: 0.25 }); if (!o.mute) sfx('whoosh', t0, 0.8); }
    else if (ent === 'iris') {
      const r = new Track(0).to(t0, 2300, { w: 4.2, z: 1 }), [cx, cy] = o.at || [960, 540];
      e.fx.push((t) => { const v = r.at(t); n.style.clipPath = v > 2250 ? 'none' : `circle(${v.toFixed(1)}px at ${cx}px ${cy}px)`; });
      if (!o.mute) sfx('whoosh', t0, 0.9);
    }
    // whips: position and motion blur, after El.apply (which owns transform only when the panel has tracks)
    e.fx.push((t) => {
      if (!P.whips.length) return;
      const [x, y] = whipAt(P.whips, t), [x0, y0] = whipAt(P.whips, t - 1 / 30);
      n.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` + (e.tr.sc ? ` scale(${e.v('sc', t).toFixed(4)})` : '');
      const dx = x - x0, dy = y - y0;
      n.style.filter = Math.abs(dx) >= Math.abs(dy) ? mbFilter(dx, 'x') : mbFilter(dy, 'y');
    });
    const pre = ent === 'cut' ? 0.01 : ent === 'iris' ? 0.02 : whip ? WHIP_PRE + 0.05 : 0.6;
    FREE.push({ e, t0: t0 - pre, t1: P.end, shown: '' });
    PANELS.push(P);
    return P;
  }

  // ---------------- words ----------------
  // split-flap words: each word flips down from its top hinge. x/y = left/top (o.c: centre, o.r: right), size in px
  function wort(P, t0, t1, text, x, y, size, o = {}) {
    const n = node(P.n || P, 'wort', { left: px(x), top: px(y), fontSize: size + 'px', color: o.color || 'var(--ink)', zIndex: o.z || 30, translate: o.c ? '-50% 0' : o.r ? '-100% 0' : undefined, textTransform: o.lower ? 'none' : undefined, letterSpacing: o.ls });
    const parts = text.split(' ');
    n.innerHTML = parts.map((w) => `<span>${w}</span>`).join(' ');
    const spans = [...n.children], gap = o.gap === undefined ? 0.075 : o.gap;
    const e = live(n, t0, t1, { enter: 'none', exit: o.exit || 'fade', rot: o.rot });
    e.fx.push((t) => spans.forEach((s, i) => {
      const u = t - (t0 + i * gap), a = u <= 0 ? -100 : -100 * (1 - spring(u, 15, 0.5));
      s.style.transform = `rotateX(${a.toFixed(2)}deg)`; s.style.opacity = u <= 0 ? 0 : clamp(u / 0.05, 0, 1);
    }));
    if (!o.mute) spans.forEach((_, i) => { if (i < 4) sfx('klack', t0 + i * gap, 0.55); });
    e.spans = spans;
    return e;
  }
  // a plain small line
  function zeile(P, t0, t1, text, x, y, size, o = {}) {
    const n = node(P.n || P, 'klein', { left: px(x), top: px(y), fontSize: size + 'px', color: o.color || 'var(--ink)', zIndex: o.z || 30, fontFamily: o.font, fontWeight: o.weight, translate: o.c ? '-50% 0' : undefined, letterSpacing: o.ls, textTransform: o.upper ? 'uppercase' : undefined }, text);
    return live(n, t0, t1, { enter: o.enter || 'up', dy: 24, exit: o.exit, rot: o.rot });
  }
  // highlighter swipe; x/y/w/h in the parent's pixels
  function marker(P, t, t1, x, y, w, h, o = {}) {
    const n = node(P.n || P, 'marker', { left: px(x), top: px(y), width: w + 'px', height: h + 'px', zIndex: o.z || 29, background: o.color, transform: 'skewX(-6deg)' });
    const e = new El(n); e.init({ sx: 0, rot: o.rot || -1 }).to(t, { sx: 1 }, { out: 0.32 });
    e.to(t1, { op: 0 }, { out: 0.25 });
    FREE.push({ e, t0: t - 0.02, t1: t1 + 0.3, shown: '' });
    if (!o.mute) sfx('marker', t, 0.7);
    return e;
  }
  // sign: text + optional small line under it
  function schild(P, t0, t1, text, x, y, size, o = {}) {
    const n = node(P.n || P, 'schild ' + (o.cls || ''), { left: px(x), top: px(y), fontSize: size + 'px', zIndex: o.z || 32, translate: o.c ? '-50% 0' : o.r ? '-100% 0' : undefined, width: o.w ? o.w + 'px' : undefined, whiteSpace: o.wrap ? 'normal' : undefined }, text + (o.sub ? `<small>${o.sub}</small>` : ''));
    if (!o.mute) sfx(o.sfx || 'klack', t0, 0.7);
    return live(n, t0, t1, { enter: o.enter || 'swing', exit: o.exit, rot: o.rot || 0, dx: o.dx, dy: o.dy });
  }
  // rubber stamp; centred on x/y
  let stampSeed = 1;
  function stempel(P, t, t1, text, x, y, size, color = 'var(--red)', rot = -8, o = {}) {
    stampSeed = (stampSeed * 9301 + 49297) % 233280;
    const mx = Math.round((stampSeed / 233280) * 600), my = Math.round(((stampSeed * 7) % 233280) / 233280 * 300);
    const n = node(P.n || P, 'stempel' + (o.hell ? ' hell' : ''), { left: px(x), top: px(y), fontSize: size + 'px', color, zIndex: o.z || 40, translate: '-50% -50%', WebkitMaskPosition: `${-mx}px ${-my}px`, background: o.bg }, text);
    if (!o.mute) { sfx('stempel', t, o.gain || 1); shake(t, o.shake === undefined ? 7 : o.shake); }
    return live(n, t, t1, { enter: 'stamp', exit: o.exit || 'fade', rot });
  }
  // a label; o.dunkel: dark chip, else paper
  function chip(P, t0, t1, text, x, y, size, o = {}) {
    const n = node(P.n || P, 'chip' + (o.dunkel ? ' dunkel' : ''), { left: px(x), top: px(y), fontSize: size + 'px', zIndex: o.z || 31, translate: o.c ? '-50% 0' : undefined, background: o.bg, color: o.color }, text);
    if (!o.mute) sfx(o.sfx || 'pop', t0, 0.5);
    return live(n, t0, t1, { enter: o.enter || 'pop', exit: o.exit, rot: o.rot || 0, dx: o.dx, dy: o.dy, spin: o.spin });
  }

  // ---------------- paper and forms ----------------
  function blatt(P, t0, t1, x, y, w, h, o = {}) {
    const n = node(P.n || P, 'blatt', { left: px(x), top: px(y), width: w + 'px', height: h + 'px', zIndex: o.z || 20 });
    const e = live(n, t0, t1, { enter: o.enter || 'drop', exit: o.exit || 'none', rot: o.rot || 0, dx: o.dx, linger: o.linger, mute: o.mute });
    return { n, e };
  }
  // a form field; the value is typed in from t (Courier, ink blue). o.box: every character in its own box
  function feld(P, t, t1, x, y, w, label, value, o = {}) {
    const size = o.size || 44, n = node(P.n || P, 'feld', { left: px(x), top: px(y), width: w + 'px', zIndex: o.z || 26 });
    node(n, 'l', {}, label);
    const v = node(n, 'v' + (o.box ? ' box' : ''), { fontSize: size + 'px', color: o.color });
    const chars = [...value], cps = o.cps || 26, t2 = o.tType === undefined ? t + 0.25 : o.tType;
    if (o.box) v.innerHTML = chars.map((ch) => `<i>${ch === ' ' ? '&nbsp;' : ch}</i>`).join('');
    const boxes = o.box ? [...v.children] : null;
    const e = live(n, t, t1, { enter: o.enter || 'fade', fadeIn: 0.2, exit: o.exit || 'fade' });
    e.fx.push((tt) => {
      const k = clamp(Math.floor((tt - t2) * cps) + 1, 0, chars.length);
      if (boxes) boxes.forEach((b, i) => { b.style.color = i < k ? '' : 'transparent'; });
      else { const s = chars.slice(0, k).join(''); if (v.textContent !== s) v.textContent = s || '\u00a0'; }
    });
    if (!o.mute) for (let i = 0; i < chars.length; i += 2) sfx('tipp', t2 + i / cps, 0.45);
    e.done = t2 + chars.length / cps;
    return e;
  }
  // a check box that gets its tick at t
  function haken(P, t, t1, x, y, o = {}) {
    const n = node(P.n || P, 'haken', { left: px(x), top: px(y), zIndex: o.z || 27, borderColor: o.color });
    n.innerHTML = `<svg width="46" height="46" viewBox="0 0 46 46" style="position:absolute;left:-3px;top:-3px"><path d="M9 24 L19 34 L40 6" fill="none" stroke="${o.tick || 'var(--green)'}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="60" stroke-dashoffset="60"/></svg>`;
    const path = n.querySelector('path'), d = new Track(60).to(t, 0, { out: 0.3 });
    const e = live(n, o.t0 === undefined ? t - 0.4 : o.t0, t1, { enter: 'fade', exit: o.exit });
    e.fx.push((tt) => { path.setAttribute('stroke-dashoffset', d.at(tt).toFixed(1)); });
    if (!o.mute) sfx('stift', t, 0.8);
    return e;
  }

  // ---------------- pictures ----------------
  // the picture fills its box (cover), with a slow zoom (kb per second) and a focus point that can move:
  // returned z / fx / fy are Tracks, e.g. b.z.to(t, 1.4) pushes into the picture at t
  function picture(P, t0, t1, box, o, setSrc) {
    const [x, y, w, h] = box;
    const n = node(P.n || P, 'bild', { left: px(x), top: px(y), width: w + 'px', height: h + 'px', zIndex: o.z || 15, borderRadius: o.radius ? o.radius + 'px' : undefined, boxShadow: o.shadow === false ? undefined : '0 40px 70px -40px rgba(10,14,20,.75)' });
    const im = document.createElement('img'); n.appendChild(im);
    // a second picture on top of the first, for clips: the next frame, at the weight setSrc gives it (smooth slow motion)
    const im2 = o.blend ? n.appendChild(document.createElement('img')) : null;
    if (im2) im2.style.opacity = 0;
    if (o.filter) { im.style.filter = o.filter; if (im2) im2.style.filter = o.filter; }
    const f = o.focus || [0.5, 0.5], z = new Track(o.zoom || 1.04), fx = new Track(f[0]), fy = new Track(f[1]), kb = o.kb === undefined ? 0.012 : o.kb;
    let rahmen = null;
    if (o.rahmen) rahmen = node(n, 'rahmen', { left: 0, top: 0, width: w + 'px', height: h + 'px' });
    const e = live(n, t0, t1, { enter: o.enter || 'fade', exit: o.exit || 'fade', rot: o.rot, dx: o.dx, dy: o.dy, linger: o.linger, mute: o.mute });
    e.fx.push((t) => {
      const size = setSrc(t, im, im2); if (!size) return;
      const [iw, ih] = size, s = Math.max(w / iw, h / ih) * (z.at(t) + kb * Math.max(0, t - t0)), W = iw * s, H = ih * s;
      const tr = `translate(${((w - W) * clamp(fx.at(t), 0, 1)).toFixed(2)}px,${((h - H) * clamp(fy.at(t), 0, 1)).toFixed(2)}px)`;
      for (const q of im2 ? [im, im2] : [im]) { q.style.width = W.toFixed(1) + 'px'; q.style.height = H.toFixed(1) + 'px'; q.style.transform = tr; }
    });
    return { n, e, z, fx, fy, im, rahmen };
  }
  // a photo of material/ (id = file name without extension, see prep.py)
  function bild(P, t0, t1, src, box, o = {}) {
    if (!D.photos[src]) { window.MISSING_CUES.push(`bild: no photo "${src}" (material/${src}.jpg?)`); return picture(P, t0, t1, box, o, () => null); }
    USED.add(src);
    let set = false;
    return picture(P, t0, t1, box, o, (t, im) => { if (!set) { im.src = `assets/fotos/${src}.jpg`; set = true; waitImg(im); } return D.photos[src]; });
  }

  // ---------------- clips: smooth slow motion ----------------
  // A slowed clip that shows the nearest source frame moves in steps (a frame stands for 2 to 6 film frames: it
  // "lags"). So the position in the clip is continuous: the picture is the dense frame (glatt_prep.py: DICHTE frames
  // per source frame, by motion interpolation) at that position, blended with the next dense frame by the remainder.
  const DICHTE = 4;   // must match glatt_prep.py
  // clip stretches with people in them who did not agree to be filmed: no frame below D.privat[id] is ever shown
  const PRIVAT = D.privat || {};
  const privatFehler = new Set();
  function privat(id, pos, wer) {
    const lo = PRIVAT[id] || 1;
    if (pos < lo - 1e-6 && !privatFehler.has(wer)) { privatFehler.add(wer); window.MISSING_CUES.push(`${wer}: ${id} frame ${pos.toFixed(1)} < ${lo} (PRIVAT in skript.py)`); }
    return Math.max(lo, pos);
  }
  // the two pictures and the weight of the second for source position pos (1..frames)
  function dicht(id, pos) {
    const C = D.clips[id], last = window.DICHT_N && window.DICHT_N[id];
    if (!last) { window.MISSING_CUES.push(`no dense frames for ${id}: run glatt_prep.py`); return [`assets/clips/${id}/f_0001.jpg`, `assets/clips/${id}/f_0001.jpg`, 0]; }
    const d = 1 + (clamp(pos, 1, C.frames) - 1) * DICHTE, a = Math.min(last, Math.floor(d)), b = Math.min(last, a + 1);
    const f = (k) => `assets/dicht/${id}/d_${String(k).padStart(5, '0')}.jpg`;
    return [f(a), f(b), b > a ? d - a : 0];
  }
  function setPic(im, src) { if (im.getAttribute('src') !== src) { im.setAttribute('src', src); waitImg(im); } }
  // a clip stretch: forward, slowed (rate), backwards at the end, never a jump; o.at(t) -> source position instead
  function clip(P, t0, t1, id, box, o = {}) {
    const C = D.clips[id]; if (!C) throw new Error('no clip ' + id + ' (CLIPS in skript.py, ids are <name>_<k>)');
    const span = C.frames - 1, rate = o.rate || 0.85, f0 = o.from === undefined ? 0 : o.from * 30;
    return picture(P, t0, t1, box, { kb: 0.006, ...o, blend: true }, (t, im, im2) => {
      let pos;
      if (o.at) pos = clamp(o.at(t), 1, C.frames);
      else { const k = Math.max(0, f0 + (t - t0) * 30 * rate), ph = k % (2 * span); pos = 1 + (ph <= span ? ph : 2 * span - ph); }
      pos = privat(id, pos, `clip ${id} at ${t0.toFixed(1)} s`);
      const [a, b, w] = dicht(id, pos);
      setPic(im, a);
      if (w > 0.02) { setPic(im2, b); im2.style.opacity = w.toFixed(3); } else im2.style.opacity = 0;
      return C.size;
    });
  }
  // a postcard that flips over onto the table; caption typed below the picture
  function postkarte(P, t0, t1, src, x, y, w, caption, o = {}) {
    USED.add(src);
    const [iw, ih] = D.photos[src], h = Math.round((w - 36) * ih / iw) + 82;
    const outer = node(P.n || P, 'abs', { left: px(x), top: px(y), width: w + 'px', height: h + 'px', zIndex: o.z || 22, perspective: '1600px' });
    const card = node(outer, 'karte_pk', { left: 0, top: 0, width: w + 'px', height: h + 'px', transformOrigin: '50% 50%' });
    const img = document.createElement('img'); img.src = `assets/fotos/${src}.jpg`; Object.assign(img.style, { display: 'block', width: (w - 36) + 'px', height: (h - 82) + 'px', objectFit: 'cover', filter: o.filter || 'sepia(.25) contrast(1.05)' });
    card.appendChild(img); waitImg(img);
    const cap = node(card, 'cap', {}, '');
    const e = live(outer, t0, t1, { enter: 'none', exit: o.exit || 'fade', rot: o.rot || 0, linger: o.linger });
    const ry = new Track(92).to(t0, 0, { w: 7, z: 0.7 }), ty = new Track(-120).to(t0, 0, { w: 7, z: 0.8 });
    const chars = [...(caption || '')], tc = o.tCap === undefined ? t0 + 0.6 : o.tCap;
    e.fx.push((t) => {
      card.style.transform = `translateY(${ty.at(t).toFixed(1)}px) rotateY(${ry.at(t).toFixed(2)}deg)`;
      card.style.opacity = t < t0 ? 0 : 1;
      const k = clamp(Math.floor((t - tc) * 30) + 1, 0, chars.length), s = chars.slice(0, k).join('');
      if (cap.textContent !== s) cap.textContent = s;
    });
    if (!o.mute) sfx('wisch', t0, 0.7);
    return { e, n: outer, card, h };
  }

  // ---------------- lines and free paths ----------------
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(parent, tag, attrs) { const n = document.createElementNS(SVGNS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent.appendChild(n); return n; }
  // a straight line that draws itself from t
  function linie(P, t, t1, x1, y1, x2, y2, o = {}) {
    const n = node(P.n || P, 'abs', { left: '0px', top: '0px', width: '1px', height: '1px', zIndex: o.z || 28 });
    const svg = svgEl(n, 'svg', { width: 1, height: 1, style: 'position:absolute;left:0;top:0;overflow:visible' });
    const len = Math.max(1, Math.hypot(x2 - x1, y2 - y1));
    const l = svgEl(svg, 'line', { x1, y1, x2, y2, stroke: o.color || 'var(--ink)', 'stroke-width': o.w || 5, 'stroke-linecap': 'round', 'stroke-dasharray': `${len} ${len}`, 'stroke-dashoffset': len });
    const d = new Track(0).to(t, 1, { out: o.dur || 0.45 });
    const e = live(n, t - 0.02, t1, { enter: 'none', exit: 'fade' });
    e.fx.push((tt) => l.setAttribute('stroke-dashoffset', (len * (1 - d.at(tt))).toFixed(1)));
    return e;
  }
  // a node on its own path: path(u 0..1, t) -> {x, y, r?, s?, op?}
  function fly(P, t0, t1, n, path) {
    (P.n || P).appendChild(n); n.style.position = 'absolute';
    FREE.push({ e: { node: n, apply: (t) => { const p = path(clamp((t - t0) / (t1 - t0), 0, 1), t); n.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) rotate(${(p.r || 0).toFixed(1)}deg) scale(${(p.s === undefined ? 1 : p.s).toFixed(3)})`; n.style.opacity = p.op === undefined ? 1 : p.op; } }, t0, t1, shown: '' });
  }

  // ---------------- living camera: the frame follows what the voice talks about ----------------
  // keys [[t, cx, cy, z, w?], ...] in world pixels; each zoom is a wish that fitCamera may lower (no text line cut
  // by the frame edge). Before the page ends the camera is back at 1: o.aus = time of that zoom-out (default 0.9 s
  // before the end); o.aus = 'schnitt': a jump exactly at the page end, for a page that ends in a hard cut.
  function kamera(s, keys, o = {}) {
    const p = s.p || s, end = p.start + p.dur;
    for (const [t, cx, cy, z, w] of keys) {
      if (!(t >= p.start - 0.5 && t < end)) throw new Error(`kamera ${p.id}: key at ${t} outside the page`);
      cam(t, cx, cy, z, { w: w || 4.2, z: 1 });
    }
    if (o.aus === 'schnitt') cam(end - 0.001, 960, 540, 1, { lin: 0.001 });
    else cam(o.aus === undefined ? end - 0.9 : o.aus, 960, 540, 1, { w: o.w || 4.2, z: 1 });
  }

  // ---------------- the end: a fade to black over the last ABBLENDE seconds ----------------
  const ABBLENDE = D.abblende === undefined ? 1.0 : D.abblende;
  const schwarz = node(stage, 'abs', { left: 0, top: 0, width: '1920px', height: '1080px', background: '#000', zIndex: 99, display: 'none' });
  GLOBAL.push((t) => { const u = ABBLENDE > 0 ? clamp((t - (D.total - ABBLENDE)) / ABBLENDE, 0, 1) : 0; schwarz.style.opacity = u.toFixed(3); schwarz.style.display = u > 0 ? 'block' : 'none'; });

  window.A = { USED, SZENEN, seite, DICHTE, PRIVAT, privat, dicht, setPic, PANELS, WHIPS, whipU, WHIP_PRE, WHIP_POST, mbFilter, kamera, clamp, live, panel, shake, wort, zeile, marker, chip, schild, stempel, blatt, feld, haken, bild, clip, postkarte, linie, fly, svgEl, FREE };
})();
