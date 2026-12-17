// Calibration automatique de niveau des instruments SFZ enregistrés.
//
// Avant (v3) : un offset fixe de -2 dB pour toutes les banques SFZ,
// « à recalibrer à l'oreille ». Un pack calme restait enterré, un pack
// chaud écrasait le mix, et les agents ne pouvaient pas le savoir.
//
// Maintenant : à l'installation, on MESURE les samples réellement
// installés (sous-ensemble représentatif des zones forte, réparti sur
// la tessiture), on calcule le gain qui amène l'instrument au niveau
// de référence du chemin SoundFont (SF3) à vélocité 100/127, borné,
// avec garde-crête. Le résultat est stocké dans le manifeste du pack
// et appliqué au chargement (loadSfzBank) : le rendu et l'export
// jouent le niveau calibré, pas un niveau deviné.
//
// Les FLAC/Ogg sont mesurés après décodage plateforme quand il est
// disponible (piano Salamander). Ce qui n'est pas mesurable (sample
// absent, illisible, pas de décodeur) n'est pas prétendu calibré :
// calibration = null, l'offset générique
// -2 dB historique reste, et le rapport du pack compte les presets
// non mesurés. Un verrou manuel (manualGainDb) prime toujours sur
// l'automatique et survit aux réinstallations.

/** Niveau RMS actif cible à vélocité 100/127, sortie de playZone. */
export const CALIBRATION_TARGETS_DB = {
  /** mélodique/harmonie : aligné sur un preset SF3 typique */
  melodic: -21,
  /** basse : un peu plus de poids, les agents mixent ensuite */
  bass: -20,
  /** kit/percussions : transitoires, la garde-crête domine souvent */
  kit: -19,
} as const;

/** Bornes du delta appliqué par-dessus l'offset générique -2 dB. */
export const CALIBRATION_DELTA_MIN_DB = -16;
export const CALIBRATION_DELTA_MAX_DB = 14;
/** Crête maximale visée en sortie à vélocité 100 (marge polyphonie). */
export const CALIBRATION_PEAK_CEILING_DB = -2.5;
/** Vélocité de référence de la calibration (forte, pas le maximum). */
export const CALIBRATION_REF_VEL = 100;

export interface WavLevel {
  /** RMS « actif » en dBFS : niveau du corps du son, pas du silence */
  levelDb: number;
  /** crête en dBFS */
  peakDb: number;
  frames: number;
  channels: number;
  sampleRate: number;
}

export interface PresetCalibration {
  /** delta en dB ajouté au gainDb des zones (par-dessus le -2 générique) */
  deltaDb: number;
  /** RMS actif mesuré médian des zones forte, avant opcode volume */
  levelDb: number;
  /** crête mesurée maximale des zones forte, avant opcode volume */
  peakDb: number;
  /** niveau RMS actif visé en sortie à vélocité de référence */
  targetDb: number;
  zonesMeasured: number;
  zonesTotal: number;
  /** true si une borne (delta ou crête) a limité la correction */
  bounded: boolean;
}

const MAX_SCAN_FRAMES = 262_144;

function db(x: number): number {
  return 20 * Math.log10(Math.max(x, 1e-9));
}

/**
 * Mesure le niveau d'un WAV (PCM 8/16/24/32, float 32/64, extensible)
 * sans le décoder entièrement en mémoire : balayage stridé borné.
 * `startFrame`/`endFrame` respectent offset/end de la zone SFZ.
 * Rend null si le fichier n'est pas un WAV lisible ou est silencieux.
 */
export function measureWavLevel(
  bytes: Uint8Array,
  opts: { startFrame?: number; endFrame?: number } = {},
): WavLevel | null {
  if (bytes.byteLength < 44) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') return null;
  let fmt = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOff = -1;
  let dataLen = 0;
  let o = 12;
  while (o + 8 <= bytes.byteLength) {
    const id = str(o, 4);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'data') {
      dataOff = body;
      // en-tête tronqué (lecture partielle de tête de fichier) : on
      // mesure ce qui est là, c'est le but de la lecture bornée
      dataLen = Math.min(size === 0xffffffff ? bytes.byteLength - body : size, bytes.byteLength - body);
      break;
    }
    if (size > bytes.byteLength - body) return null;
    if (id === 'fmt ' && size >= 16) {
      fmt = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
      if (fmt === 0xfffe && size >= 40) fmt = v.getUint16(body + 24, true);
    }
    o = body + size + (size & 1);
  }
  if (dataOff < 0 || channels < 1 || channels > 8 || sampleRate < 1000 || sampleRate > 384_000) return null;
  const pcm = fmt === 1 && (bits === 8 || bits === 16 || bits === 24 || bits === 32);
  const float = fmt === 3 && (bits === 32 || bits === 64);
  if (!pcm && !float) return null;
  const bps = bits / 8;
  const frameBytes = bps * channels;
  const totalFrames = Math.floor(dataLen / frameBytes);
  const from = Math.max(0, Math.min(totalFrames, Math.floor(opts.startFrame ?? 0)));
  const to = opts.endFrame && opts.endFrame > from
    ? Math.min(totalFrames, Math.floor(opts.endFrame))
    : totalFrames;
  const frames = to - from;
  if (frames < 64) return null;

  const readSample = (p: number): number => {
    let x = 0;
    if (fmt === 3 && bits === 32) x = v.getFloat32(p, true);
    else if (fmt === 3 && bits === 64) x = v.getFloat64(p, true);
    else if (bits === 16) x = v.getInt16(p, true) / 32768;
    else if (bits === 24) {
      let s = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
      if (s & 0x800000) s |= ~0xffffff;
      x = s / 8388608;
    } else if (bits === 32) x = v.getInt32(p, true) / 2147483648;
    else if (bits === 8) x = (bytes[p] - 128) / 128;
    return Number.isFinite(x) ? x : 0;
  };

  // Blocs de ~2048 frames : le niveau « actif » est le RMS des 15 %
  // de blocs les plus forts (le corps d'attaque du son). Un piano ou
  // une kalimba qui décroissent sur plusieurs secondes, une corde
  // qui tient et un coup de batterie donnent ainsi un niveau
  // comparable, là où un RMS global punirait les longues relâches
  // et un RMS de crête surestimerait les transitoires. Mesuré sur
  // VCSL Kalimba (CC0) : corps -36,5 dBFS, crête -7,9 dBFS — c'est
  // la garde-crête, pas la cible RMS, qui borne alors le gain.
  const stride = Math.max(1, Math.floor(frames / MAX_SCAN_FRAMES));
  const blockFrames = 2048;
  const blockRms: number[] = [];
  let peak = 0;
  let blockSum = 0;
  let blockCount = 0;
  for (let f = from; f < to; f += stride) {
    const base = dataOff + f * frameBytes;
    for (let c = 0; c < channels; c++) {
      const x = readSample(base + c * bps);
      const ax = Math.abs(x);
      if (ax > peak) peak = ax;
      blockSum += x * x;
      blockCount++;
    }
    if (blockCount >= blockFrames * channels) {
      blockRms.push(Math.sqrt(blockSum / blockCount));
      blockSum = 0;
      blockCount = 0;
    }
  }
  if (blockCount > 0) blockRms.push(Math.sqrt(blockSum / blockCount));
  // silence ou dither seul (crête < -70 dBFS) : non mesurable,
  // jamais un gain énorme calculé sur du bruit de quantification
  if (!blockRms.length || peak <= Math.pow(10, -70 / 20)) return null;
  const sorted = [...blockRms].sort((a, b) => a - b);
  const top = sorted.slice(Math.floor(sorted.length * 0.85));
  const active = Math.sqrt(top.reduce((a, x) => a + x * x, 0) / top.length);
  if (active <= 0) return null;
  return {
    levelDb: Math.round(db(active) * 10) / 10,
    peakDb: Math.round(db(peak) * 10) / 10,
    frames,
    channels,
    sampleRate,
  };
}

/**
 * Même mesure que measureWavLevel, sur des échantillons déjà décodés
 * (FLAC/Ogg via decodeAudioData à l'installation : le piano Salamander
 * est en FLAC, sans ça il resterait au niveau générique deviné).
 * Pur et testé ; rend null si silencieux.
 */
export function measureSamplesLevel(
  channels: Float32Array[],
  sampleRate: number,
): WavLevel | null {
  const frames = channels[0]?.length ?? 0;
  if (!channels.length || frames < 64 || sampleRate < 1000) return null;
  const stride = Math.max(1, Math.floor(frames / MAX_SCAN_FRAMES));
  const blockFrames = 2048;
  const blockRms: number[] = [];
  let peak = 0;
  let blockSum = 0;
  let blockCount = 0;
  for (let f = 0; f < frames; f += stride) {
    for (const ch of channels) {
      const x = Number.isFinite(ch[f]) ? ch[f] : 0;
      const ax = Math.abs(x);
      if (ax > peak) peak = ax;
      blockSum += x * x;
      blockCount++;
    }
    if (blockCount >= blockFrames * channels.length) {
      blockRms.push(Math.sqrt(blockSum / blockCount));
      blockSum = 0;
      blockCount = 0;
    }
  }
  if (blockCount > 0) blockRms.push(Math.sqrt(blockSum / blockCount));
  if (!blockRms.length || peak <= Math.pow(10, -70 / 20)) return null;
  const sorted = [...blockRms].sort((a, b) => a - b);
  const top = sorted.slice(Math.floor(sorted.length * 0.85));
  const active = Math.sqrt(top.reduce((a, x) => a + x * x, 0) / top.length);
  if (active <= 0) return null;
  return {
    levelDb: Math.round(db(active) * 10) / 10,
    peakDb: Math.round(db(peak) * 10) / 10,
    frames,
    channels: channels.length,
    sampleRate,
  };
}

export interface ZoneMeasurement {
  level: WavLevel;
  /** opcode volume SFZ de la zone (gainDb - offset générique) */
  volumeDb: number;
  /** amp_veltrack 0..1 de la zone */
  velTrack: number;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Facteur de niveau de playZone à la vélocité de référence, en dB :
 * 0,7 global × courbe amp_veltrack. C'est le même calcul que le
 * moteur (src/audio/engine/voices.ts) — si l'un change, l'autre doit
 * suivre, sinon la calibration vise à côté.
 */
export function referenceFactorDb(velTrack: number): number {
  const vel = CALIBRATION_REF_VEL / 127;
  const curve = Math.pow(Math.max(0.001, Math.min(1, vel)), 1.5 * Math.max(0, Math.min(1, velTrack)));
  return db(0.7 * curve);
}

/**
 * Delta de calibration d'un preset, depuis les mesures de ses zones
 * forte. Un seul delta par instrument : les écarts relatifs entre
 * couches de vélocité et notes (le jeu du musicien, la normalisation
 * par région du pack) sont préservés, seul le niveau global est
 * aligné. Borné, garde-crête, arrondi au dixième de dB.
 */
export function calibrateFromMeasurements(
  measurements: ZoneMeasurement[],
  targetDb: number,
  zonesTotal: number,
  genericOffsetDb: number,
): PresetCalibration | null {
  if (!measurements.length) return null;
  // niveau effectif médian : sample mesuré + opcode volume du pack
  const effective = measurements.map((m) => m.level.levelDb + m.volumeDb);
  const levelDb = median(measurements.map((m) => m.level.levelDb));
  const peakDb = Math.max(...measurements.map((m) => m.level.peakDb));
  const peakEffective = Math.max(...measurements.map((m) => m.level.peakDb + m.volumeDb));
  const velTrack = median(measurements.map((m) => m.velTrack));
  const factorDb = referenceFactorDb(velTrack);
  // sortie visée = effectif + offset générique + delta + facteur
  let delta = targetDb - median(effective) - genericOffsetDb - factorDb;
  let bounded = false;
  // garde-crête : la crête forte ne doit pas dépasser le plafond
  const peakDeltaMax = CALIBRATION_PEAK_CEILING_DB - peakEffective - genericOffsetDb - factorDb;
  if (delta > peakDeltaMax) {
    delta = peakDeltaMax;
    bounded = true;
  }
  if (delta < CALIBRATION_DELTA_MIN_DB) {
    delta = CALIBRATION_DELTA_MIN_DB;
    bounded = true;
  }
  if (delta > CALIBRATION_DELTA_MAX_DB) {
    delta = CALIBRATION_DELTA_MAX_DB;
    bounded = true;
  }
  return {
    deltaDb: Math.round(delta * 10) / 10,
    levelDb: Math.round(levelDb * 10) / 10,
    peakDb: Math.round(peakDb * 10) / 10,
    targetDb,
    zonesMeasured: measurements.length,
    zonesTotal,
    bounded,
  };
}
