// Real maps for the map of a book's places. The Earth comes with the reader. Any other world that has official place names and
// an open map is fetched once, when a book is set there, and kept: names and positions from the IAU gazetteer (USGS), the
// picture from the map server of USGS Astrogeology. A name that is on no list is looked up on Wikidata, for the Earth only,
// because positions on other worlds are not all counted the same way there.
// What leaves this computer is the name of a world or of one place, never words from the book. LOOKUP=off stops even that.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const NAMES = 'https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/', MAPS = 'https://planetarymaps.usgs.gov/cgi-bin/mapserv', WIKI = 'https://www.wikidata.org/w/api.php', ENDING = '_nomenclature_center_pts.kmz';
const SYSTEMS = ['earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'asteroid_belt'];      // where the map server keeps a world: under itself, or under what it goes around
const EARTH = { name: 'Earth', img: '00000000-0000-4000-9000-0000000000a2.jpg', km: 111.2, credit: 'Earth: Natural Earth' };
// Maps that others than NASA and USGS have a say in are left alone, since their terms differ.
const OTHERS = /©|\(c\)|copyright|licen[cs]e|permission|usage page|creative commons|\bcc[- ]by\b|\b(?:ESA|DLR|MPS|JAXA|ISRO|CNSA|CNES|ASI|HRSC|Kaguya|SELENE|Chang.?e|Chandrayaan)\b/i;
const pause = ms => new Promise(r => setTimeout(r, ms)), plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/^(?:the|a|an) /i, '').trim();
const text = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const east = lon => +(((lon + 540) % 360) - 180).toFixed(4);

export function layers(xml) {
  const all = [...xml.matchAll(/<Layer\b[^>]*>\s*<Name>([^<]*)<\/Name>\s*<Title>([^<]*)<\/Title>(?:\s*<Abstract>([^<]*)<\/Abstract>)?[\s\S]*?<LatLonBoundingBox minx="([^"]+)" miny="([^"]+)" maxx="([^"]+)" maxy="([^"]+)"/g)];
  return all.slice(1).map(([, name, title, about = '', x, y, X, Y]) => ({ name, title: text(title), about: text(about), whole: +y < -88 && +Y > 88 && +X - +x > 359 }))      // the first is the whole server
    .filter(l => l.whole && !OTHERS.test(`${l.name} ${l.title} ${l.about}`) && !/quad|night|partial|topograph|\bDEM\b/i.test(l.title))
    .map((l, i) => ({ ...l, rank: (/relief/i.test(l.title) ? 0 : /mosaic/i.test(l.title) ? 4 : 2) + (/colou?r/i.test(l.title) ? 1 : 0) - i / 100 })).sort((a, b) => b.rank - a.rank);
}
export function features(kml) {
  const out = []; for (const [, mark] of kml.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g)) {
    const get = k => text(mark.match(new RegExp(`<SimpleData name="${k}">([^<]*)`))?.[1] || ''), name = text(mark.match(/<name>([^<]*)/)?.[1] || ''), lat = parseFloat(get('center_lat')), lon = parseFloat(get('center_lon')), size = parseFloat(get('diameter')) || 0;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || !/adopted/i.test(get('approval'))) continue;
    out.push([name, get('type').split(',')[0].replace(/^./, c => c.toUpperCase()) || 'Place', +lat.toFixed(2), +east(lon).toFixed(2), Math.round(size)]);
  } return out;
}

export function atlas({ here, data, log = () => {}, get = fetch, on = process.env.LOOKUP !== 'off' }) {
  const dir = path.join(data, 'worlds'), pics = path.join(data, 'pics'), held = new Map(), read = f => fs.readFile(f, 'utf8').then(JSON.parse, () => null);
  const save = async (f, v) => { await fs.mkdir(dir, { recursive: true, mode: 0o700 }); await fs.writeFile(f + '.tmp', v); await fs.rename(f + '.tmp', f); };
  async function web(url, most = 40e6) {
    const r = await get(url, { signal: AbortSignal.timeout(90000), headers: { 'user-agent': 'book-reader/1.0' } }); if (!r.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}`), { status: r.status });
    const b = Buffer.from(await r.arrayBuffer()); if (b.length > most) throw new Error('too large'); return b;
  }
  const unpack = (f, kind) => new Promise((ok, no) => { const p = spawn('unzip', ['-p', f, '*.' + kind], { stdio: ['ignore', 'pipe', 'ignore'] }), b = []; p.stdout.on('data', d => b.push(d)); p.on('error', no); p.on('close', c => c ? no(new Error('unzip')) : ok(Buffer.concat(b).toString('utf8'))); });

  // Every world with official names. Asked for at most once in three months.
  let listed; const list = () => listed ??= (async () => {
    const f = path.join(dir, 'list.json'), old = await read(f); if (old && Date.now() - old.at < 90 * 864e5) return old.names; if (!on) return old?.names || [];
    const names = []; let more = ''; for (let n = 0; n < 12; n++) { const x = (await web(NAMES + '?list-type=2' + more)).toString(); for (const [, k] of x.matchAll(/<Key>([^<]*)<\/Key>/g)) if (k.endsWith(ENDING)) names.push(k.slice(0, -ENDING.length)); const next = x.match(/<NextContinuationToken>([^<]*)/)?.[1]; if (!next) break; more = '&continuation-token=' + encodeURIComponent(text(next)); }
    if (names.length) await save(f, JSON.stringify({ at: Date.now(), names })); return names;
  })().catch(e => { listed = null; log('no list of worlds:', e.message); return []; });
  // The world that a name could mean: { key, name }. "Mars", "the Moon", "planet Venus".
  async function world(n) { const k = plain(n).replace(/^(?:planet|dwarf planet) /i, '').toLowerCase(); if (k === 'earth') return { key: 'earth', name: 'Earth' }; const w = (await list()).find(w => w.toLowerCase().replace(/_/g, ' ') === k); return w ? { key: w.toLowerCase(), name: w[0] + w.slice(1).toLowerCase().replace(/_/g, ' ') } : null; }

  // Worlds that a text speaks of more than once, by name and with a capital letter.
  const heard = async t => (await list()).filter(w => (t.match(new RegExp(`(?<!\\p{L})${w[0]}${w.slice(1).toLowerCase().replace(/_/g, ' ')}(?!\\p{L})`, 'gu')) || []).length > 1).map(w => w.toLowerCase());

  // One world with its map and its names, or null if there is no map that may be used. Without a connection it throws, and can be asked again.
  const load = key => { if (!held.has(key)) { const p = fetchWorld(key); held.set(key, p); p.catch(() => held.delete(key)); } return held.get(key); };
  async function fetchWorld(key) {
    if (key === 'earth') { const from = path.join(here, 'worlds/earth.jpg'), to = path.join(pics, EARTH.img), [a, b] = await Promise.all([fs.stat(from), fs.stat(to).catch(() => null)]); if (a.size !== b?.size) { await fs.mkdir(pics, { recursive: true }); await fs.copyFile(from, to); } return { ...EARTH, key, names: JSON.parse(await fs.readFile(path.join(here, 'worlds/earth.json'), 'utf8')) }; }
    if (!/^[a-z0-9_]{2,40}$/.test(key)) return null; const f = path.join(dir, key + '.json'), old = await read(f); if (old && (old.none ? Date.now() - old.none < 90 * 864e5 : await fs.stat(path.join(pics, old.img)).catch(() => null))) return old.none ? null : { ...old, key };
    if (!on) return null; const name = key[0].toUpperCase() + key.slice(1).replace(/_/g, ' ');
    let map, l; for (const s of [...new Set([key, ...SYSTEMS])]) { map = `/maps/${s}/${key}_simp_cyl.map`; const x = (await web(`${MAPS}?map=${map}&service=WMS&version=1.1.1&request=GetCapabilities`)).toString(); if (/<WMT_MS_Capabilities/.test(x)) { l = layers(x)[0]; break; } }
    if (!l) { await save(f, JSON.stringify({ none: Date.now() })); log('no open map of', name); return null; }
    const pic = await web(`${MAPS}?map=${map}&service=WMS&version=1.1.1&request=GetMap&layers=${encodeURIComponent(l.name)}&styles=&srs=EPSG:4326&bbox=-180,-90,180,90&width=4096&height=2048&format=image/jpeg`); if (pic[0] !== 0xff || pic[1] !== 0xd8 || pic.length < 20000) throw new Error('no picture');
    const zip = path.join(data, 'tmp', `names-${key}.kmz`); await fs.mkdir(path.dirname(zip), { recursive: true }); let all, km = 0; try { await fs.writeFile(zip, await web(NAMES + key.toUpperCase() + ENDING)); all = features(await unpack(zip, 'kml')); km = +(parseFloat((await unpack(zip, 'prj')).match(/SPHEROID\["[^"]*",([\d.]+)/i)?.[1]) * Math.PI / 180000).toFixed(2) || 0; } finally { await fs.rm(zip, { force: true }); } if (!all.length || !km) throw new Error('no names');      // km: kilometres in one degree
    const img = `00000000-0000-4000-9000-${createHash('sha256').update(key).digest('hex').slice(0, 12)}.jpg`, w = { name, img, km, credit: `${name}: ${l.title}, USGS Astrogeology and NASA`, names: all };
    await fs.mkdir(pics, { recursive: true }); await fs.writeFile(path.join(pics, img), pic, { mode: 0o600 }); await save(f, JSON.stringify(w)); log(`map of ${name} fetched: ${l.title}, ${w.names.length} names`); return { ...w, key };
  }

  // Real places on the Earth that carry exactly this name: rows as in the lists. Only the name is sent.
  const PROPER = /^(?:\p{Lu}[\p{L}\p{M}.'’-]*)(?: (?:of|the|and|de|la|le|du|del|di|da|von|van|der|am|an|on|upon|in|sur|\p{Lu}[\p{L}\p{M}.'’-]*)){0,6}$/u, can = n => on && n.length < 61 && PROPER.test(n.replace(/^the /i, ''));
  let last = Promise.resolve(); const turn = f => { const p = last.then(f); last = p.catch(() => {}).then(() => pause(2500)); return p; };
  const find = n => !can(n) ? Promise.resolve([]) : turn(async () => {
    const ask = async o => JSON.parse(await web(WIKI + '?' + new URLSearchParams({ format: 'json', ...o }))), want = plain(n), hits = ((await ask({ action: 'wbsearchentities', search: want, language: 'en', uselang: 'en', limit: 8 })).search || []).filter(x => plain(x.match?.text || '') === want); if (!hits.length) return [];
    const got = (await ask({ action: 'wbgetentities', ids: hits.map(x => x.id).join('|'), props: 'claims' })).entities || {}, out = [];
    for (const x of hits) { const c = got[x.id]?.claims || {}, v = (c.P625?.find(p => p.rank === 'preferred') || c.P625?.[0])?.mainsnak?.datavalue?.value; if (!v || !/\/Q2$/.test(v.globe) || c.P31?.some(t => t.mainsnak?.datavalue?.value?.id === 'Q5')) continue; const a = +c.P2046?.[0]?.mainsnak?.datavalue?.value?.amount, sq = /Q712226$/.test(c.P2046?.[0]?.mainsnak?.datavalue?.value?.unit || '') && a > 0 ? Math.round(2 * Math.sqrt(a / Math.PI)) : 0; out.push([x.match.text, (x.description || 'place').slice(0, 90), +v.latitude.toFixed(4), +v.longitude.toFixed(4), sq]); }
    return out.slice(0, 5);
  });
  return { world, heard, load, find };
}
