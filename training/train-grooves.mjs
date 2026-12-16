// Trains the drummer's groove models on real drummers: the Groove MIDI
// Dataset (Magenta, Google LLC, CC BY 4.0), 13.6 hours of professional
// drummers playing to a click on an electronic kit.
//
// For each family of styles it learns, per drum and per sixteenth of the bar:
//   - how often a hit falls there (the style's fingerprint),
//   - how early or late it is played (micro-timing, swing taken apart),
//   - how hard (velocity mean and spread: accents, ghost notes),
// plus the most played one-bar grooves (with their ghost notes) and real fills.
//
// Usage: node training/train-grooves.mjs <path to groove/> <output json>
// (training/fetch-gmd.sh downloads the dataset.)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMidi } from './midi.mjs';

const ROOT = process.argv[2];
const OUT = process.argv[3];
if (!ROOT || !OUT) {
  console.error('usage: node training/train-grooves.mjs <groove dir> <out.json>');
  process.exit(1);
}

// Roland TD-11 mapping used by the dataset
const ROLE_OF = {
  36: 'kick',
  38: 'snare', 40: 'snare',
  37: 'rim',
  42: 'hat', 22: 'hat',
  44: 'pedal',
  46: 'openhat', 26: 'openhat',
  43: 'tomLow', 58: 'tomLow',
  47: 'tomMid', 45: 'tomMid',
  48: 'tomHigh', 50: 'tomHigh',
  49: 'crash', 55: 'crash', 57: 'crash', 52: 'crash',
  51: 'ride', 59: 'ride', 53: 'ride',
};
const ROLES = ['kick', 'snare', 'rim', 'hat', 'openhat', 'ride', 'crash', 'tomLow', 'tomMid', 'tomHigh'];

// families the app uses, from the dataset's style labels
const FAMILY = {
  hiphop: 'hiphop', funk: 'funk', soul: 'soul', gospel: 'soul',
  afrobeat: 'afro', highlife: 'afro', latin: 'latin', afrocuban: 'latin',
  reggae: 'reggae', dance: 'dance', pop: 'pop',
};

function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const cols = head.split(',');
  return lines.map((l) => {
    const cells = l.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i]]));
  });
}

const r3 = (x) => Math.round(x * 1000) / 1000;
const r2 = (x) => Math.round(x * 100) / 100;

function velClass(v) {
  return v >= 0.78 ? 'X' : v >= 0.4 ? 'x' : 'o';
}

function newFamily() {
  const roles = {};
  for (const r of ROLES) {
    roles[r] = {
      hits: new Array(16).fill(0),
      off: new Array(16).fill(0),
      off2: new Array(16).fill(0),
      vel: new Array(16).fill(0),
      vel2: new Array(16).fill(0),
    };
  }
  return { bars: 0, seconds: 0, bpms: [], roles, patterns: new Map(), fills: [], fillKeys: new Set(), oddOff: [0, 0], evenOff: [0, 0] };
}

/** Groups a performance into bars of 16 sixteenths: role -> pos -> {off, vel}. */
function toBars(midi) {
  const per16 = midi.division / 4;
  const bars = new Map();
  for (const n of midi.notes) {
    const role = ROLE_OF[n.note];
    if (!role || role === 'pedal') continue;
    const six = n.tick / per16;
    const q = Math.round(six);
    const off = six - q;
    const bar = Math.floor(q / 16);
    const pos = q - bar * 16;
    if (!bars.has(bar)) bars.set(bar, []);
    bars.get(bar).push({ role, pos, off, vel: n.vel / 127, exact: six - bar * 16 });
  }
  return bars;
}

function addFill(fam, hits) {
  const notes = hits
    .filter((h) => h.role !== 'pedal')
    .map((h) => [h.role, Math.round(h.exact * 2) / 2, r2(h.vel)])
    .filter((n) => n[1] >= 0 && n[1] < 16);
  if (notes.length < 5 || notes.length > 28) return;
  const toms = notes.filter((n) => n[0].startsWith('tom')).length;
  const snares = notes.filter((n) => n[0] === 'snare').length;
  if (toms + snares < 4) return;
  const key = notes.map((n) => `${n[0]}${n[1]}`).join(' ');
  if (fam.fillKeys.has(key)) return;
  fam.fillKeys.add(key);
  notes.sort((a, b) => a[1] - b[1]);
  fam.fills.push(notes);
}

const info = parseCsv(readFileSync(join(ROOT, 'info.csv'), 'utf8'));
const families = {};
let files = 0;
let skipped = 0;

for (const row of info) {
  const style = row.style.split('/')[0];
  const famId = FAMILY[style];
  if (!famId || row.time_signature !== '4-4') {
    skipped++;
    continue;
  }
  const fam = (families[famId] ??= newFamily());
  const midi = readMidi(new Uint8Array(readFileSync(join(ROOT, row.midi_filename))));
  const bars = toBars(midi);
  files++;
  fam.seconds += parseFloat(row.duration) || 0;
  fam.bpms.push(parseInt(row.bpm, 10));

  for (const [, hits] of bars) {
    if (row.beat_type === 'fill') {
      addFill(fam, hits);
      continue;
    }
    if (hits.length < 4) continue;
    const toms = hits.filter((h) => h.role.startsWith('tom')).length;
    if (toms >= 3) {
      // a fill inside a groove recording
      addFill(fam, hits);
      continue;
    }
    fam.bars++;
    const seen = new Set();
    const grid = { kick: new Array(16).fill('.'), snare: new Array(16).fill('.'), hat: new Array(16).fill('.') };
    for (const h of hits) {
      const key = `${h.role}${h.pos}`;
      const st = fam.roles[h.role];
      if (!seen.has(key)) {
        seen.add(key);
        st.hits[h.pos]++;
        st.off[h.pos] += h.off;
        st.off2[h.pos] += h.off * h.off;
        st.vel[h.pos] += h.vel;
        st.vel2[h.pos] += h.vel * h.vel;
      }
      // swing: the time keepers on odd versus even sixteenths
      if (h.role === 'hat' || h.role === 'ride') {
        const acc = h.pos % 2 ? fam.oddOff : fam.evenOff;
        acc[0] += h.off;
        acc[1]++;
      }
      const lane = h.role === 'rim' ? 'snare' : h.role === 'ride' && !hits.some((x) => x.role === 'hat') ? 'hat' : h.role;
      if (grid[lane]) {
        const c = velClass(h.vel);
        const prev = grid[lane][h.pos];
        if (prev === '.' || 'oxX'.indexOf(c) > 'oxX'.indexOf(prev)) grid[lane][h.pos] = c;
      }
    }
    const k = grid.kick.join('');
    const s = grid.snare.join('');
    const hh = grid.hat.join('');
    const core = `${k.replace(/o/g, '.').replace(/X/g, 'x')}|${s.replace(/o/g, '.').replace(/X/g, 'x')}|${hh.replace(/o|X/g, 'x')}`;
    const entry = fam.patterns.get(core) ?? { n: 0, variants: new Map() };
    entry.n++;
    const full = `${k}|${s}|${hh}`;
    entry.variants.set(full, (entry.variants.get(full) ?? 0) + 1);
    fam.patterns.set(core, entry);
  }
}

const out = {
  source: 'Groove MIDI Dataset v1.0.0, Magenta (Google LLC), CC BY 4.0',
  url: 'https://magenta.tensorflow.org/datasets/groove',
  credit: 'Jon Gillick, Adam Roberts, Jesse Engel, Mark Gorman, Peter Bamman. Learning to Groove with Inverse Sequence Transformations. ICML 2019.',
  units: 'positions in sixteenths of a 4/4 bar; dt and sd in sixteenths (after removing the swing); velocities 0..1',
  families: {},
};

const report = [];
for (const [id, fam] of Object.entries(families)) {
  if (fam.bars < 40) continue;
  const swing = fam.oddOff[1] && fam.evenOff[1] ? fam.oddOff[0] / fam.oddOff[1] - fam.evenOff[0] / fam.evenOff[1] : 0;
  // the pocket: where the kit sits on the beats on average (the recording
  // has a constant lag against the click); only relative timing matters
  let cw = 0;
  let cs = 0;
  for (const r of ['kick', 'snare', 'hat']) {
    for (const i of [0, 4, 8, 12]) {
      cw += fam.roles[r].hits[i];
      cs += fam.roles[r].off[i];
    }
  }
  const centre = cw ? cs / cw : 0;
  const roles = {};
  for (const r of ROLES) {
    const st = fam.roles[r];
    const total = st.hits.reduce((a, b) => a + b, 0);
    if (total < 20 || r.startsWith('tom')) continue;
    const p = [];
    const dt = [];
    const sd = [];
    const v = [];
    const vsd = [];
    for (let i = 0; i < 16; i++) {
      const n = st.hits[i];
      p.push(r3(n / fam.bars));
      if (n >= 3) {
        const mean = st.off[i] / n;
        const residual = mean - centre - (i % 2 ? Math.max(0, swing) : 0);
        dt.push(r3(residual));
        sd.push(r3(Math.sqrt(Math.max(0, st.off2[i] / n - mean * mean))));
        const vm = st.vel[i] / n;
        v.push(r2(vm));
        vsd.push(r2(Math.sqrt(Math.max(0, st.vel2[i] / n - vm * vm))));
      } else {
        dt.push(0);
        sd.push(0);
        v.push(0);
        vsd.push(0);
      }
    }
    roles[r] = { p, dt, sd, v, vsd };
  }
  const patterns = [...fam.patterns.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 40)
    .filter(([, e]) => e.n >= 2)
    .map(([, e]) => {
      const best = [...e.variants.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const [k, s, h] = best.split('|');
      return { n: e.n, k, s, h };
    });
  // keep a spread of fills: short ones (last beat or two) and full bars
  const fills = fam.fills
    .map((f) => ({ f, start: f[0][1] }))
    .sort((a, b) => b.start - a.start || a.f.length - b.f.length)
    .filter((_, i, arr) => arr.length <= 32 || i % Math.ceil(arr.length / 32) === 0)
    .slice(0, 32)
    .map((x) => x.f);
  const bpms = fam.bpms.sort((a, b) => a - b);
  out.families[id] = {
    bars: fam.bars,
    minutes: r2(fam.seconds / 60),
    bpm: [bpms[Math.floor(bpms.length * 0.1)], bpms[Math.floor(bpms.length * 0.9)]],
    swing: r3(Math.max(0, swing)),
    pocket: r3(centre),
    roles,
    patterns,
    fills,
  };
  const ms = (role) => {
    const st = roles[role];
    if (!st) return '-';
    const bpm = (bpms[0] + bpms[bpms.length - 1]) / 2;
    const stepMs = 60000 / bpm / 4;
    let w = 0;
    let s = 0;
    st.sd.forEach((x, i) => {
      w += st.p[i];
      s += x * st.p[i];
    });
    return `${Math.round((s / Math.max(1e-9, w)) * stepMs)} ms`;
  };
  report.push(`${id.padEnd(8)} ${String(fam.bars).padStart(5)} mesures  ${String(r2(fam.seconds / 60)).padStart(6)} min  swing ${(50 + 50 * Math.max(0, swing)).toFixed(1)} %  écart kick ${ms('kick')}, snare ${ms('snare')}, hat ${ms('hat')}  ${patterns.length} grooves, ${fills.length} fills`);
}

writeFileSync(OUT, JSON.stringify(out));
console.log(`${files} fichiers lus (${skipped} ignorés : autre mesure ou style non utilisé)`);
console.log(report.join('\n'));
console.log(`→ ${OUT} (${(JSON.stringify(out).length / 1024).toFixed(1)} Ko)`);
