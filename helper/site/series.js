// Multi-part book series state and manager dialog.
// Auto-links books that appear to belong to the same series and lets the reader freely
// override membership, rename/create/delete series, and rearrange reading order.
const Series = ({ $, make, H, books, store, say, reading, onChanged }) => {
  const dialog = $('seriesDialog'), body = $('seriesBody'), msg = $('seriesMsg');
  const detectBtn = $('seriesDetect'), addBtn = $('seriesNew'), resetCheck = $('seriesResetBox'), resetInput = $('seriesReset');
  const SERIES_DOC = 'settings/mem/series';

  let state = { version: 1, groups: [], unlinked: [], needsAiDetect: false };
  let focusBookId = '', detecting = null, autoRunning = false, lastAutoSig = '';
  let dragInfo = null;

  const fileBooks = () => [...books.values()].filter(b => b.kind === 'file').sort((a, b) => (b.opened || 0) - (a.opened || 0));
  const bookOf = id => books.get(id) || state.books?.find(b => b.id === id) || null;
  const setMsg = text => { msg.hidden = !text; msg.textContent = text || ''; };

  function infoFor(bookId) {
    if (!bookId) return { series: null, index: -1, total: 0, previous: [], later: [] };
    const g = (state.groups || []).find(x => Array.isArray(x.books) && x.books.includes(bookId));
    if (!g) return { series: null, index: -1, total: 0, previous: [], later: [] };
    const valid = g.books.filter(id => !!bookOf(id));
    const index = valid.indexOf(bookId);
    if (index < 0) return { series: null, index: -1, total: 0, previous: [], later: [] };
    return {
      series: { ...g, books: valid },
      index,
      total: valid.length,
      previous: valid.slice(0, index).map(id => bookOf(id)).filter(Boolean),
      later: valid.slice(index + 1).map(id => bookOf(id)).filter(Boolean)
    };
  }

  async function load({ autoDetect = true } = {}) {
    if (!H) return state;
    try {
      const s = await H.series();
      if (s && typeof s === 'object') state = s;
    } catch {
      const cached = await store?.get?.(SERIES_DOC).catch(() => null);
      if (cached && typeof cached === 'object') state = { ...state, ...cached };
    }
    onChanged?.();
    if (dialog.open) render();

    // Silently run LLM series detection once when the library has >= 2 books and changed since last AI scan
    if (autoDetect && state.needsAiDetect && !H.away && !autoRunning && fileBooks().length >= 2) {
      const sig = state.scannedSignature || fileBooks().map(b => b.id).sort().join(',');
      if (sig && sig !== lastAutoSig) {
        lastAutoSig = sig;
        autoRunning = true;
        H.detectSeries({}).then(next => {
          if (next && typeof next === 'object') {
            state = next;
            onChanged?.();
            if (dialog.open) render();
          }
        }).catch(() => {}).finally(() => { autoRunning = false; });
      }
    }
    return state;
  }

  async function persist(groups, unlinked) {
    if (!H) return;
    setMsg('');
    try {
      state = await H.saveSeries({ groups, unlinked });
      onChanged?.();
      render();
    } catch {
      setMsg('The Mac can\'t be reached right now, so changes could not be saved.');
    }
  }

  function cloneDraft() {
    return {
      groups: (state.groups || []).map(g => ({ ...g, books: [...g.books] })),
      unlinked: [...(state.unlinked || [])]
    };
  }

  function moveBook(groupId, idx, delta) {
    const d = cloneDraft(), g = d.groups.find(x => x.id === groupId);
    if (!g) return;
    const to = idx + delta;
    if (to < 0 || to >= g.books.length) return;
    const [id] = g.books.splice(idx, 1);
    g.books.splice(to, 0, id);
    g.source = 'user';
    persist(d.groups, d.unlinked);
  }

  function reorderBook(groupId, fromIdx, toIdx) {
    if (fromIdx === toIdx) return;
    const d = cloneDraft(), g = d.groups.find(x => x.id === groupId);
    if (!g || fromIdx < 0 || toIdx < 0 || fromIdx >= g.books.length || toIdx >= g.books.length) return;
    const [id] = g.books.splice(fromIdx, 1);
    g.books.splice(toIdx, 0, id);
    g.source = 'user';
    persist(d.groups, d.unlinked);
  }

  function removeBookFromGroup(groupId, bookId) {
    const d = cloneDraft(), g = d.groups.find(x => x.id === groupId);
    if (!g) return;
    g.books = g.books.filter(id => id !== bookId);
    g.source = 'user';
    if (!d.unlinked.includes(bookId)) d.unlinked.push(bookId);
    const groups = d.groups.filter(x => x.books.length > 0);
    persist(groups, d.unlinked);
  }

  function addBookToGroup(groupId, bookId) {
    if (!bookId) return;
    const d = cloneDraft();
    for (const x of d.groups) {
      if (x.id !== groupId && x.books.includes(bookId)) {
        x.books = x.books.filter(id => id !== bookId);
        x.source = 'user';
      }
    }
    const g = d.groups.find(x => x.id === groupId);
    if (!g) return;
    if (!g.books.includes(bookId)) g.books.push(bookId);
    g.source = 'user';
    const groups = d.groups.filter(x => x.books.length > 0);
    const unlinked = d.unlinked.filter(id => id !== bookId);
    persist(groups, unlinked);
  }

  function renameGroup(groupId, name) {
    const clean = name.trim();
    if (!clean) return;
    const d = cloneDraft(), g = d.groups.find(x => x.id === groupId);
    if (!g || g.name === clean) return;
    g.name = clean;
    g.source = 'user';
    persist(d.groups, d.unlinked);
  }

  function deleteGroup(groupId) {
    const d = cloneDraft(), g = d.groups.find(x => x.id === groupId);
    if (!g) return;
    const unlinked = [...new Set([...d.unlinked, ...g.books])];
    const groups = d.groups.filter(x => x.id !== groupId);
    persist(groups, unlinked);
  }

  function createGroup(initialBookId = '') {
    const all = fileBooks();
    const assigned = new Set((state.groups || []).flatMap(g => g.books));
    const seed = initialBookId || (focusBookId && !assigned.has(focusBookId) ? focusBookId : '') || all.find(b => !assigned.has(b.id))?.id || all[0]?.id;
    if (!seed) { setMsg('Add at least two books to your library first.'); return; }
    const d = cloneDraft();
    for (const x of d.groups) {
      if (x.books.includes(seed)) { x.books = x.books.filter(id => id !== seed); x.source = 'user'; }
    }
    const seedBook = bookOf(seed);
    const id = 'ser-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    d.groups.unshift({ id, name: (seedBook?.title || 'New series').slice(0, 60), books: [seed], source: 'user' });
    const groups = d.groups.filter(x => x.books.length > 0);
    const unlinked = d.unlinked.filter(x => x !== seed);
    persist(groups, unlinked).then(() => {
      const inp = body.querySelector(`[data-series-id="${id}"] .ser-name`);
      if (inp) { inp.focus(); inp.select(); }
    });
  }

  async function runDetect() {
    if (!H || detecting) return;
    if (fileBooks().length < 2) { setMsg('Add at least two books to link a series.'); return; }
    const ctl = new AbortController();
    detecting = ctl;
    detectBtn.disabled = true;
    detectBtn.textContent = 'Detecting…';
    setMsg('Checking your library for multi-part series…');
    try {
      const clearUnlinked = !!resetInput.checked;
      state = await H.detectSeries({ clearUnlinked }, {
        signal: ctl.signal,
        onStep: s => setMsg(s)
      });
      resetInput.checked = false;
      onChanged?.();
      render();
      setMsg(state.groups.length
        ? `Found ${state.groups.length} ${state.groups.length === 1 ? 'series' : 'series'}. You can rename, reorder, or change any group below.`
        : 'No multi-part series were detected automatically. You can still link books manually with New series.');
    } catch (e) {
      if (e?.code !== 'cancelled') {
        setMsg(e?.code === 'session_expired'
          ? 'No signed-in AI tool is ready on the Mac. Obvious title matches are still linked automatically, or you can group books manually.'
          : 'Could not detect series right now. You can still create or edit series manually.');
      }
    } finally {
      detecting = null;
      detectBtn.disabled = false;
      detectBtn.textContent = 'Auto-detect series';
    }
  }

  function render() {
    const all = fileBooks();
    const assigned = new Set((state.groups || []).flatMap(g => g.books));
    const standalone = all.filter(b => !assigned.has(b.id));
    const curBookId = focusBookId || reading()?.book?.id || '';

    resetCheck.hidden = !(state.unlinked && state.unlinked.length > 0);
    addBtn.disabled = all.length < 1;
    detectBtn.disabled = !!detecting || all.length < 2;
    body.replaceChildren();

    if (all.length < 2) {
      body.append(make('p', 'small', 'Add two or more books to your library to link a multi-part series.'));
      return;
    }

    if (!state.groups.length) {
      body.append(make('p', 'small', 'No series linked yet. Click Auto-detect series or New series to group books in reading order.'));
    }

    for (const g of state.groups) {
      const card = make('section', 'ser-card');
      card.dataset.seriesId = g.id;
      const head = make('div', 'ser-head');
      const nameInput = make('input', 'ser-name');
      nameInput.type = 'text';
      nameInput.value = g.name;
      nameInput.setAttribute('aria-label', 'Series name');
      nameInput.onchange = () => renameGroup(g.id, nameInput.value);
      nameInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); } };

      const tag = make('span', 'ser-tag', g.source === 'user' ? 'Custom' : 'Auto');
      const del = make('button', 'ser-del warn', 'Delete');
      del.type = 'button';
      del.onclick = () => {
        if (del.textContent === 'Delete') { del.textContent = 'Delete series?'; return; }
        deleteGroup(g.id);
      };
      head.append(nameInput, tag, del);
      card.append(head);

      const ol = make('ol', 'ser-list');
      const curIdx = curBookId ? g.books.indexOf(curBookId) : -1;

      g.books.forEach((bookId, idx) => {
        const bk = bookOf(bookId);
        if (!bk) return;
        const li = make('li', 'ser-item' + (bookId === curBookId ? ' is-current' : ''));
        li.draggable = g.books.length > 1;
        li.addEventListener('dragstart', e => {
          dragInfo = { groupId: g.id, idx };
          li.classList.add('dragging');
          e.dataTransfer.effectAllowed = 'move';
        });
        li.addEventListener('dragend', () => { dragInfo = null; li.classList.remove('dragging'); ol.querySelectorAll('.drop-over').forEach(el => el.classList.remove('drop-over')); });
        li.addEventListener('dragover', e => {
          if (!dragInfo || dragInfo.groupId !== g.id || dragInfo.idx === idx) return;
          e.preventDefault();
          li.classList.add('drop-over');
        });
        li.addEventListener('dragleave', () => li.classList.remove('drop-over'));
        li.addEventListener('drop', e => {
          e.preventDefault();
          li.classList.remove('drop-over');
          if (dragInfo && dragInfo.groupId === g.id) reorderBook(g.id, dragInfo.idx, idx);
        });

        const num = make('span', 'ser-num', String(idx + 1));
        const meta = make('div', 'ser-meta');
        meta.append(make('b', '', bk.title || 'Untitled'));
        const subParts = [bk.author];
        if (curIdx >= 0) {
          if (idx < curIdx) subParts.push('Prior context (included)');
          else if (idx === curIdx) subParts.push('Currently reading');
          else subParts.push('Later book (hidden to prevent spoilers)');
        }
        if (subParts.filter(Boolean).length) {
          const sub = make('span', 'ser-sub' + (curIdx >= 0 && idx < curIdx ? ' is-prior' : curIdx >= 0 && idx > curIdx ? ' is-later' : ''), subParts.filter(Boolean).join(' · '));
          meta.append(sub);
        }

        const acts = make('div', 'ser-acts');
        const up = make('button', 'ser-icon', '↑');
        up.type = 'button'; up.disabled = idx === 0; up.setAttribute('aria-label', `Move ${bk.title} earlier`);
        up.onclick = () => moveBook(g.id, idx, -1);

        const dn = make('button', 'ser-icon', '↓');
        dn.type = 'button'; dn.disabled = idx === g.books.length - 1; dn.setAttribute('aria-label', `Move ${bk.title} later`);
        dn.onclick = () => moveBook(g.id, idx, 1);

        const rm = make('button', 'ser-icon', '×');
        rm.type = 'button'; rm.setAttribute('aria-label', `Remove ${bk.title} from ${g.name}`);
        rm.onclick = () => removeBookFromGroup(g.id, bookId);

        acts.append(up, dn, rm);
        li.append(num, meta, acts);
        ol.append(li);
      });
      card.append(ol);

      // Add or move another book into this series
      const othersStandalone = standalone;
      const othersInSeries = all.filter(b => assigned.has(b.id) && !g.books.includes(b.id));
      if (othersStandalone.length || othersInSeries.length) {
        const addRow = make('div', 'ser-add-row');
        const sel = make('select', 'ser-add-sel');
        sel.setAttribute('aria-label', `Add a book to ${g.name}`);
        const ph = make('option', '', '+ Add book to this series…');
        ph.value = '';
        sel.append(ph);
        if (othersStandalone.length) {
          const og = make('optgroup'); og.label = 'Standalone books';
          for (const b of othersStandalone) { const o = make('option', '', b.title + (b.author ? ` — ${b.author}` : '')); o.value = b.id; og.append(o); }
          sel.append(og);
        }
        if (othersInSeries.length) {
          const og = make('optgroup'); og.label = 'Move from another series';
          for (const b of othersInSeries) { const o = make('option', '', b.title + (b.author ? ` — ${b.author}` : '')); o.value = b.id; og.append(o); }
          sel.append(og);
        }
        sel.onchange = () => { if (sel.value) addBookToGroup(g.id, sel.value); };
        addRow.append(sel);
        card.append(addRow);
      }

      body.append(card);
    }

    if (standalone.length) {
      body.append(make('h3', '', 'Standalone books'));
      const ul = make('ul', 'ser-standalone');
      for (const b of standalone) {
        const li = make('li');
        const info = make('div', 'ser-meta');
        info.append(make('b', '', b.title || 'Untitled'));
        if (b.author) info.append(make('span', 'ser-sub', b.author));
        li.append(info);
        if (state.groups.length) {
          const sel = make('select', 'ser-quick');
          sel.setAttribute('aria-label', `Add ${b.title} to a series`);
          const ph = make('option', '', 'Add to series…'); ph.value = ''; sel.append(ph);
          for (const g of state.groups) { const o = make('option', '', g.name); o.value = g.id; sel.append(o); }
          const mk = make('option', '', '+ New series with this book'); mk.value = '__new__'; sel.append(mk);
          sel.onchange = () => {
            if (sel.value === '__new__') createGroup(b.id);
            else if (sel.value) addBookToGroup(sel.value, b.id);
          };
          li.append(sel);
        } else {
          const btn = make('button', '', 'Start series');
          btn.type = 'button';
          btn.onclick = () => createGroup(b.id);
          li.append(btn);
        }
        ul.append(li);
      }
      body.append(ul);
    }
  }

  function open(bookId = '') {
    focusBookId = bookId || reading()?.book?.id || '';
    setMsg('');
    render();
    if (!dialog.open) dialog.showModal();
    load({ autoDetect: false });
  }

  addBtn.onclick = () => createGroup();
  detectBtn.onclick = () => runDetect();
  dialog.addEventListener('close', () => {
    detecting?.abort();
    detecting = null;
    detectBtn.disabled = false;
    detectBtn.textContent = 'Auto-detect series';
  });

  return {
    load,
    open,
    infoFor,
    hasMultipleBooks: () => fileBooks().length >= 2,
    state: () => state
  };
};
