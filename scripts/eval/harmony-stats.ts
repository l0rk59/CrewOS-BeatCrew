// What does the crew actually compose? Produces many beats per style (no
// audio, only the notes) and measures the music a listener hears:
//   - keys and modes (how often minor), chord qualities by time (major
//     triads sound bright, minor and diminished dark), progressions used
//   - the melody: scale degrees, intervals, register, how often it sits on
//     chord tones, the major thirds it outlines, how its bars repeat
//   - a valence index (how happy it sounds) from the cues music psychology
//     has measured: mode, major-third content, register, articulation
// usage: npx jiti scripts/eval/harmony-stats.ts [beats per style] [out.json]

import { writeFileSync } from 'node:fs';
import { produceBeat } from '../../src/agents/producer';
import { GENRES } from '../../src/agents/genres';
import { SampleStore } from '../../src/audio/samples';
import type { AgentContext } from '../../src/agents/types';
import type { ChordInfo, Note, Project } from '../../src/core/types';
import { mod } from '../../src/core/theory';
import { isMinorish } from '../../src/agents/music/harmony';
import { musicalEar } from '../../src/agents/music/ear';

const N = Number(process.argv[2] ?? 12);
const OUT = process.argv[3];

const ctx = (): AgentContext => ({ samples: new SampleStore(), log: () => undefined });

function quality(c: ChordInfo): string {
  const r = c.tones[0];
  const iv = new Set(c.tones.map((t) => mod(t - r, 12)));
  if (iv.has(4) && iv.has(8) && !iv.has(7)) return 'aug';
  if (iv.has(3) && iv.has(6) && !iv.has(7)) return 'dim';
  if (iv.has(4)) return 'major';
  if (iv.has(3)) return 'minor';
  return 'sus';
}

const ROMAN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];
function roman(c: ChordInfo, root: number): string {
  const q = quality(c);
  const r = ROMAN[mod(c.tones[0] - root, 12)];
  return q === 'minor' || q === 'dim' ? r.toLowerCase() + (q === 'dim' ? '°' : '') : r + (q === 'aug' ? '+' : q === 'sus' ? 'sus' : '');
}

interface Acc {
  beats: number;
  minor: number;
  chordTime: Record<string, number>;
  progressions: Map<string, number>;
  melNotes: number;
  melBars: number;
  degrees: number[];
  intervals: Record<string, number>;
  onChordTone: number;
  strongOnChordTone: number;
  strong: number;
  majThirdTime: number;
  minThirdTime: number;
  melTime: number;
  register: number[];
  ranges: number[];
  distinctBars: number[];
  valence: number[];
  ear: number[];
}

function newAcc(): Acc {
  return {
    beats: 0, minor: 0, chordTime: {}, progressions: new Map(), melNotes: 0, melBars: 0,
    degrees: new Array(12).fill(0), intervals: { repeat: 0, step: 0, third: 0, fourth_fifth: 0, leap: 0 },
    onChordTone: 0, strongOnChordTone: 0, strong: 0, majThirdTime: 0, minThirdTime: 0, melTime: 0,
    register: [], ranges: [], distinctBars: [], valence: [], ear: [],
  };
}

function chordAt(chords: ChordInfo[], step: number): ChordInfo | undefined {
  const bar = step / 16 + 1e-6;
  return chords.find((c) => bar >= c.bar && bar < c.bar + c.bars);
}

function measure(p: Project, a: Acc): void {
  a.beats++;
  const minor = isMinorish(p.key.scale);
  if (minor) a.minor++;
  const melody = p.tracks.find((t) => t.role === 'melody');
  // the hook carries the identity of the beat: measure it, else the first pattern
  const pat = p.patterns.find((x) => x.part === 'hook') ?? p.patterns[0];
  const chords = p.chords[pat.id] ?? [];
  for (const c of chords) a.chordTime[quality(c)] = (a.chordTime[quality(c)] ?? 0) + c.bars;
  const prog = chords.map((c) => roman(c, p.key.root)).join(' ');
  a.progressions.set(prog, (a.progressions.get(prog) ?? 0) + 1);
  const ear = musicalEar(p);
  a.valence.push(ear.valence);
  a.ear.push(ear.score);
  if (!melody) return;
  const notes: Note[] = [...(pat.notes[melody.id] ?? [])].sort((x, y) => x.step - y.step);
  if (!notes.length) return;
  const bars = pat.length / 16;
  a.melNotes += notes.length;
  a.melBars += bars;
  let lo = 127;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    a.degrees[mod(n.pitch - p.key.root, 12)] += n.len;
    lo = Math.min(lo, n.pitch);
    hi = Math.max(hi, n.pitch);
    sum += n.pitch;
    const c = chordAt(chords, n.step);
    a.melTime += n.len;
    if (c) {
      const iv = mod(n.pitch - c.tones[0], 12);
      if (c.tones.includes(mod(n.pitch, 12))) a.onChordTone += n.len;
      if (iv === 4) a.majThirdTime += n.len;
      if (iv === 3) a.minThirdTime += n.len;
      const strong = Math.abs(n.step - Math.round(n.step / 4) * 4) < 0.01;
      if (strong) {
        a.strong++;
        if (c.tones.includes(mod(n.pitch, 12))) a.strongOnChordTone++;
      }
    }
    if (i > 0) {
      const d = Math.abs(n.pitch - notes[i - 1].pitch);
      const k = d === 0 ? 'repeat' : d <= 2 ? 'step' : d <= 4 ? 'third' : d <= 7 ? 'fourth_fifth' : 'leap';
      a.intervals[k]++;
    }
  }
  a.register.push(sum / notes.length);
  a.ranges.push(hi - lo);
  const shapes = new Set<string>();
  for (let b = 0; b < bars; b++) {
    const inBar = notes.filter((n) => n.step >= b * 16 && n.step < b * 16 + 16);
    shapes.add(inBar.map((n) => `${(n.step % 16).toFixed(2)}:${n.pitch}`).join(','));
  }
  a.distinctBars.push(shapes.size / bars);
}

const mean = (x: number[]) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : 0);
const pct = (x: number) => Math.round(x * 1000) / 10;

async function main(): Promise<void> {
  const report: Record<string, unknown> = {};
  const all = newAcc();
  for (const genre of GENRES) {
    const a = newAcc();
    const moods = ['', ...genre.moods];
    for (let i = 0; i < N; i++) {
      const mood = moods[i % moods.length];
      const p = await produceBeat({ genre: genre.id, mood, structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 1000 + i * 7919 }, ctx());
      measure(p, a);
      measure(p, all);
    }
    report[genre.id] = summary(a);
  }
  report.all = summary(all);
  // the moods across styles: is a dark beat dark, a joyful one joyful?
  const { earTarget } = await import('../../src/agents/music/ear');
  const moodRows: string[] = [];
  for (const mood of ['sombre', 'agressif', 'mélancolique', 'épique', 'planant', 'chill', 'romantique', 'énergique', 'joyeux']) {
    const vals: number[] = [];
    const targets: number[] = [];
    for (const genre of GENRES) {
      for (let i = 0; i < Math.max(2, Math.round(N / 4)); i++) {
        const p = await produceBeat({ genre: genre.id, mood, structure: 'loop', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 5000 + i * 131 }, ctx());
        vals.push(musicalEar(p).valence);
        targets.push(earTarget(genre.id, mood).valence);
      }
    }
    moodRows.push(`${mood.padEnd(13)} valence ${mean(vals).toFixed(2)} (visée ${mean(targets).toFixed(2)}), écart moyen ${mean(vals.map((v, i) => Math.abs(v - targets[i]))).toFixed(2)}`);
  }
  report.moods = moodRows;
  const g = report as Record<string, ReturnType<typeof summary>>;
  console.log('style        minor  majorChordT  minorChordT  majThird/minThird  onChordT  strongOnCT  register  range  distinctBars  topProg(share)  valence  ear');
  for (const id of [...GENRES.map((x) => x.id), 'all']) {
    const s = g[id];
    console.log(
      `${id.padEnd(12)} ${String(s.minorKeys).padStart(5)}  ${String(s.chordTime.major ?? 0).padStart(11)}  ${String(s.chordTime.minor ?? 0).padStart(11)}  ${`${s.melody.majorThird}/${s.melody.minorThird}`.padStart(17)}  ${String(s.melody.onChordTone).padStart(8)}  ${String(s.melody.strongOnChordTone).padStart(10)}  ${String(s.melody.register).padStart(8)}  ${String(s.melody.range).padStart(5)}  ${String(s.melody.distinctBars).padStart(12)}  ${s.topProgressions[0]?.[0] ?? ''} (${s.topProgressions[0]?.[1] ?? 0})  ${s.valence}  ${s.ear}`,
    );
  }
  console.log('distinct progressions per style: ' + GENRES.map((x) => `${x.id} ${g[x.id].distinctProgressions}/${N}`).join(', '));
  for (const r of report.moods as string[]) console.log(r);
  if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 1));
}

function summary(a: Acc) {
  const totalChord = Object.values(a.chordTime).reduce((s, v) => s + v, 0) || 1;
  const degTotal = a.degrees.reduce((s, v) => s + v, 0) || 1;
  const ivTotal = Object.values(a.intervals).reduce((s, v) => s + v, 0) || 1;
  return {
    beats: a.beats,
    minorKeys: pct(a.minor / a.beats),
    chordTime: Object.fromEntries(Object.entries(a.chordTime).map(([k, v]) => [k, pct(v / totalChord)])),
    distinctProgressions: a.progressions.size,
    topProgressions: [...a.progressions.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => [k, pct(v / a.beats)] as [string, number]),
    melody: {
      notesPerBar: Math.round((a.melNotes / Math.max(1, a.melBars)) * 10) / 10,
      degrees: Object.fromEntries(a.degrees.map((v, i) => [ROMAN[i], pct(v / degTotal)])),
      intervals: Object.fromEntries(Object.entries(a.intervals).map(([k, v]) => [k, pct(v / ivTotal)])),
      onChordTone: pct(a.onChordTone / Math.max(1e-9, a.melTime)),
      strongOnChordTone: pct(a.strongOnChordTone / Math.max(1, a.strong)),
      majorThird: pct(a.majThirdTime / Math.max(1e-9, a.melTime)),
      minorThird: pct(a.minThirdTime / Math.max(1e-9, a.melTime)),
      register: Math.round(mean(a.register) * 10) / 10,
      range: Math.round(mean(a.ranges) * 10) / 10,
      distinctBars: Math.round(mean(a.distinctBars) * 100) / 100,
    },
    valence: Math.round(mean(a.valence) * 100) / 100,
    ear: Math.round(mean(a.ear) * 100) / 100,
  };
}

void main();
