// The project model. Everything an agent or the user can change lives here,
// as plain JSON, so it can be saved, undone, sent to Claude and diffed.
// Audio data (samples) is kept apart, in the sample store, by id.

export type TrackKind = 'drum' | 'synth' | 'bass' | 'sampler' | 'audio';

/** What a track does in the beat: agents and the mixer reason with it. */
export type TrackRole =
  | 'kick'
  | 'snare'
  | 'clap'
  | 'hat'
  | 'openhat'
  | 'perc'
  | 'cymbal'
  | 'fx'
  | 'bass'
  | 'chords'
  | 'melody'
  | 'counter'
  | 'pad'
  | 'arp'
  | 'sample'
  | 'chops'
  | 'voice'
  | 'audio';

export type DrumType =
  | 'kick'
  | 'kick808'
  | 'snare'
  | 'clap'
  | 'snap'
  | 'rim'
  | 'hat'
  | 'openhat'
  | 'ride'
  | 'crash'
  | 'tom'
  | 'conga'
  | 'perc'
  | 'cowbell'
  | 'shaker'
  | 'woodblock'
  | 'bongo'
  | 'tambourine'
  | 'clave'
  | 'triangle'
  | 'riser'
  | 'impact'
  // Percussions articulées monde (vague 4) : chaque articulation est un
  // type distinct, rendu par son mécanisme (membrane, caisse, graines…).
  | 'darbuka-dum' | 'darbuka-tek' | 'darbuka-ka'
  | 'tabla-dayan' | 'tabla-bayan'
  | 'djembe-bass' | 'djembe-tone' | 'djembe-slap'
  | 'cajon-bass' | 'cajon-slap' | 'palmas'
  | 'timbale' | 'agogo' | 'guiro' | 'shekere' | 'riq'
  | 'conga-slap' | 'conga-muted';

/**
 * The machine a drum comes from: each one makes every drum its own way.
 * classic: BeatCrew's original sounds; analog: 80s analog drum machines
 * (round sine kicks, hissy snares, square-wave hats); digital: the late 80s
 * hybrid machines (clicky kicks, tuned noisy snares, sampled-noise hats);
 * acoustic: a real kit and hand percussion (membranes, shells, wires, cymbal
 * modes, rooms); dusty: through an old 12-bit sampler; hard: layered and
 * clipped, as in modern trap and rage.
 */
export type DrumModel = 'classic' | 'analog' | 'digital' | 'acoustic' | 'dusty' | 'hard';

/** A synthesized drum sound. It is rendered once to a sample and played back. */
export interface DrumSound {
  type: DrumType;
  /** semitones */
  tune: number;
  /** length multiplier, 0.2 to 3 */
  decay: number;
  /** brightness 0..1 */
  tone: number;
  /** transient / click 0..1 */
  punch: number;
  /** saturation 0..1 */
  drive: number;
  /** noise amount 0..1 (snare wires, hat air) */
  noise: number;
  /** variation seed: two sounds with different seeds differ slightly */
  seed: number;
  /** the machine it comes from (classic when absent) */
  model?: DrumModel;
  /**
   * A drum of a kit from an imported SoundFont bank, and the key it sits on
   * (General MIDI drum map); the synthesized sound plays when the bank is
   * not on this device.
   */
  bank?: BankRef & { note: number };
}

/** A preset of a SoundFont bank imported on the device. */
export interface BankRef {
  /** the bank's id on this device */
  id: string;
  bank: number;
  program: number;
  /** the preset's name, kept so a project still says what it was played with */
  name: string;
  /**
   * Preset SFZ : chemin du .sfz dans le pack. Plusieurs presets SFZ
   * partagent le même programme GM approché (bank=1 mélodique,
   * bank=128 kit) ; ce champ les distingue. Absent = banque SF2/SF3,
   * les anciens projets restent valides tels quels.
   */
  preset?: string;
}

export type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

/** Instruments modelled from how the real ones make sound (rendered per note). */
export type InstrumentModel =
  | 'piano'
  | 'epiano'
  | 'wurli'
  | 'bell'
  | 'celesta'
  | 'musicbox'
  | 'kalimba'
  | 'marimba'
  | 'vibraphone'
  | 'steelpan'
  | 'guitar'
  | 'nylon'
  | 'eguitar'
  | 'harp'
  | 'koto'
  | 'harpsichord'
  | 'clav'
  | 'pizzicato'
  // Modèles physiques monde (vague 4) : cordes en chœurs (oud, qanun),
  // jawari + sympathiques (sitar, tanpura), buzz (ngoni, balafon, mbira),
  // bronze ombak (saron, gender, gong), lames/coques (handpan, xylo…).
  | 'oud' | 'qanun' | 'sitar' | 'tanpura' | 'kora' | 'ngoni' | 'guzheng'
  | 'balafon' | 'mbira' | 'saron' | 'gender' | 'gong' | 'handpan'
  | 'xylophone' | 'glockenspiel' | 'tubular';

/** Spectral timbres of sustained instruments (see src/audio/dsp/timbres.ts). */
export type Timbre =
  | 'organ-gospel'
  | 'organ-jazz'
  | 'organ-full'
  | 'organ-house'
  | 'strings'
  | 'cello'
  | 'brass'
  | 'horn'
  | 'sax'
  | 'clarinet'
  | 'flute'
  | 'whistle'
  | 'choir-ah'
  | 'choir-oo'
  | 'accordion'
  | 'harmonica'
  | 'choir-ee'
  | 'string-machine';

export interface SynthPatch {
  preset: string;
  /** when set, notes come from the modelled instrument; filter, envelope and gain still apply */
  model?: InstrumentModel;
  /** when set, oscillator 1 plays this instrument's harmonics instead of wave1 */
  timbre?: Timbre;
  /**
   * a preset of an imported SoundFont bank (real recorded instruments); when
   * the bank is not on this device, the patch's own sound plays instead
   */
  bank?: BankRef;
  wave1: Wave;
  wave2: Wave;
  /** octave offset of oscillator 2 */
  oct2: number;
  /** cents */
  detune2: number;
  /** level of oscillator 2, 0..1 */
  mix2: number;
  /** voices for oscillator 1 (1 to 7) */
  unison: number;
  /** unison spread in cents */
  spread: number;
  /** FM index: oscillator 2 modulates oscillator 1 when > 0 */
  fm: number;
  fmRatio: number;
  /** seconds for the FM index to fall */
  fmDecay: number;
  /** sub oscillator (sine, one octave down) 0..1 */
  sub: number;
  /** noise 0..1 */
  noise: number;
  filterType: 'lowpass' | 'highpass' | 'bandpass';
  /** Hz */
  cutoff: number;
  /** resonance (Q) */
  reso: number;
  /** filter envelope depth in octaves, 0..6 */
  envAmt: number;
  fAttack: number;
  fDecay: number;
  fSustain: number;
  fRelease: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  /** portamento seconds (mono) */
  glide: number;
  mono: boolean;
  vibRate: number;
  /** cents */
  vibDepth: number;
  /** output gain in dB */
  gain: number;
  /** morphing de voyelle chœur 0..1 (ah -> ou/ee), voix temps réel */
  morph?: number;
}

/** Macros famille (vague 4) : 4 gestes posés par les agents, verrouillables. */
export interface TrackMacros {
  /** Brillance 0..1 */
  brightness: number;
  /** Corps 0..1 */
  body: number;
  /** Attaque 0..1 (1 = mordant) */
  attack: number;
  /** Buzz-Espace 0..1 (bourdonnement / largeur selon la famille) */
  buzz: number;
}

export type BassType = '808' | 'sub' | 'reese' | 'synth' | 'log' | 'upright' | 'finger' | 'moog' | 'acid' | 'pick' | 'muted' | 'logfm' | '808par';

export interface BassPatch {
  preset: string;
  type: BassType;
  /** seconds of tail for 808 / log drum */
  decay: number;
  /** attack pitch drop amount 0..1 */
  punch: number;
  /** distortion 0..1 */
  drive: number;
  /** slide time in seconds */
  glide: number;
  /** brightness 0..1 */
  tone: number;
  /** dB */
  gain: number;
  /**
   * Couche sub (v19) : sinus mono une octave sous la fondamentale,
   * niveau 0..0,75 relatif — posée par les garde-fous quand le sub
   * 20-60 Hz est effondré mais le corps 60-120 dominant (la
   * fondamentale vit dans le corps, l'EQ ne crée pas le sub absent).
   * Absent = aucune couche (projets existants inchangés).
   */
  subLayer?: number;
  /**
   * Basse enregistrée d'une banque importée (SFZ/SF2) ; sans elle, ou
   * si la banque n'est pas sur cet appareil, la basse BeatCrew joue.
   */
  bank?: BankRef;
}

export type SamplerMode = 'oneshot' | 'chromatic' | 'slices';

export interface SamplerSettings {
  mode: SamplerMode;
  /** MIDI note playing the sample at its own pitch (chromatic mode) */
  rootNote: number;
  /** region of the sample, 0..1 */
  start: number;
  end: number;
  /** slice start points in seconds (slices mode: pitch 60 + i plays slice i) */
  slices: number[];
  attack: number;
  release: number;
  loop: boolean;
  reverse: boolean;
  /** dB */
  gain: number;
  /** semitones */
  pitch: number;
  /** a new note cuts the previous one */
  choke: boolean;
  /** tempo the sample was made at, for "fit to tempo" */
  sampleBpm?: number;
}

export interface ChannelSettings {
  /** dB, -60..+6 */
  volume: number;
  /** -1..1 */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** send levels 0..1 */
  reverb: number;
  delay: number;
  /** EQ in dB, -12..+12 */
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  /** high-pass in Hz (20 = off) */
  lowCut: number;
  /** low-pass in Hz (20000 = off) */
  highCut: number;
  /** saturation 0..1 */
  drive: number;
  /** compression amount 0..1 */
  comp: number;
  /** ducking depth when the kick hits, 0..1 */
  sidechain: number;
  /** chorus / stereo width 0..1 */
  chorus: number;
  /**
   * stereo spread 0..1: a decorrelated side signal above ~250 Hz, so a mono
   * source opens up without losing anything when the mix is summed to mono
   */
  width?: number;
  /** phaser 0..1: sweeping notches (all-pass stages moved by a slow LFO) */
  phaser?: number;
  /** bit crusher 0..1: from 16 bits down to 4, the grain of old samplers and games */
  crush?: number;
  /** flanger 0..1 */
  flanger?: number;
  /** transient shaping -1..1 */
  transient?: number;
  /** effets : auto agents, assisté suggestions, manuel total */
  fxMode?: 'auto' | 'assisted' | 'manual';
  /** paramètres d'effets verrouillés par Lorenzo */
  lockedFxParams?: string[];
  /** bypass rack d'effets de la piste */
  fxBypass?: boolean;
}

/** Instance sérialisable d'un plugin interne (effet sur piste, mastering sur master). */
export interface InternalPluginInstance {
  pluginId: string;
  params: Record<string, number>;
  bypass: boolean;
  mode: 'auto' | 'assisté' | 'manuel';
  locked: string[];
  midiLearn: Record<string, number>;
  automation: { param: string; points: { step: number; value: number }[] }[];
  snapshotA?: Record<string, number>;
  snapshotB?: Record<string, number>;
  /** insert avant (pre, défaut historique) ou après le fader (post) */
  position?: 'pre' | 'post';
}

/** Clip audio/voix sur la timeline du morceau (pas = doubles-croches). */
export interface AudioClip {
  id: string;
  sampleId: string;
  /** début absolu dans le morceau, en pas */
  startStep: number;
  lenSteps: number;
  /** départ dans le sample, secondes */
  offsetSec: number;
  gainDb: number;
  fadeInSteps: number;
  fadeOutSteps: number;
  /** fondu enchaîné égal-puissance avec le clip voisin qui chevauche, en pas */
  crossfadeSteps?: number;
  /** taux de lecture (alignement tempo proposé par les agents, 1 = naturel) */
  rate?: number;
  muted?: boolean;
  takeId?: string;
  name?: string;
}

/** Prise enregistrée/importée sur une piste audio (comping). */
export interface AudioTake {
  id: string;
  name: string;
  sampleId: string;
  startStep: number;
  lenSteps: number;
  offsetSec: number;
  /** note auto (niveau, clipping, silence) 0..1, posée par les agents */
  rating?: number;
  createdAt: number;
}

/** Région de comping : cette plage joue la prise choisie, pas le clip de base. */
export interface CompRegion {
  id: string;
  startStep: number;
  endStep: number;
  takeId: string;
}

export type VoicePresetId = 'naturelle' | 'douce' | 'presence' | 'choeur' | 'robot-harmonique' | 'brute';

/** Réglages piste audio/voix : automatique par défaut, tout reste touchable. */
export interface AudioTrackSettings {
  clips: AudioClip[];
  takes: AudioTake[];
  comp: CompRegion[];
  armed: boolean;
  monitor: boolean;
  inputGainDb: number;
  /** niveau auto (cible RMS douce) appliqué à l'enregistrement/import */
  autoLevel: boolean;
  denoise: number;
  deesser: number;
  /** correction douce vers la gamme du projet */
  pitchCorrect: { enabled: boolean; strength: number; retuneMs: number };
  harmonies: { third: number; fifth: number; octave: number };
  vocoder: { enabled: boolean; mix: number; bands: number };
  preset: VoicePresetId;
  punch: { enabled: boolean; startStep: number; endStep: number };
  countInBars: number;
  /** proposition d'alignement des agents (tempo/tonalité), jamais imposée */
  align?: { tempoRate: number; transposeSemis: number; confidence: number; reason: string };
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  role: TrackRole;
  color: string;
  drum?: DrumSound;
  synth?: SynthPatch;
  bass?: BassPatch;
  sampler?: SamplerSettings;
  /** sample used by sampler tracks, or replacing the drum synth on drum tracks */
  sampleId?: string;
  /** tracks of the same choke group cut each other (closed / open hat) */
  chokeGroup?: number;
  mixer: ChannelSettings;
  /** effets internes branchés au moteur temps réel */
  plugins?: InternalPluginInstance[];
  /** macros famille posées par les agents (voir core/presets applyMacros) */
  macros?: TrackMacros;
  /** macros verrouillées par Lorenzo : les agents n'y touchent plus */
  macroLocks?: string[];
  /** piste audio/voix native (kind 'audio') */
  audio?: AudioTrackSettings;
  /** routage mix : sortie groupe/aux ou master, envois, sidechain source */
  routing?: TrackRouting;
  /** gel réversible : le rendu figé joue à la place des notes/clips */
  frozen?: { sampleId: string; startStep: number; lenSteps: number; at: number };
}

export interface SendRoute {
  busId: string;
  level: number;
  preFader: boolean;
}

export interface TrackRouting {
  /** 'master' (défaut) ou id d'un bus groupe/aux */
  outputId?: string;
  sends?: SendRoute[];
  /** piste/bus dont les attaques duckent cette piste (sidechain routable) */
  sidechainSourceId?: string;
  sidechainAmount?: number;
}

/** Bus groupe (somme de pistes) ou aux (retour d'envois), routable vers master/groupe. */
export interface MixBus {
  id: string;
  name: string;
  kind: 'group' | 'aux';
  color: string;
  mixer: ChannelSettings;
  plugins?: InternalPluginInstance[];
  routing?: TrackRouting;
}

export interface Note {
  /** start in sixteenth steps from the pattern start (can be fractional) */
  step: number;
  /** length in sixteenth steps */
  len: number;
  /** MIDI pitch. Drum tracks: 60 = the sound's own pitch */
  pitch: number;
  /** velocity 0..1 */
  vel: number;
  /** glide from the previous note (bass, mono synths) */
  slide?: boolean;
  /** microtonal detune from the equal-tempered pitch, in cents (-100..100) */
  cents?: number;
  /** performance ornament decided by the agents (meend, mordent, rasgueado…) */
  ornament?: string;
}

/** A rhythmic cycle carried by a pattern (tala, clave, compás, colotomie…). */
export interface PatternCycle {
  blueprintId: string;
  name: string;
  cycleSteps: number;
  stepsPerBar: number;
  accents: number[];
  layers: Array<{ role: string; steps: number[]; articulation: string }>;
}

/** What a pattern is for in the song: agents write each part differently. */
export type PartKind = 'loop' | 'intro' | 'hook' | 'verse' | 'bridge' | 'outro' | 'build' | 'drop' | 'break';

export interface Pattern {
  id: string;
  name: string;
  /** length in sixteenth steps (16 = one bar of 4/4) */
  length: number;
  notes: Record<string, Note[]>;
  /** the part of the song this pattern plays (set by the agents) */
  part?: PartKind;
  /** 0..1 intensity the arranger planned for it */
  energy?: number;
  /** drawn automation of this pattern, by track id: volume, pan and filter curves */
  automation?: Record<string, AutomationLane[]>;
  /** world-music rhythmic cycle this pattern follows, when generated deep */
  cycle?: PatternCycle;
}

/** What a curve moves on a track. */
export type AutoParam = 'volume' | 'pan' | 'filter' | 'reverb' | 'delay';

/** A point of a curve: a step of the pattern and a value 0..1 (see core/automation.ts for the scales). */
export interface AutoPoint {
  step: number;
  value: number;
}

export interface AutomationLane {
  param: AutoParam;
  /** sorted by step; between points the value moves in a straight line */
  points: AutoPoint[];
}

export interface SectionFx {
  /** low-pass the whole mix, then open it during the section */
  filterSweep?: boolean;
  /** noise riser over the last two bars */
  riser?: boolean;
  /** cymbal / boom on the first beat */
  impact?: boolean;
  /** silence on the last beat (drop) */
  dropLastBeat?: boolean;
  /** reversed cymbal swelling into the first beat of the section */
  swell?: boolean;
  /** the mix fades out over the section (outro) */
  fadeOut?: boolean;
}

export interface Section {
  id: string;
  name: string;
  patternId: string;
  bars: number;
  /** world cycle repetitions; when set, length = cycles * pattern.cycle.cycleSteps */
  cycles?: number;
  muted: string[];
  fx: SectionFx;
}

export interface MasterSettings {
  /** dB after the limiter (réglage d'écoute de Lorenzo) */
  volume: number;
  /** trim de livraison post-limiteur en dB (v23) : correction
   * linéaire du LUFS morceau complet mesuré en fin de mastering,
   * séparée du volume d'écoute — 1 dB de trim = 1 LU et 1 dBTP,
   * là où le drive dans le limiteur est compensé par la
   * saturation/limitation (ukg v22 : drive reculé, LUFS quasi
   * inchangé). Borné ±1,5 dB, remis à 0 à chaque autoMaster. */
  trimDb?: number;
  /** gain into the limiter, dB */
  drive: number;
  /** glue compression 0..1 */
  glue: number;
  /** tape saturation 0..1 */
  saturation: number;
  /** vinyl crackle and wow 0..1 */
  lofi: number;
  eqLow: number;
  /** peaking cut or boost around 350 Hz (mud / warmth), dB */
  eqLowMid?: number;
  /** centre du peaking bas-médium en Hz (défaut moteur 350) : le
   * garde-fou le descend à 240 en traditions à bourdon quand la
   * boue mesurée vit en 120-200 Hz, là où 350 ne la touche pas */
  eqLowMidFreq?: number;
  /** peaking cut or boost around 3 kHz (presence / harshness), dB */
  eqPresence?: number;
  eqHigh: number;
  /** limiter ceiling in dBFS */
  ceiling: number;
  /** stereo width 0..2 (1 = unchanged) */
  width: number;
  /**
   * what the mastering engineer aims at: streaming (dynamic, about -13 LUFS),
   * balanced (default: loud but punchy) or loud (club / beat store level)
   */
  loudness?: LoudnessGoal;
}

export type LoudnessGoal = 'streaming' | 'balanced' | 'loud';

export interface FxReturns {
  /** seconds */
  reverbSize: number;
  /** 0..1 */
  reverbTone: number;
  /** pré-delay reverb en ms */
  reverbPredelayMs?: number;
  /** delay time in sixteenth steps (3 = dotted eighth) */
  delaySteps: number;
  delayFeedback: number;
  /** 0..1 */
  delayTone: number;
  /** ping-pong stéréo */
  delayPingPong?: boolean;
  /** ducking du delay 0..1 */
  delayDucking?: number;
  /** coupe-bas du retour reverb en Hz (défaut moteur 220) : le
   * garde-fou spectral le relève quand la boue 120-500 domine (v10) */
  reverbLowCut?: number;
  /** coupe-bas du retour delay en Hz (défaut moteur 280, v10) */
  delayLowCut?: number;
  /** mode retours/master */
  fxMode?: 'auto' | 'assisted' | 'manual';
}

export type ScaleName =
  | 'major'
  | 'minor'
  | 'harmonicMinor'
  | 'melodicMinor'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'minorPentatonic'
  | 'majorPentatonic'
  | 'blues';

export interface KeySignature {
  /** 0 = C, 1 = C#... */
  root: number;
  scale: ScaleName;
}

/** What the harmony agent decided, kept so other agents can follow it. */
export interface ChordInfo {
  /** pitch classes, root first */
  tones: number[];
  /** display name, for example "Fm7" */
  name: string;
  /** bar index in the pattern */
  bar: number;
  /** length in bars */
  bars: number;
  /** the bass note when it is not the root (a slash chord: Am/G), pitch class */
  bass?: number;
}

/** The art direction of a beat, decided before anyone plays a note. */
export interface ArtDirection {
  /** the lane inside the style, for example "Trap mélodique" */
  lane: string;
  /** the sound in three or four words */
  color: string[];
  /** the detail people remember */
  signature: string;
  /** instruments chosen for each role */
  palette: Partial<Record<TrackRole, string>>;
  /** groove family learned from real drummers, and how much of it */
  feel: { family: string; pocket: number; loose: number; dynamics: number; realGrooves: number; realFills: number };
  /** chords per bar in the hook */
  harmonicRhythm: number;
  /** what each part does, in the order of the song */
  plan: string[];
  /** a few lines from the art director */
  notes: string[];
}

/** What the agents remember about how they made the beat. */
export interface CrewMeta {
  energy: number;
  complexity: number;
  seed: number;
  structure: 'loop' | 'song';
  dig?: { sampleId: string; style: string; bpm: number; shift: number };
  /** the art direction the crew followed */
  vision?: ArtDirection;
  /** last listening session: scores 0..100 by criterion */
  review?: Record<string, number>;
  /**
   * Verdict du veto critique borné, persisté avec le projet : motifs durs
   * mesurés seulement, 1 relance max, levable par Lorenzo. `active` décrit
   * la prise finale livrée ; `outcome` dit ce qui s'est passé (relance
   * retenue/écartée/échouée, veto résiduel à trancher).
   */
  veto?: {
    active: boolean;
    reasons: string[];
    maxIterations: 1;
    overridableBy: 'user';
    outcome: 'none' | 'retry-kept' | 'retry-discarded' | 'retry-failed' | 'residual';
    /** motifs du premier veto, avant relance éventuelle */
    initialReasons?: string[];
    /** scores mesurés de la prise finale au moment du verdict */
    scores: Record<string, number>;
    at: number;
  };
  /** the reference track the beat was made after (measurements only) */
  reference?: ReferenceTrack;
  /**
   * Sous-genre réellement appliqué (grammaire journalisée) : id, famille,
   * intensité, source du choix et écarts appliqués au genre de base.
   */
  subgenre?: {
    id: string;
    family: string;
    label: string;
    intensity: number;
    locked: boolean;
    source: 'utilisateur' | 'prompt' | 'automatique' | 'goût';
    grammar: string[];
  };
  /** the hook's progression in numerals ("i bVI iv V") */
  progression?: string;
  /**
   * Mélange libre réellement joué (libre par défaut) : sources internes
   * et dosages, étiquette descriptive sans nom de genre. `genre` du
   * projet reste l'ancre interne du mélange (compatibilité des
   * systèmes existants), pas une étiquette imposée à Lorenzo.
   */
  free?: {
    sources: Array<{ kind: 'genre' | 'subgenre' | 'world'; id: string; share: number }>;
    label: string;
    mood: string;
  };
  /** fusion de genres au curseur réellement appliquée (dosage de B) */
  fusion?: {
    genreA: string;
    genreB?: string;
    worldBlueprintId?: string;
    worldName?: string;
    mix: number;
    injectedNotes?: number;
  };
  /** place du titre dans un album automatique (arc, interludes) */
  album?: {
    title: string;
    index: number;
    total: number;
    role: string;
    interlude?: boolean;
  };
  /** what the musical ear heard in the hook: -1 dark .. +1 bright, tension, colour */
  ear?: { valence: number; target: number; tension: number; color: number };
  /** deep world-music system actually propagated into notes/patterns */
  worldDeep?: {
    blueprintId: string;
    name: string;
    culture: string;
    scaleName: string;
    scaleCents: number[];
    rhythmName: string;
    cycleSteps: number;
    stepsPerBar: number;
    accents: number[];
    microtonalNotes: number;
    scores: Record<string, number>;
    explanations: string[];
    risks: string[];
    /** provenance du système musical (paramètres génériques, pas de sample) */
    sources?: string[];
    /** garde-fous culturels du blueprint (sacré, clichés, confusions) */
    avoid?: string[];
    /** évidence externe réellement utilisée par les scores (vide = symbolique seul) */
    evidence?: string[];
    /** 0..1, croît seulement avec l'évidence externe */
    scoreConfidence?: number;
    /** valeurs d'évidence mesurées (feedback/QC/similarité) et leurs sources */
    externalEvidence?: {
      referenceSimilarity?: number;
      feedbackScore?: number;
      measuredQc?: number;
      sources?: string[];
    };
    /** instruments du blueprint mappés sur les presets internes (vague 3) */
    instruments?: Array<{
      role: 'melody' | 'counter' | 'chords' | 'bass';
      instrument: string;
      preset: string;
      pan: number;
      register: [number, number];
    }>;
    /** forme du blueprint réellement jouée (sections, densités, transitions) */
    sections?: Array<{
      name: string; part: string; density: number; tension: number; transitionIn: string;
    }>;
  };
  /** deltas de signature personnelle appliqués (idempotence, point 2) */
  signatureApplied?: {
    profileHash: string;
    master: Partial<Record<keyof MasterSettings, number>>;
    fx: Partial<Record<keyof FxReturns, number>>;
    tracks: Record<string, Partial<Record<keyof ChannelSettings, number>>>;
  };
  /** journal du tournoi borné au stade notes (vague 3) */
  tournament?: {
    candidates: number;
    winnerSeed: string;
    winnerGlobal: number | null;
    stopReason: string;
    budgetMs: number;
    elapsedMs: number;
    rounds: Array<{
      round: number; seed: string; global: number | null;
      weakestRole?: string; action: string; accepted: boolean; stopReason?: string;
    }>;
    pareto?: {
      seed: string; global: number | null; strengths: string[];
      roleScores: Record<string, number | null>;
    };
  };
}

/** What the crew's ear measures on a production (see audio/dsp/listen.ts, which fills this in). */
export interface DrumGrid {
  /** chance of a hit on each sixteenth of the bar */
  kick: number[];
  snare: number[];
  hat: number[];
  /** mean strength of the hits on each sixteenth (0..1) */
  kickVel: number[];
  snareVel: number[];
  hatVel: number[];
  /** the most frequent bar patterns, "x..x...." style (kick | snare | hat) */
  patterns: Array<{ k: string; s: string; h: string; n: number }>;
}

export interface ProductionProfile {
  seconds: number;
  /** time of the first downbeat of the grid, in seconds */
  gridStart: number;
  bpm: number;
  bpmConfidence: number;
  /** how well the hits sit on the computed grid, 0..1 (low: live or rubato, drum data unreliable) */
  gridFit: number;
  /** MPC-style swing measured on the hats: 50 straight, 66 triplet */
  swing16: number;
  swing8: number;
  key: { root: number; minor: boolean; confidence: number };
  /** chord names bar by bar (N = no clear chord) */
  chords: string[];
  /** chord changes per bar on average */
  harmonicRhythm: number;
  /** level of each bar in dB (relative to the loudest bar) */
  energy: number[];
  /** bars where the music changes a lot (section starts) */
  sections: number[];
  drums: DrumGrid;
  /** hits per bar */
  density: { kick: number; snare: number; hat: number };
  /** third-octave bands (Hz) and their level in dB relative to the whole */
  spectrum: { bands: number[]; db: number[]; tilt: number };
  stereo: { width: number; lowWidth: number };
  /**
   * lufs integrated; crestDb sample peak over RMS of the whole track; psrDb true
   * peak over the loudest 3 s (punch left by the limiter); lra loudness range (LU)
   */
  loudness: { lufs: number; truePeakDb: number; crestDb: number; psrDb: number; lra: number };
}

/** A reference track, as the crew's ear measured it on the device: no audio, only figures. */
export interface ReferenceTrack {
  name: string;
  profile: ProductionProfile;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  bpm: number;
  /** MPC-style swing, 50 (straight) to 75 */
  swing: number;
  /** swung note value: 1 = sixteenths (default), 2 = eighths */
  swingUnit?: 1 | 2;
  key: KeySignature;
  genre?: string;
  mood?: string;
  tracks: Track[];
  patterns: Pattern[];
  sections: Section[];
  master: MasterSettings;
  /** chaîne mastering interne branchée au bus master */
  masterPlugins?: InternalPluginInstance[];
  /** bus groupes/aux du mix (routage vague 6) */
  buses?: MixBus[];
  /** carte tempo : BPM à partir de ce pas du morceau (basique, par paliers) */
  tempoMap?: Array<{ step: number; bpm: number }>;
  /** carte signature : pas par mesure à partir de ce pas (export/UI) */
  timeSigMap?: Array<{ step: number; stepsPerBar: number }>;
  /** automation du master sur la timeline du morceau */
  masterAutomation?: AutomationLane[];
  fx: FxReturns;
  /** progression per pattern id, written by the harmony agent */
  chords: Record<string, ChordInfo[]>;
  crew?: CrewMeta;
  /** ids of the samples in this project's library */
  library?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SampleMeta {
  id: string;
  name: string;
  sampleRate: number;
  duration: number;
  channels: number;
  /** where it came from: import, micro, digger, resample, render */
  source: 'import' | 'mic' | 'digger' | 'resample' | 'render';
  bpm?: number;
  key?: string;
  createdAt: number;
}

/** Raw audio, independent of any AudioContext (works in tests too). */
export interface AudioData {
  sampleRate: number;
  channels: Float32Array[];
}
