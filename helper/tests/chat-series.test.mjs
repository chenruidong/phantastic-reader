import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseTitleSignal,
  heuristicGroups,
  mergeDetected,
  normalizeState,
  parseDetectResponse,
  previousBooksFor,
  createSeries
} from '../series.mjs';
import {
  tokenize,
  exactQuote,
  verifyCitations,
  createChat
} from '../chat.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_DIR = path.resolve(HERE, '..');

function makeMemStore(initial = {}) {
  const docs = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  return {
    docs,
    async get(p) { return docs.has(p) ? structuredClone(docs.get(p)) : null; },
    async put(p, v) { docs.set(p, structuredClone(v)); },
    async del(p) { docs.delete(p); },
    async list(prefix) {
      const pre = prefix ? prefix + '/' : '';
      const out = [];
      for (const [k, v] of docs) {
        if (k.startsWith(pre) && !k.slice(pre.length).includes('/')) {
          out.push({ id: k.slice(pre.length), data: structuredClone(v) });
        }
      }
      return out;
    }
  };
}

test('series heuristics detect English, EPUB metadata, and CJK multi-part series without grouping unrelated books', () => {
  const books = [
    { id: 'b-ep2', kind: 'file', title: 'Words of Radiance', author: 'Brandon Sanderson', seriesName: 'The Stormlight Archive', seriesIndex: 2 },
    { id: 'b-ep1', kind: 'file', title: 'The Way of Kings', author: 'Brandon Sanderson', seriesName: 'The Stormlight Archive', seriesIndex: 1 },
    { id: 'b-p2', kind: 'file', title: 'The Dark Forest (Remembrance of Earth\'s Past, #2)', author: 'Cixin Liu' },
    { id: 'b-p1', kind: 'file', title: 'The Three-Body Problem (Remembrance of Earth\'s Past, Book 1)', author: 'Cixin Liu' },
    { id: 'b-cjk1', kind: 'file', title: '三体', author: '刘慈欣' },
    { id: 'b-cjk3', kind: 'file', title: '三体3：死神永生', author: '刘慈欣' },
    { id: 'b-cjk2', kind: 'file', title: '三体2：黑暗森林', author: '刘慈欣' },
    { id: 'b-solo1', kind: 'file', title: 'The Great Gatsby', author: 'F. Scott Fitzgerald' },
    { id: 'b-solo2', kind: 'file', title: 'The Beautiful and Damned', author: 'F. Scott Fitzgerald' }
  ];

  const groups = heuristicGroups(books);
  const byBooks = id => groups.find(g => g.books.includes(id));

  assert.deepEqual(byBooks('b-ep1')?.books, ['b-ep1', 'b-ep2']);
  assert.equal(byBooks('b-ep1')?.name, 'The Stormlight Archive');

  assert.deepEqual(byBooks('b-p1')?.books, ['b-p1', 'b-p2']);
  assert.deepEqual(byBooks('b-cjk1')?.books, ['b-cjk1', 'b-cjk2', 'b-cjk3']);

  // Two standalone books by the same author starting with "The" must NOT be falsely linked
  assert.equal(byBooks('b-solo1'), undefined);
  assert.equal(byBooks('b-solo2'), undefined);
});

test('series parseTitleSignal handles parenthetical CJK parts and shared author prefixes', () => {
  const s1 = parseTitleSignal({ title: '红楼梦（上）', author: '曹雪芹' });
  const s2 = parseTitleSignal({ title: '红楼梦（下）', author: '曹雪芹' });
  assert.equal(s1.seriesName, '红楼梦');
  assert.equal(s1.order, 1);
  assert.equal(s2.order, 3);

  const hp = heuristicGroups([
    { id: 'b-hp2', kind: 'file', title: 'Harry Potter and the Chamber of Secrets', author: 'J.K. Rowling' },
    { id: 'b-hp1', kind: 'file', title: 'Harry Potter and the Philosopher\'s Stone', author: 'J.K. Rowling' }
  ]);
  assert.equal(hp.length, 1);
  assert.equal(hp[0].name, 'Harry Potter');
});

test('series user overrides (reorder, remove/unlink, custom group) are strictly preserved across re-detection', async () => {
  const store = makeMemStore({
    'data/users/me/b-1': { id: 'b-1', kind: 'file', title: 'The Fellowship of the Ring', author: 'J.R.R. Tolkien' },
    'data/users/me/b-2': { id: 'b-2', kind: 'file', title: 'The Two Towers', author: 'J.R.R. Tolkien' },
    'data/users/me/b-3': { id: 'b-3', kind: 'file', title: 'The Return of the King', author: 'J.R.R. Tolkien' },
    'data/users/me/b-solo': { id: 'b-solo', kind: 'file', title: 'The Martian', author: 'Andy Weir' }
  });

  const mockRead = async () => JSON.stringify({
    series: [{ name: 'The Lord of the Rings', books: ['b-1', 'b-2', 'b-3'] }]
  });
  const series = createSeries({ store, read: mockRead });

  // AI detect links the trilogy even with zero shared title prefix
  const detected = await series.detect();
  assert.equal(detected.groups.length, 1);
  assert.deepEqual(detected.groups[0].books, ['b-1', 'b-2', 'b-3']);

  // Reading book 2 sees book 1 as previous and hides book 3 as later
  const ctx2 = await series.contextFor('b-2');
  assert.deepEqual(ctx2.previous, ['b-1']);
  assert.deepEqual(ctx2.later, ['b-3']);

  // Adding an unrelated book must preserve the previously AI-detected auto group on incremental get()
  await store.put('data/users/me/b-extra', { id: 'b-extra', kind: 'file', title: 'Pride and Prejudice', author: 'Jane Austen' });
  const afterAdd = await series.get();
  assert.equal(afterAdd.groups.length, 1);
  assert.deepEqual(afterAdd.groups[0].books, ['b-1', 'b-2', 'b-3']);

  // User overrides order (b-2 before b-1) and removes b-3 from the series
  const edited = await series.save({
    groups: [{ id: detected.groups[0].id, name: 'My Custom LOTR Order', books: ['b-2', 'b-1'] }],
    unlinked: []
  });
  assert.equal(edited.groups[0].source, 'user');
  assert.deepEqual(edited.groups[0].books, ['b-2', 'b-1']);
  assert.ok(edited.unlinked.includes('b-3'));

  // Re-running detect MUST keep user's custom order and MUST NOT re-add unlinked b-3
  const afterRedetect = await series.detect();
  assert.equal(afterRedetect.groups.length, 1);
  assert.equal(afterRedetect.groups[0].name, 'My Custom LOTR Order');
  assert.deepEqual(afterRedetect.groups[0].books, ['b-2', 'b-1']);
  assert.ok(afterRedetect.unlinked.includes('b-3'));

  // Re-running detect with clearUnlinked: true attaches b-3 without changing the user's b-2 -> b-1 relative order
  const afterReset = await series.detect({ clearUnlinked: true });
  assert.deepEqual(afterReset.groups[0].books, ['b-2', 'b-1', 'b-3']);
});

test('chat strictly enforces spoiler boundary on current book, includes previous series books, and excludes later books', async () => {
  const b1Blocks = [
    'hChapter 1. The Silver Key',
    'pIn the harbor town of Oakhaven, Captain Mira handed young Toby a tarnished silver key.',
    'p"Never lose this key," Mira warned. "It opens the cellar beneath the Old Lighthouse."',
    'hChapter 2. The Departure',
    'pToby sailed south across the Grey Sea with the silver key tied around his neck.'
  ];
  const b2Blocks = [
    'hChapter 1. Arrival in Saltport',
    'pYears later, Toby arrived at Saltport carrying only a worn canvas satchel.',
    'pAn archivist named Jonah recognized the lighthouse crest on Toby\'s coat.',
    'hChapter 2. The Council',
    'pJonah whispered that Captain Mira had vanished near the northern reef.',
    'hChapter 3. SECRET LATE TWIST',
    'pSPOILER_FUTURE_TEXT: Jonah was secretly the traitor who sank Mira\'s ship in Chapter 3!'
  ];
  const b3Blocks = [
    'hChapter 1. The Final Crown',
    'pSPOILER_BOOK_THREE: Toby became king of the northern islands in the third book!'
  ];

  const store = makeMemStore({
    'data/users/me/b-book1': { id: 'b-book1', kind: 'file', title: 'Lanterns Book 1', author: 'A. Writer', total: b1Blocks.length, pos: 4, chapters: [{ title: 'Chapter 1. The Silver Key', at: 0 }, { title: 'Chapter 2. The Departure', at: 3 }] },
    'data/users/me/b-book1/chunks/c000': { b: b1Blocks },
    'data/users/me/b-book2': { id: 'b-book2', kind: 'file', title: 'Lanterns Book 2', author: 'A. Writer', total: b2Blocks.length, pos: 4, chapters: [{ title: 'Chapter 1. Arrival in Saltport', at: 0 }, { title: 'Chapter 2. The Council', at: 3 }, { title: 'Chapter 3. SECRET LATE TWIST', at: 5 }] },
    'data/users/me/b-book2/chunks/c000': { b: b2Blocks },
    'data/users/me/b-book3': { id: 'b-book3', kind: 'file', title: 'Lanterns Book 3', author: 'A. Writer', total: b3Blocks.length, pos: 0, chapters: [{ title: 'Chapter 1. The Final Crown', at: 0 }] },
    'data/users/me/b-book3/chunks/c000': { b: b3Blocks }
  });

  const capturedPrompts = [];
  const series = createSeries({ store, read: null });
  const chat = createChat({
    store,
    series,
    read: async prompt => {
      capturedPrompts.push(prompt);
      // Deliberately return valid citations (from BK1 and CUR<=4) PLUS illegal spoiler citations (CUR p=6 and b-book3)
      return JSON.stringify({
        answer: 'Captain Mira gave Toby a tarnished silver key in Oakhaven [1], and Jonah recently said Mira vanished near the northern reef [2].',
        citations: [
          { book: 'BK1', p: 1, q: 1, quote: 'Captain Mira handed young Toby a tarnished silver key.', why: 'Origin of the silver key' },
          { book: 'CUR', p: 4, q: 4, quote: 'Captain Mira had vanished near the northern reef.', why: 'Latest news about Mira' },
          { book: 'CUR', p: 6, q: 6, quote: 'SPOILER_FUTURE_TEXT', why: 'Illegal spoiler citation' },
          { book: 'b-book3', p: 1, q: 1, quote: 'SPOILER_BOOK_THREE', why: 'Illegal later-book citation' }
        ]
      });
    }
  });

  const res = await chat.answer({
    bookId: 'b-book2',
    at: 4,
    question: 'Remind me who Captain Mira is and what she gave Toby?'
  });

  assert.equal(capturedPrompts.length, 1);
  const sent = capturedPrompts[0];
  // Previous book 1 MUST be included
  assert.ok(sent.includes('tarnished silver key'), 'Previous book text should be in context');
  // Current book up to cutoff (p=4) MUST be included
  assert.ok(sent.includes('vanished near the northern reef'), 'Current book text up to cutoff should be in context');
  // Current book AFTER cutoff (p=5,6) MUST NEVER appear in prompt
  assert.ok(!sent.includes('SPOILER_FUTURE_TEXT'), 'Future paragraphs in current book must NEVER leak into prompt');
  assert.ok(!sent.includes('SECRET LATE TWIST'), 'Future chapter headings must NEVER leak into prompt');
  // Later book 3 MUST NEVER appear in prompt
  assert.ok(!sent.includes('SPOILER_BOOK_THREE'), 'Later book text must NEVER leak into prompt');
  assert.ok(!sent.includes('Lanterns Book 3'), 'Later book title must NEVER leak into prompt');

  // Verify citations strictly dropped both spoiler citations and kept/resolved the 2 valid ones
  assert.equal(res.citations.length, 2);
  assert.equal(res.citations[0].bookId, 'b-book1');
  assert.equal(res.citations[0].isPreviousBook, true);
  assert.equal(res.citations[0].p, 1);
  assert.equal(res.citations[0].chapter, 'Chapter 1. The Silver Key');
  assert.equal(res.citations[1].bookId, 'b-book2');
  assert.equal(res.citations[1].isPreviousBook, false);
  assert.equal(res.citations[1].p, 4);
  assert.equal(res.scope.previousBooks.length, 1);
  assert.equal(res.scope.laterHiddenCount, 1);
});

test('chat long-book retrieval supports BM25 + CJK + bounded 2nd-pass need_more clamped to spoiler cutoff', async () => {
  // Construct a >100k char book to exercise retrieval + 2nd-pass need_more
  const filler = 'pThe quiet river curved slowly past orchards, stone bridges, and pale willow trees under an autumn sky. '.repeat(3);
  const blocks = ['h第一章 红岸往事'];
  blocks.push('p叶文洁在红岸基地秘密向三体世界发送了第一条信号，并收到了来自监听员的警告。');
  for (let i = 0; i < 360; i++) blocks.push(filler + `段落编号 ${i}。`);
  blocks.push('h第二章 当前章节');
  const cutoff = blocks.length;
  blocks.push('p罗辑在雪地里忽然想起红岸基地的往事，不禁感到一阵寒意。');
  blocks.push('h第三章 未读剧透');
  blocks.push('pFUTURE_CJK_SPOILER：后来的执剑人计划完全改变了格局。');

  const store = makeMemStore({
    'data/users/me/b-long': {
      id: 'b-long',
      kind: 'file',
      title: '测试长篇',
      author: '测试作者',
      total: blocks.length,
      pos: cutoff,
      chapters: [
        { title: '第一章 红岸往事', at: 0 },
        { title: '第二章 当前章节', at: cutoff - 1 },
        { title: '第三章 未读剧透', at: cutoff + 1 }
      ]
    },
    'data/users/me/b-long/chunks/c000': { b: blocks }
  });

  let callCount = 0;
  const prompts = [];
  const series = createSeries({ store, read: null });
  const chat = createChat({
    store,
    series,
    read: async prompt => {
      prompts.push(prompt);
      callCount++;
      if (callCount === 1) {
        // Attempt an out-of-bounds read past cutoff to prove clamping works
        return JSON.stringify({
          need_more: {
            queries: ['红岸基地 监听员'],
            reads: [{ book: 'CUR', from: cutoff - 2, to: cutoff + 100 }]
          }
        });
      }
      return JSON.stringify({
        answer: '叶文洁曾在红岸基地向三体世界发送信号并收到警告 [1]。',
        citations: [{ book: 'CUR', p: 1, q: 1, quote: '叶文洁在红岸基地秘密向三体世界发送了第一条信号', why: '红岸发信记录' }]
      });
    }
  });

  const res = await chat.answer({
    bookId: 'b-long',
    at: cutoff,
    question: '叶文洁在红岸基地做了什么？'
  });

  assert.equal(callCount, 2);
  assert.ok(prompts[0].includes('叶文洁在红岸基地'), 'CJK BM25 should surface the matching paragraph on turn 1');
  assert.ok(!prompts[0].includes('FUTURE_CJK_SPOILER'));
  assert.ok(!prompts[1].includes('FUTURE_CJK_SPOILER'), 'Clamped need_more read must NEVER leak past cutoff');
  assert.equal(res.citations.length, 1);
  assert.equal(res.citations[0].p, 1);
  assert.equal(res.citations[0].chapter, '第一章 红岸往事');
});

test('chat omits cutoff defaults safely to book.pos rather than exposing full book', async () => {
  const blocks = [
    'hChapter 1',
    'pSafe early paragraph.',
    'pUNREAD_END_SPOILER at the finale.'
  ];
  const store = makeMemStore({
    'data/users/me/b-safe': { id: 'b-safe', kind: 'file', title: 'Safe Book', total: 3, pos: 1, chapters: [{ title: 'Chapter 1', at: 0 }] },
    'data/users/me/b-safe/chunks/c000': { b: blocks }
  });
  let seen = '';
  const series = createSeries({ store, read: null });
  const chat = createChat({
    store,
    series,
    read: async prompt => { seen = prompt; return JSON.stringify({ answer: 'Safe.', citations: [] }); }
  });
  await chat.answer({ bookId: 'b-safe', at: undefined, question: 'What happened?' });
  assert.ok(seen.includes('Safe early paragraph.'));
  assert.ok(!seen.includes('UNREAD_END_SPOILER'));
});

test('exactQuote snaps curly quotes and verifies citations cleanly', () => {
  const para = '“Wait,” she whispered — “don’t open the iron door yet.”';
  const hit = exactQuote(para, '"Wait," she whispered - "don\'t open the iron door yet."');
  assert.equal(hit, para);
  assert.ok(tokenize('红岸基地').includes('红岸'));
  assert.ok(tokenize('Wallfacer Project').includes('wallfacer'));
});

test('helper HTTP server serves chat.js, series.js, and /api/series endpoints on an isolated port', async () => {
  const tmpData = await fs.mkdtemp(path.join(os.tmpdir(), 'phantastic-test-'));
  const port = 18890 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(HELPER_DIR, 'helper.mjs')], {
    env: { ...process.env, PORT: String(port), DATA: tmpData, LOOKUP: 'off' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('helper failed to start')), 8000);
      child.stdout.on('data', d => { if (String(d).includes(`localhost:${port}`)) { clearTimeout(timer); resolve(); } });
      child.on('exit', code => { clearTimeout(timer); reject(new Error(`helper exited early: ${code}`)); });
    });

    const base = `http://127.0.0.1:${port}`;
    // Seed 2 books in a series via /api/db
    const putDoc = (p, body) => fetch(`${base}/api/db?path=${encodeURIComponent(p)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal((await putDoc('data/users/me/b-s1', { id: 'b-s1', kind: 'file', title: 'Dune: Book 1', author: 'Frank Herbert', total: 2, pos: 1, chapters: [{ title: 'Ch 1', at: 0 }] })).status, 200);
    assert.equal((await putDoc('data/users/me/b-s1/chunks/c000', { b: ['hCh 1', 'pPaul Atreides stood on Caladan.'] })).status, 200);
    assert.equal((await putDoc('data/users/me/b-s2', { id: 'b-s2', kind: 'file', title: 'Dune: Book 2', author: 'Frank Herbert', total: 2, pos: 0, chapters: [{ title: 'Ch 1', at: 0 }] })).status, 200);
    assert.equal((await putDoc('data/users/me/b-s2/chunks/c000', { b: ['hCh 1', 'pArrakis stretched out beneath the twin moons.'] })).status, 200);

    // GET /api/series should immediately auto-link Dune: Book 1 -> Dune: Book 2
    const serRes = await fetch(`${base}/api/series`);
    assert.equal(serRes.status, 200);
    const ser = await serRes.json();
    assert.equal(ser.groups.length, 1);
    assert.deepEqual(ser.groups[0].books, ['b-s1', 'b-s2']);

    // PUT /api/series user override reverses order
    const saveRes = await fetch(`${base}/api/series`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ groups: [{ id: ser.groups[0].id, name: 'Dune Saga', books: ['b-s2', 'b-s1'] }], unlinked: [] })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.deepEqual(saved.groups[0].books, ['b-s2', 'b-s1']);
    assert.equal(saved.groups[0].source, 'user');

    // Static assets served cleanly
    for (const asset of ['/', '/series.js', '/chat.js']) {
      const r = await fetch(`${base}${asset}`);
      assert.equal(r.status, 200, `${asset} should return 200`);
    }

    // Invalid /api/chat payload rejected with 400
    const badChat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bookId: 'invalid', question: 'hi' })
    });
    assert.equal(badChat.status, 400);
  } finally {
    child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
    await fs.rm(tmpData, { recursive: true, force: true });
  }
});
