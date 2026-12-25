// Two screens beside the book, never over its text: the gallery of a book's pictures, and the list of drawings.
// ctx is what app.js lends them.
const Panels = ({ $, make, H, books, has, picture, toImg, say, reading, inOrder, goTo, openBook, changed }) => {
  const when = t => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return (days === 0 ? '' : days === 1 ? 'Yesterday, ' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ') + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  const long = s => { const m = Math.round(s / 60); return s < 60 ? 'less than a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  const button = (text, act, cls) => { const b = make('button', cls, text); b.type = 'button'; b.onclick = () => act(b); return b; };

  // ---- the gallery
  let seen = null;
  function gallery(all) {
    const B = reading(); if (!B) return; const box = $('gallery'), list = $('galleryList'), l = inOrder().filter(s => has(s) && !s.skip), behind = l.filter(s => s.p <= B.at), ahead = l.filter(s => s.p > B.at), here = behind.at(-1);
    $('galleryTitle').textContent = B.book.title; seen?.disconnect(); seen = new IntersectionObserver(x => { for (const e of x) e.target.near(e.isIntersecting); }, { root: box, rootMargin: '900px 0px' }); list.replaceChildren(); let chapter = null, grid = null;
    const add = s => {
      const c = B.book.chapters.findLast(c => c.at <= s.p) || B.book.chapters[0]; if (c !== chapter || !grid) { chapter = c; grid = make('div', 'grid'); list.append(make('h3', '', c?.title || ''), grid); }
      const name = Plan.title(B.blocks, s), b = button('', () => { const from = B.at; box.close(); goTo(s.p); say('You are at this picture\'s passage now.', 'Go back', () => { if (reading() === B) goTo(from); }, 12000); }, 'shot'), t = make('div', 'thumb'); b.append(t, make('span', '', name));
      if (s === here) { b.setAttribute('aria-current', 'true'); b.append(make('small', '', 'Nearest to where you are')); } let on = false, url = '';
      b.near = yes => { if (yes === on) return; on = yes; if (!yes) { t.replaceChildren(); return; } picture(s, s.parts ? null : B.book.style, 480).then(p => { if (!on) return; const i = toImg(p); i.alt = ''; t.replaceChildren(i); }).catch(() => {}); }; seen.observe(b); grid.append(b);
    };
    behind.forEach(add); if (!l.length) list.append(make('p', '', 'No pictures yet. They appear here as they are drawn.')); else if (!behind.length && !all) list.append(make('p', '', 'There are no pictures yet up to where you are.'));
    if (ahead.length) { if (all) { list.append(make('p', 'split', 'Further on')); grid = null; ahead.forEach(add); } else list.append(button(`Show ${many(ahead.length, 'picture', 'pictures')} further on`, () => { const y = box.scrollTop; gallery(true); box.scrollTop = y; }, 'wide'), make('p', 'small', 'They may give away what happens next.')); }
    if (!box.open) { box.showModal(); box.scrollTop = 0; box.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' }); }
  }
  $('gallery').addEventListener('close', () => { seen?.disconnect(); $('galleryList').replaceChildren(); });

  // ---- the list of drawings, in every book
  let timer, last = null, shape = '', wide = new Set(), away = false, note = '';
  async function drawings() { if (!H) return; if (!$('drawings').open) { shape = ''; note = ''; $('drawings').showModal(); $('drawings').scrollTop = 0; if (last) fill(); } await refresh(); }
  async function refresh() {
    clearTimeout(timer); if (!$('drawings').open) return;
    if (!document.hidden) { try { const w = await H.call('/api/work/tasks'); away = Math.abs(Date.now() - w.now) > 180000; last = w; } catch { away = true; } fill(); } timer = setTimeout(refresh, 4000);
  }
  $('drawings').addEventListener('close', () => { clearTimeout(timer); changed(); });
  async function tell(path, body, b) { b.disabled = true; note = ''; try { await H.call(path, 'POST', body); } catch { note = 'The Mac can\'t be reached, so nothing was changed.'; } shape = ''; await refresh(); }
  const one = (book, s, act) => b => tell(`/api/work/${book.id}/one`, { scene: s.id, do: act }, b);
  const row = (s, under, ...buttons) => { const r = make('div', 'task'), t = make('div'); t.append(make('b', '', s.name)); for (const u of under) t.append(typeof u === 'string' ? make('span', '', u) : u); r.append(t, ...buttons.map(([text, act, label]) => { const b = button(text, act); b.setAttribute('aria-label', `${label || text}: ${s.name}`); return b; })); return r; };
  // How long a picture has been in work, kept up to date between the answers of the Mac.
  const clock = (s, w) => { const e = make('span', 'clock'); e.tell = () => { const t = (Date.now() - s.at) / 1000; e.textContent = `${s.step.replace(/…$/, '')}. ${long(t)[0].toUpperCase() + long(t).slice(1)} so far${w.usual ? t > w.usual * 1.8 ? ', slower than usual but still running' : `, usually about ${long(w.usual)}` : ''}.`; }; e.tell(); return e; };
  function headline(w) {
    if (away) return 'The Mac can\'t be reached right now. This is how things stood last time.'; if (w.stopped) return 'All drawing is stopped. Nothing is drawn until you start it again.';
    const n = w.books.reduce((n, b) => n + b.now.length, 0), q = w.books.reduce((n, b) => n + b.queue.length + b.more, 0), p = w.books.find(b => b.paused && b.queue.length)?.paused, reads = w.books.some(b => b.scanning);
    if (n) return `${many(n, 'picture is', 'pictures are')} being drawn, ${q ? `${q} in line` : 'none in line'}.`; if (p) return H.waits(p); if (!q) return reads ? 'Reading a book to find what to draw.' : 'Everything in line is drawn.';
    return w.next > Date.now() ? `Nothing is being drawn right now. The next picture starts at about ${when(w.next)}, to keep a steady pace.` : 'The next picture is about to start.';
  }
  function fill() {
    const w = last, out = $('tasks'); if (!w) { $('deskNow').textContent = away ? 'The Mac can\'t be reached right now.' : 'Asking the Mac…'; $('deskGo').hidden = true; return; }
    $('deskNow').textContent = note || headline(w); $('deskGo').hidden = away; $('deskGo').textContent = w.stopped ? 'Start drawing' : 'Stop all drawing'; $('deskGo').className = w.stopped ? 'main' : ''; $('deskGo').onclick = e => tell('/api/work', { stop: !w.stopped }, e.target); $('deskGo').disabled = false;
    const { now, ...rest } = w, is = JSON.stringify([rest, away, [...wide]]); if (is === shape) { for (const e of out.querySelectorAll('.clock')) e.tell(); return; } shape = is;
    const list = w.books.filter(b => !b.off), of = k => list.flatMap(b => b[k].map(s => [b, s])), box = $('drawings'), y = box.scrollTop, held = document.activeElement?.getAttribute('aria-label'); out.replaceChildren(); const part = (title, ...rows) => out.append(make('h3', '', title), ...rows);
    const act = (...b) => away ? [] : b;
    if (of('now').length) part('Drawing now', ...of('now').map(([b, s]) => row(s, [b.title, clock(s, w)], ...act(['Stop', one(b, s, 'stop')]))));
    const need = [...of('failed').map(([b, s]) => row(s, [b.title, s.why], ...act(['Try again', one(b, s, 'go')]))), ...of('halted').map(([b, s]) => row(s, [b.title, 'Stopped by you'], ...act(['Start', one(b, s, 'go')])))]; if (need.length) part('Stopped or not drawn', ...need);
    out.append(make('h3', '', 'In line'));
    for (const b of list) {
      const tap = b.mode === 'tap', head = make('div', 'task book'), t = make('div'), read = b.scanned < b.parts ? ` ${Math.round(b.scanned / Math.max(1, b.parts) * 100)}% of the book is read for scenes.` : '';
      t.append(make('b', '', b.title), make('span', '', (tap ? b.held ? 'Kept as it is.' : 'Stopped. Only what you ask for is drawn.' : b.paused ? H.waits(b.paused) : b.queue.length ? `${b.queue.length + b.more} in line.` : 'Nothing in line.') + (tap ? '' : read) + (b.later ? ` ${b.later} more further on, drawn as you get closer.` : '')));
      head.append(t); if (!away) { if (b.paused && !b.paused.soft && !tap) head.append(button('Try now', x => tell('/api/work/' + b.id, { resume: true }, x))); const go = button(tap ? 'Start book' : 'Stop book', x => { if (b.held && x.textContent === 'Start book') { x.textContent = 'Start and repaint it?'; return; } if (tap) delete books.get(b.id)?.hold; tell('/api/work/' + b.id, tap ? { mode: 'ahead', resume: true } : { mode: 'tap', stop: true }, x); }); go.setAttribute('aria-label', `${tap ? 'Start' : 'Stop'} drawing ${b.title}`); head.append(go); } out.append(head);
      const all = wide.has(b.id), q = all ? b.queue : b.queue.slice(0, 4); for (const [i, s] of q.entries()) out.append(row(s, [[s.asked && 'You asked for it', s.again && 'To be painted again'].filter(Boolean).join('. ')].filter(Boolean), ...act(...(i || !s.asked ? [['Draw next', one(b, s, 'go')]] : []), ['Stop', one(b, s, 'stop')])));
      if (b.queue.length > 4) out.append(button(all ? 'Show fewer' : `Show all ${b.queue.length + b.more}`, () => { all ? wide.delete(b.id) : wide.add(b.id); fill(); }, 'wide')); if (all && b.more) out.append(make('p', 'small', `And ${b.more} more after these.`));
    }
    const done = of('done').sort((a, b) => b[1].at - a[1].at).slice(0, 20); if (done.length) part('Done', ...done.map(([b, s]) => {
      const r = button('', () => { box.close(); const B = reading(); B?.book.id === b.id ? goTo(s.p) : openBook(b.id).then(() => goTo(s.p)); }, 'task shown'), t = make('div'), pic = make('div', 'thumb'); if (s.img) { const i = new Image(); i.loading = 'lazy'; i.alt = ''; i.src = '/pics/' + s.img; pic.append(i); }
      t.append(make('b', '', s.name), make('span', '', `${b.title}. ${when(s.at)}${s.took ? `, took ${long(s.took)}` : ''}`)); r.append(pic, t); return r; }));
    const all = list.reduce((n, b) => n + b.drawn, 0); out.append(make('p', 'small', `${many(all, 'picture', 'pictures')} in ${many(list.length, 'book', 'books')} so far. Each book's gallery shows all of its pictures.`));
    box.scrollTop = y; if (held) [...out.querySelectorAll('[aria-label]')].find(e => e.getAttribute('aria-label') === held)?.focus({ preventScroll: true });
  }
  return { gallery, drawings };
};
