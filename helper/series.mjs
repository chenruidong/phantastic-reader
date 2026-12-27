// Multi-part book series detection, linking, and user-override persistence.
// Auto-detection combines EPUB metadata, deterministic English/CJK title+author heuristics,
// and an optional cached LLM pass over titles and authors only (never book text).
// User overrides (custom groups, reordered books, and explicitly unlinked books) are preserved.
import { randomUUID } from 'node:crypto';
import { parse } from './work.mjs';

const ROOT = 'data/users/me/';
const SERIES_DOC = ROOT + 'settings/mem/series';

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
const EN_NUM = {
  one: 1, first: 1, two: 2, second: 2, three: 3, third: 3, four: 4, fourth: 4,
  five: 5, fifth: 5, six: 6, sixth: 6, seven: 7, seventh: 7, eight: 8, eighth: 8,
  nine: 9, ninth: 9, ten: 10, tenth: 10, eleven: 11, twelve: 12
};
const CJK_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '上': 1, '中': 2, '下': 3 };
const STOP_START = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'to', 'and', 'for', 'my', 'our', 'his', 'her']);

export function parseOrderToken(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (ROMAN[s] != null) return ROMAN[s];
  if (EN_NUM[s] != null) return EN_NUM[s];
  if (CJK_NUM[s] != null) return CJK_NUM[s];
  if (/^十[一二三四五六七八九]$/.test(s)) return 10 + CJK_NUM[s[1]];
  if (/^[二三四五六七八九]十[一二三四五六七八九]?$/.test(s)) return CJK_NUM[s[0]] * 10 + (CJK_NUM[s[2]] || 0);
  return null;
}

export function normalizeAuthor(author) {
  const raw = String(author ?? '').trim().toLowerCase();
  if (!raw) return '';
  // Normalize "Sanderson, Brandon" -> "brandon sanderson"
  const first = raw.split(/\s*(?:;| and | & )\s*/i)[0].trim();
  const parts = first.includes(',') ? first.split(',').map(x => x.trim()).filter(Boolean).reverse() : [first];
  return parts.join(' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeKey(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function cleanName(s) {
  return String(s ?? '').replace(/\s+/g, ' ').replace(/^[:\-–—,;.\s]+|[:\-–—,;.\s]+$/g, '').trim().slice(0, 120);
}

// Extract explicit series name & order hints from EPUB metadata or structured title markers.
export function parseTitleSignal(book) {
  const title = String(book?.title ?? '').trim();
  const authorKey = normalizeAuthor(book?.author);

  // 1. Explicit EPUB metadata (calibre:series / belongs-to-collection)
  if (book?.seriesName && cleanName(book.seriesName)) {
    const name = cleanName(book.seriesName);
    const idx = Number.isFinite(+book.seriesIndex) ? +book.seriesIndex : parseOrderToken(book.seriesIndex);
    return { seriesName: name, seriesKey: normalizeKey(name), order: idx, authorKey, explicit: true };
  }

  // 2. Parenthetical / bracketed series marker:
  //    "The Dark Forest (Remembrance of Earth's Past, Book 2)"
  //    "Dune (Dune Chronicles #1)"
  //    "Title [Series Vol. 3]"
  //    "黑暗森林（三体 第2部）"
  const paren = title.match(/[(\[（【]\s*([^)\]）】]{1,90})\s*[)\]）】]\s*$/);
  if (paren) {
    const inner = paren[1].trim();
    // CJK standalone part marker in parens: "书名（上）", "书名（二）", "书名（第一部）"
    const cjkOnly = inner.match(/^第?\s*([一二三四五六七八九十上中下\d]+)\s*[部卷册集篇]?$/);
    if (cjkOnly) {
      const base = cleanName(title.slice(0, paren.index));
      const ord = parseOrderToken(cjkOnly[1]);
      if (base.length >= 2 && ord != null) {
        return { seriesName: base, seriesKey: normalizeKey(base), order: ord, authorKey, explicit: true };
      }
    }
    // Named series + number inside parens: "(Remembrance of Earth's Past, #2)" or "(Mistborn Book 1)"
    const m = inner.match(/^(.+?)(?:[\s,:;—–-]+(?:book|part|vol\.?|volume|no\.?|#|第)\s*([ivxlcdm\d]+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|[一二三四五六七八九十上中下]+)\s*[部卷册集篇]?|[\s,]+#?\s*(\d+(?:\.\d+)?))$/i);
    if (m) {
      const name = cleanName(m[1]);
      const ord = parseOrderToken(m[2] ?? m[3]);
      if (name.length >= 2 && ord != null) {
        return { seriesName: name, seriesKey: normalizeKey(name), order: ord, authorKey, explicit: true };
      }
    }
  }

  // 3. Explicit "Series Name: Book 2" / "Series Name, Part II" / "Series Name #3" / "Series Name Vol. 2"
  const suffix = title.match(/^(.{2,80}?)\s*(?:[:,—–-]\s*|\s+)(?:book|part|vol\.?|volume|tome|episode|#)\s*([ivxlcdm\d]+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*[:,—–-].*)?$/i);
  if (suffix) {
    const name = cleanName(suffix[1]);
    const ord = parseOrderToken(suffix[2]);
    if (name.length >= 2 && ord != null) {
      return { seriesName: name, seriesKey: normalizeKey(name), order: ord, authorKey, explicit: true };
    }
  }

  // 4. "Series 2: Subtitle" or "Series II - Subtitle" or "三体2：黑暗森林" or "三体Ⅱ：黑暗森林"
  const numberedPrefix = title.match(/^(.{2,60}?)\s*(?:第\s*([一二三四五六七八九十\d]+)\s*[部卷册集篇]|([1-9]\d?|[IVX]{1,4}))\s*[:：\-–—]\s*.+$/);
  if (numberedPrefix) {
    const name = cleanName(numberedPrefix[1]);
    const ord = parseOrderToken(numberedPrefix[2] ?? numberedPrefix[3]);
    if (name.length >= 2 && ord != null && ord <= 30) {
      return { seriesName: name, seriesKey: normalizeKey(name), order: ord, authorKey, explicit: true };
    }
  }

  // 5. Trailing CJK marker: "三体 第一部", "三体2", "明朝那些事儿 3", "鬼吹灯之精绝古城" (only numbered/上中下)
  const cjkSuffix = title.match(/^(.{2,40}?)\s*(?:第\s*([一二三四五六七八九十\d]+)\s*[部卷册集篇]|([上中下])|([1-9]\d?))$/);
  if (cjkSuffix && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(cjkSuffix[1])) {
    const name = cleanName(cjkSuffix[1]);
    const ord = parseOrderToken(cjkSuffix[2] ?? cjkSuffix[3] ?? cjkSuffix[4]);
    if (name.length >= 2 && ord != null && ord <= 30) {
      return { seriesName: name, seriesKey: normalizeKey(name), order: ord, authorKey, explicit: true };
    }
  }

  // 6. Trailing plain number on Latin titles: "Foundation 2", "Dune 1"
  const numEnd = title.match(/^(.{3,60}?)\s+(\d{1,2})$/);
  if (numEnd) {
    const name = cleanName(numEnd[1]);
    const ord = Number(numEnd[2]);
    // Avoid years like 1984 (already <= 2 digits) or dates
    if (name.length >= 3 && ord >= 1 && ord <= 30) {
      return { seriesName: name, seriesKey: normalizeKey(name), order: ord, authorKey, explicit: false };
    }
  }

  return { seriesName: '', seriesKey: '', order: null, authorKey, explicit: false };
}

function significantWords(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function sharedPrefixName(aTitle, bTitle) {
  const aClean = String(aTitle ?? '').trim();
  const bClean = String(bTitle ?? '').trim();
  // CJK prefix check (at least 2 Han characters, e.g. "三体" & "三体2：黑暗森林")
  const hasCjk = s => /[\p{Script=Han}]/u.test(s);
  if (hasCjk(aClean) && hasCjk(bClean)) {
    let i = 0;
    while (i < aClean.length && i < bClean.length && aClean[i] === bClean[i]) i++;
    const pre = cleanName(aClean.slice(0, i).replace(/[0-9第卷部册上中下(（【\[:：\-–—]+$/, ''));
    if (pre.length >= 2 && [...pre].filter(ch => /[\p{Script=Han}]/u.test(ch)).length >= 2) {
      return pre;
    }
  }
  // Latin word prefix check
  const aw = significantWords(aClean), bw = significantWords(bClean);
  let k = 0;
  while (k < aw.length && k < bw.length && aw[k] === bw[k]) k++;
  const common = aw.slice(0, k);
  // Drop trailing connectors like "and", "of", "the"
  while (common.length && STOP_START.has(common.at(-1))) common.pop();
  const meaningful = common.filter(w => !STOP_START.has(w) && w.length >= 2);
  // Require >= 2 meaningful words (e.g., "Harry Potter"), OR 1 distinctive word (>= 4 chars) when one title IS exactly that stem (e.g., "Dune" + "Dune Messiah")
  const exactStem = meaningful.length === 1 && meaningful[0].length >= 4 && (aw.length === common.length || bw.length === common.length);
  if (meaningful.length >= 2 || exactStem) {
    // Reconstruct display casing from the shorter title
    const src = aClean.length <= bClean.length ? aClean : bClean;
    const rawTokens = src.match(/[\p{L}\p{N}'’]+/gu) || [];
    return cleanName(rawTokens.slice(0, common.length).join(' '));
  }
  return '';
}

function sortGroupItems(items) {
  return [...items].sort((a, b) => {
    const ao = a.order != null ? a.order : Infinity;
    const bo = b.order != null ? b.order : Infinity;
    if (ao !== bo) return ao - bo;
    return String(a.book.title || '').localeCompare(String(b.book.title || ''), undefined, { numeric: true, sensitivity: 'base' });
  });
}

// Deterministic heuristic detection over library file books (instant, offline-safe).
export function heuristicGroups(books) {
  const list = (books || []).filter(b => b && b.id && b.kind !== 'screen');
  if (list.length < 2) return [];

  const signals = new Map(list.map(b => [b.id, parseTitleSignal(b)]));
  const byKey = new Map();

  // Pass 1: group books with explicit/parsed series keys (plus match a bare Book 1 whose title IS that series name!)
  for (const b of list) {
    const s = signals.get(b.id);
    if (!s.seriesKey) continue;
    const bucketKey = s.seriesKey + '::' + (s.authorKey || '');
    const matchKey = [...byKey.keys()].find(k => {
      const [sk, ak] = k.split('::');
      return sk === s.seriesKey && (!ak || !s.authorKey || ak === s.authorKey);
    }) || bucketKey;
    if (!byKey.has(matchKey)) byKey.set(matchKey, { name: s.seriesName, authorKey: s.authorKey, items: [] });
    const entry = byKey.get(matchKey);
    if (!entry.authorKey && s.authorKey) entry.authorKey = s.authorKey;
    entry.items.push({ book: b, order: s.order });
  }

  // Attach an unnumbered Book 1 whose normalized title matches a parsed series key (e.g., "三体" + "三体2：黑暗森林", or "Dune" + "Dune: Book 2")
  const claimed = new Set();
  for (const entry of byKey.values()) {
    const sk = normalizeKey(entry.name);
    for (const b of list) {
      if (entry.items.some(x => x.book.id === b.id)) continue;
      const s = signals.get(b.id);
      if (s.seriesKey) continue;
      if (normalizeKey(b.title) === sk && (!entry.authorKey || !s.authorKey || entry.authorKey === s.authorKey)) {
        entry.items.push({ book: b, order: 1 });
      }
    }
  }

  const groups = [];
  for (const entry of byKey.values()) {
    if (entry.items.length < 2) continue;
    const sorted = sortGroupItems(entry.items);
    for (const x of sorted) claimed.add(x.book.id);
    groups.push({ name: entry.name, books: sorted.map(x => x.book.id), source: 'auto' });
  }

  // Pass 2: among remaining unclaimed books with the same non-empty author (or strong CJK prefix), group shared prefixes
  const rest = list.filter(b => !claimed.has(b.id));
  const parent = new Map(rest.map(b => [b.id, b.id]));
  const find = x => parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x));
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const pairNames = new Map();

  for (let i = 0; i < rest.length; i++) {
    for (let j = i + 1; j < rest.length; j++) {
      const a = rest[i], b = rest[j];
      const aa = signals.get(a.id).authorKey, ba = signals.get(b.id).authorKey;
      // Require matching author if both have one; if neither has author, require strong >= 2 word or CJK prefix
      if (aa && ba && aa !== ba) continue;
      if ((!aa || !ba) && !/[\p{Script=Han}]/u.test(a.title || '')) continue;
      const pre = sharedPrefixName(a.title, b.title);
      if (!pre) continue;
      union(a.id, b.id);
      const root = find(a.id);
      const cur = pairNames.get(root);
      if (!cur || pre.length < cur.length) pairNames.set(root, pre);
    }
  }

  const clusters = new Map();
  for (const b of rest) {
    const r = find(b.id);
    if (!clusters.has(r)) clusters.set(r, []);
    clusters.get(r).push(b);
  }
  for (const [r, members] of clusters) {
    if (members.length < 2) continue;
    const name = pairNames.get(r) || cleanName(members[0].title);
    const sorted = sortGroupItems(members.map(b => {
      const s = signals.get(b.id);
      const exactBase = normalizeKey(b.title) === normalizeKey(name);
      return { book: b, order: s.order != null ? s.order : (exactBase ? 0 : null) };
    }));
    groups.push({ name, books: sorted.map(x => x.book.id), source: 'auto' });
  }

  return groups;
}

export function signatureOf(books) {
  return (books || [])
    .filter(b => b && b.id && b.kind !== 'screen')
    .map(b => `${b.id}|${String(b.title || '').trim()}|${String(b.author || '').trim()}|${String(b.seriesName || '').trim()}|${b.seriesIndex ?? ''}`)
    .sort()
    .join('\n');
}

export function normalizeState(raw, fileBooks) {
  const valid = new Set((fileBooks || []).filter(b => b && b.id && b.kind !== 'screen').map(b => b.id));
  const state = raw && typeof raw === 'object' ? raw : {};
  const rawGroups = Array.isArray(state.groups) ? state.groups : [];

  // Process user groups first so user membership always takes precedence over auto groups
  const ordered = [
    ...rawGroups.filter(g => g?.source === 'user'),
    ...rawGroups.filter(g => g?.source !== 'user')
  ];
  const seenBooks = new Set();
  const seenIds = new Set();
  const groups = [];

  for (const g of ordered) {
    if (!g || typeof g !== 'object') continue;
    const source = g.source === 'user' ? 'user' : 'auto';
    const books = [];
    for (const id of Array.isArray(g.books) ? g.books : []) {
      if (typeof id === 'string' && valid.has(id) && !seenBooks.has(id)) {
        seenBooks.add(id);
        books.push(id);
      }
    }
    if (source === 'auto' && books.length < 2) {
      for (const id of books) seenBooks.delete(id);
      continue;
    }
    if (books.length === 0) continue;
    let id = typeof g.id === 'string' && /^ser-[\w-]{1,60}$/.test(g.id) && !seenIds.has(g.id)
      ? g.id
      : 'ser-' + randomUUID().slice(0, 12);
    seenIds.add(id);
    const name = cleanName(g.name) || 'Untitled series';
    groups.push({ id, name, books, source, updatedAt: Number(g.updatedAt) || Date.now() });
  }

  const unlinked = [...new Set(
    (Array.isArray(state.unlinked) ? state.unlinked : [])
      .filter(id => typeof id === 'string' && valid.has(id) && !seenBooks.has(id))
  )];

  return {
    version: 1,
    groups,
    unlinked,
    scannedSignature: typeof state.scannedSignature === 'string' ? state.scannedSignature : '',
    aiSignature: typeof state.aiSignature === 'string' ? state.aiSignature : '',
    scannedAt: Number(state.scannedAt) || 0
  };
}

// Merge newly detected series groups while strictly preserving user-owned groups and unlinked exclusions.
// When preserveAuto is true (incremental heuristic scan), previously AI-detected auto groups are kept intact too.
export function mergeDetected(currentState, detectedGroups, fileBooks, { clearUnlinked = false, preserveAuto = false } = {}) {
  const base = normalizeState(currentState, fileBooks);
  const valid = new Set((fileBooks || []).filter(b => b && b.id && b.kind !== 'screen').map(b => b.id));
  const keepGroups = (preserveAuto ? base.groups : base.groups.filter(g => g.source === 'user')).map(g => ({ ...g, books: [...g.books] }));
  const oldAuto = base.groups.filter(g => g.source !== 'user');
  const unlinked = new Set(clearUnlinked ? [] : base.unlinked);

  const inKept = new Set(keepGroups.flatMap(g => g.books));
  const claimed = new Set([...inKept, ...unlinked]);
  const newAuto = [];

  for (const det of Array.isArray(detectedGroups) ? detectedGroups : []) {
    const detBooks = [...new Set((Array.isArray(det?.books) ? det.books : []).filter(id => valid.has(id)))];
    if (detBooks.length < 2) continue;
    const detName = cleanName(det.name) || 'Book series';

    // Check if this detected series overlaps a preserved group; if so, NEVER reorder or drop
    // existing books, and only attach genuinely new unassigned, non-unlinked books.
    const matched = keepGroups.find(ug => ug.books.some(id => detBooks.includes(id)));
    if (matched) {
      const additions = detBooks.filter(id => !claimed.has(id));
      for (const addId of additions) {
        const detIdx = detBooks.indexOf(addId);
        let insertAt = matched.books.length;
        for (let i = detIdx + 1; i < detBooks.length; i++) {
          const existingPos = matched.books.indexOf(detBooks[i]);
          if (existingPos >= 0) { insertAt = existingPos; break; }
        }
        matched.books.splice(insertAt, 0, addId);
        claimed.add(addId);
      }
      continue;
    }

    const freeBooks = detBooks.filter(id => !claimed.has(id));
    if (freeBooks.length < 2) continue;
    for (const id of freeBooks) claimed.add(id);

    // Reuse existing auto group id when matching by name or overlapping members
    const reuse = oldAuto.find(og =>
      normalizeKey(og.name) === normalizeKey(detName) || og.books.some(id => freeBooks.includes(id))
    );
    newAuto.push({
      id: reuse?.id || 'ser-' + randomUUID().slice(0, 12),
      name: detName,
      books: freeBooks,
      source: 'auto',
      updatedAt: Date.now()
    });
  }

  return normalizeState({
    ...base,
    groups: [...keepGroups, ...newAuto],
    unlinked: [...unlinked],
    scannedAt: Date.now()
  }, fileBooks);
}

// Build a tiny title+author-only prompt for LLM series identification (zero book text sent).
export function detectPrompt(fileBooks, existingUserGroups = []) {
  const items = (fileBooks || []).filter(b => b && b.id && b.kind !== 'screen');
  const lines = items.map(b => {
    const meta = [b.author ? `by ${b.author}` : '', b.seriesName ? `metadata series: "${b.seriesName}"${b.seriesIndex != null ? ` #${b.seriesIndex}` : ''}` : ''].filter(Boolean).join('; ');
    return `- ${b.id} | "${b.title || 'Untitled'}"${meta ? ` (${meta})` : ''}`;
  });
  const userNote = existingUserGroups.length
    ? `\nUSER-DEFINED SERIES ALREADY IN LIBRARY (keep their existing members together if you add newly discovered books):\n${existingUserGroups.map(g => `- "${g.name}": ${g.books.join(', ')}`).join('\n')}\n`
    : '';

  return `You organize a personal ebook library by identifying multi-part book series so a spoiler-free reading assistant can include earlier books in a series as context.

BOOKS IN LIBRARY (titles and authors only):
${lines.join('\n')}
${userNote}
TASK:
Identify every group of 2 or more books above that belong to the same multi-part series, trilogy, multi-volume work, or direct prequel/sequel continuity (where earlier books provide story context for later books).

RULES:
- Only group books that truly belong to the same story series / continuity. Do NOT group standalone books merely because they have the same author, genre, or publisher.
- Order the book IDs within each series strictly in recommended reading order (Book 1 first, then Book 2, etc.).
- Use each book's exact ID from the list above. Each book ID may appear in at most one series.
- Give each series a clear, plain name (in the same language as the book titles when appropriate).
- If no books belong to a shared series, return {"series":[]}.

Reply with ONLY valid JSON:
{"series":[{"name":"Series Name","books":["b-id1","b-id2"]}]}`;
}

export function parseDetectResponse(raw, fileBooks) {
  const v = typeof raw === 'string' ? parse(raw) : raw;
  const valid = new Set((fileBooks || []).map(b => b.id));
  const used = new Set();
  const out = [];
  for (const s of Array.isArray(v?.series) ? v.series : []) {
    const name = cleanName(s?.name);
    const books = [];
    for (const id of Array.isArray(s?.books) ? s.books : []) {
      if (typeof id === 'string' && valid.has(id) && !used.has(id)) {
        used.add(id);
        books.push(id);
      }
    }
    if (books.length >= 2) out.push({ name: name || 'Book series', books, source: 'auto' });
  }
  return out;
}

export function previousBooksFor(state, bookId) {
  const groups = Array.isArray(state?.groups) ? state.groups : [];
  const series = groups.find(g => Array.isArray(g.books) && g.books.includes(bookId)) || null;
  if (!series) return { series: null, index: -1, previous: [], later: [] };
  const index = series.books.indexOf(bookId);
  return {
    series,
    index,
    previous: series.books.slice(0, index),
    later: series.books.slice(index + 1)
  };
}

export function createSeries({ store, read, log = () => {} }) {
  async function listFileBooks() {
    const all = await store.list(ROOT.slice(0, -1));
    return all
      .filter(d => d.id.startsWith('b-') && d.data?.kind === 'file')
      .map(d => ({
        id: d.id,
        kind: 'file',
        title: d.data.title || 'Untitled',
        author: d.data.author || '',
        pos: d.data.pos || 0,
        total: d.data.total || 0,
        opened: d.data.opened || 0,
        seriesName: d.data.seriesName || '',
        seriesIndex: d.data.seriesIndex ?? null
      }));
  }

  async function load(fileBooks) {
    const books = fileBooks || await listFileBooks();
    const raw = await store.get(SERIES_DOC).catch(() => null);
    return { books, state: normalizeState(raw, books) };
  }

  // Returns current series state, auto-running fast deterministic heuristic detection whenever library changed.
  async function get() {
    const { books, state: initial } = await load();
    const sig = signatureOf(books);
    let state = initial;
    if (state.scannedSignature !== sig) {
      const det = heuristicGroups(books);
      state = mergeDetected(state, det, books, { preserveAuto: true });
      state.scannedSignature = sig;
      await store.put(SERIES_DOC, state);
    }
    return {
      ...state,
      books: books.map(({ id, title, author, pos, total, opened, seriesName, seriesIndex }) => ({ id, title, author, pos, total, opened, seriesName, seriesIndex })),
      needsAiDetect: books.length >= 2 && state.aiSignature !== sig
    };
  }

  // Save user-edited series configuration (all submitted groups become protected `source: 'user'` unless explicitly auto).
  async function save(payload) {
    const books = await listFileBooks();
    const { state: prev } = await load(books);
    const sig = signatureOf(books);
    const incomingGroups = Array.isArray(payload?.groups) ? payload.groups : [];
    const incomingUnlinked = Array.isArray(payload?.unlinked) ? payload.unlinked : [];

    // Any book that used to be in a group and is now removed from all groups becomes `unlinked`
    // so automatic detection won't immediately re-link it behind the user's back.
    const nextInGroups = new Set(incomingGroups.flatMap(g => Array.isArray(g?.books) ? g.books : []));
    const prevInGroups = new Set(prev.groups.flatMap(g => g.books));
    const removedByUser = [...prevInGroups].filter(id => !nextInGroups.has(id));
    const unlinked = [...new Set([...incomingUnlinked, ...removedByUser])].filter(id => !nextInGroups.has(id));

    const preparedGroups = incomingGroups.map(g => {
      const old = prev.groups.find(o => o.id === g?.id);
      const sameAsOldAuto = old && old.source === 'auto' && old.name === cleanName(g?.name) && JSON.stringify(old.books) === JSON.stringify(g?.books);
      return {
        id: g?.id,
        name: cleanName(g?.name) || 'Book series',
        books: Array.isArray(g?.books) ? g.books : [],
        source: sameAsOldAuto ? 'auto' : 'user',
        updatedAt: Date.now()
      };
    });

    const next = normalizeState({
      ...prev,
      groups: preparedGroups,
      unlinked,
      scannedSignature: sig,
      aiSignature: prev.aiSignature || ''
    }, books);
    await store.put(SERIES_DOC, next);
    return {
      ...next,
      books: books.map(({ id, title, author, pos, total, opened, seriesName, seriesIndex }) => ({ id, title, author, pos, total, opened, seriesName, seriesIndex })),
      needsAiDetect: books.length >= 2 && next.aiSignature !== sig
    };
  }

  // Full detection: deterministic heuristics + LLM recognition over library titles/authors.
  async function detect({ dir, signal, onStep = () => {}, clearUnlinked = false, reader } = {}) {
    const { books, state: initial } = await load();
    const sig = signatureOf(books);
    if (books.length < 2) {
      const next = normalizeState({ ...initial, scannedSignature: sig, aiSignature: sig }, books);
      await store.put(SERIES_DOC, next);
      return { ...next, books, needsAiDetect: false };
    }

    onStep('Checking titles and authors…');
    const heur = heuristicGroups(books);
    let merged = mergeDetected(initial, heur, books, { clearUnlinked });

    if (read) {
      onStep('Looking for multi-part book series…');
      const userGroups = merged.groups.filter(g => g.source === 'user');
      try {
        const raw = await read(detectPrompt(books, userGroups), { dir, signal, urgent: true, reader });
        const aiGroups = parseDetectResponse(raw, books);
        // Merge AI results on top of heuristic results (preserving user overrides; AI can also link books without shared prefixes)
        merged = mergeDetected(initial, [...aiGroups, ...heur], books, { clearUnlinked });
        merged.aiSignature = sig;
        log(`series detected: ${merged.groups.length} series across ${books.length} books`);
      } catch (e) {
        if (e?.code === 'cancelled') throw e;
        log('series LLM detection skipped/failed, kept heuristic results:', e?.code || e?.message || '');
      }
    }
    merged.scannedSignature = sig;
    await store.put(SERIES_DOC, merged);
    return {
      ...merged,
      books: books.map(({ id, title, author, pos, total, opened, seriesName, seriesIndex }) => ({ id, title, author, pos, total, opened, seriesName, seriesIndex })),
      needsAiDetect: books.length >= 2 && merged.aiSignature !== sig
    };
  }

  async function contextFor(bookId) {
    const state = await get();
    return previousBooksFor(state, bookId);
  }

  async function pruneDeleted() {
    const { books, state } = await load();
    await store.put(SERIES_DOC, state);
    return state;
  }

  return { get, save, detect, contextFor, pruneDeleted };
}
