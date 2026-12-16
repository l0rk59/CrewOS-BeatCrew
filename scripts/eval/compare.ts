// Compares two sets of generated songs with the same measures (docs/EVALUATION.md).
// Usage: npx jiti scripts/eval/compare.ts <before.json> <after.json>
import { readFileSync } from 'node:fs';
import { reviewPattern, scoreMelody } from '../../src/agents/music/critic';
import { collectEvents } from '../../src/core/timeline';
import { songSteps } from '../../src/core/project';
import type { Project } from '../../src/core/types';

const load = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Project[];

interface M { [k: string]: number }
function measure(p: Project): M {
  const used = new Set(p.sections.map((s) => s.patternId));
  const pats = p.patterns.filter((x) => used.has(x.id));
  let hw = 0, h = 0, clashes = 0, bars = 0, varSum = 0, varN = 0, human = 0, humanN = 0, lockSum = 0, lockN = 0;
  for (const pt of pats) {
    const r = reviewPattern(p, pt);
    h += r.harmony * r.bars; hw += r.bars;
    clashes += r.clashes; bars += r.bars;
    if (r.bars >= 4 && r.variation >= 0) { varSum += r.variation; varN++; }
    if (r.drumHits > 0) { human += r.human; humanN++; }
    if (r.lock !== null) { lockSum += r.lock; lockN++; }
  }
  // the whole song, bar by bar: how often a bar is an exact copy of the bar four bars before
  const total = songSteps(p);
  const ev = collectEvents(p, { mode: 'song', from: 0, to: total, tracks: new Set(p.tracks.map((t) => t.id)) });
  const nb = Math.floor(total / 16);
  const sig: string[] = Array.from({ length: nb }, () => '');
  const parts: string[][] = Array.from({ length: nb }, () => []);
  for (const e of ev) { const b = Math.floor(Math.round(e.step) / 16); if (b < nb) parts[b].push(`${e.track.id}:${Math.round(e.step) - b * 16}:${e.pitch}`); }
  for (let b = 0; b < nb; b++) sig[b] = parts[b].sort().join(',');
  let copies = 0, cmp = 0;
  for (let b = 4; b < nb; b++) { if (!sig[b] || !sig[b - 4]) continue; cmp++; if (sig[b] === sig[b - 4]) copies++; }
  const distinct = new Set(sig.filter(Boolean)).size / Math.max(1, sig.filter(Boolean).length);
  // the hook melody
  const mel = p.tracks.find((t) => t.role === 'melody');
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop') ?? p.patterns[0];
  let mc = NaN, mclash = NaN, mrep = NaN, mstep = NaN;
  if (mel && (hook.notes[mel.id]?.length ?? 0) > 3) {
    const s = scoreMelody(hook.notes[mel.id], p.chords[hook.id] ?? [], p.key, hook.length, 4);
    mc = s.chordTones; mclash = s.clashes / (hook.length / 16) * 8; mrep = s.repetition; mstep = s.stepwise;
  }
  const fx = p.sections.reduce((a, s) => a + Object.values(s.fx ?? {}).filter(Boolean).length, 0);
  // chord voicings with two notes a semitone apart
  const ch = p.tracks.find((t) => t.role === 'chords');
  let voicings = 0, m2 = 0;
  if (ch) for (const pt of pats) {
    const by = new Map<number, number[]>();
    for (const n of pt.notes[ch.id] ?? []) { const k = Math.round(n.step * 4); by.set(k, [...(by.get(k) ?? []), n.pitch]); }
    for (const v of by.values()) { if (v.length < 3) continue; voicings++; const s2 = [...v].sort((a, b) => a - b); if (s2.some((x, i) => i > 0 && x - s2[i - 1] === 1)) m2++; }
  }
  // melody and counter-melody registers
  const counter = p.tracks.find((t) => t.role === 'counter');
  const med = (ns: number[]) => ns.sort((a, b) => a - b)[Math.floor(ns.length / 2)];
  let gap = NaN;
  if (mel && counter) {
    const mp = pats.flatMap((pt) => (pt.notes[mel.id] ?? []).map((n) => n.pitch));
    const cp = pats.flatMap((pt) => (pt.notes[counter.id] ?? []).map((n) => n.pitch));
    if (mp.length && cp.length) gap = Math.abs(med(mp) - med(cp));
  }
  return {
    harmony: hw ? h / hw : NaN,
    clashesPer8: bars ? (clashes / bars) * 8 : NaN,
    novelty: varN ? varSum / varN : NaN,
    human: humanN ? human / humanN : 0,
    lock: lockN ? lockSum / lockN : NaN,
    copies: cmp ? copies / cmp : NaN,
    distinct,
    melodyChord: mc, melodyClashes: mclash, melodyMotif: mrep, melodyStep: mstep,
    voicingM2: voicings ? m2 / voicings : NaN,
    counterGap: gap,
    patterns: p.patterns.length,
    transitions: fx,
    minutes: (total / 4 / p.bpm),
  };
}
const avg = (list: M[], k: string) => { const v = list.map((m) => m[k]).filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
const old = load(process.argv[2] ?? 'avant.json').map(measure);
const neu = load(process.argv[3] ?? 'apres.json').map(measure);
const rows: Array<[string, string, (x: number) => string]> = [
  ['harmony', 'Notes fortes (mélodie, basse, contre-chant) dans l’accord', (x) => `${(x * 100).toFixed(1)} %`],
  ['clashesPer8', 'Frottements entre deux parties (par 8 mesures)', (x) => x.toFixed(2)],
  ['melodyChord', 'Mélodie : notes d’accord sur les temps forts', (x) => `${(x * 100).toFixed(1)} %`],
  ['melodyClashes', 'Mélodie : notes qui frottent (par 8 mesures)', (x) => x.toFixed(2)],
  ['melodyMotif', 'Mélodie : reprise du motif d’une mesure à l’autre', (x) => `${(x * 100).toFixed(0)} %`],
  ['melodyStep', 'Mélodie : mouvements conjoints (par degrés)', (x) => `${(x * 100).toFixed(0)} %`],
  ['voicingM2', 'Accords avec deux notes à un demi-ton (son dur)', (x) => `${(x * 100).toFixed(0)} %`],
  ['counterGap', 'Écart de registre mélodie / contre-chant (demi-tons)', (x) => x.toFixed(1)],
  ['copies', 'Mesures copiées à l’identique de 4 mesures avant (morceau entier)', (x) => `${(x * 100).toFixed(0)} %`],
  ['distinct', 'Mesures différentes dans le morceau', (x) => `${(x * 100).toFixed(0)} %`],
  ['novelty', 'Batterie (kick/snare) : mesures qui varient (cible 20-60 %)', (x) => `${(x * 100).toFixed(0)} %`],
  ['human', 'Coups de batterie placés à la main (hors grille)', (x) => `${(x * 100).toFixed(0)} %`],
  ['lock', 'Notes de basse qui tombent avec un kick', (x) => `${(x * 100).toFixed(0)} %`],
  ['patterns', 'Parties différentes (patterns) par morceau', (x) => x.toFixed(1)],
  ['transitions', 'Transitions par morceau (riser, impact, swell, coupure, fondu…)', (x) => x.toFixed(1)],
  ['minutes', 'Durée moyenne (minutes)', (x) => x.toFixed(2)],
];
let md = '| Mesure | Avant | Après |\n|---|---|---|\n';
for (const [k, label, fmt] of rows) { md += `| ${label} | ${fmt(avg(old, k))} | ${fmt(avg(neu, k))} |\n`; }
console.log(md);
