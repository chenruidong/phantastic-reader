{
const PAGE_LINK = (typeof READER_PRIVATE === 'undefined' ? {} : READER_PRIVATE).pageLink || location.href.split('#')[0] + '#page';   // used by the shortcut instructions
const $ = id => document.getElementById(id), make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const wide = matchMedia('(min-width:1000px) and (orientation:landscape)');   // room for the picture beside its paragraph
let sample = null, sampleReady, store, settings = { auto: true, size: 19, by: 'agy', mode: 'ahead', pic: 'clear' }, B = null, job = null, paused = false, view = 'library';
const books = new Map();

// ---- storage: the artifact's private per-person database, or memory if it is not there
const mem = new Map();
const Store = async () => {
  let db = null, root = 'me/x/y';
  try { const [d, u] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')]); const id = await u?.id(); if (d && id) { db = d; root = 'data/users/' + id; } } catch {}
  const waiting = new Map(), running = new Map(), doc = p => db.doc(root + '/' + p);
  const again = async f => { try { return await f(); } catch (e) { if (e?.code !== 'unavailable' && e?.code !== 'resource_exhausted') throw e; await new Promise(r => setTimeout(r, 900 + Math.random() * 1500)); return f(); } };
  const put = (p, v) => {                       // one write at a time per document; only the newest waits
    waiting.set(p, v);
    if (!running.has(p)) running.set(p, (async () => { try { while (waiting.has(p)) { const x = waiting.get(p); waiting.delete(p); db ? await again(() => doc(p).set(x)) : mem.set(p, x); } } finally { running.delete(p); waiting.delete(p); } })());
    return running.get(p);
  };
  return {
    saved: !!db,
    put: (p, v) => put(p, JSON.parse(JSON.stringify(v))),
    get: async p => { if (!db) return mem.get(p) && structuredClone(mem.get(p)); const s = await again(() => doc(p).get()); return s.exists ? structuredClone(s.data()) : null; },
    list: async p => {
      if (!db) { const pre = p ? p + '/' : ''; return [...mem].filter(([k]) => k.startsWith(pre) && !k.slice(pre.length).includes('/')).map(([k, v]) => ({ id: k.slice(pre.length), ...structuredClone(v) })); }
      const s = await again(() => db.collection(p ? root + '/' + p : root).get()); return s.docs.map(d => ({ id: d.id, ...structuredClone(d.data()) }));
    },
    del: async p => { waiting.delete(p); await running.get(p)?.catch(() => {}); db ? await again(() => doc(p).delete()) : mem.delete(p); }
  };
};
const trouble = e => { console.warn(e); say(e?.code === 'quota_exceeded' ? 'Storage is full. Remove a book to make room.' : 'That could not be saved. Your reading is safe; the last change may be missing on your other devices.', 'OK'); };
// While the Mac is out of reach, changes wait here and go out when it answers again. Reading is never interrupted for that.
const unsent = new Map(), save = (p, v) => { unsent.delete(p); const x = JSON.parse(JSON.stringify(v)); return store.put(p, x).catch(e => { if (H && e?.code !== 'quota_exceeded') { if (!unsent.has(p)) unsent.set(p, x); console.warn(e); } else trouble(e); }); };
async function sendWaiting() {
  for (const [p, v] of [...unsent]) { try { if (/^b-[^/]+$/.test(p)) { const now = await store.get(p); if (!now || (now.opened || 0) > (v.opened || 0)) { unsent.delete(p); continue; } } if (unsent.get(p) !== v) continue; await store.put(p, v); if (unsent.get(p) === v) unsent.delete(p); } catch { return; } }   // read further on another device since: that one stands
}
const saveBook = b => { const { blocks, ...d } = b; return save(b.id, d); };
const saveSettings = () => save('settings', settings);
const saveScene = (b, s) => { const { fig, frame, jpeg, busy, comparing, ...d } = s; return save(`${b.id}/scenes/${s.id}`, d); };
const saveMem = () => save(`${B.book.id}/mem/looks`, B.mem);

// ---- the status strip. It answers something the reader just did, and leaves by itself.
let sayTimer;
function say(text, button, act, ms) {
  clearTimeout(sayTimer); const s = $('status'); s.hidden = !text; if (!text) return;
  s.firstElementChild.textContent = text; const b = s.lastElementChild; b.hidden = !button; b.textContent = button || ''; b.onclick = () => { s.hidden = true; act?.(); };
  ms ||= button ? 10000 : 0;                      // without a button it is work in progress, which clears it when it ends
  if (ms) sayTimer = setTimeout(() => s.hidden = true, ms);
}
const why = e => ({
  book_off: 'Pictures are turned off for this book.',   unsuitable: 'This passage is not one the reader will draw.', unchecked: 'This picture could not be checked first, so it was not drawn.',
  not_granted: 'Claude was not allowed for this page, so nothing can be drawn. Reload the page to be asked again.', sampling_disabled: 'Claude is not available for this account, so nothing can be drawn.',
  rate_limited: e.reason === 'usage_limit' ? `You have reached your ${H?.names[e.who] || 'Claude'} usage limit. Drawing can go on when it resets.` : 'Claude is busy with earlier requests. Wait a little, then try again.',
  session_expired: H ? `${H.names[e.who] || 'The tool'} is not signed in on the Mac.` : 'Please sign in to Claude again.', refused: 'Claude declined to draw this passage.', invalid_json: 'Claude\'s answer could not be read.', image_rejected: 'That image could not be used. Try a normal screenshot.',
  images_unavailable: 'Screenshots can\'t be read in this view. Paste the passage as text instead.', no_drawing: 'The drawing came back unfinished.', too_big: 'The drawing came back too large to keep.', none: 'Claude can\'t be reached from this view. Open the page in Claude to draw.'
})[e?.code] || (H ? (!e?.code || e.code === 'unavailable' ? 'The Mac can\'t be reached right now.' : 'That did not work this time.') : 'The connection to Claude was interrupted.');
const need = async book => { if (Plan.off(book || (view === 'reader' ? B?.book : P))) throw { code: 'book_off' }; await sampleReady; if (!sample) throw { code: 'none' }; return sample; };

// ---- views
function show(v) {
  view = v; if (H && v === 'library') localStorage.removeItem('open'); for (const id of ['library', 'reader', 'page']) $(id).hidden = id !== v; say('');
  if (v !== 'library' && books.size) $('notice').hidden = true; if (v !== 'page' && location.hash === '#page') history.replaceState(null, '', '#library'); scrollTo(0, 0);
  if (v === 'library') { shelf(); watch(); setup(); }
}
const H = window.helper || null, macOff = () => !!H?.away, has = s => !!(s.svg || s.img), engineNow = () => !H ? 'claude' : !H.state || H.state[settings.by] === 'ready' ? settings.by : ['codex', 'agy', 'claude'].find(e => H.state?.[e] === 'ready') || 'codex';
const picture = async (s, style, w) => { if (s.parts) style = null; if (s.img) return (await fetch('/pics/' + s.img)).blob(); const c = await Art.paint(s.svg.includes('xmlns=') ? s.svg : Art.clean(s.svg), style, w), blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); c.width = c.height = 0; return blob; };
const toImg = blob => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = i.onerror = () => URL.revokeObjectURL(u); i.src = u; return i; };

// The list of books. The Mac draws them a few pictures at a time, the one being read first; each line shows how far it is.
let rows = new Map(), watchTimer, menuFor = '';
function shelf() {
  const list = [...books.values()].sort((a, b) => (b.opened || 0) - (a.opened || 0)), ul = $('shelf'); rows = new Map();
  document.body.classList.toggle('busy', list.length > 0); $('shelfTitle').hidden = !list.length; ul.replaceChildren();
  for (const b of list) {
    const li = make('li'), btn = make('button', 'book'), cover = make('div', 'cover', b.title || 'Untitled'), info = make('div'), pos = b.kind === 'screen' ? 'Drawn from pages' : b.pos ? `${Math.max(1, Math.round(b.pos / b.total * 100))}% read` : 'Not started';
    info.append(make('b', '', b.title || 'Untitled'), make('span', '', [b.author, pos].filter(Boolean).join(', ')));
    const serBadge = make('span', 'ser-badge'); serBadge.hidden = true; info.append(serBadge);
    const bar = make('i', 'meter'), line = make('span', 'state'); bar.append(make('i')); bar.hidden = true; info.append(bar, line);
    btn.append(cover, info); btn.onclick = () => b.kind === 'screen' ? openPage(b.id) : openBook(b.id); li.append(btn);
    if (b.kind === 'file') { const more = make('button', 'dots', '⋯'), menu = make('div', 'row menu'); more.setAttribute('aria-label', `More for ${b.title || 'this book'}`); more.onclick = () => { menuFor = menuFor === b.id ? '' : b.id; fillShelf(); }; li.append(more, menu); rows.set(b.id, { b, bar, line, serBadge, menu, more }); }
    ul.append(li);
    if (b.cover) store.get(`${b.id}/scenes/${b.cover}`).then(s => s && has(s) && picture(s, b.style, 480)).then(p => { if (p) { cover.className = 'cover pic'; const i = toImg(p); i.alt = ''; cover.replaceChildren(i); } }).catch(() => {});
  }
  fillShelf();
}
function stateOf(w) {
  if (w.off) return 'Pictures are turned off for this book.'; const n = w.old ? `${w.drawn - w.old} of ${w.drawn} pictures repainted` : w.scanned < w.parts ? `${w.drawn} ${w.drawn === 1 ? 'picture' : 'pictures'}, still finding scenes` : `${w.drawn} of ${w.found} pictures`;
  if (w.mode === 'tap') return `${w.drawn} ${w.drawn === 1 ? 'picture' : 'pictures'}. ${w.held ? 'Kept as it is' : 'Stopped'}.`; if (w.stopped) return `${n}. All drawing is stopped.`;
  if (w.paused) return `${n}. ${waits(w.paused)}`; if (w.busy) return `${n}. Drawing now.`; if (!w.old && w.scanned >= w.parts && w.drawn >= w.found) return `All ${w.drawn} pictures are ready.`;
  return n + (w.scanning ? '. Reading it now.' : w.place === 0 ? '. Drawn first, a few each hour.' : '. Waiting its turn.');
}
function fillShelf() {
  const off = macOff();
  $('away').hidden = !off;
  if (off) $('awayText').textContent = H.configured === false ? 'No Mac connected. You can add and read books on this device; drawing and reading assistant are off.' : 'Your Mac is offline. Reading works normally; drawing and reading assistant are off until it is back.';
  if (H) {
    const l = off ? [] : Object.values(H.work || {}), n = l.reduce((n, w) => n + w.busy, 0), canSeries = !off && series.hasMultipleBooks();
    $('toSeries').hidden = !canSeries; $('toDesk').hidden = !l.length;
    $('desk').hidden = !rows.size || (!l.length && !canSeries);
    $('deskLine').textContent = off || !l.length ? '' : l.some(w => w.stopped) ? 'All drawing is stopped.' : n ? `${n} ${n === 1 ? 'picture is' : 'pictures are'} being drawn.` : 'Nothing is being drawn right now.';
  }
  for (const [id, { b, bar, line, serBadge, menu, more }] of rows) {
    const si = H ? series.infoFor(id) : null;
    if (si?.series) { serBadge.hidden = false; serBadge.textContent = `${si.series.name} · Book ${si.index + 1} of ${si.total}`; }
    else { serBadge.hidden = true; serBadge.textContent = ''; }
    const w = H?.work?.[id];
    if (off) { bar.hidden = true; line.textContent = w?.drawn ? `${w.drawn} ${w.drawn === 1 ? 'picture' : 'pictures'}.` : ''; }
    else if (w) { const all = w.old ? w.drawn : w.found; bar.hidden = !all || w.off; bar.firstChild.style.width = all ? `${(w.old ? w.drawn - w.old : w.drawn) / all * 100}%` : 0; line.textContent = stateOf(w); if (!b.cover && w.cover) { b.cover = w.cover; if (!menuFor) return shelf(); } }
    const hasActions = !off || !!(w?.drawn || b.cover || b.localOnly);
    more.hidden = !hasActions;
    const open = hasActions && menuFor === id;
    more.setAttribute('aria-expanded', open); menu.hidden = !open; if (!open) { menu.replaceChildren(); continue; } if (menu.childElementCount) continue;
    const add = (t, act, k = '') => { const x = make('button', k, t); x.type = 'button'; x.onclick = () => act(x); menu.append(x); }, tell = v => { menuFor = ''; fillShelf(); H.call('/api/work/' + id, 'POST', v).then(look, () => say('The Mac can\'t be reached, so nothing was changed.', 'OK')); };
    if (w?.drawn || (off && b.cover)) add('Pictures', async () => { menuFor = ''; await openBook(id); beside_('pics'); });
    if (H && !off && series.hasMultipleBooks()) add('Book series', () => { menuFor = ''; fillShelf(); series.open(id); });
    if (w && !w.off && !off) { if (w.mode !== 'tap' && w.place > 1) add('Draw this one next', () => tell({ next: true })); add(w.mode === 'tap' ? 'Draw this book' : 'Stop drawing this book', () => { if (w.mode === 'tap') delete b.hold; tell({ mode: w.mode === 'tap' ? 'ahead' : 'tap', ...(w.mode === 'tap' ? { resume: true } : { stop: true }) }); }); if (w.paused && !w.paused.soft) add('Try now', () => tell({ resume: true })); }
    if (!off || b.localOnly) add('Remove book', x => { if (x.textContent === 'Remove book') { x.textContent = 'Remove it and its pictures?'; return; } menuFor = ''; books.delete(id); shelf(); removeBook(id); }, 'warn');
  }
}
// What is missing before anything can be drawn, in plain words. Only shown while no drawing tool is ready.
const TOOLS = [['codex', 'Codex, from OpenAI', 'paints pictures', 'brew install --cask codex', 'codex login'], ['agy', 'Antigravity, from Google', 'paints pictures', 'brew install --cask antigravity-cli', 'agy'], ['claude', 'Claude Code, from Anthropic', 'makes simpler line drawings', 'brew install --cask claude-code', 'claude auth login']];
function setup() {
  const st = H?.state; $('setup').hidden = !st || !!H.away || Object.values(st).includes('ready'); if ($('setup').hidden) return;
  $('tools').replaceChildren(...TOOLS.map(([k, name, does, get, sign]) => {
    const li = make('li'), there = st[k] !== 'missing'; li.append(make('b', '', name), ` ${does}. ${there ? 'It is on your Mac but not signed in:' : 'Not found on your Mac:'}`);
    for (const c of there ? [sign] : [get, sign]) li.append(make('code', '', c)); return li; }));
}
const old = t => t && Math.abs(Date.now() - t) > 180000;     // an answer kept from earlier, shown while the Mac is away, says nothing about now
const look = async () => { try { const l = await H.call('/api/work'); H.work = l; reach(!Object.values(l).some(w => old(w.now))); } catch (e) { reach(false); throw e; } finally { if (view === 'library') fillShelf(); } };
function applyOfflineUI() {
  const off = macOff();
  document.documentElement.classList.toggle('mac-offline', off);
  $('toPage').hidden = off;
  $('ask').hidden = !H || off;
  if (off) {
    picked = null; $('beside').hidden = true; noWho();
    const askEl = $('words').querySelector('.ask'); if (askEl) keepPlace(() => askEl.remove());
    if (chosen) choose();
    if ($('drawings').open) $('drawings').close();
    if ($('seriesDialog').open) $('seriesDialog').close();
  }
  chat?.onReachChanged?.(!off);
  drawingNote();
  if ($('sheet').open && B) syncOptions();
  if (view === 'library') { fillShelf(); setup(); }
  if (view === 'reader' && B) { for (const s of B.scenes.values()) if (s.fig) s.fig.draw(); arrange(); }
}
// Is the Mac there? Said quietly in the book list and in Options, never over the text.
function reach(yes, opts) {
  if (!H) return;
  if (opts && typeof opts.configured === 'boolean') H.configured = opts.configured;
  const was = H.away; H.away = !yes;
  if (yes) {
    lost = 0; told = '';
    if (unsent.size) sendWaiting();
    if (!H.state) H.engines().then(s => { H.state = s; if (view === 'library') setup(); }, () => {});
    if (B) for (const s of B.scenes.values()) if (s.local) { delete s.local; s.failed = ''; redraw(s); }
    if (was) {
      series?.load?.();
      if (view === 'library') {
        store?.list?.('').then(list => {
          for (const d of list) if (d.id.startsWith('b-')) books.set(d.id, d);
          if (view === 'library') shelf();
        }).catch(() => {});
        watch();
      } else if (view === 'reader' && B) work();
    }
  } else {
    if (window.readerApp) { clearTimeout(watchTimer); clearTimeout(workTimer); }
    if (B && !was) for (const s of B.scenes.values()) if (s.busy && job?.s !== s && !has(s)) { s.busy = ''; redraw(s); }
  }
  if (was !== H.away || opts) applyOfflineUI();
}
// How drawing goes for the open book, kept up to date while Options is open.
function drawingNote() {
  if (!H || !B) return;
  const w = B.work;
  $('shProg').textContent = H.away ? (H.configured === false ? 'No Mac connected. Drawing and reading assistant are off.' : 'Your Mac is offline. Drawing and reading assistant are off until it is back.') : progress(w);
  $('retry').hidden = H.away || !w?.paused || !!w.paused.soft || w.mode === 'tap';
}
async function watch() {
  clearTimeout(watchTimer); if (!H || view !== 'library') return;
  if (H.away && window.readerApp) return;
  if (!document.hidden) await look().catch(() => {});
  clearTimeout(watchTimer);
  if (!(H.away && window.readerApp)) watchTimer = setTimeout(watch, H.away ? 20000 : 8000);
}

// ---- opening a file
async function addFiles(files) {                  // one opens; several join the list
  const l = [...files], missed = []; if (l.length < 2) return addFile(l[0]);
  for (const f of l) { const t = await addFile(f, true); if (t) missed.push(`${f.name}: ${t}`); }
  shelf(); watch(); if (H) series.load(); $('notice').hidden = !missed.length; $('notice').textContent = missed.join(' ');
}
async function addFile(file, stay) {
  if (!file) return; const note = (t) => { $('notice').hidden = !t; $('notice').textContent = t || ''; };
  note(`Opening ${file.name}…`); $('add').disabled = true;
  try {
    const got = await Books.open(file, p => note(`Opening ${file.name}: ${Math.round(p * 100)}%`)), id = 'b-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const enc = new TextEncoder(), chunks = []; let cur = [], size = 0;
    for (const b of got.blocks) { const n = enc.encode(JSON.stringify(b)).length + 1; if (size + n > 180000) { chunks.push(cur); cur = []; size = 0; } cur.push(b); size += n; } chunks.push(cur);
    const book = { id, kind: 'file', title: got.title, author: got.author, ...(got.seriesName ? { seriesName: got.seriesName } : {}), ...(got.seriesIndex != null ? { seriesIndex: got.seriesIndex } : {}), chapters: got.chapters, total: got.blocks.length, chunks: chunks.length, pos: 0, style: null, guide: null, pic: settings.pic, opened: Date.now(), ...(macOff() ? { localOnly: true } : {}) };
    for (let i = 0; i < chunks.length; i++) { note(`Saving ${got.title}: ${Math.round((i + 1) / chunks.length * 100)}%`); await store.put(`${id}/chunks/c${String(i).padStart(3, '0')}`, { b: chunks[i] }); }
    await store.put(id, book); books.set(id, book); note(''); if (!stay) { if (H && !macOff()) series.load(); await openBook(id, got.blocks); }
  } catch (e) { console.warn(e); $('add').disabled = false; const t = (e.friendly ? e.message : e?.code === 'quota_exceeded' ? 'Storage is full. Remove a book to make room.' : 'This file could not be opened. If it opens in another reader, please tell Claude which kind of file it is.'); note(t); return t; }
  $('add').disabled = false;
}

// ---- the reader
async function openBook(id, blocks, opts = {}) {
  const book = books.get(id), peek = opts.peek === true; show('reader'); $('chNav').hidden = true; if (H && !peek) localStorage.setItem('open', id); $('words').replaceChildren(make('p', '', 'Opening…'));
  try {
    const [chunks, scenes, memo, atlas] = await Promise.all([blocks ? null : store.list(id + '/chunks'), store.list(id + '/scenes').catch(() => []), store.get(id + '/mem/looks').catch(() => null), H ? store.get(id + '/mem/atlas').catch(() => null) : null]);
    blocks ||= chunks.sort((a, b) => a.id < b.id ? -1 : 1).flatMap(c => c.b);
    if (blocks.length < book.total) throw new Error('missing text');
    const startAt = Number.isInteger(opts.target) ? Math.max(0, Math.min(blocks.length - 1, opts.target)) : (book.pos || 0);
    B = { book, blocks, scenes: new Map(scenes.map(s => [s.id, s])), mem: { looks: [], designs: {}, done: [], ...memo }, parts: Plan.parts(book, blocks), at: startAt, atlas, peek };
  } catch (e) { console.warn(e); $('words').replaceChildren(make('p', '', macOff() ? 'This book has not been downloaded to this device yet. Open Phantastic once while your Mac is online to read it offline.' : 'This book could not be loaded. Check the connection, go back and open it again.')); return; }
  if (!H && !book.pic) { book.pic = settings.pic; if (book.pic === 'clear') { B.mem.done = []; saveMem(); for (const s of [...B.scenes.values()]) if (!has(s) && !s.skip) { B.scenes.delete(s.id); store.del(`${id}/scenes/${s.id}`).catch(trouble); } } }   // read again for long descriptions
  paused = false; if (!peek) { book.opened = Date.now(); saveBook(book); }
  const sel = $('chapter'); sel.replaceChildren(...book.chapters.map((c, i) => { const o = make('option', '', c.title); o.value = i; return o; }));
  goTo(B.at, { center: opts.center === true }); if (!peek && kept('choosing')?.id === id) { const { a, z } = kept('choosing'); if (B.els[z]) { goTo(a); choose(a, z); } } else choose();
  if (H) chat.onBookOpen(id, { peek });
}
const chapterOf = i => { let c = 0; B.book.chapters.forEach((x, k) => { if (x.at <= i) c = k; }); return c; };
function goTo(i, opts = {}) { if (!B.els) renderBook(); const e = i > 0 && B.els[i], pad = opts.center ? Math.min(220, Math.round(innerHeight * .22)) : 70; scrollTo(0, e ? Math.max(0, e.getBoundingClientRect().top + scrollY - pad) : 0); B.at = i; mark(); settled(); }
// The whole book is one long page, so reading runs on from chapter to chapter. Text is light; pictures load when near.
function renderBook() {
  const { book, blocks } = B, starts = new Set(book.chapters.map(c => c.at)), els = [], page = document.createDocumentFragment();
  for (let i = 0; i < blocks.length; i++) {
    const k = blocks[i][0], e = make(k === 'b' ? 'hr' : k === 'h' ? 'h2' : 'p', k === 'q' ? 'q' : ''); e.dataset.i = i; if (i && starts.has(i)) e.classList.add('start'); let it = false;
    for (const part of blocks[i].slice(1).split(/([\uE000\uE001])/)) if (part === '\uE000') it = true; else if (part === '\uE001') it = false; else if (part) e.append(it ? make('i', '', part) : part);
    els.push(e); page.append(e);
  }
  B.els = els; B.rows = null; sized.disconnect();
  if (!wide.matches) for (const s of inOrder()) { s.fig ||= figure(s, book, { passage: true }); if (els[s.q]) spot(s).after(s.fig); }
  Clear.unlight(); $('words').replaceChildren(page); arrange();
}
// Where the paragraph being read stands on the screen. If the text above it changes height, when the book's typeface
// arrives for example, the page moves along so that the paragraph stays put.
const mark = () => { const e = B?.els?.[B.at]; B.top = e ? e.getBoundingClientRect().top : null; };
new ResizeObserver(() => { if (view !== 'reader' || !B?.els || B.top == null || raf || innerWidth !== width) return; const d = B.els[B.at].getBoundingClientRect().top - B.top; if (Math.abs(d) > 1) scrollBy(0, d); }).observe($('words'));
// The first paragraph that reaches below a height on the screen. Paragraphs are in order, so few need to be measured.
function under(y) { let a = 0, z = (B?.els?.length || 0) - 1; if (z < 0) return null; while (a < z) { const m = (a + z) >> 1; B.els[m].getBoundingClientRect().bottom > y ? z = m : a = m + 1; } return B.els[a]; }
// Changing what is above the reader's eye must not move the line they are on. On a wide screen a picture's own passage
// stays put while it is in the middle of the screen.
function keepPlace(fn, s) {
  const own = s && wide.matches && B?.els?.[s.q]?.getBoundingClientRect().bottom > innerHeight * .3 && B.els[s.p].getBoundingClientRect().top < innerHeight - 40, a = view === 'reader' && (own ? B.els[s.p] : under(wide.matches ? innerHeight * .4 : 70)), t = a && a.getBoundingClientRect().top; fn();
  if (a?.isConnected) { const d = a.getBoundingClientRect().top - t; if (Math.abs(d) > 1) scrollBy(0, d); mark(); }
}
const inOrder = () => [...B.scenes.values()].sort((a, b) => a.p - b.p || (a.pick ? a.pick[0] : -1) - (b.pick ? b.pick[0] : -1));
// Where a picture goes: under its last paragraph, below the pictures of earlier words in it.
const spot = s => { const l = inOrder(); return l.slice(0, l.indexOf(s)).findLast(o => o.q === s.q && o.fig?.parentNode)?.fig || B.els[s.q]; };
// The selected words of a picture, as they stand on the page.
function wordsOf(s) {
  const r = document.createRange(), put = (e, n, set) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let t; t = w.nextNode();) { if (n <= t.data.length) return set.call(r, t, n); n -= t.data.length; } set.call(r, e, e.childNodes.length); };
  put(B.els[s.p], s.pick[0], r.setStart); put(B.els[s.q], s.pick[1], r.setEnd); return r;
}
function place(s, asked) {           // asked: shown even before there is a picture, because the reader wants one here
  if (!B?.els?.[s.q]) return; if (asked) (B.open ||= new Set()).add(s.id); s.fig ||= figure(s, B.book, { passage: true });
  keepPlace(() => { if (wide.matches) arrange(); else { s.fig.remove(); spot(s).after(s.fig); } }, s);
}
// Wide screens: the text runs down the middle. Where there is a picture, the text steps to the left and the picture
// stands on its right, level with its passage; the text goes back to the middle once the picture has ended. The column
// is equally wide in both places, so no line breaks anew or moves up or down. Passages that share paragraphs share a row.
function arrange() {
  if (!wide.matches || !B?.els) return; const rows = [], old = B.rows || new Map(), now = new Map(), fresh = [];
  for (const s of inOrder()) {
    if (!B.els[s.q]) continue; if (!has(s) && !B.open?.has(s.id)) { s.fig?.remove(); continue; }
    s.fig ||= figure(s, B.book, { passage: true }); const r = rows.at(-1); if (r && s.p <= r.q) { r.q = Math.max(r.q, s.q); r.figs.push(s.fig); } else rows.push({ p: s.p, q: s.q, figs: [s.fig] });
  }
  for (const r of rows) {
    const k = r.p + '-' + r.q, o = old.get(k), l = o && [...o.box.children].filter(e => e.tagName === 'FIGURE'); if (l && l.length === r.figs.length && l.every((f, i) => f === r.figs[i])) { now.set(k, o); old.delete(k); } else fresh.push([k, r]);
  }
  for (const o of old.values()) { for (const e of [B.els[o.p], ...o.box.children]) sized.unobserve(e); for (const e of o.left) e.classList.remove('side'); o.box.remove(); o.room?.remove(); }
  for (const [k, r] of fresh) {
    const o = { p: r.p, q: r.q, box: make('aside', 'pics'), left: [], room: null }; o.box.setAttribute('aria-label', 'Picture for this passage'); o.box.append(...r.figs);
    B.els[r.p].before(o.box); now.set(k, o); for (const e of [B.els[r.p], ...r.figs]) sized.observe(e);
  }
  B.rows = now; if (fresh.length || old.size) fit();     // a picture that only changed its size is seen by `sized`
}
// How far the text beside each picture reaches. The next picture and the next chapter wait until this one has ended.
function fit() {
  for (const o of B.rows.values()) { o.room?.remove(); o.room = null; }
  const { els, rows } = B, px = v => parseFloat(v) || 0, at = i => els[i].getBoundingClientRect(), first = new Set([...rows.values()].map(o => o.p)), todo = [];
  for (const o of rows.values()) {
    const top = at(o.p).top, text = at(o.q).bottom - top; let h = 0, j = o.q + 1, room = 0; for (const f of o.box.children) if (!f.classList.contains('full')) h += f.offsetHeight + px(getComputedStyle(f).marginBottom);
    while (j < els.length && !first.has(j) && !els[j].classList.contains('start') && at(j).top < top + h - 8) j++;
    if (h > text && (j === els.length || first.has(j) || els[j].classList.contains('start'))) room = top + h - (j < els.length ? at(j).top : at(j - 1).bottom);
    todo.push([o, els.slice(o.p, j), room, Math.max(text, h), top - o.box.getBoundingClientRect().top + px(o.box.style.marginTop), els[j]]);
  }
  for (const [o, left] of todo) { const keep = new Set(left); for (const e of o.left) if (!keep.has(e)) e.classList.remove('side'); }
  for (const [o, left, room, tall, top, next] of todo) {
    for (const e of left) if (!e.classList.contains('side')) e.classList.add('side'); o.left = left;
    if (room > .5) { o.room = make('div', 'room'); o.room.style.height = room + 'px'; const b = next?.previousElementSibling; next ? (b.classList.contains('pics') ? b : next).before(o.room) : $('words').append(o.room); }
    o.box.style.height = tall + 'px'; if (Math.abs(top - px(o.box.style.marginTop)) > .5) o.box.style.marginTop = top + 'px';
  }
}
const sized = new ResizeObserver(() => { if (wide.matches && B?.rows) keepPlace(fit); });
wide.addEventListener('change', () => { if (view === 'reader' && B) { const i = B.at; for (const s of B.scenes.values()) s.fig?.remove(); B.els = null; goTo(i); if (chosen) choose(chosen.a, chosen.z); } });

// Pictures are held only while they are within a few screens, so a long book stays light on a phone.
const near = new IntersectionObserver(l => { for (const x of l) x.target.near(x.isIntersecting); }, { rootMargin: '2500px 0px' });

// ---- one picture: waiting, being drawn, or done
function figure(s, book, o = {}) {
  // A passage can have a painting and a clear drawing. One shows; the other waits in s.other.
  const SIDE = ['svg', 'img', 'shape', 'top', 'above', 'parts', 'doubts', 'caption', 'filled', 'by', 'brief', 'versions', 'where', 'people'], side = () => Object.fromEntries(SIDE.filter(k => s[k] || (k === 'where' && s[k] === '')).map(k => [k, s[k]]));
  const kindOf = x => x.svg ? (x.parts ? 'clear' : 'paint') : x.img ? (x.parts ? 'mix' : 'paint') : '', NAME = { clear: 'clear drawing', mix: 'calm painting', paint: 'painting' };
  // a picture of the book's chosen kind, for a passage that has another
  const maker = to => { const k = book.pic; if (!o.passage || !['clear', 'mix'].includes(k) || kindOf(s) === k || (s.other && kindOf(s.other) === k)) return; const b = make('button', '', `Make a ${NAME[k]}`); b.onclick = () => { if (!H) s.other = side(); else for (const x of ['svg', 'img', 'parts']) delete s[x]; paused = false; delete s.wish; draw(s, true); }; to.append(b); };
  const swapper = to => { if (!s.other) return false; const b = make('button', '', `Show the ${kindOf(s.other) === kindOf(s) ? 'other ' : ''}${NAME[kindOf(s.other)]}`); b.onclick = () => { const now = has(s) ? side() : null, next = s.other; for (const k of SIDE) delete s[k]; Object.assign(s, next, { other: now, failed: '', jpeg: null }); Clear.unlight(); redraw(s); if (book.kind === 'file' || book.keep) saveScene(book, s); }; to.append(b); return true; };
  // What the check found, for whoever opens the picture's menu. It never appears by itself.
  const found = x => {
    const l = x.doubts || [], of = k => l.filter(d => d.kind === k).map(d => d.tell), out = of('covers').map(t => 'Shows only one part of the passage: ' + t); if (!x.doubts || s.fixing) return out;
    for (const [k, t] of [['missing', 'In the text but not shown: '], ['added', 'Shown but not in the text: '], ['vague', 'Hard to recognise: ']]) if (of(k).length) out.push(t + of(k).join('; ') + '.'); return [...out, ...of('wrong')];
  };
  const text = () => o.passage ? B?.els?.slice(s.p, s.q + 1) || [] : [], ask = go => { $('wishText').value = ''; $('wish').returnValue = 'no'; $('wish').showModal(); $('wish').onclose = () => { if ($('wish').returnValue === 'go') go($('wishText').value.trim()); }; };
  const f = make('figure'); let open = false; f.draw = () => {
    f.replaceChildren();
    if (s.busy || !has(s)) open = false;
    if (macOff() && !has(s)) { f.hidden = true; return; }
    f.hidden = false;
    if (s.busy && H && o.passage && B?.work?.stopped) { const b = make('button', 'todo', 'Start drawing'); b.onclick = () => { b.disabled = true; H.call('/api/work', 'POST', { stop: false }).then(work, () => { b.disabled = false; reach(false); }); }; f.append(make('p', 'soon', 'All drawing is stopped, so this picture waits.'), b); return; }
    if (s.busy) { if (H) { const p = !o.passage ? null : B?.work?.paused; f.append(make('p', 'soon', p && !p.soft ? 'This picture has to wait. ' + waits(p) : 'A picture is on its way.')); return; } const fr = make('div', 'frame live'); fr.style.aspectRatio = s.kind === 'person' ? '9/11' : '4/3'; fr.append(make('span', 'wait', s.busy)); f.append(fr); s.frame = fr; return; }
    if (!has(s)) { const b = make('button', 'todo', s.failed ? 'Try this picture again' : 'Draw this'); b.setAttribute('aria-label', b.textContent + ': ' + s.title); b.onclick = () => { paused = false; draw(s, true); }; f.append(b); swapper(f); if (s.failed || s.stopped) f.append(make('p', '', s.failed || 'You stopped this picture.')); return; }
    // The picture alone. A calm painting may have a second one of the same scene, from above.
    const kind = kindOf(s), up = !!s.top && settings.look === 'above', now = up ? s.top : s, [w, h] = s.img ? (now.shape === 'tall' ? [800, 1200] : [1200, 800]) : (/viewBox="([^"]+)"/.exec(s.svg)?.[1].split(/[\s,]+/).slice(2).map(Number) || [1000, 700]), i = new Image(w, h); i.alt = s.caption || s.title;
    i.style.aspectRatio = `${w}/${h}`;             // holds its room before it is loaded, so the text does not jump
    let on = false; i.near = yes => { if (yes === on) return; on = yes; if (!yes) { i.removeAttribute('src'); return; } picture(now, kind === 'paint' ? book.style : null, 1400).then(b => { if (!on) return; i.onload = () => URL.revokeObjectURL(i.src); i.src = URL.createObjectURL(b); if (!H && now === s) s.jpeg = b; }).catch(() => i.replaceWith(make('p', '', 'This picture could not be shown.'))); }; near.observe(i);
    // numbers only on what is not obvious; a clear drawing says so by explaining it
    const parts = (kind === 'clear' ? now.parts.filter(p => p.note).map(p => ({ ...p, at: [p.at[0], p.at[1] / .7] })) : (now.parts || []).filter(p => p.show && p.at)).slice(0, 5), box = Clear.labelled(i, parts, { text }), stage = box.firstChild; box.style.setProperty('--shape', w / h); if (w < h) box.style.maxWidth = '30em'; f.append(box);
    if (s.top) { const v = make('button', 'chip view', up ? 'Natural view' : 'From above'); v.onclick = () => { settings.look = up ? 'natural' : 'above'; saveSettings(); Clear.unlight(); for (const x of B?.scenes.values() || [s]) if (x.top) redraw(x); }; stage.append(v); }
    const more = make('button', 'chip more', '⋯'), about = make('div', 'about'); more.setAttribute('aria-label', 'About this picture'); stage.append(more); f.append(about);
    const show = () => { about.hidden = !open; more.setAttribute('aria-expanded', open); if (!open) return;
      about.replaceChildren();
      about.append(make('p', 'cap', s.caption || s.title)); if (s.filled?.length) about.append(make('p', '', 'Not in the text, a guess: ' + s.filled.join('; ') + '.')); for (const t of found(now)) about.append(make('p', '', t)); if (s.failed && !macOff()) about.append(make('p', '', s.failed));
      if (H && !macOff() && kind === 'paint') versions(about, s, book);
      const row = make('div', 'row');
      if (!macOff()) {
        const again = make('button', '', kind === 'paint' ? 'Improve' : 'Draw again'), del = make('button', '', 'Remove'); row.append(again);
        if (H && kind === 'paint' && s.brief) { const c = make('button', '', 'Compare'); c.disabled = !!s.comparing; c.onclick = () => compare(s, book); row.append(c); } swapper(row); maker(row); row.append(del);
        again.onclick = () => ask(wish => { if (kind === 'paint') return improve(s, book, wish); if (H) for (const k of ['svg', 'img', 'parts', 'top', 'above']) delete s[k]; paused = false; s.wish = wish; draw(s, true); });
        del.onclick = () => { const was = { ...s }; Clear.unlight(); if (o.passage) { Object.assign(s, { svg: '', img: '', top: null, above: false, parts: null, versions: null, caption: '', filled: [], failed: '', skip: true }); B?.open?.delete(s.id); redraw(s); saveScene(book, s); say('Picture removed.', 'Undo', () => { Object.assign(s, was); redraw(s); saveScene(book, s); }, 8000); } else { f.hidden = true; if (book.keep) store.del(`${book.id}/scenes/${s.id}`).catch(trouble); say('Picture removed.', 'Undo', () => { f.hidden = false; if (book.keep) saveScene(book, s); }, 8000); } };
      } else { swapper(row); }
      if (row.childElementCount) about.append(row); };
    more.onclick = () => { open = !open; show(); }; show();
  };
  f.draw(); return f;
}
const redraw = s => view === 'reader' && B ? (s.fig || wide.matches) && keepPlace(() => { s.fig?.draw(); arrange(); }, s) : s.fig?.draw();

// One request at a time. Shows the drawing as it is being made.
async function run(s, label, prompt, opts = {}) {
  const ask = await need(), ctl = new AbortController(); job = { ctl, s }; s.busy = label; s.failed = ''; redraw(s); let last = 0;
  try {
    const { about, places, ...rest } = opts; opts = rest; Ask.passed(await ask.json(Ask.check(about, places), { signal: ctl.signal, cache: false, ...(opts.images ? { images: opts.images } : {}) }), places);
    const r = await ask(prompt, { modelTier: 'complex', signal: ctl.signal, cache: false, ...opts, onText: ({ text }) => {
      if (Date.now() - last < 1400) return; last = Date.now(); const v = Art.clean(text); if (!v || !s.frame) return;
      const i = toImg(new Blob([v], { type: 'image/svg+xml' })), fr = s.frame; i.alt = ''; i.addEventListener('load', () => { fr.querySelector('img')?.remove(); fr.prepend(i); }); } });
    const d = Ask.readDrawing(r.text); if (d.unsuitable) throw { code: 'unsuitable' }; if (d.unreadable) throw { code: 'unreadable' }; if (!d.svg) throw { code: 'no_drawing' }; if (d.svg.length > 200000) throw { code: 'too_big' }; return d;
  } finally { s.busy = ''; s.frame = null; job = null; }
}

const plain = (i, j) => Plan.plain(B.blocks, i, j);
function context(s) {
  const c = Plan.context(B, s); if (H) return c;
  for (const o of inOrder().reverse()) if (o.svg && o !== s && o.q <= s.q && c.sketches.length < 2) for (const g of new DOMParser().parseFromString(o.svg, 'image/svg+xml').querySelectorAll('g[data-who]')) { const w = g.getAttribute('data-who'), t = new XMLSerializer().serializeToString(g); if (c.who.some(x => Plan.same(x, w)) && t.length < 5000 && c.sketches.length < 2 && !c.sketches.some(x => x.includes(`data-who="${w}"`))) c.sketches.push(t); }
  return c;
}
const learn = (s, d) => Plan.learn(B.mem, s, d.designs);

async function draw(s, asked) {
  if (Plan.off(B.book)) { s.failed = why({ code: 'book_off' }); redraw(s); return; }
  if (H) { s.failed = ''; s.skip = false; s.busy = 'Next in line…'; redraw(s); const { fig, frame, jpeg, busy, ...d } = s; H.call(`/api/work/${B.book.id}/draw`, 'POST', (delete d.local, d)).then(() => work(), e => { s.busy = ''; s.failed = why(e); s.local = true; redraw(s); }); return; }
  const mine = B; if (job) { if (!asked) return; if (job.s === s) return; job.ctl.abort(); while (job) await new Promise(r => setTimeout(r, 60)); }
  try {
    if (!B.book.style) { await pickStyle(); if (B !== mine) return; }
    if (asked) s.skip = false;
    if (B.book.pic === 'clear') { await clear(s); if (B === mine) later(); return; }
    const by = engineNow(), d = by === 'claude' ? await run(s, 'Drawing…', Ask.draw(context(s)), { about: Plan.text(B.blocks, s) }) : await paint(s, mine.book, by, () => Ask.brief(context(s))); take1(s, d, by);
    saveScene(mine.book, s); mine.book.cover = s.id; saveBook(mine.book); if (B === mine) { learn(s, d); saveMem(); } redraw(s); if (B === mine) later();
  } catch (e) { stopped(e, s); }
}
// A clear drawing: made from the passage, checked against it, and put right once if the check finds mistakes.
async function clear(s) {
  const mine = B, book = B.book, c = context(s), ask = await need(), ctl = new AbortController(), o = { signal: ctl.signal, cache: false }; job = { ctl, s }; s.busy = 'Drawing it clearly…'; s.failed = ''; redraw(s);
  const can = (await ask.limits().catch(() => null))?.images, draw = async last => Ask.readExplain((await ask(Ask.explain(c, s.wish, last), { ...o, modelTier: 'complex' })).text, c.passage);
  const check = async (d, earlier) => Ask.mistakes(await ask.json(Ask.proof(c.said, d, earlier), { ...o, ...(can ? { images: [await picture(d, null, 1000)] } : {}) }), book.placesOnly);
  const show = async (d, fixing) => { if (s.skip) return false; Object.assign(s, { svg: d.svg, parts: d.parts, caption: d.caption, filled: d.filled, doubts: Ask.doubts(d), fixing, by: 'claude', img: '', brief: null, versions: null, jpeg: null }); saveScene(book, s); if (!book.cover) { book.cover = s.id; saveBook(book); } s.busy = ''; if (B === mine) redraw(s); return true; };
  try {
    Ask.passed(await ask.json(Ask.check([c.whole, s.wish || ''].join('\n'), false), o), false);
    await Ask.settle({ draw, check: d => check(d), review: check, show });
    delete s.wish;
  } finally { s.busy = ''; s.fixing = false; job = null; }
}
const take1 = (s, d, by) => { const v = d.img ? { img: d.img, shape: d.shape } : { svg: d.svg }; Object.assign(s, { svg: '', img: '', ...v, by, caption: d.caption || s.caption, filled: d.filled, brief: d.scene ? { scene: d.scene, shape: d.shape, designs: d.designs } : s.brief || null, versions: H ? { ...s.versions, [by]: { ...v, secs: d.secs || 0 } } : null }); s.jpeg = null; };
// A generated picture: first a brief in the reader's own words, then the generator paints it.
async function paint(s, book, by, prompt, o = {}) {
  const ask = await need(), ctl = new AbortController(); job = { ctl, s }; s.busy = 'Reading the passage…'; s.failed = ''; redraw(s);
  try {
    const b = o.brief || Ask.checkBrief(await ask.json(prompt(), { modelTier: 'default', signal: ctl.signal, cache: false, images: o.images })); if (b.unsuitable) throw { code: 'unsuitable' }; if (b.unreadable) throw { code: 'unreadable' }; if (!b.scene) throw { code: 'invalid_json' };
    if (!book.style && b.meta) setStyle(book, b); s.busy = `${H.names[by]} is painting…`; redraw(s);
    const v = await H.paint(by, Ask.canvas(book, b, o.wish), { shape: b.shape, places: book.placesOnly, ref: o.ref, signal: ctl.signal }); return { ...b, ...v };
  } finally { s.busy = ''; s.frame = null; job = null; }
}
function setStyle(b, d) { const g = Ask.checkStyle(d.meta); b.style = g.style; b.guide = { world: g.world, palette: g.palette }; }
// The same brief painted by every generator that is signed in, to choose from.
function versions(f, s, book) {
  const all = Object.entries(s.versions || {}); if (all.length < 2 && !s.comparing) return; const row = make('div', 'versions');
  for (const [by, v] of all) { const b = make('button'), t = make('div', 'thumb'); b.setAttribute('aria-pressed', by === s.by); picture(v, book.style, 480).then(p => { const i = toImg(p); i.alt = ''; t.append(i); }).catch(() => {}); b.append(t, make('span', '', H.names[by] + (v.secs ? `, ${v.secs} s` : ''))); b.onclick = () => { Object.assign(s, { svg: '', img: '', shape: '' }, v, { by }); delete s.secs; s.jpeg = null; if (book.kind === 'file' || book.keep) saveScene(book, s); redraw(s); }; row.append(b); }
  for (const by of s.comparing || []) row.append(make('div', 'thumb wait2', H.names[by] + ' is painting…')); f.append(row);
}
async function compare(s, book) {
  if (Plan.off(book)) { say(why({ code: 'book_off' }), 'OK'); return; }
  H.state = await H.engines(true).catch(() => H.state); const todo = ['codex', 'agy', 'claude'].filter(e => H.state?.[e] === 'ready' && !s.versions?.[e]); if (!todo.length) { say(Object.values(H.state).includes('signed_out') ? 'Every generator that is signed in has painted this one. Sign in to the others on the Mac to add them.' : 'Every generator has already painted this one.', 'OK', null, 7000); return; }
  s.comparing = new Set(todo); redraw(s); const failed = [];
  await Promise.all(todo.map(async by => {
    try { let v; if (by === 'claude') { Ask.passed(await sample.json(Ask.check(Ask.canvas(book, s.brief), book.placesOnly)), book.placesOnly); const d = Ask.readDrawing((await sample(Ask.vector(book, s.brief), { modelTier: 'complex' })).text); if (!d.svg) throw { code: 'no_drawing' }; v = { svg: d.svg }; } else { const r = await H.paint(by, Ask.canvas(book, s.brief), { shape: s.brief.shape, places: book.placesOnly }); v = { img: r.img, shape: s.brief.shape, secs: r.secs }; } s.versions = { ...s.versions, [by]: v }; if (book.kind === 'file' || book.keep) saveScene(book, s); }
    catch (e) { console.warn(e); failed.push(`${H.names[by]}: ${why(e)}`); } finally { s.comparing.delete(by); if (!s.comparing.size) s.comparing = null; redraw(s); }
  })); if (failed.length) say(failed.join(' '), 'OK');
}
async function improve(s, book, wish) {
  if (job) { say('One picture is already being drawn. Try again when it is done.', 'OK', null, 5000); return; }
  const mine = B;
  try {
    const ask = await need(), can = (await ask.limits().catch(() => null))?.images, passage = book.kind === 'file' ? Plan.text(B.blocks, s) : '';
    if (s.img && s.brief) { const by = s.by, d = await paint(s, book, by, null, { brief: { ...s.brief, caption: s.caption, filled: s.filled || [] }, wish: wish || 'Correct anything that does not match the scene, and any fault in anatomy or perspective.', ref: s.img }); take1(s, d, by); if (book.kind === 'file' || book.keep) saveScene(book, s); redraw(s); return; }
    const jpeg = s.jpeg || await picture(s, book.style, 1200), d = await run(s, 'Drawing it again…', Ask.improve({ book, scene: s, passage, svg: s.svg, wish }), { about: [passage || s.caption, wish || ''].join('\n'), places: false, ...(can ? { images: [jpeg] } : {}) });
    take1(s, d, 'claude'); if (book.kind === 'file' || book.keep) saveScene(book, s);
    if (book.kind === 'file' && B === mine && !H) { learn(s, d); saveMem(); } redraw(s); if (view === 'reader') later();
  } catch (e) { stopped(e, s); }
}
let resting;
function stopped(e, s) { console.warn(e); if (s && ['unsuitable', 'unchecked', 'book_off'].includes(e?.code)) { s.failed = why(e); redraw(s); later(); return; } if (e?.code === 'cancelled') { s && redraw(s); return; } paused = true; clearTimeout(resting); resting = setTimeout(() => { paused = false; later(); }, 5 * 60000); const m = why(e); if (s) { s.failed = m; redraw(s); } if (view === 'reader') say(m, 'Try again', () => { paused = false; s ? draw(s, true) : tick(); }); }

async function pickStyle() {
  const b = B.book, t = Plan.opening(b, B.blocks), ask = await need();
  say('Choosing a style for this book…'); const ctl = new AbortController(); job = { ctl };
  try { const g = Ask.checkStyle(await ask.json(Ask.style(b, t), { signal: ctl.signal })); b.style = g.style; b.guide = { why: g.why, world: g.world, palette: g.palette }; if (g.placesOnly) b.placesOnly = true; if (B?.book === b) { B.mem.separate = g.separate; saveMem(); } await saveBook(b); say(`${Art.STYLES[b.style].name}. ${g.why}`, 'Change', options, 9000); } finally { job = null; }
}
async function find(part) {
  const [a, z] = part, mine = B, key = a, ask = await need(), ctl = new AbortController(); job = { ctl }; say('Finding the descriptions in this part…');
  try {
    const known = [...new Set(B.mem.looks.filter(l => l.at < z).map(l => l.name))], v = Ask.checkFind(await ask.json(Ask.find(B.book, B.blocks, a, z, known), { signal: ctl.signal }), B.blocks, a, z); if (B !== mine) return; if (v.placesOnly && !B.book.placesOnly) { B.book.placesOnly = true; saveBook(B.book); }
    B.mem.looks.push(...v.looks.filter(l => !B.mem.looks.some(o => o.name === l.name && o.at === l.at))); B.mem.looks.sort((x, y) => x.at - y.at); B.mem.done.push(key); saveMem();
    for (const s of v.scenes) if (![...B.scenes.values()].some(o => !o.pick && o.p <= s.q && o.q >= s.p)) { s.id = `s${s.p}-${s.q}`; B.scenes.set(s.id, s); saveScene(B.book, s); place(s); }
    say('');
  } finally { job = null; }
}

// What to do next, judged from where the reader is. Runs only after they open, scroll or finish a picture.
async function tick() {
  if (view !== 'reader' || !B || document.hidden) return; if (Plan.off(B.book) && B.said !== 'off') { B.said = 'off'; say(why({ code: 'book_off' }) + ' You can still read it here.', 'OK', null, 9000); } if (H) { work(); return; } if (Plan.off(B.book)) return; if (job || paused) return; const mine = B;
  try {
    if (!B.book.style) { await pickStyle(); if (B === mine) later(); return; }
    const n = B.parts.findIndex(([a, z]) => B.at >= a && B.at < z), undone = p => p && !B.mem.done.includes(p[0]);
    if (undone(B.parts[n])) { await find(B.parts[n]); later(); return; }
    if (settings.auto) { let ahead = 0, limit = B.at; while (limit < B.blocks.length && ahead < 40000) ahead += B.blocks[limit++].length; const s = inOrder().find(s => !has(s) && !s.skip && !s.failed && (!B.book.placesOnly || s.kind === 'place') && s.q >= B.at - 2 && s.p <= limit); if (s) { draw(s); return; } }
    const ahead = B.parts.slice(n + 1, n + (settings.auto ? 5 : 2)).find(undone); if (ahead) { await find(ahead); later(); }
  } catch (e) { if (B === mine) stopped(e); }
}
// With the Mac helper, the Mac scans and paints on its own, also while this page is closed. Here we only say where the
// reader is, ask for a picture out of turn, and show what has arrived.
let workTimer, told = '';
async function work() {
  clearTimeout(workTimer); if (!H || view !== 'reader' || !B || document.hidden) return;
  if (H.away && window.readerApp) return;
  const mine = B, want = { at: B.at, by: engineNow(), pic: B.book.pic }, key = JSON.stringify([want, B.book.id]);
  try {
    if (key !== told) { await H.call(`/api/work/${B.book.id}`, 'POST', want); told = key; }
    const w = await H.call(`/api/work/${B.book.id}?since=${B.since || 0}`); if (B !== mine) return; if (old(w.now)) throw { code: 'old' }; B.since = w.now; if (w.pic && w.pic !== B.book.pic) { B.book.pic = w.pic; for (const s of B.scenes.values()) if (has(s)) redraw(s); } B.book.cover ||= w.cover; B.work = w; B.mem = { ...B.mem, ...w.mem, looks: w.mem.looks || B.mem.looks }; if (w.atlas) { B.atlas = w.atlas; B.atlasAt = w.now; } companion.changed();
    if (w.style && !B.book.style) { B.book.style = w.style; B.book.guide = w.guide; say(`${Art.STYLES[w.style].name}. ${w.guide?.why || ''}`, 'Change', options, 9000); }
    for (const d of w.scenes) { const s = B.scenes.get(d.id); if (s?.comparing || (s && job?.s === s)) continue; if (s) { for (const k of ['svg', 'img', 'top', 'above', 'parts', 'doubts', 'fixing', 'other', 'failed', 'versions', 'brief', 'where', 'people', 'stopped', 'skip', 'redo']) if (!(k in d)) delete s[k]; Object.assign(s, d, { jpeg: null, busy: '' }); redraw(s); } else { B.scenes.set(d.id, d); place(d); } }
    for (const id of w.gone || []) { const s = B.scenes.get(id); if (s && !has(s)) { s.fig?.remove(); B.scenes.delete(id); arrange(); } }
    for (const s of B.scenes.values()) { const t = has(s) ? '' : w.painting[s.id] || ''; if (job?.s !== s && (s.busy || '') !== t && !has(s)) { s.busy = t; redraw(s); } }
    if (Plan.off(B.book)) { workTimer = setTimeout(work, 30000); return; } const pl = JSON.stringify([w.stopped, w.paused && [w.paused.text, Math.round(w.paused.until / 60000)]]); if (pl !== B.pausedAs) { B.pausedAs = pl; for (const s of B.scenes.values()) if (s.busy && !has(s) && job?.s !== s) redraw(s); }   // only a picture the reader asked for says that it waits
    reach(true); drawingNote();
  } catch (e) { console.warn(e); told = ''; if (++lost >= (window.readerApp ? 1 : 3)) reach(false); }
  if (!(H.away && window.readerApp)) workTimer = setTimeout(work, H.away ? 20000 : 4000);
}
let lost = 0; const waits = p => p.text + (p.until && !p.signin ? ` Drawing goes on by itself ${new Date(p.until).toDateString() === new Date().toDateString() ? 'at' : new Date(p.until).toLocaleDateString([], { weekday: 'long' }) + ' at'} ${new Date(p.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '');
const progress = w => w?.stopped && !w.off && w.mode !== 'tap' ? `${w.drawn} of ${w.found} pictures drawn. All drawing is stopped.` : w?.paused && !w.off ? `${w.drawn} of ${w.found} pictures drawn. ${waits(w.paused)}` : w?.off ? 'Pictures are turned off for this book.' : !w || !w.parts ? '' : (w.placesOnly ? 'Only places without people are drawn for this book. ' : '') + ( w.old ? `${w.drawn - w.old} of ${w.drawn} pictures repainted.` : w.drawn >= w.found && w.scanned >= w.parts ? `All ${w.drawn} pictures are drawn.` : `${w.drawn} drawn${w.scanned < w.parts ? `, book ${Math.round(w.scanned / w.parts * 100)}% scanned` : ` of ${w.found}`}.`);
let tickTimer, posTimer; const later = () => { clearTimeout(tickTimer); tickTimer = setTimeout(tick, 900); };
function syncChapters(c) {
  const ch = B?.book?.chapters || [], nav = $('chNav'); nav.hidden = ch.length < 2; if (nav.hidden) return;
  const prev = $('prevCh'), next = $('nextCh'), a = ch[c - 1], z = ch[c + 1];
  prev.disabled = !a; next.disabled = !z;
  prev.title = a ? `Previous chapter: ${a.title}` : 'First chapter'; next.title = z ? `Next chapter: ${z.title}` : 'Last chapter';
  prev.setAttribute('aria-label', prev.title); next.setAttribute('aria-label', next.title);
}
function stepChapter(d) {
  if (!B) return; const c = chapterOf(B.at) + d, ch = B.book.chapters; if (c < 0 || c >= ch.length) return;
  const sel = $('chapter'); sel.value = c; sel.dispatchEvent(new Event('change'));
}
function settled() { if (!B) return; const c = chapterOf(B.at); if (+$('chapter').value !== c) $('chapter').value = c; syncChapters(c); if (H) chat.onPositionChanged(); later(); clearTimeout(posTimer); if (B.peek) return; posTimer = setTimeout(() => { if (B && !B.peek && B.book.pos !== B.at) { B.book.pos = B.at; saveBook(B.book); } }, 2500); }
// Turning the device lays the text out again; the paragraph being read stays where it was.
let width = innerWidth, turn = 0;
addEventListener('resize', () => {
  if (innerWidth === width) return; if (view !== 'reader' || !B) { width = innerWidth; return; } cancelAnimationFrame(turn); clearTimeout(posTimer); const mine = B, i = B.at; let n = 0;
  const hold = () => { if (B !== mine) { width = innerWidth; return; } const e = B.els?.[i]; if (e) scrollTo(0, Math.max(0, e.getBoundingClientRect().top + scrollY - 70)); B.at = i; if (++n < 20) turn = requestAnimationFrame(hold); else { width = innerWidth; mark(); settled(); } }; hold();
});
let raf; addEventListener('scroll', () => { if (view !== 'reader' || !B || raf || innerWidth !== width) return; raf = requestAnimationFrame(() => { raf = 0; if (!B || innerWidth !== width) return; const e = under(80); if (e) { B.at = +e.dataset.i; mark(); } settled(); }); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) later(); });

// ---- whole paragraphs for one picture, by tapping: the way without selecting. While choosing, a tap on the text moves the start or the end; nothing else changes.
let chosen = null; const kept = k => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } };
function choose(a, z = a) {
  const on = Number.isInteger(a) && !!B?.els; for (const e of $('words').querySelectorAll('.chosen')) e.classList.remove('chosen'); chosen = on ? { a, z } : null; $('choose').hidden = !on; document.body.classList.toggle('choosing', on);
  if (!on) { sessionStorage.removeItem('choosing'); return; } sessionStorage.setItem('choosing', JSON.stringify({ id: B.book.id, a, z })); const old = $('words').querySelector('.ask'); if (old) keepPlace(() => old.remove());
  let n = 0; for (let i = a; i <= z; i++) { B.els[i].classList.add('chosen'); if (B.els[i].tagName !== 'HR') n++; } const much = z - a > 24 || plain(a, z + 1).length > 9000;
  $('choose').firstElementChild.textContent = much ? 'That is too long for one picture. Tap a paragraph inside to end there.' : `${n} ${n === 1 ? 'paragraph' : 'paragraphs'} chosen. Tap where the scene starts and where it ends.`; $('chooseGo').disabled = much;
}
$('words').addEventListener('click', ev => {
  if (!chosen && (selecting || String(getSelection())) && !ev.target.closest('figure,button')) { ev.stopPropagation(); return; }   // a click that ends or drops a selection asks for nothing
  if (!chosen || ev.target.closest('figure')) return; ev.stopPropagation(); const e = ev.target.closest('[data-i]'); if (!e || e.tagName === 'HR' || String(getSelection())) return; const i = +e.dataset.i, { a, z } = chosen;
  if (i < a) choose(i, z); else if (i > z) choose(a, i); else if (a === z) return; else if (i === a) choose(a + 1, z); else choose(a, i === z ? z - 1 : i);
}, true);
$('chooseNo').onclick = () => choose(); addEventListener('keydown', e => { if (e.key === 'Escape' && chosen && !document.querySelector('dialog[open]')) choose(); });
$('chooseGo').onclick = () => {
  let { a, z } = chosen; const bare = i => B.els[i].tagName === 'HR'; while (a < z && bare(a)) a++; while (z > a && bare(z)) z--; choose(); request({ p: a, q: z });
};
function request(at) {              // one picture of these paragraphs, or of the words picked in them
  const id = Plan.key(at), was = B.scenes.get(id);
  if (was && has(was)) { say('There is already a picture of exactly this passage. To change it, use its ⋯ menu.', 'OK'); return; } if (was?.busy) { say('That picture is already on its way.', 'OK', null, 6000); return; }
  const s = was || { id, ...at, title: at.pick ? 'This part' : at.p === at.q ? 'This paragraph' : 'These paragraphs', kind: 'moment', who: [] }; B.scenes.set(id, s); place(s, true); paused = false; draw(s, true); if (!wide.matches && s.fig?.getBoundingClientRect().top > innerHeight - 40) say(`The picture will appear under ${at.p === at.q ? 'this paragraph' : 'the last of these paragraphs'}.`, 'OK', null, 6000);
}

// ---- select any words, and "Draw selected" appears beside them. The device's own menu and copying stay as they are.
let selecting = false, touch = matchMedia('(pointer:coarse)').matches, held = false, picked = null, pickTimer;
function selection() {
  const g = getSelection(); if (view !== 'reader' || !B?.els || chosen || !g.rangeCount || g.isCollapsed) return null; const r = g.getRangeAt(0); if (!$('words').contains(r.commonAncestorContainer)) return null;
  const long = i => Plan.words(B.blocks[i].slice(1)).length, edge = (node, n, end) => {
    const e = (node.nodeType === 1 ? node : node.parentElement).closest('[data-i]'), x = document.createRange(); if (e) { x.setStart(e, 0); x.setEnd(node, n); return [+e.dataset.i, x.toString().length]; }
    x.setStart(node, n); let a = 0, z = B.els.length; while (a < z) { const m = (a + z) >> 1; x.comparePoint(B.els[m], 0) < 0 ? a = m + 1 : z = m; } return end ? [a - 1, a ? long(a - 1) : 0] : [a, 0];   // beside a picture: the nearest text inside the selection
  };
  let [p, a] = edge(r.startContainer, r.startOffset), [q, z] = edge(r.endContainer, r.endOffset, true); const t = i => Plan.words(B.blocks[i].slice(1)), letter = c => !!c && /[\p{L}\p{N}'’-]/u.test(c);
  while (p <= q && p < B.els.length && !t(p).slice(a).trim()) { p++; a = 0; } while (q >= p && !t(q).slice(0, z).trim()) { q--; z = q >= 0 ? long(q) : 0; } if (p > q || (p === q && a >= z)) return null;
  while (/\s/.test(t(p)[a])) a++; while (/\s/.test(t(q)[z - 1])) z--; while (a && letter(t(p)[a]) && letter(t(p)[a - 1])) a--; while (letter(t(q)[z - 1]) && letter(t(q)[z])) z++;   // whole words
  const all = !t(p).slice(0, a).trim() && !t(q).slice(z).trim(), at = { p, q, ...(all ? {} : { pick: [a, z] }) }, text = Plan.text(B.blocks, at); if (text.split(/\s+/).length < 3) return null;   // a word or two is for looking up or copying
  return { at, much: q - p > 24 || text.length > 9000, range: r };
}
function beside() {                  // under the selected words, clear of the device's own menu
  if (!picked) return; const box = $('beside'), l = [...picked.range.getClientRects()].filter(x => x.width), a = l[0], z = l.at(-1); if (!a || z.bottom < 50 || a.top > innerHeight) { box.style.visibility = 'hidden'; return; } box.style.visibility = '';
  const w = box.offsetWidth, h = box.offsetHeight, most = innerHeight - h - 16; let x = (touch ? innerWidth : 2 * z.right) / 2 - w / 2, y = z.bottom + (touch ? 72 : 8);   // the device's menu takes up to 60 above or below the words
  if (y > most) y = touch ? (a.top < 190 ? Math.max(a.top, 60) + 70 : a.top - 72 - h) : a.top > h + 70 ? a.top - h - 8 : most; box.style.left = Math.max(10, Math.min(innerWidth - w - 10, x)) + 'px'; box.style.top = y + 'px';
}
function offer() { if (held) return; if (macOff()) { picked = null; $('beside').hidden = true; return; } picked = selection(); $('beside').hidden = !picked; if (!picked) return; $('pickGo').disabled = picked.much; $('pickGo').textContent = picked.much ? 'Too long for one picture' : 'Draw selected'; $('askSel').hidden = !H || macOff(); beside(); }
const soon = ms => { clearTimeout(pickTimer); pickTimer = setTimeout(offer, ms); };
document.addEventListener('selectionchange', () => soon(touch ? 350 : 120));
addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; selecting = !!String(getSelection()); held = !touch || !!e.target.closest?.('#beside'); }, true);
for (const k of ['pointerup', 'pointercancel']) addEventListener(k, () => { held = false; soon(touch ? 350 : 30); }, true);
addEventListener('scroll', () => { if (picked) beside(); }, { passive: true }); addEventListener('resize', () => { if (picked) beside(); });
$('beside').onpointerdown = e => e.preventDefault(); $('pickGo').onclick = () => { const at = picked?.at; if (!at) return; getSelection().removeAllRanges(); picked = null; $('beside').hidden = true; request(at); };
$('askSel').onclick = () => { const at = picked?.at; if (!at || !B) return; const snippet = Plan.text(B.blocks, at).slice(0, 260).trim(); getSelection().removeAllRanges(); picked = null; $('beside').hidden = true; chat.open(`In context of what I've read so far, what is this referring to: "${snippet}"?`); };
// ---- tap a person's name: their portrait, or a button to ask for one. The text itself stays as it is.
let whoAt = 0; const noWho = () => { $('whois').hidden = true; $('whois').replaceChildren(); };
function letterAt(ev) {
  let n, o; if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(ev.clientX, ev.clientY); n = c?.offsetNode; o = c?.offset; } else { const r = document.caretRangeFromPoint?.(ev.clientX, ev.clientY); n = r?.startContainer; o = r?.startOffset; }
  if (n?.nodeType !== 3) return null; const e = n.parentElement.closest('p[data-i]'); if (!e) return null; const x = document.createRange(); x.setStart(n, Math.max(0, o - 1)); x.setEnd(n, Math.min(n.length, o + 1)); if (![...x.getClientRects()].some(r => ev.clientX > r.left - 12 && ev.clientX < r.right + 12 && ev.clientY > r.top - 4 && ev.clientY < r.bottom + 4)) return null;   // beside the words, not on them
  x.setStart(e, 0); x.setEnd(n, o); return { i: +e.dataset.i, pos: x.toString().length };
}
function whois(ev) {                 // true when a name was tapped
  noWho(); if (!H || !B?.els || B.work?.off || B.work?.placesOnly || B.book.placesOnly || String(getSelection())) return false; const t = letterAt(ev), at = t && Math.max(B.at, t.i), p = t && Story.named(B, t.i, at, t.pos); if (!p) return false;
  if (macOff() && !p.portrait) return false;
  const box = $('whois'), add = (text, act, cls = '') => { const b = make('button', cls, text); b.type = 'button'; b.onclick = () => act(b); box.append(b); return b; }, tell = text => { box.replaceChildren(make('p', '', text)); lay(); }, i = t.i, name = p.name, line = B.work?.faces?.line || [];
  const lay = () => { const w = box.offsetWidth, h = box.offsetHeight; box.style.left = Math.max(10, Math.min(innerWidth - w - 10, ev.clientX - w / 2)) + 'px'; box.style.top = (ev.clientY + 22 + h > innerHeight - 12 ? Math.max(60, ev.clientY - h - 26) : ev.clientY + 22) + 'px'; };
  if (p.portrait) { const b = add('', () => { noWho(); companion.person(name); }, 'who'), im = new Image(); im.alt = 'Portrait of ' + name; im.src = '/pics/' + p.portrait; b.append(im, make('span', '', name)); }
  else if (line.includes(name)) box.append(make('p', '', `A portrait of ${name} is on its way.`));
  else if (p.later) box.append(make('p', '', `There is a portrait of ${name}. It appears a little further on.`));
  else add(`Add a portrait of ${name}`, async b => { b.disabled = true; try { await H.call(`/api/work/${B.book.id}/portrait`, 'POST', { name, at: i }); tell(`${name} will appear under People when the portrait is ready.`); work(); setTimeout(() => { if (box.textContent.startsWith(name)) noWho(); }, 5000); } catch (e) { tell(e?.status < 500 && e.message !== 'name' ? e.message : 'The Mac can\'t be reached right now.'); } }, 'main');
  if (!macOff() && ![...B.scenes.values()].some(s => !s.pick && s.p <= i && s.q >= i)) add('Draw this paragraph', () => { noWho(); request({ p: i, q: i }); });
  box.hidden = false; whoAt = scrollY; lay(); return true;
}
addEventListener('scroll', () => { if (!$('whois').hidden && Math.abs(scrollY - whoAt) > 60) noWho(); }, { passive: true }); addEventListener('resize', noWho); document.addEventListener('selectionchange', () => { if (String(getSelection())) noWho(); });
addEventListener('click', ev => { if (!ev.target.closest('#words,#whois')) noWho(); }, true); addEventListener('keydown', e => { if (e.key === 'Escape') noWho(); });
$('words').addEventListener('click', ev => {     // tap any paragraph to ask for a picture of it
  const p = ev.target.closest('p[data-i]'), old = $('words').querySelector('.ask'); if (ev.target.closest('figure,.ask')) return; keepPlace(() => old?.remove()); if (!chosen && whois(ev)) return;
  if (macOff()) return;
  if (!p || String(getSelection()) || (old && old.previousSibling === p)) return; const i = +p.dataset.i, on = [...B.scenes.values()].find(s => !s.pick && s.p <= i && s.q >= i);
  if (on) { if (wide.matches && !has(on)) { if (B.open?.delete(on.id)) keepPlace(arrange, on); else place(on, true); } return; }   // a passage still waiting for its picture: the button for it, or away again
  const box = make('span', 'ask'), b = make('button', '', 'Draw this paragraph'); box.append(b); b.onclick = () => { box.remove(); const s = { id: `s${i}-${i}`, p: i, q: i, title: 'This paragraph', kind: 'moment', who: [] }; B.scenes.set(s.id, s); place(s, true); paused = false; draw(s, true); }; p.after(box);
});
const leave = () => { noWho(); getSelection().removeAllRanges(); clearTimeout(workTimer); told = ''; if (B) { clearTimeout(posTimer); if (!B.peek) { B.book.pos = B.at; saveBook(B.book); } } job?.ctl.abort(); choose(); if (H) chat.onLeave(); B = null; show('library'); };
$('back').onclick = leave; $('chapter').onchange = e => goTo(B.book.chapters[+e.target.value].at);
$('prevCh').onclick = () => stepChapter(-1); $('nextCh').onclick = () => stepChapter(1);
$('style').append(...Object.entries(Art.STYLES).map(([k, s]) => { const o = make('option', '', s.name); o.value = k; return o; }));
function syncOptions() {
  if (!B) return;
  const off = macOff();
  if (H && B.work) $('when').value = B.work.mode;
  $('shTitle').textContent = B.book.title; $('shWhy').textContent = B.book.guide?.why || '';
  $('style').value = B.book.style || 'watercolor'; $('pic').value = B.book.pic || 'paint'; $('style').disabled = ['clear', 'mix'].includes(B.book.pic);
  if (!H) $('when').value = settings.auto ? 'auto' : 'tap';
  if (H) drawingNote();
  $('drawOpts').hidden = off; $('drawChoose').hidden = off;
  $('castBox').hidden = !H; $('shChat').hidden = !H || off; $('shSeries').hidden = !H || off || !series.hasMultipleBooks(); $('shDesk').hidden = !H || off;
  $('size').value = settings.size; $('remove').textContent = 'Remove book'; $('remove').hidden = off && !B.book.localOnly;
  if (H && !off) fillBy();
}
function options() { if (!B) return; syncOptions(); $('sheet').showModal(); }
$('opts').onclick = options;
const panels = Panels({ $, make, H, books, has, picture, toImg, say, reading: () => view === 'reader' && B?.els ? B : null, inOrder, goTo, openBook, changed: () => { view === 'library' ? watch() : work(); } }); if (H) { H.waits = p => waits(p); H.setReach = (yes, o) => reach(yes, o); }
const last = () => { let a = 0, z = B?.els?.length || 0; while (a < z) { const m = (a + z) >> 1; B.els[m].getBoundingClientRect().top < innerHeight - 20 ? a = m + 1 : z = m; } return a - 1; };   // the last paragraph on the screen
const companion = Companion({ $, make, H, has, say, reading: () => view === 'reader' && B?.els ? B : null, goTo, work, last }), beside_ = t => companion.show(t, () => panels.gallery()); companion.tabs(() => panels.gallery());
const series = Series({ $, make, H, books, store: { get: (...a) => store.get(...a) }, say, reading: () => view === 'reader' && B?.els ? B : null, onChanged: () => { if (view === 'library') fillShelf(); chat.onSeriesChanged(); } });
const chat = Chat({ $, make, H, books, store: { get: (...a) => store.get(...a), put: (...a) => store.put(...a) }, say, reading: () => view === 'reader' && B?.els ? B : null, last, goTo, openBook, series });
$('ask').hidden = !H; $('ask').onclick = () => chat.toggle();
$('toSeries').onclick = () => series.open();
$('shChat').onclick = () => { $('sheet').close(); chat.open(); };
$('shSeries').onclick = () => { $('sheet').close(); series.open(B?.book?.id); };
$('pics').onclick = () => beside_('pics'); $('shPeople').onclick = () => { $('sheet').close(); beside_('people'); }; $('shPlaces').onclick = () => { $('sheet').close(); beside_('places'); }; $('shPics').onclick = () => { $('sheet').close(); beside_('pics'); }; $('shDesk').hidden = !H; $('shDesk').onclick = () => { $('sheet').close(); panels.drawings(); }; $('toDesk').onclick = () => panels.drawings();
$('shChoose').onclick = () => { $('sheet').close(); let i = B.at; while (i < B.els.length - 1 && B.els[i].tagName !== 'P') i++; choose(i); };
$('retry').onclick = () => { $('retry').hidden = true; H.call(`/api/work/${B.book.id}`, 'POST', { resume: true }).then(work, () => reach(false)); };
// The other kind of picture picks its passages differently, so the book is read again. Finished pictures stay.
$('pic').onchange = e => {
  const pic = settings.pic = e.target.value; B.book.pic = pic; $('style').disabled = pic !== 'paint'; saveSettings(); saveBook(B.book); say('Finished pictures stay. New ones will be of this kind.', 'OK', null, 6000);
  if (!H) { job?.ctl.abort(); B.mem.done = []; saveMem(); for (const s of [...B.scenes.values()]) if (!has(s) && !s.skip) { s.fig?.remove(); B.scenes.delete(s.id); store.del(`${B.book.id}/scenes/${s.id}`).catch(trouble); } } later();
};
$('style').onchange = e => { B.book.style = e.target.value; B.book.guide ||= {}; B.book.guide.why = ''; saveBook(B.book); for (const s of B.scenes.values()) if (s.svg && !s.busy) redraw(s); if (H && [...B.scenes.values()].some(s => s.img)) say('New pictures will use this style. Painted ones stay as they are.', 'OK', null, 6000); };
if (!H) $('pic').querySelector('[value=mix]').remove(); if (H) { $('byBox').hidden = false; $('when').replaceChildren(...[['ahead', 'Steadily, a little ahead of me'], ['tap', 'Only when I tap']].map(([v, t]) => { const o = make('option', '', t); o.value = v; return o; })); $('by').onchange = e => { settings.by = e.target.value; saveSettings(); }; }
function fillBy() { $('by').replaceChildren(...['codex', 'agy', 'claude'].map(e => { const o = make('option', '', H.names[e] + ({ signed_out: ', not signed in on the Mac', missing: ', not found on the Mac' }[H.state?.[e]] || '')); o.value = e; o.disabled = H.state?.[e] !== 'ready'; return o; })); $('by').value = engineNow(); }
$('when').onchange = e => {                       // on the Mac this is kept for each book
  if (!H) { settings.auto = e.target.value === 'auto'; saveSettings(); later(); return; }
  const mode = e.target.value, book = B.book; if (mode === 'ahead') delete book.hold; H.call(`/api/work/${book.id}`, 'POST', { mode }).then(() => { if (B?.work) B.work.mode = mode; work(); }, () => { if (B?.work) e.target.value = B.work.mode; say('The Mac can\'t be reached, so nothing was changed.', 'OK'); }); };
const textSize = () => document.documentElement.style.setProperty('--size', settings.size + 'px');
$('size').oninput = e => { settings.size = +e.target.value; keepPlace(textSize); }; $('size').onchange = saveSettings;
async function removeBook(id) {
  const was = books.get(id); books.delete(id);
  try {
    if (H && macOff() && was?.localOnly) { await store.del(id); return; }
    if (H) await store.del(id);   // first, so the Mac stops drawing it
    if (H) for (const s of await store.list(id + '/scenes')) for (const n of new Set([s.img, s.top?.img, s.other?.img, s.other?.top?.img, ...Object.values(s.versions || {}).map(v => v.img)])) if (n) H.remove(n); if (H) for (const g of Object.values((await store.get(id + '/mem/atlas'))?.grounds || {})) { if (g.img) H.remove(g.img); for (const v of Object.values(g.spots || {})) if (v?.img) H.remove(v.img); } if (H) for (const v of Object.values((await store.get(id + '/mem/looks'))?.sheets || {})) if (v.img) H.remove(v.img); for (const c of ['chunks', 'scenes', 'mem']) for (const d of await store.list(`${id}/${c}`)) await store.del(`${id}/${c}/${d.id}`); await store.del(id); if (H && !macOff()) series.load({ autoDetect: false });
  } catch (e) { trouble(e); }
}
$('remove').onclick = async e => { if (e.target.textContent === 'Remove book') { e.target.textContent = 'Remove it and its pictures?'; return; } const id = B.book.id; $('sheet').close(); clearTimeout(posTimer); job?.ctl.abort(); choose(); if (H) chat.onLeave(); B = null; books.delete(id); show('library'); await removeBook(id); };

// ---- drawing from a page in another app
let P = null, results = [];
const pageBooks = () => [...books.values()].filter(b => b.kind === 'screen').sort((a, b) => (b.opened || 0) - (a.opened || 0));
const pmsg = t => { $('pmsg').hidden = !t; $('pmsg').textContent = t || ''; };
async function openPage(id) {
  if (macOff()) { say('Your Mac is offline — drawing from a page is off.', 'OK', null, 6000); if (view !== 'library' && view !== 'reader') show('library'); return; }
  B = null; P = books.get(id) || pageBooks()[0] || null; show('page'); fillWhich(); await loadPage();
}
function fillWhich() { const list = pageBooks(); $('which').replaceChildren(...(list.length ? list : [{ id: '', title: 'Not named' }]).map(b => { const o = make('option', '', b.title); o.value = b.id; return o; })); if (P) $('which').value = P.id; }
async function loadPage() {
  const b = P; $('keep').checked = b ? b.keep !== false : true; showNotes(); $('results').replaceChildren(); pmsg(''); if (!b) return;
  const l = await store.list(b.id + '/scenes').catch(() => []); if (P !== b) return; for (const s of l.sort((x, y) => y.at - x.at)) { s.fig = figure(s, b); $('results').append(s.fig); }
}
function showNotes() {
  const ul = $('notes'), n = P?.notes || {}; ul.replaceChildren(); $('forget').hidden = !P; $('forget').textContent = 'Forget this book';
  if (!Object.keys(n).length) ul.append(make('li', 'small', 'Nothing yet. After the first picture, short notes on how people and places look are kept here so they stay the same.'));
  for (const [k, v] of Object.entries(n)) { const li = make('li'), x = make('button', '', 'Forget'); li.append(make('b', '', k + ': '), v + ' ', x); x.onclick = () => { delete P.notes[k]; saveBook(P); showNotes(); }; ul.append(li); }
}
function newPageBook(title) { const b = { id: 'b-' + Date.now().toString(36) + 'p', kind: 'screen', title, notes: {}, keep: $('keep').checked, style: null, guide: null, opened: Date.now() }; books.set(b.id, b); P = b; saveBook(b); fillWhich(); return b; }
// Does a note repeat seven words in a row from a pasted passage? Then it is not in Claude's own words, and is dropped.
const copies = (note, text) => { const w = s => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean), t = ` ${w(text).join(' ')} `, n = w(note); for (let i = 0; i + 7 <= n.length; i++) if (t.includes(` ${n.slice(i, i + 7).join(' ')} `)) return true; return false; };
async function fromPage(images, text) {
  if (job) { pmsg('One picture is already being drawn.'); return; } pmsg('');
  const b = P || newPageBook('Not named'), s = { id: 'p' + Date.now().toString(36), at: Date.now(), title: 'Your page', kind: 'place' }, hint = $('hint').value.trim();
  s.fig = figure(s, b); $('results').prepend(s.fig); $('stop').hidden = false; if (!wide.matches) requestAnimationFrame(() => s.fig.scrollIntoView({ block: 'center' }));
  try {
    const o = { hint, text: text?.slice(0, 12000), count: images.length }, by = engineNow(), d = by === 'claude' ? await run(s, 'Reading the page, then drawing…', Ask.page(b, o), { about: [o.text || 'The page in the attached image.', hint].join('\n'), ...(images.length ? { images } : {}) }) : await paint(s, b, by, () => Ask.pageBrief(b, o), { images }), ok = v => !text || !copies(v, text);
    if (!b.style) { const g = Ask.checkStyle(d.meta); b.style = g.style; b.guide = { world: ok(g.world) ? g.world : '', palette: g.palette }; }
    take1(s, d, by); Object.assign(s, { title: d.title || 'A page', caption: ok(d.caption) ? d.caption : d.title, filled: d.filled.filter(ok) }); if (s.brief && !ok(s.brief.scene)) s.brief = null;
    if (b.keep) { for (const [k, v] of Object.entries(d.designs)) if (ok(v)) b.notes[k] = v; const ks = Object.keys(b.notes); while (ks.length > 60) delete b.notes[ks.shift()]; b.cover = s.id; saveScene(b, s); }
    b.opened = Date.now(); saveBook(b); $('hint').value = ''; if (P === b) showNotes(); s.fig.draw();
  } catch (e) { console.warn(e); s.fig.remove(); if (e?.code !== 'cancelled') pmsg(e?.code === 'unreadable' ? 'No readable page was found in that image. If it came out black, the app you are reading in blocks screenshots, and this can\'t draw from it.' : why(e) + (['unsuitable', 'book_off'].includes(e?.code) ? '' : ' Paste the page again to retry.')); }
  $('stop').hidden = true;
}
function take(data) {
  const images = [...(data?.files || [])].filter(f => /^image\//.test(f.type)).slice(0, 4), text = data?.getData?.('text/plain')?.trim();
  if (images.length) fromPage(images); else if (text && text.length > 40) fromPage([], text); else pmsg('There was no screenshot or passage to paste. Copy one first, then paste it here.');
}
document.addEventListener('paste', e => { if (view !== 'page' || e.target.closest?.('input')) return; e.preventDefault(); $('drop').textContent = ''; take(e.clipboardData); });
$('drop').addEventListener('beforeinput', e => { if (!/paste/i.test(e.inputType)) e.preventDefault(); });
$('drop').addEventListener('input', () => { $('drop').textContent = ''; });
for (const t of ['dragover', 'drop']) document.addEventListener(t, e => { e.preventDefault(); if (t === 'drop') view === 'page' ? take(e.dataTransfer) : view === 'library' && addFiles(e.dataTransfer.files); });
$('pick').onclick = () => $('shot').click(); $('shot').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) fromPage(f.slice(0, 4)); };
$('stop').onclick = () => job?.ctl.abort(); $('which').onchange = e => { P = books.get(e.target.value) || null; loadPage(); };
$('newPB').onclick = () => { $('newForm').hidden = !$('newForm').hidden; if (!$('newForm').hidden) $('newName').focus(); };
$('newForm').onsubmit = e => { e.preventDefault(); const t = $('newName').value.trim(); if (!t) return; $('newName').value = ''; $('newForm').hidden = true; if (P && P.title === 'Not named' && !Object.keys(P.notes).length) { P.title = t; saveBook(P); fillWhich(); } else { newPageBook(t); loadPage(); } };
$('keep').onchange = e => { const b = P || newPageBook('Not named'); b.keep = e.target.checked; saveBook(b); };
$('forget').onclick = async e => { if (e.target.textContent === 'Forget this book') { e.target.textContent = 'Forget its pictures and notes?'; return; } const id = P.id; job?.ctl.abort(); books.delete(id); P = pageBooks()[0] || null; fillWhich(); loadPage(); await removeBook(id); };
$('back2').onclick = () => { job?.ctl.abort(); show('library'); }; $('toPage').onclick = () => openPage();
$('deep').textContent = PAGE_LINK; $('copyDeep').onclick = async e => { try { await navigator.clipboard.writeText($('deep').textContent); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select the link and copy it'; } };
$('setupAgain').onclick = async e => { const b = e.target; b.disabled = true; b.textContent = 'Checking…'; H.state = await H.engines(true).catch(() => null) || H.state; b.disabled = false; b.textContent = 'Check again'; setup(); if ($('setup').hidden) say('Ready to draw.', 'OK'); else say('Nothing is ready yet.', 'OK'); };
$('add').onclick = () => $('file').click(); $('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
addEventListener('hashchange', () => { if (location.hash === '#page' && view !== 'page') { if (view === 'reader') leave(); openPage(); } });

// ---- start
async function start(was) {
  sampleReady = Promise.resolve(window.claude?.use('sample')).then(s => { sample = s || null; }, () => {});
  fetch('hearth.svg').then(r => r.text()).then(t => picture({ svg: Art.clean(t) }, 'watercolor', 1200)).then(b => { const i = toImg(b); i.alt = 'A large farmhouse kitchen with a log fire, two tall wooden seats, a long table and food hanging from the beams'; $('heroPic').firstElementChild.append(i); }).catch(() => $('heroPic').hidden = true);
  $('add').disabled = $('toPage').disabled = true; const slow = setTimeout(() => { $('notice').hidden = false; $('notice').textContent = 'Fetching your books…'; }, 1500);
  if (H) {
    applyOfflineUI();
    if (!H.away) H.engines().then(s => { H.state = s; if (view === 'library') setup(); }).catch(() => {});
    $('keeps').textContent = 'Books you open are kept on your Mac and reach your other devices only through your tailnet. To find and draw scenes, the book\'s text goes to the tool chosen in Options, on your own plan. Antigravity keeps its own record on the Mac of what it is sent.'; $('sent').textContent = 'The screenshot or passage goes to Claude or Codex on your Mac to be read, then the Mac deletes it. The painter gets only a description in other words. Saved here: the picture, that description and short notes, never the book\'s text.'; $('deep').textContent = location.origin + '/#page';
  }
  store = await Store(); let loaded = true;
  try { for (const d of await store.list('')) if (d.id.startsWith('b-')) books.set(d.id, d); else if (d.id === 'settings') { const { id, ...x } = d; Object.assign(settings, x); if (!settings.paced) { settings.paced = true; if (settings.mode === 'all') settings.mode = 'ahead'; } if (!settings.clear) { settings.clear = true; settings.pic = 'clear'; } } } catch (e) { console.warn(e); loaded = false; }
  if (H && loaded && !settings.mixed) { settings.mixed = true; settings.pic = 'mix'; }
  clearTimeout(slow); $('notice').hidden = loaded && store.saved; if (H && !loaded && !window.readerApp) { const wait = async () => { if (!books.size && await H.engines().catch(() => null)) location.reload(); else setTimeout(wait, 8000); }; setTimeout(wait, 8000); } $('notice').textContent = loaded ? 'Saving is not available in this view, so books you open now will be gone when you close it.' : 'Your books can\'t be reached right now. They will appear here when the connection is back.';
  $('add').disabled = $('toPage').disabled = false; textSize(); window.claude?.hot?.snapshot?.(() => ({ view, id: B?.book.id || P?.id }));
  if (H && loaded) series.load({ autoDetect: !H.away });
  if (!macOff() && (location.hash === '#page' || was?.view === 'page')) openPage(was?.id); else if (was?.view === 'reader' && books.has(was.id)) openBook(was.id); else if (H && books.has(localStorage.getItem('open'))) openBook(localStorage.getItem('open')); else { show('library'); if (macOff() && location.hash === '#page') say('Your Mac is offline — drawing from a page is off.', 'OK', null, 6000); }   // iPads close home screen apps often: come back to the open book
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
}
