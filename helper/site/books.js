// Opens EPUB, PDF, text and web-page files and turns each into one list of blocks plus chapter starts.
// A block is a string whose first character is its kind: p paragraph, h heading, q quotation or verse, b break.
// Italics are kept between the private characters \uE000 and \uE001.
const Books = (() => {
  const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/';
  const libs = {};
  const load = src => libs[src] ??= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = src; s.onload = ok;
    s.onerror = () => { delete libs[src]; no(fail('A part of the reader could not be downloaded. Check the connection and try again.')); };
    document.head.append(s);
  });
  const fail = m => Object.assign(new Error(m), { friendly: true });
  const LOCKED = 'This file is copy-protected, so it can\'t be opened here. You can still get pictures for it: read it in its own app and use "Draw from a page".';
  const HEAD = /^(chapter|part|book|prologue|epilogue|introduction|preface|letter|act|canto|stave)\b[\s.:\-–—]*([ivxlcdm\d]+\b|the\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen|twenty|$)/i;
  const tidy = s => s.replace(/\s+/g, ' ').replace(/ ?\uE000 ?\uE001/g, '').trim();

  async function open(file, progress = () => {}) {
    const name = file.name || 'Book', ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    if (/^(azw\d?|kfx|mobi|prc|kpf|kcr|azk)$/.test(ext)) throw fail('Kindle files can\'t be opened here. Read it in the Kindle app and use "Draw from a page". If Amazon offers this title as an EPUB or PDF download, that file will work.');
    if (ext === 'ibooks' || ext === 'acsm') throw fail(LOCKED);
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer()), sig = String.fromCharCode(...head);
    let b;
    if (sig === '%PDF-') b = await pdf(file, progress);
    else if (sig.startsWith('PK')) b = await epub(file, progress);
    else if (/^(txt|text|md|html?|xhtml)$/.test(ext) || /^text\//.test(file.type)) b = text(await file.text(), /html?$/.test(ext) || file.type === 'text/html');
    else throw fail('That kind of file can\'t be opened here. EPUB, PDF, plain text and web-page files work.');
    b.title = tidy(b.title || '') || name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' '); b.author = tidy(b.author || '');
    return settle(b);
  }

  // Merge chapter starts that hold almost no text (contents lists, title pages) and check something was found.
  function settle(b) {
    if (b.blocks.reduce((n, s) => n + s.length, 0) < 200) throw fail('No readable text was found in this file.');
    const ch = b.chapters.filter(c => c.at < b.blocks.length).sort((x, y) => x.at - y.at), keep = [];
    for (let i = 0; i < ch.length; i++) {
      const end = ch[i + 1]?.at ?? b.blocks.length; let n = 0;
      for (let k = ch[i].at; k < end && n < 500; k++) if (b.blocks[k][0] !== 'h') n += b.blocks[k].length;
      if (n >= 500 || (n > 0 && i === ch.length - 1 && keep.length)) {
        const t = tidy(ch[i].title), sub = b.blocks[ch[i].at + 1];   // "Chapter II" followed by its name
        keep.push({ title: (t.length < 16 && sub?.[0] === 'h' && !t.includes(sub.slice(1)) && b.blocks[ch[i].at][0] === 'h' ? `${t.replace(/\.$/, '')}. ${sub.slice(1)}` : t).slice(0, 90) || 'Untitled', at: ch[i].at });
      }
    }
    if (!keep.length || keep[0].at > 0) {
      if (keep.length && keep[0].at < 4) keep[0].at = 0; else keep.unshift({ title: keep.length ? 'Opening pages' : b.title, at: 0 });
    }
    return { title: b.title, author: b.author, blocks: b.blocks, chapters: keep, ...(b.seriesName ? { seriesName: b.seriesName } : {}), ...(b.seriesIndex != null ? { seriesIndex: b.seriesIndex } : {}) };
  }

  // ---- web-page markup (used by EPUB too)
  const BLOCK = /^(p|div|section|article|main|body|h[1-6]|blockquote|li|ul|ol|dl|dt|dd|pre|table|tr|figure|figcaption|header|footer|aside|hr|center|nav|td|th)$/;
  function walk(root, blocks, ids) {
    let run = '', kind = 'p';
    const flush = () => { const s = tidy(run); run = ''; if (s) blocks.push(kind + s); };
    const go = (n, k, it) => {
      if (n.nodeType === 3) { run += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      const t = n.localName.toLowerCase();
      if (/^(script|style|head|title|svg|math|img|nav)$/.test(t)) return;
      const isB = BLOCK.test(t);
      if (isB) flush();
      for (const id of [n.id, t === 'a' ? n.getAttribute('name') : '']) if (id && ids) ids[id] ??= blocks.length;
      if (t === 'hr') { blocks.push('b'); return; }
      if (t === 'br') { run += k === 'q' ? '' : ' '; if (k === 'q') { kind = 'q'; flush(); } return; }
      const k2 = /^h[1-6]$/.test(t) ? 'h' : t === 'blockquote' || t === 'pre' ? 'q' : k, em = /^(i|em|cite)$/.test(t) && !it;
      if (em) run += '\uE000';
      if (isB) kind = k2;
      for (const c of n.childNodes) { if (isB) kind = k2; go(c, k2, it || em); }
      if (em) run += '\uE001';
      if (isB) { kind = k2; flush(); kind = k; }
    };
    go(root, 'p', false); flush();
  }

  async function epub(file, progress) {
    await load(CDN + 'jszip/3.10.1/jszip.min.js');
    let zip; try { zip = await JSZip.loadAsync(file); } catch { throw fail('This EPUB file is damaged and could not be opened.'); }
    const read = async p => { const f = zip.file(p) || zip.file(decodeURIComponent(p)); return f ? f.async('string') : null; };
    const xml = s => new DOMParser().parseFromString(s, 'application/xml'), all = (d, n) => [...d.getElementsByTagNameNS('*', n)];
    const enc = await read('META-INF/encryption.xml');
    if (zip.file('META-INF/sinf.xml') || zip.file('META-INF/rights.xml') || zip.file('META-INF/license.lcpl')) throw fail(LOCKED);
    if (enc && all(xml(enc), 'EncryptedData').some(e => !/obfuscation|idpf\.org\/2008\/embedding|pdf\/enc#RC/i.test(all(e, 'EncryptionMethod')[0]?.getAttribute('Algorithm') || ''))) throw fail(LOCKED);
    const con = await read('META-INF/container.xml'); if (!con) throw fail('This doesn\'t look like an EPUB book.');
    const opfPath = all(xml(con), 'rootfile')[0]?.getAttribute('full-path'), opfText = opfPath && await read(opfPath); if (!opfText) throw fail('This EPUB is missing its contents list.');
    const opf = xml(opfText), dir = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
    const join = (base, rel) => { const out = []; for (const s of (dir(base) + rel).split('/')) s === '..' ? out.pop() : s && s !== '.' && out.push(s); return out.join('/'); };
    const items = {}; for (const i of all(opf, 'item')) items[i.getAttribute('id')] = { path: join(opfPath, decodeURIComponent(i.getAttribute('href') || '')), type: i.getAttribute('media-type'), props: i.getAttribute('properties') || '' };
    const spine = all(opf, 'itemref').filter(r => r.getAttribute('linear') !== 'no').map(r => items[r.getAttribute('idref')]).filter(Boolean);
    const blocks = [], where = {}, heads = [];
    for (let i = 0; i < spine.length; i++) {
      progress((i + 1) / spine.length); const s = await read(spine[i].path); if (s == null || /\bnav\b/.test(spine[i].props)) continue;
      const doc = new DOMParser().parseFromString(s.replace(/<\?xml[^>]*\?>/, '').replace(/<(title|a|p|i|em|b|span|div|script|style)\b([^>]*)\/>/gi, '<$1$2></$1>'), 'text/html'), ids = {};
      where[spine[i].path] = { at: blocks.length, ids }; walk(doc.body, blocks, ids);
    }
    // chapters from the book's own contents list, else from headings
    const toc = [], add = (base, href, title) => {
      const [p, id] = href.split('#'), w = where[join(base, decodeURIComponent(p))]; if (w) toc.push({ title, at: (id && w.ids[decodeURIComponent(id)]) ?? w.at });
    };
    const nav = Object.values(items).find(i => /\bnav\b/.test(i.props)), ncx = Object.values(items).find(i => i.type === 'application/x-dtbncx+xml');
    if (nav) { const d = new DOMParser().parseFromString(await read(nav.path) || '', 'text/html'); const n = [...d.querySelectorAll('nav')].find(x => /toc/.test(x.getAttribute('epub:type') || '')) || d.querySelector('nav'); n?.querySelectorAll('a[href]').forEach(a => add(nav.path, a.getAttribute('href'), a.textContent)); }
    if (!toc.length && ncx) for (const p of all(xml(await read(ncx.path) || '<x/>'), 'navPoint')) { const h = all(p, 'content')[0]?.getAttribute('src'); if (h) add(ncx.path, h, all(p, 'text')[0]?.textContent || ''); }
    if (toc.length < 2) blocks.forEach((b, i) => b[0] === 'h' && heads.push({ title: b.slice(1), at: i }));
    const seen = new Set(), chapters = (toc.length < 2 ? heads : toc).filter(c => !seen.has(c.at) && seen.add(c.at));
    // Optional EPUB 2 (Calibre) / EPUB 3 (belongs-to-collection) series metadata hints
    const metas = all(opf, 'meta');
    let seriesName = '', seriesIndex = null;
    const calSeries = metas.find(m => m.getAttribute('name') === 'calibre:series')?.getAttribute('content');
    const calIdx = metas.find(m => m.getAttribute('name') === 'calibre:series_index')?.getAttribute('content');
    if (calSeries) { seriesName = tidy(calSeries); if (calIdx != null && Number.isFinite(+calIdx)) seriesIndex = +calIdx; }
    if (!seriesName) {
      const col = metas.find(m => m.getAttribute('property') === 'belongs-to-collection');
      if (col) {
        seriesName = tidy(col.textContent || '');
        const cid = col.getAttribute('id');
        const pos = cid && metas.find(m => m.getAttribute('refines') === '#' + cid && m.getAttribute('property') === 'group-position')?.textContent;
        if (pos != null && Number.isFinite(+pos.trim())) seriesIndex = +pos.trim();
      }
    }
    return { title: all(opf, 'title')[0]?.textContent, author: all(opf, 'creator').map(e => e.textContent).join(', '), ...(seriesName ? { seriesName } : {}), ...(seriesIndex != null ? { seriesIndex } : {}), blocks: strip(blocks, chapters), chapters };
  }

  // Drop Project Gutenberg's licence text, which is not part of the book.
  function strip(blocks, chapters) {
    const a = blocks.findIndex(b => /\*\*\* ?START OF TH(E|IS) PROJECT GUTENBERG/i.test(b)), z = blocks.findIndex(b => /\*\*\* ?END OF TH(E|IS) PROJECT GUTENBERG|^.End of (the )?Project Gutenberg/i.test(b));
    const from = a >= 0 && a < 60 ? a + 1 : 0, to = z > from ? z : blocks.length;
    for (const c of chapters) c.at = c.at < from ? from : c.at; 
    for (let i = chapters.length - 1; i >= 0; i--) { if (chapters[i].at >= to) chapters.splice(i, 1); else chapters[i].at -= from; }
    return blocks.slice(from, to);
  }

  function text(s, html) {
    if (html) {
      const d = new DOMParser().parseFromString(s, 'text/html'), blocks = []; walk(d.body, blocks);
      const chapters = blocks.flatMap((b, i) => b[0] === 'h' ? [{ title: b.slice(1), at: i }] : []); return { title: d.title, blocks: strip(blocks, chapters), chapters };
    }
    const blocks = [], chapters = [], paras = s.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/);
    let title = '', author = '';
    for (const raw of paras) {
      title ||= raw.match(/^Title: *(.+)/m)?.[1] || ''; author ||= raw.match(/^Author: *(.+)/m)?.[1] || '';
      const lines = raw.split('\n').filter(l => l.trim()); if (!lines.length) continue;
      const one = tidy(lines.join(' ')).replace(/(^|[\s("'“‘—-])_([^_]+)_/g, '$1\uE000$2\uE001');
      if (/^[*\s·•—-]{3,}$/.test(one)) { blocks.push('b'); continue; }
      const bare = one.replace(/[\uE000\uE001]/g, '');
      if (lines.length <= 3 && bare.length < 90 && (HEAD.test(bare) || /^([IVXLC]+|\d{1,2})(\.( [A-Z“"'].{0,70})?)?$/.test(bare))) { chapters.push({ title: bare, at: blocks.length }); blocks.push('h' + bare); continue; }
      if (lines.length > 1 && lines.every(l => /^\s{3,}/.test(l))) { for (const l of lines) blocks.push('q' + tidy(l)); continue; }
      blocks.push((bare.length < 60 && bare === bare.toUpperCase() && /[A-Z]{3}/.test(bare) ? 'h' : 'p') + one);
    }
    const found = chapters.length;
    if (!found) blocks.forEach((b, i) => b[0] === 'h' && chapters.push({ title: b.slice(1), at: i }));
    return { title, author, blocks: strip(blocks, chapters), chapters };
  }

  async function pdf(file, progress) {
    const v = CDN + 'pdf.js/3.11.174/';
    await load(v + 'pdf.min.js'); await load(v + 'pdf.worker.min.js');   // the second script lets it run without a separate worker
    pdfjsLib.GlobalWorkerOptions.workerSrc = v + 'pdf.worker.min.js';
    let doc; try { doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, cMapUrl: undefined }).promise; }
    catch (e) { throw fail(e?.name === 'PasswordException' ? 'This PDF is locked with a password, so it can\'t be opened here.' : 'This PDF is damaged and could not be opened.'); }
    const pages = [], med = a => { a = [...a].sort((x, y) => x - y); return a[a.length >> 1] || 0; };
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), c = await page.getTextContent(), lines = []; let L = null;
      for (const it of c.items) {
        if (!it.str) { if (it.hasEOL) L = null; continue; }
        const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
        if (Math.abs(it.transform[1]) > .1 * h) continue;                 // sideways text
        if (L && Math.abs(L.y - y) < h * .5 && x > L.x - 1) { if (x - L.end > h * .18 && !/\s$/.test(L.s) && !/^\s/.test(it.str)) L.s += ' '; L.s += it.str; L.end = Math.max(L.end, x + it.width); if (it.str.trim().length > 2) L.h = Math.max(L.h, h); }
        else if (it.str.trim()) { L = { x, y, h, end: x + it.width, s: it.str }; lines.push(L); }
        if (it.hasEOL) L = null;
      }
      pages.push(lines); page.cleanup(); progress(n / doc.numPages);
      if (n % 8 === 0) await new Promise(r => setTimeout(r));
    }
    const chars = pages.reduce((n, p) => n + p.reduce((m, l) => m + l.s.length, 0), 0);
    if (chars < doc.numPages * 40) throw fail('This PDF is made of scanned pictures, with no text inside to read. You can still use "Draw from a page" with a screenshot of any page.');
    // running heads, feet and page numbers: the same words at the edge of many pages
    const key = l => l.s.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase(), count = {};
    const ends = p => new Set([...p].sort((a, b) => b.y - a.y).filter((l, i, a) => i < 2 || i >= a.length - 2));   // by height on the page: files often list the heading last
    for (const p of pages) for (const k of new Set([...ends(p)].map(key))) count[k] = (count[k] || 0) + 1;
    const edge = l => l.edge && EDGE(l), EDGE = l => /^[\s#ivxlc.\-–—|]*$/.test(key(l)) || count[key(l)] >= Math.max(3, pages.length * .12);
    for (const p of pages) for (const l of ends(p)) l.edge = true;
    const body = med(pages.flat().filter(l => l.s.length > 25).map(l => Math.round(l.h * 2) / 2)) || 10;
    const blocks = [], starts = []; let cur = '', kind = 'p', last = null;
    const flush = () => { const s = tidy(cur); if (s) blocks.push(kind + s); cur = ''; };
    pages.forEach(p => {
      p = p.filter(l => !edge(l));
      const long = p.filter(l => l.s.length > 25), left = med(long.map(l => l.x)), right = Math.max(...long.map(l => l.end), 0), gap = med(p.slice(1).map((l, i) => p[i].y - l.y).filter(g => g > 0));
      let first = true; starts.push(blocks.length + (cur ? 1 : 0));
      for (const l of p) {
        const big = l.h > body * 1.22 && l.s.trim().length < 120, k = big || (HEAD.test(l.s.trim()) && l.s.trim().length < 60 && /^[A-Z]/.test(l.s.trim())) ? 'h' : 'p';
        const indent = l.x > left + l.h * .7, ended = last && /[.!?:"”’'»)]\s*$/.test(last.s), short = last && last.end < last.right - (last.right - last.left) * .12;
        const jump = !first && last.y - l.y > gap * 1.45;
        if (cur && (k !== kind || jump || (k === 'p' && ((indent && !(last.indent && !ended)) || (ended && short))))) flush();
        if (!cur) kind = k;
        cur = /[a-zà-ÿ][-\u2010\u00ad]$/.test(cur) && /^\s*[a-zà-ÿ]/.test(l.s) ? cur.slice(0, -1) + l.s.trimStart() : cur + (cur ? ' ' : '') + l.s;
        last = { ...l, left, right, indent }; first = false;
      }
    });
    flush();
    const chapters = [], flat = async (o, d) => { for (const i of o || []) { try { const t = typeof i.dest === 'string' ? await doc.getDestination(i.dest) : i.dest; if (t?.[0]) { const n = typeof t[0] === 'object' ? await doc.getPageIndex(t[0]) : t[0], from = starts[n] ?? 0, want = i.title.toLowerCase().replace(/\W+/g, ''); let at = from; for (let k = from; k < Math.min(from + 12, starts[n + 1] ?? blocks.length); k++) if (blocks[k][0] === 'h' && want.includes(blocks[k].slice(1).toLowerCase().replace(/\W+/g, '').slice(0, 12))) { at = k; break; } chapters.push({ title: i.title, at }); } } catch {} if (d < 1) await flat(i.items, d + 1); } };
    await flat(await doc.getOutline().catch(() => null), 0);
    if (chapters.length < 2) { chapters.length = 0; blocks.forEach((b, i) => { if (b[0] === 'h' && b.length < 90 && blocks[i - 1]?.[0] !== 'h') { let t = b.slice(1); if (blocks[i + 1]?.[0] === 'h' && t.length < 16) t += '. ' + blocks[i + 1].slice(1); chapters.push({ title: t, at: i }); } }); }
    if (chapters.length < 2 && pages.length > 20) { chapters.length = 0; for (let n = 0; n < pages.length; n += 15) chapters.push({ title: `Pages ${n + 1} to ${Math.min(n + 15, pages.length)}`, at: starts[n] }); }
    const seen = new Set(), info = (await doc.getMetadata().catch(() => null))?.info || {}, count2 = pages.length;
    doc.destroy();
    const t = /\.(docx?|indd|qxd|pdf|tex|html?)$|^(untitled|microsoft word)/i.test(info.Title || '') ? '' : info.Title;
    return { title: t, author: info.Author, blocks: strip(blocks, chapters), chapters: chapters.filter(c => !seen.has(c.at) && seen.add(c.at)), pages: count2 };
  }
  return { open, text: s => settle({ title: 'Pasted text', author: '', ...text(s) }) };
})();
