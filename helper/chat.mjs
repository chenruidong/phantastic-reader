// Context-aware, spoiler-free reading assistant engine.
// Strictly bounds every search, memory note, prompt excerpt, and citation to:
//   - current book paragraphs [0 .. cutoff] (never > cutoff)
//   - full text of books ordered strictly BEFORE the current book in its linked series (never later books)
// Supports single-pass full text for short scopes and fast BM25 + optional 2nd-pass targeted retrieval for long books/series.
import { parse } from './work.mjs';

const ROOT = 'data/users/me/';
const DIRECT_LIMIT = 90000;      // total chars across allowed books where full text fits in 1 call
const RECENT_BUDGET = 16000;     // immediate reading window leading up to cutoff
const NOTES_BUDGET = 12000;      // curated people/places memory budget
const RETRIEVAL_BUDGET = 46000;  // turn-1 BM25 retrieved excerpts budget
const EXTRA_BUDGET = 40000;      // turn-2 need_more excerpts budget

const STOP = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'has', 'had', 'was', 'were', 'are', 'not',
  'what', 'who', 'where', 'when', 'why', 'how', 'did', 'does', 'doing', 'done', 'about', 'into', 'onto',
  'they', 'them', 'their', 'there', 'here', 'been', 'being', 'will', 'would', 'could', 'should', 'just',
  'some', 'more', 'very', 'also', 'then', 'than', 'only', 'before', 'after', 'earlier', 'previously',
  'book', 'books', 'chapter', 'chapters', 'story', 'novel', 'series', 'remember', 'remind', 'forgot',
  'forget', 'happened', 'happen', 'tell', 'please', 'explain', 'mean', 'means', 'said', 'like', 'know',
  'she', 'her', 'his', 'him', 'you', 'your', 'our', 'its', 'all', 'any', 'can', 'out', 'one', 'two',
  'again', 'still', 'back', 'who\'s', 'what\'s', 'where\'s', 'that\'s', 'didn\'t', 'don\'t', 'wasn\'t'
]);

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const WORD_RE = /[\p{L}\p{N}]+/gu;

export const cleanBlock = block => String(block ?? '').slice(1).replace(/[\uE000\uE001]/g, '').trim();
const plainer = s => String(s ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-');

function stemLatin(w) {
  if (w.length <= 4) return w;
  if (w.endsWith('ies') && w.length > 5) return w.slice(0, -3) + 'y';
  if (w.endsWith('ing') && w.length > 6) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) return w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  const s = plainer(text).toLowerCase();
  const out = [];
  for (const m of s.matchAll(CJK_RE)) {
    const run = m[0];
    if (run.length === 1) { out.push(run); continue; }
    for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
    if (run.length >= 3 && run.length <= 12) {
      for (let i = 0; i < run.length - 2; i++) out.push(run.slice(i, i + 3));
    }
  }
  const nonCjk = s.replace(CJK_RE, ' ');
  for (const m of nonCjk.matchAll(WORD_RE)) {
    const w = m[0];
    if (w.length < 2 || STOP.has(w)) continue;
    out.push(w);
    const st = stemLatin(w);
    if (st !== w && st.length >= 3) out.push(st);
  }
  return out;
}

function extractPhrases(text) {
  const s = plainer(text);
  const out = [];
  // Quoted phrases
  for (const m of s.matchAll(/"([^"]{3,80})"/g)) out.push(m[1].trim().toLowerCase());
  // Multi-word capitalized entity spans (e.g., "Wallfacer Project", "Tin Woodman", "Red Coast Base")
  for (const m of s.matchAll(/\b\p{Lu}[\p{L}'’-]+(?:\s+(?:of|the|de|van|von)?\s*\p{Lu}[\p{L}'’-]+){0,3}\b/gu)) {
    const v = m[0].trim();
    if (v.length >= 3 && !STOP.has(v.toLowerCase())) out.push(v.toLowerCase());
  }
  // CJK name/phrase chunks of 2-6 chars
  for (const m of s.matchAll(/[\p{Script=Han}]{2,6}/gu)) out.push(m[0]);
  return [...new Set(out)].slice(0, 24);
}

// Match a quote against paragraph text allowing punctuation/spacing normalization, returning the book's verbatim substring.
export function exactQuote(text, quote) {
  const src = String(text ?? '');
  const at = [];
  let flat = '';
  for (let i = 0; i < src.length; i++) {
    const c = /\s/.test(src[i]) ? ' ' : plainer(src[i]);
    if (c === ' ' && flat.endsWith(' ')) continue;
    flat += c;
    at.push(i);
  }
  const rawWant = plainer(String(quote ?? '')).replace(/\s+/g, ' ').trim();
  const stripped = rawWant.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  for (const want of rawWant === stripped ? [rawWant] : [rawWant, stripped]) {
    if (want.length < 4 || want.length > 500) continue;
    const idx = flat.toLowerCase().indexOf(want.toLowerCase());
    if (idx < 0) continue;
    const endPos = at[idx + want.length - 1];
    if (endPos != null) return src.slice(at[idx], endPos + 1).trim();
  }
  return '';
}

function fallbackExcerpt(text, maxLen = 190) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const sent = cut.match(/^(.{45,}?[.!?。！？])(?:\s|$)/);
  if (sent) return sent[1].trim();
  return cut.replace(/\s+\S*$/, '').trim() + '…';
}

export function chapterAt(chapters, p) {
  if (!Array.isArray(chapters) || !chapters.length) return '';
  let found = chapters[0].title || '';
  for (const c of chapters) {
    if (c.at <= p) found = c.title || found;
    else break;
  }
  return found;
}

// Index paragraphs across all allowed books (already strictly sliced to spoiler boundaries).
export function buildIndex(allowedBooks) {
  const docs = [];
  const df = new Map();
  let totalLen = 0;

  for (const book of allowedBooks) {
    for (let i = 0; i < book.texts.length; i++) {
      const text = book.texts[i];
      if (!text) continue;
      const tokens = tokenize(text);
      const tf = new Map();
      for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
      for (const tok of tf.keys()) df.set(tok, (df.get(tok) || 0) + 1);
      totalLen += tokens.length;
      docs.push({ book, p: i, text, lower: plainer(text).toLowerCase(), tf, len: tokens.length });
    }
  }
  const N = Math.max(1, docs.length);
  const avgLen = Math.max(1, totalLen / N);
  return { docs, df, N, avgLen };
}

// BM25 + exact-phrase retrieval across the spoiler-safe corpus, returning merged reading windows.
export function retrieveWindows(index, allowedBooks, queryEntries, {
  maxChars = RETRIEVAL_BUDGET,
  exclude = new Map(),
  preferPrevious = false,
  radius = 2
} = {}) {
  const { docs, df, N, avgLen } = index;
  if (!docs.length || !queryEntries.length) return [];

  // Aggregate weighted query tokens and phrases
  const tokenWeights = new Map();
  const phraseWeights = new Map();
  for (const q of queryEntries) {
    const text = String(q?.text ?? '').trim();
    const w = Number(q?.weight) || 1;
    if (!text) continue;
    const toks = new Set(tokenize(text));
    for (const t of toks) tokenWeights.set(t, Math.max(tokenWeights.get(t) || 0, w));
    for (const ph of extractPhrases(text)) phraseWeights.set(ph, Math.max(phraseWeights.get(ph) || 0, w));
  }
  if (!tokenWeights.size && !phraseWeights.size) return [];

  const scored = [];
  const k1 = 1.5, b = 0.65;
  for (const d of docs) {
    const ex = exclude.get(d.book.tag);
    if (ex && ex.has(d.p)) continue;

    let score = 0;
    for (const [tok, w] of tokenWeights) {
      const freq = d.tf.get(tok);
      if (!freq) continue;
      const docFreq = df.get(tok) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const bm25 = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * d.len / avgLen));
      score += idf * bm25 * w;
    }
    for (const [ph, w] of phraseWeights) {
      if (ph.length >= 2 && d.lower.includes(ph)) {
        score += (ph.includes(' ') || ph.length >= 3 ? 4.5 : 2.2) * w;
      }
    }
    if (score > 0.25) {
      if (preferPrevious && d.book.isPrevious) score *= 1.35;
      scored.push({ book: d.book, p: d.p, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.p - a.p);
  if (!scored.length) return [];

  // Balance hits between previous books and current book when previous books have strong matches
  const hasPrev = allowedBooks.some(bk => bk.isPrevious);
  const picked = [];
  if (hasPrev) {
    const prevHits = scored.filter(x => x.book.isPrevious);
    const curHits = scored.filter(x => !x.book.isPrevious);
    const prevQuota = preferPrevious ? 18 : 10;
    const curQuota = preferPrevious ? 14 : 20;
    let pi = 0, ci = 0;
    while (picked.length < 32 && (pi < prevHits.length || ci < curHits.length)) {
      if (pi < prevHits.length && (pi < prevQuota || ci >= curHits.length)) {
        if (ci >= curHits.length || prevHits[pi].score >= curHits[ci].score * 0.55 || pi < 4) {
          picked.push(prevHits[pi++]);
          if (picked.length >= 32) break;
        }
      }
      if (ci < curHits.length && (ci < curQuota || pi >= prevHits.length)) {
        picked.push(curHits[ci++]);
      } else if (pi < prevHits.length) {
        picked.push(prevHits[pi++]);
      } else break;
    }
  } else {
    picked.push(...scored.slice(0, 32));
  }

  // Expand each hit to [p-radius .. p+radius] within its book's strict [0 .. maxP], greedily up to maxChars
  const bookWindows = new Map();
  let usedChars = 0;

  for (const hit of picked) {
    const bk = hit.book;
    const from = Math.max(0, hit.p - radius);
    const to = Math.min(bk.maxP, hit.p + radius);
    const existing = bookWindows.get(bk.tag) || [];

    // Calculate net new chars this window adds
    let addChars = 0;
    for (let i = from; i <= to; i++) {
      const covered = existing.some(w => i >= w.from && i <= w.to) || exclude.get(bk.tag)?.has(i);
      if (!covered && bk.texts[i]) addChars += bk.texts[i].length + 14;
    }
    if (addChars === 0) continue;
    if (usedChars > 0 && usedChars + addChars > maxChars) continue;

    existing.push({ from, to, score: hit.score });
    existing.sort((a, b) => a.from - b.from);
    const merged = [];
    for (const w of existing) {
      const prev = merged.at(-1);
      if (prev && w.from <= prev.to + 1) {
        prev.to = Math.max(prev.to, w.to);
        prev.score = Math.max(prev.score, w.score);
      } else {
        merged.push({ ...w });
      }
    }
    bookWindows.set(bk.tag, merged);
    usedChars += addChars;
  }

  const out = [];
  for (const bk of allowedBooks) {
    for (const w of bookWindows.get(bk.tag) || []) {
      out.push({ book: bk, from: w.from, to: w.to, score: w.score });
    }
  }
  return out;
}

function formatWindow(book, from, to) {
  const ch = chapterAt(book.chapters, from);
  const lines = [];
  for (let i = from; i <= to; i++) {
    const t = book.texts[i];
    if (t) lines.push(`[${book.tag}:${i}] ${t}`);
  }
  if (!lines.length) return '';
  return `--- ${book.tag} ("${book.title}") · ${ch || 'Passage'} (paragraphs ${from}–${to}) ---\n${lines.join('\n')}`;
}

function formatChapterOutlines(allowedBooks) {
  return allowedBooks.map(bk => {
    const chs = bk.chapters.filter(c => c.at <= bk.maxP);
    const lines = chs.map((c, idx) => {
      const end = idx + 1 < chs.length ? Math.min(bk.maxP, chs[idx + 1].at - 1) : bk.maxP;
      return `  - [${bk.tag}:${c.at}–${end}] ${c.title || 'Section'}`;
    });
    return `${bk.tag}: "${bk.title}"${bk.author ? ' by ' + bk.author : ''} (${bk.isPrevious ? `Previous book #${bk.seriesPos} in series — read completely` : `Current book — spoiler boundary at paragraph ${bk.maxP}`})\n${lines.join('\n')}`;
  }).join('\n\n');
}

function formatCuratedNotes(allowedBooks, maxChars = NOTES_BUDGET) {
  const sections = [];
  let used = 0;

  for (const bk of allowedBooks) {
    const items = [];
    const seen = new Set();
    const looks = (bk.mem?.looks || []).filter(l => l && l.at <= bk.maxP);
    for (const l of looks) {
      const line = `- [${bk.tag}:${l.at}] ${l.name} (${l.kind || 'note'}): ${l.look}`;
      const key = `${l.name.toLowerCase()}|${l.at}`;
      if (!seen.has(key)) { seen.add(key); items.push(line); }
    }
    const atlasLines = (bk.atlas?.lines || []).filter(l => l && l.at <= bk.maxP);
    for (const l of atlasLines) {
      const line = `- [${bk.tag}:${l.at}] ${l.name}: "${l.quote}"`;
      const key = `${l.name.toLowerCase()}|${l.quote.slice(0, 30)}`;
      if (!seen.has(key)) { seen.add(key); items.push(line); }
    }
    const places = (bk.atlas?.places || []).filter(l => l && l.at <= bk.maxP);
    for (const l of places) {
      const line = `- [${bk.tag}:${l.at}] Place ${l.name}: "${l.quote}"`;
      const key = `p:${l.name.toLowerCase()}|${l.quote.slice(0, 30)}`;
      if (!seen.has(key)) { seen.add(key); items.push(line); }
    }
    if (!items.length) continue;

    const head = `${bk.tag} ("${bk.title}") notes so far:`;
    const kept = [];
    used += head.length + 2;
    for (const line of items) {
      if (used + line.length + 1 > maxChars) break;
      kept.push(line);
      used += line.length + 1;
    }
    if (kept.length) sections.push(head + '\n' + kept.join('\n'));
  }
  return sections.join('\n\n');
}

function buildImmediateWindow(currentBook, maxChars = RECENT_BUDGET) {
  let chars = 0;
  let from = currentBook.maxP;
  while (from > 0) {
    const len = (currentBook.texts[from - 1]?.length || 0) + 14;
    if (chars + len > maxChars && from <= currentBook.maxP - 4) break;
    chars += len;
    from--;
  }
  const excluded = new Set();
  for (let i = from; i <= currentBook.maxP; i++) excluded.add(i);
  return { from, to: currentBook.maxP, excluded, formatted: formatWindow(currentBook, from, currentBook.maxP) };
}

function buildFullTextDump(allowedBooks) {
  return allowedBooks.map(bk => {
    const chs = bk.chapters.filter(c => c.at <= bk.maxP);
    const chMap = new Map(chs.map(c => [c.at, c.title]));
    const lines = [`=== ${bk.tag}: "${bk.title}"${bk.author ? ' by ' + bk.author : ''} (${bk.isPrevious ? `Previous book #${bk.seriesPos} in series` : `Current book, up to paragraph ${bk.maxP}`}) ===`];
    for (let i = 0; i <= bk.maxP; i++) {
      if (chMap.has(i)) lines.push(`\n## ${chMap.get(i)}`);
      const t = bk.texts[i];
      if (t) lines.push(`[${bk.tag}:${i}] ${t}`);
    }
    return lines.join('\n');
  }).join('\n\n');
}

function formatHistory(history) {
  const clean = (Array.isArray(history) ? history : [])
    .filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.text === 'string' && m.text.trim())
    .slice(-8);
  if (!clean.length) return '';
  return clean.map(m => `${m.role === 'user' ? 'Reader' : 'Assistant'}: ${m.text.trim().slice(0, 1200)}`).join('\n');
}

// Strict verification: drop any citation outside allowed books or > book.maxP, and snap quotes to real book text.
export function verifyCitations(rawCitations, allowedBooks) {
  const byTag = new Map();
  const byId = new Map();
  for (const bk of allowedBooks) {
    byTag.set(bk.tag.toUpperCase(), bk);
    byId.set(bk.id, bk);
  }
  const seen = new Set();
  const out = [];

  for (const raw of Array.isArray(rawCitations) ? rawCitations : []) {
    if (!raw || typeof raw !== 'object') continue;
    const bookKey = String(raw.book || raw.bookId || 'CUR').trim();
    const bk = byTag.get(bookKey.toUpperCase()) || byId.get(bookKey) || (allowedBooks.length === 1 ? allowedBooks[0] : null);
    if (!bk) continue;

    let p = Number(raw.p);
    if (!Number.isInteger(p) || p < 0 || p > bk.maxP) continue;
    let q = Number.isInteger(Number(raw.q)) ? Number(raw.q) : p;
    q = Math.max(p, Math.min(bk.maxP, q, p + 5));

    const wantedQuote = String(raw.quote || '').trim();
    let matchedQuote = '';
    if (wantedQuote) {
      for (const delta of [0, -1, 1, -2, 2]) {
        const j = p + delta;
        if (j < 0 || j > bk.maxP) continue;
        const hit = exactQuote(bk.texts[j], wantedQuote);
        if (hit) {
          p = j;
          q = Math.max(p, Math.min(bk.maxP, q));
          matchedQuote = hit;
          break;
        }
      }
    }
    // If paragraph p is empty (e.g., separator), snap to nearest non-empty paragraph <= maxP
    if (!bk.texts[p]) {
      let found = -1;
      for (const delta of [1, -1, 2, -2]) {
        const j = p + delta;
        if (j >= 0 && j <= bk.maxP && bk.texts[j]) { found = j; break; }
      }
      if (found < 0) continue;
      p = found;
      q = Math.max(p, Math.min(bk.maxP, q));
    }
    const finalQuote = matchedQuote || fallbackExcerpt(bk.texts[p]);
    const dedupeKey = `${bk.id}:${p}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      bookId: bk.id,
      bookTag: bk.tag,
      bookTitle: bk.title,
      isPreviousBook: bk.isPrevious,
      seriesPos: bk.seriesPos,
      p,
      q,
      chapter: chapterAt(bk.chapters, p),
      quote: finalQuote,
      why: String(raw.why || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    });
    if (out.length >= 5) break;
  }
  return out;
}

export function buildChatPrompt({ allowedBooks, currentBook, seriesName, fullText, outlines, notes, immediate, excerpts, extraExcerpts, history, question, allowNeedMore }) {
  const scopeDesc = allowedBooks.map(bk =>
    `- ${bk.tag}: "${bk.title}"${bk.author ? ' by ' + bk.author : ''} — ${bk.isPrevious ? `Previous book #${bk.seriesPos}${seriesName ? ` in "${seriesName}"` : ''} (entire book available)` : `Current book${seriesName ? ` (#${bk.seriesPos} in "${seriesName}")` : ''}, read ONLY up to paragraph ${bk.maxP} (${chapterAt(bk.chapters, bk.maxP) || 'current position'})`}`
  ).join('\n');

  const needMoreInstructions = allowNeedMore ? `
SEARCH OPTION (only if needed):
If the excerpts provided below do NOT contain enough evidence to answer accurately and you suspect the answer appears elsewhere in the already-read chapters (or in an earlier book listed above) under different wording or in another chapter, you may request ONE targeted lookup instead of guessing:
{"need_more":{"queries":["exact name or phrase 1","synonym or concept 2"],"reads":[{"book":"BK1","from":120,"to":160}]}}
- Use at most 4 short search queries and at most 2 paragraph ranges (each at most 50 paragraphs).
- NEVER request paragraphs after ${currentBook.maxP} in CUR.
- If the provided text IS sufficient (or confirms the detail hasn't been revealed yet up to this point), answer directly right now without using need_more.
` : '\nYou MUST return the final JSON answer now (do NOT return need_more).\n';

  return `You are a spoiler-free reading companion inside an ebook reader app. The reader may have forgotten a character, relationship, object, term, or earlier event, and wants a quick, accurate refresher grounded ONLY in what they have read so far.

STRICT SPOILER-FREE RULES (ABSOLUTE):
1. Use ONLY the text provided below (current book up to paragraph ${currentBook.maxP}${allowedBooks.length > 1 ? ', plus the previous book(s) in the series listed below' : ''}).
2. NEVER reveal, hint at, foreshadow, or rely on ANY event, twist, identity, or fact from later in the current book, later books in the series, adaptations, or outside knowledge — EVEN IF you recognize this famous book!
3. If the reader asks about something that has NOT yet been explained or revealed up to paragraph ${currentBook.maxP}, say plainly that it has not been revealed yet where they are in the book (without hinting at what happens later).
4. Reply in the same language as the reader's question. Keep quotes verbatim in the book's original language.
5. Be concise, direct, and easy to scan while reading. When helpful, cite the 1 to 4 most relevant passages so the reader can jump straight to them with one click. Use inline markers like [1], [2] only when they correspond to entries in "citations".

ALLOWED BOOKS & SPOILER BOUNDARIES:
${scopeDesc}

${fullText ? `FULL SPOILER-FREE TEXT AVAILABLE\n${fullText}` : `CHAPTER OUTLINES (within spoiler-free scope)\n${outlines}${notes ? `\n\nPEOPLE & PLACES NOTED SO FAR\n${notes}` : ''}\n\nIMMEDIATE READING CONTEXT (ending right where the reader currently is)\n${immediate}${excerpts ? `\n\nRELEVANT EARLIER PASSAGES\n${excerpts}` : ''}${extraExcerpts ? `\n\nADDITIONAL REQUESTED PASSAGES\n${extraExcerpts}` : ''}`}
${history ? `\nRECENT CONVERSATION\n${history}\n` : ''}
READER'S QUESTION:
${question}
${needMoreInstructions}
ANSWER FORMAT:
Reply with ONLY valid JSON (no markdown fences, no commentary outside the JSON):
{"answer":"Your clear, spoiler-free answer in plain text (short paragraphs or bullet points with '- ' are fine).","citations":[{"book":"CUR","p":42,"q":42,"quote":"exact 4 to 35 word quote copied letter-for-letter from paragraph p","why":"3 to 10 word label explaining why this passage helps"}]}
- "book" must be one of: ${allowedBooks.map(b => `"${b.tag}"`).join(', ')}.
- "p" must be the exact paragraph number shown in [TAG:p] above (never greater than ${currentBook.maxP} for CUR).
- "citations" may be [] if no specific passage jump is helpful.`;
}

function parseAnswerPayload(rawText) {
  try {
    const v = parse(rawText);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  // Fallback if model replied in plain prose instead of JSON
  const cleaned = String(rawText ?? '').trim();
  if (cleaned) return { answer: cleaned, citations: [] };
  throw { code: 'invalid_json', detail: 'Empty assistant response' };
}

export function createChat({ store, series, read, log = () => {} }) {
  async function loadBook(id, { full = false, cutoff = null, tag = 'CUR', isPrevious = false, seriesPos = 1 } = {}) {
    const key = ROOT + id;
    const book = await store.get(key);
    if (!book || book.kind !== 'file') return null;
    const chunks = await store.list(key + '/chunks');
    const blocks = chunks.sort((a, b) => a.id < b.id ? -1 : 1).flatMap(c => c.data?.b || []);
    if (!blocks.length) return null;

    // Current book NEVER defaults to full text: if cutoff is omitted, clamp to saved reading position (pos || 0).
    const rawCut = full ? blocks.length - 1 : (Number.isInteger(cutoff) ? cutoff : (Number.isInteger(book.pos) ? book.pos : 0));
    const maxP = Math.max(0, Math.min(blocks.length - 1, rawCut));
    // Hard slice strictly at maxP so later paragraphs never enter memory/search/prompts
    const texts = blocks.slice(0, maxP + 1).map(cleanBlock);
    const chapters = (Array.isArray(book.chapters) ? book.chapters : []).filter(c => c.at <= maxP);
    const [mem, atlas] = await Promise.all([
      store.get(key + '/mem/looks').catch(() => null),
      store.get(key + '/mem/atlas').catch(() => null)
    ]);
    return {
      id,
      tag,
      title: book.title || 'Untitled',
      author: book.author || '',
      isPrevious: !!isPrevious,
      seriesPos,
      totalBlocks: blocks.length,
      maxP,
      texts,
      chapters,
      mem: mem || { looks: [] },
      atlas: atlas || { lines: [], places: [], links: [] }
    };
  }

  async function answer({ bookId, at, question, history = [], includePrevious = true, reader, dir, signal, onStep = () => {} }) {
    const q = String(question ?? '').trim().slice(0, 4000);
    if (!q) throw Object.assign(new Error('Please enter a question.'), { status: 400 });

    onStep('Loading your place in the book…');
    const rel = await series.contextFor(bookId);
    const prevIds = includePrevious !== false ? rel.previous : [];
    const seriesName = rel.series?.name || '';

    const cur = await loadBook(bookId, {
      full: false,
      cutoff: Number.isInteger(at) ? at : null,
      tag: 'CUR',
      isPrevious: false,
      seriesPos: rel.index >= 0 ? rel.index + 1 : 1
    });
    if (!cur) throw Object.assign(new Error('Book not found.'), { status: 404 });

    const prevBooks = [];
    for (let i = 0; i < prevIds.length; i++) {
      const pb = await loadBook(prevIds[i], {
        full: true,
        tag: `BK${i + 1}`,
        isPrevious: true,
        seriesPos: i + 1
      });
      if (pb) prevBooks.push(pb);
    }

    const allowedBooks = [...prevBooks, cur];
    const totalChars = allowedBooks.reduce((sum, bk) => sum + bk.texts.reduce((s, t) => s + t.length + 14, 0), 0);
    const histText = formatHistory(history);
    const scope = {
      bookId: cur.id,
      at: cur.maxP,
      chapter: chapterAt(cur.chapters, cur.maxP),
      percent: Math.max(1, Math.min(100, Math.round(((cur.maxP + 1) / Math.max(1, cur.totalBlocks)) * 100))),
      seriesName,
      previousBooks: prevBooks.map(b => ({ id: b.id, title: b.title, pos: b.seriesPos })),
      laterHiddenCount: rel.later.length
    };

    let raw;
    if (totalChars <= DIRECT_LIMIT) {
      onStep(prevBooks.length ? `Reading up to your page + ${prevBooks.length} previous ${prevBooks.length === 1 ? 'book' : 'books'}…` : 'Reading up to your page…');
      const prompt = buildChatPrompt({
        allowedBooks,
        currentBook: cur,
        seriesName,
        fullText: buildFullTextDump(allowedBooks),
        history: histText,
        question: q,
        allowNeedMore: false
      });
      raw = await read(prompt, { dir, signal, urgent: true, reader });
    } else {
      onStep(prevBooks.length ? `Searching what you've read + ${prevBooks.length} previous ${prevBooks.length === 1 ? 'book' : 'books'}…` : 'Searching what you\'ve read so far…');
      const index = buildIndex(allowedBooks);
      const immediate = buildImmediateWindow(cur, RECENT_BUDGET);
      const exclude = new Map([[cur.tag, new Set(immediate.excluded)]]);

      // Combine user question + recent history + local entities around current reading spot
      const recentTail = cur.texts.slice(Math.max(0, cur.maxP - 8), cur.maxP + 1).join('\n');
      const localEntities = extractPhrases(recentTail).slice(0, 10).join(' ');
      const recentHist = (Array.isArray(history) ? history : []).slice(-4).map(m => String(m?.text || '')).join(' ');
      const preferPrevious = prevBooks.length > 0 && (
        /\b(book\s*1|book\s*one|first\s+book|previous\s+book|earlier\s+book|last\s+book|before\s+this\s+book|上一部|第一部|前一部|上一本|第一本)\b/i.test(q) ||
        prevBooks.some(b => b.title.length >= 3 && plainer(q).toLowerCase().includes(plainer(b.title).toLowerCase()))
      );

      const windows = retrieveWindows(index, allowedBooks, [
        { text: q, weight: 3.0 },
        { text: recentHist, weight: 0.7 },
        { text: localEntities, weight: 0.4 }
      ], { maxChars: RETRIEVAL_BUDGET, exclude, preferPrevious });

      // Mark already-included paragraphs so a 2nd pass fetches genuinely new text
      for (const w of windows) {
        if (!exclude.has(w.book.tag)) exclude.set(w.book.tag, new Set());
        for (let i = w.from; i <= w.to; i++) exclude.get(w.book.tag).add(i);
      }

      const outlines = formatChapterOutlines(allowedBooks);
      const notes = formatCuratedNotes(allowedBooks, NOTES_BUDGET);
      const excerpts = windows.map(w => formatWindow(w.book, w.from, w.to)).filter(Boolean).join('\n\n');

      onStep('Thinking about your question…');
      const prompt1 = buildChatPrompt({
        allowedBooks,
        currentBook: cur,
        seriesName,
        outlines,
        notes,
        immediate: immediate.formatted,
        excerpts,
        history: histText,
        question: q,
        allowNeedMore: true
      });
      raw = await read(prompt1, { dir, signal, urgent: true, reader });
      const v1 = parseAnswerPayload(raw);

      if (v1?.need_more && typeof v1.need_more === 'object') {
        const extraBlocks = [];
        let extraChars = 0;
        const queries = (Array.isArray(v1.need_more.queries) ? v1.need_more.queries : [])
          .map(s => String(s ?? '').trim()).filter(Boolean).slice(0, 4);
        const reads = (Array.isArray(v1.need_more.reads) ? v1.need_more.reads : []).slice(0, 2);

        const asksPrev = reads.some(r => String(r?.book || '').toUpperCase().startsWith('BK'));
        onStep(asksPrev ? 'Checking earlier book in the series…' : 'Checking more earlier passages…');

        // 1. Honor explicit chapter/paragraph range reads (strictly clamped to [0 .. bk.maxP])
        const byTag = new Map(allowedBooks.map(bk => [bk.tag.toUpperCase(), bk]));
        for (const r of reads) {
          const bk = byTag.get(String(r?.book || '').trim().toUpperCase());
          if (!bk) continue;
          const from = Math.max(0, Math.min(bk.maxP, Number.isInteger(+r?.from) ? +r.from : 0));
          const to = Math.max(from, Math.min(bk.maxP, Number.isInteger(+r?.to) ? +r.to : from + 30, from + 50));
          const formatted = formatWindow(bk, from, to);
          if (formatted && extraChars + formatted.length <= EXTRA_BUDGET) {
            extraBlocks.push(formatted);
            extraChars += formatted.length;
            if (!exclude.has(bk.tag)) exclude.set(bk.tag, new Set());
            for (let i = from; i <= to; i++) exclude.get(bk.tag).add(i);
          }
        }

        // 2. Run additional targeted BM25 queries
        if (queries.length && extraChars < EXTRA_BUDGET - 2000) {
          const moreWindows = retrieveWindows(
            index,
            allowedBooks,
            queries.map(text => ({ text, weight: 2.5 })),
            { maxChars: EXTRA_BUDGET - extraChars, exclude, preferPrevious: preferPrevious || asksPrev }
          );
          for (const w of moreWindows) {
            const formatted = formatWindow(w.book, w.from, w.to);
            if (formatted) extraBlocks.push(formatted);
          }
        }

        onStep('Writing spoiler-free answer…');
        const prompt2 = buildChatPrompt({
          allowedBooks,
          currentBook: cur,
          seriesName,
          outlines,
          notes,
          immediate: immediate.formatted,
          excerpts,
          extraExcerpts: extraBlocks.join('\n\n') || '(No additional matching passages found within what you have read so far.)',
          history: histText,
          question: q,
          allowNeedMore: false
        });
        raw = await read(prompt2, { dir, signal, urgent: true, reader });
      }
    }

    const parsed = parseAnswerPayload(raw);
    const answerText = String(parsed?.answer || '').trim() || 'I could not find an answer in the text up to your current page.';
    const citations = verifyCitations(parsed?.citations, allowedBooks);

    log(`chat answered "${cur.title}" @ p.${cur.maxP} (+${prevBooks.length} prev): ${citations.length} citations`);
    return { answer: answerText, citations, scope };
  }

  return { answer };
}
