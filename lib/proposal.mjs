// An outing proposed by its organiser from the app's form ("Proposer une sortie").
// The server checks it before opening a GitHub issue; the publish task checks it again before adding it
// to public/proposals.js, since an issue's text can be edited by anyone who can write to it.
export const PROPOSAL_CATS = ['concert', 'expo', 'marche', 'sport', 'spectacle', 'conference', 'famille', 'cinema'];

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f`<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// → { value } or { error } (a sentence for the person who filled the form).
export function checkProposal(raw, today) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const v = {
    t: clean(r.t, 90), cat: clean(r.cat, 20), d: clean(r.d, 10), to: clean(r.to, 10), h: clean(r.h, 60),
    commune: clean(r.commune, 80), lat: +r.lat, lon: +r.lon, place: clean(r.place, 120), p: clean(r.p, 60),
    kids: r.kids === true, desc: clean(r.desc, 600), link: clean(r.link, 300)
  };
  if (v.t.length < 3) return { error: 'Donnez un titre à votre sortie.' };
  if (!PROPOSAL_CATS.includes(v.cat)) return { error: 'Choisissez une catégorie.' };
  if (!isDay(v.d) || v.d < today || v.d > addDays(today, 365)) return { error: 'La date doit être à venir, dans l\'année.' };
  if (v.to && (!isDay(v.to) || v.to < v.d || v.to > addDays(v.d, 90))) return { error: 'La date de fin doit suivre la date de début, à moins de 3 mois.' };
  if (!v.to || v.to === v.d) delete v.to;
  if (!v.commune || !(v.lat > 41 && v.lat < 51.5 && v.lon > -5.5 && v.lon < 10)) return { error: 'Choisissez la commune dans la liste.' };
  if (v.place.length < 2) return { error: 'Indiquez le lieu.' };
  if (v.desc.length < 10) return { error: 'Décrivez votre sortie en quelques mots.' };
  if (v.link) {
    try { const u = new URL(v.link); if (!/^https?:$/.test(u.protocol)) throw 0; v.link = u.href; } catch { return { error: 'Le lien doit être une adresse web (https://…).' }; }
  } else delete v.link;
  v.lat = +v.lat.toFixed(5);
  v.lon = +v.lon.toFixed(5);
  if (!v.h) delete v.h;
  if (!v.p) delete v.p;
  if (!v.kids) delete v.kids;
  return { value: v };
}
