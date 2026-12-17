/**
 * Moteur musique du monde profond — paramètres exploitables, pas des fiches.
 *
 * Chaque blueprint porte : échelle en cents (microtons inclus), cycle
 * rythmique et couches, progression/voicings/voice-leading, motif mélodique
 * et ornements, basse, drums, instruments/articulations, courbe de tension,
 * transitions, palette d'effets/mix numérique et seuils QC. La génération
 * est déterministe (seed), mutée/croisée, scorée (cohérence mesurée sur les
 * notes produites, nouveauté, goût appris, originalité) et évaluable en A/B
 * sur de nombreux briefs. Aucun sample protégé, aucune copie d'artiste,
 * aucun cliché culturel : les traditions sont des systèmes musicaux avec
 * contexte et provenance, pas des presets décoratifs.
 */

export interface ScaleSystem {
  name: string;
  /** Degrés en cents depuis la tonique (1200 = octave). Microtons inclus. */
  cents: number[];
  /** Montée/descente distinctes (raga aroha/avaroha), indices de degrés. */
  ascending?: number[];
  descending?: number[];
  droneDegrees: number[];
  intonation: string;
}
export interface RhythmLayer {
  role: 'kick' | 'snare' | 'hat' | 'perc' | 'clave' | 'shaker' | 'bassDrum';
  /** Pas du cycle (0..cycleSteps-1) où la couche joue. */
  steps: number[];
  velocity: [number, number];
  probability: number;
  articulation: string;
}
export interface RhythmCycle {
  name: string;
  cycleSteps: number;
  stepsPerBar: number;
  accents: number[];
  swing: number;
  humanizeMs: number;
  layers: RhythmLayer[];
}
export interface HarmonySystem {
  /** Degrés d'échelle (indices) par mesure du cycle harmonique. */
  progression: number[];
  /**
   * Fondamentales explicites en cents depuis la tonique, quand la
   * cadence sort de l'échelle mélodique (flamenco : la cadence
   * andalouse iv–III–bII–I a sa fondamentale III à 300 cents alors
   * que l'échelle phrygienne dominante porte 400 — sans ceci,
   * l'accord III naissait sur la mauvaise fondamentale).
   */
  rootCents?: number[];
  qualities: string[];
  extensions: number[][];
  voicing: { spacing: 'close' | 'open' | 'drop2' | 'quartal' | 'drone'; maxLeapSemitones: number; register: [number, number] };
  pedal: boolean;
  cadence: string;
}
export interface MelodySystem {
  motifContour: number[];
  phraseBars: number;
  callResponse: boolean;
  density: number;
  register: [number, number];
  ornaments: string[];
  ornamentProbability: number;
  leapProbability: number;
}
export interface BassSystem {
  patternSteps: number[];
  octave: number;
  glideProbability: number;
  fifthProbability: number;
  articulation: string;
  monoBelowHz: number;
}
export interface InstrumentSpec {
  role: string;
  articulation: string;
  register: [number, number];
  pan: number;
  licenceNote: string;
}
export interface MixPalette {
  reverbMix: number; reverbDecaySec: number; preDelayMs: number;
  delayDivision: number; delayFeedback: number; delayMix: number;
  chorusMix: number; saturationDrive: number;
  compression: { thresholdDb: number; ratio: number; attackMs: number; releaseBeats: number };
  width: number; monoBelowHz: number; lowCutHz: number; presenceDb: number; airDb: number;
  sidechainDb: number; loudnessTargetLufsApprox: number; ceilingDbtpApprox: number;
}
export interface ArrangementSection { name: string; bars: number; tension: number; density: number; elements: string[]; transitionIn: string }
export interface WorldBlueprint {
  id: string; name: string; culture: string; context: string;
  bpm: [number, number]; energy: [number, number];
  scale: ScaleSystem; rhythm: RhythmCycle; harmony: HarmonySystem;
  melody: MelodySystem; bass: BassSystem; instruments: InstrumentSpec[];
  arrangement: ArrangementSection[]; mix: MixPalette;
  qc: { maxPeakDbtpApprox: number; minCrestDb: number; maxDcOffset: number; correlationMin: number };
  avoid: string[]; sources: string[];
}

const L = (role: RhythmLayer['role'], steps: number[], v: [number, number], p: number, articulation: string): RhythmLayer =>
  ({ role, steps, velocity: v, probability: p, articulation });
const S = (name: string, bars: number, tension: number, density: number, elements: string[], transitionIn: string): ArrangementSection =>
  ({ name, bars, tension, density, elements, transitionIn });
const I = (role: string, articulation: string, register: [number, number], pan: number): InstrumentSpec =>
  ({ role, articulation, register, pan, licenceNote: 'synthèse/modélisation interne ou multisample licencié vérifié' });

export const WORLD_BLUEPRINTS_DEEP: WorldBlueprint[] = [
  {
    id: 'piano-nuit', name: 'Piano de nuit mélancolique', culture: 'Rap FR mélancolique (traits abstraits, aucune copie)',
    context: 'Ballade urbaine nocturne, espace pour une voix au centre.',
    bpm: [72, 86], energy: [0.3, 0.55],
    scale: { name: 'mineur naturel / dorien doux', cents: [0, 200, 300, 500, 700, 900, 1000], droneDegrees: [0, 4], intonation: '12-TET, sixte dorienne occasionnelle' },
    rhythm: { name: 'half-time espacé', cycleSteps: 32, stepsPerBar: 16, accents: [0, 8, 16, 24], swing: 0.56, humanizeMs: 9, layers: [
      L('kick', [0, 10, 16, 26], [96, 118], 0.96, 'rond, attaque douce'), L('snare', [8, 24], [92, 108], 0.98, 'sec, layer clap léger'),
      L('hat', [0, 4, 8, 12, 16, 20, 24, 28, 30], [34, 58], 0.9, 'fermé, ghost entre temps'), L('perc', [6, 22], [30, 46], 0.55, 'shaker feutré')] },
    harmony: { progression: [0, 5, 2, 6], qualities: ['m9', 'maj7', 'maj7', '6'], extensions: [[14], [11], [11], [9]], voicing: { spacing: 'open', maxLeapSemitones: 4, register: [48, 72] }, pedal: true, cadence: 'VI–VII–i suspendue' },
    melody: { motifContour: [0, 2, 1, -1, 0], phraseBars: 4, callResponse: true, density: 0.34, register: [62, 79], ornaments: ['appoggiature', 'retard'], ornamentProbability: 0.18, leapProbability: 0.12 },
    bass: { patternSteps: [0, 10, 16, 26], octave: 1, glideProbability: 0.22, fifthProbability: 0.16, articulation: '808 ronde longue, decay 1.8 s', monoBelowHz: 120 },
    instruments: [I('piano feutré', 'velours, pédale partielle', [45, 84], -0.08), I('cordes lointaines', 'legato lent', [55, 84], 0.25), I('texture pluie/vinyle', 'bruit filtré bas niveau', [0, 0], 0)],
    arrangement: [S('intro piano', 4, 0.25, 0.25, ['piano', 'texture'], 'entrée douce'), S('couplet', 8, 0.45, 0.5, ['drums', '808', 'piano'], 'kick filtré'), S('montée', 4, 0.68, 0.7, ['cordes', 'hats ouverts'], 'riser cordes'), S('drop sobre', 8, 0.8, 0.85, ['plein', 'contre-mélodie'], 'silence 1/2 temps'), S('pont', 4, 0.35, 0.3, ['piano fragmenté'], 'coupure drums'), S('outro', 4, 0.2, 0.22, ['piano', 'queue reverb'], 'fondu')],
    mix: { reverbMix: 0.3, reverbDecaySec: 3.1, preDelayMs: 38, delayDivision: 0.75, delayFeedback: 0.36, delayMix: 0.18, chorusMix: 0.12, saturationDrive: 0.18, compression: { thresholdDb: -15, ratio: 2.2, attackMs: 22, releaseBeats: 0.5 }, width: 0.88, monoBelowHz: 130, lowCutHz: 26, presenceDb: 0.7, airDb: 1.1, sidechainDb: -4, loudnessTargetLufsApprox: -14, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 8, maxDcOffset: 0.01, correlationMin: 0.3 },
    avoid: ['copie de mélodie connue', '808 qui masque le kick', 'reverb qui noie la voix'],
    sources: ['système tonal occidental mineur, pratique beatmaking contemporaine'],
  },
  {
    id: 'guitare-cloud', name: 'Guitare cloud introspective', culture: 'Cloud rap / pop mélodique mondiale',
    context: 'Arpèges aérés, émotion suspendue, hook mélodique.',
    bpm: [80, 96], energy: [0.35, 0.6],
    scale: { name: 'mineur avec sixte majeure', cents: [0, 200, 300, 500, 700, 900, 1000], droneDegrees: [0], intonation: '12-TET' },
    rhythm: { name: 'arpège 16e + batterie aérée', cycleSteps: 32, stepsPerBar: 16, accents: [0, 8, 16, 24], swing: 0.53, humanizeMs: 12, layers: [
      L('kick', [0, 8, 16, 24, 27], [88, 110], 0.94, 'souple'), L('snare', [8, 24], [84, 100], 0.97, 'layer rimshot'),
      L('hat', [2, 6, 10, 14, 18, 22, 26, 30], [30, 52], 0.88, 'ouvert léger'), L('shaker', [0, 4, 8, 12, 16, 20, 24, 28], [26, 44], 0.8, 'organique')] },
    harmony: { progression: [0, 6, 5, 6], qualities: ['m9', 'maj9', 'maj7', 'maj9'], extensions: [[14], [14], [11], [14]], voicing: { spacing: 'open', maxLeapSemitones: 3, register: [50, 74] }, pedal: false, cadence: 'VII–i douce' },
    melody: { motifContour: [0, 1, 2, 1, 0, -1], phraseBars: 2, callResponse: true, density: 0.46, register: [64, 81], ornaments: ['slide guitare', 'harmonique'], ornamentProbability: 0.22, leapProbability: 0.18 },
    bass: { patternSteps: [0, 8, 16, 24], octave: 1, glideProbability: 0.3, fifthProbability: 0.28, articulation: 'sub douce mélodique', monoBelowHz: 110 },
    instruments: [I('guitare nylon/clean', 'arpège doigté, slides', [45, 79], -0.15), I('pad brumeux', 'attaque lente', [55, 84], 0.2), I('shaker', 'main', [0, 0], 0.3)],
    arrangement: [S('arpège intro', 4, 0.3, 0.35, ['guitare', 'pad'], 'fade-in'), S('batterie progressive', 8, 0.55, 0.6, ['drums', 'basse'], 'hats d’abord'), S('refrain élargi', 8, 0.82, 0.85, ['plein', 'harmonies'], 'ouverture filtre'), S('break guitare', 4, 0.4, 0.35, ['guitare seule'], 'coupure'), S('final', 8, 0.85, 0.9, ['plein', 'contre-chant'], 'riser doux')],
    mix: { reverbMix: 0.34, reverbDecaySec: 3.6, preDelayMs: 44, delayDivision: 0.75, delayFeedback: 0.44, delayMix: 0.24, chorusMix: 0.24, saturationDrive: 0.14, compression: { thresholdDb: -16, ratio: 2, attackMs: 26, releaseBeats: 0.75 }, width: 0.95, monoBelowHz: 120, lowCutHz: 24, presenceDb: 0.5, airDb: 1.6, sidechainDb: -3, loudnessTargetLufsApprox: -14, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 9, maxDcOffset: 0.01, correlationMin: 0.25 },
    avoid: ['arpège trop quantifié', 'delay sur les temps forts', 'stéréo excessive basse'],
    sources: ['pratique cloud/pop contemporaine'],
  },
  {
    id: 'drill-sombre', name: 'Drill sombre cinématique', culture: 'Drill UK/NY et rap FR sombre (traits abstraits)',
    context: 'Tension, silences dramatiques, 808 glissante accordée.',
    bpm: [138, 146], energy: [0.7, 0.92],
    scale: { name: 'mineur phrygien occasionnel', cents: [0, 100, 300, 500, 700, 800, 1000], droneDegrees: [0], intonation: '12-TET, seconde mineure de tension' },
    rhythm: { name: 'drill syncopé', cycleSteps: 32, stepsPerBar: 16, accents: [0, 12, 16, 28], swing: 0.51, humanizeMs: 5, layers: [
      L('kick', [0, 7, 10, 16, 22, 26], [104, 127], 0.97, 'sec, syncopé'), L('snare', [12, 28], [100, 120], 0.99, 'claquant décalé'),
      L('hat', [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 31], [36, 72], 0.94, 'rolls ternaires occasionnels'), L('perc', [5, 21], [34, 52], 0.6, 'rim sec')] },
    harmony: { progression: [0, 0, 5, 0], qualities: ['m', 'm', 'maj', 'm'], extensions: [[], [], [11], []], voicing: { spacing: 'close', maxLeapSemitones: 5, register: [52, 76] }, pedal: true, cadence: 'pédale tonique tendue' },
    melody: { motifContour: [0, -1, 0, 2, 1], phraseBars: 2, callResponse: false, density: 0.4, register: [66, 84], ornaments: ['staccato cordes', 'cloche'], ornamentProbability: 0.15, leapProbability: 0.24 },
    bass: { patternSteps: [0, 6, 10, 14, 16, 22, 26, 30], octave: 1, glideProbability: 0.68, fifthProbability: 0.2, articulation: '808 glissante, portamento 60-120 ms', monoBelowHz: 140 },
    instruments: [I('cordes staccato', 'spiccato', [55, 88], -0.2), I('cloche sombre', 'attaque dure decay long', [60, 84], 0.2), I('drums secs', 'transitoires nets', [0, 0], 0)],
    arrangement: [S('tension intro', 4, 0.55, 0.4, ['cordes', 'cloche'], 'montée filtre'), S('drop', 8, 0.95, 0.95, ['plein'], 'silence avant drop'), S('couplet', 8, 0.8, 0.8, ['drums', '808'], 'variation hats'), S('coupure', 2, 0.3, 0.2, ['cloche seule'], 'stop net'), S('drop varié', 8, 0.97, 1, ['plein', 'rolls'], 'impact'), S('outro', 4, 0.4, 0.35, ['cordes'], 'fondu')],
    mix: { reverbMix: 0.16, reverbDecaySec: 1.6, preDelayMs: 24, delayDivision: 0.5, delayFeedback: 0.28, delayMix: 0.12, chorusMix: 0.05, saturationDrive: 0.34, compression: { thresholdDb: -13, ratio: 3, attackMs: 12, releaseBeats: 0.35 }, width: 0.82, monoBelowHz: 150, lowCutHz: 28, presenceDb: 1.4, airDb: 0.7, sidechainDb: -6, loudnessTargetLufsApprox: -11, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 6, maxDcOffset: 0.01, correlationMin: 0.35 },
    avoid: ['808 hors tonalité', 'hats fatigants aigus', 'densité sans respiration'],
    sources: ['pratique drill contemporaine'],
  },
  {
    id: 'afrobeat', name: 'Afrobeat / amapiano', culture: 'Afrique de l’Ouest et Afrique du Sud',
    context: 'Groove collectif, polyrhythmie, réponses cuivres/guitares, log drum.',
    bpm: [102, 116], energy: [0.62, 0.88],
    scale: { name: 'majeur / mixolydien', cents: [0, 200, 400, 500, 700, 900, 1000], droneDegrees: [0, 4], intonation: '12-TET, septième mineure funk' },
    rhythm: { name: 'polyrhythmie 3+2 sur 16 pas', cycleSteps: 32, stepsPerBar: 16, accents: [0, 6, 12, 16, 22, 28], swing: 0.54, humanizeMs: 10, layers: [
      L('kick', [0, 8, 16, 24], [92, 114], 0.95, 'souple rond'), L('snare', [8, 24], [80, 100], 0.9, 'rim/clap'),
      L('shaker', [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30], [30, 54], 0.96, 'continu accentué 3+2'),
      L('perc', [3, 6, 11, 14, 19, 22, 27, 30], [42, 70], 0.92, 'congas/shekeré interlocking'), L('hat', [4, 12, 20, 28], [34, 56], 0.85, 'ouvert sur contretemps')] },
    harmony: { progression: [0, 3, 4, 3], qualities: ['maj9', 'maj9', '7', 'maj9'], extensions: [[14], [14], [10], [14]], voicing: { spacing: 'open', maxLeapSemitones: 4, register: [50, 74] }, pedal: false, cadence: 'boucle I–IV–V' },
    melody: { motifContour: [0, 2, 4, 2, 1, 0], phraseBars: 2, callResponse: true, density: 0.52, register: [62, 82], ornaments: ['réponse cuivres', 'riff guitare'], ornamentProbability: 0.25, leapProbability: 0.2 },
    bass: { patternSteps: [0, 6, 8, 14, 16, 22, 24, 30], octave: 1, glideProbability: 0.35, fifthProbability: 0.34, articulation: 'log drum / basse ronde syncopée', monoBelowHz: 120 },
    instruments: [I('guitares rythmiques', 'muted interlocking', [50, 79], -0.35), I('cuivres', 'stabs courts réponses', [58, 84], 0.3), I('percussions', 'congas, shekeré', [0, 0], 0.15)],
    arrangement: [S('groove rythmique', 8, 0.55, 0.65, ['percussions', 'guitares', 'basse'], 'shaker seul'), S('cuivres réponse', 8, 0.78, 0.85, ['cuivres', 'chant tag'], 'appel'), S('break percussions', 4, 0.6, 0.55, ['percussions', 'log drum'], 'drop harmonie'), S('final collectif', 8, 0.9, 0.95, ['plein'], 'montée cuivres')],
    mix: { reverbMix: 0.2, reverbDecaySec: 1.9, preDelayMs: 28, delayDivision: 0.75, delayFeedback: 0.3, delayMix: 0.14, chorusMix: 0.08, saturationDrive: 0.2, compression: { thresholdDb: -14, ratio: 2.5, attackMs: 16, releaseBeats: 0.45 }, width: 0.94, monoBelowHz: 125, lowCutHz: 26, presenceDb: 1, airDb: 1, sidechainDb: -3.5, loudnessTargetLufsApprox: -12, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 7, maxDcOffset: 0.01, correlationMin: 0.3 },
    avoid: ['clichés “tribaux”', 'samples sacrés sans contexte', 'polyrhythmie quantifiée raide'],
    sources: ['traditions afrobeat/afropop et amapiano, paramètres de groove génériques'],
  },
  {
    id: 'maghreb-levant', name: 'Maghreb / Levant (maqâm)', culture: 'Maghreb, Levant, musique arabe savante et populaire',
    context: 'Mélodie modale microtonale, bourdon, modulations de maqâm, iqa’at.',
    bpm: [80, 120], energy: [0.35, 0.75],
    scale: { name: 'maqâm bayati (quart de ton)', cents: [0, 150, 300, 500, 700, 800, 1000], droneDegrees: [0, 4], intonation: 'seconde demi-bémol ~150 cents, ne pas quantifier en 12-TET' },
    rhythm: { name: 'iqa maqsum 4/4 (D T T D T)', cycleSteps: 16, stepsPerBar: 16, accents: [0, 4, 8, 12], swing: 0.5, humanizeMs: 8, layers: [
      L('perc', [0, 4, 6, 8, 12], [70, 104], 0.97, 'darbuka dum/tek'), L('shaker', [0, 2, 4, 6, 8, 10, 12, 14], [24, 42], 0.82, 'riq jingles'),
      L('kick', [0, 8], [70, 92], 0.7, 'discret si fusion'), L('hat', [4, 12], [28, 44], 0.6, 'léger')] },
    harmony: { progression: [0, 0, 3, 0], qualities: ['drone', 'drone', 'maj', 'drone'], extensions: [[], [], [11], []], voicing: { spacing: 'drone', maxLeapSemitones: 3, register: [48, 72] }, pedal: true, cadence: 'retour au qarar (tonique)' },
    melody: { motifContour: [0, 1, 2, 1, 0, -1, 0], phraseBars: 4, callResponse: true, density: 0.44, register: [62, 84], ornaments: ['mordent', 'glissando oud', 'vibrato tardif'], ornamentProbability: 0.34, leapProbability: 0.14 },
    bass: { patternSteps: [0, 8], octave: 1, glideProbability: 0.12, fifthProbability: 0.4, articulation: 'bourdon tonique/quinte', monoBelowHz: 110 },
    instruments: [I('oud', 'pincé, glissandi microtonaux', [45, 79], -0.12), I('qanun', 'tremolo, mandals', [55, 88], 0.18), I('ney', 'souffle, vibrato', [60, 88], 0.05), I('darbuka/riq', 'dum tek ka', [0, 0], 0)],
    arrangement: [S('taqsim inspiré', 4, 0.35, 0.3, ['oud libre', 'bourdon'], 'rubato'), S('thème maqsum', 8, 0.62, 0.65, ['ensemble', 'iqa'], 'entrée darbuka'), S('modulation', 8, 0.78, 0.75, ['qanun', 'cordes'], 'jins supérieur'), S('final', 8, 0.85, 0.85, ['plein', 'réponses'], 'retour qarar')],
    mix: { reverbMix: 0.26, reverbDecaySec: 2.6, preDelayMs: 36, delayDivision: 1, delayFeedback: 0.26, delayMix: 0.1, chorusMix: 0.04, saturationDrive: 0.1, compression: { thresholdDb: -17, ratio: 1.8, attackMs: 30, releaseBeats: 0.8 }, width: 0.8, monoBelowHz: 110, lowCutHz: 24, presenceDb: 0.6, airDb: 0.8, sidechainDb: -2, loudnessTargetLufsApprox: -15, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 10, maxDcOffset: 0.01, correlationMin: 0.35 },
    avoid: ['appropriation sacrée', 'exotisme décoratif', 'quantification 12-TET forcée'],
    sources: ['théorie des maqâmât et iqa’at, paramètres génériques documentés'],
  },
  {
    id: 'inde', name: 'Inde (raga/tala)', culture: 'Musique classique hindoustanie',
    context: 'Raga mélodique sur bourdon, cycle tala, développement graduel.',
    bpm: [70, 130], energy: [0.3, 0.8],
    scale: { name: 'raga type bhairavi (aroha/avaroha)', cents: [0, 100, 300, 500, 700, 800, 1000], ascending: [0, 1, 2, 3, 4, 5, 6], descending: [6, 5, 4, 3, 2, 1, 0], droneDegrees: [0, 4], intonation: 'shruti, gamaka (glissements) essentiels' },
    rhythm: { name: 'teental 16 matra (4+4+4+4)', cycleSteps: 16, stepsPerBar: 16, accents: [0, 4, 8, 12], swing: 0.5, humanizeMs: 7, layers: [
      L('perc', [0, 2, 4, 6, 8, 10, 12, 14], [52, 88], 0.94, 'tabla theka, sam accentué'), L('shaker', [0, 8], [20, 34], 0.6, 'manjira discret')] },
    harmony: { progression: [0, 0, 0, 0], qualities: ['drone', 'drone', 'drone', 'drone'], extensions: [[], [], [], []], voicing: { spacing: 'drone', maxLeapSemitones: 2, register: [45, 65] }, pedal: true, cadence: 'résolution sur sam' },
    melody: { motifContour: [0, 1, 2, 3, 2, 1, 0], phraseBars: 4, callResponse: true, density: 0.42, register: [60, 86], ornaments: ['meend (glissé)', 'gamak', 'kan'], ornamentProbability: 0.42, leapProbability: 0.1 },
    bass: { patternSteps: [0], octave: 1, glideProbability: 0.05, fifthProbability: 0.5, articulation: 'tanpura Sa-Pa-Sa continu', monoBelowHz: 100 },
    instruments: [I('sitar/sarod', 'meend, chikari', [48, 84], -0.1), I('bansuri', 'souffle, gamaka', [62, 91], 0.12), I('tabla', 'theka, bols', [0, 0], 0.05), I('tanpura', 'bourdon cyclique', [40, 64], 0)],
    arrangement: [S('alap', 4, 0.25, 0.22, ['mélodie libre', 'tanpura'], 'sans pulse'), S('jor', 4, 0.45, 0.4, ['pulse régulier'], 'entrée pulse'), S('gat teental', 8, 0.7, 0.7, ['tabla', 'thème'], 'sam'), S('jhala', 8, 0.9, 0.92, ['rapide', 'chikari'], 'accélération')],
    mix: { reverbMix: 0.24, reverbDecaySec: 2.8, preDelayMs: 40, delayDivision: 1, delayFeedback: 0.22, delayMix: 0.08, chorusMix: 0.03, saturationDrive: 0.08, compression: { thresholdDb: -18, ratio: 1.6, attackMs: 34, releaseBeats: 1 }, width: 0.76, monoBelowHz: 100, lowCutHz: 22, presenceDb: 0.4, airDb: 0.6, sidechainDb: -1.5, loudnessTargetLufsApprox: -16, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 11, maxDcOffset: 0.01, correlationMin: 0.4 },
    avoid: ['raga réduit à une gamme exotique', 'bourdon instable', 'ornements supprimés'],
    sources: ['théorie raga/tala, paramètres génériques'],
  },
  {
    id: 'asie-est', name: 'Asie de l’Est / gamelan', culture: 'Chine, Japon, Indonésie (traditions distinctes)',
    context: 'Hétérophonie, silences, cycles colotomiques gamelan en variante.',
    bpm: [70, 110], energy: [0.28, 0.65],
    scale: { name: 'pentatonique / pelog approché', cents: [0, 165, 335, 520, 670, 785, 1015], droneDegrees: [0, 3], intonation: 'pelog non-tempéré selon ensemble ; valeurs indicatives, accorder à l’ensemble réel' },
    rhythm: { name: 'colotomie cycle 16, gong final', cycleSteps: 16, stepsPerBar: 16, accents: [0, 15], swing: 0.5, humanizeMs: 9, layers: [
      L('perc', [0, 4, 8, 12, 15], [46, 84], 0.92, 'kenong/kempul, gong sur 15'), L('shaker', [2, 6, 10, 14], [22, 38], 0.7, 'subdivision douce'),
      L('hat', [0, 8], [24, 40], 0.55, 'discret si fusion')] },
    harmony: { progression: [0, 3, 0, 4], qualities: ['drone', 'maj', 'drone', 'maj'], extensions: [[], [11], [], [11]], voicing: { spacing: 'quartal', maxLeapSemitones: 5, register: [52, 76] }, pedal: true, cadence: 'gong de fin de cycle' },
    melody: { motifContour: [0, 2, 1, 3, 2, 0], phraseBars: 4, callResponse: true, density: 0.36, register: [62, 86], ornaments: ['hétérophonie', 'silence expressif', 'tremolo koto'], ornamentProbability: 0.28, leapProbability: 0.16 },
    bass: { patternSteps: [0, 15], octave: 1, glideProbability: 0.08, fifthProbability: 0.3, articulation: 'gong grave de cycle', monoBelowHz: 100 },
    instruments: [I('koto/guzheng', 'pincé, glissandi', [50, 86], -0.18), I('shakuhachi/erhu', 'souffle/archet expressif', [58, 88], 0.14), I('métallophones', 'amortissement main', [55, 88], 0.05)],
    arrangement: [S('espace', 4, 0.28, 0.25, ['motif seul', 'silences'], 'entrée lente'), S('cycle', 8, 0.52, 0.55, ['colotomie', 'hétérophonie'], 'gong'), S('variation', 8, 0.7, 0.72, ['subdivisions'], 'densification'), S('retour', 4, 0.35, 0.32, ['motif', 'gong final'], 'raréfaction')],
    mix: { reverbMix: 0.28, reverbDecaySec: 3.2, preDelayMs: 42, delayDivision: 1, delayFeedback: 0.24, delayMix: 0.09, chorusMix: 0.05, saturationDrive: 0.07, compression: { thresholdDb: -18, ratio: 1.7, attackMs: 32, releaseBeats: 0.9 }, width: 0.84, monoBelowHz: 105, lowCutHz: 22, presenceDb: 0.5, airDb: 0.9, sidechainDb: -1.5, loudnessTargetLufsApprox: -16, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 11, maxDcOffset: 0.01, correlationMin: 0.35 },
    avoid: ['cliché pentatonique générique', 'confondre traditions distinctes'],
    sources: ['colotomie gamelan et modes d’Asie de l’Est, paramètres génériques'],
  },
  {
    id: 'latin-caraibes', name: 'Latin / Caraïbes', culture: 'Cuba, Porto Rico, Caraïbes, Amérique latine',
    context: 'Clave structurante, montuno, cuivres en réponses, basse syncopée.',
    bpm: [84, 110], energy: [0.6, 0.9],
    scale: { name: 'majeur / mineur dansant', cents: [0, 200, 400, 500, 700, 900, 1100], droneDegrees: [0, 4], intonation: '12-TET' },
    rhythm: { name: 'son clave 3-2 (2 mesures)', cycleSteps: 32, stepsPerBar: 16, accents: [0, 6, 12, 20, 24], swing: 0.52, humanizeMs: 8, layers: [
      L('clave', [0, 6, 12, 20, 24], [76, 98], 0.99, 'clave 3-2 structurante'), L('perc', [0, 4, 8, 12, 16, 20, 24, 28], [48, 78], 0.94, 'congas tumbao'),
      L('shaker', [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30], [28, 50], 0.95, 'maracas/güiro'),
      L('kick', [0, 10, 16, 26], [86, 108], 0.88, 'complémentaire basse'), L('snare', [4, 12, 20, 28], [62, 86], 0.8, 'cascara timbales')] },
    harmony: { progression: [1, 4, 0, 5], qualities: ['m7', '7', 'maj9', 'maj7'], extensions: [[10], [10], [14], [11]], voicing: { spacing: 'open', maxLeapSemitones: 4, register: [52, 76] }, pedal: false, cadence: 'ii–V–I' },
    melody: { motifContour: [0, 2, 4, 3, 2, 1], phraseBars: 2, callResponse: true, density: 0.55, register: [62, 84], ornaments: ['montuno piano', 'cuivres mambo'], ornamentProbability: 0.3, leapProbability: 0.22 },
    bass: { patternSteps: [6, 14, 22, 30], octave: 1, glideProbability: 0.15, fifthProbability: 0.36, articulation: 'tumbao anticipé, jamais sur le 1', monoBelowHz: 125 },
    instruments: [I('piano montuno', 'guajeo syncopé', [52, 84], -0.12), I('cuivres', 'mambo stabs', [58, 86], 0.28), I('congas', 'tumbao', [0, 0], 0.1)],
    arrangement: [S('intro clave', 4, 0.45, 0.5, ['clave', 'percussions'], 'clave seule'), S('montuno', 8, 0.7, 0.75, ['piano', 'basse tumbao'], 'entrée montuno'), S('mambo', 8, 0.9, 0.95, ['cuivres', 'plein'], 'appel cuivres'), S('break', 4, 0.55, 0.5, ['percussions'], 'drop harmonie'), S('final', 8, 0.92, 0.98, ['plein'], 'montée')],
    mix: { reverbMix: 0.18, reverbDecaySec: 1.8, preDelayMs: 26, delayDivision: 0.5, delayFeedback: 0.26, delayMix: 0.11, chorusMix: 0.06, saturationDrive: 0.18, compression: { thresholdDb: -14, ratio: 2.6, attackMs: 15, releaseBeats: 0.4 }, width: 0.9, monoBelowHz: 130, lowCutHz: 26, presenceDb: 1.1, airDb: 0.9, sidechainDb: -3, loudnessTargetLufsApprox: -12, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 7, maxDcOffset: 0.01, correlationMin: 0.32 },
    avoid: ['mélanger les claves au hasard', 'basse sur le temps 1 en tumbao'],
    sources: ['clave son et tumbao, paramètres génériques'],
  },
  {
    // id historique conservé (référencé partout) ; le contenu est le
    // flamenco seul — celtique et balkan ont leurs blueprints propres.
    // Mélanger les trois traditions donnait rolls de fiddle et accents
    // aksak sur un compás (verdict d'écoute Lorenzo 2026-12-17).
    id: 'flamenco-celtique-balkan', name: 'Flamenco (compás 12 temps)', culture: 'Andalousie (gitans calé, cante/toque/baile)',
    context: 'Palos en 12 temps (soleá lente et grave, bulerías rapide de fiesta) : compás accents 3-6-8-10-12, mode flamenco, cadence andalouse, guitare rasgueado/picado, palmas et cajón. Un pas moteur = double-croche : un temps du compás = 2 pas, donc bpm moteur 52 ≈ 104 temps/min (soleá), 105 ≈ 210 (bulerías).',
    bpm: [50, 110], energy: [0.45, 0.95],
    scale: { name: 'mode flamenco (phrygien, tierce majeure sur la tonique)', cents: [0, 100, 400, 500, 700, 800, 1000], droneDegrees: [0], intonation: '12-TET, 1 b2 (b3/3) 4 5 b6 b7 — la tierce mineure vit hors accord de tonique' },
    rhythm: { name: 'compás flamenco 12 temps (accents 3-6-8-10-12)', cycleSteps: 24, stepsPerBar: 12, accents: [4, 10, 14, 18, 22], swing: 0.5, humanizeMs: 7, layers: [
      // Toutes les couches portent le compás : palmas sur les accents,
      // cajón grave sur 3/8/12, cajón claqué sur 6/10, palmas sordas
      // feutrées sur les temps. Aucune couche ne marque 1/4/7 (l'ancien
      // kick 1-7 + snare 4-10 imposait un backbeat contre le compás).
      L('perc', [4, 10, 14, 18, 22], [84, 112], 0.98, 'palmas claras accents compás'),
      L('shaker', [0, 2, 6, 8, 12, 16, 20], [16, 30], 0.8, 'palmas sordas temps faibles'),
      L('kick', [4, 14, 22], [70, 92], 0.85, 'cajón grave 3-8-12'), L('snare', [10, 18], [62, 84], 0.85, 'cajón claqué 6-10')] },
    harmony: { progression: [3, 2, 1, 0], rootCents: [500, 300, 100, 0], qualities: ['m', 'maj', 'maj', 'maj'], extensions: [[], [], [], []], voicing: { spacing: 'close', maxLeapSemitones: 4, register: [43, 69] }, pedal: false, cadence: 'andalouse iv–III–bII–I (Am–G–F–E por arriba), remate bII–I sur le temps 10' },
    melody: { motifContour: [0, -1, 0, 1, 0, -1, 0], phraseBars: 2, callResponse: true, density: 0.62, register: [55, 79], ornaments: ['picado', 'ligado', 'mordente flamenco', 'rasgueado'], ornamentProbability: 0.3, leapProbability: 0.14 },
    bass: { patternSteps: [4, 14, 22], octave: 0, glideProbability: 0, fifthProbability: 0.22, articulation: 'basses de guitare sur les accents 3-8-12, fondamentale de la cadence', monoBelowHz: 115 },
    instruments: [I('guitare flamenca', 'rasgueado, picado, golpe', [40, 76], -0.1), I('guitare flamenca réponse', 'falseta, alzapúa, ligado', [43, 74], 0.16), I('palmas/cajón', 'compás', [0, 0], 0)],
    arrangement: [S('llamada', 4, 0.5, 0.55, ['guitare', 'palmas'], 'llamada'), S('falseta', 8, 0.75, 0.8, ['picado', 'réponses'], 'falseta'), S('silence', 2, 0.4, 0.35, ['palmas seules'], 'silence compás'), S('cierre', 8, 0.9, 0.95, ['plein', 'remate'], 'cierre')],
    mix: { reverbMix: 0.16, reverbDecaySec: 1.6, preDelayMs: 24, delayDivision: 0.5, delayFeedback: 0.14, delayMix: 0.04, chorusMix: 0, saturationDrive: 0.1, compression: { thresholdDb: -15, ratio: 2.2, attackMs: 18, releaseBeats: 0.5 }, width: 0.8, monoBelowHz: 115, lowCutHz: 24, presenceDb: 1.1, airDb: 0.6, sidechainDb: -1.5, loudnessTargetLufsApprox: -14, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 9, maxDcOffset: 0.01, correlationMin: 0.34 },
    avoid: ['réduire une tradition à un preset', 'accents compás faux', 'backbeat 4/4 sous un compás', 'accord III sur la tierce majeure de l’échelle'],
    sources: ['compás 12 temps accents 3-6-8-10-12 (3+3+2+2+2), mode flamenco 1 b2 (b3/3) 4 5 b6 b7, cadence andalouse Am–G–F–E, remate sur le 10, soleá lente / bulerías rapide — grammaire générique documentée'],
  },
  {
    id: 'jazz-classique', name: 'Jazz / classique / cinématique', culture: 'Jazz, musique savante occidentale, film',
    context: 'Harmonie fonctionnelle, voicings, contrepoint, dynamique large.',
    bpm: [60, 180], energy: [0.3, 0.9],
    scale: { name: 'modes / harmonie fonctionnelle', cents: [0, 200, 400, 500, 700, 900, 1100], droneDegrees: [0], intonation: '12-TET, tempérament selon contexte' },
    rhythm: { name: 'swing ride / rubato', cycleSteps: 32, stepsPerBar: 16, accents: [0, 8, 16, 24], swing: 0.64, humanizeMs: 11, layers: [
      L('hat', [0, 6, 8, 14, 16, 22, 24, 30], [34, 58], 0.92, 'ride swing ding-ding-da'), L('snare', [8, 24], [54, 80], 0.85, 'comping balais'),
      L('kick', [0, 16], [58, 84], 0.8, 'feathering'), L('perc', [4, 12, 20, 28], [26, 44], 0.6, 'charleston pied')] },
    harmony: { progression: [1, 4, 0, 5], qualities: ['m9', '13', 'maj9', 'maj7'], extensions: [[14], [21], [14], [11]], voicing: { spacing: 'drop2', maxLeapSemitones: 3, register: [50, 76] }, pedal: false, cadence: 'ii–V–I avec substitutions' },
    melody: { motifContour: [0, 2, 3, 2, 4, 3, 2, 0], phraseBars: 4, callResponse: true, density: 0.5, register: [60, 86], ornaments: ['appoggiatures', 'enclosures', 'contrepoint'], ornamentProbability: 0.3, leapProbability: 0.26 },
    bass: { patternSteps: [0, 4, 8, 12, 16, 20, 24, 28], octave: 1, glideProbability: 0.08, fifthProbability: 0.42, articulation: 'walking bass chromatique', monoBelowHz: 120 },
    instruments: [I('piano', 'voicings drop2, comping', [45, 88], -0.15), I('contrebasse', 'pizz walking', [36, 64], 0), I('cordes/bois/cuivres', 'legato orchestral', [50, 91], 0.15)],
    arrangement: [S('thème', 8, 0.5, 0.6, ['head', 'rythmique'], 'pickup'), S('développement', 16, 0.75, 0.8, ['solos', 'comping'], 'chorus'), S('climax', 8, 0.92, 0.95, ['plein orchestre'], 'montée harmonique'), S('coda', 4, 0.35, 0.4, ['thème fragmenté'], 'ritardando')],
    mix: { reverbMix: 0.22, reverbDecaySec: 2.4, preDelayMs: 34, delayDivision: 1, delayFeedback: 0.2, delayMix: 0.07, chorusMix: 0.04, saturationDrive: 0.1, compression: { thresholdDb: -17, ratio: 1.9, attackMs: 28, releaseBeats: 0.8 }, width: 0.86, monoBelowHz: 115, lowCutHz: 22, presenceDb: 0.6, airDb: 0.7, sidechainDb: -2, loudnessTargetLufsApprox: -16, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 10, maxDcOffset: 0.01, correlationMin: 0.36 },
    avoid: ['compression qui écrase la dynamique', 'voicings boueux graves'],
    sources: ['harmonie jazz/classique, paramètres génériques'],
  },
  {
    id: 'electro-rock-pop', name: 'Électronique, rock, pop, R&B mondial', culture: 'Pop mondiale contemporaine',
    context: 'Hook mémorable, structure radio, groove club ou half-time.',
    bpm: [90, 140], energy: [0.55, 0.95],
    scale: { name: 'majeur / mineur hook', cents: [0, 200, 400, 500, 700, 900, 1100], droneDegrees: [0], intonation: '12-TET' },
    rhythm: { name: 'four-on-floor / half-time', cycleSteps: 32, stepsPerBar: 16, accents: [0, 8, 16, 24], swing: 0.51, humanizeMs: 4, layers: [
      L('kick', [0, 4, 8, 12, 16, 20, 24, 28], [104, 127], 0.99, 'four-on-floor'), L('snare', [8, 24], [96, 118], 0.98, 'clap layer'),
      L('hat', [2, 6, 10, 14, 18, 22, 26, 30], [40, 66], 0.95, 'offbeat ouvert'), L('perc', [7, 15, 23, 31], [34, 54], 0.7, 'shaker lift')] },
    harmony: { progression: [0, 4, 5, 3], qualities: ['maj', 'maj', 'm', 'maj'], extensions: [[11], [], [10], [11]], voicing: { spacing: 'open', maxLeapSemitones: 4, register: [52, 76] }, pedal: false, cadence: 'I–V–vi–IV et variantes' },
    melody: { motifContour: [0, 2, 4, 2, 0, 2], phraseBars: 2, callResponse: true, density: 0.5, register: [64, 84], ornaments: ['hook répété', 'harmonies tierces'], ornamentProbability: 0.16, leapProbability: 0.2 },
    bass: { patternSteps: [2, 6, 10, 14, 18, 22, 26, 30], octave: 1, glideProbability: 0.18, fifthProbability: 0.25, articulation: 'offbeat sidechainé', monoBelowHz: 135 },
    instruments: [I('synthés', 'supersaw/pluck', [52, 88], 0.1), I('guitares', 'rythmique muted', [48, 79], -0.3), I('batterie', 'punch moderne', [0, 0], 0)],
    arrangement: [S('intro', 4, 0.4, 0.45, ['hook filtré'], 'fade'), S('couplet', 8, 0.58, 0.62, ['groove', 'voix tag'], 'drop léger'), S('pré-refrain', 4, 0.75, 0.78, ['montée'], 'riser'), S('refrain', 8, 0.95, 0.98, ['plein', 'hook'], 'impact'), S('pont', 4, 0.5, 0.5, ['harmonie seule'], 'coupure'), S('final', 8, 0.97, 1, ['plein + harmonies'], 'montée')],
    mix: { reverbMix: 0.2, reverbDecaySec: 2, preDelayMs: 28, delayDivision: 0.75, delayFeedback: 0.34, delayMix: 0.15, chorusMix: 0.14, saturationDrive: 0.24, compression: { thresholdDb: -13, ratio: 3, attackMs: 14, releaseBeats: 0.4 }, width: 0.92, monoBelowHz: 140, lowCutHz: 28, presenceDb: 1.3, airDb: 1.2, sidechainDb: -5, loudnessTargetLufsApprox: -11, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 6, maxDcOffset: 0.01, correlationMin: 0.32 },
    avoid: ['copie de production identifiable', 'sidechain qui pompe la voix'],
    sources: ['pratique pop/électro contemporaine'],
  },
  {
    // Amapiano séparé de l'afrobeat : log drum, accords jazzy, groove 112 BPM.
    id: 'amapiano', name: 'Amapiano', culture: 'Afrique du Sud (townships, house/deep house locale)',
    context: 'Log drum mélodique, percussions shaker, accords jazzy en boucle, montée patiente.',
    bpm: [108, 116], energy: [0.55, 0.85],
    scale: { name: 'mineur / dorien jazzy', cents: [0, 200, 300, 500, 700, 900, 1000], droneDegrees: [0], intonation: '12-TET' },
    rhythm: { name: 'amapiano 4/4 shaker + log drum', cycleSteps: 32, stepsPerBar: 16, accents: [0, 8, 16, 24], swing: 0.53, humanizeMs: 8, layers: [
      L('kick', [0, 8, 16, 24], [92, 112], 0.95, 'doux rond'), L('shaker', [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30], [28, 50], 0.96, 'continu accentué'),
      L('perc', [6, 14, 22, 30], [40, 64], 0.9, 'percussions interlocking'), L('hat', [4, 12, 20, 28], [32, 52], 0.85, 'ouvert contretemps'),
      L('snare', [8, 24], [60, 84], 0.7, 'rim discret')] },
    harmony: { progression: [0, 3, 5, 6], qualities: ['m9', 'm9', 'maj9', '7'], extensions: [[14], [14], [14], [10]], voicing: { spacing: 'open', maxLeapSemitones: 3, register: [50, 74] }, pedal: false, cadence: 'boucle jazzy sans résolution forcée' },
    melody: { motifContour: [0, 2, 1, 0, -1, 0], phraseBars: 2, callResponse: true, density: 0.42, register: [62, 82], ornaments: ['riff piano', 'réponse percussions'], ornamentProbability: 0.2, leapProbability: 0.16 },
    bass: { patternSteps: [0, 6, 10, 16, 22, 26], octave: 1, glideProbability: 0.55, fifthProbability: 0.3, articulation: 'log drum mélodique, pitch bend descendant', monoBelowHz: 125 },
    instruments: [I('log drum', 'sine pitch-enveloppée', [36, 60], 0), I('piano jazzy', 'accords 9e feutrés', [50, 79], -0.15), I('shaker/percussions', 'main, interlocking', [0, 0], 0.2)],
    arrangement: [S('intro accords', 8, 0.4, 0.45, ['piano', 'shaker'], 'fade'), S('log drum entre', 8, 0.68, 0.7, ['log drum', 'percussions'], 'drop doux'), S('montée', 8, 0.85, 0.88, ['plein', 'riffs'], 'densification'), S('respiration', 4, 0.5, 0.5, ['accords seuls'], 'retrait log drum'), S('final', 8, 0.9, 0.95, ['plein'], 'retour log drum')],
    mix: { reverbMix: 0.18, reverbDecaySec: 1.8, preDelayMs: 26, delayDivision: 0.75, delayFeedback: 0.3, delayMix: 0.12, chorusMix: 0.1, saturationDrive: 0.16, compression: { thresholdDb: -14, ratio: 2.4, attackMs: 18, releaseBeats: 0.5 }, width: 0.9, monoBelowHz: 125, lowCutHz: 26, presenceDb: 0.8, airDb: 1, sidechainDb: -3, loudnessTargetLufsApprox: -12, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 7, maxDcOffset: 0.01, correlationMin: 0.3 },
    avoid: ['confondre amapiano et afrobeat', 'log drum hors tonalité', 'samples de voix non licenciés'],
    sources: ['pratique amapiano sud-africaine contemporaine, paramètres génériques'],
  },
  {
    // Gamelan séparé d'Asie de l'Est : colotomie et accord propre à l'ensemble.
    id: 'gamelan', name: 'Gamelan (Java/Bali)', culture: 'Indonésie — ensembles gamelan javanais et balinais (distincts)',
    context: 'Cycles colotomiques ponctués par les gongs, hétérophonie, accord propre à chaque ensemble.',
    bpm: [60, 120], energy: [0.3, 0.75],
    scale: { name: 'pelog/slendro approchés', cents: [0, 165, 335, 520, 670, 785, 1015], droneDegrees: [0, 3], intonation: 'accord non-tempéré propre à l’ensemble réel ; valeurs indicatives, jamais « la » gamme gamelan' },
    rhythm: { name: 'colotomie cycle 16, gong ageng final', cycleSteps: 16, stepsPerBar: 16, accents: [0, 15], swing: 0.5, humanizeMs: 6, layers: [
      L('perc', [0, 4, 8, 12, 15], [48, 86], 0.94, 'kenong/kempul, gong sur 15'), L('shaker', [2, 6, 10, 14], [22, 38], 0.7, 'subdivision douce'),
      L('hat', [0, 8], [24, 40], 0.5, 'discret si fusion')] },
    harmony: { progression: [0, 3, 0, 4], qualities: ['drone', 'maj', 'drone', 'maj'], extensions: [[], [11], [], [11]], voicing: { spacing: 'quartal', maxLeapSemitones: 5, register: [52, 76] }, pedal: true, cadence: 'gong de fin de cycle (seleh)' },
    melody: { motifContour: [0, 2, 1, 3, 2, 0], phraseBars: 4, callResponse: true, density: 0.38, register: [62, 86], ornaments: ['hétérophonie', 'décoration saron', 'silence'], ornamentProbability: 0.3, leapProbability: 0.14 },
    bass: { patternSteps: [0, 15], octave: 1, glideProbability: 0.05, fifthProbability: 0.3, articulation: 'gong grave de cycle', monoBelowHz: 100 },
    instruments: [I('métallophones (saron/gender)', 'amortissement main, paires ombak', [55, 88], 0.05), I('kenong/kempul', 'ponctuation colotomique', [50, 76], -0.15), I('gong ageng', 'cycle final', [36, 55], 0)],
    arrangement: [S('buka (ouverture)', 2, 0.35, 0.35, ['motif seul'], 'entrée lente'), S('cycle colotomique', 8, 0.55, 0.6, ['métallophones', 'gongs'], 'gong'), S('densification (irama)', 8, 0.75, 0.8, ['subdivisions'], 'accélération des strates'), S('retour', 4, 0.4, 0.4, ['motif', 'gong final'], 'raréfaction')],
    mix: { reverbMix: 0.26, reverbDecaySec: 3, preDelayMs: 40, delayDivision: 1, delayFeedback: 0.22, delayMix: 0.08, chorusMix: 0.04, saturationDrive: 0.06, compression: { thresholdDb: -18, ratio: 1.7, attackMs: 32, releaseBeats: 0.9 }, width: 0.84, monoBelowHz: 105, lowCutHz: 22, presenceDb: 0.5, airDb: 0.9, sidechainDb: -1.5, loudnessTargetLufsApprox: -16, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 11, maxDcOffset: 0.01, correlationMin: 0.35 },
    avoid: ['présenter pelog/slendro comme des gammes universelles', 'répertoire cérémoniel/sacré sans contexte ni autorisation', 'quantifier l’ombak (battement des paires)'],
    sources: ['colotomie et systèmes pelog/slendro, paramètres génériques documentés'],
  },
  {
    id: 'celtique', name: 'Celtique (reel/jig)', culture: 'Irlande, Écosse, Bretagne (traditions distinctes)',
    context: 'Reel 4/4 ou jig 6/8, bourdon, ornementation fiddle/flûte, danse.',
    bpm: [100, 140], energy: [0.6, 0.9],
    scale: { name: 'dorien / mixolydien', cents: [0, 200, 300, 500, 700, 900, 1000], droneDegrees: [0, 4], intonation: '12-TET, justesse de bourdon' },
    rhythm: { name: 'reel 16 pas, accents danse', cycleSteps: 16, stepsPerBar: 16, accents: [0, 4, 8, 12], swing: 0.52, humanizeMs: 7, layers: [
      L('perc', [0, 4, 8, 12], [58, 88], 0.92, 'bodhrán'), L('shaker', [0, 2, 4, 6, 8, 10, 12, 14], [26, 46], 0.88, 'subdivision danse'),
      L('kick', [0, 8], [64, 88], 0.65, 'discret si fusion')] },
    harmony: { progression: [0, 6, 3, 0], qualities: ['m', 'maj', 'maj', 'm'], extensions: [[], [11], [11], []], voicing: { spacing: 'open', maxLeapSemitones: 4, register: [50, 74] }, pedal: true, cadence: 'VII–i dorienne' },
    melody: { motifContour: [0, 2, 4, 2, 1, 2, 0], phraseBars: 2, callResponse: true, density: 0.62, register: [62, 88], ornaments: ['rolls', 'cuts', 'crans'], ornamentProbability: 0.36, leapProbability: 0.22 },
    bass: { patternSteps: [0, 8], octave: 1, glideProbability: 0.06, fifthProbability: 0.45, articulation: 'bourdon tonique/quinte', monoBelowHz: 110 },
    instruments: [I('fiddle', 'rolls, coups d’archet danse', [55, 88], -0.15), I('flûte/tin whistle', 'ornements doigts', [62, 91], 0.15), I('bodhrán/bouzouki', 'accompagnement rythmique', [45, 72], 0)],
    arrangement: [S('thème A', 8, 0.65, 0.7, ['fiddle', 'bourdon'], 'pickup'), S('thème B', 8, 0.8, 0.85, ['plein'], 'variation'), S('break', 4, 0.5, 0.5, ['flûte seule'], 'retrait'), S('final danse', 8, 0.92, 0.95, ['plein', 'ornements'], 'accélération légère')],
    mix: { reverbMix: 0.18, reverbDecaySec: 1.8, preDelayMs: 26, delayDivision: 0.5, delayFeedback: 0.2, delayMix: 0.07, chorusMix: 0.05, saturationDrive: 0.1, compression: { thresholdDb: -15, ratio: 2.2, attackMs: 20, releaseBeats: 0.5 }, width: 0.82, monoBelowHz: 115, lowCutHz: 24, presenceDb: 0.8, airDb: 0.8, sidechainDb: -2, loudnessTargetLufsApprox: -13, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 8, maxDcOffset: 0.01, correlationMin: 0.34 },
    avoid: ['mélanger jig et reel sans le dire', 'réduire à un cliché « pub »'],
    sources: ['pratique reel/jig et modes doriens, paramètres génériques'],
  },
  {
    id: 'balkan-aksak', name: 'Balkan aksak', culture: 'Balkans (Bulgarie, Macédoine, Serbie, Roumanie — répertoires distincts)',
    context: 'Mesures asymétriques 7/8, 9/8, 11/8 (aksak), cuivres/accordéon, danse.',
    bpm: [110, 160], energy: [0.65, 0.95],
    scale: { name: 'mineur harmonique / hijaz balkan', cents: [0, 100, 400, 500, 700, 800, 1100], droneDegrees: [0], intonation: '12-TET, seconde augmentée caractéristique' },
    rhythm: { name: 'aksak 7/8 (2+2+3) sur 14 pas', cycleSteps: 14, stepsPerBar: 14, accents: [0, 4, 8], swing: 0.5, humanizeMs: 6, layers: [
      L('perc', [0, 4, 8], [72, 104], 0.97, 'accents 2+2+3'), L('shaker', [0, 2, 4, 6, 8, 10, 12], [30, 52], 0.9, 'croches aksak'),
      L('kick', [0, 8], [80, 104], 0.8, 'appuis longs'), L('snare', [4, 12], [64, 90], 0.8, 'réponses')] },
    harmony: { progression: [0, 0, 5, 0], qualities: ['m', 'm', 'maj', 'm'], extensions: [[], [], [11], []], voicing: { spacing: 'close', maxLeapSemitones: 4, register: [50, 76] }, pedal: true, cadence: 'pédale tonique, cadence hijaz' },
    melody: { motifContour: [0, 1, 2, 1, 0, -1, 0], phraseBars: 2, callResponse: true, density: 0.6, register: [62, 88], ornaments: ['trilles', 'accents aksak', 'glissandi cuivres'], ornamentProbability: 0.32, leapProbability: 0.24 },
    bass: { patternSteps: [0, 8], octave: 1, glideProbability: 0.1, fifthProbability: 0.35, articulation: 'bourdon/appuis aksak', monoBelowHz: 115 },
    instruments: [I('cuivres', 'stabs et lignes virtuoses', [55, 88], 0.2), I('accordéon', 'soufflet accentué', [50, 84], -0.15), I('tapan/percussions', 'accents 2+2+3', [0, 0], 0)],
    arrangement: [S('thème aksak', 8, 0.7, 0.75, ['cuivres', 'percussions'], 'appel'), S('variation', 8, 0.85, 0.9, ['plein'], 'ornements'), S('break danse', 4, 0.55, 0.55, ['percussions seules'], 'retrait'), S('final', 8, 0.95, 0.98, ['plein'], 'montée')],
    mix: { reverbMix: 0.16, reverbDecaySec: 1.6, preDelayMs: 24, delayDivision: 0.5, delayFeedback: 0.22, delayMix: 0.08, chorusMix: 0.04, saturationDrive: 0.14, compression: { thresholdDb: -14, ratio: 2.6, attackMs: 15, releaseBeats: 0.4 }, width: 0.86, monoBelowHz: 120, lowCutHz: 25, presenceDb: 1, airDb: 0.8, sidechainDb: -2.5, loudnessTargetLufsApprox: -12, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 7, maxDcOffset: 0.01, correlationMin: 0.33 },
    avoid: ['quantifier l’aksak en 4/4', 'confondre les répertoires nationaux'],
    sources: ['métrique aksak et pratique fanfare balkan, paramètres génériques'],
  },
  {
    id: 'cinematique', name: 'Cinématique / orchestral moderne', culture: 'Musique de film contemporaine (hybride orchestral/électronique)',
    context: 'Ostinato, tension harmonique, dynamique large, synchronisation image.',
    bpm: [60, 120], energy: [0.3, 0.95],
    scale: { name: 'mineur / modes de tension', cents: [0, 200, 300, 500, 700, 800, 1000], droneDegrees: [0], intonation: '12-TET' },
    rhythm: { name: 'ostinato cordes + impacts', cycleSteps: 32, stepsPerBar: 16, accents: [0, 16], swing: 0.5, humanizeMs: 5, layers: [
      L('perc', [0, 16], [76, 110], 0.9, 'impacts graves'), L('hat', [0, 4, 8, 12, 16, 20, 24, 28], [26, 48], 0.75, 'ostinato feutré'),
      L('kick', [0, 10, 16, 26], [70, 100], 0.8, 'pulsation tension')] },
    harmony: { progression: [0, 5, 2, 6], qualities: ['m', 'maj', 'maj', 'maj'], extensions: [[11], [11], [11], []], voicing: { spacing: 'open', maxLeapSemitones: 3, register: [45, 76] }, pedal: true, cadence: 'suspendue, résolution retardée' },
    melody: { motifContour: [0, 0, 2, 1, 0, -1], phraseBars: 4, callResponse: false, density: 0.36, register: [60, 86], ornaments: ['swells', 'harmoniques cordes'], ornamentProbability: 0.18, leapProbability: 0.2 },
    bass: { patternSteps: [0, 16], octave: 1, glideProbability: 0.15, fifthProbability: 0.3, articulation: 'sub + contrebasses', monoBelowHz: 110 },
    instruments: [I('cordes', 'ostinato, swells', [45, 88], -0.1), I('cuivres graves', 'appels de tension', [41, 72], 0.15), I('piano/percussions', 'impacts synchrones', [36, 84], 0)],
    arrangement: [S('établissement', 8, 0.35, 0.4, ['cordes', 'bourdon'], 'fade'), S('montée', 8, 0.65, 0.65, ['ostinato', 'cuivres'], 'densification'), S('climax', 8, 0.95, 0.95, ['plein orchestre'], 'impact'), S('résolution', 8, 0.4, 0.45, ['thème fragmenté'], 'retrait')],
    mix: { reverbMix: 0.3, reverbDecaySec: 3.4, preDelayMs: 46, delayDivision: 1, delayFeedback: 0.26, delayMix: 0.1, chorusMix: 0.05, saturationDrive: 0.12, compression: { thresholdDb: -17, ratio: 1.9, attackMs: 30, releaseBeats: 0.9 }, width: 0.9, monoBelowHz: 110, lowCutHz: 22, presenceDb: 0.5, airDb: 0.7, sidechainDb: -2, loudnessTargetLufsApprox: -16, ceilingDbtpApprox: -1 },
    qc: { maxPeakDbtpApprox: -1, minCrestDb: 11, maxDcOffset: 0.01, correlationMin: 0.36 },
    avoid: ['copier un thème de film identifiable', 'compression qui écrase la dynamique'],
    sources: ['pratique orchestrale hybride contemporaine, paramètres génériques'],
  },
];

export const blueprintById = (id: string) => WORLD_BLUEPRINTS_DEEP.find((b) => b.id === id);
const ALIASES: [RegExp, string][] = [
  [/\bmaqam\b|maghreb|levant|\boud\b|darbuka|bayati|hijaz/, 'maghreb-levant'],
  [/\braga\b|\btala\b|tabla|sitar|bansuri|\binde\b|hindoustani/, 'inde'],
  [/amapiano|log drum/, 'amapiano'],
  [/afrobeat|afrique/, 'afrobeat'],
  [/gamelan|pelog|slendro|kenong|gong ageng/, 'gamelan'],
  [/\bclave\b|salsa|\blatin\b|caraib|montuno|reggaeton|dembow|dancehall/, 'latin-caraibes'],
  [/flamenco|compas|palmas/, 'flamenco-celtique-balkan'],
  [/balkan|aksak|7\/8|9\/8|11\/8/, 'balkan-aksak'],
  [/celtique|reel|jig|bodhran|fiddle irlandais/, 'celtique'],
  [/koto|guzheng|shakuhachi|erhu|asie/, 'asie-est'],
  [/drill/, 'drill-sombre'],
  [/jazz|swing|walking/, 'jazz-classique'],
  [/cinematique|orchestral|classique|musique de film|ostinato cordes/, 'cinematique'],
  [/guitare.*cloud|cloud.*guitare/, 'guitare-cloud'],
  [/electro|house|techno|rock|pop|r&b|rnb|club/, 'electro-rock-pop'],
  [/piano.*nuit|melancolique|rap fr|trap|cloud/, 'piano-nuit'],
];
export function blueprintForBrief(text: string): WorldBlueprint {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [re, id] of ALIASES) if (re.test(t)) return blueprintById(id)!;
  return blueprintById('piano-nuit')!;
}

/* ---------------- Génération déterministe ---------------- */
export function seededRng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) / 4294967296); };
}
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

export interface WorldNote { step: number; midi: number; centsDetune: number; length: number; velocity: number; ornament?: string }
export interface WorldCandidate {
  id: string; blueprintId: string; bpm: number; rootMidi: number;
  chords: { degree: number; quality: string; notes: number[]; cents: number[]; rootCents: number }[];
  melody: WorldNote[];
  bass: { step: number; midi: number; glide: boolean; length: number; centsDetune: number }[];
  drums: Record<string, { step: number; velocity: number; probability: number; articulation: string }[]>;
  arrangement: ArrangementSection[];
  mix: MixPalette;
  scores: { coherence: number; novelty: number; taste: number; originality: number; tensionArc: number; total: number };
  explanations: string[]; risks: string[];
  features: string[];
  /** Preuves externes réellement utilisées par les scores (vide = symbolique seul, total plafonné). */
  evidence: string[];
  /** 0..1, croît seulement avec l'évidence externe, jamais avec le score lui-même. */
  scoreConfidence: number;
}

function voiceLead(prev: number[] | null, target: number[], maxLeap: number): number[] {
  if (!prev) return target;
  return target.map((n) => {
    let best = n;
    for (const shift of [-12, 0, 12]) {
      const cand = n + shift;
      const nearest = Math.min(...prev.map((p) => Math.abs(p - cand)));
      const bestDist = Math.min(...prev.map((p) => Math.abs(p - best)));
      if (nearest < bestDist && nearest <= maxLeap + 7) best = cand;
    }
    return best;
  }).sort((a, b) => a - b);
}

export interface WorldExternalEvidence {
  /** Similarité mesurée contre une référence réelle (0..1), pas estimée par le générateur. */
  referenceSimilarity?: number;
  /** Feedback utilisateur agrégé sur ce blueprint (0..1). */
  feedbackScore?: number;
  /** QC audio mesuré sur un rendu réel (0..1). */
  measuredQc?: number;
  /** Provenance lisible de chaque valeur (n feedbacks, source QC, références comparées). */
  sources?: string[];
}

export function generateWorldCandidate(
  bp: WorldBlueprint,
  opts: {
    seed?: string; bpm?: number; rootMidi?: number; energy?: number;
    tasteWeights?: Record<string, number>; mutation?: number;
    externalEvidence?: WorldExternalEvidence;
  } = {},
): WorldCandidate {
  const rng = seededRng(`${bp.id}|${opts.seed ?? 'lorenzo'}`);
  const bpm = opts.bpm ?? Math.round(bp.bpm[0] + rng() * (bp.bpm[1] - bp.bpm[0]));
  const rootMidi = opts.rootMidi ?? 57 + Math.floor(rng() * 8);
  const energy = clamp(opts.energy ?? (bp.energy[0] + bp.energy[1]) / 2);
  const mutation = clamp(opts.mutation ?? 0.25);
  const cents = bp.scale.cents;
  const degreeCents = (d: number) => cents[((d % cents.length) + cents.length) % cents.length]! + Math.floor(d / cents.length) * 1200;
  const degreeMidi = (d: number, octave = 0) => rootMidi + octave * 12 + Math.round(degreeCents(d) / 100);
  const degreeDetune = (d: number) => Math.round(degreeCents(d) - Math.round(degreeCents(d) / 100) * 100);

  // Harmonie : progression du blueprint, voicings voice-led
  const chords: WorldCandidate['chords'] = [];
  let prevVoicing: number[] | null = null;
  bp.harmony.progression.forEach((degree, i) => {
    const quality = bp.harmony.qualities[i] ?? 'maj';
    const ext = bp.harmony.extensions[i] ?? [];
    const third = quality.startsWith('m') && !quality.startsWith('maj') ? 300 : 400;
    const rootCents = bp.harmony.rootCents?.[i] ?? degreeCents(degree);
    const baseCents = [rootCents, rootCents + third, rootCents + 700,
      ...ext.map((e) => rootCents + (e === 9 ? 900 : e === 10 ? 1000 : e === 11 ? 1100 : e === 13 ? 900 : e === 14 ? 1400 : e === 21 ? 2100 : e * 100))];
    let notes = baseCents.map((c) => rootMidi + Math.round(c / 100));
    if (bp.harmony.voicing.spacing === 'open') notes = notes.map((n, j) => (j % 2 === 1 ? n + 12 : n));
    if (bp.harmony.voicing.spacing === 'drop2' && notes.length > 2) notes[notes.length - 2]! -= 12;
    if (bp.harmony.voicing.spacing === 'drone') notes = [rootMidi - 12, rootMidi + Math.round(degreeCents(bp.scale.droneDegrees[1] ?? 4) / 100) - 12];
    notes = voiceLead(prevVoicing, [...new Set(notes)].sort((a, b) => a - b), bp.harmony.voicing.maxLeapSemitones);
    prevVoicing = notes;
    chords.push({ degree, quality, notes, cents: baseCents, rootCents });
  });

  // Mélodie : motif du blueprint, call-response, ornements, microtons
  const melody: WorldNote[] = [];
  const totalSteps = bp.rhythm.cycleSteps * 4;
  const stepsPerBar = bp.rhythm.stepsPerBar;
  let degreeCursor = cents.some((c) => c % 100 !== 0) ? 1 : Math.floor(rng() * cents.length);
  const contour = bp.melody.motifContour;
  for (let step = 0, phrase = 0; step < totalSteps; step += rng() > 0.78 ? 1 : 2, phrase++) {
    const bar = Math.floor(step / stepsPerBar);
    const isResponse = bp.melody.callResponse && bar % (bp.melody.phraseBars * 2) >= bp.melody.phraseBars;
    const density = bp.melody.density * (0.65 + energy * 0.6) * (isResponse ? 0.82 : 1);
    if (step > 0 && rng() > density) continue;
    const move = contour[phrase % contour.length]! + (rng() < mutation * 0.35 ? (rng() > 0.5 ? 1 : -1) : 0)
      + (rng() < bp.melody.leapProbability ? (rng() > 0.5 ? 3 : -3) : 0);
    degreeCursor = Math.max(-2, Math.min(cents.length + 4, degreeCursor + move - (isResponse ? 1 : 0)));
    // Raga : montée/descente distinctes (aroha/avaroha) réellement suivies
    if (bp.scale.ascending && bp.scale.descending) {
      const seq = move >= 0 ? bp.scale.ascending : bp.scale.descending;
      const base = ((degreeCursor % cents.length) + cents.length) % cents.length;
      if (!seq.includes(base)) {
        const nearest = seq.reduce((best, d) => (Math.abs(d - base) < Math.abs(best - base) ? d : best), seq[0]!);
        degreeCursor += nearest - base;
      }
    }
    const midi = degreeMidi(degreeCursor, 1);
    if (midi < bp.melody.register[0] - 6 || midi > bp.melody.register[1] + 6) continue;
    const ornament = rng() < bp.melody.ornamentProbability
      ? bp.melody.ornaments[Math.floor(rng() * bp.melody.ornaments.length)] : undefined;
    melody.push({
      step, midi, centsDetune: degreeDetune(degreeCursor),
      length: rng() > 0.72 ? 4 : 2,
      velocity: Math.round(58 + energy * 44 + rng() * 22 - (isResponse ? 8 : 0)),
      ...(ornament ? { ornament } : {}),
    });
  }

  // Basse : pattern du blueprint sur racines de progression
  const bass: WorldCandidate['bass'] = [];
  for (let cycle = 0; cycle < 4; cycle++) {
    const chord = chords[cycle % chords.length]!;
    for (const s of bp.bass.patternSteps) {
      if (rng() < 0.1) continue;
      const fifth = rng() < bp.bass.fifthProbability;
      const bassDegree = chord.degree + (fifth ? 4 : 0);
      // Fondamentale explicite de la cadence (flamenco III à 300 cents)
      // prioritaire sur le degré d'échelle ; quinte = +700 cents.
      const explicit = bp.harmony.rootCents?.[cycle % chords.length];
      const bassCents = explicit !== undefined
        ? explicit + (fifth ? 700 : 0)
        : degreeCents(bassDegree);
      bass.push({
        step: cycle * bp.rhythm.cycleSteps + s,
        midi: rootMidi + (bp.bass.octave - 2) * 12 + Math.round(bassCents / 100),
        glide: rng() < bp.bass.glideProbability,
        length: 4,
        centsDetune: Math.round(bassCents - Math.round(bassCents / 100) * 100),
      });
    }
  }

  // Drums : couches du cycle, répétées avec variation probabiliste
  const drums: WorldCandidate['drums'] = {};
  for (const layer of bp.rhythm.layers) {
    const hits: WorldCandidate['drums'][string] = [];
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const s of layer.steps) {
        if (rng() > layer.probability) continue;
        const accent = bp.rhythm.accents.includes(s) ? 1.12 : 0.92;
        hits.push({
          step: cycle * bp.rhythm.cycleSteps + s,
          velocity: Math.min(127, Math.round((layer.velocity[0] + rng() * (layer.velocity[1] - layer.velocity[0])) * accent * (0.8 + energy * 0.35))),
          probability: r2(clamp(layer.probability + (rng() - 0.5) * 0.12)),
          articulation: layer.articulation,
        });
      }
    }
    drums[layer.role] = hits;
  }

  // Scoring mesuré sur les notes produites
  const scalePitchClasses = new Set(cents.map((c) => Math.round(c / 100) % 12));
  const inScale = melody.length
    ? melody.filter((n) => scalePitchClasses.has(((n.midi - rootMidi) % 12 + 12) % 12) || Math.abs(n.centsDetune) >= 40).length / melody.length
    : 0.5;
  let leaps = 0;
  for (let i = 1; i < chords.length; i++) {
    leaps += chords[i]!.notes.reduce((a, n) => a + Math.min(...chords[i - 1]!.notes.map((p) => Math.abs(p - n))), 0) / Math.max(1, chords[i]!.notes.length);
  }
  const voiceLeading = clamp(1 - (chords.length > 1 ? leaps / (chords.length - 1) : 0) / 9);
  const layerOverlap = (() => {
    const seen = new Map<number, number>();
    for (const hits of Object.values(drums)) for (const h of hits) seen.set(h.step, (seen.get(h.step) ?? 0) + 1);
    const crowded = [...seen.values()].filter((v) => v >= 4).length;
    return clamp(1 - crowded / Math.max(1, seen.size));
  })();
  const coherence = clamp(inScale * 0.45 + voiceLeading * 0.3 + layerOverlap * 0.25);
  const motifKey = melody.slice(0, 12).map((n) => n.midi % 12).join('-');
  const repetition = melody.length > 8
    ? melody.filter((n, i) => i > 0 && n.midi === melody[i - 1]!.midi).length / melody.length : 0;
  // Nouveauté MESURÉE sur les notes produites (entropie des hauteurs et des
  // intervalles, variété rythmique), jamais déduite du paramètre mutation :
  // demander plus de mutation ne doit pas s'auto-décerner un meilleur score.
  const entropy = (values: number[], alphabet = 12): number => {
    if (values.length < 2) return 0;
    const counts = new Map<number, number>();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    let h = 0;
    for (const c of counts.values()) { const p = c / values.length; h -= p * Math.log2(p); }
    // Dénominateur fixe : 6 notes toutes distinctes ne sont pas une
    // mélodie « maximalement nouvelle », juste une mélodie presque vide.
    return clamp(h / Math.log2(alphabet));
  };
  const pitchEntropy = entropy(melody.map((n) => ((n.midi % 12) + 12) % 12));
  const intervalEntropy = entropy(melody.slice(1).map((n, i) => n.midi - melody[i]!.midi));
  const rhythmEntropy = entropy(Object.values(drums).flat().map((h) => h.step % bp.rhythm.cycleSteps), Math.max(4, bp.rhythm.cycleSteps));
  const densityFactor = clamp(0.35 + melody.length / 24, 0.35, 1);
  const novelty = clamp((pitchEntropy * 0.4 + intervalEntropy * 0.35 + rhythmEntropy * 0.25 - repetition * 0.2) * densityFactor);
  // Évidence externe : seule elle peut relever originalité/goût/total.
  const ext = opts.externalEvidence ?? {};
  const evidence: string[] = [];
  let evidenceWeight = 0;
  if (ext.referenceSimilarity !== undefined) {
    evidence.push(`similarité référence mesurée ${clamp(ext.referenceSimilarity).toFixed(2)}`);
    evidenceWeight += 0.4;
  }
  if (ext.feedbackScore !== undefined) {
    evidence.push(`feedback utilisateur agrégé ${clamp(ext.feedbackScore).toFixed(2)}`);
    evidenceWeight += 0.3;
  }
  if (ext.measuredQc !== undefined) {
    evidence.push(`QC audio mesuré ${clamp(ext.measuredQc).toFixed(2)}`);
    evidenceWeight += 0.3;
  }
  for (const source of ext.sources ?? []) evidence.push(`source : ${source}`);
  const tasteKnown = !!opts.tasteWeights && Object.keys(opts.tasteWeights).length > 0;
  if (tasteKnown) { evidence.push('poids de goût appris des feedbacks'); evidenceWeight += 0.15; }
  // Sans référence comparée, l'originalité reste une borne prudente, pas un fait.
  const originality = ext.referenceSimilarity !== undefined
    ? clamp(1 - clamp(ext.referenceSimilarity))
    : clamp(0.4 + novelty * 0.25 - repetition * 0.2, 0, 0.65);
  const features = [bp.id, bp.culture, bp.scale.name, bp.rhythm.name, ...bp.instruments.map((i) => i.role)];
  const tasteRaw = features.reduce((a, f) => a + (opts.tasteWeights?.[f.toLowerCase()] ?? 0), 0);
  const taste = ext.feedbackScore !== undefined
    ? clamp((0.5 + tasteRaw / 4) * 0.5 + clamp(ext.feedbackScore) * 0.5)
    : clamp(0.5 + tasteRaw / 4);
  const tensions = bp.arrangement.map((s) => s.tension);
  const tensionArc = clamp(0.4 + (Math.max(...tensions) - Math.min(...tensions)) * 0.7);
  const qcBlend = ext.measuredQc !== undefined ? clamp(ext.measuredQc) : coherence;
  const rawTotal = coherence * 0.27 + novelty * 0.14 + taste * 0.18 + originality * 0.16 + tensionArc * 0.13 + qcBlend * 0.12;
  // Calibration : sans évidence externe, total ramené vers 0,5 et plafonné
  // à 0,78 — le moteur qui génère ne se note pas lui-même excellent.
  const total = evidenceWeight > 0
    ? clamp(0.5 + (rawTotal - 0.5) * Math.min(1, 0.55 + evidenceWeight))
    : Math.min(0.78, clamp(0.5 + (rawTotal - 0.5) * 0.65));
  const scoreConfidence = r2(clamp(0.3 + evidenceWeight * 0.6, 0, 0.95));

  return {
    id: `${bp.id}-${opts.seed ?? 'lorenzo'}`,
    blueprintId: bp.id, bpm, rootMidi, chords, melody, bass, drums,
    arrangement: bp.arrangement, mix: bp.mix,
    scores: { coherence: r2(coherence), novelty: r2(novelty), taste: r2(taste), originality: r2(originality), tensionArc: r2(tensionArc), total: r2(total) },
    explanations: [
      `${bp.scale.name} : ${cents.join('/')} cents, ${Math.round(inScale * 100)} % de mélodie dans le système`,
      `cycle ${bp.rhythm.name}, ${Object.values(drums).reduce((a, h) => a + h.length, 0)} frappes en 4 cycles`,
      `voice-leading moyen ${(chords.length > 1 ? leaps / (chords.length - 1) : 0).toFixed(1)} demi-tons, motif ${motifKey || '—'}`,
      `mix : reverb ${bp.mix.reverbMix}/${bp.mix.reverbDecaySec}s, delay ${bp.mix.delayDivision} temps, cible ${bp.mix.loudnessTargetLufsApprox} LUFS approx.`,
      `nouveauté mesurée : entropies hauteur ${pitchEntropy.toFixed(2)}, intervalles ${intervalEntropy.toFixed(2)}, rythme ${rhythmEntropy.toFixed(2)}`,
      evidence.length
        ? `évidence externe : ${evidence.join(' ; ')} (confiance score ${scoreConfidence})`
        : `aucune évidence externe : scores symboliques plafonnés (confiance ${scoreConfidence}), écoute/feedback requis`,
    ],
    risks: [
      ...(evidence.length ? [] : ['scores sans évidence externe : ne pas lire comme une qualité prouvée']),
      ...(bp.scale.cents.some((c) => c % 100 !== 0) ? ['microtons : vérifier le rendu pitch-bend/detune de l’instrument cible'] : []),
      ...(coherence < 0.6 ? ['cohérence faible : réduire mutation ou densité'] : []),
      ...bp.avoid.slice(0, 2).map((a) => `éviter : ${a}`),
    ],
    features,
    evidence,
    scoreConfidence,
  };
}

export function mutateWorldCandidate(c: WorldCandidate, kind: 'rythme' | 'harmonie' | 'densité' | 'timbre', seed = 'mut'): WorldCandidate {
  const bp = blueprintById(c.blueprintId)!;
  const mutation = kind === 'densité' ? 0.55 : kind === 'rythme' ? 0.45 : 0.35;
  const next = generateWorldCandidate(bp, { seed: `${c.id}|${kind}|${seed}`, bpm: c.bpm, rootMidi: c.rootMidi, mutation });
  next.explanations.unshift(`Mutation ${kind} depuis ${c.id} (seed déterministe)`);
  return next;
}

export function crossoverWorldCandidates(a: WorldCandidate, b: WorldCandidate): WorldCandidate {
  const bp = blueprintById(a.blueprintId)!;
  const child = generateWorldCandidate(bp, { seed: `${a.id}x${b.id}`, bpm: Math.round((a.bpm + b.bpm) / 2), rootMidi: a.rootMidi, mutation: 0.3 });
  child.melody = a.melody.filter((n) => n.step < bp.rhythm.cycleSteps * 2)
    .concat(b.melody.filter((n) => n.step >= bp.rhythm.cycleSteps * 2));
  child.explanations.unshift(`Croisement mélodie ${a.id} (début) × ${b.id} (fin), harmonie/rythme ${bp.name}`);
  return child;
}

/** Apprentissage feedback Lorenzo : poids bornés par blueprint/feature. */
export function learnWorldFeedback(
  weights: Record<string, number>,
  candidate: WorldCandidate,
  verdict: 'like' | 'dislike' | 'love',
): Record<string, number> {
  const delta = verdict === 'love' ? 0.5 : verdict === 'like' ? 0.28 : -0.34;
  const next = { ...weights };
  for (const f of candidate.features) {
    const k = f.toLowerCase();
    next[k] = clamp((next[k] ?? 0) + delta, -2, 2);
  }
  return next;
}

/** Évaluation A/B sur nombreux briefs monde : métriques, pas d'oreille simulée. */
export function evaluateWorldEngine(briefs: string[], seedsPerBrief = 4) {
  const rows = briefs.map((brief) => {
    const bp = blueprintForBrief(brief);
    const cands = Array.from({ length: seedsPerBrief }, (_, i) =>
      generateWorldCandidate(bp, { seed: `${brief}|${i}`, mutation: 0.15 + i * 0.15 }));
    const best = cands.sort((a, b) => b.scores.total - a.scores.total)[0]!;
    const avg = (f: (c: WorldCandidate) => number) => r2(cands.reduce((a, c) => a + f(c), 0) / cands.length);
    return {
      brief, blueprint: bp.id, bpm: best.bpm,
      coherence: avg((c) => c.scores.coherence), novelty: avg((c) => c.scores.novelty),
      originality: avg((c) => c.scores.originality), total: avg((c) => c.scores.total),
      melodyNotes: best.melody.length, drumHits: Object.values(best.drums).reduce((a, h) => a + h.length, 0),
      microtonalNotes: best.melody.filter((n) => Math.abs(n.centsDetune) >= 40).length,
      // Stabilité entre graines et honnêteté du score : dispersion réelle,
      // évidence externe (vide ici) et confiance qui en découle.
      totalSpread: r2(Math.max(...cands.map((c) => c.scores.total)) - Math.min(...cands.map((c) => c.scores.total))),
      evidence: best.evidence, scoreConfidence: best.scoreConfidence,
    };
  });
  const mean = (k: 'coherence' | 'novelty' | 'originality' | 'total') =>
    r2(rows.reduce((a, r) => a + r[k], 0) / Math.max(1, rows.length));
  return {
    briefs: rows.length, candidatesPerBrief: seedsPerBrief, rows,
    means: { coherence: mean('coherence'), novelty: mean('novelty'), originality: mean('originality'), total: mean('total') },
    limits: 'Métriques symboliques mesurées sur les notes (échelle, voice-leading, entropies, dispersion entre graines), totaux plafonnés sans évidence externe ; qualité sonore subjective à valider à l’oreille par Lorenzo en A/B aveugle.',
  };
}

/* ---------------- Bonne musique : audit qualité ---------------- */
export interface GoodMusicContext {
  intention?: string; referenceLufsApprox?: number; candidateLufsApprox?: number;
  peakDbtpApprox?: number; correlation?: number; crestDb?: number;
  feedbackCount?: number; lockedParams?: number;
}
export const TRANSLATION_PROFILES = [
  { id: 'casque', check: 'image stéréo, reverb/delay, détails aigus', monoBelowHz: 110 },
  { id: 'enceintes', check: 'centre, basse pièce, profondeur', monoBelowHz: 130 },
  { id: 'telephone', check: 'hook et basse harmoniques audibles petit haut-parleur, mono', monoBelowHz: 250 },
  { id: 'voiture', check: 'basse masquée par route, voix/hook devant, dynamique', monoBelowHz: 160 },
] as const;
/** A/B référence à niveau égal : gain de compensation borné, jamais de loudness war. */
export function levelMatchedAb(candidateLufsApprox: number, referenceLufsApprox: number) {
  const gainDb = Math.max(-12, Math.min(12, Math.round((referenceLufsApprox - candidateLufsApprox) * 10) / 10));
  return { gainDb, matched: Math.abs(gainDb) < 12, note: 'Comparer à niveau égal, en aveugle si possible ; LUFS approximatif non certifié.' };
}
export function auditGoodMusic(c: WorldCandidate, ctx: GoodMusicContext = {}) {
  const bp = blueprintById(c.blueprintId)!;
  const motifRepeats = c.melody.length
    ? c.melody.filter((n, i) => i > 3 && c.melody.slice(0, 4).some((m) => m.midi % 12 === n.midi % 12)).length / c.melody.length : 0;
  const density = c.melody.length / Math.max(1, bp.rhythm.cycleSteps * 4);
  const silenceRatio = clamp(1 - density * 1.6);
  const dimensions = [
    { id: 'intention', label: 'Intention / émotion / histoire', score: ctx.intention ? 0.85 : 0.45, action: ctx.intention ? 'garder le cap' : 'écrire une intention en une phrase avant de produire' },
    { id: 'motif', label: 'Motif mémorable', score: r2(clamp(0.35 + motifRepeats * 0.8)), action: 'répéter/varier le motif, pas le noyer' },
    { id: 'harmonie', label: 'Harmonie / voice leading', score: c.scores.coherence, action: 'voicings proches, éviter boue grave' },
    { id: 'groove', label: 'Groove / microtiming', score: r2(clamp(0.55 + bp.rhythm.swing - 0.5 + bp.rhythm.humanizeMs / 60)), action: `swing ${bp.rhythm.swing}, humanisation ${bp.rhythm.humanizeMs} ms` },
    { id: 'sound-selection', label: 'Sound selection avant mix', score: r2(clamp(0.5 + bp.instruments.length * 0.1)), action: 'choisir des sons qui ne se masquent pas avant EQ' },
    { id: 'arrangement', label: 'Arrangement densité/espace/silence', score: r2(clamp(c.scores.tensionArc * 0.7 + silenceRatio * 0.3)), action: 'silences et retraits avant ajouts' },
    { id: 'performance', label: 'Performance / articulations', score: r2(clamp(0.45 + bp.melody.ornamentProbability)), action: bp.melody.ornaments.join(', ') },
    { id: 'gain-staging', label: 'Gain staging', score: (ctx.peakDbtpApprox ?? -1.2) <= -1 ? 0.9 : 0.35, action: 'headroom, ceiling -1 dBTP approx.' },
    { id: 'masquage-phase', label: 'Équilibre fréquentiel / masquage / phase / mono', score: r2(clamp(((ctx.correlation ?? 0.5) + 0.2))), action: `graves mono sous ${bp.mix.monoBelowHz} Hz, corrélation > ${bp.qc.correlationMin}` },
    { id: 'profondeur', label: 'Profondeur reverb-delay', score: r2(clamp(1 - Math.abs(bp.mix.reverbMix - 0.24))), action: `reverb ${bp.mix.reverbMix}/${bp.mix.reverbDecaySec}s pré-delay ${bp.mix.preDelayMs} ms` },
    { id: 'automation', label: 'Automation émotionnelle', score: c.scores.tensionArc, action: 'automatiser filtre/envois selon tension, verrous Lorenzo prioritaires' },
    { id: 'mastering-traduction', label: 'Mastering / traduction', score: (ctx.crestDb ?? 9) >= bp.qc.minCrestDb ? 0.85 : 0.45, action: TRANSLATION_PROFILES.map((p) => p.id).join(' / ') },
    { id: 'reference-ab', label: 'Référence A/B niveau égal', score: ctx.referenceLufsApprox !== undefined ? 0.85 : 0.4, action: 'A/B aveugle niveau égal, traits abstraits seulement' },
    { id: 'feedback', label: 'Feedback Lorenzo / apprentissage', score: r2(clamp(0.35 + (ctx.feedbackCount ?? 0) * 0.08)), action: 'like/dislike, battles, corrections effets' },
    { id: 'critique-adverse', label: 'Critique adverse culture/genre', score: c.scores.originality, action: bp.avoid.join(' ; ') },
    { id: 'simplicite-ux', label: 'Simplicité UX / inspiration', score: r2(clamp(0.9 - (ctx.lockedParams ?? 0) * 0.02)), action: 'capture idée en 1 geste, complexité en arrière-plan' },
  ];
  const weak = dimensions.filter((d) => d.score < 0.55).sort((a, b) => a.score - b.score);
  return {
    blueprint: bp.id,
    score: r2(dimensions.reduce((a, d) => a + d.score, 0) / dimensions.length),
    dimensions, weak,
    workflow: ['SampleVault (licence vérifiée)', 'Studio (motif/groove)', 'Mix (verrous manuels)', 'QC + A/B référence', 'Droits', 'Release', 'Feedback → apprentissage'],
    capture: 'Idée capturée en 1 geste (micro/pads/brief), édition/comping ensuite, versions/battles sans perdre l’original.',
    environment: 'Écoute calibrée : niveau modéré constant, pauses, casque + enceinte + téléphone + voiture.',
    collaboration: 'Musiciens : stems/MIDI ouverts, splits/droits avant release, commentaires par version.',
    limits: 'Scores proxy symboliques et mesures approximatives ; l’oreille de Lorenzo tranche en évaluation aveugle.',
  };
}
