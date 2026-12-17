// Harnais LIBRE PAR DÉFAUT (2026-12-17) : libre vs genre imposé à
// graines identiques — scores sur profil effectif, diversité réelle
// (ancres, mélanges, humeurs, gammes, tempo, distance de features),
// goût-caractéristiques simulé étiqueté comme tel, et 3 WAV libres
// graines variées rendus par le vrai pipeline (render-node simplifié,
// limites dites dans le README généré).
//
// Usage : npx jiti scripts/eval/libre.ts [--seeds n] [--out dossier]
//         [--wav dossier]   (WAV + README dans le dossier donné)

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { planFree } from '../../src/agents/music/free';
import { scoreProject } from '../../src/agents/music/scoring';
import { GENRE_IDS, genreById, type GenreProfile } from '../../src/agents/genres';
import { candidateFeatures, emptyTaste, freeBiasFor, type Taste } from '../../src/agents/taste';
import { SampleStore } from '../../src/audio/samples';
import { encodeWav } from '../../src/audio/dsp/wav';
import { renderProjectNode } from './render-node';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) =>
  (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const seedCount = Number(arg('--seeds', '12'));
const outDir = arg('--out', 'eval-out');
const wavDir = args.includes('--wav') ? arg('--wav', '') : '';
const SEEDS = Array.from({ length: seedCount }, (_, i) => 1000 + i * 7919);
const STEER = { energy: 0.6, complexity: 0.55 };

interface Row {
  condition: 'libre' | 'impose-trap' | 'impose-tournant';
  seed: number;
  globalEffective: number | null;
  globalPureAnchor: number | null;
  tournamentWinner: number | null;
  bpm: number;
  mood: string;
  scale: string;
  lane: string;
  anchor: string;
  sources: string;
  density: number;
  energy: number;
  complexity: number;
}

function row(condition: Row['condition'], seed: number, p: Project, effective: GenreProfile): Row {
  const f = candidateFeatures(p);
  return {
    condition, seed,
    globalEffective: scoreProject(p, { genre: effective }).global,
    globalPureAnchor: scoreProject(p).global,
    tournamentWinner: p.crew?.tournament?.winnerGlobal ?? null,
    bpm: p.bpm, mood: p.mood ?? '', scale: p.key.scale,
    lane: p.crew?.vision?.lane ?? '', anchor: p.genre ?? '',
    sources: p.crew?.free?.sources.map((s) => `${s.id}:${s.share}`).join('+') ?? p.genre ?? '',
    density: f.density, energy: f.energy, complexity: f.complexity,
  };
}

const base = (seed: number): Brief => ({
  genre: '', mood: '', structure: 'loop', sampling: 'off', ...STEER, seed,
});
const ctx = () => ({ log: () => {}, samples: new SampleStore() });

const rows: Row[] = [];
for (const seed of SEEDS) {
  const plan = planFree(seed, STEER);
  const libre = await produceBeat({ ...base(seed), free: true }, ctx());
  rows.push(row('libre', seed, libre, plan.profile));
  const trap = await produceBeat({ ...base(seed), genre: 'trap', mood: 'sombre' }, ctx());
  rows.push(row('impose-trap', seed, trap, genreById('trap')));
  const tournantGenre = GENRE_IDS[seed % GENRE_IDS.length]!;
  const tournant = await produceBeat(
    { ...base(seed), genre: tournantGenre, mood: genreById(tournantGenre).moods[0] }, ctx());
  rows.push(row('impose-tournant', seed, tournant, genreById(tournantGenre)));
  console.log(`graine ${seed} : libre ${rows[rows.length - 3].globalEffective} · trap ${rows[rows.length - 2].globalEffective} · tournant ${rows[rows.length - 1].globalEffective}`);
}

const median = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length ? Math.round(v[v.length >> 1] * 10) / 10 : null;
};
const distinct = (xs: string[]) => new Set(xs).size;
function summarize(condition: Row['condition']) {
  const rs = rows.filter((r) => r.condition === condition);
  // Distance moyenne par paire sur features normalisées (diversité vécue).
  let dist = 0;
  let pairs = 0;
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i];
      const b = rs[j];
      dist += Math.hypot(
        a.energy - b.energy, a.complexity - b.complexity,
        (a.bpm - b.bpm) / 120, (a.density - b.density) / 60,
      );
      pairs++;
    }
  }
  return {
    condition, n: rs.length,
    globalEffectiveMedian: median(rs.map((r) => r.globalEffective)),
    globalEffectiveMin: Math.min(...rs.map((r) => r.globalEffective ?? 0)),
    tournamentMedian: median(rs.map((r) => r.tournamentWinner)),
    anchors: distinct(rs.map((r) => r.anchor)),
    sourceSets: distinct(rs.map((r) => r.sources)),
    moods: distinct(rs.map((r) => r.mood)),
    scales: distinct(rs.map((r) => r.scale)),
    lanes: distinct(rs.map((r) => r.lane)),
    bpmMin: Math.min(...rs.map((r) => r.bpm)),
    bpmMax: Math.max(...rs.map((r) => r.bpm)),
    featureDistanceMean: pairs ? Math.round((dist / pairs) * 1000) / 1000 : 0,
  };
}
const summary = [summarize('libre'), summarize('impose-trap'), summarize('impose-tournant')];

// Goût-caractéristiques SIMULÉ (étiqueté) : verdicts synthétiques
// gardés rapides/denses vs lents/aérés, distribution des plans libres.
function simulatedTaste(likedFast: boolean): Taste {
  const t = emptyTaste();
  t.verdicts = {};
  for (let i = 0; i < 12; i++) {
    const fast = i % 2 === 0;
    t.verdicts[`sim${i}@1`] = {
      genre: 'trap', presets: [], bpm: fast ? 150 : 80, liked: fast === likedFast,
      features: {
        energy: fast ? 0.85 : 0.3, complexity: fast ? 0.8 : 0.35,
        bpm: fast ? 150 : 80, swing: 52, density: fast ? 48 : 18, structure: 'song',
      },
    };
  }
  return t;
}
const planBpmMean = (taste: Taste) => {
  const bias = freeBiasFor(taste);
  const plans = Array.from({ length: 120 }, (_, i) =>
    planFree(5000 + i * 37, { ...STEER, taste: bias?.free }));
  return Math.round(plans.reduce((a, p) =>
    a + (p.profile.bpm[0] + p.profile.bpm[1]) / 2, 0) / plans.length);
};
const tasteSim = {
  evidence: 'SIMULÉ (verdicts synthétiques, pas Lorenzo)',
  likedFastPlanBpmMean: planBpmMean(simulatedTaste(true)),
  likedSlowPlanBpmMean: planBpmMean(simulatedTaste(false)),
};

// WAV libres : 3 graines aux mélanges/humeurs distincts, morceau complet.
const wavRows: Array<Record<string, unknown>> = [];
if (wavDir) {
  mkdirSync(wavDir, { recursive: true });
  const chosen: number[] = [];
  const seenModes = new Set<string>();
  const seenMoods = new Set<string>();
  for (let seed = 17; chosen.length < 3 && seed < 2000000; seed += 7919) {
    const plan = planFree(seed, STEER);
    const mode = plan.worldBlueprintId ? 'world'
      : plan.fusion?.genreB ? 'fusion' : plan.subgenre ? 'subgenre' : 'genre';
    // Preuves d'écoute : vrais mélanges (le genre pur occasionnel est mesuré au harnais).
    if (mode === 'genre' || seenModes.has(mode) || seenMoods.has(plan.mood)) continue;
    seenModes.add(mode);
    seenMoods.add(plan.mood);
    chosen.push(seed);
  }
  for (const seed of chosen) {
    const plan = planFree(seed, STEER);
    const project = await produceBeat(
      { ...base(seed), free: true, structure: 'song' }, ctx());
    const audio = renderProjectNode(project);
    const file = `libre-graine${seed}.wav`;
    writeFileSync(join(wavDir, file), encodeWav(audio, 16));
    wavRows.push({
      file, seed, name: project.name, label: plan.label,
      sources: plan.sources, mood: project.mood, bpm: project.bpm,
      key: project.key, lane: project.crew?.vision?.lane,
      seconds: Math.round(audio.channels[0].length / audio.sampleRate),
      scoreEffective: scoreProject(project, { genre: plan.profile }).global,
      tournamentWinner: project.crew?.tournament?.winnerGlobal ?? null,
    });
    console.log(`WAV ${file} : ${plan.label} · ${plan.sources.map((s) => s.id).join('+')}`);
  }
}

const report = {
  generatedAt: new Date().toISOString(), seeds: SEEDS, steer: STEER,
  evidence: 'notes (produceBeat boucle, tournoi actif, scorer profil effectif)',
  summary, tasteSim, wav: wavRows, rows,
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'libre.json'), JSON.stringify(report, null, 2));
const md = [
  '# Moteur libre par défaut — libre vs genre imposé, graines identiques',
  '',
  `Graines (${SEEDS.length}) : ${SEEDS.join(', ')}. Boucle, tournoi actif, score sur profil effectif.`,
  '',
  '| Condition | n | Score eff. médian | Min | Tournoi médian | Ancres | Mélanges | Humeurs | Gammes | Lanes | BPM | Distance features |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|',
  ...summary.map((s) => `| ${s.condition} | ${s.n} | ${s.globalEffectiveMedian} | ${s.globalEffectiveMin} | ${s.tournamentMedian} | ${s.anchors} | ${s.sourceSets} | ${s.moods} | ${s.scales} | ${s.lanes} | ${s.bpmMin}–${s.bpmMax} | ${s.featureDistanceMean} |`),
  '',
  `Goût-caractéristiques ${tasteSim.evidence} : plans libres BPM moyen ${tasteSim.likedFastPlanBpmMean} (gardés rapides/denses) vs ${tasteSim.likedSlowPlanBpmMean} (gardés lents/aérés), 120 graines de plan.`,
  '',
  '## Détail libre par graine',
  '',
  '| Graine | Score eff. | Tournoi | BPM | Humeur | Gamme | Lane | Sources internes |',
  '|---:|---:|---:|---:|---|---|---|---|',
  ...rows.filter((r) => r.condition === 'libre').map((r) =>
    `| ${r.seed} | ${r.globalEffective} | ${r.tournamentWinner} | ${r.bpm} | ${r.mood} | ${r.scale} | ${r.lane} | ${r.sources} |`),
  '',
].join('\n');
writeFileSync(join(outDir, 'libre.md'), md);
console.log(md);

if (wavDir) {
  const readme = [
    '# Beat libre — preuves d’écoute (2026-12-17)',
    '',
    'Trois morceaux complets générés SANS demande de genre : les agents',
    'ont mélangé leurs grammaires internes par graine (libre par défaut).',
    '',
    ...wavRows.map((w) => `- \`${w.file}\` — « ${w.name} », ${w.label}, ${w.bpm} BPM, `
      + `${w.seconds} s, score profil effectif ${w.scoreEffective}/100. `
      + `Sources internes : ${(w.sources as Array<{ id: string; share: number }>)
        .map((s) => `${s.id} ${Math.round(s.share * 100)} %`).join(' · ')}.`),
    '',
    '## Mesures harnais (libre vs genre imposé, graines identiques)',
    '',
    md,
    '## Limites honnêtes',
    '',
    '- Rendu WAV Node simplifié (scripts/eval/render-node.ts) : mêmes',
    '  projets et timeline que l’app, mais pas le graphe WebAudio complet',
    '  (EQ/comp/sidechain par piste, inserts, mastering mesuré absents,',
    '  niveaux approchés puis normalisés). Le rendu de référence reste',
    '  l’export WAV de l’app sur Xiaomi/PC.',
    '- Scores = ScoreCard interne sur profil effectif, pas un jugement',
    '  d’oreille. La qualité sonore subjective reste à valider par Lorenzo.',
    '- Goût-caractéristiques mesuré sur verdicts SIMULÉS étiquetés,',
    '  pas sur les verdicts réels de Lorenzo.',
    '',
  ].join('\n');
  writeFileSync(join(wavDir, 'README.md'), readme);
}
