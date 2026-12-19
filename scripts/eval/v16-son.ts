// Harnais passe sonore v16 (2026-12-18) : mêmes briefs/graines que
// v7-v14 + libre 1000, moteur Node + polyfill setTarget (v14).
// Modes : wav <outDir> <label> [ids] (vrai pipeline produceBeat),
// stemsfile <project.json> (stems solo hook, master neutre + parts
// patterns représentatifs vs hook, pour diagnostiquer les écarts
// reps/morceau), sim <project.json> <toStep> <nom> <spec> (rend le
// morceau du projet caché avec des réglages modifiés, écrit
// /tmp/sim16-<nom>.wav et imprime bandes/LUFS/TP).
// Spec sim : clauses séparées par ';' :
//   master.eqLowMid=-4.5 | master.drive+=1 | fx.reverbLowCut=500
//   perc.lowCut>=240 | chords.eqLow-=1 | melody.volume+=2
//   palmas.eqHigh+=2 (nom de piste contenant le mot, insensible casse)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { autoMaster, representativePatterns } from '../../src/agents/music/mixing';
import { genreById } from '../../src/agents/genres';
import { ensureTrainedData } from '../../src/agents/trained-data';
import { V7_UNIVERSES, universeMetrics, type Universe } from './v7-son';
import type { Project } from '../../src/core/types';
import { loadNodeWebAudio, polyfillStats } from './node-audio-polyfill';

const UNIVERSES: Universe[] = [
  ...V7_UNIVERSES,
  { id: 'libre', file: 'libre', toStep: 24 * 16,
    brief: { genre: '', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 1000, free: true } },
];

// Échantillon élargi v16 (demande Lorenzo 11h29 : tous les types) :
// familles hors des 8 de preuve — house, lo-fi, soul/R&B, jazz/
// classique, gamelan, latin/salsa, dnb. Mêmes graines avant/après.
const EXTRA_UNIVERSES: Universe[] = [
  { id: 'house', file: 'house', toStep: 24 * 16,
    brief: { genre: 'house', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 31, bpm: 124 } },
  { id: 'lofi', file: 'lofi', toStep: 24 * 16,
    brief: { genre: 'lofi', mood: 'chill', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 37, bpm: 80 } },
  { id: 'rnb-soul', file: 'rnb-soul', toStep: 24 * 16,
    brief: { genre: 'rnb', mood: 'romantique', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 41, bpm: 90 } },
  { id: 'jazz-classique', file: 'jazz-classique', toStep: 24 * 16,
    brief: { genre: 'trap', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 43, bpm: 96, worldBlueprintId: 'jazz-classique' } },
  { id: 'gamelan', file: 'gamelan', toStep: 24 * 16,
    brief: { genre: 'trap', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 47, bpm: 92, worldBlueprintId: 'gamelan' } },
  { id: 'latin-salsa', file: 'latin-salsa', toStep: 24 * 16,
    brief: { genre: 'reggaeton', mood: 'fiesta', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 53, bpm: 96, worldBlueprintId: 'latin-caraibes' } },
  { id: 'dnb', file: 'dnb', toStep: 24 * 16,
    brief: { genre: 'dnb', mood: 'énergique', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 59, bpm: 174 } },
];

async function wav(outDir: string, label: string, only?: string, list: Universe[] = UNIVERSES, offset = 0) {
  const { renderProject } = await loadNodeWebAudio();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(outDir, 'projects'), { recursive: true });
  const manifest: unknown[] = [];
  let idx = offset;
  for (const u of list) {
    idx++;
    if (only && !only.split(',').includes(u.id)) continue;
    const t0 = Date.now();
    const lines: string[] = [];
    const samples = new SampleStore();
    const project = await produceBeat(u.brief, {
      log: (_a: string, _k: string, text: string, detail?: string) =>
        lines.push(detail ? `${text} :: ${detail}` : text),
      samples,
      render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false /* v18: suspend Node panique, rendu segmente */ }),
    });
    const audio = await renderProject(project, {
      mode: 'song', fromStep: 0, toStep: u.toStep, tail: 1.5,
      sampleRate: 44100, samples, progressive: false /* v18: suspend Node panique, rendu segmente */,
    });
    const file = `${idx}-${label}-${u.file}.wav`;
    writeFileSync(join(outDir, file), encodeWav(audio, 16));
    writeFileSync(join(outDir, 'projects', `${u.id}.json`), JSON.stringify(project));
    const loud = measureLoudness(audio);
    const shares = bandShares(audio);
    const row = {
      universe: u.id, file, seed: u.brief.seed, bpm: project.bpm,
      key: project.key, mood: project.mood, name: project.name,
      seconds: Math.round(audio.channels[0].length / audio.sampleRate * 100) / 100,
      metrics: universeMetrics(project), ms: Date.now() - t0,
      songLufs: Math.round(loud.lufs * 100) / 100,
      songTp: Math.round(loud.truePeakDb * 100) / 100,
      songShares: Object.fromEntries(Object.entries(shares)
        .map(([k, v]) => [k, Math.round(v * 10000) / 10000])),
      lines: lines.filter((l) => /sub|corps|boue|présence|aigus|largeur|air|grave|bas-médium|Gain|LUFS|Comparé|fader|limiteur|punch|Chaîne|Écoute|Après|arrête|Garde-fou|True-peak|Dans les cibles|Écarts/i.test(l)),
    };
    manifest.push(row);
    console.log(`${file} ${row.seconds}s bpm=${row.bpm} score=${row.metrics.scoreGlobal}`
      + ` LUFS=${row.songLufs} TP=${row.songTp}`
      + ` bandes=${[shares.sub, shares.low, shares.lowMid, shares.mid, shares.presence, shares.air].map((x) => (x * 100).toFixed(1)).join('/')}`
      + ` side=${shares.sideMid.toFixed(3)} (${Math.round(row.ms / 1000)}s)`);
  }
  writeFileSync(join(outDir, `manifest-${label}.json`), JSON.stringify(manifest, null, 2));
}

const fmtShares = (s: ReturnType<typeof bandShares>) =>
  [s.sub, s.low, s.lowMid, s.mid, s.presence, s.air]
    .map((x) => (x * 100).toFixed(1)).join('/');

async function stemsFile(file: string) {
  const { renderProject } = await loadNodeWebAudio();
  await ensureTrainedData();
  const base = JSON.parse(readFileSync(file, 'utf8')) as Project;
  const hook = base.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop')
    ?? base.patterns.reduce((a, b) => (b.length > a.length ? b : a));
  console.log(`hook=${hook.name} part=${hook.part} len=${hook.length} bpm=${base.bpm}`
    + ` master=${JSON.stringify(base.master)} fx=${JSON.stringify(base.fx)}`);
  // patterns représentatifs (ce que le garde-fou mesure) vs hook plein mix
  for (const rep of representativePatterns(base)) {
    const pat = base.patterns.find((x) => x.id === rep.id)!;
    const audio = await renderProject(base, {
      mode: 'pattern', patternId: rep.id, loops: 1,
      toStep: Math.min(pat.length, 64), sampleRate: 44100, tail: 0.5,
      samples: new SampleStore(), progressive: false /* v18: suspend Node panique, rendu segmente */,
    });
    const s = bandShares(audio);
    const loud = measureLoudness(audio);
    console.log(`  rep ${pat.part}/${pat.name} bars=${rep.bars} sparse=${rep.sparse}`
      + ` bandes=${fmtShares(s)} side=${s.sideMid.toFixed(3)} LUFS=${loud.lufs.toFixed(1)} TP=${loud.truePeakDb.toFixed(2)}`);
  }
  const rows: Array<{ name: string; e: number; mud: number; body: number }> = [];
  for (const t of base.tracks) {
    const notes = hook.notes[t.id] ?? [];
    if (!notes.length) { console.log(`  ${t.role} ${t.name} muet sur le hook`); continue; }
    const audio = await renderProject(base, {
      mode: 'pattern', patternId: hook.id, loops: 1,
      toStep: Math.min(hook.length, 64), tracks: new Set([t.id]),
      neutralMaster: true, sampleRate: 44100, tail: 0.5,
      samples: new SampleStore(), progressive: false /* v18: suspend Node panique, rendu segmente */,
    });
    const s = bandShares(audio);
    const loud = measureLoudness(audio);
    const pitches = notes.map((n) => n.pitch);
    rows.push({ name: `${t.role}:${t.name}`, e: s.midEnergy, mud: s.midEnergy * s.lowMid, body: s.midEnergy * s.low });
    console.log(`  ${t.role} ${t.name} n=${notes.length} pitch=${Math.min(...pitches)}-${Math.max(...pitches)}`
      + ` vol=${t.mixer.volume} pan=${t.mixer.pan} w=${t.mixer.width ?? 0} lc=${t.mixer.lowCut} hc=${t.mixer.highCut}`
      + ` eq=${t.mixer.eqLow}/${t.mixer.eqMid ?? 0}/${t.mixer.eqHigh} rev=${t.mixer.reverb}`
      + ` LUFS=${loud.lufs.toFixed(1)} TP=${loud.truePeakDb.toFixed(1)} crest=${(loud.truePeakDb - loud.lufs).toFixed(1)}`
      + ` bandes=${fmtShares(s)} side=${s.sideMid.toFixed(3)} midE=${s.midEnergy.toExponential(2)}`);
  }
  const totE = rows.reduce((a, r) => a + r.e, 0);
  const totM = rows.reduce((a, r) => a + r.mud, 0);
  const totB = rows.reduce((a, r) => a + r.body, 0);
  for (const r of [...rows].sort((a, b) => b.mud - a.mud)) {
    console.log(`  ${r.name}: ${(100 * r.e / totE).toFixed(1)}% énergie solo,`
      + ` ${(100 * r.mud / totM).toFixed(1)}% boue solo, ${(100 * r.body / totB).toFixed(1)}% corps solo`);
  }
}

function applySpec(p: Project, spec: string) {
  for (const clause of spec.split(';').map((c) => c.trim()).filter(Boolean)) {
    const m = clause.match(/^([\w-]+)\.(\w+)(>=|<=|\+=|-=|=)(-?[\d.]+)$/);
    if (!m) throw new Error(`clause illisible: ${clause}`);
    const [, who, field, op, raw] = m;
    const val = Number(raw);
    const apply = (obj: Record<string, unknown>) => {
      const cur = typeof obj[field] === 'number' ? obj[field] as number : 0;
      obj[field] = op === '=' ? val : op === '+=' ? cur + val
        : op === '-=' ? cur - val : op === '>=' ? Math.max(cur, val) : Math.min(cur, val);
    };
    if (who === 'master') apply(p.master as unknown as Record<string, unknown>);
    else if (who === 'fx') apply(p.fx as unknown as Record<string, unknown>);
    else {
      const targets = p.tracks.filter((t) => t.role === who
        || t.name.toLowerCase().includes(who.toLowerCase()));
      if (!targets.length) throw new Error(`aucune piste pour ${who}`);
      for (const t of targets) apply(t.mixer as unknown as Record<string, unknown>);
    }
  }
}

async function sim(file: string, toStep: number, name: string, spec: string) {
  const { renderProject } = await loadNodeWebAudio();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  const p = JSON.parse(readFileSync(file, 'utf8')) as Project;
  if (spec && spec !== 'base') applySpec(p, spec);
  const audio = await renderProject(p, {
    mode: 'song', fromStep: 0, toStep, tail: 1.5, sampleRate: 44100,
    samples: new SampleStore(), progressive: false /* v18: suspend Node panique, rendu segmente */,
  });
  const out = `/tmp/sim16-${name}.wav`;
  writeFileSync(out, encodeWav(audio, 16));
  const s = bandShares(audio);
  const loud = measureLoudness(audio);
  console.log(`${name} ${out} LUFS=${loud.lufs.toFixed(2)} TP=${loud.truePeakDb.toFixed(2)}`
    + ` bandes=${fmtShares(s)} side=${s.sideMid.toFixed(3)} master=${JSON.stringify(p.master)}`);
}

// Régime app réel (écart app/preuves, verdict boom bap Lorenzo
// 12h32) : graines quelconques, sampling auto, morceau complet
// (pas l'extrait 24 mesures sampling off des preuves).
async function appSample(outDir: string, label: string, only?: string) {
  const { renderProject } = await loadNodeWebAudio();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  mkdirSync(outDir, { recursive: true });
  const briefs = [
    { id: 'app-boombap-20261218', brief: { genre: 'boombap', mood: '', structure: 'song' as const, sampling: 'auto' as const, complexity: 0.55, energy: 0.6, seed: 20261218 } },
    { id: 'app-boombap-777001', brief: { genre: 'boombap', mood: '', structure: 'song' as const, sampling: 'auto' as const, complexity: 0.55, energy: 0.6, seed: 777001 } },
    // libre graine 42 sampling auto : production >15 min en Node
    // (tournoi/sampling), retiré de l'échantillon app v16.
  ];
  const rows: unknown[] = [];
  for (const b of briefs.filter((x) => !only || only.split(',').includes(x.id))) {
    const t0 = Date.now();
    const lines: string[] = [];
    const samples = new SampleStore();
    const project = await produceBeat(b.brief, {
      log: (_a: string, _k: string, text: string, detail?: string) =>
        lines.push(detail ? `${text} :: ${detail}` : text),
      samples,
      render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false /* v18: suspend Node panique, rendu segmente */ }),
    });
    const audio = await renderProject(project, {
      mode: 'song', tail: 1.5, sampleRate: 44100, samples, progressive: false /* v18: suspend Node panique, rendu segmente */,
    });
    const file = `${b.id}-${label}.wav`;
    writeFileSync(join(outDir, file), encodeWav(audio, 16));
    mkdirSync(join(outDir, 'projects'), { recursive: true });
    writeFileSync(join(outDir, 'projects', `${b.id}-${label}.json`), JSON.stringify(project));
    const loud = measureLoudness(audio);
    const shares = bandShares(audio);
    const row = { id: b.id, file, name: project.name, genre: project.genre, bpm: project.bpm,
      seconds: Math.round(audio.channels[0].length / audio.sampleRate * 10) / 10,
      bars: project.sections.reduce((a, x) => a + x.bars, 0),
      metrics: universeMetrics(project), ms: Date.now() - t0,
      songLufs: Math.round(loud.lufs * 100) / 100, songTp: Math.round(loud.truePeakDb * 100) / 100,
      songShares: Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, Math.round(v * 10000) / 10000])),
      tracks: project.tracks.map((t) => `${t.role}:${t.name}@${t.mixer.volume}`),
      lines: lines.filter((l) => /Garde-fou|Après|arrête|True-peak|boue|corps|présence|sample|digger/i.test(l)) };
    rows.push(row);
    console.log(`${file} ${row.seconds}s bars=${row.bars} bpm=${row.bpm} score=${row.metrics.scoreGlobal}`
      + ` LUFS=${row.songLufs} TP=${row.songTp} bandes=${fmtShares(shares)} side=${shares.sideMid.toFixed(3)}`
      + ` mortes=${row.metrics.deadTracks.length} (${Math.round(row.ms / 1000)}s)`);
  }
  writeFileSync(join(outDir, `manifest-app-${label}.json`), JSON.stringify(rows, null, 2));
}


// Re-mastering d'un projet produit (audit vécu app) : autoMaster
// complet (garde-fou + post-drive profil livraison) puis rendu
// morceau, sans refaire la composition/tournoi.
async function remaster(file: string, out: string) {
  const { renderProject } = await loadNodeWebAudio();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  await ensureTrainedData();
  const base = JSON.parse(readFileSync(file, 'utf8')) as Project;
  const samples = new SampleStore();
  const ctx = {
    log: () => {}, samples,
    render: (proj: Project, o: object) => renderProject(proj, { mode: 'song', ...o, samples, progressive: false /* v18: suspend Node panique, rendu segmente */ } as never),
  };
  const r = await autoMaster(base, genreById(base.genre as never), ctx as never);
  for (const l of r.lines) if (/post-drive|livraison|Garde-fou|True-peak|Après/.test(l)) console.log(' ', l);
  const audio = await renderProject(r.project, {
    mode: 'song', tail: 1.5, sampleRate: 44100, samples, progressive: false /* v18: suspend Node panique, rendu segmente */,
  });
  writeFileSync(out, encodeWav(audio, 16));
  writeFileSync(out.replace(/\.wav$/, '-project.json'), JSON.stringify(r.project));
  const loud = measureLoudness(audio);
  const sh = bandShares(audio);
  console.log(`${out} LUFS=${loud.lufs.toFixed(2)} TP=${loud.truePeakDb.toFixed(2)} bandes=${fmtShares(sh)} side=${sh.sideMid.toFixed(3)} master=${JSON.stringify(r.project.master)}`);
}

const [mode, a1, a2, a3, a4] = process.argv.slice(2);
if (mode === 'wav') await wav(a1 ?? '.', a2 ?? 'v16', process.argv[5]);
else if (mode === 'wavx') await wav(a1 ?? '.', a2 ?? 'v16x', process.argv[5], EXTRA_UNIVERSES, 8);
else if (mode === 'stemsfile') await stemsFile(a1);
else if (mode === 'sim') await sim(a1, Number(a2), a3, a4 ?? 'base');
else if (mode === 'app') await appSample(a1 ?? '.', a2 ?? 'v16', a3);
else if (mode === 'remaster') await remaster(a1, a2);
else { console.error('mode wav|stemsfile|sim'); process.exit(2); }
console.log(`polyfill: ancres=${polyfillStats.anchors} curveNull=${polyfillStats.curveNullSkipped}`);
