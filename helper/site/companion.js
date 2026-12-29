// The people and the places of a book, beside its pictures: a page for each person, and a map that grows with the reading.
// Everything shown is from the pages up to the reader's place. ctx is what app.js lends it.
const Companion = ({ $, make, H, has, say, reading, goTo, work, last }) => {
  const button = (text, act, cls) => { const b = make('button', cls, text); b.type = 'button'; b.onclick = () => act(b); return b; }, box = $('gallery'), list = $('galleryList');
  const cap = s => s[0].toUpperCase() + s.slice(1);
  let tab = 'pics', person = null, spot = null, top, mark = '', memo = null, note = '';
  const facts = (B, at = B.at) => { const key = [B.book.id, at, B.mem.looks.length, Object.keys(B.mem.sheets || {}).length, B.atlasAt || 0].join(); if (memo?.key !== key) memo = { key, k: Story.known(B, at) }; return memo.k; };
  const chapter = (B, i) => B.book.chapters.findLast(c => c.at <= i)?.title || '';
  const jump = (B, i) => { const from = B.at; box.close(); goTo(i); say('You are at this passage now.', 'Go back', () => { if (reading() === B) goTo(from); }, 12000); };
  // The book's own words, as they stand. A tap goes to them.
  const quote = (B, l, before) => { const b = button('', () => jump(B, l.at), 'quote'); if (before) b.append(make('small', '', before)); b.append(make('q', '', l.quote.trim()), make('small', '', chapter(B, l.at))); return b; };
  const image = (src, alt) => { const i = new Image(); i.src = '/pics/' + src; i.alt = alt; i.loading = 'lazy'; return i; };
  const face = p => { const d = make('div', 'face'); if (p.portrait) d.append(image(p.portrait, '')); else d.append(make('span', '', p.name.replace(/^(the|mr|mrs|miss|ms|dr)\.? /i, '')[0].toUpperCase())); return d; };
  const back = (text, act) => button('‹ ' + text, act, 'back');
  const ask = (B, body, act, path = '') => async b => { b.disabled = true; try { await H.call(`/api/work/${B.book.id}${path}`, 'POST', body); await work(); note = ''; } catch (e) { note = e?.message && e.status < 500 ? e.message : 'The Mac can\'t be reached right now.'; } act(); };

  // ---- how far the book has been read for this
  function state(B, what) {
    const w = B.work, l = []; if (note) l.push(make('p', 'small', note));
    if (H?.away) { l.push(make('p', 'small', 'Your Mac is offline — showing what was collected so far.')); return l; }
    if (w?.off) l.push(make('p', 'small', 'Pictures are turned off for this book.')); else if (!w) l.push(make('p', 'small', 'The Mac can\'t be reached right now. This is what is known so far.'));
    else if (!w.atlasOn) { l.push(make('p', 'small', `Nothing is collected by itself while drawing is stopped for this book.`), button(`Collect ${what} from the book`, ask(B, { atlas: true }, fill), 'wide'), make('p', 'small', 'This reads the text on the Mac. It draws nothing.')); }
    else if (w.stopped && w.collecting) l.push(make('p', 'small', 'All drawing is stopped, so nothing more is collected for now.')); else if (w.collecting) l.push(make('p', 'small', `Still being collected from the pages up to here, so more will appear.`));
    return l;
  }

  // ---- people
  function people(B) {
    if (B.work?.placesOnly || B.book.placesOnly) return [make('p', '', 'The pictures in this book show only places, so there are no pages for its people.')];
    const all = facts(B, Math.max(B.at, last())).cast,   // as far as the page on the screen shows
      p = person && all.find(x => x.portrait && x.names.includes(person)); if (p) return one(B, p); person = null;
    const told = all.filter(p => p.portrait), grid = make('div', 'grid faces');
    for (const p of told) { const b = button('', () => { person = p.name; fill(true); }, 'shot'); b.append(face(p), make('span', '', p.name)); grid.append(b); }
    const out = [...told.length ? [grid] : [make('p', '', 'No portraits yet, up to where you are.')]];
    if (!H?.away) out.push(make('p', 'small', 'To add someone, tap their name in the book.'));
    if (H?.away || (B.work && !B.work.atlasOn)) out.push(...state(B, 'the people')); return out;
  }
  function one(B, p) {
    const out = [back('All people', () => { person = null; fill(true); })], head = make('div', 'person'), pic = make('div', 'portrait'), side = make('div', '');
    if (p.portrait) pic.append(image(p.portrait, 'Portrait of ' + p.name));
    side.append(make('h3', '', p.name)); if (p.names.length > 1) side.append(make('p', 'small', 'Also called ' + p.names.filter(n => n !== p.name).join(', ')));
    side.append(make('h4', '', 'In the book')); if (p.lines.length) side.append(...p.lines.slice(0, 14).map(l => quote(B, l))); else side.append(make('p', 'small', 'No lines that describe them yet.'));
    if (p.portrait) {
      side.append(make('h4', '', 'Not in the book')); const g = p.guess, ul = make('ul', 'guess');
      if (g?.chosen?.length) { side.append(make('p', 'small', 'The portrait needed these, so they were guessed:')); for (const x of g.chosen) ul.append(make('li', '', x)); side.append(ul); } else side.append(make('p', 'small', 'What the lines above don\'t say was guessed for the portrait.'));
      if (g?.against?.length) { const no = make('ul', 'guess'); for (const x of g.against) no.append(make('li', '', x)); side.append(make('h4', '', 'Wrong in the portrait'), no); }
    }
    head.append(pic, side); out.push(head, ...state(B, 'more')); return out;
  }

  // ---- places
  const isHere = (B, s) => x => (x.who || []).some(n => Plan.isPlace(B.mem, n) && s.names.some(m => Plan.samePlace(m, n) === 2)) || (x.where && s.names.some(m => Plan.samePlace(m, x.where.replace(/,.*$/, '')) === 2));
  function seen(B, s) { const l = [...B.scenes.values()].filter(x => x.img && !x.skip && x.q <= B.at && isHere(B, s)(x)).sort((a, b) => a.p - b.p), x = l.find(x => x.top?.img) || l[0]; if (x) return { s: x, img: x.top?.img || x.img, above: !!x.top?.img }; return s.pic ? { img: s.pic, spot: true } : null; }
  function places(B) {
    const k = facts(B, Math.max(B.at, last())), named = n => n && k.spots.find(s => s.names.includes(n)), at = named(spot); if (at) return place(B, k, at); spot = null;
    const lv = top === undefined ? Story.level(k) : named(top) || null, globe = lv?.body ? Story.globe(k, lv) : null, v = Story.view(k, lv, 12, globe?.pins.length ? globe.rest : null), out = [], over = !!globe?.pins.length;
    if (lv) { const path = []; for (let s = lv; s; s = s.up) path.unshift(s); const p = make('p', 'path'); p.append(button('All places', () => { top = null; fill(true); })); for (const s of path) p.append(make('span', '', '›'), s === lv ? make('b', '', cap(s.name)) : button(cap(s.name), () => { top = s.name; fill(true); })); out.push(p); }
    if (over) out.push(planet(B, lv, globe));
    if (globe?.legs.length) { out.push(make('h3', '', `${k.route.who}'s path so far`), make('p', 'small', 'The lines join the places the book says were reached. The exact track between them isn\'t known.')); const l = make('ol', 'stops'); for (const x of globe.route.stops) { const li = make('li'); li.append(quote(B, x, `${Story.HOW[x.how]} ${x.s.name}`)); l.append(li); } out.push(l); }
    if (over && v.nodes.length) out.push(...(globe.pins.some(p => v.nodes.includes(p.s)) ? [make('h3', '', 'How they lie to each other')] : [make('h3', '', `Also on ${cap(lv.name)}`), make('p', 'small', 'The book hasn\'t said where on it these are, only how they lie to each other.')]));
    if (v.nodes.length) out.push(map(B, v, ground(k, lv), k.worlds)); else if (!over) out.push(make('p', '', k.spots.length ? `The book has not said yet how ${lv ? 'the places in here' : 'its places'} lie to each other.` : 'The book has not described any places yet, up to where you are.'));
    if (v.loose.length) { const c = make('div', 'chips'); for (const s of v.loose.slice(0, 40)) c.append(button(cap(s.name) + (s.inside.length ? ` (${s.inside.length} inside)` : ''), () => open(s))); out.push(make('h3', '', !v.nodes.length && !over ? 'Places so far' : 'Not on this map'), ...(v.nodes.length || over ? [make('p', 'small', 'The book hasn\'t joined these to the places above.')] : []), c); }
    return [...out, ...state(B, 'the places')];
  }
  // What lies under a map that is not a real one: a piece of the real world, or a painted land. Neither says where anything is.
  // The Earth isn't used: its coasts are too well known to be a mere background.
  function ground(k, lv) {
    const on = lv?.body || lv?.real?.w, w = on !== 'earth' && k.worlds[on]; if (w) { const lat = lv.real?.lat ?? 12, lon = lv.real?.lon ?? 40; return { img: w.img, size: '1400% auto', pos: `${(lon + 180) / 360 * 100}% ${(90 - lat) / 180 * 100}%`, note: `The ground is a real picture of ${w.name}, for looks only. It doesn't show where these places are.` }; }
    return k.painted ? { img: k.painted, size: 'cover', pos: 'center', note: 'The ground is painted to suit the story. The book doesn\'t describe it like this, and its shapes mean nothing.' } : null;
  }
  const GLYPHS = [
    [/\b(river|brook|stream|creek|lake|pond|sea|ocean|bay|harbour|harbor|marsh|swamp|spring|water)\b/i, '#dfeef5', '#2c698d', 'M6 25c4-3 8 3 12 0s8 3 12 0 6-2 10 0M6 32c4-3 8 3 12 0s8 3 12 0 6-2 10 0M10 18c4-2 7 2 11 0s7 2 11 0'],
    [/\b(forest|wood|woods|jungle|grove|orchard|trees?)\b/i, '#e3eee2', '#355e3b', 'M24 10l-8 14h5l-6 10h18l-6-10h5zM24 34v5M13 18l-5 9h3l-4 7h8M35 18l5 9h-3l4 7h-8'],
    [/\b(road|path|lane|street|way|bridge|trail|avenue|highway)\b/i, '#f7f0d4', '#9a6b16', 'M18 39L22 10h4l4 29M24 14v4M24 22v5M24 31v5'],
    [/\b(field|meadow|garden|plain|prairie|grass|pasture|flower|popp|valley|farm|country)\b/i, '#eef4df', '#527328', 'M8 34c8-5 24-5 32 0M14 29c2-7 8-7 10 0M24 27c2-8 9-8 11 0M20 20a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
    [/\b(city|town|village|palace|castle|tower|fort|citadel|temple|church|abbey|hall|court)\b/i, '#e4efe8', '#2a6f4e', 'M12 37V22l4-4 4 4v15M20 37V15l4-6 4 6v22M28 37V22l4-4 4 4v15M9 37h30'],
    [/\b(house|home|cottage|cabin|hut|inn|manor|room|chamber|kitchen|cellar|shed)\b/i, '#f4ebe1', '#7d4f2a', 'M11 24l13-11 13 11M15 22v15h18V22M21 37v-8h6v8'],
    [/\b(desert|sand|dune|waste|barren)\b/i, '#f5ecd9', '#a67532', 'M7 33c7-8 14-8 21 0s10 4 13 0M11 25c5-4 11-4 16 0'],
    [/\b(ditch|gulf|chasm|cliff|mountain|hill|peak|ridge|canyon|crater|cave)\b/i, '#ebe9e4', '#5c5852', 'M8 36l9-16 7 9 7-13 9 20M18 28l4 8']
  ];
  const glyph = name => { const [, bg, fg, d] = GLYPHS.find(([r]) => r.test(name)) || [null, '#eceef4', '#4b556b', 'M24 11c-5 0-9 4-9 9 0 7 9 17 9 17s9-10 9-17c0-5-4-9-9-9zm0 12a3 3 0 1 1 0-6 3 3 0 0 1 0 6z']; const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 48 48'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', fg); p.setAttribute('stroke-width', '2.3'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); s.append(p); return { bg, svg: s }; };
  const disc = (s, p, w) => { const d = make('div', 'disc'); if (w) { d.classList.add('world'); d.style.backgroundImage = `url(/pics/${w.img})`; } else if (p) { d.classList.add('art'); d.append(image(p.img, '')); } else { const g = glyph(s.name); d.classList.add('icon'); d.style.backgroundColor = g.bg; d.append(g.svg); } return d; };
  const open = s => { if (s.body && s.inside.length) top = s.name; else spot = s.name; fill(true); };
  // A real world. It can be moved with a finger and made larger with two; the names stay the same size.
  let kept = null;
  function planet(B, lv, g) {
    const w = g.world, out = make('div', ''), key = make('p', 'key'), box = make('div', 'planet'), W = Math.max(280, list.clientWidth), H = Math.round(Math.min(W * .95, 560, innerHeight * .62)), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); box.style.height = H + 'px'; box.style.backgroundImage = `url(/pics/${w.img})`; svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('aria-hidden', 'true'); box.append(svg); box.setAttribute('role', 'group'); box.setAttribute('aria-label', `Map of ${w.name}`);
    // With a path the map opens on the path, and its names get their room first.
    const way = [...new Set(g.legs.flatMap(j => [j.a, j.b]))], rank = p => (way.includes(p) ? 0 : 2) + (/^\d/.test(p.s.name) ? 1 : 0), id = [B.book.id, lv.name, g.pins.map(p => p.s.name), way.length].join(), first = way.length ? Story.frame(way, W, H, [24, 18]) : Story.frame(g.pins, W, H), v = kept?.id === id && kept.W === W ? kept : (kept = { id, W, ...first }), least = Math.max(W / 360, H / 180), close = Math.min(...g.pins.flatMap((p, i) => g.pins.slice(i + 1).map(q => Math.hypot(((p.lon - q.lon + 540) % 360) - 180, p.lat - q.lat))).filter(d => d > .001)), most = Math.max(26, first.k * 2, Math.min(200, 60 / close));      // near enough to tell places in one city apart
    const names = g.pins.map(p => { const b = button('', () => open(p.s), 'pin' + (p.rough ? ' rough' : p.said ? ' said' : '')), how = p.how && `${p.how} ${cap(p.of.name)}`; b.append(make('i', ''), make('span', '', cap(p.s.name))); if (p.s.inside.length && !p.rough && !g.pins.some(x => x.of === p.s)) b.lastChild.textContent += ` (${p.s.inside.length})`; if (p === g.last) b.classList.add('last'); b.setAttribute('aria-label', `${p.s.name}, ${p === g.last ? 'reached last, ' : ''}${p.rough ? 'somewhere around here, ' + how : p.said ? 'where the coordinates in the book put it' : 'true position'}`); box.append(b); return b; }), fars = g.joins.map(j => { const t = make('span', 'far', j.far); box.append(t); return t; });
    const draw = () => {
      v.k = Math.max(least, Math.min(most, v.k)); const half = H / 2 / v.k; v.lat = Math.max(-90 + half, Math.min(90 - half, v.lat)); v.lon = ((v.lon + 540) % 360) - 180; const spot = p => [W / 2 + (((p.lon - v.lon + 540) % 360) - 180) * v.k, H / 2 - (p.lat - v.lat) * v.k].map((n, i) => n + (p.px?.[i] || 0));
      box.style.backgroundSize = `${360 * v.k}px ${180 * v.k}px`; box.style.backgroundPosition = `${W / 2 - (v.lon + 180) * v.k}px ${H / 2 - (90 - v.lat) * v.k}px`; box.classList.toggle('near', v.k > first.k * 1.05); svg.replaceChildren(); const taken = [];
      const el = (n, o) => { const e = document.createElementNS(NS, n); for (const [a, x] of Object.entries(o)) e.setAttribute(a, x); svg.append(e); };
      g.joins.forEach((j, i) => { const [x, y] = spot(j.a), [X, Y] = spot(j.b); el('line', { x1: x, y1: y, x2: X, y2: Y }); const t = fars[i]; t.style.left = (x + X) / 2 + 'px'; t.style.top = (y + Y) / 2 + 'px'; const a = t.offsetWidth / 2 + 3; taken.push([(x + X) / 2 - a, (y + Y) / 2 - 11, (x + X) / 2 + a, (y + Y) / 2 + 11]); });
      for (const p of g.pins) if (p.r * v.k > 26) { const [x, y] = spot(p); el('circle', { cx: x, cy: y, r: Math.min(p.r * v.k, W * .7) }); }
      for (const j of g.legs) {              // slightly bowed, so that the way there and the way back can be told apart
        const [x, y] = spot(j.a); let [X, Y] = spot(j.b); X += Math.round((x - X) / (360 * v.k)) * 360 * v.k; const l = Math.hypot(X - x, Y - y); if (l < 4) continue; const cx = (x + X) / 2 - (Y - y) * .12, cy = (y + Y) / 2 + (X - x) * .12, d = `M${x} ${y}Q${cx} ${cy} ${X} ${Y}`, mx = (x + X) / 4 + cx / 2, my = (y + Y) / 4 + cy / 2, ux = (X - x) / l, uy = (Y - y) / l;
        el('path', { d, class: 'under' }); el('path', { d, class: j.sure ? 'way' : 'way maybe' }); if (l > 34) el('polygon', { class: 'way', points: [[mx + ux * 8, my + uy * 8], [mx - ux * 6 - uy * 6, my - uy * 6 + ux * 6], [mx - ux * 6 + uy * 6, my - uy * 6 - ux * 6]].join(' ') });
      }
      for (const p of g.pins) { const [x, y] = spot(p); taken.push([x - 8, y - 8, x + 8, y + 8]); }
      g.pins.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0])).forEach(([p, i]) => {             // a name goes where it covers no other; if there is no room it waits until the map is larger
        const b = names[i], t = b.lastChild, [x, y] = spot(p); b.style.left = x + 'px'; b.style.top = y + 'px'; b.hidden = x < -10 || y < -10 || x > W + 10 || y > H + 10; if (b.hidden) return; const tw = t.offsetWidth, th = t.offsetHeight; let ok = null;
        for (const [n, dx, dy] of [['b', -tw / 2, 11], ['t', -tw / 2, -11 - th], ['r', 12, -th / 2], ['l', -12 - tw, -th / 2]]) { const r = [x + dx, y + dy, x + dx + tw, y + dy + th]; if (r[0] < 3 || r[1] < 3 || r[2] > W - 3 || r[3] > H - 3 || taken.some(q => q[0] < r[2] && q[2] > r[0] && q[1] < r[3] && q[3] > r[1])) continue; ok = [dx, dy]; taken.push(r); break; }
        t.style.visibility = ok ? '' : 'hidden'; if (ok) t.style.transform = `translate(${ok[0]}px,${ok[1]}px)`;
      });
    };
    const zoom = (f, x = W / 2, y = H / 2) => { const lon = v.lon + (x - W / 2) / v.k, lat = v.lat - (y - H / 2) / v.k; v.k = Math.max(least, Math.min(most, v.k * f)); v.lon = lon - (x - W / 2) / v.k; v.lat = lat + (y - H / 2) / v.k; draw(); };
    // The buttons keep the pin nearest to the middle in its place, so that it does not slip out of the picture.
    const press = f => { const near = g.pins.map(p => [W / 2 + (((p.lon - v.lon + 540) % 360) - 180) * v.k, H / 2 - (p.lat - v.lat) * v.k]).filter(([x, y]) => x > 0 && x < W && y > 0 && y < H).sort((a, b) => Math.hypot(a[0] - W / 2, a[1] - H / 2) - Math.hypot(b[0] - W / 2, b[1] - H / 2))[0]; zoom(f, ...(near || [])); };
    const down = new Map(); let moved = 0, stop = false; const at = e => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    box.addEventListener('pointerdown', e => { if (!down.size) { moved = 0; stop = false; } down.set(e.pointerId, at(e)); });
    box.addEventListener('pointermove', e => { const was = down.get(e.pointerId); if (!was) return; const now = at(e), other = [...down].find(([i]) => i !== e.pointerId)?.[1]; if (other) { stop = true; const d = p => Math.hypot(p[0] - other[0], p[1] - other[1]) || 1; zoom(d(now) / d(was), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2); } else { moved += Math.abs(now[0] - was[0]) + Math.abs(now[1] - was[1]); if (moved > 6) { stop = true; box.setPointerCapture?.(e.pointerId); v.lon -= (now[0] - was[0]) / v.k; v.lat += (now[1] - was[1]) / v.k; draw(); } } down.set(e.pointerId, now); });
    for (const n of ['pointerup', 'pointercancel']) box.addEventListener(n, e => down.delete(e.pointerId)); box.addEventListener('click', e => { if (stop && !e.target.closest('.zoom')) { e.stopPropagation(); e.preventDefault(); } stop = false; }, true);
    box.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY / 120), ...at(e)); }, { passive: false }); box.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
    const z = make('div', 'zoom'), plus = button('+', () => press(1.6)), minus = button('−', () => press(1 / 1.6)); plus.setAttribute('aria-label', 'Larger'); minus.setAttribute('aria-label', 'Smaller'); z.append(make('span', 'small', w.credit + '.'), minus, plus);
    const mean = (c, t) => { const s = make('span', ''); s.append(make('i', c), t); key.append(s, ' '); }; mean('true', 'true position'); if (g.pins.some(p => p.said)) mean('said', 'coordinates given in the book'); if (g.pins.some(p => p.rough)) mean('rough', 'only roughly here'); if (g.pins.some(p => p.r * first.k > 26)) mean('area', 'rough size of the area');
    if (g.legs.length) mean('way', `${g.route.who}'s path so far`); if (g.legs.some(j => !j.sure)) mean('way maybe', 'part of it only roughly placed');
    out.append(key, box, z); requestAnimationFrame(draw); return out;
  }
  function map(B, v, land, worlds) {
    const wrap = make('div', 'map'), W = Math.max(300, list.clientWidth - 2), l = Story.layout(v.nodes, v.joins, Math.min(W, 920)), in_ = make('div', 'land'), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), key = make('p', 'key'); in_.style.width = l.w + 'px'; in_.style.height = l.h + 'px'; if (l.w > W && W / l.w > .72) in_.style.zoom = W / l.w; svg.setAttribute('width', l.w); svg.setAttribute('height', l.h); svg.setAttribute('aria-hidden', 'true'); in_.append(svg); if (land) { wrap.classList.add('on'); Object.assign(wrap.style, { backgroundImage: `linear-gradient(var(--veil),var(--veil)),url(/pics/${land.img})`, backgroundSize: `auto,${land.size}`, backgroundPosition: `0 0,${land.pos}` }); }
    for (const j of v.joins) { const [x, y] = l.at.get(j.a), [X, Y] = l.at.get(j.b), e = document.createElementNS(NS, 'line'); for (const [k, n] of Object.entries({ x1: x, y1: y - 16, x2: X, y2: Y - 16 })) e.setAttribute(k, n); if (!j.sure) e.setAttribute('class', 'maybe'); svg.append(e); const stack = !j.sure && j.lines.find(l => l.rel === 'up' || l.rel === 'down'), text = [stack && `${cap((stack.rel === 'up' ? stack.b : stack.a).name)} is above`, j.far].filter(Boolean).join(', '); if (text) { const t = make('span', 'far', text), clear = p => ![...l.at.values()].some(([nx, ny]) => Math.abs(p[0] - nx) < 68 && Math.abs(p[1] - ny) < 62), at = [.5, .36, .64, .28, .72].map(f => [x + (X - x) * f, y + (Y - y) * f - 16]).find(clear) || [(x + X) / 2, (y + Y) / 2 - 16]; t.style.left = at[0] + 'px'; t.style.top = at[1] + 'px'; in_.append(t); } }
    for (const s of v.nodes) {
      const [x, y] = l.at.get(s), sure = v.joins.some(j => j.sure && (j.a === s || j.b === s)), b = button('', () => open(s), 'spot' + (sure ? '' : ' maybe')), p = seen(B, s), d = disc(s, p, worlds[s.body]); b.style.left = x + 'px'; b.style.top = y + 'px';
      b.append(d, make('span', '', cap(s.name))); if (s.inside.length) b.append(make('small', '', `${s.inside.length} inside`)); b.setAttribute('aria-label', `${s.name}${sure ? '' : ', position guessed'}`); in_.append(b);
    }
    wrap.append(in_); const out = make('div', ''); const mean = (c, t) => { const s = make('span', ''); s.append(make('i', c), t); key.append(s, ' '); }; if (l.compass) key.append(make('b', '', 'North is up. ')); const sure = v.joins.some(j => j.sure), maybe = v.joins.some(j => !j.sure);
    if (sure) mean('sure', 'the book gives the direction'); if (maybe) mean('maybe', 'joined in the book, direction guessed'); out.append(key, wrap); if (land) out.append(make('p', 'small', land.note)); out.append(make('p', 'small', 'Distances on the map are not to scale.' + (v.more ? ` ${v.more} smaller places are left out here.` : ''))); return out;
  }
  function place(B, k, s) {
    const out = [back('Map', () => { spot = null; fill(true); })], p = seen(B, s); out.push(make('h3', '', cap(s.name)));
    if (p && !p.spot) { const b = button('', () => jump(B, p.s.p), 'shot wideshot'), t = make('div', 'thumb'); t.append(image(p.img, `${s.name}${p.above ? ', seen from above' : ''}`)); b.append(t, make('span', '', p.above ? 'Seen from above. Tap to go to this picture.' : 'Tap to go to this picture.')); out.push(b); }
    else if (p?.spot) { const t = make('div', 'thumb wideshot'); t.append(image(p.img, s.name)); out.push(t); }
    if (s.lines.length) out.push(make('h4', '', 'In the book'), ...s.lines.slice(0, 10).map(l => quote(B, l)));
    const how = l => { const me = l.a === s, o = me ? l.b : l.a, c = Story.COMPASS; return l.rel === 'pos' ? 'Its coordinates' : l.rel === 'in' ? (me ? `${o.name} is in it` : `In ${o.name}`) : l.rel === 'by' ? `Near ${o.name}` : l.rel === 'apart' ? `From ${o.name}` : l.rel === 'way' ? `A way to ${o.name}` : l.rel === 'up' ? (me ? `${o.name} is above it` : `Above ${o.name}`) : l.rel === 'down' ? (me ? `${o.name} is below it` : `Below ${o.name}`) : me ? `${o.name} lies ${c[l.rel]} of it` : `Lies ${c[l.rel]} of ${o.name}`; };
    const ls = s.links.filter(l => !(l.rel === 'in' && l.a === s)).sort((a, b) => a.at - b.at); if (ls.length) out.push(make('h4', '', 'Where it is'), ...ls.slice(0, 14).map(l => quote(B, l, how(l) + (l.far ? `, ${l.far}` : ''))));
    if (s.real) out.push(make('p', 'small', `A real place on ${k.worlds[s.real.w].name}. Its position comes from real maps, not from the book.`));
    else if (s.said) out.push(make('p', 'small', 'On the map it stands at the coordinates that the book gives.'));
    if (s.with && !s.up) out.push(make('p', 'small', `Shown in ${s.with.name} because the book puts it near something there. That is a guess.`));
    if (s.inside.length) { const c = make('div', 'chips'); for (const x of s.inside) c.append(button(cap(x.name), () => { spot = x.name; fill(true); })); out.push(make('h4', '', 'Inside it'), c); if (s.inside.length > 1 || s.body) out.push(button('Map of the inside', () => { top = s.name; spot = null; fill(true); }, 'wide')); }
    if (!p && !s.lines.length && !ls.length && !s.inside.length) out.push(make('p', 'small', 'The book has only named it so far.')); return [...out, ...state(B, 'more')];
  }

  // ---- the screen they share with the gallery of pictures
  function fill(fresh) { const B = reading(); if (!B || tab === 'pics' || !box.open) return; const y = box.scrollTop; list.replaceChildren(...(tab === 'people' ? people(B) : places(B))); box.scrollTop = fresh ? 0 : y; mark = shape(B); }
  const shape = B => JSON.stringify([B.atlasAt, B.mem.sheets, B.mem.looks.length, B.work?.faces, B.work?.stopped, B.work?.collecting, B.work?.atlasOn, !!B.work]);
  const tabs = $('tabs'), names = { pics: 'Pictures', people: 'People', places: 'Places' }; tabs.hidden = !H;
  function show(t, pictures) { tab = H ? t : 'pics'; person = spot = null; top = undefined; note = ''; for (const b of tabs.children) b.setAttribute('aria-pressed', b.dataset.tab === tab); if (tab === 'pics') { pictures(); return; } if (!box.open) box.showModal(); fill(true); }
  return { tabs: pictures => { for (const [k, n] of Object.entries(names)) { const b = button(n, () => show(k, pictures)); b.dataset.tab = k; tabs.append(b); } }, show, person: n => { show('people', () => {}); person = n; fill(true); }, changed: () => { const B = reading(); if (B && box.open && tab !== 'pics' && shape(B) !== mark) fill(); } };
};
