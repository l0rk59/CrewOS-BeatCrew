// The sound designer: drum kits made for the style and mood, instrument
// choice, small variations so two beats never sound exactly alike.

import type { DrumModel, DrumSound, DrumType, KeySignature, SynthPatch, Track, TrackRole } from '../../core/types';
import { mod, scalePitchClasses } from '../../core/theory';
import { Rng } from '../../core/random';
import { SYNTH_PRESETS, applyMacros, drumSound } from '../../core/presets';
import { makeBassTrack, makeDrumTrack, makeSamplerTrack, makeSynthTrack } from '../../core/project';
import { renderDrum } from '../../audio/dsp/drums';
import type { SampleStore } from '../../audio/samples';
import { GM_PROGRAM } from '../../audio/soundfont';
import { GM_DRUMS } from '../../audio/midi';
import type { BankFinder } from '../types';
import type { GenreId, GenreProfile } from '../genres';
import { moodTags } from '../genres';

/**
 * The machines each style's kits come from, with their weights: a beat picks
 * one for its kit, and a drum or two may come from another (an analog kick
 * under an acoustic snare is a classic of hip-hop).
 */
const KIT_MACHINES: Record<GenreId, Array<[DrumModel, number]>> = {
  trap: [['hard', 3], ['analog', 3], ['digital', 1], ['classic', 1]],
  drill: [['hard', 3], ['analog', 2], ['classic', 1]],
  boombap: [['dusty', 4], ['acoustic', 3], ['classic', 1]],
  lofi: [['dusty', 5], ['acoustic', 2], ['classic', 1]],
  rnb: [['analog', 3], ['acoustic', 2], ['digital', 1], ['classic', 1]],
  afrobeats: [['acoustic', 3], ['digital', 2], ['classic', 1]],
  amapiano: [['digital', 3], ['acoustic', 2], ['classic', 1]],
  afrotrap: [['hard', 2], ['acoustic', 2], ['analog', 1]],
  reggaeton: [['analog', 2], ['digital', 2], ['hard', 1]],
  house: [['digital', 4], ['acoustic', 1], ['classic', 1]],
  ukg: [['digital', 3], ['acoustic', 1], ['dusty', 1]],
  dnb: [['acoustic', 3], ['dusty', 2], ['digital', 1]],
  jerseyclub: [['hard', 2], ['analog', 2], ['digital', 1]],
  phonk: [['analog', 3], ['dusty', 2], ['hard', 1]],
  rage: [['hard', 4], ['digital', 1]],
};

/** Hand percussion has one way of being made. */
const ACOUSTIC_ONLY = new Set<DrumType>([
  'bongo', 'tambourine', 'clave', 'triangle', 'shaker',
  'darbuka-dum', 'darbuka-tek', 'darbuka-ka', 'tabla-dayan', 'tabla-bayan',
  'djembe-bass', 'djembe-tone', 'djembe-slap', 'cajon-bass', 'cajon-slap',
  'palmas', 'timbale', 'agogo', 'guiro', 'shekere', 'riq', 'conga-slap', 'conga-muted',
]);

export function buildKit(genre: GenreProfile, mood: string, rng: Rng, opts: { toms?: boolean } = {}): Track[] {
  const tracks: Track[] = [];
  const machines = KIT_MACHINES[genre.id] ?? [['classic', 1]];
  const machine = rng.weighted(machines);
  for (const spec of genre.drums) {
    if (!rng.chance(spec.presence ?? 1)) continue;
    const s: DrumSound = { ...drumSound(spec.type), ...spec.sound };
    // the kit's machine, sometimes another one of the style's for this drum
    s.model = ACOUSTIC_ONLY.has(spec.type) ? 'acoustic' : machines.length > 1 && rng.chance(0.22) ? rng.weighted(machines.filter(([m]) => m !== machine)) : machine;
    // and each sound is new every time: pitch, length, colour, attack, grit
    s.seed = rng.int(1, 9999);
    s.decay = Math.max(0.3, s.decay * rng.float(0.78, 1.25));
    s.tone = Math.max(0, Math.min(1, s.tone + rng.float(-0.15, 0.15)));
    s.punch = Math.max(0, Math.min(1, s.punch + rng.float(-0.12, 0.12)));
    s.noise = Math.max(0, Math.min(1, s.noise + rng.float(-0.12, 0.12)));
    if (spec.role === 'kick' || spec.role === 'snare' || spec.type === 'conga' || spec.type === 'tom' || spec.type === 'bongo') s.tune += rng.float(-2.5, 2.5);
    switch (mood) {
      case 'sombre':
        s.tone = Math.max(0, s.tone - 0.1);
        s.decay *= 1.08;
        break;
      case 'agressif':
        s.drive = Math.min(1, s.drive + 0.2);
        s.punch = Math.min(1, s.punch + 0.1);
        break;
      case 'chill':
      case 'planant':
        s.tone = Math.max(0, s.tone - 0.12);
        s.punch = Math.max(0, s.punch - 0.12);
        break;
      case 'énergique':
        s.punch = Math.min(1, s.punch + 0.1);
        s.tone = Math.min(1, s.tone + 0.05);
        break;
    }
    s.tune = Math.round(s.tune * 10) / 10;
    s.decay = Math.round(s.decay * 100) / 100;
    s.tone = Math.round(s.tone * 100) / 100;
    s.punch = Math.round(s.punch * 100) / 100;
    s.noise = Math.round(s.noise * 100) / 100;
    const t = makeDrumTrack(spec.type, { name: spec.name, role: spec.role, sound: s });
    // macros famille posées par l'agent (verrouillables par Lorenzo)
    applyMacros(t, {
      brightness: s.tone, body: Math.min(1, s.decay / 2.2),
      attack: s.punch, buzz: s.noise,
    }, 'agent');
    tracks.push(t);
  }
  // real drummers' fills need toms
  if (opts.toms && !tracks.some((t) => t.drum?.type === 'tom')) {
    const s: DrumSound = { ...drumSound('tom'), seed: rng.int(1, 9999), decay: Math.round(rng.float(0.9, 1.2) * 100) / 100, tone: mood === 'sombre' ? 0.42 : 0.5, model: machine === 'dusty' || machine === 'acoustic' ? machine : 'acoustic' };
    tracks.push(makeDrumTrack('tom', { name: 'Toms', role: 'perc', sound: s }));
  }
  const hasClosed = tracks.some((t) => t.drum?.type === 'hat');
  const hasOpen = tracks.some((t) => t.drum?.type === 'openhat');
  for (const t of tracks) {
    t.chokeGroup = hasClosed && hasOpen && (t.drum?.type === 'hat' || t.drum?.type === 'openhat') ? 1 : undefined;
  }
  return tracks;
}

/** Base pitch (Hz) of the pitched drum voices, as synthesized at tune 0, per machine. */
const BASE_HZ: Partial<Record<DrumType, number>> = { kick: 52, kick808: 46, snare: 185, tom: 110, conga: 230, perc: 620, cowbell: 562, bongo: 420 };
const MODEL_HZ: Partial<Record<DrumModel, Partial<Record<DrumType, number>>>> = {
  analog: { kick: 49, kick808: 45, snare: 180, tom: 100, conga: 240, perc: 600, bongo: 380 },
  digital: { kick: 55, kick808: 47, snare: 190, tom: 115, conga: 250 },
  acoustic: { kick: 58, kick808: 50, snare: 195, tom: 105, conga: 230, perc: 520, cowbell: 540 },
  dusty: { kick: 58, kick808: 50, snare: 195, tom: 105, conga: 230, perc: 520, cowbell: 540 },
  hard: { kick: 50, kick808: 45, snare: 190, tom: 100, conga: 240, perc: 600 },
};

function baseHz(type: DrumType, model?: DrumModel): number | undefined {
  return (model && MODEL_HZ[model]?.[type]) ?? BASE_HZ[type];
}

function toneFactor(type: DrumType, tone: number, model?: DrumModel): number {
  const classic = !model || model === 'classic';
  if (type === 'kick' || type === 'kick808') return classic ? 0.92 + tone * 0.2 : 0.9 + tone * 0.2;
  if (type === 'snare') return classic ? 1 : model === 'acoustic' || model === 'dusty' ? 0.9 + tone * 0.2 : 0.9 + tone * 0.25;
  if (type === 'tom' || type === 'conga' || type === 'perc' || type === 'bongo') return classic ? 0.88 + tone * 0.3 : model === 'acoustic' || model === 'dusty' ? 0.9 + tone * 0.25 : 0.88 + tone * 0.3;
  return 1;
}

/**
 * Tunes the pitched drums to the key, as producers do: kick and 808 kick on
 * the root or the fifth, snare body, toms, congas and percussion on notes
 * of the scale. Returns how many sounds were tuned.
 */
export function tuneKit(tracks: Track[], key: KeySignature): number {
  const scale = scalePitchClasses(key);
  const rootFifth = [key.root, mod(key.root + 7, 12)];
  let tuned = 0;
  for (const t of tracks) {
    const d = t.drum;
    const base = d ? baseHz(d.type, d.model) : undefined;
    if (!d || !base) continue;
    const f = base * toneFactor(d.type, d.tone, d.model) * Math.pow(2, d.tune / 12);
    const midi = 69 + 12 * Math.log2(f / 440);
    const targets = d.type === 'kick' || d.type === 'kick808' || d.type === 'cowbell' ? rootFifth : scale;
    let best = midi;
    let dist = Infinity;
    for (let m = Math.floor(midi) - 7; m <= Math.ceil(midi) + 7; m++) {
      if (!targets.includes(mod(m, 12))) continue;
      if (Math.abs(m - midi) < dist) {
        dist = Math.abs(m - midi);
        best = m;
      }
    }
    d.tune = Math.round((d.tune + best - midi) * 100) / 100;
    tuned++;
  }
  return tuned;
}

/** Picks the preset whose tags fit the mood best (with some chance). */
export function pickPreset(presets: string[], mood: string, rng: Rng): string {
  const tags = moodTags(mood);
  return rng.weighted(
    presets.map((p, i) => {
      const info = SYNTH_PRESETS[p];
      const fit = info ? info.tags.filter((t) => tags.includes(t)).length : 0;
      return [p, 1 + fit * 1.5 + (i === 0 ? 0.5 : 0)] as const;
    }),
  );
}

/** Famille sonore d'un preset : masquage et diversité raisonnent dessus. */
export function presetFamily(preset: string): string {
  const info = SYNTH_PRESETS[preset];
  if (!info) return preset.startsWith('drum:') ? 'percussion' : 'synth';
  const model = info.patch.model;
  if (model) {
    if (['piano', 'epiano', 'wurli'].includes(model)) return 'clavier';
    if (['bell', 'celesta', 'musicbox', 'kalimba', 'marimba', 'vibraphone', 'steelpan',
      'balafon', 'mbira', 'saron', 'gender', 'gong', 'handpan', 'xylophone',
      'glockenspiel', 'tubular'].includes(model)) return 'lames';
    return 'cordes-pincees';
  }
  if (info.patch.timbre) return info.patch.timbre.startsWith('choir') ? 'choeur' : 'soutenu';
  return 'synth';
}

/** Force « jouet » d'un preset (lames aiguës) : 1 = boîte à musique. */
const TOY_PRESETS: Record<string, number> = {
  musicbox: 1, glockenspiel: 0.95, celesta: 0.85, bells: 0.8, xylophone: 0.8,
  kalimba: 0.65, marimba: 0.55, steelpan: 0.5, balafon: 0.45, mbira: 0.45,
  squarelead: 0.7, whistle: 0.5,
};

export interface PresetScore {
  preset: string;
  total: number;
  register: number;
  masking: number;
  diversity: number;
  taste: number;
  mood: number;
  reason: string;
}

/**
 * Choix d'instrument SCORÉ (vague 4) : registre confortable vs rôle,
 * masquage (même registre + même brillance que déjà choisi), diversité
 * de famille, goût appris, ambiance. Journalisé par la direction.
 */
export function scorePresetChoices(
  candidates: string[],
  opts: {
    role: TrackRole; mood: string; chosen?: string[];
    tasteWeights?: Record<string, number>;
    genreId?: GenreId;
  },
): PresetScore[] {
  // anti-cartoon : la mélodie chante dans le registre d'une voix adulte
  // (~62-79), pas dans les aigus de boîte à musique où vivaient cloches
  // et célesta (registres confortables 64-96 / 60-96)
  const darkMood = ['sombre', 'mélancolique', 'agressif'].includes(opts.mood);
  const target = opts.role === 'melody' || opts.role === 'arp' ? (darkMood ? 69 : 71)
    : opts.role === 'counter' ? 66 : opts.role === 'chords' || opts.role === 'pad' ? 60 : 64;
  const moodTagSet = moodTags(opts.mood);
  const chosen = (opts.chosen ?? []).filter((c) => SYNTH_PRESETS[c]);
  const brightnessOf = (preset: string) => {
    const info = SYNTH_PRESETS[preset];
    if (!info) return 0.5;
    const cut = info.patch.cutoff ?? 8000;
    return Math.max(0, Math.min(1,
      (Math.log2(Math.max(200, cut)) - Math.log2(200)) / (Math.log2(18000) - Math.log2(200))
      + (info.tags.includes('bright') ? 0.15 : 0) - (info.tags.includes('dark') ? 0.15 : 0)));
  };
  return candidates.map((preset) => {
    const info = SYNTH_PRESETS[preset];
    const center = info ? (info.range[0] + info.range[1]) / 2 : target;
    const width = info ? info.range[1] - info.range[0] : 24;
    const register = Math.max(-1.2, 1 - Math.abs(center - target) / 22) + Math.min(0.25, width / 160);
    let masking = 0;
    for (const other of chosen) {
      const o = SYNTH_PRESETS[other]!;
      const overlap = Math.max(0, 1 - Math.abs(center - (o.range[0] + o.range[1]) / 2) / 18);
      const brightClose = 1 - Math.abs(brightnessOf(preset) - brightnessOf(other));
      masking -= overlap * brightClose * 0.85;
    }
    const family = presetFamily(preset);
    const diversity = chosen.some((c) => presetFamily(c) === family) ? -0.55 : 0.35;
    const taste = Math.log(Math.max(0.05, opts.tasteWeights?.[preset] ?? 1));
    const mood = info ? info.tags.filter((t) => moodTagSet.includes(t)).length * 0.3 : 0;
    // presets « jouet » : lames aiguës qui sonnent enfantin/cartoon dès
    // qu'elles portent la mélodie. Pénalisés selon l'ambiance sombre et
    // le genre (trap/drill/phonk sombres surtout ; afro/amapiano gardent
    // marimba/kalimba, c'est leur matière, mais pas en registre aigu).
    const toy = TOY_PRESETS[preset] ?? 0;
    // arpège/doublure : la pénalité jouet vaut aussi en afro/amapiano
    // (arpège cloches aigu mesuré en v3) — marimba/kalimba en mélodie
    // y restent la matière, pas en doublure octave aiguë.
    const genreToy = opts.genreId && ['trap', 'drill', 'phonk', 'rage'].includes(opts.genreId) ? 1
      : opts.genreId && ['afrobeats', 'amapiano', 'afrotrap'].includes(opts.genreId)
        ? (opts.role === 'arp' ? 0.9 : 0.35) : 0.6;
    const toyPenalty = -toy * (darkMood ? 1.15 : 0.45) * genreToy
      - (info && info.range[0] >= 64 && (opts.role === 'melody' || opts.role === 'arp') ? 0.35 : 0);
    const total = register + masking + diversity + taste + mood + toyPenalty;
    return {
      preset, total, register, masking, diversity, taste, mood,
      reason: `${preset} (${family}) registre ${register.toFixed(2)}, masquage ${masking.toFixed(2)}, diversité ${diversity.toFixed(2)}, goût ${taste.toFixed(2)}, ambiance ${mood.toFixed(2)}${toyPenalty < -0.05 ? `, jouet ${toyPenalty.toFixed(2)}` : ''}`,
    };
  }).sort((a, b) => b.total - a.total);
}

export function varySynth(patch: SynthPatch, mood: string, rng: Rng): SynthPatch {
  const p = { ...patch };
  // every beat plays its own version of the instrument: brightness, length,
  // attack, width of the ensemble, depth of the vibrato
  p.cutoff = Math.round(p.cutoff * rng.float(0.75, 1.3));
  p.release = Math.round(p.release * rng.float(0.85, 1.3) * 1000) / 1000;
  if (p.attack > 0.01) p.attack = Math.round(p.attack * rng.float(0.75, 1.35) * 1000) / 1000;
  if (p.unison > 1) p.spread = Math.round(p.spread * rng.float(0.7, 1.4) * 10) / 10;
  if (p.vibDepth > 0.01) {
    p.vibDepth = Math.round(p.vibDepth * rng.float(0.65, 1.4) * 10) / 10;
    p.vibRate = Math.round(p.vibRate * rng.float(0.88, 1.12) * 100) / 100;
  }
  if (mood === 'sombre' || mood === 'mélancolique') p.cutoff = Math.round(p.cutoff * 0.8);
  if (mood === 'joyeux' || mood === 'énergique') p.cutoff = Math.round(p.cutoff * 1.15);
  if (mood === 'planant') {
    p.attack = Math.round(p.attack * 1.4 * 1000) / 1000;
    p.release = Math.round(p.release * 1.5 * 1000) / 1000;
  }
  return p;
}

export interface InstrumentTrack {
  track: Track;
  /** comfortable MIDI range for this instrument */
  range: [number, number];
}

/**
 * The instruments a recording plays better than any synthesis: when the user
 * imported a bank that has them (General MIDI program), Sona takes them there.
 * Synth leads, pads and 808s stay BeatCrew's own.
 */
const RECORDED_FIRST = new Set(('piano epiano wurli harpsichord clav celesta bells musicbox vibraphone marimba '
  + 'organ jazzorgan accordion harmonica nylon guitar eguitar cello pizzicato harp '
  + 'strings choir choiroo brass horns sax clarinet flute koto kalimba steelpan '
  + 'oud qanun sitar guzheng balafon xylophone glockenspiel tubular organfull '
  // lot inst4 : familles monde absentes avant — leur enregistré
  // installé (mbira VCSL…) n'était jamais choisi, synthèse forcée
  + 'mbira saron gender gong handpan tanpura kora ngoni'
  // lot inst9 : presets acoustiques à programme GM existant mais
  // absents d'ici — leur enregistré installé n'était jamais choisi
  + ' houseorgan whistle').split(' '));

/**
 * Familles au programme GM seulement approché : l'enregistré n'est
 * pris que si son nom dit vraiment la famille. Sinon le SF3 servait
 * un banjo à une piste oud (105), une kalimba à une kora (108) ou
 * un steelpan à un handpan (114) — un vrai instrument, mais le
 * mauvais, plus faux que la synthèse du bon. Mieux vaut synthétiser
 * la bonne famille en attendant un pack qui la couvre vraiment.
 */
const STRICT_NAME: Record<string, string[]> = {
  oud: ['oud'], qanun: ['qanun', 'kanun'], sitar: ['sitar'],
  guzheng: ['guzheng'], koto: ['koto'], balafon: ['balafon'],
  mbira: ['mbira', 'nyunga'], saron: ['saron', 'gamelan'],
  gender: ['gender', 'gamelan'], gong: ['gong', 'tam'],
  handpan: ['handpan', 'hang'], tanpura: ['tanpura', 'tambura'],
  kora: ['kora'], ngoni: ['ngoni'],
};

/** The General MIDI kits each style prefers, best first (0 Standard, 8 Room, 16 Power, 32 Jazz, 40 Brush). */
const KIT_PROGRAMS: Partial<Record<GenreId, number[]>> = {
  boombap: [8, 32, 0],
  lofi: [40, 32, 8, 0],
  rnb: [0, 8],
  afrobeats: [0, 8],
  amapiano: [0, 8],
  afrotrap: [16, 0],
  house: [0, 8],
  ukg: [0, 8],
  dnb: [16, 8, 0],
};

/**
 * Plays a melodic instrument from the user's banks when one fits.
 * Préférence enregistré réelle (vague réalisme) : 100 % quand un pack
 * installé couvre la famille — avant, un tirage 85 % écartait
 * l'enregistré une fois sur sept même installé, et la synthèse
 * « trop fausse » revenait au hasard. Exceptions : choix manuel déjà
 * posé sur la piste (bank existante) ou instrument interne attaché
 * par Lorenzo (le scheduler le jouerait de toute façon) : on ne
 * touche à rien. `rng` gardé pour compatibilité d'appel, inutilisé.
 * Returns what was taken, for the log.
 */
export function recordedInstrument(inst: InstrumentTrack | undefined, preset: string | undefined, banks: BankFinder | undefined, _rng?: Rng): string | null {
  const synth = inst?.track.kind === 'synth' ? inst.track.synth : undefined;
  if (!banks || !synth || !preset || !RECORDED_FIRST.has(preset)) return null;
  if (synth.bank || inst?.track.plugins?.some((pl) => !pl.bypass)) return null;
  const program = GM_PROGRAM[preset];
  if (program === undefined) return null;
  // préférence de nom (lot inst-suite) : marimba/balafon partagent le
  // programme 12, kalimba/mbira le 108 — sans elle, le pack lames
  // VCSL pouvait servir un balafon à une piste marimba
  // lot inst8 : synonymes réels des noms de presets — « epiano »,
  // « eguitar », « pizzicato » ne figurent dans aucun nom de pack
  // (Rhodes, Emily guitar, pizz), le bonus de nom ne s'appliquait
  // jamais et une rivale mieux échantillonnée pouvait gagner
  const prefer = preset === 'bells' ? ['bell', 'tubular', 'chime']
    : preset === 'organfull' || preset === 'jazzorgan' || preset === 'houseorgan' ? ['organ']
    : preset === 'choiroo' ? ['choir']
    : preset === 'horns' ? ['horn', 'brass']
    : preset === 'epiano' ? ['electric piano', 'rhodes', 'epiano']
    : preset === 'nylon' ? ['nylon', 'classical guitar', 'spanish']
    : preset === 'eguitar' ? ['electric guitar', 'emily', 'eguitar']
    : preset === 'guitar' ? ['acoustic guitar', 'steel guitar', 'archtop', 'guitar']
    : preset === 'pizzicato' ? ['pizz']
    : preset === 'strings' ? ['strings', 'string section', 'string ensemble']
    : [preset];
  const ref = banks.program(program, prefer);
  if (!ref) return null;
  const strict = STRICT_NAME[preset];
  if (strict && !strict.some((t) => ref.name.toLowerCase().includes(t))) return null;
  synth.bank = ref;
  return ref.name;
}

/**
 * Basse enregistrée (pack SFZ/SF2) pour les presets acoustiques :
 * contrebasse/finger/pick/muted. Les 808/log/synth restent BeatCrew —
 * c'est leur son, pas un pis-aller. Priorité SFZ via le finder.
 */
const RECORDED_BASS_PROGRAMS: Record<string, number[]> = {
  upright: [32, 43],
  finger: [33],
  pickbass: [34],
  mutedbass: [35, 33],
};

export function recordedBass(track: Track | null | undefined, banks: BankFinder | undefined, _rng?: Rng): string | null {
  if (!banks || !track?.bass) return null;
  // même règle que recordedInstrument : 100 % si couvert, choix
  // manuel (bank déjà posée / instrument attaché) préservé
  if (track.bass.bank || track.plugins?.some((pl) => !pl.bypass)) return null;
  const programs = RECORDED_BASS_PROGRAMS[track.bass.preset];
  if (!programs) return null;
  for (const program of programs) {
    const ref = banks.program(program);
    if (ref) {
      track.bass.bank = ref;
      return ref.name;
    }
  }
  return null;
}

/**
 * The acoustic drums of a kit (kick, snare, hats, cymbals, toms, hand
 * percussion) played from a recorded kit of the user's banks. Returns the
 * kit's name, or null when there is none or nothing acoustic to replace.
 */
export function recordedKit(kit: Track[], genreId: GenreId, banks: BankFinder | undefined): string | null {
  if (!banks) return null;
  const acoustic = kit.filter((t) => t.kind === 'drum' && t.drum && !t.sampleId && t.drum.model === 'acoustic' && t.drum.type !== 'riser' && t.drum.type !== 'impact' && t.drum.type !== 'kick808');
  if (!acoustic.length) return null;
  const ref = banks.kit(KIT_PROGRAMS[genreId] ?? [0, 8]);
  if (!ref) return null;
  for (const t of acoustic) {
    // recorded drums keep their own pitch: the tuning was worked out for the synthesized ones
    t.drum!.bank = { ...ref, note: GM_DRUMS[t.drum!.type] };
    t.drum!.tune = 0;
  }
  return ref.name;
}

/**
 * Makes the track for a melodic role. "drum:<type>" presets play a drum
 * sound chromatically through the sampler (phonk cowbell melodies).
 */
export function makeInstrument(role: TrackRole, preset: string, mood: string, rng: Rng, samples: SampleStore): InstrumentTrack {
  if (preset.startsWith('drum:')) {
    const type = preset.slice(5) as 'cowbell';
    const sr = 44100;
    const data = renderDrum(drumSound(type, { seed: rng.int(1, 999), decay: 1.1 }), sr);
    const meta = samples.add({ sampleRate: sr, channels: [data] }, { name: `Cowbell (${role === 'melody' ? 'mélodie' : role})`, source: 'render' });
    const track = makeSamplerTrack(meta.id, {
      name: 'Cowbell',
      role,
      sampler: { mode: 'chromatic', rootNote: 73, release: 0.05 },
    });
    return { track, range: [64, 84] };
  }
  const info = SYNTH_PRESETS[preset] ?? SYNTH_PRESETS.piano;
  const track = makeSynthTrack(role, SYNTH_PRESETS[preset] ? preset : 'piano', info.label);
  track.synth = varySynth(track.synth!, mood, rng);
  // macros famille posées par l'agent selon l'ambiance (verrouillables)
  const dark = mood === 'sombre' || mood === 'mélancolique';
  const bright = mood === 'joyeux' || mood === 'énergique';
  applyMacros(track, {
    brightness: dark ? 0.42 : bright ? 0.72 : 0.58,
    body: role === 'pad' || role === 'chords' ? 0.68 : 0.52,
    // macros relatives : 0,5 = attaque du preset intacte (pad lent reste
    // lent), 0,65 = un peu plus mordant sans écraser l'enveloppe
    attack: info.patch.attack !== undefined && info.patch.attack > 0.1 ? 0.5 : 0.65,
    buzz: info.tags.includes('world') ? 0.45 : 0.28,
  }, 'agent');
  // macros relatives au preset (voir applyMacros) : la variation
  // varySynth du cutoff est la référence, la brillance la déplace
  // d'au plus ~une octave — un piano mélancolique reste un piano.
  return { track, range: info.range };
}

/**
 * The basses each style is played with, and how often: a trap 808 can be
 * long and deep or short and knocking, afrobeats and R&B often ride an
 * electric bass, house a filtered analog bass. Amapiano is absent on
 * purpose or by omission (to confirm): `makeBass` then falls back to the
 * profile's own preset, the log drum.
 */
const BASS_CHOICES: Partial<Record<GenreId, Array<[string, number]>>> = {
  trap: [['808', 3], ['808deep', 2], ['808dist', 2], ['808punch', 1], ['808par', 2]],
  drill: [['808', 3], ['808deep', 2], ['808dist', 1]],
  boombap: [['upright', 2], ['finger', 2], ['synthbass', 1], ['sub', 1], ['moog', 1]],
  lofi: [['upright', 3], ['finger', 2], ['sub', 1]],
  rnb: [['808', 2], ['finger', 2], ['808deep', 1], ['moog', 1], ['sub', 1]],
  afrobeats: [['finger', 3], ['pickbass', 2], ['mutedbass', 2], ['synthbass', 2], ['moog', 1], ['808', 1]],
  amapiano: [['logdrum', 4], ['logfm', 2]],
  afrotrap: [['808', 2], ['808punch', 2], ['finger', 1]],
  reggaeton: [['808', 2], ['808punch', 2], ['sub', 1]],
  house: [['synthbass', 2], ['moog', 2], ['finger', 1], ['mutedbass', 1], ['acid', 1]],
  ukg: [['reese', 2], ['synthbass', 2], ['moog', 1], ['sub', 1]],
  dnb: [['reese', 3], ['sub', 2], ['moog', 1]],
  jerseyclub: [['808', 2], ['808punch', 2]],
  phonk: [['808dist', 3], ['808', 1], ['808punch', 1]],
  rage: [['808dist', 2], ['808', 2], ['808punch', 1]],
};

export function makeBass(genre: GenreProfile, mood: string, rng: Rng): Track {
  const choices = BASS_CHOICES[genre.id];
  const preset = choices ? rng.weighted(mood === 'sombre' && choices.some(([c]) => c === '808deep') ? [...choices, ['808deep', 2] as [string, number]] : choices) : genre.bass.preset;
  const t = makeBassTrack(preset);
  if (t.bass) {
    t.bass = {
      ...t.bass,
      decay: Math.round(t.bass.decay * rng.float(0.85, 1.2) * 100) / 100,
      tone: Math.round(Math.max(0, Math.min(1, t.bass.tone + rng.float(-0.12, 0.12))) * 100) / 100,
      punch: Math.round(Math.max(0, Math.min(1, t.bass.punch + rng.float(-0.1, 0.1))) * 100) / 100,
    };
    if (mood === 'agressif') t.bass.drive = Math.min(1, t.bass.drive + 0.2);
    t.bass.drive = Math.max(t.bass.drive, genre.mix.bassDrive * 0.6);
    applyMacros(t, {
      brightness: t.bass.tone, body: Math.min(1, t.bass.decay / 2.4),
      attack: t.bass.punch, buzz: t.bass.drive,
    }, 'agent');
  }
  return t;
}
