// Harnais lot A « infinité » son/entraînement (2026-12-17) : mesure
// AVANT/APRÈS à graines identiques — couverture sous-genres de tous les
// genres, pureté des extrémités de fusion (mix 0/1), scores des fusions
// dosées et écart de jugement du tournoi (score genre pur A vs profil
// effectif sous-genre/fusion réellement demandé).
//
// Le catalogue est lu dynamiquement : le même script tourne sur le code
// d'avant (21 sous-genres, 4 familles) et d'après, les conditions sont
// donc comparables ligne à ligne pour ce qui existait déjà.
//
// Usage : npx jiti scripts/eval/inf-son.ts --label avant|apres [--out dossier] [--seeds n]
// Sortie : JSON + Markdown (défaut eval-out/).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { scoreProject } from '../../src/agents/music/scoring';
import { GENRE_IDS, genreById, type GenreProfile } from '../../src/agents/genres';
import { FAMILIES, SUBGENRES, applySubgenre, familyOfGenre } from '../../src/agents/subgenres';
import { fuseGenreProfiles } from '../../src/agents/music/fusion';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const label = arg('--label', 'mesure');
const outDir = arg('--out', 'eval-out');
const seedCount = Number(arg('--seeds', '4'));
const SEEDS = [11, 4242, 777, 2026, 99, 12345].slice(0, seedCount);
const INTENSITY = 0.85;

interface Row {
  condition: string;
  kind: 'sous-genre' | 'fusion' | 'pur';
  seed: number;
  /** score sur le profil effectif demandé (grammaire/fusion) */
  globalEffective: number | null;
  /** score sur le genre pur A (ce que le tournoi voyait avant) */
  globalPure: number | null;
  tournamentWinner: number | null;
  bpm: number;
  scale: string;
  mood: string;
  lane: string;
  earValence: number | null;
  melodyNotesPerBar: number;
  drumAttacksPerBar: number;
  reverbSize: number;
  melodyPreset: string;
  chordsPreset: string;
}

function metrics(condition: string, kind: Row['kind'], seed: number, p: Project, effective: GenreProfile): Row {
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop') ?? p.patterns[0];
  const bars = Math.max(1, hook.length / 16);
  const mel = p.tracks.find((t) => t.role === 'melody');
  const melNotes = mel ? (hook.notes[mel.id] ?? []) : [];
  const drumIds = new Set(p.tracks.filter((t) => t.kind === 'drum').map((t) => t.id));
  const drumAttacks = Object.entries(hook.notes)
    .filter(([id]) => drumIds.has(id))
    .reduce((a, [, ns]) => a + ns.length, 0);
  const presetOf = (role: string) => p.tracks.find((t) => t.role === role)?.synth?.preset ?? '';
  return {
    condition, kind, seed,
    globalEffective: scoreProject(p, { genre: effective }).global,
    globalPure: scoreProject(p).global,
    tournamentWinner: p.crew?.tournament?.winnerGlobal ?? null,
    bpm: p.bpm, scale: p.key.scale, mood: p.mood ?? '', lane: p.crew?.vision?.lane ?? '',
    earValence: p.crew?.ear?.valence ?? null,
    melodyNotesPerBar: Math.round((melNotes.length / bars) * 10) / 10,
    drumAttacksPerBar: Math.round((drumAttacks / bars) * 10) / 10,
    reverbSize: Math.round(p.fx.reverbSize * 100) / 100,
    melodyPreset: presetOf('melody'), chordsPreset: presetOf('chords'),
  };
}

const base = (seed: number): Brief => ({
  genre: 'trap', mood: '', structure: 'loop', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed,
});

// ---------------------------------------------------------- couverture
const coveredGenres = new Set(SUBGENRES.map((s) => s.genre));
const coverage = {
  families: FAMILIES.map((f) => f.id),
  subgenres: SUBGENRES.length,
  genresCovered: GENRE_IDS.filter((g) => coveredGenres.has(g)),
  genresWithoutSubgenre: GENRE_IDS.filter((g) => !coveredGenres.has(g)),
  familyFallback: Object.fromEntries(GENRE_IDS.map((g) => [g, familyOfGenre(g)])),
};

// ------------------------------------------- pureté des extrémités fusion
const PAIRS: Array<[string, string]> = [
  ['trap', 'afrobeats'], ['house', 'reggaeton'], ['boombap', 'lofi'],
  ['dnb', 'amapiano'], ['drill', 'phonk'], ['trap', 'house'],
];
function endpointLeak(aId: string, bId: string) {
  const a = genreById(aId);
  const b = genreById(bId);
  const at0 = fuseGenreProfiles(a, b, 0);
  const at1 = fuseGenreProfiles(a, b, 1);
  const drumKeys = (g: GenreProfile) => new Set(g.drums.map((d) => `${d.role}:${d.type}`));
  const aKeys = drumKeys(a);
  const bKeys = drumKeys(b);
  const leak = (fused: GenreProfile, own: GenreProfile, ownKeys: Set<string>) => ({
    // présence totale des voix propres à l'autre genre (doit tendre vers 0)
    foreignDrumPresence: Math.round(fused.drums
      .filter((d) => !ownKeys.has(`${d.role}:${d.type}`))
      .reduce((s, d) => s + (d.presence ?? 1), 0) * 1000) / 1000,
    foreignMelodyPresets: [...new Set(fused.melody?.presets ?? [])]
      .filter((x) => !(own.melody?.presets ?? []).includes(x)).length,
    foreignDigStyles: [...new Set(fused.digStyles)]
      .filter((x) => !own.digStyles.includes(x)).length,
    foreignMoods: [...new Set(fused.moods)]
      .filter((x) => !own.moods.includes(x)).length,
  });
  return {
    pair: `${aId}×${bId}`,
    mix0: leak(at0, a, aKeys),
    mix1: leak(at1, b, bKeys),
  };
}
const endpoints = PAIRS.map(([a, b]) => endpointLeak(a, b));

// ------------------------------------------------------------ génération
const rows: Row[] = [];
async function run(condition: string, kind: Row['kind'], brief: (s: number) => Brief, effective: GenreProfile) {
  for (const seed of SEEDS) {
    const p = await produceBeat(brief(seed), { log: () => {}, samples: new SampleStore() });
    rows.push(metrics(condition, kind, seed, p, effective));
  }
  console.log(`${condition} : ${SEEDS.length} graines`);
}

const fusionOnly = args.includes('--fusion-only');
for (const sub of fusionOnly ? [] : SUBGENRES) {
  await run(sub.id, 'sous-genre',
    (s) => ({ ...base(s), genre: sub.genre, subgenre: sub.id, subgenreIntensity: INTENSITY }),
    applySubgenre(genreById(sub.genre), sub, INTENSITY).profile);
}
// référence « avant » pour les genres sans sous-genre au départ
for (const g of fusionOnly ? [] : ['lofi', 'rnb', 'phonk', 'rage', 'jerseyclub']) {
  await run(`pur-${g}`, 'pur', (s) => ({ ...base(s), genre: g }), genreById(g));
}
for (const [a, b] of PAIRS) {
  for (const mix of [0.25, 0.5, 0.75]) {
    await run(`fusion-${a}-${b}-${Math.round(mix * 100)}`, 'fusion',
      (s) => ({ ...base(s), genre: a, fusion: { genreB: b, mix } }),
      fuseGenreProfiles(genreById(a), genreById(b), mix));
  }
}

const median = (xs: Array<number | null>): number | null => {
  const v = xs.filter((x): x is number => x !== null).sort((x, y) => x - y);
  return v.length ? Math.round(v[v.length >> 1] * 100) / 100 : null;
};
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

function summarize(kind: Row['kind']) {
  const rs = rows.filter((r) => r.kind === kind);
  return {
    kind, n: rs.length,
    globalEffectiveMedian: median(rs.map((r) => r.globalEffective)),
    globalEffectiveMin: rs.length ? Math.min(...rs.map((r) => r.globalEffective ?? 0)) : null,
    globalPureMedian: median(rs.map((r) => r.globalPure)),
    /** écart moyen |jugement genre pur − profil effectif| : la cible du tournoi */
    misjudgmentMean: mean(rs
      .filter((r) => r.globalEffective !== null && r.globalPure !== null)
      .map((r) => Math.abs((r.globalPure ?? 0) - (r.globalEffective ?? 0)))),
    bpmMedian: median(rs.map((r) => r.bpm)),
    drumAttacksMedian: median(rs.map((r) => r.drumAttacksPerBar)),
    melodyNotesMedian: median(rs.map((r) => r.melodyNotesPerBar)),
  };
}

const conditions = [...new Set(rows.map((r) => r.condition))].map((c) => {
  const rs = rows.filter((r) => r.condition === c);
  return {
    condition: c, kind: rs[0].kind, n: rs.length,
    globalEffectiveMedian: median(rs.map((r) => r.globalEffective)),
    globalEffectiveMin: Math.min(...rs.map((r) => r.globalEffective ?? 0)),
    misjudgmentMean: mean(rs.map((r) => Math.abs((r.globalPure ?? 0) - (r.globalEffective ?? 0)))),
    bpmMedian: median(rs.map((r) => r.bpm)),
    scales: [...new Set(rs.map((r) => r.scale))].join('/'),
    lanes: [...new Set(rs.map((r) => r.lane))].join(' · '),
    melodyPresets: [...new Set(rs.map((r) => r.melodyPreset))].join(','),
    drumAttacksMedian: median(rs.map((r) => r.drumAttacksPerBar)),
    melodyNotesMedian: median(rs.map((r) => r.melodyNotesPerBar)),
    reverbMedian: median(rs.map((r) => r.reverbSize)),
    earValenceMedian: median(rs.map((r) => r.earValence)),
  };
});

const summary = {
  label,
  generatedAt: new Date().toISOString(),
  seeds: SEEDS, intensity: INTENSITY,
  evidence: 'notes (produceBeat boucle, tournoi actif, scoring profil effectif vs genre pur)',
  coverage, endpoints,
  byKind: [summarize('sous-genre'), summarize('fusion'), summarize('pur')],
  conditions,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `inf-son-${label}.json`), JSON.stringify({ ...summary, rows }, null, 2));

const md = [
  `# Lot A son/entraînement — mesure « ${label} »`,
  '',
  `Graines identiques (${SEEDS.join(', ')}), boucle, intensité sous-genre ${INTENSITY}, tournoi actif, notes seules.`,
  '',
  '## Couverture sous-genres',
  '',
  `- Familles : ${coverage.families.join(', ')} (${coverage.subgenres} sous-genres)`,
  `- Genres couverts : ${coverage.genresCovered.join(', ')}`,
  `- Genres SANS sous-genre : ${coverage.genresWithoutSubgenre.join(', ') || 'aucun'}`,
  '',
  '## Pureté des extrémités de fusion (fuites à mix 0 / mix 1, cible 0)',
  '',
  '| Paire | Voix étrangères mix 0 | Voix étrangères mix 1 | Presets mélodie étrangers 0/1 | Dig étrangers 0/1 | Moods étrangers 0/1 |',
  '|---|---:|---:|---:|---:|---:|',
  ...endpoints.map((e) => `| ${e.pair} | ${e.mix0.foreignDrumPresence} | ${e.mix1.foreignDrumPresence} | ${e.mix0.foreignMelodyPresets}/${e.mix1.foreignMelodyPresets} | ${e.mix0.foreignDigStyles}/${e.mix1.foreignDigStyles} | ${e.mix0.foreignMoods}/${e.mix1.foreignMoods} |`),
  '',
  '## Scores par type de condition',
  '',
  '| Type | n | Score effectif médian | Score effectif min | Score genre pur médian | Écart de jugement moyen |',
  '|---|---:|---:|---:|---:|---:|',
  ...summary.byKind.map((s) => `| ${s.kind} | ${s.n} | ${s.globalEffectiveMedian ?? '—'} | ${s.globalEffectiveMin ?? '—'} | ${s.globalPureMedian ?? '—'} | ${s.misjudgmentMean ?? '—'} |`),
  '',
  '## Détail par condition',
  '',
  '| Condition | Score eff. méd. | Min | Écart jugement | BPM méd. | Gammes | Batterie/mes. | Mélodie/mes. | Reverb | Valence | Lane | Presets mélodie |',
  '|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---|',
  ...conditions.map((c) => `| ${c.condition} | ${c.globalEffectiveMedian ?? '—'} | ${c.globalEffectiveMin} | ${c.misjudgmentMean ?? '—'} | ${c.bpmMedian ?? '—'} | ${c.scales} | ${c.drumAttacksMedian ?? '—'} | ${c.melodyNotesMedian ?? '—'} | ${c.reverbMedian ?? '—'} | ${c.earValenceMedian ?? '—'} | ${c.lanes} | ${c.melodyPresets} |`),
  '',
].join('\n');
writeFileSync(join(outDir, `inf-son-${label}.md`), md);
console.log(md);
