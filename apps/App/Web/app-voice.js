// Reading aloud. The app says the words (Narrator.swift) and reports which one it has come to; this file marks the
// sentence, moves the page along with it, and holds the few controls. Only the book's own paragraphs are read.
window.readerApp.voice = (() => {
  const $ = id => document.getElementById(id), words = $('words'), reader = $('reader'), root = document.documentElement;
  const port = window.webkit?.messageHandlers?.voice; if (!port) return null; const send = (what, more) => port.postMessage({ do: what, ...more });
  const make = (tag, id, text) => { const e = document.createElement(tag); if (id) e.id = id; if (text) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
  const wide = matchMedia('(min-width:1000px) and (orientation:landscape)'), calm = matchMedia('(prefers-reduced-motion:reduce)'), open = () => localStorage.getItem('open') || '';
  const ICON = { play: '<path d="M8 5.5v13l11-6.5z"/>', pause: '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/>', down: '<path d="M12 4v14M6 12.5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' };
  const icon = (b, k, label) => { if (b.dataset.k === k) return; b.dataset.k = k; b.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">${ICON[k]}</svg>`; b.setAttribute('aria-label', label); };

  const still = () => (localStorage.getItem('voiceScroll') || (calm.matches ? 'steps' : 'smooth')) === 'steps';     // less movement, if the device asks for that
  let on = false, i = -1, at = 0, len = 0, given = '';                 // the voice's place: paragraph, first letter and length of the word
  let follow = true, hold = null, pos = 0, speed = 0, goal = null, raf = 0, last = 0, held = false, moved = false, handAt = 0, quiet;

  // ---- places in the text. Nothing is ever written into it: marks are laid over it.
  let cached = null; const para = n => cached?.isConnected && +cached.dataset.i === n ? cached : cached = words.querySelector(`[data-i="${n}"]`);
  function range(e, a, z) {
    const r = document.createRange(), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n, from = 0, begun = false;
    while ((n = w.nextNode())) { const to = from + n.data.length; if (!begun && a < to) { r.setStart(n, a - from); begun = true; } if (begun && z <= to) { r.setEnd(n, z - from); return r; } from = to; if (begun) r.setEnd(n, n.data.length); }
    return begun ? r : null;
  }
  const cutter = new Intl.Segmenter(undefined, { granularity: 'sentence' }), cuts = new WeakMap(); // each sentence as [first letter, end]
  const sentences = e => { let l = cuts.get(e); if (!l) cuts.set(e, l = [...cutter.segment(e.textContent)].map(s => [s.index, s.index + s.segment.trimEnd().length])); return l; };
  const line = () => { const e = i >= 0 && para(i), r = e && range(e, at, Math.max(at + 1, at + len)); return r ? r.getClientRects()[0] || e.getBoundingClientRect() : null; };
  const bar = () => Math.max(0, reader.querySelector('.bar').getBoundingClientRect().bottom), onScreen = r => !!r && r.bottom > 20 && r.top < innerHeight - 24;

  // The first sentence that starts on the screen. A paragraph the reader's page has just gone to may start a little under the bar.
  function here() {
    const all = [...words.querySelectorAll('[data-i]')].filter(e => e.tagName !== 'HR'), low = innerHeight - 60; let a = 0, z = all.length - 1; if (z < 0) return null;
    while (a < z) { const m = (a + z) >> 1; all[m].getBoundingClientRect().bottom > 64 ? z = m : a = m + 1; }
    const e = all[a], n = +e.dataset.i; if (e.getBoundingClientRect().top >= 58) return [n, 0];
    const top = bar() - 2, l = sentences(e), y = s => range(e, s[0], s[0] + 1)?.getBoundingClientRect().top ?? 0, s = l.find(s => y(s) >= top); if (s && y(s) < low) return [n, s[0]];
    const next = all[a + 1]; if (next && next.getBoundingClientRect().top < low) return [+next.dataset.i, 0]; return [n, (l.filter(s => y(s) < top).at(-1) || [0])[0]];
  }

  // ---- the mark on what is being said
  const MARKS = [['sentence', 'The sentence'], ['word', 'The word'], ['none', 'Nothing']]; let mark = localStorage.getItem('voiceMark') || 'sentence', lit = '';
  // iOS 26 goes on painting a mark after it is taken away. Leaving the page for an instant, never shown, clears the paragraph of it.
  const fresh = p => { if (!p?.isConnected || !navigator.maxTouchPoints) return; p.style.display = 'none'; getComputedStyle(p).display; p.style.display = ''; };
  function light() {
    const h = globalThis.CSS?.highlights, e = i >= 0 && para(i); if (!h) return; if (!e || mark === 'none') { lit = ''; h.delete('said'); fresh(light.p); light.p = null; return; }
    const s = sentences(e).find(s => at < s[1]) || [at, at + len], [a, z] = mark === 'word' ? [at, at + len] : s, k = `${i}:${a}:${z}`; if (k === lit && e === light.e) return; lit = k; light.e = e;
    const r = z > a && range(e, a, z); h.delete('said'); fresh(light.p); light.p = e; if (r) h.set('said', new Highlight(r));
  }

  // ---- moving with the voice. The line being read rests a third of the way down, and each new line eases up to it.
  // While a passage with a picture is read, the page goes a little further, so that the picture is in view as soon as
  // the line itself can stay. On a wide screen the picture stands beside the text and is chosen by the line at .62.
  const rest = () => hold ?? (wide.matches ? .58 : .36), end = () => document.documentElement.scrollHeight - innerHeight;
  function pictured(n) {
    for (const f of words.querySelectorAll('figure:not(.full)')) { let q = f.previousElementSibling; while (q && !q.dataset.i) q = q.previousElementSibling; if (!q) continue; const z = +q.dataset.i; if (z < n) continue; const a = readerApp.passage(z); return a <= n ? readerApp.art(f) : null; }
    return null;
  }
  function aim(exact) {
    if (document.hidden || held || !reader.offsetParent && reader.hidden) return; const r = line(); if (!r) return; const H = innerHeight, y = r.top, s = scrollY; let to = y - rest() * H;
    const art = !wide.matches && pictured(i); if (art) { const p = art.getBoundingClientRect(), most = y - Math.max(.16 * H, 84), need = p.bottom - H + 20; if (p.top - most < H - 110) to = Math.max(to, Math.min(need, most)); }
    if (still()) { if (exact || y > .72 * H) { scrollTo(0, s + Math.max(exact ? -1e9 : 0, y - .2 * H)); } return; }
    if (exact) hold = null; else if (to < 1) return;             // it never draws back by itself
    to = Math.min(end(), Math.max(0, s + to)); if (Math.abs(to - s) > innerHeight * 2.5) { goal = null; pos = to; scrollTo(0, to); return; }     // too far to glide
    if (!exact && goal != null && to < goal) return; if (goal == null) { pos = s; speed = 0; last = 0; } goal = to; raf ||= requestAnimationFrame(step);
  }
  function step(t) {
    raf = 0; if (goal == null) return; if (held) { goal = null; return; } const dt = last ? Math.min(.05, (t - last) / 1000) : 1 / 60; last = t;
    const off = scrollY - pos; if (Math.abs(off) > 3) { pos += off; goal += off; }     // the page made room for something above
    const w = 2 / .5, x = w * dt, k = 1 / (1 + x + .48 * x * x + .235 * x * x * x), d = pos - goal, m = (speed + w * d) * dt; speed = (speed - w * m) * k; pos = goal + (d + m) * k;
    if (Math.abs(goal - pos) < .5 && Math.abs(speed) < 6) { pos = goal; goal = null; } scrollTo(0, pos); if (goal != null) raf = requestAnimationFrame(step);
  }

  // ---- the reader's own hand always wins. Afterwards the page goes on from wherever the line now stands, or, if the
  // line is out of view, waits: until the voice comes into view again, or the arrow is pressed.
  const hand = () => { handAt = Date.now(); goal = null; clearTimeout(quiet); if (!held) quiet = setTimeout(rested, 700); };
  function rested() {
    if (!moved || i < 0) return; moved = false; const r = line(), h = wide.matches ? .58 : .36; follow = onScreen(r); if (follow) { const y = r.top / innerHeight; hold = y > h ? Math.min(y, .7) : null; } show();
  }
  addEventListener('touchstart', e => { if (e.target.closest?.('#voice')) return; held = true; clearTimeout(quiet); goal = null; }, { passive: true });
  for (const t of ['touchend', 'touchcancel']) addEventListener(t, e => { if (e.touches.length) return; held = false; if (moved) hand(); }, { passive: true });
  addEventListener('wheel', () => { moved = true; hand(); }, { passive: true });
  addEventListener('keydown', e => { if ([' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && !e.target.closest?.('button,select,input,dialog')) { moved = true; hand(); } });
  addEventListener('scroll', () => { if (goal == null && Math.abs(scrollY - pos) > 3) { if (held || Date.now() - handAt < 700) { moved = true; hand(); } else if (Math.abs(scrollY - pos) > 40) { moved = true; hand(); } pos = scrollY; } }, { passive: true });
  let width = innerWidth; addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; goal = null; cached = null; const was = follow; clearTimeout(quiet); setTimeout(() => { moved = false; pos = scrollY; lit = ''; if (i >= 0) light(); follow = was; if (on && follow) aim(true); show(); }, 700); });

  // ---- controls: one button in the bar, and a faint one in the corner while the voice is going
  const listen = make('button', 'listen'), box = make('div', 'voice'), hush = make('button', 'hush'), back = make('button', 'toVoice'), which = make('button', 'which', 'Voice'); icon(back, 'down', 'Back to the voice'); box.append(which, back, hush); box.hidden = true; $('opts').before(listen);
  ($('peek') || document.body.lastElementChild).before(box); let faint; const wakeUp = () => { box.classList.remove('faint'); clearTimeout(faint); faint = setTimeout(() => box.classList.add('faint'), 4000); };
  // iOS drops a tap if anything appears on the page while it is made. So the corner wakes only afterwards, and these
  // buttons answer the lifted finger itself.
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(wakeUp, 450), { passive: true });
  function press(b, act) {
    b.addEventListener('touchend', e => { e.preventDefault(); const t = e.changedTouches[0], r = b.getBoundingClientRect(); if (t.clientX > r.left - 12 && t.clientX < r.right + 12 && t.clientY > r.top - 12 && t.clientY < r.bottom + 12) act(); }, { passive: false });
    b.addEventListener('click', act);
  }
  function show() { const k = on ? ['pause', 'Pause the voice'] : ['play', 'Read aloud']; icon(listen, ...k); icon(hush, ...k); const gone = i >= 0 && !onScreen(line()); box.hidden = reader.hidden || i < 0 || (!on && gone); back.hidden = !on || follow; box.classList.toggle('waiting', !on); }
  addEventListener('scroll', () => { if (!on && !box.hidden) show(); }, { passive: true });

  async function give() {                            // hands the book's paragraphs over, once
    const id = open(); if (given === id && id) return true; const l = [...words.querySelectorAll('[data-i]')].filter(e => e.tagName !== 'HR' && /[\p{L}\p{N}]/u.test(e.textContent)).map(e => [+e.dataset.i, e.textContent, e.tagName === 'H2']); if (!l.length) return false;
    let title = ''; try { title = (await (await fetch('/api/db?path=' + encodeURIComponent('data/users/me/' + id))).json()).data?.title || ''; } catch {}
    if (open() !== id || reader.hidden) return false; given = id; send('load', { book: id, title, items: l }); return true;
  }
  async function start(p) { p ||= here(); if (!p || !await give()) return; follow = true; hold = null; moved = false; [i, at] = p; len = 0; send('play', { i, at }); }
  const toggle = () => { if (reader.hidden) return; if (on) send('pause'); else if (i >= 0 && given === open() && onScreen(line())) { follow = true; send('resume'); } else start(); };
  press(listen, toggle); press(hush, toggle); press(back, () => { follow = true; moved = false; show(); aim(true); });
  $('chapter').addEventListener('change', () => { if (on) setTimeout(() => start(), 60); });
  const closed = () => { if (!reader.hidden) return; if (given) send('stop'); given = ''; on = false; i = -1; goal = null; cached = null; light(); show(); };
  new MutationObserver(closed).observe(reader, { attributes: true, attributeFilter: ['hidden'] });

  // a tap on a paragraph also offers to read from there
  words.addEventListener('click', ev => {
    const old = words.querySelector('.from'), p = ev.target.closest('[data-i]'), same = old && old.p === p; if (ev.target.closest('figure,button')) return; old?.remove(); if (!p || same || p.tagName === 'HR' || String(getSelection())) return;
    const b = make('button', '', 'Listen from here'), n = p.nextElementSibling; b.className = 'from'; b.p = p; b.onclick = () => { b.remove(); words.querySelector('.ask')?.remove(); start([+p.dataset.i, 0]); }; (n?.matches('.ask') ? n : p).after(b);
  });

  // ---- the voice, its speed and the rest, in one sheet. A tap on a voice chooses it and lets it say the sentence the reader is at.
  const sheet = make('dialog', 'voices'), list = make('div', 'voiceList'), fast = make('input', 'voiceRate'), marks = make('select', 'voiceMark'), way = make('select', 'voiceScroll'), better = make('details', 'better'), done = make('button', '', 'Done'), label = (t, f) => { const l = make('label', '', t); l.htmlFor = f; return l; };
  const choices = (e, l, v) => { e.append(...l.map(([v, t]) => { const o = make('option', '', t); o.value = v; return o; })); e.value = v; };
  fast.type = 'range'; fast.min = .4; fast.max = .62; fast.step = .01; fast.value = .5; choices(marks, MARKS, mark); choices(way, [['smooth', 'Smoothly, line by line'], ['steps', 'In steps, most of a screen at a time']], still() ? 'steps' : 'smooth');
  const steps = make('ol'), touch = navigator.maxTouchPoints > 0; steps.append(...(touch ? ['Open the Settings app, then Accessibility, Read & Speak (some versions say Spoken Content), Voices. If Voices is not there, turn on Speak Screen first.', 'Tap your language, then a voice. Look for Enhanced or Premium.', 'Tap the download button, wait for it to finish, and come back here. The voice will be at the top of this list.'] : ['Open System Settings, then Accessibility, Read & Speak (some versions say Spoken Content).', 'Next to System voice, open the list and choose Manage Voices.', 'Download one marked Enhanced or Premium, and come back here. The voice will be at the top of this list.']).map(t => make('li', '', t)));
  const only = make('p', '', 'Only Apple\'s Settings can download voices, and Siri\'s own voices are not offered to apps.'); only.className = 'small'; better.append(make('summary', '', 'Get a more natural voice'), steps, only); done.className = 'main';
  sheet.setAttribute('aria-label', 'Voice'); sheet.tabIndex = -1; sheet.setAttribute('autofocus', ''); sheet.style.outline = 'none'; sheet.append(make('h2', '', 'Voice'), list, better, label('Speed', 'voiceRate'), fast, label('Mark while reading', 'voiceMark'), marks, label('Scrolling', 'voiceScroll'), way, done); document.body.append(sheet);
  let going = false;
  const phrase = () => { const p = i >= 0 ? [i, at] : here(), e = p && para(p[0]); if (!e) return ''; const s = sentences(e).find(s => p[1] < s[1]) || [0, 200], t = e.textContent.slice(...s); return t.length > 200 ? t.slice(0, 200).replace(/\s\S*$/, '') : t; };
  const choose = () => { if (sheet.open || reader.hidden) return; $('sheet').close(); going = on; if (on) send('pause'); better.open = list.fine === false; if (!list.childElementCount) list.append(make('p', '', 'Finding the voices on this device…')); sheet.showModal(); give().then(() => send('look')); };
  function offer(l, now) {
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.id === now); const k = JSON.stringify(l); if (k === list.k) return; list.k = k;
    list.replaceChildren(...l.map(v => { const b = make('button'), n = make('b', '', v.name), t = make('span', '', `${v.fine || 'Basic'}, ${v.place}`); b.dataset.id = v.id; b.append(n, t); b.setAttribute('aria-pressed', v.id === now); b.onclick = () => { send('set', { voice: v.id }); send('sample', { text: phrase() }); }; return b; }));
    list.fine = l.some(v => v.fine); better.open = !list.fine;
  }
  done.onclick = () => sheet.close(); sheet.addEventListener('click', e => { if (e.target === sheet) { const r = sheet.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) sheet.close(); } });
  sheet.addEventListener('close', () => { send('quiet'); if (going && !reader.hidden) { send('resume'); going = false; } });
  fast.onchange = () => { send('set', { rate: +fast.value }); send('sample', { text: phrase() }); }; marks.onchange = () => { mark = marks.value; localStorage.setItem('voiceMark', mark); lit = ''; light(); }; way.onchange = () => { localStorage.setItem('voiceScroll', way.value); goal = null; };
  const inOptions = make('button', 'toVoices', 'Voice and reading aloud'); inOptions.onclick = choose; $('shProg').before(inOptions); press(which, choose);

  // ---- a page loaded again finds the voice where it is
  const ready = async () => { for (let n = 0; n < 200 && !(words.querySelector('[data-i]') && !reader.hidden); n++) await new Promise(r => setTimeout(r, 100)); return !!words.querySelector('[data-i]'); };
  ready().then(ok => send('hello', { book: ok ? open() : '' }));
  show();
  return {
    toggle, choose, get on() { return on; },
    heard(n, a, l) { i = n; at = a; len = l; if (reader.hidden) return; light(); if (held || Date.now() - handAt < 700) return; if (!follow && onScreen(line())) { follow = true; hold = null; } if (follow) aim(); if (back.hidden !== follow || box.hidden) show(); },
    state(s) {
      const fresh = i < 0; if (on !== s.on) wakeUp(); on = s.on; if (s.i != null && s.book === open()) { given = s.book; if (on || i >= 0 || s.back) { i = s.i; at = s.at; } }
      if (s.voices?.length) offer(s.voices, s.voice); fast.value = s.rate;
      if (s.back && i >= 0) { if (fresh) follow = true; if (follow) { moved = false; aim(true); } } if (i >= 0) light(); if (!on) goal = s.back ? goal : null; show();
    },
    at(n) { i = n; at = len = 0; follow = true; aim(true); light(); show(); },
    failed() { const s = $('status'); s.hidden = false; s.firstElementChild.textContent = 'The voice did not start. Tap Voice to try another one.'; const b = s.lastElementChild; b.hidden = false; b.textContent = 'OK'; b.onclick = () => { s.hidden = true; }; }
  };
})();
