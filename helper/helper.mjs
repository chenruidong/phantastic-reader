// Phantastic helper. Runs on the owner's Mac, serves the reader app, and draws with the
// command line tools already signed in there. No packages needed. Start: node helper.mjs
//   PORT   local port (default 8893; only this computer can reach it, Tailscale Serve forwards to it)
//   OWNER  the Tailscale login allowed in, e.g. someone@example.com (required for remote use)
//   DATA   where the library is kept (default: data, beside this file)
//   SETTINGS  a JSON file with any of port, owner, hosts and lookup, for when they are not set here
//   LOOKUP set to off, no place name is looked up on the internet; only the map of the Earth is used then
//   HOSTS  extra host names it answers to, e.g. mac.example.ts.net:10000
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { promises as fs, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { start, rules, ownRules, parse } from './work.mjs';
import { atlas } from './worlds.mjs';
import { follow } from './packaged.mjs';
import { createSeries } from './series.mjs';
import { createChat } from './chat.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SITE = path.join(HERE, 'site'), DATA = process.env.DATA || path.join(HERE, 'data');
// The settings file stands in for what the environment leaves out. One that can't be read stops the helper, so a slip in it is noticed.
if (process.env.SETTINGS && existsSync(process.env.SETTINGS)) for (const [k, v] of Object.entries(JSON.parse(readFileSync(process.env.SETTINGS, 'utf8')))) if (['port', 'owner', 'hosts', 'lookup'].includes(k)) process.env[k.toUpperCase()] ||= String(v);
const PORT = +(process.env.PORT || 8893), OWNER = (process.env.OWNER || '').toLowerCase();
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, ...(process.env.HOSTS || '').split(',').map(s => s.trim()).filter(Boolean)]);
const HOME = os.homedir(), CODEX_HOME = process.env.CODEX_HOME || path.join(HOME, '.codex'), AGY_BRAIN = path.join(HOME, '.gemini/antigravity-cli/brain');
// Taken already? Then stop before the library is touched or anything is drawn: another helper may be at work on it.
await new Promise((ok, no) => { const s = net.createServer().once('error', no).listen(PORT, '127.0.0.1', () => s.close(ok)); }).catch(e => { console.error(new Date().toISOString(), e.code === 'EADDRINUSE' ? `port ${PORT} is in use by another program` : e.message); process.exit(1); });
for (const d of ['db', 'pics', 'tmp']) mkdirSync(path.join(DATA, d), { recursive: true, mode: 0o700 });
await fs.readdir(path.join(DATA, 'tmp')).then(l => Promise.all(l.map(n => fs.rm(path.join(DATA, 'tmp', n), { recursive: true, force: true }))));   // leftovers of a crash
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const HOME_SCREEN = '<link rel="manifest" href="app.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><link rel="icon" type="image/png" href="icon-512.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Phantastic"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#15161f">\n';
const { Ask, Plan } = await rules(SITE, DATA), bad = (status, message) => Object.assign(new Error(message), { status });

// ---- running a tool. Only its own sign-in is used; API keys in the environment are left out so nothing is billed by the call.
const env = { ...process.env, PATH: [path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':') };
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) delete env[k];
env.THREAD_HANDOFF_DISABLE = '1';                  // these runs answer one question each. The work-log hook, by its own switch, stays out of them; it made agy answer twice
const tools = new Set(), stopTools = () => { for (const pid of tools) try { process.kill(-pid, 'SIGTERM'); } catch {} };       // each runs in a group of its own, so none stops by itself when the helper does
process.on('exit', stopTools); for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => process.exit(0));
function tool(cmd, args, { input = '', cwd, minutes = 8, signal } = {}) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] }); let out = '', err = '', why = null; if (p.pid) tools.add(p.pid); p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    const stop = w => { why ??= w; try { process.kill(-p.pid, 'SIGTERM'); } catch {} }, timer = setTimeout(() => stop('timeout'), minutes * 60000), cut = () => stop('cancelled');
    signal?.addEventListener('abort', cut); if (signal?.aborted) cut();
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.stdin.on('error', () => {}); p.stdin.end(input);
    const done = f => { tools.delete(p.pid); clearTimeout(timer); signal?.removeEventListener('abort', cut); f(); };
    p.on('error', e => done(() => no({ code: 'no_tool', message: e.message })));
    p.on('close', code => done(() => why ? no({ code: why }) : ok({ code, out, err })));
  });
}
const limited = s => /usage limit|rate.?limit|quota|resource_?exhausted|too many requests|\b429\b/i.test(s), signedOut = s => /not logged in|please run \/login|log ?in again|sign in|unauthori[sz]ed|\b401\b/i.test(s);
// Some limits say when they end, such as "quota resets after 3h23m56s"
const resets = s => { const m = s.match(/resets? (?:after|in) (?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:([\d.]+)s)?/i), n = m ? (+(m[1] || 0) * 1440 + +(m[2] || 0) * 60 + +(m[3] || 0) + +(m[4] || 0) / 60) : 0; return n > 0 && n < 11000 ? Math.ceil(n) + 1 : undefined; };
const failure = r => { const s = (r.err + '\n' + r.out).slice(-4000); return { minutes: resets(s), code: limited(s) ? 'rate_limited' : signedOut(s) ? 'session_expired' : 'upstream_error', reason: limited(s) ? 'usage_limit' : undefined, detail: s.slice(-600) }; };
const lines = s => s.split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
const QUIET = 'You are answering one request from a book reader app. Nobody can reply to you. Do not run commands, do not write or read other files, do not use skills other than image generation, do not start other agents, and do not write logs, notes or thread records.\n\n';
// Your own Claude settings, with their hooks and plugins, stay out of these runs. They may open folders that macOS then asks about, and the run would wait for that.
const PLAIN = ['--setting-sources', 'project'];
const CODEX = ['exec', '--skip-git-repo-check', '--ephemeral', '--json', '-c', 'mcp_servers={}', '--disable', 'plugins', '--disable', 'apps'];

const readers = {
  async claude(prompt, { images, tier, dir, signal }) {
    const model = tier === 'complex' ? 'opus' : 'sonnet', base = [...PLAIN, '-p', '--tools', '', '--no-session-persistence', '--model', model, '--system-prompt', 'You answer one request for a book reader app. Follow its answer format exactly.'];
    let r, text;
    if (images.length) {
      const content = [...images.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text: prompt }];
      r = await tool('claude', [...base, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { input: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n', cwd: dir, signal });
      text = lines(r.out).findLast(e => e.type === 'result');
    } else { r = await tool('claude', [...base, '--output-format', 'json'], { input: prompt, cwd: dir, signal }); try { text = JSON.parse(r.out); if (Array.isArray(text)) text = text.findLast(e => e.type === 'result'); } catch {} }
    if (r.code || !text || text.is_error || !text.result) throw failure(r); return text.result;
  },
  async codex(prompt, { images, dir, signal, slow }) {
    const pics = []; for (const [i, im] of images.entries()) { const f = path.join(dir, `page${i}.${im.type.split('/')[1].replace('jpeg', 'jpg')}`); await fs.writeFile(f, Buffer.from(im.data, 'base64')); pics.push('-i', f); }
    const last = path.join(dir, 'last.txt'), r = await tool('codex', [...CODEX, ...pics, '--disable', 'image_generation', '-s', 'read-only', '-c', 'model_reasoning_effort="low"', '-o', last, '-'], { input: QUIET + prompt, cwd: dir, signal, minutes: slow ? 8 : 5 });
    const text = await fs.readFile(last, 'utf8').catch(() => ''); if (r.code || !text.trim()) throw failure(r); const u = lines(r.out).findLast(e => e.usage)?.usage; if (u) log('codex read', u.input_tokens, 'tokens in,', u.cached_input_tokens ?? 0, 'of them cached,', u.output_tokens, 'out'); return text;
  },
  // agy keeps its own record of what it is sent, so it only reads books already in the library, never a shared page
  async agy(prompt, { images = [], dir, signal, slow }) {      // the only image it is given is one it has just painted
    const r = await tool('agy', ['--mode', 'accept-edits', '--sandbox', '--output-format', 'json', '--print-timeout', slow ? '12m' : '5m', '-p', `${images.length ? QUIET.replace('do not write or read other files', 'do not write files, read no file except the picture named here') + `The picture is the file ${images[0].file}. Open it with your file viewing tool first. ` : QUIET}Do not make any image. Answer in your reply only, in exactly the format asked for.\n\n${prompt}`], { cwd: dir, signal, minutes: slow ? 13 : 6 });
    let v = null; try { v = JSON.parse(r.out.slice(r.out.indexOf('{'), r.out.lastIndexOf('}') + 1)); } catch {} const text = [v?.response, v?.result, v?.text].find(x => typeof x === 'string' && x.trim());
    if (r.code || !text) throw failure(r); return text;
  }
};
async function newest(dir) {                       // the last picture a run left in its own folder
  const found = []; const go = async (d, n) => { for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) { if (e.name.startsWith('.')) continue; const f = path.join(d, e.name); if (e.isDirectory() && n < 3) await go(f, n + 1); else if (e.isFile() && /\.(png|jpe?g|webp)$/i.test(e.name)) found.push([f, (await fs.stat(f)).mtimeMs]); } };
  await go(dir, 0); return found.sort((a, b) => b[1] - a[1])[0]?.[0];
}
async function pictures(dir) { const out = []; for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) if (e.isFile() && /\.(png|jpe?g|webp)$/i.test(e.name)) out.push(path.join(e.parentPath, e.name)); return out; }   // every draft of a refused run, hidden copies too
// agy paints in a linked helper conversation and caches what it views: find every one that belongs to this job alone
async function conversations(job, since) {
  const out = []; for (const id of await fs.readdir(AGY_BRAIN).catch(() => [])) {
    const d = path.join(AGY_BRAIN, id), sys = path.join(d, '.system_generated'); if (!ID.test(id) || ((await fs.stat(d).catch(() => null))?.mtimeMs ?? 0) < since) continue;
    const links = (await fs.readdir(path.join(sys, 'subagents')).catch(() => [])).filter(n => n.endsWith('.json')), said = await Promise.all([path.join(sys, 'logs/transcript_full.jsonl'), ...links.map(n => path.join(sys, 'subagents', n))].map(f => fs.readFile(f, 'utf8').catch(() => '')));
    if (said[0].includes(job)) out.push(d); links.forEach((n, i) => { const to = n.slice(0, -5); if (said[i + 1].includes(job) && ID.test(to)) out.push(d, path.join(AGY_BRAIN, to)); });
  }
  return [...new Set(out)];
}
const ID = /^[\w-]{8,80}$/;
const painters = {
  async codex(prompt, { refs, dir, shape, signal }) {
    const r = await tool('codex', [...CODEX, ...refs.flatMap(f => ['-i', f.file]), '--enable', 'image_generation', '-s', 'workspace-write', '-c', 'model_reasoning_effort="low"', '-o', path.join(dir, 'last.txt'), '-'],
      { input: `$imagegen Make exactly one ${shape === 'tall' ? '1024x1536' : '1536x1024'} picture with the built-in image tool, then stop. Do not copy, inspect or edit it.\n\n${QUIET}${prompt}`, cwd: dir, signal });
    const id = lines(r.out).find(e => e.thread_id)?.thread_id, box = id && ID.test(id) && path.join(CODEX_HOME, 'generated_images', id), f = box && await newest(box);
    if (!f) throw failure(r); return { file: f, box };            // this run's own folder, removed once the picture is in the library
  },
  async agy(prompt, { refs, dir, shape, once, signal }) {
    const r = await tool('agy', ['--mode', 'accept-edits', '--sandbox', '--output-format', 'json', '--print-timeout', '7m', '-p',
      `${QUIET}Generate exactly one ${shape === 'tall' ? 'portrait (2:3)' : 'landscape (3:2)'} image with your image generation tool. ${once ? 'Call the image tool once only and accept what it returns: do not judge it, correct it or make another. ' : ''}Then reply with the single word done. Run no shell commands and do not copy, inspect or convert the image; it is collected for you.${refs.length ? ` Pass ${refs.map(f => f.file).join(' and ')} to the image tool as reference images.` : ''}\n\n${prompt}`], { cwd: dir, signal });
    // agy can report success on a run that was cut short, so only the picture itself counts
    const id = r.out.match(/"conversation_?id"\s*:\s*"([^"]+)"/i)?.[1], f = id && ID.test(id) && await newest(path.join(AGY_BRAIN, id));
    if (!f) throw failure(r); return { file: f, drafts: path.join(AGY_BRAIN, id) };
  }
};
let stateAt = 0, state = null;
async function engines(fresh) {
  if (!fresh && state && Date.now() - stateAt < 120000) return state;
  const was = state, slow = new Set(), t = async (c, a) => tool(c, a, { minutes: .4 }).catch(e => { if (e?.code === 'timeout') slow.add(c); return null; }), [c, x, a] = await Promise.all([t('claude', [...PLAIN, 'auth', 'status']), t('codex', ['login', 'status']), t('agy', ['--version'])]);
  state = { claude: !c ? 'missing' : /"loggedIn"\s*:\s*true/.test(c.out) ? 'ready' : 'signed_out', codex: !x ? 'missing' : x.code === 0 && /logged in/i.test(x.out + x.err) ? 'ready' : 'signed_out', agy: a?.code === 0 ? 'ready' : 'missing' };
  for (const k of slow) state[k] = was?.[k] || 'ready';   // a busy Mac answers late; that does not mean the tool is gone
  stateAt = Date.now(); return state;
}

// ---- jobs: started, asked about, then collected. A phone can sleep or lose the network without losing the picture.
const jobs = new Map(), busy = { claude: 0, codex: 0, agy: 0, reading: 0, urgent: 0 }, waiting = [];
const slot = who => new Promise(r => { waiting.push([who, r]); next(); });
function next() { for (let i = 0; i < waiting.length; i++) { const [who, r] = waiting[i]; if (busy[who] < (who === 'claude' || who === 'urgent' ? 2 : 3)) { waiting.splice(i--, 1); busy[who]++; r(); } } }
function begin(work, who, lane = who) {
  if (jobs.size > 60) throw bad(429, 'busy'); const id = randomUUID(), ctl = new AbortController(), j = { state: 'running', ctl, at: Date.now() }; jobs.set(id, j);
  const step = s => { j.step = String(s || ''); };
  (async () => {
    await slot(lane); const dir = path.join(DATA, 'tmp', id), t = Date.now();
    try { if (ctl.signal.aborted) throw { code: 'cancelled' }; await fs.mkdir(dir, { mode: 0o700 }); const v = await work(dir, ctl.signal, step); Object.assign(j, { state: 'done', value: { ...v, secs: Math.round((Date.now() - t) / 1000) } }); }
    catch (e) { console.error(new Date().toISOString(), who, e?.code || e?.message); Object.assign(j, { state: 'failed', error: { who: e?.who || who, code: e?.code && typeof e.code === 'string' ? e.code : 'upstream_error', reason: e?.reason, minutes: e?.minutes, message: e?.detail || e?.message || '' } }); }
    finally { busy[lane]--; next(); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); setTimeout(() => jobs.delete(id), 30 * 60000).unref(); j.over?.(); }   // page images and prompts never outlive the job
  })();
  return { id };
}
// A drawing of our own as a picture, so a check can look at it and not only read its code. Without one, the code has to do.
async function ours(name, dir) { const file = path.join(dir, 'picture.jpg'); await fs.copyFile(path.join(DATA, 'pics', name), file); return [{ type: 'image/jpeg', data: (await fs.readFile(file)).toString('base64'), file }]; }
async function pictured(svg, dir, box = '0 0 1000 700') {
  if (/<(?!\/?(svg|g|path|polygon|polyline|line|rect|circle|ellipse|title|desc|defs|linearGradient|radialGradient|stop)\b)|href|url\((?!#)|&(?!(amp|lt|gt|quot|apos|#\d+);)/i.test(svg)) return [];
  const from = path.join(dir, 'drawing.svg'), to = path.join(dir, 'drawing.png'); const keep = /\s(fill|stroke|stroke-width|stroke-linejoin|stroke-linecap|opacity|fill-opacity|stroke-opacity)="[^"]*"/g;
  await fs.writeFile(from, svg.replace(/<svg\b([^>]*)>/, (_, a) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${box.split(' ')[2]}" height="700"${(a.match(keep) || []).join('')}><rect x="-50" width="1100" height="700" fill="#fbf7ec" stroke="none"/>`));
  await tool('sips', ['-s', 'format', 'png', from, '--out', to], { minutes: .5 }).catch(() => {}); const data = await fs.readFile(to).catch(() => null); if (data?.length > 2000) return [{ type: 'image/png', data: data.toString('base64'), file: to }];
  log('drawing could not be turned into a picture'); return [];
}
async function ask(b) {
  if (typeof b.prompt !== 'string' || b.prompt.length > 260000) throw bad(400, 'prompt'); refuse(b.prompt); const e = await engines(), who = b.reader && e[b.reader] === 'ready' && readers[b.reader] && !(b.reader === 'agy' && b.images?.length) ? b.reader : b.reader === 'claude' && e.agy === 'ready' && !b.images?.length ? 'agy' : e.claude === 'ready' ? 'claude' : 'codex';
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 4).filter(i => /^image\/(png|jpeg|webp|gif)$/.test(i?.type) && typeof i.data === 'string');
  return begin(async (dir, signal) => ({ text: await readers[who](b.prompt, { images: typeof b.svg === 'string' ? await pictured(b.svg, dir) : PIC.test(b.pic || '') ? await ours(b.pic, dir) : images, tier: b.tier, slow: b.slow === true, dir, signal }), reader: who }), who, b.urgent === true ? 'urgent' : who === 'agy' ? 'reading' : who);   // urgent: someone is waiting, so it does not queue behind background work
}
const PIC = /^[\w-]{36}\.jpg$/;
const refuse = prompt => { if (/^(BOOK|TITLE|COLLECTION|SUBJECT): .*$/gm.test(prompt) && prompt.match(/^(BOOK|TITLE|COLLECTION|SUBJECT): .*$/gm).some(l => Plan.OFF.test(l))) throw bad(403, 'Pictures are turned off for this book.'); };
// Every request to every generator passes here first, whoever sent it. No clear yes, no picture.
async function cleared(prompt, places, engine, dir, signal) {
  if (Plan.private(prompt)) throw { code: 'unsuitable' }; const e = await engines(), who = engine === 'agy' ? 'agy' : e.claude === 'ready' ? 'claude' : 'codex'; let v;
  try { v = parse(await readers[who](Ask.check(prompt, places), { images: [], dir, signal })); } catch (e) { throw ['rate_limited', 'session_expired', 'cancelled'].includes(e?.code) ? { ...e, who } : { code: 'unchecked' }; }
  Ask.passed(v, places);
}
// The finished picture, looked at from a small copy before the library may use it.
async function inspected(file, places, engine, dir, signal) {
  const small = path.join(dir, 'finished.jpg'), r = await tool('sips', ['-s', 'format', 'jpeg', '-Z', '900', file, '--out', small], { minutes: 1 }); if (r.code || !existsSync(small)) throw { code: 'unchecked' };
  const e = await engines(), who = engine === 'agy' ? 'agy' : e.claude === 'ready' ? 'claude' : 'codex';
  try { return parse(await readers[who](Ask.inspect(places), { images: [{ type: 'image/jpeg', data: (await fs.readFile(small)).toString('base64'), file: small }], dir, signal })); } catch (e) { throw ['rate_limited', 'session_expired', 'cancelled'].includes(e?.code) ? { ...e, who } : { code: 'unchecked' }; }
}
async function seen(file, places, engine, dir, signal) {
  const v = await inspected(file, places, engine, dir, signal); if (typeof v?.shows !== 'string' || v.shows.trim().length < 4) throw { code: 'unchecked' }; Ask.passed(v, places); return v;
}
// Something revolting is never kept sharp. Only that place is blurred if it can be found and a second look agrees;
// otherwise the whole picture is. Answers true if the whole picture had to be.
async function soften(file, v, engine, dir, signal) {
  const boxes = (Array.isArray(v?.where) ? v.where : []).filter(b => Array.isArray(b) && b.length === 4 && b.every(n => Number.isFinite(n) && n >= 0 && n <= 1000) && b[2] > b[0] && b[3] > b[1]).slice(0, 6), out = path.join(dir, 'soft.jpg');
  const blur = async l => { await fs.rm(out, { force: true }); const r = await tool('osascript', ['-l', 'JavaScript', path.join(HERE, 'soften.js'), file, out, JSON.stringify(l)], { minutes: 1 }).catch(() => null); return !!r && !r.code && existsSync(out); };
  if (boxes.length && boxes.reduce((n, b) => n + (b[2] - b[0]) * (b[3] - b[1]), 0) < 400000 && await blur(boxes)) { const again = await inspected(out, false, engine, dir, signal).catch(e => { if (['cancelled'].includes(e?.code)) throw e; return null; }); if (again?.gross === false) { await fs.copyFile(out, file); return false; } }
  if (await blur([])) { await fs.copyFile(out, file); return true; }
  let from = file; for (const size of [56, 1200]) { const to = path.join(dir, `soft${size}.jpg`), r = await tool('sips', ['-s', 'format', 'jpeg', '-Z', String(size), from, '--out', to], { minutes: 1 }); if (r.code || !existsSync(to)) throw { code: 'unchecked' }; from = to; }
  await fs.copyFile(from, file); return true;
}
// The same for a picture made before this rule. The sharp one leaves the library but is not deleted.
async function veil(img, v) {
  if (!PIC.test(img || '')) throw { code: 'gone' }; const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-')), aside = path.join(DATA, 'set-aside-gross'), from = path.join(DATA, 'pics', img), name = randomUUID() + '.jpg';
  try { const copy = path.join(dir, 'copy.jpg'); await fs.copyFile(from, copy); const whole = await soften(copy, v, 'agy', dir); await fs.copyFile(copy, path.join(DATA, 'pics', name)); await fs.mkdir(aside, { recursive: true, mode: 0o700 }); await fs.rename(from, path.join(aside, img)); return { name, whole }; } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function paint(b) {
  if (!painters[b.engine] || typeof b.prompt !== 'string' || b.prompt.length > 40000) throw bad(400, 'engine'); refuse(b.prompt);
  const wanted = (Array.isArray(b.refs) ? b.refs : []).filter(f => PIC.test(f?.img || '') && existsSync(path.join(DATA, 'pics', f.img))).slice(0, 3);
  return begin(async (dir, signal) => {
    const refs = []; for (const [i, f] of wanted.entries()) { const file = path.join(dir, `reference${i + 1}.jpg`); await fs.copyFile(path.join(DATA, 'pics', f.img), file); refs.push({ file, name: String(f.name).slice(0, 80), place: f.place === true, same: f.same === true }); }
    let base = null; if (PIC.test(b.base || '')) { base = path.join(dir, 'last.jpg'); await fs.copyFile(path.join(DATA, 'pics', b.base), base); }   // a painting to correct; the prompt says what to change
    let plan = null; if (typeof b.plan === 'string') { [plan] = await pictured(b.plan, dir, '-25 0 1050 700'); if (!plan) throw { code: 'upstream_error', detail: 'plan' }; }   // a checked drawing whose arrangement the painting keeps
    const note = refs.length ? '\n\nREFERENCE PICTURES: ' + refs.map((f, i) => `picture ${i + 1} ${f.same ? 'is this very scene from the front; keep its people, their clothes, its materials and its colours: ' : f.place ? 'is an earlier picture of this place: ' : 'shows '}${f.name}`).join('; ') + '.' + (refs.some(f => !f.place && !f.same) ? ' For people and creatures keep the same face, build, hair, clothes and colours unless the scene says otherwise; take only the likeness, not the pose or setting.' : '') + (refs.some(f => f.place) ? ' For a place keep the same building materials, layout, furniture and colours wherever the scene does not say otherwise; use a fresh viewpoint, and do not carry over its people, or its light if the scene differs.' : '') : '';
    await cleared(b.prompt + note, b.places === true, b.engine, dir, signal);
    const since = Date.now() - 1000, clean = async e => { if (b.engine === 'agy' && ['cancelled', 'timeout'].includes(e?.code)) for (const f of (await Promise.all((await conversations(path.basename(dir), since)).map(pictures))).flat()) await fs.rm(f, { force: true }); throw e; }, got = await painters[b.engine](b.prompt + note, { refs: [...refs, ...[base, plan?.file].filter(Boolean).map(file => ({ file }))], dir, shape: b.shape, once: b.once !== false, signal }).catch(clean), name = randomUUID() + '.jpg', to = path.join(DATA, 'pics', name);
    const size = await tool('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', got.file], { minutes: 1 }), big = Math.max(0, ...[...size.out.matchAll(/pixel\w+: (\d+)/g)].map(m => +m[1])) > 1800;
    const r = await tool('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', ...(big ? ['-Z', '1800'] : []), got.file, '--out', to], { minutes: 1 }); if (r.code || !existsSync(to)) throw { code: 'upstream_error', detail: 'sips: ' + r.err };
    let gross = false; try { const v = await seen(to, b.places === true, b.engine, dir, signal); if (v.gross !== false) gross = await soften(to, v, b.engine, dir, signal); } catch (e) { await Promise.all([to, got.file, ...(got.drafts ? (await Promise.all([...new Set([got.drafts, ...await conversations(path.basename(dir), since)])].map(pictures))).flat() : [])].map(f => fs.rm(f, { force: true }))); if (got.box) await fs.rm(got.box, { recursive: true, force: true }).catch(() => {}); throw e; }
    if (got.box) await fs.rm(got.box, { recursive: true, force: true }).catch(() => {});
    return { img: name, ...(gross ? { gross } : {}) };
  }, b.engine);
}

// ---- the library: one JSON file per document, under data/db
const SEG = /^[A-Za-z0-9_\-]{1,120}$/;
const place = p => { const s = String(p || '').split('/'); if (!s.every(x => SEG.test(x)) || s.length > 6) throw bad(400, 'path'); return path.join(DATA, 'db', ...s); };
const writes = new Map(), inTurn = (k, f) => { const p = (writes.get(k) || Promise.resolve()).catch(() => {}).then(f); writes.set(k, p); p.finally(() => writes.get(k) === p && writes.delete(k)).catch(() => {}); return p; };
const readDoc = async f => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
async function db(method, q, body) {
  const f = place(q.get('path'));
  if (method === 'GET' && q.get('list')) { const out = []; for (const e of await fs.readdir(f).catch(() => [])) if (e.endsWith('.json')) out.push({ id: e.slice(0, -5), data: await readDoc(path.join(f, e)) }); return out; }
  if (method === 'GET') return { data: await readDoc(f + '.json') };
  if (method === 'PUT') { if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad(400, 'body'); return inTurn(f, async () => { await fs.mkdir(path.dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.${randomUUID()}.tmp`; await fs.writeFile(t, JSON.stringify(body), { mode: 0o600 }); await fs.rename(t, f + '.json'); return {}; }); }
  if (method === 'DELETE') return inTurn(f, async () => { await fs.rm(f + '.json', { force: true }); return {}; });
  throw bad(405, 'method');
}

const watchers = [], key = p => String(p).replace(/^\/+|\/+$/g, '');
const query = (p, list) => new URLSearchParams(list ? { path: p, list: '1' } : { path: p });
const store = {
  get: async p => (await db('GET', query(p))).data, list: p => db('GET', query(p, true)), put: (p, v) => db('PUT', query(p), v), del: p => db('DELETE', query(p)),
  merge: async (p, v) => { const now = await store.get(p); if (now) await store.put(p, { ...now, ...v }); }, watch: f => watchers.push(f)
};
// A job of the Mac's own. When it is stopped it ends at once, and a picture that still arrives is thrown away.
const linked = (j, signal) => { const v = finished(j); if (!signal) return v; const id = j.id; return new Promise((ok, no) => { const stop = () => { jobs.get(id)?.ctl.abort(); v.then(x => x.img && fs.rm(path.join(DATA, 'pics', x.img), { force: true }), () => {}); no({ code: 'cancelled' }); }; if (signal.aborted) return stop(); signal.addEventListener('abort', stop); v.then(ok, no).finally(() => signal.removeEventListener('abort', stop)); }); };
const finished = ({ id }) => new Promise((ok, no) => { const j = jobs.get(id), end = () => { jobs.delete(id); j.state === 'done' ? ok(j.value) : no({ ...j.error, detail: j.error.message }); }; j.state === 'running' ? j.over = end : end(); });
// Percent used in the current and weekly windows, from the owner's own quota checkers if they are installed.
async function budget(who) {
  if (who === 'claude') { const { out } = await tool('claude', [...PLAIN, '-p', '/usage'], { minutes: .7 }).catch(() => ({ out: '' })), n = k => +(out.match(new RegExp(k + '[^\\n:]*: (\\d+)%'))?.[1] ?? 100); return { now: n('Current session'), week: n('Current week \\(all models\\)') }; }   // unreadable counts as used up
  const file = { codex: 'codex-budget', agy: 'agy-job' }[who], at = path.join(HOME, '.local/bin', file || ''), cmd = who === 'codex' ? ['python3', [at]] : [at, ['budget']]; if (!file) return null;
  if (!existsSync(at)) return { now: 0, week: 0 };      // no checker here: the tool itself says when its limit is reached, and drawing waits then
  const r = await tool(...cmd, { minutes: .7 }), n = k => +(r.out.match(new RegExp(k + '\\s+(\\d+)%'))?.[1] ?? 0); return { now: n('5h'), week: n('weekly') };
}
const log = (...a) => console.log(new Date().toISOString(), ...a);
const worlds = atlas({ here: HERE, data: DATA, log });      // real maps; they are kept with the pictures, so the apps keep a copy too
// Interactive reader call for chat & series detection: runs directly inside the job's own urgent slot and temp dir,
// preferring the requested or fastest ready CLI and falling back to another ready CLI if one fails.
async function readInteractive(prompt, { dir, signal, reader } = {}) {
  const e = await engines();
  const order = [...new Set([reader, 'claude', 'codex', 'agy'].filter(k => k && readers[k] && e[k] === 'ready'))];
  if (!order.length) throw { code: 'session_expired', detail: 'No signed-in AI tool is ready on the Mac.' };
  let lastErr = null;
  for (const who of order) {
    try { return await readers[who](prompt, { images: [], dir, signal }); }
    catch (err) {
      if (err?.code === 'cancelled') throw err;
      lastErr = { ...err, who };
      log('interactive reader', who, 'failed:', err?.code || err?.message || '');
    }
  }
  throw lastErr || { code: 'upstream_error' };
}
const series = createSeries({ store, read: readInteractive, log });
const chat = createChat({ store, series, read: readInteractive, log });
store.watch(async (k, data) => {
  if (data === null && /^data\/users\/me\/b-[\w-]+$/.test(k)) await series.pruneDeleted().catch(() => {});
});
const work = await start({ site: SITE, own: DATA, worlds, veil, store, log, budget, read: async (prompt, { signal, ...o } = {}) => (await linked(await ask({ prompt, ...o }), signal)).text, drop: img => PIC.test(img || '') && fs.rm(path.join(DATA, 'pics', img), { force: true }), make: async (engine, prompt, { signal, ...o }) => linked(await paint({ engine, prompt, ...o }), signal) });
let awake = null; setInterval(async () => { const on = await work.busy(); if (on && !awake && process.platform === 'darwin') { awake = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }); awake.on('error', () => {}); awake.on('exit', () => awake = null); } else if (!on && awake) awake.kill(); }, 20000).unref();

// ---- who may come in: this computer, or the owner through Tailscale Serve
function admit(q) {
  const host = (q.headers.host || '').toLowerCase(), login = (q.headers['tailscale-user-login'] || '').toLowerCase(), local = /^(localhost|127\.0\.0\.1):/.test(host) && !q.headers['x-forwarded-for'];
  if (!HOSTS.has(host)) throw bad(421, 'Unknown address');
  if (login ? login !== OWNER : !local) throw bad(403, 'This reader is private to its owner.');
  if (q.headers['tailscale-funnel-request']) throw bad(403, 'Not open to the internet.');
  if (q.method !== 'GET' && q.headers.origin && new URL(q.headers.origin).host.toLowerCase() !== host) throw bad(403, 'origin');
}
const body = q => new Promise((ok, no) => { let n = 0; const b = []; q.on('data', d => { n += d.length; if (n > 40e6) { no(bad(413, 'too big')); q.destroy(); } else b.push(d); }); q.on('end', () => { try { ok(b.length ? JSON.parse(Buffer.concat(b)) : null); } catch { no(bad(400, 'json')); } }); q.on('error', no); });
const CSP = "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
http.createServer(async (q, r) => {
  const send = (status, type, data, more = {}) => { r.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', ...more }); r.end(data); }, json = (v, s = 200) => send(s, 'application/json', JSON.stringify(v));
  try {
    admit(q); const u = new URL(q.url, 'http://x'), p = u.pathname, m = q.method;
    if (p === '/api/about') return json({ app: 'Phantastic', version: process.env.VERSION || '', packaged: !!process.env.APP_INFO });
    if (p === '/api/engines') return json(await engines(u.searchParams.get('fresh')));
    if (p === '/api/db') { const v = m === 'PUT' ? await body(q) : null, out = await db(m, u.searchParams, v); if (m !== 'GET') for (const f of watchers) await f(key(u.searchParams.get('path')), v); return json(out); }
    if (p === '/api/ask' && m === 'POST') return json(await ask(await body(q)));
    if (p === '/api/paint' && m === 'POST') return json(await paint(await body(q)));
    if (p === '/api/series' && m === 'GET') return json(await series.get());
    if (p === '/api/series' && m === 'PUT') return json(await series.save(await body(q)));
    if (p === '/api/series/detect' && m === 'POST') { const b = (await body(q)) || {}; return json(begin((dir, signal, step) => series.detect({ dir, signal, onStep: step, clearUnlinked: b.clearUnlinked === true, reader: b.reader }), 'series', 'urgent')); }
    if (p === '/api/chat' && m === 'POST') {
      const b = (await body(q)) || {};
      if (!/^b-[\w-]{1,60}$/.test(b.bookId || '')) throw bad(400, 'book');
      if (typeof b.question !== 'string' || !b.question.trim() || b.question.length > 4000) throw bad(400, 'question');
      return json(begin((dir, signal, step) => chat.answer({ bookId: b.bookId, at: Number.isInteger(b.at) ? b.at : null, question: b.question, history: Array.isArray(b.history) ? b.history : [], includePrevious: b.includePrevious !== false, reader: typeof b.reader === 'string' ? b.reader : '', dir, signal, onStep: step }), 'chat', 'urgent'));
    }
    if (p === '/api/work') return json(m === 'POST' ? await work.control(await body(q)) : await work.all());
    if (p === '/api/work/tasks') return json(await work.tasks());
    if (p.startsWith('/api/work/')) { const [id, act] = p.slice(10).split('/'); if (!/^b-[\w-]{1,60}$/.test(id)) throw bad(400, 'book'); if (m === 'GET') return json(await work.state(id, +u.searchParams.get('since') || 0)); if (m === 'POST') { const v = await body(q); return json(act === 'draw' ? await work.draw(id, v) : act === 'one' ? await work.one(id, v) : act === 'portrait' ? await work.portrait(id, v) : await work.set(id, v)); } }
    if (p.startsWith('/api/jobs/')) { const j = jobs.get(p.slice(10)); if (!j) return json({ state: 'failed', error: { code: 'gone' } }); if (m === 'DELETE') { j.ctl.abort(); return json({}); } const { ctl, ...pub } = j; return json(pub); }
    if (p.startsWith('/pics/')) { const n = p.slice(6); if (!PIC.test(n)) throw bad(404, 'no'); const f = path.join(DATA, 'pics', n); if (m === 'DELETE') { await fs.rm(f, { force: true }); return json({}); } return send(200, 'image/jpeg', await fs.readFile(f), { 'cache-control': 'private, max-age=31536000, immutable' }); }
    if (m !== 'GET') throw bad(405, 'method');
    const n = p === '/' ? 'index.html' : p.slice(1); if (!/^[\w.-]+$/.test(n) || !TYPES[path.extname(n)]) throw bad(404, 'Not found');
    if (n === 'private.js') return send(200, TYPES['.js'], await ownRules(SITE, DATA));
    let data = await fs.readFile(path.join(SITE, n)); if (n === 'index.html') data = data.toString().replace('<link rel="stylesheet"', HOME_SCREEN + '<link rel="stylesheet"').replace('<script src="art.js">', '<script src="client.js"></script><script src="art.js">');
    send(200, TYPES[path.extname(n)], data, n.endsWith('.html') ? { 'content-security-policy': CSP } : {});
  } catch (e) { const s = e.status || (e.code === 'gone' ? 404 : 0) || (e.code === 'ENOENT' ? 404 : 500); if (s === 500) console.error(e); send(s, 'text/plain; charset=utf-8', s === 500 ? 'Something went wrong' : String(e.message || 'Not found').slice(0, 200)); }
}).listen(PORT, '127.0.0.1', () => console.log(`reader on http://localhost:${PORT} for ${OWNER || 'this computer only'}`));
if (process.env.APP_INFO) follow({ stop: stopTools, info: process.env.APP_INFO, label: process.env.SERVICE, busy: () => work.busy(), log });
