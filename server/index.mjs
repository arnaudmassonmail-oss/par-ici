// Par Ici server: serves the app (public/) and finds outings around any point in France.
//   GET /api/events?lat=47.06&lon=-1.25  →  { updated, place, C, SRC, EV, CINEMAS, FILMS } (shapes of public/auto.js and data.js)
// Keys come from the environment (OPENAGENDA_KEY, DATATOURISME_KEY, TMDB_KEY) and never reach the browser.
// Run: node server/index.mjs   (Node 18+, no dependencies)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { collectAround, toCards, window, searchTermsAround } from '../lib/collect.mjs';
import { filmsAround } from '../lib/films.mjs';
import { checkProposal } from '../lib/proposal.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const OA_KEY = process.env.OPENAGENDA_KEY || '';
const DT_KEY = process.env.DATATOURISME_KEY || '';
const TMDB_KEY = process.env.TMDB_KEY || '';
// Where films come from: AlloCiné (with TMDB as plan B), or TMDB only when set to "tmdb".
const FILMS_SOURCE = process.env.FILMS_SOURCE || 'allocine';
// Proposed outings become GitHub issues to approve (a token allowed to write issues on the repository).
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPO || 'arnaudmassonmail-oss/par-ici';
const RADIUS_KM = 50;
const DAYS = 31;
const TTL_MS = 6 * 3600e3;

// Answers are cached per ~10 km square, so neighbours and repeat visits are instant.
const cache = new Map();
const cellOf = (lat, lon) => `${lat.toFixed(1)},${lon.toFixed(1)}`;

async function eventsAround(lat, lon) {
  const key = cellOf(lat, lon);
  const hit = cache.get(key);
  if (hit && (hit.pending || Date.now() - hit.at < TTL_MS)) return hit.pending || hit.data;
  const [clat, clon] = key.split(',').map(Number);
  const pending = (async () => {
    const t0 = Date.now();
    let peak = 0;
    const watch = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 200);
    let commune, searches, events;
    // Films come from another source: they are looked up meanwhile, and never hold up or break the outings.
    const films = filmsAround({ lat: clat, lon: clon, radiusKm: RADIUS_KM, source: FILMS_SOURCE, tmdbKey: TMDB_KEY, log: console.log })
      .catch(e => { console.error('Films :', e.message); return { C: {}, CINEMAS: {}, FILMS: [], failed: 1 }; });
    try {
      ({ commune, searches } = await searchTermsAround(clat, clon));
      events = await collectAround({
        lat: clat, lon: clon, radiusKm: RADIUS_KM, days: DAYS, oaKey: OA_KEY, dtKey: DT_KEY,
        oa: { searches, addTowns: 8, maxAgendas: 40, maxPages: 3 }, dt: { maxPages: 15 }
      });
    } finally { clearInterval(watch); }
    const cards = toCards(events), cine = await films;
    const data = { updated: window(DAYS).today, place: commune, ...cards, C: { ...cine.C, ...cards.C }, CINEMAS: cine.CINEMAS, FILMS: cine.FILMS };
    console.log(`${key} (${commune || '?'}) : ${data.EV.length} sorties et ${data.FILMS.length} films en ${Math.round((Date.now() - t0) / 1000)} s, mémoire max ${Math.round(peak / 1e6)} Mo`);
    // When some cinemas did not answer, the zone is asked again sooner.
    cache.set(key, { at: Date.now() - (cine.failed ? TTL_MS - 20 * 60e3 : 0), data });
    return data;
  })();
  cache.set(key, { pending });
  try { return await pending; } catch (e) { cache.delete(key); throw e; }
}

// A stray error in one collection must not take the whole service down.
process.on('unhandledRejection', e => console.error('Erreur non rattrapée :', e));
process.on('uncaughtException', e => console.error('Exception non rattrapée :', e));

// "Proposer une sortie": the form's answer, checked, becomes an issue labelled "proposition".
// Approving it (label "publier") runs .github/workflows/publish-proposal.yml, which adds it to public/proposals.js.
const recent = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (recent.get(ip) || []).filter(t => now - t < 3600e3);
  list.push(now);
  recent.set(ip, list);
  if (recent.size > 5000) recent.delete(recent.keys().next().value);
  return list.length > 5;
}
const frDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
async function propose(req, res) {
  const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 20000) return reply(413, { error: 'Texte trop long.' }); }
  let data;
  try { data = JSON.parse(raw); } catch { return reply(400, { error: 'Formulaire illisible.' }); }
  // A robot fills the hidden field: it is told all went well, and nothing is sent.
  if (data.website) return reply(200, { ok: true });
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (tooMany(ip)) return reply(429, { error: 'Trop de propositions d\'un coup : réessayez dans une heure.' });
  const { value: v, error } = checkProposal(data, window(0).today);
  if (error) return reply(400, { error });
  if (!GITHUB_TOKEN) return reply(503, { error: 'Les propositions ne sont pas encore ouvertes. Réessayez bientôt.' });
  // An "@name" in the text must not notify anyone on GitHub.
  const m = x => String(x).replace(/@/g, '@\u200b');
  const lines = [
    `**${m(v.t)}**`, '',
    `- Quand : ${frDay(v.d)}${v.to ? ' au ' + frDay(v.to) : ''}${v.h ? ', ' + m(v.h) : ''}`,
    `- Où : ${m(v.place)}, ${m(v.commune)}`,
    `- Catégorie : ${v.cat}${v.kids ? ' · adapté aux enfants' : ''}`,
    `- Prix : ${v.p ? m(v.p) : 'non indiqué'}`,
    `- Lien : ${v.link ? m(v.link) : 'aucun'}`, '',
    `> ${m(v.desc)}`, '',
    'Pour la publier dans Par Ici, ajoutez l\'étiquette **publier**. Pour la refuser, fermez simplement cette demande.', '',
    '```json', JSON.stringify(v, null, 2), '```'
  ];
  try {
    const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + GITHUB_TOKEN, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'par-ici' },
      body: JSON.stringify({ title: `Sortie proposée : ${m(v.t)} (${v.d}, ${m(v.commune)})`, body: lines.join('\n'), labels: ['proposition'] }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new Error('GitHub HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    console.log('Sortie proposée :', v.t, v.d, v.commune);
    reply(200, { ok: true });
  } catch (e) {
    console.error('Proposition :', e.message);
    reply(502, { error: 'Envoi impossible pour le moment. Réessayez dans un moment.' });
  }
}

// "Ajouter à mon agenda": the outing as a calendar file. Opened from the phone, the calendar offers to add it.
//   GET /agenda.ics?t=…&d=YYYY-MM-DD&to=…&h=14h – 18h&place=…&desc=…&url=…
function agendaFile(q) {
  const day = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '');
  const t = String(q.get('t') || 'Sortie').slice(0, 120), d = day(q.get('d')), to = day(q.get('to'));
  if (!d) return null;
  const txt = s => String(s || '').slice(0, 800).replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
  const compact = s => s.replace(/-/g, '');
  const next = s => { const x = new Date(s + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  // "20h30", "14h – 18h": a timed event on a single day; otherwise whole days.
  const m = String(q.get('h') || '').match(/(\d{1,2})\s*h\s*(\d{2})?(?:\s*(?:–|-|à)\s*(\d{1,2})\s*h\s*(\d{2})?)?/i);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Par Ici//Sorties//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${compact(d)}-${t.replace(/[^a-z0-9]/gi, '').slice(0, 40)}@par-ici`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`];
  if (m && (!to || to === d)) {
    const hm = (h, mn) => String(h).padStart(2, '0') + (mn || '00') + '00';
    const end = m[3] ? hm(m[3], m[4]) : hm((+m[1] + 2) % 24, m[2]);
    lines.push(`DTSTART:${compact(d)}T${hm(m[1], m[2])}`, `DTEND:${(m[3] ? +m[3] : +m[1] + 2) >= 24 || (m[3] && +m[3] < +m[1]) ? compact(next(d)) : compact(d)}T${end}`);
  } else lines.push(`DTSTART;VALUE=DATE:${compact(d)}`, `DTEND;VALUE=DATE:${compact(next(to || d))}`);
  const url = /^https?:\/\//.test(q.get('url') || '') ? q.get('url').slice(0, 500) : '';
  lines.push(`SUMMARY:${txt(t)}`, `LOCATION:${txt(q.get('place'))}`,
    `DESCRIPTION:${txt([q.get('h'), q.get('desc'), url && 'Dans Par Ici : ' + url].filter(Boolean).join('\n\n'))}`,
    ...(url ? [`URL:${url}`] : []), 'END:VEVENT', 'END:VCALENDAR');
  // Lines of at most 75 characters, continued with a space (calendar format).
  return lines.map(l => l.match(/.{1,74}/g).join('\r\n ')).join('\r\n') + '\r\n';
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/agenda.ics') {
    const ics = agendaFile(url.searchParams);
    if (!ics) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Date manquante'); }
    res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="sortie.ics"', 'cache-control': 'no-store' });
    return res.end(ics);
  }
  if (url.pathname === '/api/propose') {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    return propose(req, res).catch(e => { console.error(e); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  }
  if (url.pathname === '/api/events') {
    const lat = Number(url.searchParams.get('lat')), lon = Number(url.searchParams.get('lon'));
    // Metropolitan France and Corsica.
    if (!(lat > 41 && lat < 51.5 && lon > -5.5 && lon < 10)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Position hors de France métropolitaine.' }));
    }
    try {
      const data = await eventsAround(lat, lon);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=1800' });
      res.end(JSON.stringify(data));
    } catch (e) {
      console.error(e);
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Les agendas ne répondent pas pour le moment.' }));
    }
    return;
  }
  // Static files from public/, never outside it.
  const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''));
  const target = file.endsWith(path.sep) || url.pathname === '/' ? path.join(PUBLIC, 'index.html') : file;
  if (!target.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(target, (err, body) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Page introuvable'); }
    const type = TYPES[path.extname(target)] || 'application/octet-stream';
    const noCache = /\/(data|auto|proposals)\.js$|index\.html$/.test(target);
    res.writeHead(200, { 'content-type': type, 'cache-control': noCache ? 'no-cache' : 'public, max-age=86400' });
    res.end(body);
  });
}).listen(PORT, () => console.log(`Par Ici sur http://localhost:${PORT}`));
