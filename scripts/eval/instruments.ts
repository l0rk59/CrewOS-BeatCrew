// Mesure « réalisme des instruments » (lot D) : score de jeu jouable
// (instrument.ts) + ScoreCard sur un sous-ensemble reproductible
// genre / monde / libre, et discrimination des mutants « faux
// instrument » (deltas appariés rôle visé + global).
//
// Usage : npx jiti scripts/eval/instruments.ts [--seeds n]
// Aucune écriture : rapport console, à citer tel quel avant/après.

import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { analyzeInstrumentRealism } from '../../src/agents/music/instrument';
import { scoreProject } from '../../src/agents/music/scoring';
import { WORLD_BLUEPRINTS_DEEP } from '../../src/crewos/core/worldMusic';
import { applyMutant, MUTANTS, type MutantId } from './briefs';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';

const args = process.argv.slice(2);
const seedCount = Number(args.includes('--seeds') ? args[args.indexOf('--seeds') + 1] : 2);
const SEEDS = [11, 2027, 31337].slice(0, Math.max(1, seedCount));
const ctx = () => ({ log: () => {}, samples: new SampleStore() });
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : null;
};
const r1 = (v: number | null) => (v === null ? '—' : v.toFixed(1));

interface Case { group: string; label: string; brief: Brief }
const cases: Case[] = [];
for (const genre of ['trap', 'drill', 'afrobeats', 'house', 'rnb', 'lofi']) {
  for (const seed of SEEDS) {
    cases.push({
      group: 'genre', label: `${genre}:${seed}`,
      brief: { genre, mood: '', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.6, seed },
    });
  }
}
for (const bp of WORLD_BLUEPRINTS_DEEP.slice(0, 6)) {
  for (const seed of SEEDS.slice(0, 1)) {
    cases.push({
      group: 'world', label: `${bp.id}:${seed}`,
      brief: { genre: 'trap', mood: '', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.6, seed, worldBlueprintId: bp.id },
    });
  }
}
for (const seed of [1000, 8919, 16838].slice(0, Math.max(1, seedCount))) {
  cases.push({
    group: 'libre', label: `libre:${seed}`,
    brief: { genre: '', mood: '', structure: 'loop', sampling: 'off', energy: 0.6, complexity: 0.55, seed, free: true },
  });
}

const FAKE_MUTANTS: MutantId[] = [
  'mitraillette-melodie', 'polyphonie-impossible', 'registre-injouable', 'sans-respiration',
];

const rows: Array<{ group: string; label: string; realism: number | null; global: number | null; lines: string[] }> = [];
const mutantDeltas = new Map<MutantId, { target: number[]; global: number[]; realism: number[] }>(
  FAKE_MUTANTS.map((m) => [m, { target: [], global: [], realism: [] }]),
);

for (const c of cases) {
  const project: Project = await produceBeat(c.brief, ctx());
  const realism = analyzeInstrumentRealism(project);
  const card = scoreProject(project);
  rows.push({ group: c.group, label: c.label, realism: realism.score, global: card.global, lines: realism.lines });
  console.log(`${c.label} · réalisme ${r1(realism.score)} · global ${r1(card.global)} · ${realism.lines.join(' ; ')}`);
  for (const m of FAKE_MUTANTS) {
    const spec = MUTANTS.find((x) => x.id === m)!;
    const mutant = applyMutant(project, m);
    const mCard = scoreProject(mutant);
    const mRealism = analyzeInstrumentRealism(mutant);
    const d = mutantDeltas.get(m)!;
    const t0 = card.roles[spec.targetRole].score;
    const t1 = mCard.roles[spec.targetRole].score;
    if (t0 !== null && t1 !== null) d.target.push(t1 - t0);
    if (card.global !== null && mCard.global !== null) d.global.push(mCard.global - card.global);
    if (realism.score !== null && mRealism.score !== null) d.realism.push(mRealism.score - realism.score);
  }
}

for (const group of ['genre', 'world', 'libre']) {
  const g = rows.filter((x) => x.group === group);
  console.log(`\n[${group}] n=${g.length} réalisme médian ${r1(median(g.map((x) => x.realism ?? NaN).filter(Number.isFinite)))}`
    + ` · min ${r1(Math.min(...g.map((x) => x.realism ?? 100)))}`
    + ` · global médian ${r1(median(g.map((x) => x.global ?? NaN).filter(Number.isFinite)))}`);
}
console.log('\nMutants « faux instrument » (deltas médians appariés) :');
for (const m of FAKE_MUTANTS) {
  const spec = MUTANTS.find((x) => x.id === m)!;
  const d = mutantDeltas.get(m)!;
  console.log(`- ${m} → ${spec.targetRole} ${r1(median(d.target))} · global ${r1(median(d.global))} · réalisme ${r1(median(d.realism))} (n=${d.target.length})`);
}
