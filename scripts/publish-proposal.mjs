// Adds an approved proposal (a GitHub issue opened by the app's form, then labelled "publier") to public/proposals.js.
// Run by .github/workflows/publish-proposal.yml with ISSUE_NUMBER and ISSUE_BODY; outings already over are dropped.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { window, previewImage, SKIP_IMG } from '../lib/collect.mjs';
import { checkProposal } from '../lib/proposal.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FILE = path.join(ROOT, 'public/proposals.js');
const { today } = window(0);
const fail = msg => { console.error(msg); fs.writeFileSync(path.join(ROOT, 'scripts/.publish-error'), msg); process.exit(1); };

const id = Number(process.env.ISSUE_NUMBER);
const blocks = [...String(process.env.ISSUE_BODY || '').matchAll(/```json\s*([\s\S]*?)```/g)];
if (!id || !blocks.length) fail('La demande ne contient pas la fiche de la sortie (bloc json).');
let raw;
try { raw = JSON.parse(blocks[blocks.length - 1][1]); } catch { fail('La fiche de la sortie est illisible (bloc json).'); }
const { value, error } = checkProposal(raw, today);
if (error) fail('Sortie non publiée : ' + error);

// The picture of the organiser's page (its og:image), as for the hand-made outings.
let img;
if (value.link) {
  try {
    const r = await fetch(value.link, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; par-ici)' }, signal: AbortSignal.timeout(15000) });
    const found = r.ok && previewImage(await r.text());
    if (found && !SKIP_IMG.test(found)) img = new URL(found.replace(/&amp;/g, '&'), r.url).href;
  } catch (e) { console.log('Image de la page :', e.message); }
}

const ctx = {};
vm.runInNewContext(fs.readFileSync(FILE, 'utf8') + '\n;this.list = PROPOSALS;', ctx);
const list = ctx.list.filter(p => p.id !== id && (p.to || p.d) >= today);
list.push({ id, ...value, ...(img ? { img } : {}) });
list.sort((a, b) => a.d.localeCompare(b.d));
fs.writeFileSync(FILE, `// Sorties proposées par leurs organisateurs depuis l'appli (« Proposer une sortie ») et validées.
// Écrit par scripts/publish-proposal.mjs quand une demande GitHub reçoit l'étiquette « publier ». Ne pas modifier à la main.
const PROPOSALS = ${JSON.stringify(list, null, 1)};
`);
console.log(`Publiée : ${value.t} (${value.d}, ${value.commune})${img ? ', avec image' : ''}. ${list.length} sortie(s) proposée(s) en ligne.`);
