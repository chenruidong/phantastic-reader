// What the apps add to the reader's page: pictures full screen, a small picture of the passage being read,
// files handed over by the system, and word of whether the Mac can be reached. The page itself comes from the Mac.
window.readerApp = (() => {
  const $ = id => document.getElementById(id), root = document.documentElement;
  const make = (tag, id, text) => { const e = document.createElement(tag); if (id) e.id = id; if (text) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
  const seen = id => $(id) && !$(id).hidden, wide = matchMedia('(min-width:1000px) and (orientation:landscape)');
  const art = f => f.querySelector('.stage') || [...f.children].find(e => e.matches('.frame:not(.live)'));

  // ---- one picture, filling the screen. The page's own figure is used, so its numbers and buttons go on working.
  let full = null, hole = null, shown = null; const shut = make('button', 'shut', 'Done'); shut.hidden = true; document.body.append(shut);
  function open(f) {
    if (full || !f || !art(f)) return; hole = make('div', 'hole'); hole.style.height = f.offsetHeight + 'px';
    const m = getComputedStyle(f); hole.style.marginBlock = `${m.marginTop} ${m.marginBottom}`; f.before(hole);
    const a = art(f), r = a.getBoundingClientRect(); f.style.setProperty('--ratio', r.width / Math.max(1, r.height));
    full = f; shown = a; f.classList.add('full'); f.scrollTop = 0; root.classList.add('isfull'); shut.hidden = false; zoom(1, 0, 0); sized.disconnect(); sized.observe(a);
  }
  function close() { if (!full) return; zoom(1, 0, 0); full.classList.remove('full'); hole?.remove(); full = hole = null; root.classList.remove('isfull'); shut.hidden = true; peek(); }
  shut.onclick = close; addEventListener('keydown', e => { if (e.key === 'Escape' && full) { e.preventDefault(); close(); } });

  // Only the painting grows. The numbers move with it and stay small, and an open note stays by its number.
  let k = 1, x = 0, y = 0, across = 0;
  function zoom(k2, x2, y2) {
    const a = full && art(full), pic = a?.querySelector('img'); if (!pic) return; k = Math.min(6, Math.max(1, k2)); const w = across = a.offsetWidth, h = a.offsetHeight, hold = (v, n) => Math.min(0, Math.max(-n * (k - 1), v));
    x = hold(x2, w); y = hold(y2, h); pic.style.transformOrigin = '0 0'; pic.style.transform = k > 1 ? `translate(${x}px,${y}px) scale(${k})` : ''; a.classList.toggle('zoomed', k > 1);
    for (const d of a.querySelectorAll('.dot')) d.style.transform = k > 1 ? `translate(${x + d.offsetLeft * (k - 1)}px,${y + d.offsetTop * (k - 1)}px)` : '';
    beside();
  }
  function beside() {
    const a = full && art(full), tip = a?.querySelector('.tip'), d = a?.querySelector('.dot.on'); if (!tip) return; tip.style.transform = tip.style.visibility = ''; if (k === 1 || tip.hidden || !d) return;
    const t = tip.getBoundingClientRect(), c = d.getBoundingClientRect(), mx = c.x + c.width / 2, my = c.y + c.height / 2, left = Math.max(6, Math.min(innerWidth - t.width - 6, mx - t.width / 2)), top = my > innerHeight / 2 ? my - 20 - t.height : my + 20;
    tip.style.transform = `translate(${left - t.x}px,${top - t.y}px)`; tip.style.visibility = mx < 0 || my < 0 || mx > innerWidth || my > innerHeight ? 'hidden' : '';
  }
  // The phone was turned: the same part of the picture stays in view. The page moves its numbers first, being the earlier to watch.
  const sized = new ResizeObserver(() => { const a = full && art(full), w = a?.offsetWidth; if (w && across && w !== across) zoom(k, x * w / across, y * w / across); });
  const at = (a, e) => { const r = a.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const about = (n, px, py) => zoom(n, px - (px - x) * Math.min(6, Math.max(1, n)) / k, py - (py - y) * Math.min(6, Math.max(1, n)) / k);
  let pinch = 1, px = 0, py = 0, drag = null, tapped = 0;
  addEventListener('gesturestart', e => { if (!full) return; e.preventDefault(); drag = null; pinch = k; [px, py] = at(art(full), e); }, { passive: false });
  addEventListener('gesturechange', e => { if (!full) return; e.preventDefault(); about(pinch * e.scale, px, py); }, { passive: false });
  addEventListener('gestureend', e => { if (full) e.preventDefault(); }, { passive: false });
  addEventListener('touchstart', e => { drag = full && k > 1 && e.touches.length === 1 && art(full).contains(e.target) ? [e.touches[0].clientX - x, e.touches[0].clientY - y] : null; }, { passive: true });
  addEventListener('touchmove', e => { if (!drag || e.touches.length > 1) return; e.preventDefault(); zoom(k, e.touches[0].clientX - drag[0], e.touches[0].clientY - drag[1]); }, { passive: false });
  addEventListener('wheel', e => { if (full && k > 1 && art(full).contains(e.target)) { e.preventDefault(); zoom(k, x - e.deltaX, y - e.deltaY); } }, { passive: false });
  addEventListener('click', e => {
    if (e.target.closest?.('.dot')) beside();
    const f = e.target.closest?.('figure'); if (!f || e.target.closest('button,.tip') || !art(f)?.contains(e.target)) return;
    if (f !== full) { if (e.target.closest('img')) open(f); return; }
    if (e.timeStamp - tapped < 320) { const [a, b] = at(art(f), e); k > 1 ? zoom(1, 0, 0) : about(2.5, a, b); tapped = 0; } else tapped = e.timeStamp;
  });

  // ---- the page may draw a picture again while it is full screen
  function dress() {
    if (full && art(full) !== shown) { shown = art(full); zoom(1, 0, 0); sized.disconnect(); if (shown) sized.observe(shown); }      // redrawn, as when the view is switched
    if (full && !full.isConnected) { full.classList.remove('full'); hole?.remove(); full = hole = null; root.classList.remove('isfull'); shut.hidden = true; }
  }
  let queued = 0; const soon = () => { queued ||= requestAnimationFrame(() => { queued = 0; dress(); peek(); }); };
  for (const id of ['words', 'pane', 'results']) new MutationObserver(soon).observe($(id), { childList: true, subtree: true });

  // ---- narrow screens, if chosen in Options: a small copy of the passage's picture while its words are being read
  const small = make('button', 'peek'), thumb = make('div'); thumb.className = 'thumb'; small.append(thumb); small.setAttribute('aria-label', 'See the picture for this passage'); small.hidden = true; document.body.append(small);
  let starts = new Map(), book = '', now = null, asked = 0;
  async function passages() {          // where each pictured passage begins; the page only shows where it ends
    const id = localStorage.getItem('open'); if (!id || (id === book && Date.now() - asked < 60000)) return; asked = Date.now(); if (id !== book) starts = new Map(); book = id;
    try { const l = await (await fetch(`/api/db?path=${encodeURIComponent(`data/users/me/${id}/scenes`)}&list=1`)).json(); starts = new Map(l.map(s => [s.data.q, s.data.p])); peek(); } catch {}
  }
  const wants = make('input'), choice = make('label'); wants.type = 'checkbox'; wants.checked = localStorage.getItem('corner') === '1'; choice.className = 'check'; choice.append(wants, ' Small picture in the corner while reading');
  wants.onchange = () => { localStorage.setItem('corner', wants.checked ? '1' : '0'); peek(); }; $('size').after(choice);
  function peek() {
    choice.hidden = wide.matches; if (!wants.checked || !seen('reader') || wide.matches || full) { small.hidden = true; return; } passages();
    const top = 60, end = innerHeight, line = innerHeight * .55; let f = null;
    for (const g of $('words').querySelectorAll('figure')) {
      if (!art(g)) continue; const q = g.previousElementSibling?.closest('[data-i]'); if (!q) continue; const p = $('words').querySelector(`[data-i="${starts.get(+q.dataset.i) ?? q.dataset.i}"]`) || q;
      if (p.getBoundingClientRect().top > line) break; if (q.getBoundingClientRect().bottom > top) { f = g; break; }
    }
    const r = f && art(f).getBoundingClientRect(), hidden = !!r && r.top > end - Math.min(90, r.height / 2); small.hidden = !hidden; if (!hidden) return;
    const pic = art(f).querySelector('img'); if (!pic || (now === pic && thumb.firstChild)) { small.hidden = !pic; return; } now = pic;
    const v = document.createElement('canvas'), i = pic; v.width = 208; v.height = 139; const draw = () => { const s = Math.max(208 / i.naturalWidth, 139 / i.naturalHeight), w = i.naturalWidth * s, h = i.naturalHeight * s; v.getContext('2d').drawImage(i, (208 - w) / 2, (139 - h) / 2, w, h); }; i.complete && i.naturalWidth ? draw() : i.addEventListener('load', draw, { once: true }); v.style.cssText = 'width:100%;height:100%;display:block'; thumb.replaceChildren(v);
    small.onclick = () => open(f);
  }

  // ---- the bar slides away while reading down, and returns on the way up or at rest near the top
  let was = 0, turn = 0;
  addEventListener('scroll', () => { const s = scrollY, d = s - was; was = s; if (!seen('reader') || s < 80 || s + innerHeight > document.body.scrollHeight - 40) root.classList.remove('reading'); else { turn = Math.sign(d) === Math.sign(turn) ? turn + d : d; if (turn > 40 && d < 400) root.classList.add('reading'); else if (turn < -24 || Math.abs(d) >= 400) root.classList.remove('reading'); } soon(); }, { passive: true });
  addEventListener('resize', soon); addEventListener('hashchange', close);

  // ---- iOS reads the chapter menu only when it gains focus, so it is let go once used; else its tick falls behind the reading
  const letGo = e => { const c = $('chapter'); if (document.activeElement === c && (e.type === 'change' || e.target !== c)) c.blur(); };
  $('chapter').addEventListener('change', letGo); addEventListener('touchstart', letGo, { passive: true });

  // ---- a sheet takes the focus itself when it opens; given to its first menu, iOS would open that menu too
  { const d = $('sheet'); d.tabIndex = -1; d.setAttribute('autofocus', ''); d.style.outline = 'none'; }

  // ---- the Mac, and things handed over by the system
  const appPort = window.webkit?.messageHandlers?.app;
  const openAddress = () => appPort?.postMessage({ do: 'address' });
  const macBtnLib = make('button', 'macAddrLib', 'Mac address…'), macBtnOpt = make('button', 'macAddrOpt', 'Mac address…');
  macBtnLib.hidden = macBtnOpt.hidden = true; macBtnLib.onclick = macBtnOpt.onclick = openAddress;
  if (appPort) { $('away')?.append(' ', macBtnLib); $('shProg')?.after(macBtnOpt); }
  const ready = async () => { for (let i = 0; i < 200 && $('add').disabled; i++) await new Promise(r => setTimeout(r, 100)); };
  const hand = (input, files) => { const d = new DataTransfer(); for (const f of files) d.items.add(f); input.files = d.files; input.dispatchEvent(new Event('change')); };
  ready().then(() => { const d = $('deep'); if (d) d.textContent = 'phantastic://page'; });
  const syncMacBtns = (ok, configured) => {
    if (!appPort) return;
    const label = configured === false ? 'Connect Mac…' : 'Mac address…';
    macBtnLib.textContent = label; macBtnLib.hidden = ok;
    macBtnOpt.textContent = label; macBtnOpt.hidden = ok;
  };
  syncMacBtns(!window.helper?.away, window.helper?.configured);
  return {
    chapter(n) { const c = $('chapter'), i = c.selectedIndex + n; if (!seen('reader') || i < 0 || i >= c.options.length) return; close(); c.selectedIndex = i; c.dispatchEvent(new Event('change')); },
    picture() { full ? close() : open($('pane').querySelector('figure') || (small.hidden ? [...$('words').querySelectorAll('figure')].find(f => { const r = f.getBoundingClientRect(); return r.bottom > 60 && r.top < innerHeight; }) : null)) || (!small.hidden && small.click()); },
    books() { close(); if (seen('reader')) $('back').click(); else if (seen('page')) $('back2').click(); },
    openBook() { this.books(); $('add').click(); },
    size(n) { const s = $('size'); s.value = +(root.style.getPropertyValue('--size').replace('px', '') || s.value) + n; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); },
    art, passage(q) { passages(); return starts.get(q) ?? q; },      // for reading aloud: the picture itself, and where its passage begins
    reach(ok, configured = true) { window.helper?.setReach?.(ok, { configured }); syncMacBtns(ok, configured); },
    configureMac: openAddress,
    refresh() { if (full || this.voice?.on || seen('page') || document.querySelector('dialog[open]') || document.body.classList.contains('chat-open')) return; location.reload(); },
    async receive({ id, name, picture }) {
      await ready(); const b = await (await fetch('/app-inbox/' + id)).blob(), f = new File([b], name, { type: b.type }); this.books();
      if (picture) {
        if (window.helper?.away) { const s = $('status'); s.hidden = false; s.firstElementChild.textContent = 'Your Mac is offline — drawing from a page is off.'; const btn = s.lastElementChild; btn.hidden = false; btn.textContent = 'OK'; btn.onclick = () => { s.hidden = true; }; return; }
        location.hash = '#page'; for (let i = 0; i < 50 && !seen('page'); i++) await new Promise(r => setTimeout(r, 60)); await new Promise(r => setTimeout(r, 400)); hand($('shot'), [f]);
      } else hand($('file'), [f]);
    }
  };
})();
