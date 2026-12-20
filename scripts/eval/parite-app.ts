// Parité app (2026-12-18) : variance entre graines sur le chemin EXACT
// de l'app zéro-geste, pas le harnais preuves (graine réglée, sampling
// off, extrait hook).
//
// Chemin répliqué depuis src/state/session.ts produceProposal :
// chooseAutoBrief (libre, sampling auto, graine du jour+variante,
// rotation énergie/complexité) → deliberate (mémoire cerveau vide =
// app fraîche, aucun goût/verrou/banque/rack/signature) →
// produceBeat avec ctx.render réel (mix/master mesurés, tournoi,
// veto) → reflectOnTake + diagnoseProjectNotes → reviseBeat ciblé si
// faute dure, gardé seulement si repairKeepDecision → rendu SONG
// COMPLET (mode 'song', tail 1.5) mesuré bandes/LUFS/TP.
//
// Différences assumées vs Xiaomi/PC de Lorenzo : mémoire/goût vides,
// aucune banque de packs installée (sampling auto sans packs =
// instruments internes), moteur de rendu Node polyfillé
// (node-audio-polyfill.ts) au lieu de Chromium. Graines quelconques
// non réglées : variantes 0..N-1 du jour fixé, aucune sélection.
//
// Usage : V7_WEB_AUDIO=.../index.mjs npx jiti scripts/eval/parite-app.ts
//   [--variants 8] [--now <epoch ms>] [--out fichier.json]
//   [--wav dossier --wav-variants 0,1,2]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat, reviseBeat } from '../../src/agents/producer';
import { scoreProject } from '../../src/agents/music/scoring';
import { emptyTaste } from '../../src/agents/taste';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { encodeWav } from '../../src/audio/dsp/wav';
import { chooseAutoBrief } from '../../src/integration/auto-crew';
import { deliberate, diagnoseProjectNotes, reflectOnTake, repairKeepDecision } from '../../src/integration/brain-deliberation';
import { emptyBrainMemory } from '../../src/integration/brain-memory';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) =>
  (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const variantCount = Number(arg('--variants', '8'));
const variantStart = Number(arg('--start', '0'));
// Jour fixé (2026-12-18 12:00 Europe/Paris = 11:00 UTC) : mêmes
// graines avant/après, reproductible quel que soit le jour du run.
const now = Number(arg('--now', String(Date.UTC(2026, 11, 18, 11, 0, 0))));
const outFile = arg('--out', '');
const wavDir = arg('--wav', '');
const wavVariants = new Set(arg('--wav-variants', '0,1,2').split(',').map(Number));

const { renderProject } = await loadNodeWebAudio();

function deadTracks(p: Project): string[] {
  const used = new Set(p.sections.map((s) => s.patternId));
  const patterns = p.patterns.filter((pt) => used.has(pt.id) || p.patterns.length === 1);
  return p.tracks
    .filter((t) => patterns.every((pt) => (pt.notes[t.id]?.length ?? 0) === 0))
    .map((t) => `${t.role}:${t.synth?.preset ?? t.bass?.preset ?? t.drum?.type ?? t.kind}`);
}

interface Row {
  variant: number; seed: number; label: string; name: string;
  genre: string; sources: string; mood: string; bpm: number; key: string;
  bars: number; seconds: number; tracks: number; dead: string[];
  tournamentGlobal: number | null; tournamentCandidates: number | null;
  tournamentStop: string | null; scoreAnchor: number | null;
  review: Record<string, number>; reviewMean: number; reviewMin: number;
  vetoActive: boolean; vetoOutcome: string | null;
  repair: string | null; repairKept: boolean | null;
  lufs: number; truePeakDb: number;
  bands: Record<string, number>; sideMid: number;
  samplingLines: string[]; elapsedS: number;
  renders: number; renderSeconds: number; masterLines: string[];
}

const rows: Row[] = [];
for (let variant = variantStart; variant < variantStart + variantCount; variant++) {
  const t0 = Date.now();
  const { brief, label } = chooseAutoBrief(emptyTaste(), now, undefined, variant);
  const deliberation = deliberate(brief, emptyBrainMemory(), now, { resourceBudget: 'normal' });
  const samples = new SampleStore();
  const lines: string[] = [];
  let renders = 0;
  let renderMs = 0;
  const ctx = {
    log: (_a: string, _k: string, text: string, detail?: string) => {
      lines.push(detail ? `${text} :: ${detail}` : text);
      if (process.env.PARITE_VERBOSE) {
        console.log(`  [${Math.round((Date.now() - t0) / 1000)}s] ${text.slice(0, 140)}`);
      }
    },
    samples,
    render: async (proj: Project, o: object) => {
      renders++;
      const rt = Date.now();
      const audio = await renderProject(proj, { mode: 'song', ...o, samples } as never);
      renderMs += Date.now() - rt;
      return audio;
    },
  };
  let produced = await produceBeat(deliberation.brief, ctx as never);
  // Réflexion/réparation de session.ts, à l'identique (mémoire vide :
  // aucune exclusion déclarée).
  const reflection = reflectOnTake({
    predictedKeepProb: deliberation.predicted.keepProb,
    reviewScores: produced.crew?.review ?? {},
    vetoActive: !!produced.crew?.veto?.active,
  });
  const noteFaults = diagnoseProjectNotes(produced).filter((f) => f.score < 50);
  const repair = reflection.repair ?? noteFaults[0] ?? null;
  let repairKept: boolean | null = null;
  if (repair) {
    try {
      const revised = await reviseBeat(
        produced, repair.repairInstruction, ctx as never,
        ((produced.crew?.seed ?? 1) ^ 0x2f6e2b1) >>> 0,
      );
      if (!revised.restart) {
        const afterScores = revised.project.crew?.review ?? {};
        const afterMean = Object.values(afterScores).length
          ? Object.values(afterScores).reduce((a, v) => a + v, 0) / Object.values(afterScores).length
          : 0;
        const decision = repairKeepDecision({
          beforeMean: reflection.diagnosis.reviewMean,
          afterMean: Math.round(afterMean * 10) / 10,
          beforeHardFaults: noteFaults.length,
          afterHardFaults: diagnoseProjectNotes(revised.project).filter((f) => f.score < 50).length,
          stillExcluded: false,
        });
        repairKept = decision.keep;
        if (decision.keep) produced = revised.project;
      }
    } catch (e) {
      lines.push(`réparation impossible: ${(e as Error).message}`);
    }
  }
  const audio = await renderProject(produced, {
    mode: 'song', tail: 1.5, sampleRate: 44100, samples,
  });
  const s = bandShares(audio);
  const l = measureLoudness(audio);
  const review = produced.crew?.review ?? {};
  const reviewVals = Object.values(review);
  const row: Row = {
    variant, seed: brief.seed ?? 0, label, name: produced.name,
    genre: produced.genre ?? '',
    sources: produced.crew?.free?.sources.map((x) => `${x.id}:${x.share}`).join('+') ?? '',
    mood: produced.mood ?? '', bpm: produced.bpm,
    key: `${produced.key.root}/${produced.key.scale}`,
    bars: produced.sections.reduce((a, x) => a + x.bars, 0),
    seconds: Math.round(audio.channels[0].length / 44100),
    tracks: produced.tracks.length, dead: deadTracks(produced),
    tournamentGlobal: produced.crew?.tournament?.winnerGlobal ?? null,
    tournamentCandidates: produced.crew?.tournament?.candidates ?? null,
    tournamentStop: produced.crew?.tournament?.stopReason ?? null,
    scoreAnchor: scoreProject(produced).global,
    review,
    reviewMean: reviewVals.length
      ? Math.round((reviewVals.reduce((a, v) => a + v, 0) / reviewVals.length) * 10) / 10 : 0,
    reviewMin: reviewVals.length ? Math.min(...reviewVals) : 0,
    vetoActive: !!produced.crew?.veto?.active,
    vetoOutcome: produced.crew?.veto?.outcome ?? null,
    repair: repair ? `${repair.criterion}:${repair.score}` : null,
    repairKept,
    lufs: Math.round(l.lufs * 10) / 10,
    truePeakDb: Math.round(l.truePeakDb * 10) / 10,
    bands: {
      sub: s.sub, low: s.low, lowMid: s.lowMid,
      mid: s.mid, presence: s.presence, air: s.air,
    },
    sideMid: Math.round(s.sideMid * 1000) / 1000,
    samplingLines: lines.filter((x) => /digger|sample|disque/i.test(x)).slice(0, 3),
    elapsedS: Math.round((Date.now() - t0) / 1000),
    renders, renderSeconds: Math.round(renderMs / 100) / 10,
    masterLines: lines.filter((x) => /post-drive|livraison|Garde-fou|True-peak|Après|trim final|morceau complet/i.test(x)),
  };
  rows.push(row);
  if (outFile) writeFileSync(outFile, JSON.stringify({ now, rows }, null, 2));
  console.log(
    `v${variant} seed=${row.seed} « ${row.name} » ${row.label} bpm=${row.bpm} ${row.seconds}s `
    + `tournoi=${row.tournamentGlobal}(${row.tournamentCandidates}c,${row.tournamentStop}) `
    + `review=${JSON.stringify(review)} moy=${row.reviewMean} veto=${row.vetoActive}/${row.vetoOutcome} `
    + `dead=${row.dead.length}/${row.tracks} LUFS=${row.lufs} TP=${row.truePeakDb} `
    + `bandes=${Object.values(row.bands).map((x) => (x * 100).toFixed(1)).join('/')} `
    + `repair=${row.repair}/${row.repairKept} (${row.elapsedS}s)`,
  );
  if (wavDir && wavVariants.has(variant)) {
    mkdirSync(wavDir, { recursive: true });
    const file = `app-variante${variant}-graine${row.seed}.wav`;
    writeFileSync(join(wavDir, file), encodeWav(audio, 16));
    writeFileSync(join(wavDir, file.replace(/\.wav$/, '-project.json')), JSON.stringify(produced));
    console.log(`  WAV ${file} renders=${renders} renderS=${row.renderSeconds}`);
  }
}

const stats = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const mean = v.reduce((a, x) => a + x, 0) / v.length;
  return {
    min: Math.round(v[0] * 10) / 10,
    median: Math.round(v[v.length >> 1] * 10) / 10,
    max: Math.round(v[v.length - 1] * 10) / 10,
    mean: Math.round(mean * 10) / 10,
    sd: Math.round(Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / v.length) * 10) / 10,
    range: Math.round((v[v.length - 1] - v[0]) * 10) / 10,
  };
};
const summary = {
  n: rows.length,
  tournamentGlobal: stats(rows.map((r) => r.tournamentGlobal ?? 0)),
  reviewMean: stats(rows.map((r) => r.reviewMean)),
  reviewMin: stats(rows.map((r) => r.reviewMin)),
  harmonie: stats(rows.map((r) => r.review.harmonie ?? 0)),
  arrangement: stats(rows.map((r) => r.review.arrangement ?? 0)),
  deadTracks: stats(rows.map((r) => r.dead.length)),
  lufs: stats(rows.map((r) => r.lufs)),
  presencePct: stats(rows.map((r) => r.bands.presence * 100)),
  airPct: stats(rows.map((r) => r.bands.air * 100)),
  lowMidPct: stats(rows.map((r) => r.bands.lowMid * 100)),
  vetoActive: rows.filter((r) => r.vetoActive).length,
  repairs: rows.filter((r) => r.repair).length,
};
console.log('SUMMARY', JSON.stringify(summary, null, 1));
if (outFile) writeFileSync(outFile, JSON.stringify({ now, summary, rows }, null, 2));
