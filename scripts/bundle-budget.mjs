// Budget bundle avant push : l'entrée doit rester légère pour Xiaomi/PC faible.
// Les gros modules (studio, CrewOS, SDK, lamejs) vivent en chunks paresseux.
//
// Ratchet vague 2 (2026-12-16) : l'ancien plafond (650 Ko / gzip 230 Ko)
// laissait l'entrée regrossir de 70 % sans alerte — c'est exactement ce qui
// s'est passé entre le round 3 (362 Ko) et la vague 1 (391 Ko). Après le
// split lazy de la persistance CrewOS, l'entrée mesure ~387 Ko / gzip
// ~125 Ko ; les plafonds ci-dessous gardent ~8 % de marge pour du vrai
// code d'entrée, et tout dépassement doit se justifier par un nouveau
// split, pas par un relèvement silencieux.
//
// Vague 4 : le budget couvre aussi le GRAPHE INITIAL (entrée + imports
// statiques transitifs + CSS d'entrée + modulepreload de index.html —
// ce que le premier écran télécharge vraiment, pas seulement le chunk
// index) et le TOTAL JS+CSS de dist/assets (ce que l'APK/installateur
// embarque). Un split qui déplace du poids de l'entrée vers un import
// statique ne peut plus contourner le budget.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basename, join } from 'node:path';

const dist = join(process.cwd(), 'dist');
const assets = join(dist, 'assets');
if (!existsSync(assets)) { console.error('dist/assets introuvable : lance npm run build avant.'); process.exit(1); }
const files = readdirSync(assets).filter((f) => /\.(js|css)$/.test(f));
const rows = files.map((f) => {
  const buf = readFileSync(join(assets, f));
  return { f, bytes: statSync(join(assets, f)).size, gzip: gzipSync(buf).length, text: f.endsWith('.js') ? buf.toString('utf8') : '' };
}).sort((a, b) => b.bytes - a.bytes);
for (const r of rows.slice(0, 12)) console.log(`${r.f}\t${Math.round(r.bytes / 1024)} Ko\tgzip ${Math.round(r.gzip / 1024)} Ko`);

const byName = new Map(rows.map((r) => [r.f, r]));
const entry = rows.find((r) => /^index-.*\.js$/.test(r.f));
if (!entry) { console.error('Chunk entrée introuvable : lance npm run build avant.'); process.exit(1); }

// Graphe initial : fermeture des imports statiques depuis l'entrée
// (import ... from "./x.js" / import "./x.js"), hors import() dynamique,
// + assets référencés par index.html (script, CSS, modulepreload).
const initial = new Set([entry.f]);
const queue = [entry.f];
const staticImport = /(?:^|[;\n])\s*import\s*(?:[^('"]*?\sfrom\s*)?["']\.\/([^"']+\.js)["']/g;
while (queue.length) {
  const current = byName.get(queue.pop());
  if (!current) continue;
  for (const match of current.text.matchAll(staticImport)) {
    const name = basename(match[1]);
    if (byName.has(name) && !initial.has(name)) { initial.add(name); queue.push(name); }
  }
}
const indexHtml = existsSync(join(dist, 'index.html')) ? readFileSync(join(dist, 'index.html'), 'utf8') : '';
for (const match of indexHtml.matchAll(/(?:src|href)="\.\/assets\/([^"]+\.(?:js|css))"/g)) {
  if (byName.has(match[1])) initial.add(match[1]);
}
const sum = (list) => list.reduce(
  (acc, r) => ({ bytes: acc.bytes + r.bytes, gzip: acc.gzip + r.gzip }),
  { bytes: 0, gzip: 0 },
);
const initialRows = rows.filter((r) => initial.has(r.f));
const initialTotal = sum(initialRows);
const grandTotal = sum(rows);
console.log(`Graphe initial (${initialRows.length} fichiers) : ${Math.round(initialTotal.bytes / 1024)} Ko, gzip ${Math.round(initialTotal.gzip / 1024)} Ko — ${initialRows.map((r) => r.f).join(', ')}`);
console.log(`Total JS+CSS (${rows.length} fichiers) : ${Math.round(grandTotal.bytes / 1024)} Ko, gzip ${Math.round(grandTotal.gzip / 1024)} Ko.`);

// Vague 2 lot A (2026-12-17) : templates+blueprints sortis de l'entrée
// (import dynamique au clic) — entrée 410 -> 393 Ko, graphe initial
// 487 -> 471 Ko, gzip initial 146 -> 140 Ko. Plafonds resserrés.
const ENTRY_MAX = 405_000, ENTRY_GZIP_MAX = 132_000, ANY_MAX = 550_000, ENTRY_CSS_MAX = 90_000;
// Plafonds vague 4, mesurés sur le build du 2026-12-16 : graphe initial
// 441 Ko / gzip 138 Ko, total 2 662 Ko / gzip 819 Ko (voir README).
// ~10 % de marge, ratchet ensuite.
// Vague 6 (2026-12-16) : graphe initial 490 -> 500 Ko, mesuré 494 Ko /
// gzip 144 Ko. Justifié par le modèle initial incompressible (piste
// audio/voix, routage, cartes tempo/signature, automation master dans
// la normalisation/migration du projet restauré au boot) ; toutes les
// surfaces lourdes restent paresseuses (Vague6Panel ~42 Ko, voix/FLAC/
// import MIDI en chunks lazy). Gzip initial inchangé sous le plafond.
const INITIAL_MAX = 485_000, INITIAL_GZIP_MAX = 148_000;
// Vague 5 (2026-12-16) : total gzip 910 → 945 Ko, justifié par du code
// fonctionnel réel en chunks paresseux (exécuteurs modules ~49 Ko,
// ResourceHunter, crew/autonomie sources uniques, cloud auto,
// microtons) ; graphe initial inchangé (472 Ko / gzip 141 Ko mesurés),
// entrée inchangée. Ratchet ensuite : tout nouveau dépassement doit
// d'abord chercher un split ou une suppression.
// Vague 6 : total 2 950 -> 3 010 Ko, gzip 945 -> 965 Ko, mesurés
// 2 989 Ko / gzip 954 Ko. Justifié par du code fonctionnel réel en
// chunks paresseux : piste audio/voix + DSP voix locale, import MIDI,
// routage/gel, encodeur FLAC/Ogg FLAC, presets loudness,
// audio-to-MIDI et leurs surfaces UI. Aucune dépendance ajoutée.
// Ratchet ensuite.
// Vécu réel (2026-12-16 soir) : total 3 010 -> 3 030 Ko, mesuré
// 3 017 Ko / gzip 941 Ko. Justifié par les panneaux packs de contenu
// et IA locale (catalogue, téléchargeur, sonde) en chunks paresseux ;
// graphe initial et entrée inchangés sous leurs plafonds.
// Lecteur SFZ + packs (2026-12-17) : total 3 030 -> 3 060 Ko, gzip
// 965 -> 980 Ko, mesurés 3 057 Ko / gzip 978 Ko. Justifié par le
// parseur SFZ + installeur zip en flux + store OPFS, tous en chunks
// paresseux (install ~16 Ko, store ~2 Ko) ; graphe initial et entrée
// inchangés sous leurs plafonds. Ratchet ensuite.
// Runtime ONNX embarqué (2026-12-17) : total 3 060 -> 3 680 Ko,
// gzip 980 -> 1 180 Ko, mesurés 3 623 Ko / gzip 1 143 Ko. Justifié
// par le chunk worker IA locale paresseux (552 Ko, gzip 155 Ko :
// Transformers.js 4.3.2 + onnxruntime-web, chargé seulement quand
// un modèle opt-in est utilisé) et le code consommateur (panneau,
// RAG hybride, tâches bornées). Graphe initial inchangé (487 Ko /
// gzip 145 Ko mesurés) : le premier écran ne paie rien. Ratchet
// ensuite.
// Téléchargements automatiques + correctifs terrain (2026-12-17) :
// total 3 680 -> 3 720 Ko, mesuré 3 699 Ko / gzip 1 144 Ko.
// Justifié par du code fonctionnel réel en chunks paresseux :
// gestionnaire de téléchargement automatique zéro geste, client
// GitHub fichier par fichier avec reprise, bannières discrètes
// (crew + téléchargements, passées en lazy : entrée 410 Ko et
// graphe initial 487 Ko, sous leurs plafonds). Aucune dépendance
// ajoutée. Ratchet ensuite.
// Discussion IA locale + goût + corpus libre + grands modèles
// (2026-12-17) : total 3 720 -> 3 735 Ko, gzip 1 180 -> 1 190 Ko,
// mesurés 3 722 Ko / gzip 1 182 Ko. Justifié par du code réel en
// chunks paresseux : discussion crew branchée Qwen/repli honnête,
// récap goût appris, quarantaine corpus libre, planificateur
// grands modèles + job par tuiles. Graphe initial inchangé
// (487 Ko / gzip 146 Ko). Aucune dépendance ajoutée. Ratchet ensuite.
// Lot D vague 2 (2026-12-17) : total 3 735 -> 3 765 Ko, gzip
// 1 190 -> 1 200 Ko, mesurés 3 755 Ko / gzip 1 194 Ko. Justifié par
// les moteurs réels des modules autrefois « aperçu » en chunks
// paresseux (module-engines ~18 Ko + panneau moteurs, priors Groove
// MIDI) ; graphe initial inchangé (487 Ko / gzip 146 Ko), entrée
// sous plafond. Aucune dépendance ajoutée. Ratchet ensuite.
// Fusion vague 2 lots A+B+C+D (2026-12-17) : total 3 765 -> 3 820 Ko,
// gzip 1 200 -> 1 225 Ko, mesurés 3 718 Ko / gzip 1 185 Ko au build
// de fusion (3 807 501 o / gzip 1 213 018 o au check complet).
// Justifié par du code réel en chunks paresseux : synchro DAG +
// historique, export un tap vérifié + pochette, référence audio,
// Spotify PKCE complet, voix automatique, moteurs modules, priors
// Groove. Graphe initial en baisse (471 Ko / gzip 140 Ko, lot A).
// Aucune dépendance ajoutée. Ratchet ensuite.
// Fusion points 1-8 + sous-genres (2026-12-17) : total 3 820 -> 4 000 Ko,
// gzip 1 225 -> 1 280 Ko, mesurés 3 983 603 o / gzip 1 272 882 o.
// Justifié par du code fonctionnel réel en chunks paresseux : radio
// personnelle, cours intégrés, versions/live, album automatique, fusion
// de genres, capteurs téléphone-instrument, voix fredonnée, stems/remix,
// signature sonore, sortie pro (pochette/vidéo/métadonnées/splits),
// collaboration signée, sauvegarde chiffrée, santé auditive, grammaires
// de sous-genres. La fusion avait d'abord fait fuiter radio/genres,
// sous-genres et le catalogue modules dans l'entrée (446 Ko, graphe
// initial 526 Ko) : modules légers radio-state / subgenre-ids /
// module-collections, entrée revenue à 398 Ko et graphe initial à
// 477 Ko, sous leurs plafonds inchangés — le premier écran ne paie
// rien, seul l'embarqué grossit (+2,6 Ko de duplication des modules
// légers dans les chunks paresseux, prix du split). Aucune dépendance
// ajoutée. Ratchet ensuite.
// Lot B modules vague infinité (2026-12-17) : total 4 000 -> 4 040 Ko,
// gzip 1 280 -> 1 295 Ko, mesurés 4 026 886 o / gzip 1 289 691 o.
// Justifié par du code fonctionnel réel en chunks paresseux : moteurs
// LivePad/JamRoom/PromoClipLab/VisualLab (panneau lazy ~26 Ko, derniers
// modules « aperçu » transformés), série A/B multi-rounds, export album
// complet ZIP. Split cherché d'abord : panneaux en lazy, grille de pads
// factorisée, anciens panneaux figés supprimés (PhaseModules -2,4 Ko,
// ExecutorPanels -1,8 Ko) ; graphe initial inchangé (466 Ko / gzip
// 138 Ko), entrée inchangée. Aucune dépendance ajoutée. Ratchet ensuite.
// Lot B relais UI + extensions (2026-12-17) : total 4 040 -> 4 120 Ko,
// gzip 1 295 -> 1 325 Ko, mesurés 4 097 693 o / gzip 1 310 735 o.
// Justifié par du code fonctionnel réel en chunks paresseux : panneaux
// relais E2EE / sauvegarde scellée / sortie pro (lazy, ~63 Ko) qui
// branchent les modules du lot C jusque-là sans écran, extensions
// album/A-B/scellé/pro. Graphe initial inchangé (467 Ko / gzip 138 Ko),
// entrée inchangée : le premier écran ne paie rien. Aucune dépendance
// ajoutée, aucun serveur déployé. Ratchet ensuite.
// Vague réalisme des instruments (2026-12-17, lots A-D + intégration) :
// total 4 120 -> 4 145 Ko, gzip 1 325 -> 1 345 Ko, mesurés
// 4 133 626 o / gzip 1 338 868 o après factorisations (geste basse
// partagé, choke partagé, tables compactes, hash partagé ; regroupement
// de chunks essayé et rejeté : il tirait le lazy dans le graphe initial).
// Justifié par du code fonctionnel réel en chunks paresseux : modèles
// physiques mélodiques/drums/vents/cordes, interprétation par famille,
// packs enregistrés, branchements round-robin/soutenus. Graphe initial
// inchangé (463 Ko / gzip 139 Ko), entrée inchangée : le premier écran
// ne paie rien. BLOQUANT à valider avant push : ce relèvement est le
// prix de la vague, pas un blanc-seing — ratchet ensuite.
// Lot E vague infinité (2026-12-17) : marge RECONSTITUÉE sans relever
// les plafonds — factorisations réelles des tables homogènes (fabriques
// positionnelles documentées : presets/genres/subgenres/direction/
// worldMusic/connectivity/templates/freeProviders/crewos/completeness/
// integratedIntel/studio-os/local-intelligence, valeurs prouvées
// identiques par snapshot JSON avant/après) + treeshake renforcé
// (propertyReadSideEffects/unknownGlobalSideEffects false). Mesuré :
// total 4 134 399 -> 4 101 556 o (-32 843), gzip 1 339 041 ->
// 1 337 273 o (-1 768), entrée 402 829 -> 397 443 o (-5 386),
// graphe initial 463 -> 458 Ko. Marges : total 10 601 -> 43 444 o,
// gzip 5 959 -> 7 727 o, entrée 2 171 -> 7 557 o. Plafonds inchangés ; ratchet ensuite :
// la marge regagnée est pour les vagues suivantes, pas un blanc-seing.
// Lot E marge bundle (2026-12-18) : marge RECONSTITUÉE sans relever les
// plafonds — client API Anthropic interne (src/agents/claude/client.ts,
// même surface/comportement que le SDK pour beta.messages.stream +
// models.retrieve, prouvé par tests/claude-client.test.ts) remplace
// @anthropic-ai/sdk (~390 Ko attribués : tool runners, environnements,
// tracing, credentials tirés par le constructeur, intreeshakables) ;
// dépendance retirée de package.json/package-lock. Mesuré : total
// 4 123 481 -> 3 721 325 o (-402 156), gzip 1 341 659 -> 1 256 327 o
// (-85 332), 103 -> 101 fichiers, entrée 397 269 -> 397 261 o et graphe
// initial inchangés. Marges : total 21 519 -> 423 675 o, gzip 3 341 ->
// 88 673 o. Plafonds inchangés ; ratchet ensuite : la marge regagnée est
// pour les vagues suivantes, pas un blanc-seing.
// Lot fiab4 (2026-12-18) : marge du graphe initial RECONSTITUÉE sans
// relever les plafonds — CSS CrewOS chargé avec sa surface paresseuse
// (avant : payé dès l'écran Écouter), capture express dans le chunk
// chrome, navigation/APP_LABELS/tables rôles factorisées (snapshots
// JSON identiques), zones lazy factorisées. Mesuré base 5ced69e ->
// fiab4 : graphe initial 463 577 -> 447 220 o (-16 357), gzip initial
// 141 603 -> 139 589 o (-2 014), CSS d'entrée 70 507 -> 54 128 o,
// entrée JS 393 070 -> 393 092 o (+22 : errorFr central, erreurs en
// français), total 3 776 665 -> 3 779 608 o (+2 943 : chunk CSS
// séparé + messages FR), 101 -> 102 fichiers. Marges : entrée
// 11 908 o, graphe initial 37 780 o, total 365 394 o. Ratchet ensuite.
// Lot fiab5 (2026-12-18) : marge du graphe initial RECONSTITUÉE sans
// relever les plafonds — CSS Studio/Créer (layout, agents, séquenceur,
// pads, sampler, mixeur, morceau, lot C Studio) chargé avec
// BeatCrewApp paresseux (src/ui/studio.css, zéro règle perdue prouvé
// par comparaison multi-ensemble, cascade coarse réaffirmée en fin de
// fichier), erreurs d’écran factorisées sur errorFr (59 sites).
// Mesuré base ed047a3 -> fiab5 : graphe initial 437 -> 423 Ko
// (432 826 o), gzip initial 136 -> 134 Ko, CSS d’entrée 53 -> 39 Ko
// (39 441 o), entrée JS 393 273 -> 393 385 o (+112 : correctifs
// fiabilité), total 3 803 527 -> 3 803 352 o, 102 fichiers. Marges :
// entrée 11 615 o, graphe initial 52 174 o, total 341 648 o.
// Plafonds inchangés ; ratchet ensuite.
// Lot inf12 fiabilité/UX (2026-12-18) : marge brute RECONSTITUÉE sans
// relever les plafonds — Btn factorisé (449 sites ui/unified/crewos,
// même esprit que Tgl/Chip/Slider), clamp unique adopté (61 copies
// Math.max/min dans ui/unified/state/crewos), helper toast partagé
// (copies getState().toast + helper local SettingsView supprimés),
// foldText/foldSearchText unifiés (œ/æ partout). Mesuré base 7c9affa ->
// inf12 : total 3 842 286 -> 3 834 881 o (-7 405) malgré 10 correctifs
// vécus (réessai écran mort, recherche fermable, bannière audition
// fermable, toast erreur persistant…), entrée 393 615 -> 393 672 o,
// graphe initial 433 056 -> 433 302 o (CSS tactile recherche + panneau
// a11y PC en surimpression). Gzip total 1 300 380 -> 1 301 083 o
// (+703 : bruit de hash de chunks + CSS, marge gzip restante 43 917 o).
// Plafonds inchangés ; ratchet ensuite.
// Lot inf20 (2026-12-20) : gzip total 1 345 -> 1 347 Ko, mesuré
// 1 346 462 o après factorisations/messages raccourcis. Justifié par
// du code fonctionnel réel : reprise création après reload +
// progression honnête, exclusivité téléchargements auto/manuel,
// garde cerveau polarité profil, a11y état post-création. Entrée et
// graphe initial inchangés sous leurs plafonds. Ratchet ensuite.
// Vague inf21 (2026-12-20) : gzip total 1 347 -> 1 352 Ko, mesuré
// 1 350 201 o au check complet. Justifié par du code fonctionnel réel
// en chunks paresseux : cerveau français oral (verdicts/rétractations/
// listes/garde Qwen), téléchargements adversariaux (sur-envoi 206,
// goutte-à-goutte, installation gros fichier), perf scheduler/master,
// instruments restants, son v25, a11y verdict/lecteur. Entrée gzip
// 127 Ko et graphe initial gzip 136 Ko inchangés sous leurs plafonds :
// le premier écran ne paie rien. Aucune dépendance ajoutée. Ratchet ensuite.
// Vague inf22 (2026-12-20) : gzip total 1 352 -> 1 357 Ko, mesuré
// 1 354 505 o. Code fonctionnel réel en chunks paresseux : cerveau
// oral, téléchargements adversariaux, a11y zoom/menus, instruments
// inst18, son v26, perf rendus. Entrée gzip 127 Ko et graphe initial
// 136 Ko inchangés. Aucune dépendance ajoutée. Ratchet ensuite.
// Vague inf23 (2026-12-20) : gzip total 1 357 -> 1 359 Ko, mesuré
// 1 357 975 o. Code fonctionnel réel en chunks paresseux : cerveau
// oral, téléchargements adversariaux, a11y folds/dialogue/focus,
// instruments inst19, son v27, perf buffers partagés. Entrée gzip
// 128 Ko et graphe initial 136 Ko sous leurs plafonds. Aucune
// dépendance ajoutée. Ratchet ensuite.
const TOTAL_MAX = 4_145_000, TOTAL_GZIP_MAX = 1_359_000;
// WASM ONNX assumé et affiché : +~27 Mo dans l'APK/installateur
// (ort-wasm-simd-threaded.asyncify.wasm 26,86 Mo + factory .mjs
// 53 Ko), asyncify seul — le .jsep.wasm n'est pas requis en
// Transformers.js v4 et ne doit jamais être émis. C'est le prix
// de l'IA locale dans l'app sans CDN ni app parallèle, décidé
// avec Lorenzo (stockage 1 To) ; les poids des modèles, eux, ne
// sont pas livrés (téléchargés automatiquement en OPFS).
const WASM_MAX = 28_000_000, WORKER_MAX = 600_000;
let fail = false;
const check = (label, value, max, hint) => {
  if (value > max) { console.error(`${label} trop lourd : ${value} > ${max}. ${hint}`); fail = true; }
};
check('Entrée', entry.bytes, ENTRY_MAX, 'Split lazy requis avant de relever le plafond.');
check('Entrée gzip', entry.gzip, ENTRY_GZIP_MAX, 'Split lazy requis avant de relever le plafond.');
check('Graphe initial', initialTotal.bytes, INITIAL_MAX, 'Un import statique a grossi le premier écran : repasser en lazy.');
check('Graphe initial gzip', initialTotal.gzip, INITIAL_GZIP_MAX, 'Un import statique a grossi le premier écran : repasser en lazy.');
check('Total JS+CSS', grandTotal.bytes, TOTAL_MAX, 'Le poids embarqué (APK/installateur) dérive : auditer les chunks paresseux.');
check('Total JS+CSS gzip', grandTotal.gzip, TOTAL_GZIP_MAX, 'Le poids embarqué (APK/installateur) dérive : auditer les chunks paresseux.');
for (const r of rows) {
  // Le worker IA locale a son propre plafond explicite (runtime
  // ONNX paresseux) ; tous les autres chunks gardent ANY_MAX.
  const max = /^worker-.*\.js$/.test(r.f) ? WORKER_MAX : ANY_MAX;
  if (r.bytes > max) { console.error(`Chunk trop lourd : ${r.f} ${r.bytes} > ${max}`); fail = true; }
}
const wasmFiles = readdirSync(assets).filter((f) => /\.(wasm|mjs)$/.test(f));
const wasmTotal = wasmFiles.reduce((acc, f) => acc + statSync(join(assets, f)).size, 0);
console.log(`Runtime ONNX WASM (${wasmFiles.join(', ') || 'aucun'}) : ${Math.round(wasmTotal / 1e6 * 100) / 100} Mo assumés dans l'APK/installateur.`);
check('WASM ONNX', wasmTotal, WASM_MAX, 'Un seul WASM asyncify doit être émis ; auditer les assets du worker IA locale.');
if (wasmFiles.some((f) => f.includes('jsep'))) { console.error('WASM jsep émis : non requis en Transformers.js v4, ne pas embarquer.'); fail = true; }
if (!wasmFiles.some((f) => f.endsWith('.wasm'))) { console.error('WASM ONNX absent du build : le runtime IA locale ne peut pas démarrer hors ligne.'); fail = true; }
for (const r of rows.filter((x) => /^index-.*\.css$/.test(x.f))) {
  console.log(`${r.f}\t${Math.round(r.bytes / 1024)} Ko (CSS entrée)`);
  check('CSS d’entrée', r.bytes, ENTRY_CSS_MAX, 'Split CSS requis.');
}
if (fail) process.exit(1);
console.log(`Budget OK : entrée ${Math.round(entry.bytes / 1024)} Ko (gzip ${Math.round(entry.gzip / 1024)} Ko), graphe initial ${Math.round(initialTotal.bytes / 1024)} Ko (gzip ${Math.round(initialTotal.gzip / 1024)} Ko), total ${Math.round(grandTotal.bytes / 1024)} Ko (gzip ${Math.round(grandTotal.gzip / 1024)} Ko).`);
