// Turns Claude's vector drawing into something that looks hand-made.
// The drawing (SVG source) is what gets saved. The finish is applied here, on each
// device, so changing a book's style restyles every picture without redrawing it.
const Art = (() => {
  const STYLES = {
    engraving:  { name: 'Tinted engraving', for: 'gothic, historical, Victorian, sea stories, mystery' },
    watercolor: { name: 'Watercolour',      for: 'pastoral, children\'s classics, gentle, romantic, nature' },
    pencil:     { name: 'Coloured pencil',  for: 'quiet realism, memoir, domestic and literary fiction' },
    charcoal:   { name: 'Charcoal',         for: 'bleak, wartime, noir, psychological, horror' },
    gouache:    { name: 'Gouache',          for: 'adventure, fantasy, travel, warm and vivid storytelling' },
    linocut:    { name: 'Linocut',          for: 'folk tale, myth, fable, stark or dystopian' },
    ink:        { name: 'Clean ink and flat colour', for: 'science fiction, contemporary, comic, technical, non-fiction' }
  };

  // Tileable smooth noise, 0..1. One table serves every finish.
  const N = 256, table = new Float32Array(N * N);
  { let s = 1234567; for (let i = 0; i < N * N; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; table[i] = s / 0x7fffffff; } }
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) * N, y1 = ((yi + 1) & 255) * N;
    const a = table[y0 + x0], b = table[y0 + x1], c = table[y1 + x0], d = table[y1 + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };

  function blurred(src, w, h, r) {           // cheap wide blur: scale down, scale up
    const k = Math.max(2, r), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w / k)); c.height = Math.max(1, Math.round(h / k));
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    const o = document.createElement('canvas'); o.width = w; o.height = h;
    const q = o.getContext('2d', { willReadFrequently: true }); q.imageSmoothingQuality = 'high';
    q.drawImage(c, 0, 0, w, h);
    return q.getImageData(0, 0, w, h).data;
  }

  function finish(canvas, style) {
    const w = canvas.width, h = canvas.height, g = canvas.getContext('2d', { willReadFrequently: true });
    const src = g.getImageData(0, 0, w, h), s = src.data, out = g.createImageData(w, h), o = out.data;
    const k = w / 1200;                      // keep the texture the same size at any resolution
    const wob = { engraving: 1.5, watercolor: 3.4, pencil: 1.8, charcoal: 2.8, gouache: 2.4, linocut: 2, ink: .8 }[style] ?? 2;
    const soft = style === 'watercolor' ? blurred(canvas, w, h, Math.round(7 * k)) : null;
    const paper = { engraving: [247, 240, 224], watercolor: [251, 248, 240], pencil: [250, 247, 240], charcoal: [240, 236, 228],
      gouache: [246, 240, 226], linocut: [245, 238, 222], ink: [252, 250, 245] }[style] || [250, 247, 240];
    const line = (x, y, ang, gap) => {       // distance from the nearest engraved line, 0..1
      const c = Math.cos(ang), n = Math.sin(ang);
      let t = (x * n + y * c + (noise(x * .012, y * .012) - .5) * 16) / gap; t -= Math.floor(t);
      return Math.abs(t - .5) * 2;
    };
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const X = x / k, Y = y / k;
      // hand wobble: read the drawing from a slightly displaced place
      const dx = (noise(X * .03, Y * .03) - .5) * wob * 2 + (noise(X * .16 + 9, Y * .16) - .5) * wob * .8;
      const dy = (noise(X * .03 + 77, Y * .03) - .5) * wob * 2 + (noise(X * .16, Y * .16 + 33) - .5) * wob * .8;
      let sx = Math.round(x + dx * k), sy = Math.round(y + dy * k);
      sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx; sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
      const j = (sy * w + sx) * 4;
      let r = s[j] / 255, G = s[j + 1] / 255, b = s[j + 2] / 255;
      const L = r * .3 + G * .59 + b * .11;
      const grain = noise(X * .9, Y * .9) * .6 + noise(X * .37 + 40, Y * .37) * .4;
      const pr = paper[0] / 255, pg = paper[1] / 255, pb = paper[2] / 255;

      if (style === 'engraving') {
        const e = .2 + .8 * L + (grain - .5) * .05;   // lift the darks so lines stay open
        let ink = 0;
        ink = Math.max(ink, smooth(-.1, .1, (1 - e) * 1.02 - .16 - line(X, Y, .5, 7)));
        if (e < .52) ink = Math.max(ink, smooth(-.1, .1, (.52 - e) * 1.6 - line(X, Y, -.5, 7.6)));
        if (e < .27) ink = Math.max(ink, smooth(-.1, .1, (.27 - e) * 6 - line(X, Y, 1.5, 6)));
        const m = .45 + .55 * L, q = .62;    // a pale hand-tint under the lines
        const tr = pr * (1 - q + q * clamp(r / (m || 1) * .98)), tg = pg * (1 - q + q * clamp(G / (m || 1) * .98)), tb = pb * (1 - q + q * clamp(b / (m || 1) * .98));
        const a = ink * .9; r = tr * (1 - a) + .13 * a; G = tg * (1 - a) + .11 * a; b = tb * (1 - a) + .12 * a;
      } else if (style === 'watercolor') {
        const sl = (soft[j] * .3 + soft[j + 1] * .59 + soft[j + 2] * .11) / 255;
        const rim = clamp((sl - L) * 1.5);               // pigment gathers at the edge of a wash
        const bloom = noise(X * .011, Y * .011) * .6 + noise(X * .035 + 5, Y * .035) * .4;
        const thin = clamp(.10 + (bloom - .45) * .42 + (grain - .5) * .16) * (.3 + .7 * L);   // dark washes stay dense
        const f = 1 - rim * .35;
        r = (r * (1 - thin) + pr * thin) * f; G = (G * (1 - thin) + pg * thin) * f; b = (b * (1 - thin) + pb * thin) * f;
        r *= .965 + pr * .035; b *= .93 + pb * .07;
      } else if (style === 'pencil') {
        const st = noise((X * .82 + Y * .57) * .07, (Y * .82 - X * .57) * .62);   // long, narrow strokes
        const cover = clamp((1 - L) * 1.05 + .24 + (st - .5) * .85 + (grain - .5) * .55);
        const a = smooth(.12, .62, cover);
        r = pr * (1 - a) + r * a; G = pg * (1 - a) + G * a; b = pb * (1 - a) + b * a;
      } else if (style === 'charcoal') {
        const st = noise((X + Y) * .05, (Y - X) * .4);
        const v = clamp((L - .5) * 1.12 + .5 + (grain - .5) * .42 * (1 - Math.abs(L - .45)) + (st - .5) * .16);
        const c = .22;                                    // a memory of the colour
        r = (v * (1 - c) + r * c) * pr; G = (v * (1 - c) + G * c) * pg; b = (v * (1 - c) + b * c) * pb;
        r = r * .95 + .035; G = G * .95 + .03; b = b * .95 + .03;
      } else if (style === 'gouache') {
        const st = noise(X * .02 + Y * .004, Y * .33 + X * .02);
        const d = (st - .5) * .11 + (grain - .5) * .07 + (noise(X * .008, Y * .008) - .5) * .07;
        r = clamp(r * .97 + .015 + d); G = clamp(G * .97 + .015 + d); b = clamp(b * .95 + .015 + d * .9);
      } else if (style === 'linocut') {
        const lv = 3.2, mx = Math.max(r, G, b), cut = noise((X + Y * .3) * .03, Y * .3);
        let v = mx + (cut - .5) * .1; v = clamp(Math.round(v * lv) / lv);
        const f = v / (mx || 1); r = clamp(r * f); G = clamp(G * f); b = clamp(b * f);
        if (L < .3) { r = .12; G = .105; b = .11; if (cut > .8 && L > .17) { r = pr; G = pg; b = pb; } }
        else if (grain > .83) { r = r * .5 + pr * .5; G = G * .5 + pg * .5; b = b * .5 + pb * .5; }
        r *= .5 + pr * .5; G *= .5 + pg * .5; b *= .5 + pb * .5;
      } else {
        const d = (grain - .5) * .035; r = clamp(r + d); G = clamp(G + d); b = clamp(b + d);
      }
      o[i] = r * 255; o[i + 1] = G * 255; o[i + 2] = b * 255; o[i + 3] = 255;
    }
    // irregular painted edge fading to the paper
    const m = 16 * k;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      const e = Math.min(x, y, w - 1 - x, h - 1 - y); if (e > m * 2) continue;
      const a = 1 - smooth(m * .5, m * .8, e + (noise(x / k * .05, y / k * .05) - .5) * m * .35 + (noise(x / k * .4, y / k * .4) - .5) * m * .15);
      if (a > 0) for (let c = 0; c < 3; c++) o[i + c] = o[i + c] * (1 - a) + paper[c] * a;
    }
    g.putImageData(out, 0, 0);
  }

  // Pull a drawable SVG out of whatever has been written so far. Tolerates a half-finished
  // drawing, drops anything that could run or load. Returns '' if there is nothing to show.
  function clean(text) {
    const a = text.indexOf('<svg'); if (a < 0) return '';
    let t = text.slice(a); const z = t.lastIndexOf('</svg>');
    if (z >= 0) t = t.slice(0, z + 6); else { const e = t.lastIndexOf('>'); if (e < 0) return ''; t = t.slice(0, e + 1); }
    const svg = new DOMParser().parseFromString(t, 'text/html').querySelector('svg'); if (!svg) return '';
    const vb = (svg.getAttribute('viewBox') || '0 0 1200 900').trim().split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) return '';
    svg.querySelectorAll('script,foreignObject,image,iframe,a,style,animate,animateTransform,animateMotion,set,video,audio,text').forEach(e => e.remove());
    for (const e of [svg, ...svg.querySelectorAll('*')]) for (const at of [...e.attributes]) {
      const n = at.name.toLowerCase(), v = at.value;
      if (n.startsWith('on') || (n.endsWith('href') && !v.trim().startsWith('#')) || /url\(\s*['"]?(?!['"]?#)/i.test(v)) e.removeAttribute(at.name);
    }
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); svg.setAttribute('viewBox', vb.join(' '));
    svg.setAttribute('width', vb[2]); svg.setAttribute('height', vb[3]);
    return new XMLSerializer().serializeToString(svg);
  }

  async function paint(svgText, style, width = 1400) {
    const m = /viewBox="([^"]+)"/.exec(svgText), vb = m ? m[1].split(' ').map(Number) : [0, 0, 1200, 900];
    const w = vb[2] >= vb[3] ? width : Math.round(width * .8), h = Math.round(w * vb[3] / vb[2]);
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    try {
      const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('bad drawing')); img.src = url; });
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#f6efe0'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      if (style) finish(c, style);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  return { STYLES, clean, paint };
})();
