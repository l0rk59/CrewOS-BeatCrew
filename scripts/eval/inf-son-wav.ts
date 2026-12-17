// Preuves WAV lot A « infinité » (2026-12-17) : mêmes graines, mêmes
// briefs avant/après via le rendu Node existant (render-node.ts, DSP
// pur, simplifié dit dans le README des preuves). Les sous-genres
// inconnus du catalogue courant sont sautés : avant, seuls les briefs
// historiques + références pures existent ; après, les nouveaux
// sous-domaines s'ajoutent à graine identique.
//
// Usage : npx jiti scripts/eval/inf-son-wav.ts <outDir> <label> [seed]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { encodeWav } from '../../src/audio/dsp/wav';
import { subgenreById } from '../../src/agents/subgenres';
import { renderProjectNode } from './render-node';
import type { Brief } from '../../src/agents/types';

const [outDir, label, seedRaw] = process.argv.slice(2);
const seed = Number(seedRaw || 4242);
mkdirSync(outDir, { recursive: true });

const base = (over: Partial<Brief>): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed, ...over,
});
const sub = (id: string): Partial<Brief> | null => {
  const s = subgenreById(id);
  return s ? { genre: s.genre, subgenre: id, subgenreIntensity: 0.85 } : null;
};

const conditions: Array<[string, Partial<Brief> | null]> = [
  // briefs identiques avant/après (le son doit changer par le code)
  ['fusion-trap-afrobeats-50', { genre: 'trap', fusion: { genreB: 'afrobeats', mix: 0.5 } }],
  ['fusion-house-reggaeton-75', { genre: 'house', fusion: { genreB: 'reggaeton', mix: 0.75 } }],
  ['rap-cloud', sub('rap-cloud')],
  ['club-liquid', sub('club-liquid')],
  // références pures des genres sans sous-genre avant le lot A
  ['pur-lofi', { genre: 'lofi' }],
  ['pur-rnb', { genre: 'rnb' }],
  ['pur-phonk', { genre: 'phonk' }],
  ['pur-jerseyclub', { genre: 'jerseyclub' }],
  // nouveaux sous-domaines (après seulement)
  ['soul-neutre', sub('soul-neutre')],
  ['soul-lofi-pluie', sub('soul-lofi-pluie')],
  ['rap-phonk-drift', sub('rap-phonk-drift')],
  ['club-jersey', sub('club-jersey')],
];

const manifest: unknown[] = [];
for (const [name, over] of conditions) {
  if (!over) {
    console.log(`${name} : inconnu dans ce catalogue, sauté`);
    continue;
  }
  const t0 = Date.now();
  const project = await produceBeat(base(over), { log: () => {}, samples: new SampleStore() });
  const audio = renderProjectNode(project);
  const file = `${label}-graine${seed}-${name}.wav`;
  writeFileSync(join(outDir, file), encodeWav(audio, 16));
  const row = {
    condition: name, file, seed, name: project.name, bpm: project.bpm,
    key: project.key, mood: project.mood, lane: project.crew?.vision?.lane,
    reverbSize: project.fx.reverbSize, delaySteps: project.fx.delaySteps,
    ear: project.crew?.ear, tournamentWinner: project.crew?.tournament?.winnerGlobal,
    seconds: Math.round(audio.channels[0].length / audio.sampleRate),
    ms: Date.now() - t0,
  };
  manifest.push(row);
  console.log(JSON.stringify(row));
}
writeFileSync(join(outDir, `wav-${label}-graine${seed}.json`), JSON.stringify(manifest, null, 2));
