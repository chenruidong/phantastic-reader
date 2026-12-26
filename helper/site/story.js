// What the book says about its people and about where its places lie: how it is collected, and how the map is laid out.
// Nothing here touches the page. The idea of a map and of character pages comes from Mira; this is written from scratch.
const Story = (() => {
  const { words, isPlace, isThing, samePlace, story } = Plan, isPrivate = Plan.private;
  const DIRS = { n: [0, -1], ne: [.7, -.7], e: [1, 0], se: [.7, .7], s: [0, 1], sw: [-.7, .7], w: [-1, 0], nw: [-.7, -.7] };
  const COMPASS = { n: 'north', ne: 'north-east', e: 'east', se: 'south-east', s: 'south', sw: 'south-west', w: 'west', nw: 'north-west' };
  const BACK = { n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e', nw: 'se', up: 'down', down: 'up' };
  const RELS = ['in', 'by', 'way', 'apart', 'up', 'down', ...Object.keys(DIRS)];
  const NAMED = /\b(north|south|east|west)/i, HIGH = /\b(above|over|atop|top|upstairs|up|higher|overhead|roof|below|beneath|under|underneath|downstairs|down|lower|foot|basement|cellar)\b/i;

  // ---- collecting
  function ask(book, blocks, a, b, people, places) {
    const t = []; for (let i = a; i < b; i++) if (blocks[i].length > 1) t.push(`[${i}] ${words(blocks[i].slice(1))}`);
    return `Collect what this part of a book says about its people and about where its places lie. A reader who cannot picture things will rely on it, and cannot tell when it is wrong. So take only what the words themselves say. Leave out anything you would have to work out, and anything you know about this book from elsewhere.

BOOK: ${book.title}${book.author ? ', by ' + book.author : ''}
Paragraph numbers are in brackets.
"""
${t.join('\n')}
"""

Every "quote" is copied letter for letter from one paragraph, 3 to 40 words, without the paragraph number and without leaving words out in the middle.

1. "lines": what the book says about a person: how they look, what they wear, how they move or sound, or who they are (their work, their part in the story). At most five for each person here, the most telling first. "kind" is "look" or "who". Not what they do or feel in passing. Never about an unclothed body or anything intimate.
2. "links": how two places lie to each other. "a" and "b" are places, "rel" says where b is, seen from a:
   "n","ne","e","se","s","sw","w","nw" only if the words give that compass direction; "up" or "down" if b is above or below a; "in" if b is inside a or part of it; "by" if b is next to or near a; "way" if a road, a journey or a door leads from one to the other.
   "apart" if the words only say how far b is from a, with no direction.
   "far": the distance or travel time, only if the words give it, at most 6 words, else empty.
3. "places": how a place looks or what it is, at most three quotes for each place.

Use one name for each person and place. Names already in use, copy them exactly when they fit: ${[...people.slice(0, 50), ...places.slice(0, 50)].join(', ') || 'none'}.
Empty lists are fine.

Reply with only JSON:
{"lines":[{"name":"","at":12,"kind":"look","quote":""}],"links":[{"a":"","b":"","rel":"in","far":"","at":12,"quote":""}],"places":[{"name":"","at":12,"quote":""}]}`;
  }
  // The quote as it stands in the book. Quotation marks and spaces may differ in an answer; what is kept is the book's own text.
  const plainer = s => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-');
  function exact(text, quote) {
    const at = []; let flat = ''; for (let i = 0; i < text.length; i++) { const c = /\s/.test(text[i]) ? ' ' : plainer(text[i]); if (c === ' ' && flat.endsWith(' ')) continue; flat += c; at.push(i); }
    const want = plainer(String(quote ?? '')).replace(/\s+/g, ' ').trim().replace(/^"|"$/g, '').trim(); if (want.split(' ').length < 3 || want.length > 400) return '';
    const i = flat.toLowerCase().indexOf(want.toLowerCase()); return i < 0 ? '' : text.slice(at[i], at[i + want.length - 1] + 1);
  }
  const PART = / (interior|inside|exterior|outside|area|room|bedroom|bathroom|kitchen|hall|corridor|floor|roof|walls?|door|entrance|airlock|bay|section|deck|lab|laboratory|workshop|garden|yard|cellar|basement|attic)$/i, bare = n => n.toLowerCase().replace(/^(the|a|an) /, '').trim();
  const name = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  function take(v, blocks, a, b) {
    const out = { lines: [], links: [], places: [] }, find = x => { const i = +x?.at, t = j => Number.isInteger(j) && j >= a && j < b ? exact(words(blocks[j].slice(1)), x.quote) : ''; for (const j of [i, i + 1, i - 1]) { const quote = t(j); if (quote && !isPrivate(quote)) return { at: j, quote }; } return null; }, l = k => Array.isArray(v?.[k]) ? v[k] : [];
    for (const x of l('lines').slice(0, 60)) { const q = find(x); if (q && name(x.name)) out.lines.push({ name: name(x.name), kind: x.kind === 'who' ? 'who' : 'look', ...q }); }
    for (const x of l('places').slice(0, 40)) { const q = find(x); if (q && name(x.name)) out.places.push({ name: name(x.name), ...q }); }
    for (const x of l('links').slice(0, 40)) {
      const q = find(x), A = name(x.a), B = name(x.b); let rel = String(x.rel ?? '').toLowerCase(); if (!q || !A || !B || samePlace(A, B) === 2 || !RELS.includes(rel)) continue;
      if (rel === 'apart' && !String(x.far ?? '').trim()) continue; if (DIRS[rel] && !NAMED.test(q.quote)) rel = 'by'; if (['up', 'down'].includes(rel) && !HIGH.test(q.quote)) rel = 'by';   // a direction has to stand in the words
      const far = String(x.far ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), stands = far && plainer(q.quote).replace(/\s+/g, ' ').toLowerCase().includes(plainer(far).toLowerCase()); out.links.push({ a: A, b: B, rel, far: stands ? far : '', ...q }); if (rel === 'apart' && !stands) out.links.pop();   // a distance has to stand in the words too
    }
    return out;
  }
  const says = l => l.rel === 'stop' ? `at this moment of the story ${l.who} really ${l.how === 'out' ? 'sets out from' : l.how === 'pass' ? 'passes' : 'arrives at or has just arrived at'} ${l.b}${l.real ? ` (the real one on ${l.real.w === 'earth' ? 'the Earth' : l.real.w.replace(/^./, c => c.toUpperCase())}: ${l.real.type.toLowerCase()})` : ''}. It fails if it is a plan, a wish, a memory or somebody else's journey` : l.rel === 'pos' ? `the latitude and longitude in these words are the position of ${l.b} itself (read as latitude ${l.lat}, longitude ${l.lon}; south and west are negative)` : l.rel === 'in' ? `${l.b} is inside ${l.a}, or part of it` : l.rel === 'by' ? `${l.b} is next to or near ${l.a}` : l.rel === 'apart' ? `a distance or travel time is given between ${l.a} and ${l.b}` : l.rel === 'way' ? `one can go between ${l.a} and ${l.b}` : l.rel === 'up' ? `${l.b} is above ${l.a}` : l.rel === 'down' ? `${l.b} is below ${l.a}` : `${l.b} lies ${COMPASS[l.rel]} of ${l.a}`;
  // A second reading: each claim against its own paragraph. Only what is clearly so is kept.
  // `before`: what the book said earlier about a place, for a claim that rests on where someone lives.
  function doubt(got, blocks, before = []) {
    const all = [...got.lines.map(x => [x, `This is said about ${x.name}.`]), ...got.links.map(x => [x, `${says(x)}${x.far ? `; how far: ${x.far}` : ''}.`]), ...got.places.map(x => [x, `This is said about the place ${x.name}.`])];
    const near = i => { const was = i > 0 && blocks[i - 1].length > 1 ? words(blocks[i - 1].slice(1)).slice(-500) : ''; return `${was ? was + '\n' : ''}${words(blocks[i].slice(1)).slice(0, 2500)}`; }, at = [...new Set(all.map(([x]) => x.at))];
    return { all: all.map(([x]) => x), text: `Check claims taken from a book, each against its own paragraph. A reader relies on them and cannot tell when one is wrong. A claim passes only if the words of the paragraph clearly say it. If it takes guessing, if it is about someone or somewhere else, or if a direction is the wrong way round, it fails.\n\nPARAGRAPHS\n${at.map(i => `[${i}]\n"""\n${near(i)}\n"""`).join('\n')}${before.length ? `\n\nSAID EARLIER IN THE BOOK ABOUT THESE PLACES, with paragraph numbers\n${before.map(x => `[${x.at}] ${x.name}: "${x.quote}"`).join('\n')}\n\nIf the words of a claim's paragraph tell where a person or a crew is, that is also where the place is that they live in or work from at that time. What was said earlier may be used for this, and only for this, and only if its number is smaller than the claim's.` : ''}\n\nCLAIMS\n${all.map(([x, t], i) => `${i + 1}. [${x.at}] "${x.quote}" ${t}`).join('\n')}\n\nReply with only JSON, the numbers of the claims that pass:\n{"pass":[1]}` };
  }
  function kept(got, all, v) { if (!Array.isArray(v?.pass)) throw { code: 'invalid_json' }; const ok = new Set(v.pass.map(n => all[n - 1])); return Object.fromEntries(Object.entries(got).map(([k, l]) => [k, l.filter(x => ok.has(x))])); }

  // ---- the ground under the map: a real world where the names are real, else a painted land. Which worlds there are is not
  // written here. The helper looks them up; those a book turned out to be set on are kept with it, in `worlds`, by their key.
  const plainName = n => n.trim().replace(/ (basin|region)$/i, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^(the|a|an|city of) /, '').replace(/ crater$/, '').trim(), big = n => /^\p{Lu}/u.test(n.replace(/^(the|a|an|planet) /i, ''));
  // Real places that carry the name, from the lists of names of these worlds: { key: { name, names } }.
  const candidates = (n, lists) => !big(n) ? [] : Object.entries(lists).flatMap(([w, l]) => l.names.filter(x => plainName(x[0]) === plainName(n)).slice(0, 6).map(x => candidate(n, w, l.name, x)));
  const candidate = (name, w, on, x) => ({ name, w, on, real: x[0], type: x[1], lat: x[2], lon: x[3], size: x[4] });
  const pin = (book, about, list) => `A map of a book's places will put real places at their true position. A name in a book can also belong to a person, a ship, an invented place or another place of the same name. The name of a planet or moon can also be a town, a ship or a person. A famous name can also be a nickname or a comparison, such as a rock that somebody calls after a great tower; then the real one is not the place meant, and the story isn't there. Say which of these really are the place meant. If you are not sure, leave it out.\n\nBOOK: ${book.title}${book.author ? ', by ' + book.author : ''}\n${book.guide?.world ? 'TIME AND PLACE: ' + book.guide.world + '\n' : ''}\nWHERE THE NAMES STAND\n${about.map(([n, t]) => `${n}:\n"""\n${t}\n"""`).join('\n')}\n\nPOSSIBLE REAL PLACES\n${list.map((x, i) => `${i + 1}. "${x.name}" = ${x.body ? `the world ${x.real} itself, a planet, moon or asteroid` : `${x.real}, ${x.type}, on ${x.on}, latitude ${x.lat}, longitude ${x.lon}`}`).join('\n')}\n\nReply with only JSON, the numbers that are right, one at most for each name:\n{"same":[1]}`;
  // Where the book puts its own places on the real planet: in or near a real place, or at coordinates that it gives.
  const COORDS = /\d[\d.,]*\s*(?:°|º|degrees?)?\s*(?:[NSns]\b|north|south)/i;
  const placing = (book, blocks, ps, names, real, worlds, before = []) => `A map shows the real planet with the real places of a book. The book's own places have to stand where the book puts them, never where it only seems likely. Look for words that say so: a place is in or near one of the real places, or its latitude and longitude are given. If someone says that they themselves are there, use the place that they are in or live in, if the paragraphs or the earlier words below make that clear. Skip everything else, above all trips, plans and other places. An empty answer is good.\n\nBOOK: ${book.title}\nTHE BOOK'S OWN PLACES: ${names.join('; ')}\nREAL PLACES: ${real.join('; ') || 'none'}${before.length ? `\n\nSAID EARLIER ABOUT THE BOOK'S OWN PLACES, with paragraph numbers. Use it only to know where a person or crew lives or works, and only if its number is smaller than the paragraph's.\n${before.map(x => `[${x.at}] ${x.name}: "${x.quote}"`).join('\n')}` : ''}\n\nPARAGRAPHS\n${ps.map(i => `${i && blocks[i - 1].length > 1 ? words(blocks[i - 1].slice(1)).slice(-400) + '\n' : ''}[${i}]\n"""\n${words(blocks[i].slice(1)).slice(0, 2500)}\n"""`).join('\n')}\n\n"place" and "real" exactly as in the lists. "how" is "in", "near" or "coordinates". For coordinates give "lat" and "lon" as numbers, north and east positive, and "on" as ${worlds.map(w => `"${w}"`).join(' or ')}; otherwise null. "at" is the paragraph's number and "quote" the words that say it, copied exactly, 3 to 40 words.\n\nReply with only JSON:\n{"placed":[{"place":"","how":"in","real":"","lat":null,"lon":null,"on":null,"at":0,"quote":""}]}`;
  function placed(v, blocks, ps, names, real, worlds) {
    const out = [], num = x => x !== null && x !== '' && Number.isFinite(+x) ? +x : null; for (const x of (Array.isArray(v?.placed) ? v.placed : []).slice(0, 20)) {
      const at = +x?.at, quote = ps.includes(at) ? exact(words(blocks[at].slice(1)), x.quote) : '', b = names.find(n => n === x.place); if (!quote || !b || isPrivate(quote)) continue;
      if (x.how === 'coordinates') { const lat = num(x.lat), lon = num(x.lon), has = n => new RegExp(`(^|[^\\d.])${String(Math.abs(n)).replace('.', '[.,]')}(?![\\d]|[.,]\\d)`).test(quote); if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 360 || !worlds.includes(x.on) || !has(lat) || !has(lon)) continue; out.push({ rel: 'pos', b, lat, lon: +(((lon + 540) % 360) - 180).toFixed(4), w: x.on, at, quote, far: '' }); }
      else { const a = real.find(n => n === x.real); if (a && ['in', 'near'].includes(x.how)) out.push({ rel: x.how === 'in' ? 'in' : 'by', a, b, at, quote, far: '' }); }
    }
    return out;
  }
  // ---- a journey over a real world: where the main character really is, one stop after the other, as the book tells it
  const CUE = /\b(?:rovers?|drove|driv(?:e|ing)|rode|riding|sail(?:ed|ing)|train|coach|travel\w*|trip|journey|voyage|kilomet(?:er|re)s?|km|miles?|leagues?|arriv\w*|reached|en route|camp\w*|latitude|longitude)\b/gi;
  // Real names that stand in the text. A crater counts only with that word beside it, since craters are named after people
  // and towns. Another name of one word is left to the closer check of `pin`, and one that several places share is left out.
  const onMap = (text, list) => { const l = list.filter(x => { const n = x[0]; if (n.length < 5) return false; for (let i = text.indexOf(n); i >= 0; i = text.indexOf(n, i + n.length)) if (!/[\p{L}]/u.test(text[i - 1] || '') && !/[\p{L}]/u.test(text[i + n.length] || '') && (n.includes(' ') || (x[1] === 'Crater' && /^ crater/i.test(text.slice(i + n.length, i + n.length + 7))))) return true; return false; }); return l.filter(x => l.filter(y => y[0] === x[0]).length === 1); };
  const travels = (text, lists) => (text.match(CUE) || []).length > 1 || COORDS.test(text) || Object.values(lists).some(l => onMap(text, l.names).length > 0);
  const HOW = { out: 'Sets out from', reach: 'Arrives at', pass: 'Passes' };
  const routing = (book, blocks, ps, own, real, worlds) => `A map of a real world will show the way that the main character of a book has really travelled over the ground or the water. Find the moments when this person sets out from a place, arrives at one, or passes one, in the story's own present. A reader relies on the map and cannot tell when it is wrong. Leave out plans, routes worked out on a map, wishes, memories, things that turn back before arriving, other people's journeys, flights through space, and short ways around the same place. If the paragraphs tell of no such moment, answer with an empty list; that is common.\n\nBOOK: ${book.title}\nTHE BOOK'S OWN PLACES: ${own.join('; ') || 'none'}\nREAL PLACES: ${real.join('; ') || 'none'}\n\nPARAGRAPHS\n${ps.map(i => `[${i}] ${words(blocks[i].slice(1))}`).join('\n')}\n\n"who": the person's full name as the book has it, even where the person says "I". "how": "out", "reach" or "pass". "place" exactly as in the lists. If the place is in neither list but its latitude and longitude stand in the words, leave "place" empty and give "lat" and "lon" as numbers, north and east positive, and "on" as ${worlds.map(w => `"${w}"`).join(' or ')}; otherwise null. Skip any other place. "at" is the paragraph's number and "quote" the words that say it, copied exactly, 3 to 40 words. Keep the order of the story.\n\nReply with only JSON:\n{"stops":[{"who":"","how":"reach","place":"","lat":null,"lon":null,"on":null,"at":0,"quote":""}]}`;
  // real: places from the lists, each with the name that it goes by here
  function stops(v, blocks, ps, own, real, worlds) {
    const out = []; for (const x of (Array.isArray(v?.stops) ? v.stops : []).slice(0, 30)) {
      const at = +x?.at, quote = ps.includes(at) ? exact(words(blocks[at].slice(1)), x.quote) : '', who = name(x?.who); if (!quote || !who || !HOW[x.how] || isPrivate(quote)) continue;
      const r = real.find(r => r.name === x.place), b = r ? r.name : own.find(n => n === x.place); if (b) { out.push({ rel: 'stop', who, how: x.how, b, ...(r ? { real: { w: r.w, real: r.real, type: r.type, lat: r.lat, lon: r.lon, size: r.size } } : {}), at, quote }); continue; }
      const lat = x.lat === null ? NaN : +x.lat, lon = x.lon === null ? NaN : +x.lon, has = n => new RegExp(`(^|[^\\d.])${String(Math.abs(n)).replace('.', '[.,]')}(?![\\d]|[.,]\\d)`).test(quote); const w = worlds.length === 1 ? worlds[0] : worlds.find(w => w === x.on); if (!w || x.place || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 360) || !has(lat) || !has(lon)) continue;
      const l = +(((lon + 540) % 360) - 180).toFixed(4); out.push({ rel: 'stop', who, how: x.how, b: `${Math.abs(lat)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(l)}° ${l < 0 ? 'W' : 'E'}`, said: { w, lat, lon: l }, at, quote });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  const land = (book, lines) => `The places of a book will be shown on a map whose background is a painted land, seen from high above. Describe that land for the painter in your own words, 25 to 60 words: what kind of ground, growth, water, snow or city it is in general, its colours and light, and for another world what makes it look unlike the Earth. Only the general character. No single building, road, river or landmark, because the reader would take it for something the book describes, no people and no names. If the book leaves something open, choose what is plain.\n\nBOOK: ${book.title}\n${book.guide?.world ? 'TIME AND PLACE: ' + book.guide.world + '\n' : ''}WHAT THE BOOK SAYS SO FAR\n${lines.map(l => '- ' + l).join('\n') || '- nothing yet'}\n\nReply with only JSON: {"land":""}`;
  const ground = text => `Paint the background of a map: plain land seen straight down from high above, filling the whole picture edge to edge.\n\nTHE LAND: ${text}\n\nSoft, calm painting with quiet, slightly pale colours and little contrast, because small labels will stand on it. Even all over: no centre, no landmark, no single building, road, border, compass or marker. No people, no animals, no lettering, no frame, no horizon.`;
  const placeOwn = (book, who, lines, looks) => `Describe one place from a book in your own words, 20 to 45 words, for a small circular map vignette. Use only what stands below and the book's general setting, never the book's own phrases, and nothing from later in the book. Focus on one clear visual landmark, terrain or feature, its colours and light. Leave out people.\n\nBOOK: ${book.title}\n${book.guide?.world ? 'TIME AND PLACE: ' + book.guide.world + '\n' : ''}PLACE: ${who}\nWHAT THE BOOK SAYS SO FAR\n${[...lines.map(l => '- "' + l + '"'), ...looks.map(l => '- ' + l)].join('\n') || '- only named so far'}\n\nReply with only JSON: {"place":""}`;
  const spot = text => `Paint a small, clear storybook map vignette of one place, filling the whole picture edge to edge so it crops cleanly to a circle.\n\nTHE PLACE: ${text}\n\nSimple matte gouache painting, like a gentle storybook illustration: one clear central landmark or landscape shape, bold readable silhouette and true colours so it can be told at a glance when small, soft daylight. No people, no lettering, no border, no circular frame.`;

  // What in someone's portrait does not come from the book, and what goes against it.
  const compare = (who, lines, note, looks, pic) => `${pic ? `The attached picture is a portrait of ${who}, a person in a book.` : `Below is how ${who}, a person in a book, has been shown in pictures.`} The reader wants to know which parts come from the book and which the painter chose.\n\nTHE BOOK SAYS\n${[...lines.map(l => `- "${l}"`), ...looks.map(l => '- ' + l)].join('\n') || '- nothing about how they look'}\n${note ? `\nHOW THEY WERE DESCRIBED TO THE PAINTER\n${note}\n` : ''}\n"chosen": what ${pic ? 'the picture shows' : 'that description says'} about their looks and clothes that the book does not say, 3 to 7 short phrases of at most 8 words, the most striking first (age, build, hair, skin, clothes).\n"against": what goes against the book's words, the same way; empty if nothing does. Something the book mentions that is only hidden from view is not against it.\n\nReply with only JSON: {"chosen":[""],"against":[""]}`;
  // The book's words are not handed to a painter; this turns them into plain facts first.
  const own = (who, lines, looks) => `Say in your own words how ${who}, a person in a book, looks, so that a painter who has not read it can paint a portrait. Use only what stands below, never the book's own phrases, and nothing you know from elsewhere.\n\n${lines.map(l => `- "${l}"`).join('\n')}${looks.length ? '\nALREADY NOTED\n' + looks.map(l => '- ' + l).join('\n') : ''}\n\n"facts": short facts about age, build, face, hair, skin and clothes, and work if it shows in the clothes. Leave out feelings, events and anything about an unclothed body. If this person is under 18, looks young or their age is unclear, say so as one of the facts.\nIf a portrait would be sexual in any way, reply with only {"unsuitable":true}.\n\nReply with only JSON: {"facts":[""]}`;
  const phrases = (v, n) => (Array.isArray(v) ? v : []).map(x => String(x ?? '').trim().slice(0, 90)).filter(x => x && !isPrivate(x)).slice(0, n);
  const compared = v => ({ chosen: phrases(v?.chosen, 7), against: phrases(v?.against, 4) });

  // ---- who is who. "Harrow" and "Ellen" join "Ellen Harrow", unless two people could be meant.
  const RANK = /^(the|commander|captain|major|colonel|lieutenant|sergeant|corporal|private|general|admiral|doctor|dr|professor|prof|inspector|detective|officer|director|president|king|queen|prince|princess|father|brother|sister|uncle|aunt)\.? /i;
  const parts = n => { let s = n.trim(); while (RANK.test(s)) s = s.replace(RANK, ''); return s.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').split(/\s+/).filter(Boolean); };
  function people(names) {
    const g = new Map(); for (const n of names) { const k = parts(n).join(' ') || n.toLowerCase(); if (!g.has(k)) g.set(k, []); if (!g.get(k).includes(n)) g.get(k).push(n); }
    const keys = [...g.keys()].sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length), full = [];
    for (const k of keys) { const w = k.split(' '), fit = full.filter(f => f.k.split(' ').length > w.length && w.every(x => f.k.split(' ').includes(x))); if (fit.length === 1) fit[0].names.push(...g.get(k)); else full.push({ k, names: [...g.get(k)] }); }
    return full.map(f => ({ name: f.names[0], names: f.names }));
  }

  // The first word of a sentence is written large too, so it is not taken for a part of a name.
  const FIRST = /^(?:Then|When|While|After|Before|Now|Here|There|This|That|These|Those|The|An?|And|But|Or|So|If|As|He|She|It|They|We|You|His|Her|Their|Its|My|Your|Our|Who|What|Where|Why|How|Yes|No|Not|Well|Oh|In|On|At|For|From|With|By|To|Of|One|Some|All|Both|Nobody|Everyone|Someone|Somebody|Anyone|Even|Just|Only|Still|Once|Suddenly|Finally|Perhaps|Maybe|Because|Although|Though|Since|Until|Did|Does|Do|Is|Was|Are|Were|Had|Has|Have|Can|Could|Would|Should|Will)(?:[’']\p{L}+)?$/u;
  const TITLE = /^(?:Mr|Mrs|Miss|Ms|Dr|Doctor|Professor|Captain|Commander|Major|Colonel|Sergeant|Sir|Lady|Lord|Uncle|Aunt|The)\.?$/;
  // ---- a name under the finger: someone already known, or a name that the words up to here clearly use for a person
  const VERB = "(?:said|says|asked|asks|replied|answered|nodded|shrugged|smiled|laughed|sighed|frowned|grinned|whispered|shouted|called|looked|turned|walked|stood|sat|thought|wondered|cried|muttered|murmured)", BIG = "\\p{Lu}[\\p{L}'’-]*\\p{Ll}";
  const safe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function person({ blocks, mem, book, atlas }, n, at) {
    if (!new RegExp(`^${BIG}(?: ${BIG}){0,3}$`, 'u').test(n) || n.length > 40 || FIRST.test(n.split(' ')[0]) || isPlace(mem, n) || isThing(mem, n) || Object.values(atlas?.grounds || {}).some(g => g.bodies?.[n])) return false; const from = story(book, mem, at), k = safe(n), seen = new RegExp(`(?:\\b${VERB} ${k}|(?:^|[^\\p{L}])${k} ${VERB}\\b|\\b(?:Mr|Mrs|Miss|Ms|Dr|Doctor|Professor|Captain|Commander|Major|Colonel|Sergeant|Sir|Lady|Lord|Uncle|Aunt)\\.? ${k})(?![\\p{L}])`, 'u');
    for (let i = at; i >= from; i--) if (seen.test(words(blocks[i].slice(1)))) return true; return false;
  }
  function named(B, i, at, pos) {
    const text = words(B.blocks[i].slice(1)), hit = n => { for (let a = text.indexOf(n); a >= 0; a = text.indexOf(n, a + 1)) if (a <= pos && pos <= a + n.length && !/[\p{L}\p{N}]/u.test(text[a - 1] || '') && !/[\p{L}\p{N}]/u.test(text[a + n.length] || '')) return true; return false; };
    // A first or last name alone means the one known person who has it.
    const k = known(B, at), alone = p => p.names.flatMap(n => { const w = n.split(' '); return w.length > 1 ? w.filter(x => x.length > 2 && /^\p{Lu}\p{Ll}/u.test(x) && !TITLE.test(x) && !k.cast.some(o => o !== p && o.names.some(m => m.split(' ').includes(x)))) : []; }), p = k.cast.flatMap(p => [...p.names, ...alone(p)].map(n => [n, p])).filter(([n]) => /^\p{Lu}/u.test(n.replace(/^the /i, '')) && hit(n)).sort((a, b) => b[0].length - a[0].length)[0]; if (p) return { name: p[1].name, portrait: p[1].portrait, later: p[1].later };
    const run = [...text.matchAll(new RegExp(`${BIG}(?: ${BIG}){0,3}`, 'gu'))].find(m => m.index <= pos && pos <= m.index + m[0].length); if (!run || k.spots.some(s => s.names.some(n => samePlace(n, run[0]) === 2))) return null;
    const w = run[0].split(' '); for (let len = w.length; len; len--) for (let a = 0; a + len <= w.length; a++) { const n = w.slice(a, a + len).join(' '); if (hit(n) && person(B, n, at)) { const q = k.cast.find(p => p.names.some(x => parts(x).join() === parts(n).join())); return { name: q?.name || n, portrait: q?.portrait || '', later: !!q?.later }; } } return null;
  }
  // ---- whose portrait is worth painting unasked: the few who recur most, and the few whose look is out of the ordinary
  const looksOf = (p, mem, from, at) => [...p.lines.filter(l => l.kind === 'look').map(l => l.quote), ...mem.looks.filter(l => l.at >= from && l.at <= at && p.names.includes(l.name)).map(l => l.look)];
  const standout = l => `Below is what a book has said so far about how some of its people look. Which of them look so out of the ordinary that a reader who cannot picture things would be helped by a portrait? Striking clothes, build, face, many colours or many details count. Ordinary hair, a uniform or an age alone do not. At most 3, and none if no one stands out.\n\n${l.map(([n, q], i) => `${i + 1}. ${n}\n${q.map(x => '- ' + x).join('\n')}`).join('\n')}\n\nReply with only JSON, the numbers, the most striking first:\n{"stand":[1]}`;
  // ---- what may be shown at a place in the book: nothing from further on, nothing from another story of a collection
  function known({ book, blocks, mem, atlas }, at) {
    const from = story(book, mem, at), here = l => (l || []).filter(x => x.at >= from && x.at <= at), sets = here(atlas?.lines), looks = here(mem.looks), shows = v => v.at >= from && (v.at <= at || (!!v.asked && story(book, mem, v.at) === from));   // one that was asked for on a page is no secret, although it may stand some lines further on
    const thing = n => isPlace(mem, n) || isThing(mem, n), names = [...new Set([...looks.filter(l => l.kind === 'person').map(l => l.name), ...sets.map(l => l.name), ...Object.entries(mem.sheets || {}).filter(([, v]) => v.img && shows(v)).map(([n]) => n)])].filter(n => !thing(n));
    const text = blocks.slice(from, at + 1).map(b => words(b.slice(1))).join('\n'), count = l => Math.max(0, ...l.map(n => { const k = n.replace(/^(the|a|an) /i, ''); let c = 0; for (let i = text.indexOf(k); i >= 0; i = text.indexOf(k, i + k.length)) c++; return c; }));
    const uniq = l => { const seen = []; return l.filter(x => { const k = plainer(x.quote).toLowerCase(); if (seen.some(s => s.includes(k) || k.includes(s))) return false; seen.push(k); return true; }); };
    const cast = people(names).map(p => {
      const mine = n => p.names.includes(n), sheet = Object.entries(mem.sheets || {}).filter(([n, v]) => v.img && v.at >= from && p.names.some(x => parts(x).join() === parts(n).join() || x === n)), now = sheet.filter(([, v]) => shows(v)).sort((a, b) => b[1].at - a[1].at)[0], g = now && atlas?.faces?.[now[0]];
      return { ...p, lines: uniq(sets.filter(l => mine(l.name)).sort((a, b) => (a.kind === 'who') - (b.kind === 'who') || a.at - b.at)), portrait: now ? now[1].img : '', later: !now && sheet.length > 0, guess: g && g.img === now[1].img ? g : null, times: count(p.names) };
    }).sort((a, b) => b.times - a.times);

    // places: one entry for the same name with or without an article
    const spots = [], spot = n => { let s = spots.find(s => samePlace(s.name, n) === 2); if (!s) spots.push(s = { name: n, names: [n], lines: [], links: [], up: null }); else if (!s.names.includes(n)) s.names.push(n); return s; };
    for (const l of looks) if (l.kind === 'place') spot(l.name); for (const l of here(atlas?.places)) spot(l.name).lines.push(l);
    const links = here(atlas?.links).map(l => ({ ...l, a: spot(l.a), b: spot(l.b) }));
    for (const l of links) if (l.rel === 'in' && !l.b.up) { let x = l.a, loop = false; for (let n = 0; x && n < 40; n++, x = x.up) if (x === l.b) loop = true; if (!loop) { l.b.up = l.a; l.b.upLine = l; } }
    // "Mill storage area" is part of the Mill by its name alone.
    for (const s of spots) if (!s.up && PART.test(s.name)) { const n = bare(s.name), o = spots.filter(x => x !== s && n.startsWith(bare(x.name) + ' ')).sort((a, b) => b.name.length - a.name.length)[0]; let x = o; while (x && x !== s) x = x.up; if (o && !x) s.up = o; }
    // real places: under their world, at their true position. Without a map of that world they are places like any other.
    const g = atlas?.grounds?.[from], real = g?.real || {}, worlds = Object.fromEntries(Object.entries(g?.worlds || {}).filter(([, w]) => w)), bodies = g?.bodies || {};
    for (const s of [...spots]) { s.body = s.names.map(n => bodies[n]).find(b => worlds[b]) || ''; const r = s.names.map(n => real[n]).find(r => worlds[r?.w]); if (r) s.real = r; }
    for (const l of here(g?.placed)) {     // the book's own places, where it puts them on the planet
      const s = spot(l.b); if (s.real || s.body) continue; if (l.rel === 'pos') { if (!worlds[l.w]) continue; s.said ??= { lat: l.lat, lon: l.lon, w: l.w }; links.push({ ...l, a: s, b: s }); continue; }
      const a = spot(l.a); let x = a, loop = false; for (let n = 0; x && n < 40; n++, x = x.up) if (x === s) loop = true; if (loop) continue; if (!links.some(o => o.rel === l.rel && o.a === a && o.b === s)) links.push({ ...l, a, b: s }); if (l.rel === 'in' && (!s.up || s.up.body)) { s.up = a; s.with = null; }
    }
    // the way the main character has gone so far; other people's stops are left out
    const told = here(g?.route), heads = people([...new Set(told.map(l => l.who))]).map(p => ({ ...p, n: told.filter(l => p.names.includes(l.who)).length })).sort((a, b) => b.n - a.n)[0], way = heads ? told.filter(l => heads.names.includes(l.who)).map(l => { const s = spot(l.b); if (worlds[l.real?.w]) s.real ??= l.real; else if (worlds[l.said?.w]) s.said ??= l.said; return { s, at: l.at, quote: l.quote, how: l.how }; }) : [];
    for (const s of [...spots]) if (s.real || s.said) { const w = (s.real || s.said).w; let p = spots.find(x => x.body === w); if (!p) spots.push(p = { name: worlds[w].name, names: [worlds[w].name], lines: [], links: [], up: null, body: w }); let x = s; while (x.up) x = x.up; if (x !== p && !x.body) { x.up = p; x.with = null; } }
    // What stands next to or above something on a world or main region is taken to be in it too, largest container first so a small sub-place does not capture places outside it.
    const kids = s => spots.filter(x => x.up === s).length, roots = spots.filter(s => !s.up && (s.body || kids(s) >= 2)).sort((a, b) => !!b.body - !!a.body || kids(b) - kids(a));
    for (const root of roots) for (let go = true; go;) { go = false; for (const l of links) if (l.rel === 'by' || l.rel === 'up' || l.rel === 'down' || DIRS[l.rel]) for (const [s, o] of [[l.a, l.b], [l.b, l.a]]) { const u = o.up || o.with; let x = u; while (x && x !== s) x = x.up || x.with; if (u === root && !x && !s.up && !s.with && s !== root) { s.with = root; go = true; } } }
    const pics = g?.spots || {};
    for (const s of spots) { const seen = new Set(); let x = s; while (x && !x.body && !seen.has(x)) { seen.add(x); x = x.up || x.with; } s.world = x?.body || ''; const m = Object.entries(pics).find(([n, v]) => v?.img && v.at <= at && s.names.some(k => samePlace(k, n) === 2)); if (m) s.pic = m[1].img; }
    for (const l of links) { l.a.links.push(l); if (l.b !== l.a) l.b.links.push(l); } for (const s of spots) { s.lines = uniq(s.lines); s.times = count(s.names); s.inside = spots.filter(x => (x.up || x.with) === s); }
    return { cast, spots, worlds, route: { who: heads?.name || '', stops: way }, painted: g?.img || '', links: links.filter(l => l.rel !== 'in' && l.a !== l.b) };
  }
  // The level of the map to begin with: the one that holds the most places.
  function level({ spots }) { let best = null, n = spots.filter(s => !s.up && !s.with && (s.links.length || s.inside.length)).length; for (const s of spots) if (s.inside.length > n) { best = s; n = s.inside.length; } return best; }
  // One level: the places directly inside `top` (or in nothing), and how they are joined. Only what the book joins itself is
  // joined here: a link with something inside one of these places is told on that place's own page.
  function view({ spots, links }, top, most = 12, only = null) {
    const all = only || spots.filter(s => (s.up || s.with || null) === (top || null)), joins = [];
    for (const l of links) { const { a, b } = l; if (a === b || !all.includes(a) || !all.includes(b)) continue; const dir = DIRS[l.rel] ? l.rel : '', j = joins.find(j => (j.a === a && j.b === b) || (j.a === b && j.b === a)); if (!j) joins.push({ a, b, dir, far: l.far, lines: [l] }); else { j.lines.push(l); if (!j.dir && dir) j.dir = j.a === a ? dir : BACK[dir]; j.far ||= l.far; } }
    const joined = all.filter(s => joins.some(j => j.a === s || j.b === s)), rest = all.filter(s => !joined.includes(s)).sort((a, b) => b.times - a.times), main = joined.sort((a, b) => b.times - a.times).slice(0, most);
    return { nodes: main, joins: joins.filter(j => main.includes(j.a) && main.includes(j.b)), loose: rest, more: joined.length - main.length };
  }
  // A real world as the map. Real places are pins at their true position. A place that the book puts in, next to or in some
  // direction of a real one is shown there too, as `rough`. All others have no position, and stay off the planet.
  function globe({ spots, links, route: whole, worlds }, top) {
    const world = worlds[top.body], route = { ...whole, stops: whole.stops.filter(x => !x.s.world || x.s.world === top.body) }, away = new Set(whole.stops.flatMap((x, i, l) => i && x.s.world === top.body && l[i - 1].s.world && l[i - 1].s.world !== top.body ? [x] : []));      // stops on another world are on that world's map; no line leads there
    const same = (a, b) => a === b || (!!a?.real && !!b?.real && a.real.w === b.real.w && a.real.real === b.real.real);      // one real place under two names is one pin
    const inside = s => { let x = s; for (let n = 0; x && n < 40; n++, x = x.up || x.with) if (x === top) return x !== s; return false; }, all = spots.filter(inside), pins = all.filter(s => s.real && s.real.w === top.body).sort((a, b) => b.times - a.times).filter((s, i, l) => l.findIndex(x => same(x, s)) === i).map(s => ({ s, lat: s.real.lat, lon: s.real.lon, r: s.real.size / 2 / world.km, rough: false })), base = [...pins]; for (const s of all) if (s.said?.w === top.body && !s.real) pins.push({ s, lat: s.said.lat, lon: s.said.lon, r: 0, rough: false, said: true }); const used = new Map(), walked = s => route.stops.some(x => x.s === s);
    const add = (s, p, dir) => { if (pins.some(x => x.s === s)) return; const n = used.get(p) || 0; used.set(p, n + 1); const [x, y] = DIRS[dir] || [[0, 1], [.9, .5], [-.9, .5], [.8, -.7], [-.8, -.7]][n % 5], far = Math.min(9, p.r * .35), town = p.r < 5; pins.push({ s, lat: town ? p.lat : Math.max(-88, Math.min(88, p.lat - y * far)), lon: town ? p.lon : p.lon + x * far, px: town ? [x * 26, y * 26] : null, r: 0, rough: true, of: p.s, how: DIRS[dir] ? COMPASS[dir] + ' of' : p.s === s.up ? 'somewhere in' : 'near' }); };
    for (const p of base) for (const s of all.filter(s => s.up && same(s.up, p.s) && !s.real).sort((a, b) => walked(b) - walked(a) || b.times - a.times).slice(0, 3)) add(s, p, '');
    for (const l of links) for (const [o, s, rel] of [[l.a, l.b, l.rel], [l.b, l.a, BACK[l.rel] || l.rel]]) { const p = base.find(x => same(x.s, o)); if (p && !s.real && all.includes(s) && (rel === 'by' || DIRS[rel])) add(s, p, rel); }
    const on = s => pins.find(p => same(p.s, s)), joins = []; for (const l of links) { const a = on(l.a), b = on(l.b); if (a && b && a !== b && l.far && !joins.some(j => (j.a === a && j.b === b) || (j.a === b && j.b === a))) joins.push({ a, b, far: l.far }); }
    // A region this wide (km) has no point to draw a line to: its middle can lie far from the way. It stays in the list of stops.
    const wide = s => s.real && (s.real.size > 1200 || /^(country|continent|ocean)\b/i.test(s.real.type));
    // The path: from stop to stop. A leg is sure when both its ends are, and no stop without a position lies between them.
    const legs = []; let last = null, gap = false; for (const x of route.stops) { if (away.has(x)) { last = null; gap = false; } const p = on(x.s); if (wide(x.s)) continue; if (!p) { gap = !!last; continue; } if (last && last !== p) legs.push({ a: last, b: p, sure: !gap && ![last, p].some(q => q.rough || q.s.real?.size > 200) }); last = p; gap = false; }
    if (legs.length) joins.length = 0;      // one kind of line at a time
    const rest = spots.filter(s => (s.up || s.with) === top && !on(s));
    return { world, pins, joins, legs, route, last: legs.length && same(route.stops.at(-1).s, last.s) ? last : null, rest: rest.length ? [...rest, ...pins.filter(p => !p.s.real && links.some(l => (l.a === p.s && rest.includes(l.b)) || (l.b === p.s && rest.includes(l.a)))).map(p => p.s)] : [] };
  }
  // The part of the planet to begin with: all pins, on the shorter way round.
  function frame(pins, w, h, [wide, high] = [60, 40]) {
    const L = pins.map(p => ((p.lon % 360) + 360) % 360).sort((a, b) => a - b); let gap = 360 - L.at(-1) + L[0], at = 0; for (let i = 1; i < L.length; i++) if (L[i] - L[i - 1] > gap) { gap = L[i] - L[i - 1]; at = i; }
    const span = 360 - gap, lon = L[at] + span / 2, lats = pins.map(p => p.lat), lo = Math.min(...lats), hi = Math.max(...lats), k = Math.max(w / 360, h / 180, Math.min(w / Math.max(wide, span * 1.45), h / Math.max(high, (hi - lo) * 1.5)));
    return { lon: lon > 180 ? lon - 360 : lon, lat: (lo + hi) / 2, k };
  }
  // Where the places go on the page. Stated directions are kept; everything else is only spread out so that it can be read.
  function layout(nodes, joins, width, cell) {
    const wide = width >= 640, gap = cell || (wide ? [152, 134] : [126, 136]), L = wide ? 186 : 168;
    const n = nodes.length, p = new Map(nodes.map((s, i) => { const t = i * 2.4, r = 72 * Math.sqrt(i); return [s, [Math.cos(t) * r * (wide ? 1.75 : 1), Math.sin(t) * r * (wide ? .52 : 1)]]; }));
    const separate = (scale = .5) => { for (let i = 0; i < n; i++) for (let m = i + 1; m < n; m++) { const a = p.get(nodes[i]), b = p.get(nodes[m]), dx = b[0] - a[0] || .1, dy = b[1] - a[1] || .1, ox = gap[0] - Math.abs(dx), oy = gap[1] - Math.abs(dy); if (ox > 0 && oy > 0) { if (ox < oy) { const s = Math.sign(dx) * ox * scale; a[0] -= s; b[0] += s; } else { const s = Math.sign(dy) * oy * scale; a[1] -= s; b[1] += s; } } } };
    for (let k = 0; k < 700; k++) {
      const soft = k < 500 ? 1 : .4;
      for (const j of joins) { const a = p.get(j.a), b = p.get(j.b), dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1; let mx, my, f; if (j.dir) { const [ux, uy] = DIRS[j.dir], m = Math.max(L, Math.min(d, 2 * L)); mx = ux * m - dx; my = uy * m - dy; f = .3; } else { mx = dx / d * (L - d); my = dy / d * (L - d); f = .06 * soft; } a[0] -= mx * f / 2; a[1] -= my * f / 2; b[0] += mx * f / 2; b[1] += my * f / 2; }
      separate(.5);
      if (k < 500) for (const q of p.values()) { if (wide) q[1] *= .955; else q[0] *= .985; }      // wide on desktop, tall on a phone
    }
    for (let k = 0; k < 40; k++) separate(.55);
    const X = [...p.values()].map(q => q[0]), Y = [...p.values()].map(q => q[1]), w = Math.max(width, Math.max(...X) - Math.min(...X) + gap[0] + 16), h = Math.max(...Y) - Math.min(...Y) + gap[1] + 24, sx = (w - (Math.max(...X) - Math.min(...X))) / 2 - Math.min(...X), sy = gap[1] / 2 + 8 - Math.min(...Y); for (const q of p.values()) { q[0] += sx; q[1] += sy; }
    // a direction that could not be kept, because the book's own words clash, is not shown as sure
    for (const j of joins) { const a = p.get(j.a), b = p.get(j.b), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = DIRS[j.dir]; j.sure = !!u && ((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / d / Math.hypot(...u) > .82; }
    return { at: p, w, h, compass: joins.some(j => j.sure) };
  }
  return { person, named, looksOf, standout, ask, take, doubt, kept, exact, compare, compared, own, people, known, level, view, layout, globe, frame, candidates, pin, COORDS, HOW, onMap, big, candidate, travels, routing, stops, placing, placed, land, ground, placeOwn, spot, says, COMPASS };
})();
