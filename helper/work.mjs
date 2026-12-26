// Illustrates whole books in the background: scans the text for scenes and recurring people and places, then paints
// from the reader's position forward. Everything is saved as it is made, so a restart carries on where it stopped.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';

const ROOT = 'data/users/me/', NAMES = { codex: 'Codex', agy: 'Antigravity', claude: 'Claude' };
// The first complete JSON value in an answer. Some tools add words around it, or give the same answer twice.
export const parse = t => {
  t = String(t ?? ''); let tries = 0;
  for (let i = t.search(/[{[]/); i >= 0 && tries < 20; tries++) {
    let deep = 0, quoted = false, k = i; for (; k < t.length; k++) { const c = t[k]; if (quoted) { if (c === '\\') k++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true; else if (c === '{' || c === '[') deep++; else if ((c === '}' || c === ']') && !--deep) break; }
    if (k >= t.length) break;                      // cut short: a piece of it must not pass for the whole
    try { return JSON.parse(t.slice(i, k + 1)); } catch {}
    const n = t.slice(i + 1).search(/[{[]/); i = n < 0 ? -1 : i + 1 + n;
  }
  throw { code: 'invalid_json' };
};

// the page's own rules and wording, so both sides always agree
// The owner's private.js, if there is one: beside the library, where an upgrade leaves it alone, or beside the page.
export async function ownRules(...dirs) { for (const d of dirs.reverse()) { try { return await fs.readFile(path.join(d, 'private.js'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; } } return ''; }
export async function rules(site, data) { const own = await ownRules(site, data);
  const code = [own, ...await Promise.all(['art.js', 'plan.js', 'ai.js', 'story.js'].map(f => fs.readFile(path.join(site, f), 'utf8')))].join('\n'); return new Function(code + '\nreturn { Art, Plan, Ask, Story };')(); }

// agy's picture limit is not in its usage figures: about 100 in five hours. Background painting stops at half of that,
// so the pictures the reader asks for always have room.
// Several books share one steady line, a few pictures an hour. First what the reader will reach soon, then a comfortable
// stretch ahead in the same book, then the first stretch of each other book, then the rest of them.
const WINDOW = 5 * 3600000, HOUR = 3600000, SOON = 40000, AHEAD = 110000;   // characters of text: 110000 is a little over an hour of reading
const STEPS = [{ reading: true, far: SOON, share: 50, hourly: Infinity, at: 2 }, { reading: true, far: AHEAD, share: 45, hourly: 6, at: 1 }, { far: AHEAD, share: 35, hourly: 3, at: 1 }, { far: Infinity, share: 35, hourly: 3, at: 1 }];

// A picture is a painting, a clear drawing, or a calm painting with numbers. A passage shows one; another can wait in `other`.
const kindOf = s => !s ? '' : s.svg ? (s.parts ? 'clear' : 'paint') : s.img ? (s.parts ? 'mix' : 'paint') : '';
const SIDE = ['svg', 'img', 'shape', 'top', 'above', 'parts', 'doubts', 'caption', 'filled', 'by', 'brief', 'versions', 'where', 'people'], side = s => Object.fromEntries(SIDE.filter(k => s[k] || (k === 'where' && s[k] === '')).map(k => [k, s[k]]));

export async function start({ site, own, worlds, veil, store, read: ask, make: paintOne, drop, budget, log }) {
  // Everything under way can be stopped. What runs inside `under` carries its own signal, so each question to a tool ends with it.
  const signal = new AsyncLocalStorage(), running = new Set(), CUT = { code: 'cancelled' };
  const under = (book, scene, f) => {
    const ctl = new AbortController(), r = { ctl, book, scene }; running.add(r); const work = signal.run(ctl.signal, async () => f()); work.catch(() => {});
    return Promise.race([work, new Promise((_, no) => ctl.signal.addEventListener('abort', () => no(CUT)))]).finally(() => running.delete(r));
  };
  const cut = which => { for (const r of [...running]) if (which(r)) r.ctl.abort(); }, over = () => !!signal.getStore()?.aborted;
  const read = (q, o) => over() ? Promise.reject(CUT) : ask(q, { ...o, signal: signal.getStore() });
  const DESK = ROOT + 'settings/mem/desk'; let stopped = !!(await store.get(DESK).catch(() => null))?.stopped;   // all drawing, until the reader starts it again
  const PACE = ROOT + 'settings/mem/pace'; const paced = await store.get(PACE).catch(() => null); let spent = paced?.agy || [], turns = paced?.turns || [];   // turns: when background pictures were begun
  const recent = () => spent = spent.filter(t => t > Date.now() - WINDOW);
  const make = async (by, ...a) => { if (over()) throw CUT; if (by === 'agy') { recent().push(Date.now()); store.put(PACE, { agy: spent, turns }); } const [q, o] = a; return paintOne(by, q, { ...o, signal: signal.getStore() }); };
  // the plan is shared with everything else its owner does, so it is left alone from 85% on
  let asked = {}; const room = async who => { if (!(asked[who]?.at > Date.now() - 5 * 60000)) { const b = await budget(who).catch(() => null); asked[who] = { at: Date.now(), ok: !!b && b.now < 85 && b.week < 85 }; } return asked[who].ok; };
  const { Art, Plan, Ask, Story } = await rules(site, own);
  const open = new Map(), loaded = new Map();
  const order = () => [...loaded.values()].filter(b => !b.gone && !b.off && b.plan.mode !== 'tap').sort((a, b) => (b.since - a.since));
  const reading = () => order()[0], line = () => { const [r, ...l] = order(); return r ? [r, ...l.sort((a, b) => (b.plan.rank || 0) - (a.plan.rank || 0) || b.since - a.since)] : []; };
  // One desk for all books: it decides what is read and painted next, so many books never run at once.
  let again = null, painting = 0, looking = false, rest = 0;
  async function look() {                          // one picture at a time, every book, also those that are not being drawn
    if (looking || stopped || Date.now() < rest) return; looking = true;
    try { for (const b of [...line(), ...[...loaded.values()].filter(b => b.plan.mode === 'tap' && !b.off)]) { while (!b.gone && !stopped && await under(b, null, () => b.sweep())); while (!b.gone && !stopped && await under(b, null, () => b.gather())); } } catch (e) { if (e?.code === 'cancelled') return; rest = Date.now() + 10 * 60000; log('looking over old pictures stopped for now:', e?.code || e?.message); } finally { looking = false; }
  }
  function desk() {
    clearTimeout(again); if (stopped) return; const all = line(), r = all[0]; if (!r) { look(); again = setTimeout(desk, 5 * 60000); return; }
    const stuck = b => (b.paused && !b.paused.until) || all.some(o => o.paused?.until && o.plan.by === b.plan.by), free = all.filter(b => !stuck(b));   // books on one painter share its limit
    for (const b of free) { const g = b.nextScan(), any = all.some(o => o.scanning.size || o.styling); if (b !== r && any) break; if (!g && b.book.style) continue; if (!b.ready()) break; if (g) b.study(g); if (b === r && b.scanning.size < 2 && b.nextScan()) b.study(b.nextScan()); break; }
    turns = turns.filter(t => t > Date.now() - HOUR);
    next: for (let go = true; go;) {
      go = false;
      for (const k of STEPS) {
        if (painting >= k.at || turns.length >= k.hourly) continue;
        for (const b of k.reading ? free.filter(b => b === r) : free) {
          if (!b.book.style || (b.plan.by === 'agy' && b.book.pic !== 'clear' && recent().length >= k.share)) continue; const s = b.nextScene(k.far); if (!s) continue;
          turns.push(Date.now()); store.put(PACE, { agy: spent, turns }); painting++; b.begin(s, false).finally(() => { painting--; desk(); }); go = true; continue next;
        }
      }
    }
    look();
    again = setTimeout(desk, 5 * 60000);           // when an hour or a share is used up, it looks again
  }

  class Book {
    constructor(id) { this.id = id; this.key = ROOT + id; this.doing = new Map(); this.begun = new Map(); this.scanning = new Set(); this.first = []; this.fails = 0; this.secs = []; this.made = 0; this.changed = new Map(); this.lost = new Map(); this.settling = new Map(); this.memAt = 0; this.saveMem = Promise.resolve(); }
    async load() {
      this.book = await store.get(this.key); if (!this.book || this.book.kind !== 'file') throw { code: 'gone' };
      this.blocks = (await store.list(this.key + '/chunks')).sort((a, b) => a.id < b.id ? -1 : 1).flatMap(c => c.data.b); if (this.blocks.length < this.book.total) throw { code: 'unfinished' };
      this.scenes = new Map((await store.list(this.key + '/scenes')).map(s => [s.id, { ...s.data, id: s.id }])); for (const s of this.scenes.values()) if (s.fixing) { s.fixing = false; await store.put(`${this.key}/scenes/${s.id}`, s); }
      this.mem = { looks: [], designs: {}, done: [], sheets: {}, rooms: {}, plans: {}, ...await store.get(this.key + '/mem/looks') }; this.parts = Plan.parts(this.book, this.blocks); this.atlas = { lines: [], links: [], places: [], faces: {}, done: [], ...await store.get(this.key + '/mem/atlas') }; if (this.atlas.rule !== 2) { this.atlas.rule = 2; this.atlas.done = []; } this.atlasAt = Date.now(); this.faces = new Map();
      for (const [n, v] of Object.entries(this.mem.sheets)) if (!v.img || Plan.isPlace(this.mem, n)) delete this.mem.sheets[n];   // half-made ones, and places: those follow their last picture instead
      this.plan = { mode: 'ahead', by: reading()?.plan.by || 'agy', at: this.book.pos || 0, ...await store.get(this.key + '/mem/work') }; if (this.plan.mode === 'all') this.plan.mode = 'ahead'; if (this.off || this.book.hold) this.plan.mode = 'tap'; loaded.set(this.id, this);
      const p = await store.get(this.key + '/mem/pause'), left = (p?.until - Date.now()) / 60000; if (left > 1 && p.why === `limit/${this.plan.by}`) this.pause(p.text, left);   // a restart does not forget a long wait
      this.first = (Array.isArray(this.plan.first) ? this.plan.first : []).filter(k => this.scenes.has(k)); this.fresh(); return this;
    }
    // agy's allowance is large, so when it paints it also reads; the usual reader steps in if it cannot
    async read(q, o = {}) { if (this.plan.by !== 'agy') return parse(await read(q, o)); try { return parse(await read(q, { ...o, reader: 'agy' })); } catch (e) { if (['rate_limited', 'cancelled'].includes(e?.code)) throw e; log(this.book.title, 'agy could not read, asking the other reader:', e?.code || '', e?.detail || ''); return parse(await read(q, o)); } }
    // the same, for an answer that is not JSON alone and takes longer to write
    // fast: the reader is waiting for this one, so Codex makes a simple one first
    async fast(q, use, o = {}) { try { return use(await read(q, { reader: 'codex', urgent: true, ...o })); } catch (e) { if (['cancelled', 'unsuitable'].includes(e?.code)) throw e; return null; } }
    async write(q, use, { first, ...o } = {}) {     // first: a tool to try before the usual one
      if (first && first !== this.plan.by && await room(first)) try { return use(await read(q, { slow: true, tier: 'complex', reader: first, ...o })); } catch (e) { if (['cancelled', 'unsuitable'].includes(e?.code)) throw e; log(this.book.title, first, 'could not draw, asking the usual one:', e?.code || '', e?.detail || ''); }
      const by = this.plan.by; if (by !== 'agy') return use(await read(q, { slow: true, tier: 'complex', reader: by, ...o })); try { return use(await read(q, { slow: true, reader: 'agy', ...o })); } catch (e) { if (['rate_limited', 'cancelled', 'unsuitable'].includes(e?.code)) throw e; log(this.book.title, 'agy could not draw, asking the other reader:', e?.code || '', e?.detail || ''); return use(await read(q, { slow: true, tier: 'complex', ...o })); } }
    touch(id) { this.changed.set(id, Date.now()); }
    keep() { this.memAt = Date.now(); return store.put(this.key + '/mem/looks', this.mem); }
    putScene(s) { this.scenes.set(s.id, s); this.touch(s.id); return store.put(`${this.key}/scenes/${s.id}`, s); }
    fresh() { for (const s of this.scenes.values()) if (/could not draw this one/.test(s.failed || '') || (s.tries && !s.failed && !this.has(s))) { s.tries = 0; delete s.failed; this.putScene(s); } }   // what failed while a tool was down gets another chance
    get since() { return Math.max(this.plan.read || 0, this.book.opened || 0); }     // when it was last read
    async set(p) {
      if (this.off) p = { at: p.at, by: p.by };       // the page may ask for more; this book never draws
      const was = JSON.stringify(this.plan); for (const [k, ok] of [['at', Number.isInteger(p.at)], ['mode', ['ahead', 'tap'].includes(p.mode)], ['by', !!NAMES[p.by]]]) if (ok) this.plan[k] = p[k];
      if (p.at !== undefined) this.plan.read = Date.now(); if (p.atlas === true) { this.plan.atlas = true; rest = 0; this.missedLegs = {}; } if (p.next) { this.plan.rank = Date.now(); }
      if (p.mode === 'ahead' && this.book.hold) { delete this.book.hold; await store.merge(this.key, { hold: undefined }); } if (this.book.hold) this.plan.mode = 'tap';   // a locked book opens only when its reader says so
      if (p.stop === true && this.plan.mode === 'tap') { for (const id of new Set([...[...this.begun].filter(([, v]) => v.asked).map(([id]) => id), ...this.first])) await this.stop(id, true); this.plan.faces = []; cut(r => r.book === this); }   // at once, not after the picture being drawn
      if (p.mode === 'ahead') { const l = [...this.scenes.values()].filter(s => s.stopped === 'book').sort((a, b) => a.p - b.p); for (const s of l) { delete s.stopped; await this.putScene(s); } this.first.push(...l.map(s => s.id).filter(k => !this.first.includes(k))); this.keepLine(); }
      if (this.paused && JSON.parse(was).by !== this.plan.by) { this.paused = null; this.fails = 0; clearTimeout(this.wake); this.fresh(); }       // another painter has its own limit
      if (p.resume) { for (const b of loaded.values()) if (b !== this && b.plan.by === this.plan.by && (b.paused?.trouble || b.paused?.signin)) { b.paused = null; b.fails = 0; clearTimeout(b.wake); b.fresh(); }   // one painter for all of them
        this.paused = null; this.fails = 0; this.outages = 0; clearTimeout(this.wake); this.fresh(); }
      if (Array.isArray(p.redo)) for (const id of p.redo.slice(0, 40)) { const s = this.scenes.get(id); if (s && kindOf(s) === 'mix') { s.redo = true; s.tries = 0; delete s.failed; delete s.stopped; await this.putScene(s); } }   // painted again, the old one stays until then
      if (['clear', 'paint', 'mix'].includes(p.pic)) await this.kind(p.pic);
      if (JSON.stringify(this.plan) !== was) await store.put(this.key + '/mem/work', this.plan); this.pump();
    }
    pause(text, minutes, why, soft) { const kind = why === 'trouble' || why === 'signin' ? { [why]: true } : {}; this.paused = { text, until: minutes ? Date.now() + minutes * 60000 : 0, ...(soft ? { soft } : {}), ...kind };   // soft: only background drawing waits
      if (why && minutes > 30 && !kind.trouble && !kind.signin) store.put(this.key + '/mem/pause', { ...this.paused, why }); log(this.book.title, 'paused:', text); clearTimeout(this.wake); if (minutes) this.wake = setTimeout(() => { this.paused = null; this.fails = 0; if (kind.trouble || kind.signin) this.fresh(); this.pump(); }, minutes * 60000); }
    trouble(e, who) {
      log(this.book.title, who, e?.code || e?.message, e?.detail || ''); if (this.gone) return; const n = NAMES[e?.who] || NAMES[who];
      if (e?.code === 'cancelled') return; if (e?.code === 'rate_limited') { const m = Math.max(5, e.minutes || 30); if (this.paused?.until > Date.now() + m * 60000) return; this.pause(`${n} has reached its usage limit.`, m, `limit/${this.plan.by}`); }
      else if (e?.code === 'session_expired') this.pause(`${n} is not signed in on the Mac. Once it is, drawing goes on by itself.`, 15, 'signin');
      else if (++this.fails >= 4 && !this.paused?.trouble) this.pause(`${n} isn't working right now.`, Math.min(120, 10 * 2 ** (this.outages = (this.outages || 0) + 1, this.outages - 1)), 'trouble');     // it tries again by itself, less often each time
    }
    // ---- what comes next
    limit(far) { let i = this.plan.at, n = 0; while (i < this.blocks.length && n < far) n += this.blocks[i++].length; return i; }
    nextScan() {                                   // up to three neighbouring parts at a time, forward from the reader, then what lies behind
      if (stopped || this.plan.mode === 'tap' || this.paused || this.scanning.size >= 2) return null; const todo = k => k < this.parts.length && !this.mem.done.includes(this.parts[k][0]) && !this.scanning.has(k), here = Math.max(0, this.parts.findIndex(([a, z]) => this.plan.at >= a && this.plan.at < z));   // reading is cheap, so the whole book is read either way
      const order = [...this.parts.keys()].filter(k => k >= here).concat([...this.parts.keys()].filter(k => k < here)), k = order.find(todo); if (k === undefined) return null;
      const g = [k]; while (g.length < (this.mem.done.length ? 3 : 1) && todo(g.at(-1) + 1) && order.includes(g.at(-1) + 1)) g.push(g.at(-1) + 1); return g;   // the very first is short, so pictures start soon
    }
    get off() { return Plan.off({ id: this.id, title: this.book?.title }); }
    may(s) { return !this.book.placesOnly || s.kind === 'place' || !!s.asked; }   // what the reader asked for is drawn too, as an empty place
    async careful() { if (this.book.placesOnly) return; this.book.placesOnly = true; await store.merge(this.key, { placesOnly: true }); this.mem.looks = this.mem.looks.filter(l => l.kind === 'place'); this.mem.designs = {}; this.mem.sheets = {}; await this.keep(); log(this.book.title, 'places only from here on'); }
    has(s) { return !!(s.img || s.svg); }
    // In a book of calm paintings, older pictures near the reader are made again (the old one waits in `other`), and then
    // seen from above. A picture the reader has gone back to is left alone.
    // Claude has no painter, so by itself it only draws what has no picture yet, never over a painting.
    due(s) { return !this.has(s) || (this.book.pic === 'mix' && this.plan.by !== 'claude' && (kindOf(s) === 'mix' ? (!!s.above && !s.top) || this.dated(s) : kindOf(s.other) !== 'mix')); }
    // Places that come back get a written record of how they look and what has changed, so every picture shows the same place.
    lasting(s) { return (s.who || []).filter(w => Plan.isPlace(this.mem, w) && [...this.scenes.values()].filter(o => !o.skip && (o.who || []).some(x => Plan.isPlace(this.mem, x) && Plan.samePlace(x, w))).length > 1).slice(0, 2); }
    // painted before those records were kept, or while people were still left out, or asked for again
    dated(s) { return !!s.redo || (s.where === undefined && this.lasting(s).length > 0) || (!s.people && !this.book.placesOnly && (s.who || []).some(w => !Plan.isPlace(this.mem, w) && !Plan.isThing(this.mem, w))); }
    async room(w, s) {
      const key = Object.keys(this.mem.rooms).find(k => Plan.samePlace(k, w)) || w, from = Plan.story(this.book, this.mem, s.p), l = this.mem.rooms[key] ||= [], name = key.replace(/^(the|a|an) /i, '');
      let was = l.filter(r => r.at >= from && r.at <= s.p).at(-1) || null, i = was?.at ?? from; const first = i;
      while (i < s.p) { let t = ''; while (i < s.p && t.length < 90000) t += Plan.words(this.blocks[i++].slice(1)) + '\n'; if (t.includes(name)) was = { ...Ask.readTrack(await this.read(Ask.track(this.book, name, was, t), { slow: true })), at: i }; }
      if (was && was.at > first) { this.mem.rooms[key] = [...(this.mem.rooms[key] || []).filter(r => r.at !== was.at), was].sort((a, b) => a.at - b.at).slice(-12); await this.keep(); } return was && { name: key, fixed: was.fixed, now: was.now };
    }
    // Would this be painted beside another scene of the same place or person whose look is only now being settled? Then it waits.
    clash(s) {
      const names = s.who || [], places = names.filter(w => Plan.isPlace(this.mem, w)), known = w => [...this.scenes.values()].some(o => o.img && o.q <= s.q && (o.who || []).some(x => Plan.samePlace(x, w)));
      if (Object.entries(this.mem.sheets).some(([n, v]) => v.busy && names.some(w => Plan.same(n, w)))) return true;
      return places.some(w => !known(w) && [...this.doing.keys()].some(id => (this.scenes.get(id)?.who || []).some(x => Plan.isPlace(this.mem, x) && Plan.samePlace(x, w))));
    }
    asked() { while (this.first.length) { const s = this.scenes.get(this.first[0]); if (s && this.due(s) && !s.skip && !s.stopped && !this.doing.has(s.id)) return s; this.first.shift(); } return null; }
    // what was asked for is kept, so a restart does not forget it
    keepLine() { const l = [...[...this.begun].filter(([, v]) => v.asked).map(([id]) => id), ...this.first], now = [...new Set(l)]; if (JSON.stringify(now) === JSON.stringify(this.plan.first || [])) return; this.plan.first = now; store.put(this.key + '/mem/work', this.plan); }
    step(id, text) { if (over() || !this.doing.has(id)) return; this.doing.set(id, text); const b = this.begun.get(id); if (b) b.stepAt = Date.now(); }
    // in the order they will be drawn
    upcoming() { return [...this.scenes.values()].filter(s => this.due(s) && !s.skip && !s.stopped && !s.failed && this.may(s) && !this.doing.has(s.id) && (s.tries || 0) < 2).sort((a, b) => !!b.redo - !!a.redo || (kindOf(a) === 'mix') - (kindOf(b) === 'mix') || a.p - b.p); }
    within(s, far) { return !!s.redo || (s.q >= this.plan.at - 2 && s.p < this.limit(far)); }
    // One picture is stopped until the reader starts it. What it showed before stays.
    async stop(id, all) {
      const s = this.scenes.get(id); if (!s) return; s.stopped = all ? 'book' : true; this.first = this.first.filter(k => k !== id); await this.putScene(s); cut(r => r.book === this && r.scene === id); this.keepLine();
    }
    async go(id) {
      const s = this.scenes.get(id); if (!s) return; if (!this.may(s)) throw { status: 400, message: 'Only places are drawn in this book.' }; delete s.stopped; delete s.failed; delete s.skip; s.tries = 0; await this.putScene(s); if (!this.doing.has(id)) this.first = [id, ...this.first.filter(k => k !== id)];
      if (this.paused && (!this.paused.until || this.paused.trouble || this.paused.signin)) { this.paused = null; this.fails = 0; } this.keepLine(); this.pump();
    }
    nextScene(far) {
      if (stopped || this.plan.mode === 'tap' || this.paused) return null; return this.upcoming().find(s => this.within(s, far) && !this.first.includes(s.id) && !this.clash(s)) || null;
    }
    ready() {                                      // every book needs its style first
      if (this.book.style) return true; if (!this.styling) this.styling = under(this, null, () => this.pickStyle()).catch(e => this.trouble(e, 'codex')).finally(() => { this.styling = null; if (this.book.style || this.paused) this.pump(); else setTimeout(() => this.pump(), 5000); }); return false;
    }
    study(g) { for (const k of g) this.scanning.add(k); under(this, null, () => this.scan(g)).then(() => { this.fails = 0; }, e => this.trouble(e, 'codex')).finally(() => { for (const k of g) this.scanning.delete(k); setTimeout(() => this.pump(), this.fails ? 5000 : 0); }); }
    begin(s, asked) {
      const id = s.id, t = Date.now(), look = () => { const x = this.scenes.get(id); return x ? [x.img, x.top?.img, x.svg?.length, x.other?.img].join() : ''; }, was = look(); this.doing.set(id, 'Reading the passage…'); this.begun.set(id, { at: t, stepAt: t, asked: !!asked || this.wanted === id }); this.wanted = null; this.keepLine();
      return under(this, id, () => this.draw(s, asked)).then(async () => { this.fails = 0; this.outages = 0; const x = this.scenes.get(id); if (x && look() !== was && !this.gone) { x.done = Date.now(); x.took = Math.round((x.done - t) / 1000); await this.putScene(x); } }, e => this.missed(id, e, asked || this.begun.get(id)?.asked)).finally(() => { this.doing.delete(id); this.begun.delete(id); this.keepLine(); this.touch(id); setTimeout(() => this.pump(), this.fails ? 4000 : 0); }); }
    // Pictures from before the rule on revolting things are looked at once, one by one. One that shows such a thing is
    // blurred at once, and made again as a calm picture if this book is being drawn.
    async sweep() {
      const DOC = this.key + '/mem/clean'; const RULE = 2; if (!this.clean) { const d = await store.get(DOC); this.clean = d?.rule === RULE ? d.seen : []; }   // a stricter rule looks at everything again
      const seen = this.clean, of = s => [s, s.other].flatMap(x => x ? [x.img, x.top?.img, ...Object.values(x.versions || {}).map(v => v.img)] : []).filter(Boolean);
      for (const s of [...this.scenes.values()].sort((a, b) => a.p - b.p)) for (const img of of(s)) if (!seen.includes(img)) {
        const ask = () => this.read(Ask.inspect(false), { pic: img }).catch(e => { if (['gone', 'ENOENT'].includes(e?.code)) return { gross: false }; throw e; }); let v = await ask(); if (typeof v?.gross !== 'boolean') v = await ask(); if (this.gone) return false;
        if (v?.gross !== false) { const { name: soft, whole } = await veil(img, v), now = this.scenes.get(s.id); if (now) { const next = JSON.parse(JSON.stringify(now).replaceAll(img, soft)); if (whole && this.plan.mode !== 'tap' && this.book.pic === 'mix') { next.redo = true; next.tries = 0; } for (const k of Object.keys(now)) delete now[k]; await this.putScene(Object.assign(now, next)); } seen.push(soft); log(this.book.title, whole ? 'blurred all of a picture of' : 'blurred part of a picture of', s.id); setTimeout(() => this.pump()); }
        else seen.push(img); const used = new Set([...this.scenes.values()].flatMap(of)); this.clean = seen.filter(i => used.has(i)); await store.put(DOC, { rule: RULE, seen: this.clean }); return true;
      }
      return false;
    }
    // ---- what the book says about its people and places, for the character pages and the map
    keepAtlas() { this.atlasAt = Date.now(); return store.put(this.key + '/mem/atlas', this.atlas); }
    // The next stretch to collect from: up to three parts that have been scanned, nearest behind the reader first, then a little ahead.
    nextLeg() {
      if (this.off || this.paused || (this.plan.mode === 'tap' && !this.plan.atlas)) return null; const here = Math.max(0, this.parts.findIndex(([a, z]) => this.plan.at >= a && this.plan.at < z)), far = this.limit(SOON);
      const todo = k => k >= 0 && k < this.parts.length && !this.atlas.done.includes(this.parts[k][0]) && (this.plan.atlas || this.mem.done.includes(this.parts[k][0])) && this.parts[k][0] < far && (this.missedLegs?.[this.parts[k][0]] || 0) < 2;
      const k = [...this.parts.keys()].sort((a, b) => (a > here) - (b > here) || (a > here ? a - b : b - a)).find(todo); if (k === undefined) return null;
      const g = [k]; while (g.length < 3 && (k > here ? todo(g.at(-1) + 1) : todo(g[0] - 1)) && Plan.story(this.book, this.mem, this.parts[g[0]][0]) === Plan.story(this.book, this.mem, this.parts[k > here ? g.at(-1) + 1 : g[0] - 1][0])) k > here ? g.push(g.at(-1) + 1) : g.unshift(g[0] - 1); return g;
    }
    async gather() {
      const g = this.nextLeg(); if ((!g || this.parts[g[0]][0] > this.plan.at) && await this.liken()) return true; if (!g || this.parts[g[0]][0] > this.plan.at) { if (await this.settle() || await this.cast()) return true; } if (!g) return false; const a = this.parts[g[0]][0], z = this.parts[g.at(-1)][1], none = !!this.book.placesOnly, start = Plan.story(this.book, this.mem, a), mine = l => l.filter(x => Plan.story(this.book, this.mem, x.at) === start);
      try {
        const looks = mine(this.mem.looks), names = [...new Set([...looks.filter(l => l.kind === 'person').map(l => l.name), ...mine(this.atlas.lines).map(l => l.name)])], spots = [...new Set([...looks.filter(l => l.kind === 'place').map(l => l.name), ...mine(this.atlas.links).flatMap(l => [l.a, l.b])])];
        const got = Story.take(await this.read(Story.ask(this.book, this.blocks, a, z, none ? [] : names, spots), { slow: true }), this.blocks, a, z); if (none || this.book.placesOnly) got.lines = [];
        const { all, text } = Story.doubt(got, this.blocks), sure = all.length ? Story.kept(got, all, await this.read(text, { slow: true })) : got; if (this.gone) return false;
        for (const k of ['lines', 'links', 'places']) this.atlas[k] = [...this.atlas[k].filter(x => x.at < a || x.at >= z), ...sure[k]].sort((x, y) => x.at - y.at);
        this.atlas.done.push(...g.map(k => this.parts[k][0])); await this.keepAtlas(); log(this.book.title, `people and places collected, paragraphs ${a} to ${z}: ${all.length} found, ${sure.lines.length + sure.links.length + sure.places.length} sure`); return true;
      } catch (e) { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; this.missedLegs ??= {}; for (const k of g) this.missedLegs[this.parts[k][0]] = (this.missedLegs[this.parts[k][0]] || 0) + 1; log(this.book.title, 'could not collect people and places:', e?.code || e?.message, e?.detail || ''); return true; }
    }
    // The ground under the map. Real names are looked up and checked once. Where nothing is real, one land is painted per story,
    // when the reader is in it and it has places to stand on.
    async settle() {
      if (this.book.hold && !this.plan.atlas) return false;
      const from = Plan.story(this.book, this.mem, this.plan.at), end = Math.min(this.limit(SOON), this.book.chapters.find(c => this.mem.separate && c.at > from)?.at ?? Infinity), g = (this.atlas.grounds ??= {})[from] ||= { real: {}, asked: [] }, first = new Map(), put = (n, at) => { if (at >= from && at < end && !(first.get(n) <= at)) first.set(n, at); };
      for (const l of this.mem.looks) if (l.kind === 'place') put(l.name, l.at); for (const l of this.atlas.places) put(l.name, l.at); for (const l of this.atlas.links) { put(l.a, l.at); put(l.b, l.at); }
      // g.bodies: names that mean a whole world. g.worlds: the worlds in use, with their map, or false if there is no open one.
      g.bodies ??= {}; g.worlds ??= {}; const lists = {}, later = e => { this.lookAt = Date.now() + 20 * 60000; log(this.book.title, 'could not look up places, trying again later:', e?.message || e?.code); }, wait = () => this.lookAt > Date.now();
      const used = () => [...new Set([...Object.values(g.bodies), ...Object.values(g.real).map(r => r.w), ...(g.placed || []).map(l => l.w).filter(Boolean)])], open = async w => { const m = await worlds.load(w); if (m) lists[w] = m; g.worlds[w] = m ? { name: m.name, img: m.img, km: m.km, credit: m.credit } : false; };
      // A world that the book only speaks of is no place on the map, but its places are known by name from then on.
      const upTo = Math.min(end, this.blocks.length); if (g.heardTo !== upTo && !wait()) try { g.heard = await worlds.heard(this.blocks.slice(from, upTo).map(b => Plan.words(b.slice(1))).join('\n')); g.heardTo = upTo; } catch (e) { later(e); }
      for (const w of g.heard || []) if (!used().includes(w) && !wait()) try { const m = await worlds.load(w); if (m) { lists[w] = m; if (!(g.lists ||= []).includes(w)) { g.lists.push(w); g.asked = g.asked.filter(n => g.real[n] || g.bodies[n]); await this.keepAtlas(); } } } catch (e) { later(e); }
      for (const w of ['earth', ...used()]) try { if (w === 'earth') lists.earth = await worlds.load(w); if (used().includes(w) && !(wait() && !g.worlds[w])) { const had = g.worlds[w]; await open(w); if (g.worlds[w] && !had && w !== 'earth' && !g.lists?.includes(w)) { g.asked = g.asked.filter(n => g.real[n] || g.bodies[n]); await this.keepAtlas(); } } } catch (e) { later(e); }      // names from before this world was known are asked about once more
      const fresh = [...first].filter(([n]) => !g.asked.includes(n)); if (fresh.length && !wait()) {
        const list = [], names = []; for (const [n] of fresh) try {      // when the looking up of single names has to wait, the lists still serve
          if (names.length > 29) break;
          const b = Story.big(n) && await worlds.world(n), l = b ? [{ name: n, w: b.key, real: b.name, body: true }] : []; l.push(...Story.candidates(n, lists)); if (!l.length) { if (this.findAt > Date.now()) continue; try { l.push(...(await worlds.find(n)).map(x => Story.candidate(n, 'earth', 'Earth', x))); } catch (e) { this.findAt = Date.now() + 20 * 60000; log(this.book.title, 'could not look up a name, trying again later:', e?.message || e?.code); continue; } } list.push(...l.slice(0, 6)); names.push(n);
        } catch (e) { later(e); break; }
        if (names.length) {
          const about = [...new Set(list.map(x => x.name))].map(n => [n, Plan.words(this.blocks[first.get(n)].slice(1)).slice(0, 700)]);
          if (list.length) { const v = await this.read(Story.pin(Plan.within(this.book, this.mem, this.plan.at), about, list), { slow: true }); if (!Array.isArray(v?.same) && (g.missed = (g.missed || 0) + 1) % 3) { await this.keepAtlas(); return true; } for (const i of v?.same || []) { const x = list[i - 1]; if (!x || g.real[x.name] || g.bodies[x.name]) continue; if (x.body) g.bodies[x.name] = x.w; else { const { name, on, ...r } = x; g.real[name] = r; } } }
          g.asked.push(...names); await this.keepAtlas(); if (list.length) log(this.book.title, `real places: ${Object.keys(g.real).length + Object.keys(g.bodies).length} known, ${about.length} names looked at`); return true;
        }
      }
      const maps = used().filter(w => g.worlds[w]).map(w => ({ img: g.worlds[w].img })); if (JSON.stringify(maps) !== JSON.stringify(g.maps || [])) { g.maps = maps; await this.keepAtlas(); }   // named here, so that the apps keep them for reading offline
      if (g.rule !== 3) Object.assign(g, { rule: 3, looked: [], placed: [] });
      const on = used().filter(w => g.worlds[w]), real = Object.keys(g.real).filter(n => on.includes(g.real[n].w)), own = [...first.keys()].filter(n => !real.includes(n) && !g.bodies[n]), looked = new Set(g.looked ||= []), low = real.map(n => n.toLowerCase()), read = this.parts.filter(([a]) => this.atlas.done.includes(a)).flatMap(([a, z]) => [...Array(z - a).keys()].map(i => a + i)).filter(i => i >= from && i < end && !looked.has(i));
      const say = i => Plan.words(this.blocks[i].slice(1)), hit = maps.length && own.length ? read.filter(i => { const t = say(i); return low.some(n => t.toLowerCase().includes(n)) || Story.COORDS.test(t); }).slice(0, 12) : [];
      if (hit.length) {
        // What was said of a place before paragraph z. Words in the first person come first: they tell who lives there.
        const earlier = (name, z) => [...this.atlas.places.filter(l => l.name === name), ...this.atlas.links.filter(l => l.a === name || l.b === name)].filter((l, i, all) => l.at >= from && l.at < z && all.findIndex(x => x.quote === l.quote) === i).sort((a, b) => /\b(I|we|my|our)\b/i.test(b.quote) - /\b(I|we|my|our)\b/i.test(a.quote) || a.at - b.at).slice(0, 6).sort((a, b) => a.at - b.at).map(l => ({ name, at: l.at, quote: l.quote }));
        const got = Story.placed(await this.read(Story.placing(Plan.within(this.book, this.mem, this.plan.at), this.blocks, hit, own, real, on, own.flatMap(n => earlier(n, hit.at(-1))).slice(0, 60)), { slow: true }), this.blocks, hit, own, real, on), before = [...new Set(got.map(l => l.b))].flatMap(n => earlier(n, Math.max(...got.filter(l => l.b === n).map(l => l.at)))), d = Story.doubt({ lines: [], places: [], links: got }, this.blocks, before), sure = got.length ? Story.kept({ links: got }, d.all, await this.read(d.text, { slow: true })).links : [];
        (g.placed ||= []).push(...sure); g.looked.push(...hit); await this.keepAtlas(); log(this.book.title, `own places put on a real map, ${hit.length} paragraphs: ${got.length} found, ${sure.length} sure`); return true;
      }
      // The journey, once two places of the story have a true position on the same world. Only parts that speak of travel are read, each once.
      if (on.some(w => real.filter(n => g.real[n].w === w).length + new Set((g.placed || []).filter(l => l.w === w).map(l => l.b)).size > 1)) {
        if (g.wayRule !== 2) Object.assign(g, { wayRule: 2, ways: [], route: [] });
        const here = Object.fromEntries(on.filter(w => lists[w]).map(w => [w, lists[w]])), ways = new Set(g.ways ||= []), text = ([a, z]) => this.blocks.slice(a, z).map(b => Plan.words(b.slice(1))).join('\n'), todo = this.parts.filter(p => this.atlas.done.includes(p[0]) && p[0] >= from && p[0] < end && !ways.has(p[0])), go = []; let n = 0;
        for (const p of todo) { const t = text(p); if (!Story.travels(t, here)) { g.ways.push(p[0]); continue; } if (go.length && n + t.length > 24000) break; go.push(p); n += t.length; if (go.length > 3) break; }
        if (go.length) {
          const ps = go.flatMap(([a, z]) => [...Array(z - a).keys()].map(i => a + i)), all = go.map(text).join('\n'), known = real.map(n => ({ ...g.real[n], name: n })), stands = [...known, ...Object.entries(here).flatMap(([k, l]) => Story.onMap(all, l.names).map(x => Story.candidate(x[0], k, l.name, x))).filter((x, i, a) => !real.includes(x.name) && !known.some(r => r.w === x.w && r.real === x.real) && a.findIndex(y => y.name === x.name) === i)].slice(0, 40);
          const got = Story.stops(await this.read(Story.routing(Plan.within(this.book, this.mem, this.plan.at), this.blocks, ps, own.filter(n => first.get(n) <= ps.at(-1)), stands.map(x => x.name), on), { slow: true }), this.blocks, ps, own, stands, on), d = Story.doubt({ lines: [], places: [], links: got }, this.blocks), sure = got.length ? Story.kept({ links: got }, d.all, await this.read(d.text, { slow: true })).links : [];
          g.route = [...(g.route || []).filter(l => !ps.includes(l.at)), ...sure].sort((a, b) => a.at - b.at); g.ways.push(...go.map(p => p[0])); await this.keepAtlas(); log(this.book.title, `the way travelled, paragraphs ${ps[0]} to ${ps.at(-1)}: ${got.length} stops found, ${sure.length} sure`); return true;
        }
        if (todo.length) await this.keepAtlas();
      }
      if (this.book.hold || this.plan.mode === 'tap' || this.plan.by === 'claude' || (this.plan.by === 'agy' && recent().length >= 35)) return false;
      const k = Story.known({ book: this.book, blocks: this.blocks, mem: this.mem, atlas: this.atlas }, this.plan.at), lv = Story.level(k), shown = Story.view(k, lv);
      if (!g.img && !g.off && !(g.tried >= 6) && !(g.next > Date.now()) && !Object.keys(g.real).length && first.size >= 4 && !Object.entries(g.worlds).some(([w, m]) => m && w !== 'earth') && !((wait() || this.findAt > Date.now()) && fresh.length) && !lv?.body && (shown.nodes.length >= 2 || Story.view(k, null).nodes.length >= 2)) {
        const id = 'ground:' + from, t0 = Date.now(); this.faces.set(id, { label: 'Background of the map', at: t0, stepAt: t0, step: 'Reading what the book says…' });
        try { if (await under(this, id, async () => {
          const lines = [...k.spots.flatMap(s => s.lines.map(l => l.quote)), ...this.mem.looks.filter(l => l.kind === 'place' && l.at >= from && l.at <= this.plan.at).map(l => l.look)].slice(0, 30), v = await this.read(Story.land(Plan.within(this.book, this.mem, this.plan.at), lines)), land = String(v?.land || '').slice(0, 600); if (!land || Plan.private(land)) throw { code: 'invalid_json' };
          const f = this.faces.get(id); if (f) { f.step = `${NAMES[this.plan.by]} is painting…`; f.stepAt = Date.now(); } const p = await make(this.plan.by, Story.ground(land), { shape: 'wide', places: true }); if (this.gone) { await drop(p.img); return true; } Object.assign(g, { img: p.img, land, done: Date.now(), took: Math.round((Date.now() - t0) / 1000), at: this.plan.at }); log(this.book.title, 'ground of the map painted');
        })) return false;
        } catch (e) { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; g.tried = (g.tried || 0) + 1; g.next = Date.now() + g.tried * 2 * 3600000; log(this.book.title, 'no ground for the map:', e?.code || e?.message); } finally { this.faces.delete(id); this.touch('faces'); }
        await this.keepAtlas(); return true;
      }
      // Small painted vignettes for map places that do not yet have a scene picture, up to three at a time.
      const hasScene = s => [...this.scenes.values()].some(x => x.img && !x.skip && x.q <= this.plan.at && ((x.who || []).some(n => Plan.isPlace(this.mem, n) && s.names.some(m => Plan.samePlace(m, n) === 2)) || (x.where && s.names.some(m => Plan.samePlace(m, x.where.replace(/,.*$/, '')) === 2))));
      g.spots ??= {}; const roomLeft = this.plan.by === 'agy' ? Math.max(0, 35 - recent().length) : 3;
      const todo = lv?.body ? [] : shown.nodes.filter(s => !s.body && !s.pic && !hasScene(s) && !g.spots[s.name]?.off && !(g.spots[s.name]?.tried >= 3)).slice(0, Math.min(3, roomLeft));
      if (!todo.length) return false;
      const bookCtx = Plan.within(this.book, this.mem, this.plan.at), by = this.plan.by;
      await Promise.all(todo.map(async s => {
        const id = `spot:${from}:${s.name}`, t0 = Date.now(); this.faces.set(id, { label: `Map: ${s.name}`, at: t0, stepAt: t0, step: 'Reading what the book says…' });
        try {
          await under(this, id, async () => {
            const lookRows = this.mem.looks.filter(l => l.kind === 'place' && l.at >= from && l.at <= this.plan.at && s.names.some(m => Plan.samePlace(m, l.name) >= 1));
            const looks = lookRows.map(l => l.look).slice(0, 8);
            const v = await this.read(Story.placeOwn(bookCtx, s.name, s.lines.map(l => l.quote).slice(0, 6), looks)), desc = String(v?.place || '').slice(0, 500); if (!desc || Plan.private(desc)) throw { code: 'invalid_json' };
            const f = this.faces.get(id); if (f) { f.step = `${NAMES[by]} is painting…`; f.stepAt = Date.now(); }
            const p = await make(by, Story.spot(desc), { shape: 'wide', places: true }); if (this.gone) { await drop(p.img); return; }
            const seenAt = Math.min(this.plan.at, Math.max(from, ...s.lines.map(l => l.at), ...lookRows.map(l => l.at)));
            g.spots[s.name] = { img: p.img, desc, at: seenAt, done: Date.now(), took: Math.round((Date.now() - t0) / 1000) }; log(this.book.title, 'map vignette painted:', s.name);
          });
        } catch (e) { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; g.spots[s.name] = { ...(g.spots[s.name] || {}), tried: (g.spots[s.name]?.tried || 0) + 1 }; log(this.book.title, 'no map vignette for', s.name, ':', e?.code || e?.message); } finally { this.faces.delete(id); this.touch('faces'); }
      }));
      await this.keepAtlas(); return true;
    }
    // What a portrait shows that the book has not said, as far as the reader has come. Looked at again when more has been said.
    async liken() {
      if (this.book.placesOnly || this.off || this.paused || (this.plan.mode === 'tap' && !this.plan.atlas)) return false;
      for (const [n, v] of Object.entries(this.mem.sheets)) {
        if (!v.img || v.at > this.plan.at) continue; const p = Story.known({ book: this.book, blocks: this.blocks, mem: this.mem, atlas: this.atlas }, this.plan.at).cast.find(p => p.portrait === v.img); if (!p) continue;
        const lines = p.lines.filter(l => l.kind === 'look').map(l => l.quote), was = this.atlas.faces[n]; if (was?.img === v.img && was.lines === lines.length) continue;
        const looks = this.mem.looks.filter(l => l.at <= this.plan.at && p.names.includes(l.name)).map(l => l.look), note = Object.entries(this.mem.designs).find(([x, d]) => d.at <= this.plan.at && p.names.includes(x))?.[1].note; let r;
        try { r = Story.compared(await this.read(Story.compare(p.name, lines, note, looks, true), { pic: v.img })); } catch (e) { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; r = { chosen: [], against: [] }; }
        this.atlas.faces[n] = { ...(was?.img === v.img ? was : {}), img: v.img, lines: lines.length, ...r }; await this.keepAtlas(); return true;
      }
      return false;
    }
    // The few people that are worth a portrait unasked: the four who recur most, and up to three who look out of the ordinary.
    // Nobody else gets one until the reader asks. A person the reader stopped, or whose portrait failed, is not taken up again.
    async cast() {
      if (this.book.hold || this.book.placesOnly || this.off || this.paused || this.plan.mode === 'tap' || this.plan.by === 'claude' || (this.plan.faces || []).length || this.faces.size || (this.plan.by === 'agy' && recent().length >= 35)) return false;
      const at = this.plan.at, from = Plan.story(this.book, this.mem, at), all = Story.known({ book: this.book, blocks: this.blocks, mem: this.mem, atlas: this.atlas }, at).cast.map(p => ({ p, looks: Story.looksOf(p, this.mem, from, at) })).filter(x => x.looks.length), c = (this.atlas.cast ??= {})[from] ||= { asked: {}, stand: [] };
      const fresh = all.filter(x => !x.p.portrait && x.looks.length >= 2 && x.looks.length >= 2 * (c.asked[x.p.name] || 0)).slice(0, 25);
      if (fresh.length) { const v = await this.read(Story.standout(fresh.map(x => [x.p.name, x.looks.slice(0, 8)]))); for (const i of (Array.isArray(v?.stand) ? v.stand : []).slice(0, 3)) { const n = fresh[i - 1]?.p.name; if (n && !c.stand.includes(n)) c.stand.push(n); } for (const x of fresh) c.asked[x.p.name] = x.looks.length; await this.keepAtlas(); return true; }
      const most = all[0]?.p.times || 0, often = all.filter(x => x.p.times >= Math.max(10, most * .1)).slice(0, 4).map(x => x.p), apart = c.stand.slice(0, 3).map(n => all.find(x => x.p.names.includes(n))?.p).filter(Boolean), p = [...often, ...apart].find(p => !p.portrait && !p.later && !(this.plan.noFace || []).some(n => p.names.includes(n)));
      if (!p) return false; this.plan.auto = [p.name]; this.plan.faces = [p.name]; await store.put(this.key + '/mem/work', this.plan); this.touch('faces'); this.pump(); return false;
    }
    // A portrait the reader asked for. It is made from what the book has said by the page they are on, and it waits its turn.
    portrait(n, seen) {
      if (this.off) throw { status: 403, message: 'Pictures are turned off for this book.' }; if (this.book.placesOnly) throw { status: 400, message: 'Only places are drawn in this book.' };
      const at = Math.max(this.plan.at, Number.isInteger(seen) && seen < Math.min(this.blocks.length, this.plan.at + 80) ? seen : 0), p = this.whois(n, at); if (!p) throw { status: 400, message: 'name' }; if (p.portrait || p.later) return; delete this.faceFailed?.[p.name];
      this.plan.noFace = (this.plan.noFace || []).filter(x => !p.names.includes(x)); this.plan.auto = (this.plan.auto || []).filter(x => x !== p.name); (this.plan.faceAt ||= {})[p.name] = at;
      if (!(this.plan.faces || []).includes(p.name)) { this.plan.faces = [...(this.plan.faces || []), p.name]; store.put(this.key + '/mem/work', this.plan); } this.touch('faces'); this.pump();
    }
    whois(n, at) { const B = { book: this.book, blocks: this.blocks, mem: this.mem, atlas: this.atlas }; return Story.known(B, at).cast.find(p => p.names.includes(n)) || (Story.person(B, n, at) ? { name: n, names: [n], lines: [], portrait: '', later: false } : null); }
    unface(n, no) { this.plan.faces = (this.plan.faces || []).filter(x => x !== n); if (no) this.plan.noFace = [...new Set([...(this.plan.noFace || []), n])]; if (this.plan.faceAt) delete this.plan.faceAt[n]; this.plan.auto = (this.plan.auto || []).filter(x => x !== n); return store.put(this.key + '/mem/work', this.plan); }
    async paintFace(n) {
      const t0 = Date.now(), asked = !(this.plan.auto || []).includes(n), at = Math.max(this.plan.at, this.plan.faceAt?.[n] || 0), p = this.whois(n, at), by = this.plan.by; if (!p || p.portrait || (p.later && !asked)) return; if (by === 'claude') throw { code: 'no_painter' };
      await this.setting({ p: at }); const book = Plan.within(this.book, this.mem, at), lines = p.lines.map(l => l.quote), looks = this.mem.looks.filter(l => l.at >= Plan.story(this.book, this.mem, at) && l.at <= at && p.names.includes(l.name)).map(l => l.look), note = Object.entries(this.mem.designs).find(([x, d]) => d.at <= at && p.names.includes(x))?.[1].note;
      const id = 'face:' + n, step = t => { const f = this.faces.get(id); if (f) { f.step = t; f.stepAt = Date.now(); } }, say = async () => { const v = await this.read(Story.own(p.name, lines, looks)); if (v?.unsuitable === true || !Array.isArray(v?.facts)) throw { code: 'unsuitable' }; return v.facts.map(x => String(x).slice(0, 200)).filter(x => x && !Plan.private(x)).slice(0, 14); };
      step('Reading what the book says…'); const facts = [...new Set([...looks, ...lines.length ? await say() : []])]; let img = '', r = null;
      for (let k = 0; k < 2; k++) {
        step(k ? 'Correcting the portrait…' : `${NAMES[by]} is painting…`); const v = await make(by, Ask.sheet(book, p.name, facts, note) + (r ? `\n\nTHE LAST VERSION HAD THIS WRONG, do not repeat it:\n${r.against.map(x => '- ' + x).join('\n')}` : ''), { shape: 'tall' }); if (img) await drop(img); img = v.img; if (over()) { await drop(img); return; }
        step('Checking it against the text…'); r = Story.compared(await this.read(Story.compare(p.name, lines, note, looks, true), { pic: img })); if (!r.against.length) break;
      }
      if (this.gone) return; this.mem.sheets[p.name] = { img, at, ...(asked ? { asked: true } : {}) }; this.atlas.faces[p.name] = { img, lines: p.lines.filter(l => l.kind === 'look').length, ...r, done: Date.now(), took: Math.round((Date.now() - t0) / 1000), at }; await this.keep(); await this.keepAtlas(); this.touch('faces');
    }
    nextFace() {
      const n = (this.plan.faces || [])[0]; if (!n || this.faces.size || !this.ready()) return; const id = 'face:' + n, t = Date.now(); this.faces.set(id, { name: n, at: t, stepAt: t, step: 'Reading what the book says…' });
      under(this, id, () => this.paintFace(n)).then(() => { delete this.faceFailed?.[n]; return this.unface(n); }, async e => { if (e?.code === 'cancelled') return; if (!['rate_limited', 'session_expired'].includes(e?.code)) { (this.faceFailed ??= {})[n] = e?.code === 'unsuitable' ? 'This is not a portrait the reader will draw.' : e?.code === 'no_painter' ? 'Claude has no painter. Choose another one under Painted by.' : 'The portrait did not work this time.'; await this.unface(n, true); } if (!['unsuitable', 'no_painter'].includes(e?.code)) this.trouble(e, this.plan.by); }).finally(() => { this.faces.delete(id); this.touch('faces'); setTimeout(() => this.pump(), 1000); });
    }
    pump() {                                       // what the reader asked for starts at once; the rest waits its turn at the desk
      if (this.off) { this.first = []; return; } if (stopped) return;
      if (!this.gone && !(this.paused && !this.paused.soft) && this.first.length && this.ready()) for (let s; this.doing.size < 3 && (s = this.asked());) { this.first.shift(); this.wanted = s.id; this.begin(s, !s.calm && !this.has(s)); }
      if (!this.gone && !(this.paused && !this.paused.soft)) this.nextFace(); desk();
    }
    missed(id, e, asked) {                         // a picture that was already there stays
      const s = this.scenes.get(id), who = this.plan.by, back = () => { if (s && !this.has(s) && (s.other?.img || s.other?.svg)) { Object.assign(s, s.other); delete s.other; } };   // the painting that was there returns
      if (e?.code === 'cancelled' && s && !s.stopped && !s.skip && asked && this.due(s) && !this.gone && !this.first.includes(id)) this.first.unshift(id);   // stopped with everything else: first in line when drawing starts again
      if (s?.fixing) { s.fixing = false; delete s.doubts; }   // shown before its check was over: then it says it is unchecked
      if (e?.code === 'unsuitable') { if (!s) return; if (asked) { s.failed = 'This passage is not one the reader will draw.'; s.tries = 2; for (const k of ['img', 'svg', 'parts', 'doubts', 'fixing']) delete s[k]; back(); } else if (this.has(s)) s.tries = 2; else s.skip = true; log(this.book.title, 'passage left out'); return this.putScene(s); }
      if (s && !['rate_limited', 'session_expired', 'cancelled'].includes(e?.code)) { s.tries = (s.tries || 0) + 1; if (s.tries >= 2) s.failed = `${NAMES[who]} could not draw this one.`; if (s.tries >= 2) back(); this.putScene(s); } this.trouble(e, who); }
    async pickStyle() { const g = Ask.checkStyle(await this.read(Ask.style(this.book, Plan.opening(this.book, this.blocks)))); this.book.style = g.style; this.book.guide = { why: g.why, world: g.world, palette: g.palette }; await store.merge(this.key, { style: this.book.style, guide: this.book.guide }); this.mem.separate = g.separate; if (g.placesOnly) await this.careful(); await this.keep(); }
    // In a collection every story has its own setting, worked out once, when its first picture is due
    async setting(s) {
      if (this.mem.separate === undefined) this.mem.separate = this.book.chapters.length > 3 && Ask.checkStyle(await this.read(Ask.style(this.book, Plan.opening(this.book, this.blocks)))).separate;
      const k = Plan.story(this.book, this.mem, s.p); if (!this.mem.separate || this.mem.stories?.[k]) return; this.settings ??= {};
      await (this.settings[k] ??= (async () => { let t = '', i = k; while (i < this.blocks.length && t.length < 5000) t += Plan.words(this.blocks[i++].slice(1)) + '\n'; const g = Ask.checkStyle(await this.read(Ask.setting(this.book, this.book.chapters.find(c => c.at === k)?.title || '', t))); (this.mem.stories ??= {})[k] = { world: g.world, palette: g.palette }; await this.keep(); })().finally(() => { delete this.settings[k]; }));
    }
    async scan(g) {
      if (this.off) throw { code: 'cancelled' };
      const pic = this.book.pic, a = this.parts[g[0]][0], z = this.parts[g.at(-1)][1], known = [...new Set(this.mem.looks.map(l => l.name))];
      const v = Ask.checkFind(await this.read(Ask.find(this.book, this.blocks, a, z, known)), this.blocks, a, z, g.length * 5); if (this.gone || pic !== this.book.pic) return;
      if (v.placesOnly) await this.careful(); this.mem.looks.push(...v.looks.filter(l => (!this.book.placesOnly || l.kind === 'place') && !this.mem.looks.some(o => o.name === l.name && o.at === l.at))); this.mem.looks.sort((x, y) => x.at - y.at); this.mem.done.push(...g.map(k => this.parts[k][0]));
      for (const s of v.scenes) if (![...this.scenes.values()].some(o => !o.pick && o.p <= s.q && o.q >= s.p)) { s.id = `s${s.p}-${s.q}`; await this.putScene(s); } await this.keep();
    }
    // ---- one picture
    sheetFor(name, at) { const from = Plan.story(this.book, this.mem, at); return Object.entries(this.mem.sheets).find(([n, v]) => Plan.same(n, name) && v.img && v.at >= from && v.at <= at); }
    async sheets(c, s, by, only) {                  // only: people, not places
      const known = this.book.placesOnly ? [] : Plan.recurring(this.mem, this.scenes.values()), out = [];
      for (const w of c.who.filter(w => !Plan.isPlace(this.mem, w) && known.some(k => Plan.same(k, w))).slice(0, 2)) {
        const looks = c.looks.filter(l => Plan.same(l.name, w)).map(l => l.look);
        const note = c.designs.find(d => Plan.same(d.name, w))?.note; if (!this.sheetFor(w, s.q) && (looks.length || (only && note)) && !Object.entries(this.mem.sheets).some(([n, v]) => Plan.same(n, w) && (v.busy || v.at < Plan.story(this.book, this.mem, s.q)))) {
          this.mem.sheets[w] = { busy: true, at: s.q };
          try { this.step(s.id, 'Painting someone who appears often…'); const v = await make(by, Ask.sheet(c.book, w, looks, note), { shape: 'tall' }); this.mem.sheets[w] = { img: v.img, at: s.q }; await this.keep(); } catch (e) { delete this.mem.sheets[w]; throw e; }
        }
        const f = this.sheetFor(w, s.q); if (f) out.push({ name: w, img: f[1].img });
      }
      if (only) return out; const spots = c.who.filter(w => Plan.isPlace(this.mem, w)), earlier = [...this.scenes.values()].filter(o => o.img && o.id !== s.id && o.q <= s.q && o.p >= Plan.story(this.book, this.mem, s.p)).sort((a, b) => b.q - a.q);
      let spot, was; for (const alike of [2, 1]) for (const w of spots) if (!was && (was = earlier.find(o => (o.who || []).some(x => Plan.isPlace(this.mem, x) && Plan.samePlace(x, w) >= alike)))) spot = w;
      if (was) out.push({ name: spot, img: was.img, place: true });
      return out;
    }
    async draw(s, asked) {
      if (this.off) throw { code: 'cancelled' };
      const by = this.plan.by, t = Date.now(); if (Plan.private(s.title)) throw { code: 'unsuitable' }; await this.setting(s); const was = this.book.placesOnly, c = Plan.context(this, s);
      if (!asked && this.made % 4 === 0) { const b = await budget(by).catch(() => null); if (b && (b.now >= 85 || b.week >= 85)) { this.pause(`${NAMES[by]} has used ${b.now >= 85 ? b.now + '% of its current' : b.week + '% of its weekly'} allowance, so background drawing is waiting to leave you the rest.`, 30, '', true); return; } }
      if (this.book.pic === 'clear' || (this.book.pic === 'mix' && by === 'claude')) return this.clear(s, c, was, t, asked);   // Claude has no painter
      if (this.book.pic === 'mix') return this.mix(s, c, was, t, asked);
      let d;
      if (by === 'claude') { this.step(s.id, 'Claude is drawing…'); Ask.passed(await this.read(Ask.check(c.whole, false)), false); const x = await read(Ask.draw(c), { reader: 'claude', tier: 'complex' }), none = Ask.readDrawing(x).unsuitable, a = x.indexOf('<svg'), z = x.lastIndexOf('</svg>'); if (none) throw { code: 'unsuitable' }; if (a < 0 || z < a) throw { code: 'no_drawing' }; let m = {}; try { m = parse(x.slice(0, a)); } catch {} d = { svg: x.slice(a, z + 6), caption: Plan.words(m.caption).slice(0, 300), filled: Array.isArray(m.filled) ? m.filled.map(String).slice(0, 6) : [], designs: m.designs || {} }; }
      else {
        const b = Ask.checkBrief(await this.read(Ask.brief(c))); if (b.unsuitable) throw { code: 'unsuitable' }; if (!b.scene) throw { code: 'invalid_json' }; const refs = await this.sheets(c, s, by); if (this.gone) return; if (was !== this.book.placesOnly) throw { code: 'cancelled' };
        this.step(s.id, `${NAMES[by]} is painting…`); d = { ...b, ...await make(by, Ask.canvas(c.book, b), { shape: b.shape, refs, places: this.book.placesOnly }) };
      }
      const now = this.scenes.get(s.id); if (this.gone || over() || !now || now.skip) return; const v = d.img ? { img: d.img, shape: d.shape } : { svg: d.svg };
      Object.assign(now, { ...v, by, caption: d.caption, filled: d.filled, brief: d.scene ? { scene: d.scene, shape: d.shape, designs: d.designs, ...(this.mem.separate ? { guide: c.book.guide } : {}) } : null, versions: { ...now.versions, [by]: { ...v, secs: d.secs || Math.round((Date.now() - t) / 1000) } } }); delete now.failed; delete now.tries;
      Plan.learn(this.mem, now, d.designs); await this.putScene(now); await this.keep(); if (!this.book.cover) { this.book.cover = now.id; await store.merge(this.key, { cover: now.id }); }
      this.made++; this.secs.push(Math.round((Date.now() - t) / 1000)); if (this.secs.length > 30) this.secs.shift(); log(this.book.title, by, `picture ${this.made} in ${this.secs.at(-1)} s`);
    }
    // A plain drawing with its parts tied to the words. Words only go in and out, so it uses none of a painter's picture limit.
    async clear(s, c, was, t, asked) {
      const places = !!this.book.placesOnly, by = this.plan.by, wish = s.wish || '', secs = () => Math.round((Date.now() - t) / 1000); Ask.passed(await this.read(Ask.check([c.whole, wish].join('\n'), false), { urgent: asked }), false); if (asked) log(this.book.title, `checked after ${secs()} s`);
      const use = x => Ask.readExplain(x, c.passage), look = x => Ask.mistakes(parse(x), places), svg = d => ({ svg: d.svg }); let quick = asked, first = false;
      // someone waiting gets a first drawing from Codex in a minute or two; the corrections, and all that is drawn ahead, go to agy, which costs less
      const draw = async last => { const d = quick && await this.fast(Ask.explain(c, wish, last, true), use, { slow: true }); if (d) return d; quick = false; return this.write(Ask.explain(c, wish, last), use); };
      const check = async d => (quick && await this.fast(Ask.proof(c.said, d), look, svg(d))) || this.write(Ask.proof(c.said, d), look, svg(d));
      const review = (d, wrong) => this.write(Ask.proof(c.said, d, wrong), look, svg(d));
      const show = async (d, fixing) => {
        quick = false;
        const now = this.scenes.get(s.id); if (this.gone || over() || !now || now.skip) return false; if (was !== this.book.placesOnly) throw { code: 'cancelled' };
        const v = { svg: d.svg, parts: d.parts, by, caption: d.caption, filled: d.filled, doubts: Ask.doubts(d) }; if (now.img && now.other?.parts) { now.other = v; await this.putScene(now); return true; }   // the reader has gone back to the painting
        if (now.img) now.other = side(now);      // a painting is never lost to a drawing: it waits behind it
        for (const k of ['img', 'shape', 'brief', 'versions', 'failed', 'tries', 'wish', 'more', 'calm']) delete now[k]; Object.assign(now, v, { fixing }); if (asked && !first) { first = true; log(this.book.title, `shown after ${secs()} s`); } await this.putScene(now);
        if (!this.book.cover) { this.book.cover = now.id; await store.merge(this.key, { cover: now.id }); } return true;
      };
      this.step(s.id, 'Drawing it clearly…'); const d = await Ask.settle({ draw, check, review, show, tries: asked ? 2 : 3 }); if (!d) return;
      this.made++; this.secs.push(Math.round((Date.now() - t) / 1000)); if (this.secs.length > 30) this.secs.shift(); log(this.book.title, by, `clear drawing ${this.made} in ${this.secs.at(-1)} s, ${d.wrong.length} left: ${d.wrong.map(x => x.kind + ' ' + x.tell).join(' | ')}`);
    }
    // A calm painting with a few numbers, then the same scene from above. Each is checked by eye against the words and
    // corrected once if something in it is wrong, missing or made up, because the reader cannot tell. Someone waiting
    // sees the first before its check is over; the second only appears once it is checked.
    async mix(s, c, was, t, asked) {
      const places = !!this.book.placesOnly, by = this.plan.by, wish = s.wish || '', secs = () => Math.round((Date.now() - t) / 1000), made = [], live = () => { const now = this.scenes.get(s.id); if (was !== this.book.placesOnly) throw { code: 'cancelled' }; return this.gone || over() || !now || now.skip ? null : now; };
      const calm = now => kindOf(now) === 'mix' ? now : kindOf(now.other) === 'mix' ? now.other : null;   // where this scene's calm painting is now: shown, or waiting behind another
      let more0 = null; const paint = async (o, last, more) => { const { img, gross } = await make(by, Ask.calm(c.book, o, last?.gross ? null : last?.wrong, !!more?.plan) + (last?.gross ? '\n\nMOST IMPORTANT: the last version showed something revolting in detail. Paint that thing only as a soft, blurred smudge.' : ''), { shape: 'wide', places, ...(last && !last.gross ? { base: last.img } : more || more0) }); made.push(img); return { ...o, img, gross, wrong: [] }; };
      const judge = (d, earlier) => this.read(Ask.proof(c.said, d, earlier, Ask.rooms(c)), { pic: d.img, urgent: asked }), proof = async (d, earlier) => Ask.mistakes(Ask.amend(d, await judge(d, earlier)), places);
      const check = o => async d => { this.step(s.id, 'Checking it against the text…'); const [f, v] = await Promise.all([this.read(Ask.find1(o), { pic: d.img, urgent: asked }), judge(d)]); d.parts = Ask.readFound(f, o); const wrong = Ask.mistakes(Ask.amend(d, v), places); return d.gross ? [...wrong, { kind: 'gross', fix: 'Blur what is revolting.', tell: '' }] : wrong; };
      const tidy = async () => { const now = this.scenes.get(s.id), kept = [now, now?.other].flatMap(x => [x?.img, x?.top?.img]); for (const i of [...made, ...gone]) if (!kept.includes(i)) await drop(i); };
      let redo = kindOf(s) === 'mix' && this.dated(s); if (redo && !s.redo && s.where !== undefined) { const v = await this.read(Ask.lost(c.said), { pic: s.img }); if (!(+v?.there > 0 && +v?.shown < +v.there)) { redo = false; s.people = true; await this.putScene(s); } }
      const gone = redo ? [s.img, s.top?.img].filter(Boolean) : []; let turn = null; const freed = () => { if (!turn) return; if (this.settling.get(turn.where) === turn.p) this.settling.delete(turn.where); turn.done(); turn = null; };
      let pass = () => {}; const gate = this.gate; if (!asked) this.gate = new Promise(r => pass = r);     // passages are planned one after another, so a later one knows what an earlier one settled
      try {
        if (!asked) { this.step(s.id, 'Waiting for the picture before it…'); await gate; this.step(s.id, 'Reading the passage…'); }
        const names = this.lasting(s); c.rooms = []; for (const w of names) { const r = await this.room(w, s).catch(e => { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; log(this.book.title, 'no record of a place:', e?.code || e?.message); return null; }); if (r && !c.rooms.some(x => x.name === r.name)) c.rooms.push(r); }
        if (c.rooms.length) c.designs = c.designs.filter(d => !c.rooms.some(r => Plan.samePlace(r.name, d.name)));      // older notes on it may be out of date
        const from = Plan.story(this.book, this.mem, s.p), before = [...this.scenes.values()].filter(o => o.id !== s.id && o.where && o.p >= from && o.q <= s.q && calm(o) && !o.fixing).sort((a, b) => a.p - b.p); c.wheres = [...new Set([...before.map(o => o.where), ...this.settling.keys()])].slice(0, 12);
        if (kindOf(s) !== 'mix' || redo) {
          Ask.passed(await this.read(Ask.check([c.whole, wish].join('\n'), false), { urgent: asked }), false); const o = Ask.readOutline(await this.read(Ask.outline(c, wish), { urgent: asked }), c.passage), old = this.has(s) && !redo ? side(s) : null;
          if (o.where) { if (!asked) await this.settling.get(o.where); turn = { where: o.where }; turn.p = new Promise(r => turn.done = r); this.settling.set(o.where, turn.p); } pass();      // the first picture of a place settles how it looks
          const twin = o.where && [...this.scenes.values()].filter(x => x.id !== s.id && x.where === o.where && x.p >= from && x.p < s.q + 60 && calm(x) && !x.fixing).sort((a, b) => (a.p > s.q) - (b.p > s.q) || a.p - b.p)[0];     // an earlier picture of the place, or one from a little further on if it was painted first
          
          Plan.learn(this.mem, s, o.people, true); for (const [name, note] of Object.entries(o.people)) { if (!c.who.includes(name)) c.who.push(name); if (!c.designs.some(d => d.name === name)) c.designs.push({ name, note }); } await this.keep();
          const refs = [...await this.sheets({ ...c, who: Object.keys(o.people) }, s, by, true).catch(e => { if (['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) throw e; log(this.book.title, 'no reference picture of a person:', e?.code || e?.message); return []; }), ...(twin ? [{ name: o.where, img: calm(twin).img, place: true }] : [])]; if (refs.length) more0 = { refs };
          const show = async (d, fixing) => {
            const now = live(); if (!now) return false; const v = { img: d.img, shape: 'wide', parts: d.parts, by, caption: d.caption, filled: d.filled, doubts: Ask.doubts(d), above: o.above, where: o.where, people: true }, back = made.includes(now.other?.img);
            if (back) now.other = v; else { if (old && !now.other) now.other = old; for (const k of [...SIDE, 'failed', 'tries', 'wish', 'calm', 'redo']) delete now[k]; Object.assign(now, v); }   // back: the reader has gone back to the other one
            now.fixing = fixing; if (fixing && made.length === 1 && asked && !d.wrong.length) log(this.book.title, `shown after ${secs()} s`); await this.putScene(now);
            if (!this.book.cover) { this.book.cover = now.id; await store.merge(this.key, { cover: now.id }); } return true;
          };
          const draw = async last => { this.step(s.id, 'Painting it…'); const d = await paint(o, last); if (asked && !last && !await show(d, true)) throw { code: 'cancelled' }; return d; };
          const d = await Ask.settle({ draw, check: check(o), review: proof, show, tries: 1, enough: 2 }); freed(); if (!d) return;
          this.made++; this.secs.push(secs()); if (this.secs.length > 30) this.secs.shift(); log(this.book.title, by, `calm painting ${this.made} in ${this.secs.at(-1)} s, ${made.length} painted, ${d.wrong.length} left: ${d.wrong.map(x => x.kind + ' ' + x.tell).join(' | ')}`);
        }
        pass(); const now = live(); if (!now || !calm(now)?.above || calm(now).top) return; const n = made.length, at = calm(now).where; c.layout = at && this.mem.plans[at]?.at <= s.q && this.mem.plans[at].at >= from ? this.mem.plans[at].svg : '';
        this.step(s.id, 'Working out the view from above…');
        // A clear drawing settles where things stand. It is checked first, and the painting keeps its arrangement.
        const use = x => Ask.readExplain(x, c.passage), look = x => Ask.mistakes(parse(x), places), clear = kindOf(now.other) === 'clear' ? { ...now.other, covers: (now.other.doubts || []).find(x => x.kind === 'covers')?.tell } : null;
        const plan = clear || await Ask.settle({ draw: last => this.write(Ask.explain(c, '', last), use, { first: 'claude' }), check: d => this.write(Ask.proof(c.said, d, null, Ask.rooms(c)), x => { Ask.amend(d, parse(x)); return look(x); }, { svg: d.svg }), review: async d => d.wrong, show: async () => !!live(), tries: 2 }); if (!plan) return; if (at && !this.mem.plans[at] && plan.svg.length < 14000) { this.mem.plans[at] = { svg: plan.svg, at: s.q }; await this.keep(); } const o = { ...calm(now), parts: plan.parts, scene: '', covers: plan.covers };
        const show = async d => { const now = live(), to = now && calm(now); if (!to) return false; to.top = { img: d.img, shape: 'wide', parts: d.parts, doubts: Ask.doubts(d) }; await this.putScene(now); return true; };
        const d = await Ask.settle({ draw: last => this.step(s.id, 'Painting it from above…') || paint(o, last, { plan: plan.svg, refs: [{ name: at || 'the place in this scene', img: calm(live() || now).img, same: true }] }), check: check(o), review: proof, show: (d, fixing) => fixing || show(d), tries: 1, enough: 2 }); if (d) log(this.book.title, by, `from above in ${secs()} s, ${made.length - n} painted, ${d.wrong.length} left: ${d.wrong.map(x => x.kind + ' ' + x.tell).join(' | ')}`);
      } catch (e) {
        const now = this.scenes.get(s.id); if (now && kindOf(now) === 'mix' && !now.fixing && (made.includes(now.img) || !redo) && !['cancelled', 'rate_limited', 'session_expired'].includes(e?.code)) { now.above = false; await this.putScene(now); log(this.book.title, 'no view from above:', e?.code || e?.message, e?.detail || ''); return; }   // the first picture is good; only the second failed
        if (e?.code === 'unsuitable' && made.includes(now?.img)) { for (const k of [...SIDE, 'fixing']) delete now[k]; if (now.other) { Object.assign(now, now.other); delete now.other; } } throw e;
      } finally { pass(); freed(); await tidy(); }
    }
    // Another kind of picture picks its passages by another rule, so the book is read again. Finished pictures stay.
    async kind(pic) {
      if ((this.book.pic || 'paint') === pic) return; const long = k => ['clear', 'mix'].includes(k), same = long(this.book.pic) && long(pic); this.book.pic = pic; await store.merge(this.key, { pic }); if (same) return; this.mem.done = [];   // both of those want long descriptions
      for (const s of [...this.scenes.values()]) if (!this.has(s) && !s.skip && !this.doing.has(s.id)) { this.scenes.delete(s.id); this.lost.set(s.id, Date.now()); await store.del(`${this.key}/scenes/${s.id}`); } await this.keep();
    }
    get waiting() { return this.paused?.until && this.paused.until < Date.now() ? null : this.paused; }     // the Mac may have slept past the end of it
    // What the list of drawings shows for this book.
    tasks(place) {
      const line = s => ({ id: s.id, p: s.p, name: Plan.title(this.blocks, s), ...(this.has(s) ? { again: true } : {}) }), l = [...this.scenes.values()].filter(s => !s.skip && (this.has(s) || this.may(s))), tap = this.plan.mode === 'tap', next = tap ? [] : this.upcoming().filter(s => !this.first.includes(s.id)), soon = next.filter(s => this.within(s, AHEAD));
      return { id: this.id, title: this.book.title, off: this.off, mode: this.plan.mode, held: !!this.book.hold, place, paused: this.waiting, parts: this.parts.length, scanned: this.mem.done.length, scanning: this.scanning.size, found: l.length, drawn: l.filter(s => this.has(s)).length, old: this.old(l),
        now: [...this.doing].map(([id, step]) => { const s = this.scenes.get(id), b = this.begun.get(id); return s && { ...line(s), step, at: b?.at, stepAt: b?.stepAt, asked: !!b?.asked }; }).filter(Boolean).concat([...this.faces].map(([id, f]) => ({ id, p: this.plan.at, name: f.label || `Portrait: ${f.name}`, step: f.step, at: f.at, stepAt: f.stepAt, asked: !f.label && !(this.plan.auto || []).includes(f.name) }))),
        queue: [...this.first.map(k => this.scenes.get(k)).filter(s => s && !this.doing.has(s.id)).map(s => ({ ...line(s), asked: true })), ...(this.plan.faces || []).filter(n => !this.faces.has('face:' + n)).map(n => ({ id: 'face:' + n, p: this.plan.at, name: `Portrait: ${n}`, asked: !(this.plan.auto || []).includes(n) })), ...soon.slice(0, 40).map(line)], more: Math.max(0, soon.length - 40), later: next.length - soon.length,
        halted: l.filter(s => s.stopped && this.due(s)).sort((a, b) => a.p - b.p).slice(0, 40).map(line).concat(Object.entries(this.atlas.grounds || {}).filter(([, g]) => g.off && !g.img).map(([n]) => ({ id: 'ground:' + n, p: this.plan.at, name: 'Background of the map' }))).concat(Object.entries(this.atlas.grounds || {}).flatMap(([n, g]) => Object.entries(g.spots || {}).filter(([, v]) => v?.off && !v.img).map(([k]) => ({ id: `spot:${n}:${k}`, p: this.plan.at, name: `Map: ${k}` })))), failed: l.filter(s => s.failed && !s.stopped && !this.doing.has(s.id) && !this.first.includes(s.id)).sort((a, b) => a.p - b.p).slice(0, 40).map(s => ({ ...line(s), why: s.failed })).concat(Object.entries(this.faceFailed || {}).map(([n, why]) => ({ id: 'face:' + n, p: this.plan.at, name: `Portrait: ${n}`, why }))).concat(Object.entries(this.atlas.grounds || {}).filter(([n, g]) => g.tried && !g.off && !g.img && !this.faces.has('ground:' + n)).map(([n]) => ({ id: 'ground:' + n, p: this.plan.at, name: 'Background of the map', why: 'It could not be painted and checked yet. It will be tried again later.' }))),
        done: [...l.filter(s => s.done && this.has(s)).map(s => ({ ...line(s), at: s.done, took: s.took, img: s.img })), ...Object.entries(this.atlas.faces).filter(([, f]) => f.done).map(([n, f]) => ({ id: 'face:' + n, p: f.at, name: `Portrait: ${n}`, at: f.done, took: f.took, img: f.img })), ...Object.entries(this.atlas.grounds || {}).filter(([, g]) => g.img).map(([n, g]) => ({ id: 'ground:' + n, p: g.at, name: 'Background of the map', at: g.done, took: g.took, img: g.img })), ...Object.entries(this.atlas.grounds || {}).flatMap(([n, g]) => Object.entries(g.spots || {}).filter(([, v]) => v?.img).map(([k, v]) => ({ id: `spot:${n}:${k}`, p: v.at, name: `Map: ${k}`, at: v.done, took: v.took, img: v.img })))].sort((a, b) => b.at - a.at).slice(0, 20) };
    }
    old(l) { return this.book.pic === 'mix' && this.plan.mode !== 'tap' ? l.filter(s => this.has(s) && this.due(s) && kindOf(s) !== 'mix').length : 0; }   // pictures still to be repainted
    brief(place) {                                 // one line of the book list
      const l = [...this.scenes.values()].filter(s => !s.skip && (this.has(s) || this.may(s))), old = this.old(l);
      return { now: Date.now(), off: this.off, placesOnly: !!this.book.placesOnly, mode: this.plan.mode, held: !!this.book.hold, place, parts: this.parts.length, scanned: this.mem.done.length, found: l.length, drawn: l.filter(s => this.has(s)).length, old, busy: this.doing.size, scanning: this.scanning.size, paused: this.waiting, cover: this.book.cover, stopped };
    }
    state(since) {
      const l = [...this.scenes.values()].filter(s => !s.skip && (this.has(s) || this.may(s))), drawn = l.filter(s => this.has(s)).length, scanned = this.mem.done.length, avg = this.secs.length ? this.secs.reduce((a, b) => a + b, 0) / this.secs.length : 0, total = scanned ? l.length / scanned * this.parts.length : 0;
      const sheets = Object.fromEntries(Object.entries(this.mem.sheets).filter(([, v]) => v.img));
      return { now: Date.now(), off: this.off, placesOnly: !!this.book.placesOnly, mode: this.plan.mode, pic: this.book.pic || 'paint', parts: this.parts.length, scanned, found: l.length, drawn, old: this.old(l), minutes: avg ? Math.ceil((total - drawn) * avg / 3 / 60) : 0, paused: this.waiting, stopped, painting: Object.fromEntries([...this.doing, ...this.first.map(id => [id, 'Next in line…'])]), style: this.book.style, guide: this.book.guide, cover: this.book.cover, ...(since === undefined ? {} : { gone: [...this.lost].filter(([id, t]) => t >= since && !this.scenes.has(id)).map(([id]) => id), scenes: [...this.changed].filter(([, t]) => t >= since).map(([id]) => this.scenes.get(id)).filter(Boolean), mem: { designs: this.mem.designs, looks: this.memAt >= since ? this.mem.looks : undefined, sheets }, atlas: this.atlasAt >= since ? this.atlas : undefined, collecting: (this.parts[this.nextLeg()?.[0]]?.[0] ?? Infinity) <= this.plan.at, atlasOn: this.plan.mode !== 'tap' || !!this.plan.atlas, faces: { line: this.plan.faces || [], failed: this.faceFailed || {} } }) };
    }
  }
  const get = id => { if (!open.has(id)) { const p = new Book(id).load(); open.set(id, p); p.catch(() => open.delete(id)); } return open.get(id); };
  // the reader's own edits arrive as ordinary saves; keep the copy here in step
  store.watch(async (key, data) => {
    const m = key.startsWith(ROOT) && key.slice(ROOT.length).match(/^(b-[\w-]+)(?:\/scenes\/([\w-]+))?$/); if (!m) return; if (!open.has(m[1])) { if (!m[2] && data?.kind === 'file') get(m[1]).then(b => b.pump(), e => log('could not take in', m[1], e?.code || e)); return; } const b = await open.get(m[1]).catch(() => null); if (!b) return;
    if (m[2]) data ? b.scenes.set(m[2], { ...data, id: m[2] }) : b.scenes.delete(m[2]); else if (data) { const lost = Object.fromEntries(['style', 'guide', 'cover', 'placesOnly', 'pic'].filter(k => b.book[k] && (k === 'pic' ? data[k] !== b.book[k] : !data[k])).map(k => [k, b.book[k]])); if (!!data.hold !== !!b.book.hold) lost.hold = b.book.hold; b.book = { ...data, ...lost }; if (Object.keys(lost).length) await store.merge(key, lost); } else { b.gone = true; clearTimeout(b.wake); open.delete(m[1]); loaded.delete(m[1]); desk(); }
  });
  for (const d of await store.list(ROOT.slice(0, -1))) if (d.data?.kind === 'file') await get(d.id).catch(e => log('could not resume', d.id, e?.code || e)); for (const b of loaded.values()) if (b.first.length) b.pump(); desk();
  return {
    all: async () => { const out = {}; const l = line(); for (const b of loaded.values()) if (!b.gone) out[b.id] = b.brief(l.indexOf(b)); return out; },
    state: async (id, since) => (await get(id)).state(since), set: async (id, p) => { await (await get(id)).set(p || {}); return {}; },
    // everything that is drawing, waiting or done, in every book
    tasks: async () => {
      const l = line(), rank = b => { const i = l.indexOf(b); return i < 0 ? 1e6 - (b.since || 0) / 1e9 : i; }, books = [...loaded.values()].filter(b => !b.gone).sort((a, b) => rank(a) - rank(b)).map(b => b.tasks(l.indexOf(b)));
      const took = [...loaded.values()].flatMap(b => [...b.scenes.values()]).filter(s => s.done && s.took).sort((a, b) => b.done - a.done).slice(0, 12).map(s => s.took).sort((a, b) => a - b), now = Date.now(); turns = turns.filter(t => t > now - HOUR);
      const idle = !stopped && !books.some(b => b.now.length || b.scanning) && books.some(b => b.queue.length && !b.paused), rate = l[0]?.nextScene(AHEAD) ? 6 : 3, full = l[0]?.plan.by === 'agy' && recent().length >= 45;
      return { now, stopped, usual: took.length > 2 ? took[took.length >> 1] : 0, next: !idle ? 0 : full ? Math.min(...recent()) + WINDOW : turns.length >= rate ? Math.min(...turns) + HOUR : 0, books };
    },
    control: async p => { if (typeof p?.stop !== 'boolean') throw { status: 400, message: 'stop' }; stopped = p.stop; await store.put(DESK, { stopped, at: Date.now() }); log(stopped ? 'all drawing stopped by the reader' : 'drawing started again by the reader'); if (stopped) { clearTimeout(again); cut(() => true); } else { rest = 0; for (const b of loaded.values()) b.pump(); desk(); } return { stopped }; },
    one: async (id, p) => { const b = await get(id); if (b.off) throw { status: 403, message: 'Pictures are turned off for this book.' }; if (/^ground:\d+$/.test(p?.scene) && ['stop', 'go'].includes(p.do)) { const g = b.atlas.grounds?.[p.scene.slice(7)]; if (g) { g.off = p.do === 'stop'; if (!g.off) g.tried = g.next = 0; await b.keepAtlas(); } if (p.do === 'stop') cut(r => r.book === b && r.scene === p.scene); return {}; } if (/^spot:\d+:/.test(p?.scene) && ['stop', 'go'].includes(p.do)) { const [, from, ...rest] = p.scene.split(':'), k = rest.join(':'), g = b.atlas.grounds?.[from]; if (g) { const v = (g.spots ??= {})[k] ||= {}; v.off = p.do === 'stop'; if (!v.off) v.tried = 0; await b.keepAtlas(); } if (p.do === 'stop') cut(r => r.book === b && r.scene === p.scene); return {}; } if (/^face:/.test(p?.scene) && ['stop', 'go'].includes(p.do)) { const n = p.scene.slice(5); if (p.do === 'go') { b.portrait(n); return {}; } await b.unface(n, true); cut(r => r.book === b && r.scene === p.scene); return {}; } if (!b.scenes.has(p?.scene) || !['stop', 'go'].includes(p.do)) throw { status: 400, message: 'scene' }; await b[p.do](p.scene); return {}; },
    portrait: async (id, p) => { const b = await get(id); if (typeof p?.name !== 'string') throw { status: 400, message: 'name' }; b.portrait(p.name, p.at); return {}; },
    draw: async (id, s) => {
      const b = await get(id); if (b.off) throw { status: 403, message: 'Pictures are turned off for this book.' }; const n = v => Number.isInteger(v) && v >= 0 && v < b.blocks.length; if (!n(s?.p) || !n(s?.q) || s.q < s.p || s.q > s.p + 24 || (s.pick && !Plan.fits(b.blocks, s)) || Plan.text(b.blocks, s).length > 9000) throw { status: 400, message: 'scene' }; const key = Plan.key(s), now = b.scenes.get(key) || { id: key, p: s.p, q: s.q, ...(s.pick ? { pick: [...s.pick] } : {}), title: String(s.title || 'This part').slice(0, 70), kind: 'moment', who: [] };
      delete now.skip; delete now.failed; delete now.stopped; now.tries = 0; now.asked = true; if (kindOf(now) && (kindOf(now) !== (b.book.pic || 'paint') || (now.img && b.plan.by === 'claude'))) now.other = side(now); delete now.img; delete now.svg; for (const k of ['parts', 'doubts', 'fixing', 'calm', 'top', 'above']) delete now[k]; if (s.calm === true) now.calm = true; if (typeof s.wish === 'string' && s.wish) now.wish = s.wish.slice(0, 400); await b.putScene(now); if (!b.doing.has(key)) b.first = [key, ...b.first.filter(x => x !== key)]; if (b.paused && (!b.paused.until || b.paused.trouble || b.paused.signin)) { b.paused = null; b.fails = 0; } b.keepLine(); b.pump(); return {};
    },
    busy: async () => { for (const p of open.values()) { const b = await p.catch(() => null); if (b && (b.doing.size || b.scanning.size)) return true; } return false; }
  };
}
