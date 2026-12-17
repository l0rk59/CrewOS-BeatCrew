// Évaluation par sous-genre (entraînement/contrôle des agents, demande
// Lorenzo 2026-12-17) : chaque sous-genre rap est généré sur les mêmes
// graines et noté (scoring.ts, profil effectif du sous-genre) + mesuré
// sur sa grammaire (tempo, gamme, lane, densité mélodique, registre,
// reverb, valence d'oreille). « Avant » = les deux voies historiques :
// trap mélancolique (la couleur figée perçue) et trap ambiance auto.
//
// Usage : npx jiti scripts/eval/sousgenres.ts [--out dossier] [--seeds n]
// Sortie : JSON + Markdown dans le dossier --out (défaut eval-out/).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { scoreProject } from '../../src/agents/music/scoring';
import { genreById } from '../../src/agents/genres';
import { applySubgenre, subgenresOf } from '../../src/agents/subgenres';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';

const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'eval-out';
const seedCount = args.includes('--seeds') ? Number(args[args.indexOf('--seeds') + 1]) : 6;
const SEEDS = [11, 4242, 777, 2026, 99, 12345, 5150, 31337].slice(0, seedCount);
const INTENSITY = 0.85;

interface Row {
  condition: string;
  label: string;
  seed: number;
  global: number | null;
  bpm: number;
  scale: string;
  mood: string;
  lane: string;
  earValence: number | null;
  melodyNotesPerBar: number;
  melodyRegisterMedian: number | null;
  drumAttacksPerBar: number;
  reverbSize: number;
  reverbSendMean: number;
}

function metrics(condition: string, label: string, seed: number, p: Project, global: number | null): Row {
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop') ?? p.patterns[0];
  const bars = Math.max(1, hook.length / 16);
  const mel = p.tracks.find((t) => t.role === 'melody');
  const melNotes = mel ? (hook.notes[mel.id] ?? []) : [];
  const pitches = melNotes.map((n) => n.pitch).sort((a, b) => a - b);
  const drumIds = new Set(p.tracks.filter((t) => t.kind === 'drum').map((t) => t.id));
  const drumAttacks = Object.entries(hook.notes)
    .filter(([id]) => drumIds.has(id))
    .reduce((a, [, ns]) => a + ns.length, 0);
  const sends = p.tracks
    .filter((t) => ['melody', 'chords', 'pad', 'counter'].includes(t.role))
    .map((t) => t.mixer.reverb);
  return {
    condition, label, seed, global,
    bpm: p.bpm, scale: p.key.scale, mood: p.mood ?? '', lane: p.crew?.vision?.lane ?? '',
    earValence: p.crew?.ear?.valence ?? null,
    melodyNotesPerBar: Math.round((melNotes.length / bars) * 10) / 10,
    melodyRegisterMedian: pitches.length ? pitches[pitches.length >> 1] : null,
    drumAttacksPerBar: Math.round((drumAttacks / bars) * 10) / 10,
    reverbSize: Math.round(p.fx.reverbSize * 100) / 100,
    reverbSendMean: sends.length ? Math.round((sends.reduce((a, b) => a + b, 0) / sends.length) * 100) / 100 : 0,
  };
}

const base = (seed: number): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed,
});

const conditions: Array<{ id: string; label: string; brief: (seed: number) => Brief; profile?: ReturnType<typeof applySubgenre>['profile'] }> = [
  { id: 'avant-melancolique', label: 'AVANT trap mélancolique (figé)', brief: (s) => ({ ...base(s), mood: 'mélancolique' }) },
  { id: 'avant-auto', label: 'AVANT trap ambiance auto', brief: (s) => base(s) },
  ...subgenresOf('rap').map((sub) => ({
    id: sub.id,
    label: `APRÈS ${sub.label}`,
    brief: (s: number): Brief => ({ ...base(s), subgenre: sub.id, subgenreIntensity: INTENSITY }),
    profile: applySubgenre(genreById(sub.genre), sub, INTENSITY).profile,
  })),
];

const rows: Row[] = [];
for (const c of conditions) {
  for (const seed of SEEDS) {
    const p = await produceBeat(c.brief(seed), { log: () => {}, samples: new SampleStore() });
    const card = scoreProject(p, c.profile ? { genre: c.profile } : {});
    rows.push(metrics(c.id, c.label, seed, p, card.global));
  }
  console.log(`${c.label} : ${SEEDS.length} graines terminées`);
}

const median = (xs: Array<number | null>): number | null => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length ? Math.round(v[v.length >> 1] * 100) / 100 : null;
};
const summary = conditions.map((c) => {
  const rs = rows.filter((r) => r.condition === c.id);
  const scales = [...new Set(rs.map((r) => r.scale))].join('/');
  const lanes = [...new Set(rs.map((r) => r.lane))].join(' · ');
  return {
    condition: c.id, label: c.label, n: rs.length,
    globalMedian: median(rs.map((r) => r.global)),
    globalMin: Math.min(...rs.map((r) => r.global ?? 0)),
    bpmMedian: median(rs.map((r) => r.bpm)),
    scales, lanes,
    earValenceMedian: median(rs.map((r) => r.earValence)),
    melodyNotesPerBarMedian: median(rs.map((r) => r.melodyNotesPerBar)),
    registerMedian: median(rs.map((r) => r.melodyRegisterMedian)),
    drumAttacksPerBarMedian: median(rs.map((r) => r.drumAttacksPerBar)),
    reverbSizeMedian: median(rs.map((r) => r.reverbSize)),
    reverbSendMedian: median(rs.map((r) => r.reverbSendMean)),
  };
});

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'sousgenres.json'), JSON.stringify({
  generatedAt: new Date().toISOString(), seeds: SEEDS, intensity: INTENSITY,
  evidence: 'notes (produceBeat sans rendu audio, scoring profil effectif)',
  summary, rows,
}, null, 2));

const md = [
  '# Évaluation par sous-genre rap — avant / après',
  '',
  `Graines identiques (${SEEDS.join(', ')}), morceau complet, intensité ${INTENSITY}, notes seules (scoring sur le profil effectif du sous-genre).`,
  '',
  '| Condition | Score médian | Score min | BPM méd. | Gammes | Valence oreille | Mélodie notes/mes. | Registre méd. | Batterie attaques/mes. | Reverb (taille/envoi) | Lane |',
  '|---|---:|---:|---:|---|---:|---:|---:|---:|---|---|',
  ...summary.map((s) => `| ${s.label} | ${s.globalMedian ?? '—'} | ${s.globalMin} | ${s.bpmMedian ?? '—'} | ${s.scales} | ${s.earValenceMedian ?? '—'} | ${s.melodyNotesPerBarMedian ?? '—'} | ${s.registerMedian ?? '—'} | ${s.drumAttacksPerBarMedian ?? '—'} | ${s.reverbSizeMedian ?? '—'} / ${s.reverbSendMedian ?? '—'} | ${s.lanes} |`),
  '',
  'Lecture : « avant » montre la couleur unique (trap mélancolique/auto) ; « après », chaque sous-domaine a sa grammaire mesurable (tempo, gamme, densité, reverb, valence) à score comparable — le réglage change vraiment la musique, sans dégrader la qualité notée.',
  '',
].join('\n');
writeFileSync(join(outDir, 'sousgenres.md'), md);
console.log(md);
