// Loaded only when the reader is served by the helper on the Mac. Gives the app the same
// storage and "ask Claude" calls it has on claude.ai, backed by the Mac, plus picture generators.
{
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw { code: r.status === 403 ? 'not_granted' : 'unavailable', message: await r.text() }; return r.json();
}
async function job(path, body, signal, o = {}) {
  if (signal?.aborted) throw { code: 'cancelled' }; const { id } = await call(path, 'POST', body); let lost = 0, stopped = false, lastStep = '';
  signal?.addEventListener('abort', () => { stopped = true; call('/api/jobs/' + id, 'DELETE').catch(() => {}); });
  for (;;) {
    await wait(o.interval || 1500); if (stopped) throw { code: 'cancelled' }; let j;
    try { j = await call('/api/jobs/' + id); lost = 0; } catch (e) { if (++lost > 60) throw e; continue; }   // asleep or off the network: keep asking
    if (j.step && j.step !== lastStep) { lastStep = j.step; o.onStep?.(j.step); }
    if (j.state === 'done') return j.value; if (j.state === 'failed') throw j.error;
  }
}
const base64 = b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.onerror = no; f.readAsDataURL(b); });
async function small(blob) {                       // screenshots: plenty for reading, quick to send
  const img = await createImageBitmap(blob), k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return { type: 'image/jpeg', data: await base64(await new Promise(r => c.toBlob(r, 'image/jpeg', .9))) };
}
const sample = async (prompt, o = {}) => { const images = await Promise.all([...(o.images || [])].map(small)), v = await job('/api/ask', { prompt, tier: o.modelTier, images, reader: window.helper.reader }, o.signal); o.onText?.({ text: v.text, delta: v.text }); return { text: v.text, truncated: false }; };
sample.json = async (prompt, o) => { const { text } = await sample(prompt, o), a = text.search(/[{[]/), z = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')); try { return JSON.parse(text.slice(a, z + 1)); } catch { throw { code: 'invalid_json', text }; } };
sample.limits = async () => ({ images: { maxCount: 4 } });
const at = p => '/api/db?path=' + encodeURIComponent(p), snap = (id, d) => ({ id, exists: !!d, data: () => d });
const db = {
  doc: p => ({ get: async () => snap(p.split('/').pop(), (await call(at(p))).data), set: v => call(at(p), 'PUT', v), delete: () => call(at(p), 'DELETE') }),
  collection: p => ({ get: async () => ({ docs: (await call(at(p) + '&list=1')).map(d => snap(d.id, d.data)) }) })
};
window.claude = { use: async n => ({ sample, db, user: { id: async () => 'me' } })[n] || null };
const ds = document.documentElement.dataset;
window.helper = {
  call,
  away: ds.macReach === '0',
  configured: ds.macConfigured !== '0',
  reader: '', names: { codex: 'Codex', agy: 'Antigravity', claude: 'Claude (vector drawing)' },
  engines: fresh => call('/api/engines' + (fresh ? '?fresh=1' : '')),
  paint: (engine, prompt, o = {}) => job('/api/paint', { engine, prompt, shape: o.shape, places: o.places === true, refs: o.ref ? [{ img: o.ref, name: 'the last version of this picture' }] : [] }, o.signal),
  chat: (body, o = {}) => job('/api/chat', body, o.signal, { interval: 700, onStep: o.onStep }),
  series: () => call('/api/series'),
  saveSeries: body => call('/api/series', 'PUT', body),
  detectSeries: (body = {}, o = {}) => job('/api/series/detect', body, o.signal, { interval: 700, onStep: o.onStep }),
  remove: img => call('/pics/' + img, 'DELETE').catch(() => {})
};
}
