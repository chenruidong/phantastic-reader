// How a book is divided up, and what a drawing may know. Used by the reader and by the helper on the Mac.
const Plan = (() => {
  const words = s => String(s ?? '').replace(/[\uE000\uE001]/g, '');
  const plain = (blocks, i, j) => blocks.slice(i, j).filter(b => b.length > 1).map(b => words(b.slice(1))).join('\n');
  // The words a picture is of. A scene covers whole paragraphs, p to q, unless the reader selected words inside them:
  // pick is then [where they start in paragraph p, where they end in paragraph q].
  const pieces = (blocks, s) => { const first = words(blocks[s.p].slice(1)), last = words(blocks[s.q].slice(1)), [a, z] = s.pick; return s.p === s.q ? [first.slice(0, a), first.slice(a, z), first.slice(z)] : [first.slice(0, a), [first.slice(a), plain(blocks, s.p + 1, s.q), last.slice(0, z)].filter(Boolean).join('\n'), last.slice(z)]; };
  const text = (blocks, s) => s.pick ? pieces(blocks, s)[1].trim() : plain(blocks, s.p, s.q + 1);
  const fits = (blocks, s) => { const [a, z] = Array.isArray(s.pick) && s.pick.length === 2 ? s.pick : [], long = i => words(blocks[i].slice(1)).length; return Number.isInteger(a) && Number.isInteger(z) && a >= 0 && z > 0 && a < long(s.p) && z <= long(s.q) && (s.p < s.q || a < z) && !!text(blocks, s); };
  const key = s => `s${s.p}-${s.q}` + (s.pick ? '_' + s.pick.join('-') : '');
  // Stretches of about 11,000 characters that never cross a chapter.
  function parts(book, blocks) {
    const starts = new Set(book.chapters.map(c => c.at)), out = []; let a = 0, n = 0;
    for (let i = 0; i < blocks.length; i++) { if (i > a && (starts.has(i) || n + blocks[i].length > 11000)) { out.push([a, i]); a = i; n = 0; } n += blocks[i].length; }
    out.push([a, blocks.length]); return out;
  }
  function opening(book, blocks) { const from = book.chapters.find(c => /\b(chapter|book|part|i|1|one)\b/i.test(c.title))?.at ?? 0; let t = ''; for (let i = from; i < blocks.length && t.length < 5000; i++) t += words(blocks[i].slice(1)) + '\n'; return t; }
  // Never kept in notes, sent to a painter or drawn. Notes made before this rule are filtered here as well.
  const BODY = /\b(naked(?! (eye|flame|light|bulb))|nude|nudes|nudity|unclothed|unclad|shirtless|undress(ed|es|ing)?|disrobed?|topless|bare[- ]?(breasted|bottomed|chested|skinned|bodied)|crotch|groin|nothing on(?! (the|a|an|his|her|their|its|it|top|but|this|that|either)\b)|having sex|in (his|her|their) underwear|breasts|nipples?|genital\w*|genitals|penis|vagina\w*|pubic|buttocks|erotic\w*|sexual\w*|sensual\w*|seductive\w*|orgasm\w*|lingerie|(no|without|not wearing( any)?|wearing no(thing)?)( any)? (clothes|clothing))\b/i, private_ = t => BODY.test(String(t ?? ''));
  // Books that get no pictures at all, by words in the title or by library id. They are listed in private.js, which Git ignores.
  const { titles = [], ids = [] } = (typeof READER_PRIVATE === 'undefined' ? {} : READER_PRIVATE).noPictures || {};
  const OFF = titles.length ? new RegExp(`\\b(${titles.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i') : /(?!)/, off = book => OFF.test(book?.title || '') || ids.includes(book?.id);
  // Too many notes for one picture: the first three about each name stay, since they say what it is, and the rest are the newest.
  const chosen = (looks, most = 32) => {
    if (looks.length <= most) return looks; const n = {}, first = looks.filter(l => { const k = l.name.toLowerCase(); return (n[k] = (n[k] || 0) + 1) <= 3; }).slice(0, most - 12), keep = new Set(first);
    for (let i = looks.length - 1; i >= 0 && keep.size < most; i--) keep.add(looks[i]); return looks.filter(l => keep.has(l));
  };
  // What is said of several things alike ("Barns") also holds for one of them ("Barn", "Barn 2"). Not for people: Peters is not Peter.
  const group = (many, one) => { many = many.toLowerCase().replace(/^the /, ''); one = one.toLowerCase().replace(/^the /, ''); return many.length > 4 && /[^s]s$/.test(many) && one.replace(/ (\d+|[a-z]|[ivx]+)$/, '') === many.slice(0, -1); };
  const same = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); return a === b || (a.length > 3 && b.length > 3 && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `))); };
  const SEEN = /\b(hair|eyes?|face|beard|tall|short|thin|stout|fat|pale|dark|fair|young|old|dress|coat|hat|cloak|wore|wearing|dressed|colou?r|red|blue|green|black|white|grey|gray|brown|yellow|golden|stone|brick|wooden|roof|window|garden|narrow|wide|huge|small|figure|shoulders)\b/i;
  // A collection of unrelated stories: each one has its own people, places, period and colours.
  const story = (book, mem, i) => mem.separate ? book.chapters.findLast(c => c.at <= i)?.at ?? 0 : 0;
  function within(book, mem, i) { if (!mem.separate) return book; const g = mem.stories?.[story(book, mem, i)]; return { ...book, guide: { world: g?.world || '', palette: g?.palette || [] } }; }
  // Even after the whole book has been scanned, a drawing is told only what the book has said by the end of its passage.
  function context({ book, blocks, mem }, s) {
    const passage = text(blocks, s), low = plain(blocks, s.p, s.q + 1).toLowerCase(); const from = story(book, mem, s.p); let k = s.p, n = 0; while (k > from && n < 2500 && k > s.p - 14) n += blocks[--k].length;
    const names = new Set(s.who || []); for (const l of mem.looks) if (l.at >= from && l.at <= s.q && low.includes(l.name.toLowerCase())) names.add(l.name);
    const stem = n => n.toLowerCase().replace(/^(the|a|an) /, '').replace(/s$/, ''); for (const [x, d] of Object.entries(mem.designs)) if (d.at >= from && d.at <= s.q && stem(x).length > 3 && low.includes(stem(x))) names.add(x);      // suits, vehicles and other things whose colours were settled earlier
    const who = [...names].filter(w => !book.placesOnly || isPlace(mem, w)), hit = x => who.some(w => same(w, x)), covers = l => l.kind && l.kind !== 'person' && who.some(w => group(l.name, w)), looks = chosen(mem.looks.filter(l => l.at >= from && l.at <= s.q && (hit(l.name) || covers(l)) && !private_(l.look))), mentions = [];
    for (const w of who.filter(w => !looks.some(l => same(l.name, w)))) {
      const key = w.replace(/^(the|a|an|mr|mrs|miss|dr|sir|lady)\.? /i, ''); let c = 0;
      for (let i = from; i < k && c < 3; i++) if (blocks[i].includes(key)) for (const line of words(blocks[i].slice(1)).split(/(?<=[.!?])\s+/)) if (c < 3 && line.includes(key) && SEEN.test(line) && !private_(line)) { mentions.push(line.slice(0, 300)); c++; }
    }
    const designs = Object.entries(mem.designs).filter(([x, d]) => hit(x) && d.at >= from && d.at <= s.q && !private_(d.note)).map(([name, d]) => ({ name, note: d.note }));
    const before = plain(blocks, k, s.p); if (!s.pick) return { book: within(book, mem, s.p), passage, whole: passage, said: passage, before, looks, designs, mentions, who, sketches: [] };
    // Words selected inside a paragraph: the rest of it only tells who and what they are about.
    const [head, , tail] = pieces(blocks, s), rest = [head.trim(), '[the selected words stand here]', tail.trim()].filter(Boolean).join('\n');
    return { book: within(book, mem, s.p), passage, whole: plain(blocks, s.p, s.q + 1), before: [before, head.trim()].filter(Boolean).join('\n'), after: tail.trim(), picked: true, said: `${passage}\n"""\n\nTHE REST OF THE PARAGRAPH, only to tell who, what and where those words are about. What stands only here need not be in the picture, and is no fault if it is.\n"""\n${rest}`, looks, designs, mentions, who, sketches: [] };
  }
  function learn(mem, s, designs, person) { for (const [k, note] of Object.entries(designs || {})) if (!mem.designs[k] || mem.designs[k].at > s.q) mem.designs[k] = { note, at: s.q, ...(person ? { person } : {}) }; }
  const PLACE = /\b(house|home|hall|room|kitchen|parlou?r|study|library|chamber|cellar|tunnel|inn|castle|tower|church|abbey|school|shop|street|road|lane|village|town|city|garden|orchard|park|wood|woods|forest|field|meadow|hill|mountain|valley|river|lake|sea|island|beach|bank|bridge|ship|boat|station|cave|farm|cottage|manor|palace|end|place|court|yard)\b/i;
  const isPlace = (mem, name) => { const l = mem.looks.filter(l => l.kind && l.name.toLowerCase() === name.toLowerCase()); return l.length ? l.filter(l => l.kind === 'place').length * 2 > l.length : PLACE.test(name); };
  // 2: the same name, give or take an article. 1: one name inside the other, such as Barn and Barn interior.
  const bare = n => n.toLowerCase().replace(/^(the|a|an) /, '').replace(/[^\p{L}\p{N} ]/gu, '').trim(), samePlace = (a, b) => { a = bare(a); b = bare(b); return a === b ? 2 : Math.min(a.length, b.length) > 2 && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)) ? 1 : 0; };
  const isThing = (mem, name) => { const l = mem.looks.filter(l => l.kind && l.name.toLowerCase() === name.toLowerCase()); return l.length > 0 && l.every(l => l.kind === 'object'); };
  // People who turn up in several scenes and have a described look: worth a reference picture of their own. A place
  // is seen from many sides and is often described late, so it takes after its latest picture instead.
  function recurring(mem, scenes) {
    const n = {}; for (const s of scenes) for (const w of s.who || []) { const k = Object.keys(n).find(x => same(x, w)) || w; n[k] = (n[k] || 0) + 1; }
    return Object.entries(n).filter(([w, c]) => c >= 3 && !isPlace(mem, w) && !isThing(mem, w) && (mem.looks.some(l => same(l.name, w)) || Object.entries(mem.designs || {}).some(([k, d]) => d.person && same(k, w)))).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([w]) => w);
  }
  // What a picture is called in a list. One the reader asked for has no title of its own.
  function title(blocks, s) {
    if (s.title && !/^(this|these) (paragraph|passage|part|selection)s?$/i.test(s.title)) return s.title; if (s.caption) return s.caption.length > 90 ? s.caption.slice(0, 88).replace(/\s+\S*$/, '') + '…' : s.caption;
    const w = text(blocks, s).split(/\s+/); return '“' + w.slice(0, 9).join(' ') + (w.length > 9 ? '…”' : '”');
  }
  return { OFF, off, private: private_, words, plain, text, fits, key, title, parts, opening, same, context, learn, recurring, isPlace, isThing, samePlace, story, within };
})();
