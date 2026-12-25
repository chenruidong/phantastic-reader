// A picture with a few faint numbers on it. Nothing else is shown until a number is tapped: then a small note says what
// that thing is, and its words are lit in the book's text. A tap anywhere puts the note away.
const Clear = (() => {
  const html = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  // The phrase is lit in the book's own text without touching it. Browsers that cannot do this still have the note.
  const flat = t => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').toLowerCase();
  function range(paragraphs, phrase) {
    let text = ''; const at = [];
    for (const p of paragraphs) { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let n; n = w.nextNode();) for (let i = 0; i < n.data.length; i++) { const c = /\s/.test(n.data[i]) ? ' ' : n.data[i]; if (c === ' ' && text.endsWith(' ')) continue; text += c; at.push([n, i]); } if (!text.endsWith(' ')) { text += ' '; at.push(at.at(-1)); } }
    const want = flat(phrase).replace(/\s+/g, ' ').trim(), i = flat(text).indexOf(want); if (i < 0 || !want) return null;
    const r = document.createRange(), [a, x] = at[i], [b, y] = at[i + want.length - 1]; r.setStart(a, x); r.setEnd(b, y + 1); return r;
  }
  const unlight = () => globalThis.CSS?.highlights?.delete('part');
  function light(paragraphs, phrase) { unlight(); const r = phrase && globalThis.CSS?.highlights && range(paragraphs, phrase); if (r) CSS.highlights.set('part', new Highlight(r)); }

  let close = null;                                // puts away the one note that is open, if any
  addEventListener('click', e => { if (!close || e.target.closest?.('.dot')) return; const f = close; f(); if (!e.target.closest?.('button, a, input, select, summary, label')) e.stopPropagation(); }, true);   // a tap on the page only closes the note; a tap on a button also does its work
  addEventListener('keydown', e => { if (e.key === 'Escape') close?.(); });

  // parts: { label, note, phrase, at: [x, y] in thousandths of the picture's width and height }
  // o: text() gives the passage's paragraphs on the page
  function labelled(img, parts, o = {}) {
    const box = html('div', 'labelled'), stage = html('div', 'stage'), tip = html('div', 'tip'); tip.hidden = true; tip.setAttribute('role', 'status'); stage.append(img, tip); box.append(stage); let spots = [];
    const pins = parts.map((p, i) => { const b = html('button', 'dot', String(i + 1)); b.setAttribute('aria-label', `${i + 1}, ${p.label}`); b.setAttribute('aria-expanded', false); b.onclick = () => pick(i); stage.append(b); return b; });
    // numbers that would touch on a small screen are eased apart
    const place = () => {
      const w = stage.clientWidth, h = stage.clientHeight, gap = 34; if (!w || !h) return; const q = parts.map(p => [p.at[0] * w / 1000, p.at[1] * h / 1000]);
      for (let t = 0; t < 12; t++) { q.forEach((a, i) => q.slice(i + 1).forEach(b => { const x = b[0] - a[0], y = b[1] - a[1], d = Math.hypot(x, y) || 1, m = (gap - d) / 2; if (m > 0) { a[0] -= x / d * m; a[1] -= y / d * m; b[0] += x / d * m; b[1] += y / d * m; } })); q.forEach(a => { a[0] = Math.min(w - 16, Math.max(16, a[0])); a[1] = Math.min(h - 16, Math.max(16, a[1])); }); }
      spots = q; pins.forEach((b, i) => { b.style.left = q[i][0] + 'px'; b.style.top = q[i][1] + 'px'; }); if (close && !tip.hidden) close();
    };
    if (parts.length) new ResizeObserver(place).observe(stage);
    const shut = () => { close = null; tip.hidden = true; pins.forEach(b => { b.classList.remove('on'); b.setAttribute('aria-expanded', false); }); unlight(); };
    function pick(i) {
      const same = pins[i].classList.contains('on'); close?.(); if (same) return; close = shut; pins[i].classList.add('on'); pins[i].setAttribute('aria-expanded', true);
      const p = parts[i], [x, y] = spots[i] || [0, 0], w = stage.clientWidth, h = stage.clientHeight; tip.replaceChildren(html('b', '', p.label)); if (p.note) tip.append(html('span', '', p.note)); tip.hidden = false;
      tip.style.left = Math.max(6, Math.min(w - tip.offsetWidth - 6, x - tip.offsetWidth / 2)) + 'px'; tip.style.top = y > h / 2 ? 'auto' : y + 20 + 'px'; tip.style.bottom = y > h / 2 ? h - y + 20 + 'px' : 'auto'; light(o.text?.() || [], p.phrase);
    }
    return box;
  }
  return { labelled, unlight, range };
})();
