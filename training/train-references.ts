// Turns the profiles of the corpus (training/listen-corpus.ts) into what the
// crew learns from real productions, per style: tempo, swing, loudness,
// dynamics, stereo width, tonal balance (third-octave curve), harmonic rhythm,
// chord colours, how much the energy moves, section lengths, drum densities.
// Also writes the credits of every production that was listened to.
//
// Usage: npx jiti training/train-references.ts <work dir> <out.json> <credits.md> [--permissive]

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProductionProfile } from '../src/audio/dsp/listen';
import { SPOKEN, trusted, usable } from './corpus-rules';

const dir = process.argv[2] ?? '/tmp/beatcrew-corpus';
const outFile = process.argv[3] ?? 'src/agents/trained/references.json';
const creditsFile = process.argv[4] ?? 'training/CORPUS.md';
// --permissive: only licences without NonCommercial / NoDerivatives terms (CC0, BY, BY-SA)
const permissive = process.argv.includes('--permissive');
const allowed = (licence: string) => !permissive || !/NC|ND/.test(licence);

interface Row {
  track: string;
  item: string;
  title?: string;
  file: string;
  creator: string;
  licence: string;
  licenseurl?: string;
  style: string;
  subjects?: string;
  collection?: string | string[];
  profile: ProductionProfile;
}

const all: Row[] = readdirSync(dir)
  .filter((f) => f.startsWith('profiles') && f.endsWith('.ndjson'))
  .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
// one row per track; netlabel releases only (see corpus-rules.ts); spoken word and
// productions without a steady beat in the style's range left out
const seen = new Set<string>();
const rows = all.filter((r) => {
  if (seen.has(r.track)) return false;
  seen.add(r.track);
  return allowed(r.licence) && trusted(r.collection) && !SPOKEN.test(`${r.item} ${r.title ?? ''}`) && usable(r.style, r.profile, `${r.item} ${r.subjects ?? ''}`);
});
console.log(`${all.length} profiles, ${rows.length} usable productions`);

const q = (xs: number[], p: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const stat = (xs: number[]) => ({ median: r3(q(xs, 0.5)), p25: r3(q(xs, 0.25)), p75: r3(q(xs, 0.75)) });

/** The styles of the app each corpus style informs. */
const FEEDS: Record<string, string[]> = {
  hiphop: ['boombap', 'trap', 'drill', 'phonk', 'rage', 'afrotrap'],
  trap: ['trap', 'drill', 'phonk', 'rage', 'afrotrap'],
  lofi: ['lofi', 'boombap'],
  house: ['house', 'ukg', 'amapiano', 'jerseyclub'],
  dnb: ['dnb'],
  afro: ['afrobeats', 'amapiano', 'afrotrap'],
  reggaeton: ['reggaeton'],
  rnb: ['rnb'],
  ukg: ['ukg', 'jerseyclub'],
};

const styles: Record<string, unknown> = {};
const byStyle = new Map<string, Row[]>();
for (const r of rows) {
  const list = byStyle.get(r.style) ?? [];
  list.push(r);
  byStyle.set(r.style, list);
}
for (const [style, list] of byStyle) {
  const ps = list.map((r) => r.profile);
  // groove and drums only from tracks whose hits sit on a steady grid
  const gridded = ps.filter((p) => p.gridFit >= 0.5);
  const keys = ps.filter((p) => p.key.confidence >= 0.3);
  const bands = ps[0].spectrum.bands;
  const curve = bands.map((_, i) => r2(q(ps.map((p) => p.spectrum.db[i]), 0.5)));
  const chordKinds: Record<string, number> = {};
  let chordTotal = 0;
  for (const p of ps) {
    for (const c of p.chords) {
      if (c === 'N') continue;
      const kind = c.replace(/^[A-G]#?/, '') || 'maj';
      chordKinds[kind] = (chordKinds[kind] ?? 0) + 1;
      chordTotal++;
    }
  }
  // a section runs to the next boundary (the last one to the end of what was heard)
  const sectionLengths = ps.flatMap((p) => p.sections.map((b, i) => (p.sections[i + 1] ?? p.energy.length) - b).slice(0, -1));
  const energyMoves = ps.map((p) => {
    const e = p.energy.filter((x) => x > -40);
    return q(e, 0.9) - q(e, 0.1);
  });
  styles[style] = {
    tracks: list.length,
    feeds: FEEDS[style] ?? [],
    bpm: stat(ps.map((p) => p.bpm)),
    swing8: stat(gridded.map((p) => p.swing8)),
    swing16: stat(gridded.map((p) => p.swing16)),
    lufs: stat(ps.map((p) => p.loudness.lufs)),
    crestDb: stat(ps.map((p) => p.loudness.crestDb)),
    psrDb: stat(ps.map((p) => p.loudness.psrDb)),
    lra: stat(ps.map((p) => p.loudness.lra)),
    truePeakDb: stat(ps.map((p) => p.loudness.truePeakDb)),
    width: stat(ps.map((p) => p.stereo.width)),
    lowWidth: stat(ps.map((p) => p.stereo.lowWidth)),
    tilt: stat(ps.map((p) => p.spectrum.tilt)),
    spectrum: { bands, db: curve },
    harmonicRhythm: stat(ps.map((p) => p.harmonicRhythm)),
    minor: r3(keys.filter((p) => p.key.minor).length / Math.max(1, keys.length)),
    chordKinds: Object.fromEntries(Object.entries(chordKinds).map(([k, v]) => [k, r3(v / Math.max(1, chordTotal))])),
    energyRangeDb: stat(energyMoves),
    sectionBars: stat(sectionLengths),
    density: {
      kick: stat(gridded.map((p) => p.density.kick)),
      snare: stat(gridded.map((p) => p.density.snare)),
      hat: stat(gridded.map((p) => p.density.hat)),
    },
  };
}

const licences: Record<string, number> = {};
for (const r of rows) licences[r.licence] = (licences[r.licence] ?? 0) + 1;
writeFileSync(
  outFile,
  JSON.stringify({
    source: 'Creative Commons releases on the Internet Archive (netlabels and community audio), measured by the crew’s ear; no audio kept',
    analysed: rows.length,
    licences,
    styles,
  }),
);

const lines = [
  '# Productions écoutées pour l’entraînement',
  '',
  'Le script `training/listen-corpus.ts` a écouté ces productions publiées par des netlabels sous licences Creative Commons sur l’Internet Archive (les envois de la communauté, où n’importe qui peut étiqueter un titre commercial « Creative Commons », sont écartés). Seules des mesures (tempo, dynamique, largeur stéréo, courbe tonale, énergie, densités) ont été gardées ; l’audio a été effacé après analyse. Merci à leurs auteurs.',
  '',
  `${rows.length} morceaux · licences : ${Object.entries(licences).map(([k, v]) => `${k} (${v})`).join(', ')}.`,
  '',
  '| Style | Artiste | Titre | Licence | Source |',
  '|---|---|---|---|---|',
  ...rows
    .sort((a, b) => a.style.localeCompare(b.style) || a.creator.localeCompare(b.creator))
    // an address someone typed as the artist name is personal data: not republished
    .map((r) => `| ${r.style} | ${(r.creator.replace(/\S+@\S+/g, '').trim() || '—').replace(/\|/g, '/')} | ${r.file.replace(/\.mp3$/i, '').replace(/[_|]/g, ' ')} | ${r.licence} | https://archive.org/details/${r.item} |`),
  '',
];
writeFileSync(creditsFile, lines.join('\n'));
console.log(`${rows.length} productions → ${outFile} (${byStyle.size} styles), credits → ${creditsFile}`);
for (const [style, list] of byStyle) console.log(`  ${style}: ${list.length}`);
