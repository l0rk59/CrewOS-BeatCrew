// SoundFont banks (.sf2, and .sf3 whose samples are Ogg Vorbis): the standard
// format of sampled instruments. This is what makes other music software weigh
// gigabytes: recordings of real pianos, orchestras, guitars, at several
// strengths, note by note. BeatCrew makes its own sounds and stays small; the
// user can add any bank (General MIDI banks hold 128 instruments).
//
// The parser reads the presets, the instruments and their zones (key and
// velocity ranges, root key, tuning, loop, volume envelope, attenuation, pan).
// Sample data stays in the file and is decoded only for the notes played.

export interface SfZone {
  lo: number;
  hi: number;
  velLo: number;
  velHi: number;
  /** index of the sample header */
  sample: number;
  /** MIDI key at which the sample plays at its own pitch */
  root: number;
  /** cents added to the pitch */
  tune: number;
  loop: boolean;
  /** frames inside the sample (after the generators' offsets); end -1: the decoded sample's end */
  start: number;
  end: number;
  loopStart: number;
  loopEnd: number;
  /** volume envelope, seconds and level */
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  /** dB of attenuation */
  attenuation: number;
  /** -1 (left) .. 1 (right) */
  pan: number;
  /* --- zones SFZ (voir src/audio/sfz.ts), absents en SF2/SF3 --- */
  /** gain signé en dB (opcode volume SFZ + calibration), ajouté au niveau */
  gainDb?: number;
  /** amp_veltrack 0..1 : force de la courbe de vélocité */
  velTrack?: number;
  /** loop_mode=one_shot : la note va au bout du sample */
  oneShot?: boolean;
  /** loop_mode=loop_sustain : boucle pendant la tenue seulement */
  loopSustain?: boolean;
  /** plafond de release en secondes (SFZ : 30, pas le clamp SF2 de 6) */
  releaseCap?: number;
  /** trigger SFZ ; seul 'attack' est joué par la sélection */
  trigger?: string;
  /** touche de keyswitch (sw_last), articulation par défaut seule jouée */
  keyswitch?: number | null;
  /** sw_default déclaré par le pack : gagne sur la première articulation */
  keyswitchDefault?: number | null;
  seqLength?: number;
  seqPosition?: number;
  loRand?: number;
  hiRand?: number;
  /** groupe SFZ (cible de off_by) */
  group?: number;
  /** groupe qui étouffe cette zone quand il sonne (choke SFZ) */
  offBy?: number;
  offMode?: 'fast' | 'normal';
  /** chemin du sample dans le pack SFZ (diagnostic/sélection) */
  samplePath?: string;
  /** pitch_keytrack en % (100 = chromatique normal) */
  keytrack?: number;
}

export interface SfPreset {
  name: string;
  bank: number;
  /** General MIDI program (0-127) */
  program: number;
  zones: SfZone[];
  /** preset SFZ : chemin du .sfz dans le pack (discriminant BankRef.preset) */
  path?: string;
  kind?: 'sfz';
}

export interface SfSample {
  name: string;
  /** SF2: frames in the sample pool; SF3: bytes of the Ogg stream in the pool */
  start: number;
  end: number;
  /** SF2: absolute frames; SF3: frames from the sample's start */
  loopStart: number;
  loopEnd: number;
  sampleRate: number;
  root: number;
  correction: number;
  type: number;
}

export interface SoundFont {
  name: string;
  copyright: string;
  comment: string;
  presets: SfPreset[];
  samples: SfSample[];
  /** the samples are compressed (SF3, Ogg Vorbis) */
  compressed: boolean;
  /** the file and where its sample pool starts */
  bytes: ArrayBuffer;
  pool: number;
  poolBytes: number;
}

function text(v: DataView, at: number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = v.getUint8(at + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

interface Chunk {
  id: string;
  at: number;
  size: number;
}

/**
 * Import quotas. A General MIDI bank is ~128 presets and a few thousand
 * zones; large orchestral banks reach a few hundred presets and tens of
 * thousands of zones. The caps sit far above that, but bound the work a
 * crafted bank can demand: zones are the product of preset zones and
 * instrument zones, so a ~1 MB file could otherwise ask for billions of
 * iterations and freeze the app.
 */
const MAX_PRESETS = 8192;
const MAX_INSTRUMENTS = 8192;
const MAX_SAMPLES = 100000;
const MAX_BAGS = 262144;
const MAX_GENERATORS = 1048576;
const MAX_ZONES = 262144;
const MAX_ZONE_WORK = 1048576; // preset-zone x instrument-zone iterations
const MAX_SAMPLE_FRAMES = 64000000; // one decoded sample, ~24 min mono at 44.1 kHz

function corrupt(detail: string): Error {
  return new Error(`banque SoundFont corrompue ou trop complexe (${detail})`);
}

/** The sub-chunks of a RIFF list, each checked against the list's bounds. */
function chunks(v: DataView, from: number, to: number): Chunk[] {
  const out: Chunk[] = [];
  let p = from;
  while (p + 8 <= to) {
    if (out.length >= 4096) throw corrupt('trop de blocs');
    const id = text(v, p, 4);
    const size = v.getUint32(p + 4, true);
    if (size > to - (p + 8)) throw corrupt(`bloc « ${id} » tronqué`);
    out.push({ id, at: p + 8, size });
    p += 8 + size + (size & 1);
  }
  return out;
}

type Gens = Map<number, number>;

interface RawZone {
  gens: Gens;
}

const G = {
  startOffset: 0,
  endOffset: 1,
  startLoopOffset: 2,
  endLoopOffset: 3,
  startCoarse: 4,
  endCoarse: 12,
  pan: 17,
  attack: 34,
  hold: 35,
  decay: 36,
  sustain: 37,
  release: 38,
  instrument: 41,
  keyRange: 43,
  velRange: 44,
  startLoopCoarse: 45,
  attenuation: 48,
  endLoopCoarse: 50,
  coarseTune: 51,
  fineTune: 52,
  sampleId: 53,
  sampleModes: 54,
  rootKey: 58,
} as const;

/** Generators whose preset value is added to the instrument's. */
const ADDITIVE = [G.pan, G.attack, G.hold, G.decay, G.sustain, G.release, G.attenuation, G.coarseTune, G.fineTune];

function zonesOf(v: DataView, bags: Chunk, gens: Chunk, from: number, to: number): RawZone[] {
  const bagCount = Math.floor(bags.size / 4);
  const genCount = Math.floor(gens.size / 4);
  if (from < 0 || from >= bagCount || to >= bagCount) throw corrupt('zones hors limites');
  if (to <= from) return [];
  const out: RawZone[] = [];
  for (let b = from; b < to; b++) {
    const g0 = v.getUint16(bags.at + b * 4, true);
    const g1 = v.getUint16(bags.at + (b + 1) * 4, true);
    if (g0 > genCount || g1 > genCount) throw corrupt('générateurs hors limites');
    const map: Gens = new Map();
    for (let g = g0; g < g1; g++) {
      const at = gens.at + g * 4;
      const op = v.getUint16(at, true);
      // ranges are two bytes (lo, hi); the rest are signed 16-bit amounts
      const amount = op === G.keyRange || op === G.velRange ? v.getUint8(at + 2) | (v.getUint8(at + 3) << 8) : v.getInt16(at + 2, true);
      map.set(op, amount);
    }
    out.push({ gens: map });
  }
  return out;
}

const range = (g: Gens, op: number, dflt: [number, number]): [number, number] => {
  const x = g.get(op);
  return x === undefined ? dflt : [x & 0xff, (x >> 8) & 0xff];
};
const seconds = (tc: number) => Math.pow(2, tc / 1200);

export function parseSoundFont(bytes: ArrayBuffer): SoundFont {
  const v = new DataView(bytes);
  if (bytes.byteLength < 12 || text(v, 0, 4) !== 'RIFF' || text(v, 8, 4) !== 'sfbk') {
    throw new Error('ce fichier n’est pas une banque SoundFont (.sf2 ou .sf3)');
  }
  const top = chunks(v, 12, Math.min(bytes.byteLength, 8 + v.getUint32(4, true)));
  const list = (name: string) => {
    const c = top.find((x) => x.id === 'LIST' && text(v, x.at, 4) === name);
    return c ? chunks(v, c.at + 4, c.at + c.size) : [];
  };
  const info = list('INFO');
  const sdta = list('sdta');
  const pdta = list('pdta');
  const get = (cs: Chunk[], id: string) => {
    const c = cs.find((x) => x.id === id);
    if (!c) throw new Error(`banque incomplète : il manque « ${id} »`);
    return c;
  };
  const infoText = (id: string) => {
    const c = info.find((x) => x.id === id);
    return c ? text(v, c.at, c.size) : '';
  };
  const smpl = get(sdta, 'smpl');
  const phdr = get(pdta, 'phdr');
  const pbag = get(pdta, 'pbag');
  const pgen = get(pdta, 'pgen');
  const inst = get(pdta, 'inst');
  const ibag = get(pdta, 'ibag');
  const igen = get(pdta, 'igen');
  const shdr = get(pdta, 'shdr');
  const version = info.find((x) => x.id === 'ifil');
  const major = version && version.size >= 2 ? v.getUint16(version.at, true) : 2;

  // record tables: whole records plus the terminal one, counts capped
  const records = (c: Chunk, size: number, max: number, what: string): number => {
    if (c.size % size !== 0 || c.size < size) throw corrupt(`${what} illisible`);
    const n = c.size / size - 1;
    if (n > max) throw corrupt(`trop de ${what}`);
    return n;
  };
  const nPre = records(phdr, 38, MAX_PRESETS, 'presets');
  const nInst = records(inst, 22, MAX_INSTRUMENTS, 'instruments');
  const nSamples = records(shdr, 46, MAX_SAMPLES, 'échantillons');
  for (const [c, max, what] of [[pbag, MAX_BAGS, 'zones'], [ibag, MAX_BAGS, 'zones'], [pgen, MAX_GENERATORS, 'générateurs'], [igen, MAX_GENERATORS, 'générateurs']] as const) {
    if (c.size % 4 !== 0 || c.size / 4 > max) throw corrupt(`trop de ${what}`);
  }

  const poolFrames = Math.floor(smpl.size / 2);
  const samples: SfSample[] = [];
  for (let i = 0; i < nSamples; i++) {
    const at = shdr.at + i * 46;
    const type = v.getUint16(at + 44, true);
    samples.push({
      name: text(v, at, 20),
      start: v.getUint32(at + 20, true),
      end: v.getUint32(at + 24, true),
      loopStart: v.getUint32(at + 28, true),
      loopEnd: v.getUint32(at + 32, true),
      sampleRate: v.getUint32(at + 36, true),
      root: v.getUint8(at + 40),
      correction: v.getInt8(at + 41),
      type,
    });
  }
  const compressed = major >= 3 || samples.some((s) => (s.type & 0x10) !== 0);
  // offsets are clamped into the pool: one bad header silences its own
  // sample instead of rejecting the whole bank, and nothing reads outside
  for (const s of samples) {
    const limit = compressed ? smpl.size : poolFrames;
    s.start = Math.min(s.start, limit);
    s.end = Math.max(s.start, Math.min(s.end, limit));
    if (compressed) {
      s.loopEnd = Math.max(s.loopStart, s.loopEnd);
    } else {
      s.loopStart = Math.max(s.start, Math.min(s.loopStart, s.end));
      s.loopEnd = Math.max(s.loopStart, Math.min(s.loopEnd, s.end));
    }
    s.sampleRate = s.sampleRate >= 1000 && s.sampleRate <= 384000 ? s.sampleRate : 44100;
  }

  // instruments: their zones, a first zone without a sample being the global one
  const instruments: Array<{ global: Gens; zones: Gens[] }> = [];
  let instrumentZones = 0;
  for (let i = 0; i < nInst; i++) {
    const b0 = v.getUint16(inst.at + i * 22 + 20, true);
    const b1 = v.getUint16(inst.at + (i + 1) * 22 + 20, true);
    const zs = zonesOf(v, ibag, igen, b0, b1);
    let global: Gens = new Map();
    if (zs.length && !zs[0].gens.has(G.sampleId)) global = zs.shift()!.gens;
    const zones = zs.map((z) => z.gens).filter((g) => g.has(G.sampleId));
    instrumentZones += zones.length;
    if (instrumentZones > MAX_ZONES) throw corrupt('trop de zones');
    instruments.push({ global, zones });
  }

  const presets: SfPreset[] = [];
  let totalZones = 0;
  let work = 0;
  for (let i = 0; i < nPre; i++) {
    const at = phdr.at + i * 38;
    const b0 = v.getUint16(at + 24, true);
    const b1 = v.getUint16(at + 38 + 24, true);
    const pzs = zonesOf(v, pbag, pgen, b0, b1);
    let pglobal: Gens = new Map();
    if (pzs.length && !pzs[0].gens.has(G.instrument)) pglobal = pzs.shift()!.gens;
    const zones: SfZone[] = [];
    for (const pz of pzs) {
      const ins = instruments[pz.gens.get(G.instrument) ?? -1];
      if (!ins) continue;
      const pg = (op: number) => pz.gens.get(op) ?? pglobal.get(op) ?? 0;
      const [pkLo, pkHi] = range(pz.gens.has(G.keyRange) ? pz.gens : pglobal, G.keyRange, [0, 127]);
      const [pvLo, pvHi] = range(pz.gens.has(G.velRange) ? pz.gens : pglobal, G.velRange, [0, 127]);
      for (const iz of ins.zones) {
        if (++work > MAX_ZONE_WORK) throw corrupt('trop de zones');
        const g = (op: number, dflt = 0) => iz.get(op) ?? ins.global.get(op) ?? dflt;
        const sum = (op: number, dflt = 0) => g(op, dflt) + (ADDITIVE.includes(op as (typeof ADDITIVE)[number]) ? pg(op) : 0);
        const s = samples[g(G.sampleId, -1)];
        if (!s) continue;
        const [kLo, kHi] = range(iz.has(G.keyRange) ? iz : ins.global, G.keyRange, [0, 127]);
        const [vLo, vHi] = range(iz.has(G.velRange) ? iz : ins.global, G.velRange, [0, 127]);
        const lo = Math.max(kLo, pkLo);
        const hi = Math.min(kHi, pkHi);
        const velLo = Math.max(vLo, pvLo);
        const velHi = Math.min(vHi, pvHi);
        if (lo > hi || velLo > velHi) continue;
        if (++totalZones > MAX_ZONES) throw corrupt('trop de zones');
        const offset = (fine: number, coarse: number) => g(fine) + g(coarse) * 32768;
        // SF2 loops are absolute in the pool, SF3 loops are relative to the sample
        const base = compressed ? 0 : s.start;
        const length = compressed ? 0 : s.end - s.start;
        const rootKey = g(G.rootKey, -1);
        const clampFrame = (x: number) => (compressed ? Math.max(0, x) : Math.max(0, Math.min(length, x)));
        const loopStart = clampFrame(s.loopStart - base + offset(G.startLoopOffset, G.startLoopCoarse));
        const loopEnd = Math.max(loopStart, clampFrame(s.loopEnd - base + offset(G.endLoopOffset, G.endLoopCoarse)));
        const env = (op: number) => Math.min(30, seconds(Math.max(-12000, Math.min(8000, sum(op, -12000)))));
        zones.push({
          lo,
          hi,
          velLo,
          velHi,
          sample: g(G.sampleId),
          root: rootKey >= 0 && rootKey <= 127 ? rootKey : s.root <= 127 ? s.root : 60,
          tune: Math.max(-4800, Math.min(4800, sum(G.coarseTune) * 100 + sum(G.fineTune) + s.correction)),
          loop: (g(G.sampleModes) & 1) === 1 && loopEnd > loopStart,
          start: clampFrame(offset(G.startOffset, G.startCoarse)),
          // an SF3 sample's length is known once decoded: -1 means "to its end"
          end: compressed ? -1 : clampFrame(length + offset(G.endOffset, G.endCoarse)),
          loopStart,
          loopEnd,
          attack: env(G.attack),
          hold: env(G.hold),
          decay: env(G.decay),
          sustain: Math.pow(10, -Math.max(0, Math.min(1440, sum(G.sustain))) / 200),
          release: Math.min(8, env(G.release)),
          attenuation: Math.max(0, Math.min(1440, sum(G.attenuation))) / 10,
          pan: Math.max(-1, Math.min(1, sum(G.pan) / 500)),
        });
      }
    }
    presets.push({ name: text(v, at, 20), program: v.getUint16(at + 20, true), bank: v.getUint16(at + 22, true), zones });
  }
  presets.sort((a, b) => a.bank - b.bank || a.program - b.program);
  return {
    name: infoText('INAM') || 'Banque sans nom',
    copyright: infoText('ICOP'),
    comment: infoText('ICMT'),
    presets,
    samples,
    compressed,
    bytes,
    pool: smpl.at,
    poolBytes: smpl.size,
  };
}

/** The zones that sound for this key and velocity (several for layers and stereo pairs). */
export function zonesFor(preset: SfPreset, pitch: number, vel127: number): SfZone[] {
  const key = Math.round(pitch);
  // SFZ : trigger=release/first/legato ne sonnent pas à l'attaque, et une
  // seule articulation keyswitch (la première déclarée) joue par défaut —
  // sinon toutes les articulations se superposeraient en chorus.
  let pool = preset.zones.filter((z) => !z.trigger || z.trigger === 'attack');
  const keyswitches = pool.filter((z) => z.keyswitch != null);
  if (keyswitches.length) {
    // sw_default du pack d'abord (Salamander : accordage naturel), sinon
    // première articulation déclarée — jamais toutes en chorus
    const declared = pool.find((z) => z.keyswitchDefault != null)?.keyswitchDefault;
    const dflt = declared != null && keyswitches.some((z) => z.keyswitch === declared)
      ? declared
      : keyswitches[0].keyswitch;
    pool = pool.filter((z) => z.keyswitch == null || z.keyswitch === dflt);
  }
  const exact = pool.filter((z) => key >= z.lo && key <= z.hi && vel127 >= z.velLo && vel127 <= z.velHi);
  if (exact.length) return exact;
  // outside every range: the zone with the nearest key, so a note never stays silent
  let best: SfZone | null = null;
  let dist = Infinity;
  for (const z of pool) {
    const d = key < z.lo ? z.lo - key : key > z.hi ? key - z.hi : 0;
    if (d < dist) {
      dist = d;
      best = z;
    }
  }
  return best ? [best] : [];
}

/** Playback rate of a zone for a key. */
export function zoneRate(z: SfZone, pitch: number): number {
  const semis = (pitch - z.root) * ((z.keytrack ?? 100) / 100) + z.tune / 100;
  return Math.pow(2, semis / 12);
}

/**
 * The audio of one sample as floats. SF2 samples are read from the pool;
 * SF3 samples are Ogg Vorbis, decoded by `decode` (the platform's decoder).
 */
export async function sampleAudio(sf: SoundFont, index: number, decode?: (ogg: ArrayBuffer) => Promise<{ data: Float32Array; sampleRate: number }>): Promise<{ data: Float32Array; sampleRate: number }> {
  const s = sf.samples[index];
  if (!s) throw new Error('échantillon absent de la banque');
  if (sf.compressed) {
    if (!decode) throw new Error('cette banque SF3 demande un décodeur Ogg Vorbis');
    const from = Math.max(0, Math.min(sf.bytes.byteLength, sf.pool + s.start));
    const to = Math.max(from, Math.min(sf.bytes.byteLength, sf.pool + s.end));
    const out = await decode(sf.bytes.slice(from, to));
    if (out.data.length > MAX_SAMPLE_FRAMES) throw new Error('échantillon trop long dans cette banque');
    return out;
  }
  const frames = Math.max(0, Math.min(s.end, Math.floor(sf.poolBytes / 2)) - s.start);
  if (frames > MAX_SAMPLE_FRAMES) throw new Error('échantillon trop long dans cette banque');
  const data = new Float32Array(frames);
  const at = sf.pool + s.start * 2;
  if (at % 2 === 0) {
    const pcm = new Int16Array(sf.bytes, at, frames);
    for (let i = 0; i < frames; i++) data[i] = pcm[i] / 32768;
  } else {
    const v = new DataView(sf.bytes);
    for (let i = 0; i < frames; i++) data[i] = v.getInt16(at + i * 2, true) / 32768;
  }
  return { data, sampleRate: s.sampleRate };
}

/** The General MIDI program that plays each of BeatCrew's instruments. */
export const GM_PROGRAM: Record<string, number> = {
  piano: 0,
  epiano: 4,
  wurli: 5,
  harpsichord: 6,
  clav: 7,
  celesta: 8,
  bells: 9,
  musicbox: 10,
  vibraphone: 11,
  marimba: 12,
  organ: 19,
  jazzorgan: 17,
  houseorgan: 18,
  accordion: 21,
  harmonica: 22,
  nylon: 24,
  guitar: 25,
  eguitar: 27,
  violin: 40,
  viola: 41,
  cello: 42,
  pizzicato: 45,
  harp: 46,
  strings: 48,
  choir: 52,
  choiroo: 53,
  brass: 56,
  trombone: 57,
  tuba: 58,
  horns: 60,
  sax: 65,
  oboe: 69,
  clarinet: 71,
  flute: 73,
  whistle: 78,
  squarelead: 80,
  lead: 81,
  sawlead: 81,
  pad: 89,
  glasspad: 92,
  darkpad: 95,
  koto: 107,
  kalimba: 108,
  steelpan: 114,
  // banque monde vague 4 -> programmes GM approchés si banque importée
  oud: 105, qanun: 107, sitar: 104, tanpura: 104, kora: 108, ngoni: 107,
  guzheng: 107, balafon: 12, mbira: 108, saron: 112, gender: 112, gong: 14,
  handpan: 114, xylophone: 13, glockenspiel: 9, tubular: 14,
  organfull: 19, choirmorph: 52, stringmachine: 50, fmkeys: 4,
};
