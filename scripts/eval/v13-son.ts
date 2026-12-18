// Harnais passe sonore v13 (2026-12-18) : mêmes briefs/graines que
// v7-v10 (voir v7-son.ts) + libre graine 1000. Modes : diag [ids]
// (log pipeline + mixer/master finaux), stems <id> (chaque piste en
// solo sur le hook, master neutre : parts de bandes + RMS/LUFS pour
// identifier les porteurs de boue 120-500 et le budget crête),
// wav <outDir> <label> [ids].
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { V7_UNIVERSES, universeMetrics, type Universe } from './v7-son';

// (pas d'import de v10-son.ts : il exécute son mode au chargement)
const V10_UNIVERSES: Universe[] = [
  ...V7_UNIVERSES,
  { id: 'libre', file: 'libre', toStep: 24 * 16,
    brief: { genre: '', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 1000, free: true } },
];

async function loadWa() {
  const modPath = process.env.V7_WEB_AUDIO;
  if (!modPath) { console.error('V7_WEB_AUDIO requis'); process.exit(2); }
  const wa = await import(modPath) as Record<string, unknown>;
  for (const k of ['OfflineAudioContext', 'AudioContext', 'AudioBuffer',
    'AudioBufferSourceNode', 'OscillatorNode', 'GainNode', 'BiquadFilterNode',
    'DynamicsCompressorNode', 'ConvolverNode', 'DelayNode', 'WaveShaperNode',
    'StereoPannerNode', 'PeriodicWave', 'AnalyserNode', 'ChannelMergerNode',
    'ChannelSplitterNode', 'ConstantSourceNode', 'IIRFilterNode', 'PannerNode',
    'AudioWorkletNode', 'AudioParam', 'AudioNode', 'AudioListener',
    'AudioScheduledSourceNode', 'MediaStreamAudioDestinationNode']) {
    if (wa[k]) (globalThis as Record<string, unknown>)[k] = wa[k];
  }
  return import('../../src/audio/engine/render');
}

async function produce(u: (typeof V10_UNIVERSES)[number], lines: string[]) {
  const { renderProject } = await loadWa();
  const samples = new SampleStore();
  const p = await produceBeat(u.brief, {
    log: (_a: string, _k: string, text: string, detail?: string) => lines.push(detail ? `${text} :: ${detail}` : text), samples,
    render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false }),
  });
  return { p, samples, renderProject };
}

async function diag(only?: string) {
  for (const u of V10_UNIVERSES) {
    if (only && !only.split(',').includes(u.id)) continue;
    const lines: string[] = [];
    const { p } = await produce(u, lines);
    console.log(`\n=== ${u.id} score=${universeMetrics(p).scoreGlobal} bpm=${p.bpm} genre=${p.genre ?? ''} master=${JSON.stringify(p.master)} fx=${JSON.stringify(p.fx)}`);
    for (const t of p.tracks) {
      const m = t.mixer;
      const notes = p.patterns.flatMap((pat) => pat.notes[t.id] ?? []);
      const pitches = notes.map((n) => n.pitch);
      console.log(`  ${t.role}:${t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind} n=${notes.length}`
        + (pitches.length ? ` pitch=${Math.min(...pitches)}-${Math.max(...pitches)} len=${(notes.reduce((a, n) => a + n.len, 0) / notes.length).toFixed(2)}` : '')
        + ` vol=${m.volume} pan=${m.pan} width=${m.width ?? 0} lowCut=${m.lowCut} highCut=${m.highCut} eqLow=${m.eqLow} eqMid=${m.eqMid} eqHigh=${m.eqHigh} rev=${m.reverb} delay=${m.delay} chorus=${m.chorus}`);
    }
    for (const l of lines) if (/sub|corps|boue|présence|aigus|largeur|air|grave|bas-médium|Gain|LUFS|Comparé|fader|limiteur|punch/i.test(l)) console.log(`  | ${l}`);
  }
}

async function stems(id: string) {
  const u = V10_UNIVERSES.find((x) => x.id === id);
  if (!u) { console.error(`univers inconnu ${id}`); process.exit(2); }
  const lines: string[] = [];
  const { p, samples, renderProject } = await produce(u, lines);
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
  console.log(`=== stems ${u.id} hook=${hook.name} bpm=${p.bpm} master=${JSON.stringify(p.master)} fx=${JSON.stringify(p.fx)}`);
  const rows: Array<{ name: string; midEnergy: number; lowMidE: number }> = [];
  for (const t of p.tracks) {
    const notes = hook.notes[t.id] ?? [];
    if (!notes.length) { console.log(`  ${t.role} ${t.name} : muet sur le hook`); continue; }
    const audio = await renderProject(p, {
      mode: 'pattern', patternId: hook.id, loops: 1, toStep: Math.min(hook.length, 64),
      tracks: new Set([t.id]), neutralMaster: true, sampleRate: 44100, tail: 0.5, samples, progressive: false,
    });
    const s = bandShares(audio);
    const loud = measureLoudness(audio);
    const pitches = notes.map((n) => n.pitch);
    rows.push({ name: `${t.role}:${t.name}`, midEnergy: s.midEnergy, lowMidE: s.midEnergy * s.lowMid });
    console.log(`  ${t.role}:${t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind} ${t.name} n=${notes.length} pitch=${Math.min(...pitches)}-${Math.max(...pitches)}`
      + ` vol=${t.mixer.volume} lowCut=${t.mixer.lowCut} eqLow=${t.mixer.eqLow} eqHigh=${t.mixer.eqHigh} rev=${t.mixer.reverb} delay=${t.mixer.delay}`
      + ` LUFS=${loud.lufs.toFixed(1)} peak=${loud.truePeakDb.toFixed(1)} crest=${(loud.truePeakDb - loud.lufs).toFixed(1)}`
      + ` bandes sub/corps/120-500/500-2k/prés/air=${[s.sub, s.low, s.lowMid, s.mid, s.presence, s.air].map((x) => (x * 100).toFixed(1)).join('/')}`
      + ` midE=${s.midEnergy.toExponential(2)}`);
  }
  const totE = rows.reduce((a, r) => a + r.midEnergy, 0);
  const totMud = rows.reduce((a, r) => a + r.lowMidE, 0);
  console.log('  -- parts solo (énergie mid, pas la somme du mix : phases/FX partagés non comptés)');
  for (const r of [...rows].sort((a, b) => b.lowMidE - a.lowMidE)) {
    console.log(`  ${r.name} : ${(100 * r.midEnergy / totE).toFixed(1)} % énergie solo, ${(100 * r.lowMidE / totMud).toFixed(1)} % de la boue solo`);
  }
  for (const l of lines) if (/Garde-fou|boue|Après|arrête|Gain staging/i.test(l)) console.log(`  | ${l}`);
}

async function wav(outDir: string, label: string, only?: string) {
  const { renderProject } = await loadWa();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  mkdirSync(outDir, { recursive: true });
  const manifest: unknown[] = [];
  let idx = 0;
  for (const u of V10_UNIVERSES) {
    idx++;
    if (only && !only.split(',').includes(u.id)) continue;
    const t0 = Date.now();
    const lines: string[] = [];
    const { p: project, samples } = await produce(u, lines);
    const audio = await renderProject(project, {
      mode: 'song', fromStep: 0, toStep: u.toStep, tail: 1.5, sampleRate: 44100, samples, progressive: false,
    });
    const file = `${idx}-${label}-${u.file}.wav`;
    writeFileSync(join(outDir, file), encodeWav(audio, 16));
    const row = {
      universe: u.id, file, seed: u.brief.seed, bpm: project.bpm,
      key: project.key, mood: project.mood, name: project.name,
      seconds: Math.round(audio.channels[0].length / audio.sampleRate * 100) / 100,
      metrics: universeMetrics(project), ms: Date.now() - t0,
      lines: lines.filter((l) => /sub|corps|boue|présence|aigus|largeur|air|grave|bas-médium|Gain|LUFS|Comparé|fader|limiteur|punch|Chaîne|Écoute|Après|arrête/i.test(l)),
    };
    manifest.push(row);
    console.log(`${file} ${row.seconds}s bpm=${row.bpm} score=${row.metrics.scoreGlobal}`
      + ` mortes=${row.metrics.deadTracks.length} collisions=${row.metrics.collisions.length}`
      + ` (${Math.round(row.ms / 1000)}s)`);
  }
  writeFileSync(join(outDir, `manifest-${label}.json`), JSON.stringify(manifest, null, 2));
}

// déterminisme (v12) à graines égales. repeat <id> <n> [budgetMs]
// produit n fois le même univers dans ce processus et imprime, par
// tirage, le hash canonique du projet (ids/horodatages/elapsed
// retirés, clés triées), le journal du tournoi et les lignes loudness.
// wavhash <id> <n> [budgetMs] : idem + hash du WAV rendu (extrait).
import { createHash } from 'node:crypto';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      if (['id', 'createdAt', 'updatedAt', 'elapsedMs', 'at'].includes(k)) continue;
      // notes keyées par id de piste aléatoire : remplacées par le rôle
      out[k] = canonical((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

function projectHash(p: Awaited<ReturnType<typeof produce>>['p']): string {
  const roleOf = new Map(p.tracks.map((t) => [t.id, `${t.role}:${t.name}`]));
  const clone = JSON.parse(JSON.stringify(p)) as typeof p;
  for (const pat of clone.patterns) {
    const notes: Record<string, unknown> = {};
    for (const [tid, ns] of Object.entries(pat.notes)) notes[roleOf.get(tid) ?? tid] = ns;
    pat.notes = notes as typeof pat.notes;
  }
  return createHash('sha256').update(JSON.stringify(canonical(clone))).digest('hex').slice(0, 16);
}

async function repeat(id: string, n: number, budgetMs?: number, renderWav = false) {
  const u0 = V10_UNIVERSES.find((x) => x.id === id);
  if (!u0) { console.error(`univers inconnu ${id}`); process.exit(2); }
  const u = budgetMs === undefined ? u0
    : { ...u0, brief: { ...u0.brief, tournament: { budgetMs } } };
  for (let i = 0; i < n; i++) {
    const t0 = Date.now();
    const lines: string[] = [];
    const { p, samples, renderProject } = await produce(u, lines);
    const tournoi = (p.crew as { tournament?: Record<string, unknown> } | undefined)?.tournament;
    let wavHash = '';
    if (renderWav) {
      const { encodeWav } = await import('../../src/audio/dsp/wav');
      const audio = await renderProject(p, {
        mode: 'song', fromStep: 0, toStep: u.toStep, tail: 1.5, sampleRate: 44100, samples, progressive: false,
      });
      wavHash = createHash('sha256').update(encodeWav(audio, 16)).digest('hex').slice(0, 16);
      const loud = measureLoudness(audio);
      wavHash += ` lufs=${loud.lufs.toFixed(2)} peak=${loud.truePeakDb.toFixed(2)}`;
    }
    console.log(`tirage ${i} projet=${projectHash(p)} score=${universeMetrics(p).scoreGlobal}`
      + ` tournoi=${JSON.stringify(tournoi && { c: tournoi.candidates, w: tournoi.winnerSeed, stop: tournoi.stopReason, ms: tournoi.elapsedMs })}`
      + ` master=${JSON.stringify(p.master)} ${wavHash} (${Math.round((Date.now() - t0) / 1000)}s)`);
    for (const l of lines) if (/arrête|Après :|Volume final|Tournoi borné/i.test(l)) console.log(`  | ${l}`);
  }
}

const [mode, a1, a2] = process.argv.slice(2);
if (mode === 'wav') await wav(a1 ?? '.', a2 ?? 'v13', process.argv[5]);
else if (mode === 'stems') await stems(a1 ?? 'maqam-sombre');
else if (mode === 'repeat') await repeat(a1 ?? 'amapiano', Number(a2 ?? 3), process.argv[5] ? Number(process.argv[5]) : undefined);
else if (mode === 'wavhash') await repeat(a1 ?? 'amapiano', Number(a2 ?? 2), process.argv[5] ? Number(process.argv[5]) : undefined, true);
else await diag(a1);
