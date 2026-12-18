// The scenes: one function per page of skript.py, SZENEN[id] = (s) => { ... }.
// s.a / s.end: start and end of the page (s); s.t(x): x seconds after the page start, or the moment the phrase x is
// spoken (needs a recording: s.t('Mappe')); s.cue(phrase, k, off): the k-th time it is said, shifted by off.
// The world is 1920 x 1080 px. Panels without bg are transparent: the living background of the page shows through.
// This is the demo film of the kit: three pages without voice. A real film replaces it page by page.
(function () {
  const { node } = window.M;
  const { SZENEN, USED, kamera, panel, wort, zeile, marker, chip, schild, stempel, blatt, feld, haken, bild, linie } = window.A;

  // 1 ---------- title: the camera comes out of a zoom, the words flip in, the camera leans into them
  SZENEN.titel = (s) => {
    const P = panel(s.a, s.end, { enter: 'zoom' });
    wort(P, s.t(0.4), s.end, 'Mein Praktikum', 140, 360, 200);
    zeile(P, s.t(1.4), s.end, 'Drei Wochen · ein Betrieb · viele Eindrücke', 150, 590, 48, { color: 'var(--mute)' });
    marker(P, s.t(2.0), s.end, 136, 650, 1000, 14, { color: 'rgba(255,176,0,.75)' });
    schild(P, s.t(2.6), s.end, 'Motion-Video-Baukasten', 150, 730, 46, { sub: 'Demo-Film ohne Stimme' });
    kamera(s, [[s.t(3.0), 640, 560, 1.22]]);
  };

  // 2 ---------- a form drops onto the footage and fills itself in; a picture in a frame on the left
  SZENEN.ablauf = (s) => {
    const P = panel(s.a, s.end, { enter: 'right' });                       // whip pan from the right
    wort(P, s.t(0.3), s.end, 'Der Ablauf', 110, 110, 130);
    const b1 = bild(P, s.t(0.9), s.end, 'demo_2', [110, 330, 760, 480], { rahmen: true, rot: -2, enter: 'up', zoom: 1.05 });
    b1.z.to(s.t(4.5), 1.25, { w: 2.5, z: 1 });                             // push into the picture
    zeile(P, s.t(1.6), s.end, 'Ein Bild aus material/', 120, 860, 34, { color: 'var(--mute)' });
    const b = blatt(P, s.t(0.6), s.end, 1010, 110, 800, 860, { rot: 2 });
    node(b.n, 'kopf', { left: '56px', top: '46px', fontSize: '46px' }, 'Praktikumsmappe');
    node(b.n, 'abs', { left: '56px', top: '108px', width: '688px', height: '4px', background: 'var(--green)' });
    const f1 = feld(b, s.t(1.6), s.end, 56, 160, 600, 'Name', 'Max Muster');
    const f2 = feld(b, s.t(2.6), s.end, 56, 300, 600, 'Betrieb', 'Beispiel GmbH');
    const f3 = feld(b, s.t(3.6), s.end, 56, 440, 600, 'Zeitraum', '3 Wochen');
    [f1, f2, f3].forEach((f, i) => haken(b, f.done + 0.2, s.end, 690, 200 + i * 140));
    stempel(b, s.t(6.0), s.end, 'Erledigt', 400, 700, 80, 'var(--red)', -8);
    linie(P, s.t(5.2), s.end, 880, 560, 1000, 520, { color: 'var(--amber)', w: 6 });
    kamera(s, [[s.t(1.8), 1410, 520, 1.3], [s.t(5.6), 1410, 620, 1.2]]);
  };

  // 3 ---------- the end: a whip up, the words, what the film was made of, a fade to black (automatic)
  SZENEN.ende = (s) => {
    const P = panel(s.a, s.end, { enter: 'up' });
    wort(P, s.t(0.3), s.end, 'Danke', 960, 250, 260, { c: true });
    ['Fotos', 'Clips', 'Text', 'Stimme: optional'].forEach((w, i) => chip(P, s.t(1.2 + i * 0.25), s.end, w, 960 + (i - 1.5) * 300, 560, 46, { c: true, dunkel: i % 2 === 1 }));
    zeile(P, s.t(2.6), s.end, 'Bilder: ' + [...USED].join(', ') + ' (selbst erzeugt)', 960, 760, 30, { c: true, color: 'var(--mute)' });
    kamera(s, [[s.t(1.0), 960, 450, 1.12]], { aus: s.t(4.2) });
  };
})();
