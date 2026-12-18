// The living background: the reason the film looks like a video and not like slides. Every page stands in front of
// a real picture (a clip or a photo from material/) that never stands still: clips play (smoothly, see bausteine.js
// clip), photos push in slowly, the whole background floats with the hand-held camera and follows the camera's
// pushes at a third of their depth (parallax). Over everything: a vignette and a little film grain.
// The background is graded dark and blurred (kulisse_prep.py), so the light words on it read.
//
// The plan lives in skript.py, per page: "kulisse": [(src, {options}), ...]. A shot:
//   src     a clip id (<name>_<k>, see CLIPS) or a photo id (file name in material/ without extension)
//   at      where the shot takes over: seconds from the page start, or a phrase spoken on the page (default: start)
//   off     seconds added to at;  sharp: the full picture instead of the blurred copy;  dark: 0..1 grade (default 0.5)
//   z       [from, to] slow push over the shot;  f: [[x, y] from, [x, y] to] focus 0..1 (default a slow pan)
//   lo, hi  clip frames to play between (forward and back);  rate: source frames per film frame (default 0.45)
(function () {
  const { D, stage, world, GLOBAL, camAt, drift, hand, handCss, cue } = window.M;
  const { USED, WHIPS, whipU, WHIP_PRE, WHIP_POST, mbFilter, privat, dicht, setPic } = window.A;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  const DARK = 0.5;
  const XF = 0.5;            // s of crossfade between two shots
  const PAR = 0.35;          // the background follows the camera's zoom at this share (depth)
  const HAND_K = 0.7, OVER = 1.045;   // the background floats less than the foreground; scaled up so the float shows no edge
  const RATE = 0.45;         // default clip speed in the background

  const root = document.createElement('div'); root.id = 'kulisse';
  stage.insertBefore(root, world);
  const camN = document.createElement('div'); camN.className = 'cam'; root.appendChild(camN);
  const grade = document.createElement('div'); grade.className = 'grade'; root.appendChild(grade);
  const vign = document.createElement('div'); vign.id = 'vignette'; stage.appendChild(vign);
  const korn = document.createElement('div'); korn.id = 'korn'; stage.appendChild(korn);

  // every shot in time order
  const SHOTS = [];
  for (const p of D.pages) {
    const plan = p.kulisse;
    if (!plan || !plan.length) { window.MISSING_CUES.push(`kulisse: page ${p.n} "${p.id}" has no background in skript.py (a flat background looks like a slide)`); continue; }
    plan.forEach(([src, o = {}]) => {
      const isClip = !!D.clips[src];
      if (!isClip && !D.photos[src]) { window.MISSING_CUES.push(`kulisse ${p.id}: no clip or photo "${src}"`); return; }
      if (!isClip) USED.add(src);   // a sources page credits it
      let t0 = p.start;
      if (typeof o.at === 'number') t0 = p.start + o.at + (o.off || 0);
      else if (typeof o.at === 'string') t0 = p.words.length ? cue(p.n, o.at, 0, o.off || 0) : (window.MISSING_CUES.push(`kulisse ${p.id}: at "${o.at}" but the page has no recording: give seconds`), p.start);
      const imgs = [0, 1].map(() => { const im = document.createElement('img'); camN.appendChild(im); return im; });
      SHOTS.push({ p, src, o, isClip, t0, imgs, k: SHOTS.length });
    });
  }
  SHOTS.sort((a, b) => a.t0 - b.t0);
  SHOTS.forEach((s, i) => { s.t1 = i + 1 < SHOTS.length ? SHOTS[i + 1].t0 : D.total + 1; });
  // DOM order = time order: a later shot fades in over the earlier one
  SHOTS.forEach((s) => s.imgs.forEach((im) => camN.appendChild(im)));
  camN.appendChild(grade);

  const smooth = (x) => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };
  const soft = (src) => `assets/kulisse/${src}.jpg`;
  const softFrame = (id, k) => `assets/kulisse/${id}/f_${String(k).padStart(4, '0')}.jpg`;

  function place(s, t, w) {
    const [a, b] = s.imgs, o = s.o;
    let size, wB = 0;
    if (s.isClip) {
      const C = D.clips[s.src], lo = o.lo || 1, hi = Math.min(o.hi || C.frames, C.frames), span = Math.max(1, hi - lo);
      const k = Math.max(0, (t - s.t0 + XF) * 30 * (o.rate || RATE)), ph = k % (2 * span);
      const pos = privat(s.src, lo + (ph <= span ? ph : 2 * span - ph), `kulisse ${s.p.id}`);
      if (o.sharp) { const [fa, fb, wb] = dicht(s.src, pos); setPic(a, fa); setPic(b, fb); wB = wb; }
      else { const fa = Math.floor(pos), fb = Math.min(C.frames, fa + 1); setPic(a, softFrame(s.src, fa)); setPic(b, softFrame(s.src, fb)); wB = fb > fa ? pos - fa : 0; }
      size = C.size;
    } else { setPic(a, o.sharp ? `assets/fotos/${s.src}.jpg` : soft(s.src)); size = D.photos[s.src]; }
    // slow push and pan over the whole shot
    const u = clamp((t - s.t0 + XF) / (s.t1 - s.t0 + XF), 0, 1);
    const z = o.z || [1.06, 1.16], f = o.f || (s.k % 2 ? [[0.58, 0.5], [0.42, 0.5]] : [[0.42, 0.5], [0.58, 0.5]]);
    const zz = z[0] + (z[1] - z[0]) * u, fx = f[0][0] + (f[1][0] - f[0][0]) * u, fy = f[0][1] + (f[1][1] - f[0][1]) * u;
    const [iw, ih] = size, sc = Math.max(1920 / iw, 1080 / ih) * zz, W = iw * sc, H = ih * sc;
    const tr = `translate(${((1920 - W) * fx).toFixed(1)}px,${((1080 - H) * fy).toFixed(1)}px)`;
    for (const im of s.isClip ? [a, b] : [a]) { im.style.display = 'block'; im.style.width = W.toFixed(1) + 'px'; im.style.height = H.toFixed(1) + 'px'; im.style.transform = tr; }
    a.style.opacity = w.toFixed(3);
    b.style.opacity = s.isClip && wB > 0.02 ? (w * wB).toFixed(3) : 0;
    if (!s.isClip) b.style.display = 'none';
  }

  GLOBAL.push((t) => {
    // shots on screen: the current one, and the one before it while the current fades in
    let dark = 0, wsum = 0;
    for (const s of SHOTS) {
      const on = t >= s.t0 - XF / 2 && t < s.t1 + XF / 2;
      if (!on) { s.imgs.forEach((im) => { im.style.display = 'none'; }); continue; }
      const w = smooth((t - (s.t0 - XF / 2)) / XF);
      // the earlier shot stays fully under the later one until it is covered
      const wOwn = t < s.t1 - XF / 2 ? w : 1;
      place(s, t, s.k === SHOTS[0].k && t < s.t0 ? 1 : wOwn);
      const d = s.o.dark === undefined ? DARK : s.o.dark, inn = smooth((t - (s.t0 - XF / 2)) / XF);
      dark = dark * (1 - inn) + d * inn; wsum = 1;
    }
    grade.style.opacity = (wsum ? dark : DARK).toFixed(3);
    // parallax: the background looks where the camera looks, with a third of its zoom
    const [cx, cy, z] = camAt(t), zb = 1 + (z * drift(t) - 1) * PAR;
    const ox = clamp(960 - cx * zb, 1920 - 1920 * zb, 0), oy = clamp(540 - cy * zb, 1080 - 1080 * zb, 0);
    camN.style.transform = `translate(${ox.toFixed(2)}px,${oy.toFixed(2)}px) scale(${zb.toFixed(4)})`;
    const [hx, hy, hr] = hand(t + 0.4, HAND_K);
    handCss(camN, hx, hy, hr, OVER);
    // a whip of the panels smears the background along the same axis
    let f = 'none';
    for (const w of WHIPS) {
      if (t < w.t - WHIP_PRE || t > w.t + WHIP_POST) continue;
      const d = (whipU(t, w.t) - whipU(t - 1 / 30, w.t)) * (w.axis === 'x' ? 1920 : 1080) * 0.45;
      f = mbFilter(d, w.axis);
    }
    camN.style.filter = f;
    // grain: one tile per frame, at a new place every frame
    const fr = Math.round(t * D.fps);
    korn.style.backgroundImage = `url(assets/korn/k${fr % 8}.png)`;
    korn.style.backgroundPosition = `${(fr * 7919) % 1280}px ${(fr * 104729) % 720}px`;
  });
})();
