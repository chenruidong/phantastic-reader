// Spoiler-free reading assistant chat panel, verified passage jumps, and persistent return-back navigation.
const Chat = ({ $, make, H, books, store, say, reading, last, goTo, openBook, series }) => {
  const panel = $('chatPanel'), backdrop = $('chatBackdrop'), logEl = $('chatLog');
  const form = $('chatForm'), input = $('chatInput'), sendBtn = $('chatSend');
  const clearBtn = $('chatClear'), closeBtn = $('chatClose'), scopeEl = $('chatScope'), seriesBar = $('chatSeriesBar');
  const returnStrip = $('chatReturn'), jumpBack = $('jumpBack');
  const narrow = matchMedia('(max-width:899px)');

  let isOpen = false;
  let activeBookId = '';        // the reading session's book (stays anchored during cross-book citation peeks)
  let messages = [];            // [{ role, text, citations?, scope?, at, error? }]
  let includePrevious = true;
  let running = null;           // { ctl, bookId }
  let jumpReturn = null;        // { bookId, bookTitle, at, cutoff, chapter, destLabel }
  let citeEl = [];              // paragraphs currently styled with .cited

  const chapterOf = (book, p) => book?.chapters?.findLast(c => c.at <= p)?.title || '';
  const chatDoc = id => `${id}/mem/chat`;
  const effectiveCutoff = () => {
    const B = reading();
    if (jumpReturn && jumpReturn.bookId === activeBookId) return jumpReturn.cutoff;
    if (!B) return 0;
    return Math.max(B.at || 0, Math.max(0, last()));
  };
  const currentSessionBook = () => {
    const B = reading();
    if (B && (!activeBookId || B.book.id === activeBookId)) return B.book;
    return books.get(activeBookId) || B?.book || null;
  };

  // ---- passage highlight management
  function clearHighlight() {
    globalThis.CSS?.highlights?.delete('cite');
    for (const el of citeEl) el.classList.remove('cited');
    citeEl = [];
  }

  function highlightPassage(p, q, quote) {
    clearHighlight();
    const B = reading();
    if (!B?.els?.length) return;
    const from = Math.max(0, Math.min(B.els.length - 1, p));
    const to = Math.max(from, Math.min(B.els.length - 1, Number.isInteger(q) ? q : from));
    const paras = B.els.slice(from, to + 1).filter(Boolean);
    for (const el of paras) { el.classList.add('cited'); citeEl.push(el); }
    if (quote && globalThis.CSS?.highlights && typeof Clear !== 'undefined' && Clear.range) {
      const r = Clear.range(paras, quote);
      if (r) CSS.highlights.set('cite', new Highlight(r));
    }
  }

  // ---- persistent one-click Return bar
  function renderReturnControls() {
    if (!jumpReturn) {
      jumpBack.hidden = true;
      jumpBack.replaceChildren();
      returnStrip.hidden = true;
      returnStrip.replaceChildren();
      document.body.classList.remove('has-jump');
      return;
    }
    document.body.classList.add('has-jump');
    const B = reading();
    const crossBook = B && B.book.id !== jumpReturn.bookId;
    const backText = crossBook
      ? `Back to ${jumpReturn.bookTitle}${jumpReturn.chapter ? ' · ' + jumpReturn.chapter : ''}`
      : `Back to ${jumpReturn.chapter || 'where you were'}`;

    // Floating return pill over reader
    jumpBack.replaceChildren();
    const info = make('span', 'jb-info', `Viewing ${jumpReturn.destLabel}`);
    const acts = make('div', 'jb-acts');
    const backBtn = make('button', 'main', backText);
    backBtn.type = 'button';
    backBtn.title = backText;
    backBtn.onclick = () => goBack();
    acts.append(backBtn);
    if (!isOpen) {
      const openChat = make('button', '', 'Assistant');
      openChat.type = 'button';
      openChat.onclick = () => open();
      acts.append(openChat);
    }
    const dismiss = make('button', 'jb-x', '×');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label', 'Stay here and dismiss return bar');
    dismiss.onclick = () => stayHere();
    acts.append(dismiss);
    jumpBack.append(info, acts);
    jumpBack.hidden = false;

    // Compact return banner inside the chat header too
    returnStrip.replaceChildren();
    const sText = make('span', '', `Viewing ${jumpReturn.destLabel}`);
    const sBtn = make('button', 'main', backText);
    sBtn.type = 'button';
    sBtn.title = backText;
    sBtn.onclick = () => goBack();
    returnStrip.append(sText, sBtn);
    returnStrip.hidden = false;
  }

  async function jumpToCitation(c) {
    const B = reading();
    if (!B || !c) return;
    // Anchor the original reading spot only on the FIRST jump so chaining multiple citations always returns to your true spot
    if (!jumpReturn) {
      const originAt = B.at || 0;
      const originCutoff = Math.max(originAt, Math.max(0, last()));
      jumpReturn = {
        bookId: B.book.id,
        bookTitle: B.book.title || 'Book',
        at: originAt,
        cutoff: originCutoff,
        chapter: chapterOf(B.book, originAt),
        destLabel: ''
      };
      activeBookId = B.book.id;
    }

    const sameAsOrigin = c.bookId === jumpReturn.bookId;
    jumpReturn.destLabel = sameAsOrigin
      ? (c.chapter || `paragraph ${c.p + 1}`)
      : `${c.bookTitle || 'Previous book'}${c.chapter ? ' · ' + c.chapter : ''}`;

    if (narrow.matches && isOpen) close({ keepReturn: true });

    if (B.book.id === c.bookId) {
      goTo(c.p, { center: true });
      highlightPassage(c.p, c.q, c.quote);
    } else {
      if (!books.has(c.bookId)) {
        say('That previous book is no longer in your library.', 'OK', null, 6000);
        return;
      }
      // Open previous book in peek mode so we don't clobber its reading position bookmark
      await openBook(c.bookId, null, { peek: true, target: c.p, center: true });
      highlightPassage(c.p, c.q, c.quote);
    }
    renderReturnControls();
    renderScope();
  }

  async function goBack() {
    if (!jumpReturn) return;
    const ret = jumpReturn;
    jumpReturn = null;
    clearHighlight();
    renderReturnControls();
    const B = reading();
    if (B && B.book.id === ret.bookId) {
      goTo(ret.at);
    } else if (books.has(ret.bookId)) {
      await openBook(ret.bookId, null, { target: ret.at });
    }
    renderScope();
  }

  function stayHere() {
    const B = reading();
    const wasCross = jumpReturn && B && B.book.id !== jumpReturn.bookId;
    jumpReturn = null;
    clearHighlight();
    renderReturnControls();
    if (B) {
      B.peek = false;
      if (wasCross) {
        activeBookId = B.book.id;
        loadHistory(activeBookId);
      }
    }
    renderScope();
  }

  // ---- safe markdown-lite renderer (DOM nodes only, zero innerHTML)
  function renderInline(parent, text, citations) {
    const tokenRe = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[\d+\])/g;
    let pos = 0;
    for (const m of text.matchAll(tokenRe)) {
      if (m.index > pos) parent.append(text.slice(pos, m.index));
      const tok = m[0];
      if (tok.startsWith('**')) parent.append(make('strong', '', tok.slice(2, -2)));
      else if (tok.startsWith('*')) parent.append(make('em', '', tok.slice(1, -1)));
      else if (tok.startsWith('`')) parent.append(make('code', '', tok.slice(1, -1)));
      else if (tok.startsWith('[')) {
        const idx = Number(tok.slice(1, -1)) - 1;
        const cite = citations?.[idx];
        if (cite) {
          const btn = make('button', 'chat-ref', tok);
          btn.type = 'button';
          btn.title = `${cite.isPreviousBook ? cite.bookTitle + ' · ' : ''}${cite.chapter || 'Go to passage'}`;
          btn.onclick = () => jumpToCitation(cite);
          parent.append(btn);
        } else {
          parent.append(tok);
        }
      }
      pos = m.index + tok.length;
    }
    if (pos < text.length) parent.append(text.slice(pos));
  }

  function renderRichText(container, text, citations) {
    const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      if (lines.every(l => /^([-*•]|\d+\.)\s+/.test(l))) {
        const ul = make(lines[0].match(/^\d+\./) ? 'ol' : 'ul', 'chat-ul');
        for (const l of lines) {
          const li = make('li');
          renderInline(li, l.replace(/^([-*•]|\d+\.)\s+/, ''), citations);
          ul.append(li);
        }
        container.append(ul);
      } else {
        const p = make('p');
        lines.forEach((l, i) => {
          if (i) p.append(document.createElement('br'));
          renderInline(p, l, citations);
        });
        container.append(p);
      }
    }
  }

  // ---- rendering header scope, series bar, and messages
  function renderScope() {
    const bk = currentSessionBook();
    if (!bk) { scopeEl.textContent = ''; seriesBar.hidden = true; return; }
    const cut = effectiveCutoff();
    const ch = chapterOf(bk, cut);
    const pct = Math.max(1, Math.min(100, Math.round(((cut + 1) / Math.max(1, bk.total || 1)) * 100)));
    scopeEl.textContent = `Spoiler-free through ${ch || `paragraph ${cut + 1}`} (${pct}%)`;

    const info = series.infoFor(bk.id);
    seriesBar.replaceChildren();
    if (info.series) {
      seriesBar.hidden = false;
      const left = make('div', 'chat-ser-info');
      if (info.previous.length) {
        const lbl = make('label', 'chat-prev-toggle');
        const cb = make('input');
        cb.type = 'checkbox';
        cb.checked = includePrevious;
        cb.onchange = () => { includePrevious = cb.checked; renderScope(); };
        const count = info.previous.length;
        lbl.append(cb, ` Include ${count} previous ${count === 1 ? 'book' : 'books'}`);
        left.append(lbl);
        if (includePrevious) {
          left.append(make('span', 'chat-ser-names', info.previous.map(b => b.title).join(' → ')));
        }
      } else {
        left.append(make('span', 'chat-ser-names', `${info.series.name} · Book 1 of ${info.total}`));
      }
      if (info.later.length) {
        left.append(make('span', 'chat-ser-hidden', `${info.later.length} later ${info.later.length === 1 ? 'book' : 'books'} hidden`));
      }
      const editBtn = make('button', 'chat-ser-btn', 'Series');
      editBtn.type = 'button';
      editBtn.onclick = () => series.open(bk.id);
      seriesBar.append(left, editBtn);
    } else if (series.hasMultipleBooks()) {
      seriesBar.hidden = false;
      const note = make('span', 'chat-ser-names', 'Part of a multi-book series?');
      const linkBtn = make('button', 'chat-ser-btn', 'Link series');
      linkBtn.type = 'button';
      linkBtn.onclick = () => series.open(bk.id);
      seriesBar.append(note, linkBtn);
    } else {
      seriesBar.hidden = true;
    }
  }

  function renderMessages() {
    clearBtn.hidden = messages.length === 0;
    clearBtn.textContent = 'Clear';
    logEl.replaceChildren();

    if (!messages.length) {
      const bk = currentSessionBook();
      const info = bk ? series.infoFor(bk.id) : { previous: [], later: [] };
      const empty = make('div', 'chat-empty');
      empty.append(make('p', '', 'Ask about any character, relationship, place, or earlier event. Answers use only what you\'ve read up to your current page—nothing ahead will be spoiled.'));
      if (info.previous?.length) {
        empty.append(make('p', 'small', `Linked series context: also searches ${info.previous.map(b => `“${b.title}”`).join(', ')}.`));
      }
      const starters = [
        'Recap what has happened so far',
        'Who are the main people in this part?',
        'What happened right before this scene?',
        ...(info.previous?.length ? ['How does this connect to the previous book?'] : [])
      ];
      const chips = make('div', 'chat-starters');
      for (const s of starters) {
        const b = make('button', '', s);
        b.type = 'button';
        b.onclick = () => submitQuestion(s);
        chips.append(b);
      }
      empty.append(chips);
      logEl.append(empty);
      return;
    }

    for (const m of messages) {
      const wrap = make('div', `chat-msg ${m.role}${m.error ? ' is-error' : ''}`);
      const bubble = make('div', 'chat-bubble');
      if (m.pending) {
        bubble.classList.add('is-pending');
        const dots = make('span', 'chat-dots');
        dots.setAttribute('aria-hidden', 'true');
        dots.append(make('i'), make('i'), make('i'));
        bubble.append(dots, make('span', 'chat-step', m.step || 'Reading up to your page…'));
      } else if (m.role === 'user') {
        bubble.append(make('p', '', m.text));
      } else {
        renderRichText(bubble, m.text, m.citations);
        if (m.citations?.length) {
          const cites = make('div', 'chat-cites');
          m.citations.forEach((c, idx) => {
            const btn = make('button', 'chat-cite');
            btn.type = 'button';
            const top = make('div', 'chat-cite-top');
            top.append(make('span', 'chat-cite-idx', String(idx + 1)));
            if (c.isPreviousBook) top.append(make('span', 'chat-cite-book', c.bookTitle || 'Previous book'));
            top.append(make('span', 'chat-cite-ch', c.chapter || `Paragraph ${c.p + 1}`));
            top.append(make('span', 'chat-cite-go', 'Go →'));
            btn.append(top);
            if (c.why) btn.append(make('div', 'chat-cite-why', c.why));
            if (c.quote) btn.append(make('q', 'chat-cite-q', c.quote));
            btn.onclick = () => jumpToCitation(c);
            cites.append(btn);
          });
          bubble.append(cites);
        }
        if (m.scope) {
          const prevCount = m.scope.previousBooks?.length || 0;
          const footText = `Through ${m.scope.chapter || `p. ${m.scope.at + 1}`}` +
            (prevCount ? ` + ${prevCount} previous ${prevCount === 1 ? 'book' : 'books'}` : '');
          bubble.append(make('div', 'chat-foot', footText));
        }
      }
      wrap.append(bubble);
      logEl.append(wrap);
    }
    logEl.scrollTop = logEl.scrollHeight;
  }

  function updateComposerState() {
    const busy = !!running, off = !!H?.away;
    sendBtn.textContent = busy ? 'Stop' : 'Ask';
    sendBtn.classList.toggle('main', !busy);
    sendBtn.classList.toggle('warn', busy);
    sendBtn.disabled = !busy && off;
    input.disabled = busy || off;
    input.placeholder = off ? 'Your Mac is offline — reading assistant is off' : 'Ask about anything you\'ve read so far…';
  }

  // ---- persistence per book
  async function loadHistory(bookId) {
    if (!bookId) { messages = []; renderMessages(); return; }
    try {
      const saved = await store.get(chatDoc(bookId));
      messages = Array.isArray(saved?.messages) ? saved.messages.slice(-40) : [];
      if (typeof saved?.includePrevious === 'boolean') includePrevious = saved.includePrevious;
    } catch {
      messages = [];
    }
    if (isOpen) { renderScope(); renderMessages(); }
  }

  function saveHistory(bookId) {
    if (!bookId || !store) return;
    const clean = messages.filter(m => !m.pending && !m.error).slice(-40);
    store.put(chatDoc(bookId), { messages: clean, includePrevious, updatedAt: Date.now() }).catch(() => {});
  }

  // ---- sending a question
  async function submitQuestion(text) {
    const q = String(text ?? input.value).trim();
    if (!q || running) return;
    if (!H) {
      say('The reading assistant requires the Phantastic helper on your Mac.', 'OK', null, 6000);
      return;
    }
    if (H.away) {
      say('Your Mac is offline — reading assistant is off.', 'OK', null, 6000);
      return;
    }
    const bk = currentSessionBook();
    if (!bk) return;
    activeBookId = bk.id;

    input.value = '';
    autosize();

    const history = messages
      .filter(m => !m.pending && !m.error)
      .slice(-8)
      .map(m => ({ role: m.role, text: m.text }));

    messages.push({ role: 'user', text: q, at: Date.now() });
    const pendingMsg = { role: 'assistant', pending: true, step: 'Loading your place in the book…', at: Date.now() };
    messages.push(pendingMsg);
    renderMessages();

    const ctl = new AbortController();
    running = { ctl, bookId: bk.id };
    updateComposerState();

    try {
      const cutoff = effectiveCutoff();
      const res = await H.chat({
        bookId: bk.id,
        at: cutoff,
        question: q,
        history,
        includePrevious
      }, {
        signal: ctl.signal,
        onStep: step => {
          pendingMsg.step = step;
          const el = logEl.querySelector('.chat-step');
          if (el) el.textContent = step;
        }
      });

      const idx = messages.indexOf(pendingMsg);
      const reply = {
        role: 'assistant',
        text: res.answer,
        citations: res.citations || [],
        scope: res.scope || null,
        at: Date.now()
      };
      if (idx >= 0) messages[idx] = reply; else messages.push(reply);
      saveHistory(bk.id);
    } catch (e) {
      const idx = messages.indexOf(pendingMsg);
      if (e?.code === 'cancelled') {
        if (idx >= 0) messages.splice(idx, 1);
      } else {
        const errText = e?.code === 'session_expired'
          ? 'No signed-in AI tool is ready on your Mac. Sign in to Claude, Codex, or Antigravity on your Mac and try again.'
          : e?.code === 'rate_limited'
            ? 'Your AI tool has reached its usage limit right now. Try again shortly.'
            : (e?.message && e.message.length < 180 ? e.message : 'The Mac can\'t be reached right now, or the request could not be completed.');
        const errMsg = { role: 'assistant', text: errText, error: true, at: Date.now() };
        if (idx >= 0) messages[idx] = errMsg; else messages.push(errMsg);
      }
    } finally {
      running = null;
      updateComposerState();
      renderMessages();
      if (isOpen && !narrow.matches) input.focus();
    }
  }

  // ---- panel lifecycle
  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(130, Math.max(40, input.scrollHeight)) + 'px';
  }

  async function open(prefill = '') {
    const B = reading();
    if (!B) return;
    if (H?.away && !messages.length) {
      say('Your Mac is offline — reading assistant is off.', 'OK', null, 6000);
      return;
    }
    if (!jumpReturn || jumpReturn.bookId !== activeBookId) {
      if (activeBookId !== B.book.id) {
        activeBookId = B.book.id;
        await loadHistory(activeBookId);
      }
    }
    isOpen = true;
    panel.hidden = false;
    backdrop.hidden = !narrow.matches;
    document.body.classList.add('chat-open');
    renderScope();
    renderReturnControls();
    renderMessages();
    updateComposerState();
    if (prefill) {
      input.value = prefill;
      autosize();
    }
    requestAnimationFrame(() => {
      logEl.scrollTop = logEl.scrollHeight;
      if (!running) input.focus();
    });
  }

  function close({ keepReturn = true } = {}) {
    isOpen = false;
    panel.hidden = true;
    backdrop.hidden = true;
    document.body.classList.remove('chat-open');
    if (!keepReturn) {
      jumpReturn = null;
      clearHighlight();
    }
    renderReturnControls();
  }

  function toggle() { isOpen ? close() : open(); }

  async function onBookOpen(bookId, { peek = false } = {}) {
    if (peek && jumpReturn && activeBookId === jumpReturn.bookId) {
      // Cross-book citation peek: preserve origin chat session & return bar
      renderReturnControls();
      renderScope();
      return;
    }
    // Normal book open: reset return bar & load that book's chat history
    running?.ctl.abort();
    running = null;
    jumpReturn = null;
    clearHighlight();
    renderReturnControls();
    activeBookId = bookId || '';
    await loadHistory(activeBookId);
    if (isOpen) { renderScope(); renderMessages(); updateComposerState(); }
  }

  function onLeave() {
    running?.ctl.abort();
    running = null;
    close({ keepReturn: false });
    activeBookId = '';
    messages = [];
  }

  function onPositionChanged() {
    if (isOpen) renderScope();
  }

  function onSeriesChanged() {
    if (isOpen) { renderScope(); if (!messages.length) renderMessages(); }
  }

  function onReachChanged(online) {
    if (!online) {
      running?.ctl.abort();
      running = null;
      if (isOpen && !messages.length) { close({ keepReturn: true }); return; }
    }
    if (isOpen) updateComposerState();
  }

  // ---- events
  form.onsubmit = e => {
    e.preventDefault();
    if (running) { running.ctl.abort(); return; }
    submitQuestion();
  };
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!running) submitQuestion();
    }
  });
  closeBtn.onclick = () => close();
  backdrop.onclick = () => close();
  clearBtn.onclick = () => {
    if (clearBtn.textContent === 'Clear') { clearBtn.textContent = 'Clear chat?'; return; }
    running?.ctl.abort();
    messages = [];
    saveHistory(activeBookId);
    renderMessages();
  };
  narrow.addEventListener('change', () => { if (isOpen) backdrop.hidden = !narrow.matches; });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && isOpen && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      close();
    }
  });

  return {
    open,
    close,
    toggle,
    isOpen: () => isOpen,
    onBookOpen,
    onLeave,
    onPositionChanged,
    onSeriesChanged,
    onReachChanged,
    goBack
  };
};
