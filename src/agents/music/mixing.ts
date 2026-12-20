// The mix engineer and the mastering engineer. Both start from rules of the
// style, then listen (offline renders) and correct with measurements.

import type { ChannelSettings, LoudnessGoal, MasterSettings, Project, TrackRole } from '../../core/types';
import { bandShares, combineBandShares, gatedLufsFromBlocks, measureLoudness, peakDbOf, spectralBalance, truePeakDbOf, type BandShares, type LoudnessReport, type SpectralBalance } from '../../audio/dsp/analysis';
import { stereoWidth, tonalBalance } from '../../audio/dsp/listen';
import type { GenreId, GenreProfile } from '../genres';
import { referenceFor, referenceFromTrack, type StyleReference } from './references';
import { checkAborted, yieldAndCheckAborted, type AgentContext, type ReferenceTrack } from '../types';
import { Rng } from '../../core/random';
import { blueprintById } from '../../crewos/core/worldMusic';
import { sectionSpans } from '../../core/timeline';

/**
 * Rendu de mesure avec une relance (v18, panic moteur) : un rendu
 * offline peut échouer transitoirement (GenericFailure du moteur
 * Node sur la variante jerseyclub app, pression mémoire Chromium
 * sur Xiaomi quand plusieurs contextes offline coexistent). Une
 * relance séquentielle suffit presque toujours ; si elle échoue
 * aussi, l'appelant dégrade (mesure sautée, master courant gardé)
 * au lieu de tuer la production entière. Abort jamais relancé.
 * Exporté (tests).
 */
export async function renderWithRetry<T>(
  render: () => Promise<T>, signal?: AbortSignal,
): Promise<T> {
  try {
    return await render();
  } catch (e) {
    if ((e as Error).name === 'AbortError' || signal?.aborted) throw e;
    checkAborted(signal);
    return render();
  }
}

// width: mono-safe spread above 250 Hz. Kick, bass and snare stay in the centre;
// what surrounds them opens up, as in the productions the crew listened to
const ROLE_RULES: Record<TrackRole, Partial<ChannelSettings>> = {
  kick: { lowCut: 25, eqLow: 1, comp: 0.35 },
  snare: { lowCut: 90, reverb: 0.18, comp: 0.35, eqHigh: 1 },
  clap: { lowCut: 160, reverb: 0.24, width: 0.35, comp: 0.3 },
  hat: { lowCut: 380, reverb: 0.05, eqHigh: 0.5, width: 0.4, comp: 0.12 },
  openhat: { lowCut: 320, reverb: 0.08, width: 0.5, comp: 0.12 },
  perc: { lowCut: 200, reverb: 0.1, width: 0.55, comp: 0.2 },
  cymbal: { lowCut: 400, reverb: 0.12, width: 0.65 },
  fx: { reverb: 0.35, width: 0.7 },
  bass: { lowCut: 22, comp: 0.3 },
  // sends différenciés (anti-cartoon : tout dans la même reverb = bouillie
  // brillante) : mélodie proche 0,18, accords 0,22, nappe loin 0,30.
  // Largeurs relevées (audit v3 : side/mid énergie 0,015-0,026 hors
  // amapiano, cible 0,04-0,08) : la copie side est passe-haut 250 Hz,
  // le grave reste mono (crossover master 120 Hz en plus).
  chords: { lowCut: 170, reverb: 0.22, eqLow: -2, chorus: 0.15, width: 0.65 },
  melody: { lowCut: 220, reverb: 0.18, width: 0.5 },
  counter: { lowCut: 250, reverb: 0.3, width: 0.8 },
  pad: { lowCut: 200, reverb: 0.3, chorus: 0.35, eqLow: -3, width: 0.85 },
  arp: { lowCut: 250, reverb: 0.25, delay: 0.18, width: 0.75 },
  sample: { lowCut: 110, reverb: 0.08, eqLow: -1.5, width: 0.45 },
  chops: { lowCut: 110, reverb: 0.08, eqLow: -1.5, width: 0.4 },
  voice: { lowCut: 80, reverb: 0.22, delay: 0.12, comp: 0.35, eqHigh: 1 },
  audio: { lowCut: 40, reverb: 0.1, comp: 0.15 },
};

/** Loudness of each role relative to the kick, in LU. */
const ROLE_TARGET: Record<TrackRole, number> = {
  kick: 0,
  bass: -1.5,
  snare: -2.5,
  clap: -3.5,
  hat: -10,
  openhat: -12,
  perc: -11,
  cymbal: -14,
  fx: -10,
  chords: -9,
  melody: -7.5,
  counter: -11,
  pad: -12,
  arp: -9,
  sample: -4,
  chops: -4,
  voice: -3,
  audio: -5,
};

const PANS: Partial<Record<TrackRole, number[]>> = {
  hat: [0.22, -0.2],
  openhat: [-0.28, 0.25],
  perc: [0.42, -0.38, 0.32, -0.46],
  cymbal: [0.32],
  clap: [0.18, -0.18],
  // image quasi mono à l'audit v3 (side/mid 0,02 en trap) : mélodie
  // légèrement décentrée, accords/contre/arpège franchement ouverts,
  // kick/basse/snare au centre (mono <120 Hz conservé au master)
  melody: [0.14, -0.14],
  chords: [-0.3, 0.3],
  counter: [0.42, -0.42],
  arp: [-0.38, 0.38],
  pad: [0.18, -0.18],
};

/** Cible de loudness d'un rôle vs kick (LU), par genre. Exporté (tests). */
export function targetFor(role: TrackRole, genre: GenreProfile): number {
  let t = ROLE_TARGET[role];
  if (genre.id === 'lofi' && (role === 'chords' || role === 'melody')) t += 2.5;
  if ((genre.id === 'boombap' || genre.id === 'lofi') && (role === 'chops' || role === 'sample')) t += 1.5;
  // anti-cartoon, audit mesuré : sub 20-60 Hz ≈70 % de l'énergie contre
  // ~51 % en trap de référence et ~18 % en afro ; aigus afro ≈0 %.
  // Trap/drill : la 808 recule à -3,5 LU sous le kick (avant -1,5).
  if (['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id) && role === 'bass') t = -3.5;
  // Aigus trap mesurés v3 : >6 kHz à 3,6 % de l'énergie (cible ≤1,2),
  // hats métalliques + rolls. La cible hat trap descend à -14 LU (mesuré sur le hook ; le reste de l’excès d’air venait de la snare, voir garde-fou) ;
  // afro/amapiano gardent leur air remonté ci-dessous.
  if (['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id)) {
    if (role === 'hat') t = -14;
    if (role === 'openhat') t = -17;
    if (role === 'cymbal') t = -16;
  }
  // Afro/amapiano : le kick recule de 2 LU par rapport à la basse
  // (écart basse/kick -4 → -2 : log drum et basse électrique portent,
  // le kick ne masque plus tout), shaker/hat remontent à -6,5 et les
  // percussions à -8 pour rendre l'air >6 kHz qui manquait.
  if (['afrobeats', 'amapiano'].includes(genre.id)) {
    // v7 essayé puis reverté mesuré : cible basse -4 = RMS afro
    // -17,0→-18,1 et part de sub en hausse relative (le garde-fou
    // re-booste). La cible -2 reste, le corps en excès est coupé
    // par le garde-fou spectral (bodyCut) là où il est mesuré.
    if (role === 'bass') t = -2;
    // v8 mesuré WAV : les harmoniques étaient enterrées par la mesure
    // solo (accords piano amapiano fader -20,8, contre -24,3, accords
    // eguitar afro -13,7 : soutenus donc « forts » seuls, masqués par
    // kick/log drum en mix) — 500-2 kHz amapiano tombé à 6,3 % de
    // l'énergie (28,1 % en v6), centroïde 826→195 Hz, side/mid
    // 0,041→0,032. Cibles relevées : le haut du spectre revient par
    // les pistes qui le portent, pas en coupant encore la basse
    // (revert v7 : baisser la basse a fait monter la part de sub).
    if (role === 'chords') t = -6;
    if (role === 'counter') t = -8;
    if (role === 'melody') t = -6.5;
    if (role === 'arp') t = -7.5;
    if (role === 'hat') t = -8.5;
    if (role === 'openhat') t = -8.5;
    if (role === 'perc') t = -8;
  }
  if (['house', 'ukg'].includes(genre.id) && role === 'bass') t -= 2.5;
  if (genre.id === 'dnb' && role === 'bass') t -= 1;
  return t;
}

/**
 * Colour effects a style uses now and then, per role: [effect, amount, chance].
 * A lo-fi Rhodes through a bit crusher, a phaser on deep house chords...
 */
const COLOUR: Partial<Record<GenreId, Partial<Record<TrackRole, Array<['phaser' | 'crush', number, number]>>>>> = {
  lofi: { chords: [['crush', 0.3, 0.45]], melody: [['crush', 0.25, 0.3]], pad: [['phaser', 0.3, 0.3]] },
  boombap: { chops: [['crush', 0.22, 0.35]], sample: [['crush', 0.22, 0.35]], chords: [['phaser', 0.25, 0.15]] },
  house: { chords: [['phaser', 0.3, 0.3]], pad: [['phaser', 0.35, 0.3]] },
  ukg: { chords: [['phaser', 0.25, 0.25]] },
  dnb: { pad: [['phaser', 0.35, 0.35]] },
  rnb: { pad: [['phaser', 0.25, 0.2]], chords: [['phaser', 0.2, 0.15]] },
  trap: { pad: [['phaser', 0.2, 0.2]] },
  phonk: { chords: [['crush', 0.3, 0.4]], melody: [['crush', 0.25, 0.3]] },
  rage: { melody: [['crush', 0.2, 0.25]] },
  jerseyclub: { melody: [['crush', 0.25, 0.25]] },
};

/** Applies the style's rules to every channel (no listening). */
export function ruleMix(project: Project, genre: GenreProfile): Project {
  const hasBass = project.tracks.some((t) => t.role === 'bass');
  const rng = new Rng(((project.crew?.seed ?? 1) * 31 + 7) >>> 0);
  const counters: Partial<Record<TrackRole, number>> = {};
  const tracks = project.tracks.map((t) => {
    const k = counters[t.role] ?? 0;
    counters[t.role] = k + 1;
    const rule = ROLE_RULES[t.role];
    const pans = PANS[t.role];
    const m: ChannelSettings = {
      ...t.mixer,
      eqLow: 0,
      eqMid: 0,
      eqHigh: 0,
      reverb: 0,
      delay: 0,
      chorus: 0,
      width: 0,
      comp: 0,
      drive: 0,
      sidechain: 0,
      pan: pans ? pans[k % pans.length] : 0,
      ...rule,
    };
    if (!hasBass && (t.role === 'chords' || t.role === 'pad' || t.role === 'chops' || t.role === 'sample')) m.lowCut = 40;
    // eqHigh hats par genre : trap-family adoucie d'emblée (aigus v3 en
    // excès), afro/amapiano éclaircies (air revenu en v3, à préserver)
    if (t.role === 'hat' || t.role === 'openhat' || t.role === 'cymbal') {
      m.eqHigh = ['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id) ? -2
        : ['afrobeats', 'amapiano'].includes(genre.id) ? 1.5 : 0.5;
      if (['trap', 'drill', 'phonk', 'rage'].includes(genre.id) && t.role === 'hat') m.highCut = 12000;
    }
    // Largeur préventive (v4) : rap/afro mesurés side/mid énergie
    // 0,084/0,082, juste au-dessus de la cible 0,04-0,08, alors que
    // l'amapiano (0,040) et le maqâm (0,043) sont dedans. Les widths
    // de départ reculent de 20 % en trap-family et afrobeats (les
    // pans, eux, restent : l'image garde son dessin, le garde-fou
    // ré-ouvre si la mesure tombe sous la cible).
    if ((TRAP_FAMILY.includes(genre.id) || genre.id === 'afrobeats') && m.width) {
      m.width = Math.round(m.width * 0.8 * 100) / 100;
    }
    if (t.role === 'kick' || t.role === 'snare' || t.role === 'clap') m.drive = genre.mix.drumDrive;
    if (t.role === 'bass') m.sidechain = genre.mix.sidechain;
    if (t.role === 'pad' || t.role === 'chords') m.sidechain = genre.mix.sidechain * (t.role === 'pad' ? 1 : 0.5);
    if (t.role === 'melody' && genre.hatRolls >= 0.3) m.delay = 0.14;
    // a melody whose phrase ends are thrown into the delay needs a send for the throws to be heard
    if (project.patterns.some((p) => p.automation?.[t.id]?.some((l) => l.param === 'delay' && l.points.length))) m.delay = Math.max(m.delay, 0.12);
    if (genre.id === 'lofi' && t.role !== 'kick' && t.role !== 'bass') m.highCut = 9000;
    // une percussion afro/amapiano reste sèche au premier plan (conga,
    // woodblock) pendant que les autres baignent : profondeur réelle
    if (['afrobeats', 'amapiano'].includes(genre.id) && t.role === 'perc' && k === 0) m.reverb = 0.02;
    // v11 amapiano : crest des transitoires mesuré stems (kick 19,
    // woodblock 25, shekere 24) — ce sont elles qui mangent le
    // budget limiteur, pas le corps du log drum. Compression canal
    // renforcée sur kick/snare/perc en amapiano seulement (afrobeat
    // punch 11,9 déjà sain : inchangé).
    // Suite v11 (stems 078c164 : woodblock crest 25,3 crête -7,4,
    // shekere 23,4, kick 17,9, log 9,2) : +0,26 au lieu de +0,18 —
    // le niveau solo mesuré compense le makeup, seule la crête
    // recule.
    if (genre.id === 'amapiano' && ['kick', 'snare', 'perc'].includes(t.role)) {
      // v12 : +0,34 (plafond 0,8) — après déterminisme des graines,
      // hook arrêté ~-15 LUFS pour -12, punch ~13,5 : la marge est
      // dans les crêtes transitoires, pas dans le corps du log.
      m.comp = Math.min(0.8, (m.comp ?? 0) + 0.34);
      // suite v11 loudness : les crêtes woodblock/shekere (crest
      // 25,3/23,4 stems) mangent le budget limiteur ; transient
      // négatif adoucit l'attaque canal (comp plus lente, makeup
      // en retrait) sur snare/perc seulement — kick et log gardent
      // leur punch, le niveau solo mesuré compense le LUFS.
      if (t.role !== 'kick') m.transient = -0.55; // v12 : -0,4 -> -0,55, même logique crest
      else m.transient = -0.25; // v12 : kick crest ~18 stems, attaque à peine adoucie, le log porte le punch
    }
    m.phaser = 0;
    m.crush = 0;
    for (const [fx, amount, chance] of COLOUR[genre.id]?.[t.role] ?? []) if (rng.chance(chance)) m[fx] = amount;
    return { ...t, mixer: m };
  });
  return {
    ...project,
    tracks,
    // retours anti-cartoon : reverb sombre, pré-delay 45-70 ms selon le
    // genre, delay passe-bas ~3,4 kHz (tone 0,24) feedback 0,28
    fx: {
      ...project.fx,
      reverbSize: genre.mix.reverbSize,
      delaySteps: genre.mix.delaySteps,
      reverbTone: Math.min(project.fx.reverbTone, 0.42),
      reverbPredelayMs: ['trap', 'drill', 'phonk'].includes(genre.id) ? 64 : 52,
      delayFeedback: Math.min(project.fx.delayFeedback, 0.28),
      delayTone: Math.min(project.fx.delayTone, 0.24),
    },
  };
}

export interface MixReport {
  project: Project;
  lines: string[];
}

/** Paramètres verrouillés d'une piste (verrous de Lorenzo, jamais écrasés). */
export type LockedParamsOf = (track: Project['tracks'][number]) => ReadonlySet<string>;

/**
 * Rules, then levels from what each track actually sounds like.
 * Ordre du pipeline (vague 2) : le rack d'effets auto s'insère entre
 * ruleMix et measuredMix (voir producer.mixMasterMeasured) pour que le
 * mix mesuré, le mastering et la review portent exactement sur le
 * projet livré — aucun paramètre ne change après le master.
 */
export async function autoMix(
  project: Project, genre: GenreProfile, ctx: AgentContext,
  patternId?: string, reference?: ReferenceTrack, lockedOf?: LockedParamsOf,
): Promise<MixReport> {
  const ruled = ruleMix(project, genre);
  const measured = await measuredMix(ruled, genre, ctx, patternId, reference, lockedOf);
  return {
    project: measured.project,
    lines: ['EQ, panoramique, envois et sidechain réglés pour le style.', ...measured.lines],
  };
}

/**
 * Partie mesurée du mix : niveaux piste par piste, balance tonale vs
 * références, gain staging. Ne touche jamais un paramètre verrouillé
 * (volume/lowCut/eqHigh compris) quand lockedOf est fourni.
 */
export async function measuredMix(
  project: Project, genre: GenreProfile, ctx: AgentContext,
  patternId?: string, reference?: ReferenceTrack, lockedOf?: LockedParamsOf,
): Promise<MixReport> {
  let p = project;
  const lines: string[] = [];
  // Niveaux mesurés sur le HOOK (arrangement plein), pas sur le premier
  // pattern : mesuré sur l'intro, un hat épars recevait un fader +1 dB
  // puis écrasait le refrain d'aigus métalliques (audit v3 trap :
  // hat à -4,7 dB, 7 dB au-dessus du kick, >6 kHz à 3,6 %).
  const pattern = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop')
    ?? p.patterns.find((x) => x.id === patternId) ?? p.patterns[0];
  if (pattern && patternId && pattern.id !== patternId) {
    lines.push(`Niveaux mesurés sur « ${pattern.name} » (arrangement plein), pas sur l’intro.`);
  }
  if (!ctx.render || !pattern) return { project: p, lines };
  const loud = new Map<string, number>();
  const toListen = p.tracks.filter((t) => (pattern.notes[t.id]?.length ?? 0) > 0);
  // 4 mesures mesurées (avant 2) : les cibles LU ne doivent pas dépendre
  // de la seule première boucle ; coût ~×2 sur des rendus 22 kHz courts
  const span = Math.min(pattern.length, 64);
  // v18 : concurrence solos bornée à 3 (v17 l'avait montée à 6
  // pour le mur Xiaomi) — 6 contextes offline simultanés font
  // paniquer le moteur Node (variante jerseyclub app, déterministe)
  // et risquent le pic mémoire sur Xiaomi ; 3 = même borne que les
  // fenêtres livraison, résultats identiques, mur un peu plus long.
  // Un solo qui échoue deux fois est sauté (fader règle conservé),
  // il ne tue plus le mix entier.
  await yieldAndCheckAborted(ctx.signal);
  const levels = await mapLimit(toListen, measureConcurrency(), async (t) => {
    try {
      const audio = await renderWithRetry(
        () => ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, tracks: new Set([t.id]), neutralMaster: true, sampleRate: 22050, tail: 0.5, warm: 'essential' }),
        ctx.signal,
      );
      return [t.id, measureLoudness(audio, { truePeak: false, shortTerm: false }).lufs] as const;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      return [t.id, -70] as const;
    }
  });
  for (const [id, l] of levels) if (l > -69) loud.set(id, l);
  if (loud.size === 0) return { project: p, lines };
  const kick = p.tracks.find((t) => t.role === 'kick' && loud.has(t.id));
  const refId = kick?.id ?? [...loud.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const anchor = loud.get(refId)!;
  // the kick sits at -6 dB: the mix keeps headroom for the master chain
  const refFader = -6;
  const tracks = p.tracks.map((t) => {
    const l = loud.get(t.id);
    if (l === undefined || lockedOf?.(t).has('volume')) return t;
    const target = targetFor(t.role, genre)
      - (/^Doublure/.test(t.name) ? 5 : /^Ambiance/.test(t.name) ? 4 : 0);
    // Fader borné à +2, et jamais positif pour une piste éparse dans
    // le hook (<4 notes) : mesurée quasi silencieuse là, elle recevait
    // +6 dB puis écrasait les sections où elle joue vraiment
    // (hat/arpège maqâm à +1 dB mesurés en v3).
    const sparse = (pattern.notes[t.id]?.length ?? 0) < 4;
    const fader = Math.max(-30, Math.min(sparse ? 0 : 2, refFader + target - (l - anchor)));
    lines.push(`${t.name} : ${l.toFixed(1)} LUFS seul → fader ${fader >= 0 ? '+' : ''}${fader.toFixed(1)} dB`);
    return { ...t, mixer: { ...t.mixer, volume: Math.round(fader * 10) / 10 } };
  });
  p = { ...p, tracks };
  // then the whole mix against the references: the faders and filters that cause a gap move
  // Flamenco : pas de référence trap sur guitare/palmas/cajón (elle
  // remontait la basse vers un grave de 808, corps 60-120 à 64 %).
  // v8 : même exemption maqâm/raga mesurée — la référence trap
  // (genre de base du brief) voyait un « grave -16,8 dB » sur le
  // raga et remontait la basse, présence/aigu ouverts de force sur
  // oud/sitar ; la palette du blueprint gouverne, le garde-fou
  // spectral corrige sur mesure. Afro/amapiano gardent leurs
  // références afro (mesurées utiles : grave/aigu du genre).
  const ref = reference ? referenceFromTrack(reference)
    : ['flamenco-celtique-balkan', 'maghreb-levant', 'inde'].includes(p.crew?.worldDeep?.blueprintId ?? '') ? undefined
      : referenceFor(genre.id);
  let refAudio: Awaited<ReturnType<NonNullable<AgentContext['render']>>> | undefined;
  if (ref) {
    checkAborted(ctx.signal);
    let audio: Awaited<ReturnType<NonNullable<AgentContext['render']>>>;
    try {
      audio = await renderWithRetry(
        () => ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.5, warm: 'essential' }),
        ctx.signal,
      );
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      lines.push('Mesure de référence impossible (moteur audio) : mix mesuré conservé sans balance tonale ni gain staging.');
      return { project: p, lines };
    }
    const tone = tonalBalance(audio);
    const gap = toneGaps(tone.db, tone.bands, ref);
    const moved = balanceAgainstReference(p, gap, lockedOf);
    p = moved.project;
    if (moved.lines.length) lines.push(`Comparé aux références (${ref.tracks > 1 ? `${ref.tracks} productions ${ref.style}` : ref.style}) :`, ...moved.lines);
    // v17 coût : aucun écart référence = même projet, le rendu
    // sert aussi au gain staging (décision identique).
    else refAudio = audio;
  }
  // gain staging: the whole mix peaks at -6 dBFS into the master bus, so the glue
  // and the saturation work on a sane level and the limiter keeps the transients
  checkAborted(ctx.signal);
  let bus: Awaited<ReturnType<NonNullable<AgentContext['render']>>>;
  try {
    bus = refAudio ?? await renderWithRetry(
      () => ctx.render!(p, { mode: 'pattern', patternId: pattern.id, loops: 1, toStep: span, neutralMaster: true, sampleRate: 22050, tail: 0.5, warm: 'essential' }),
      ctx.signal,
    );
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    lines.push('Gain staging impossible (moteur audio) : faders mesurés conservés tels quels.');
    return { project: p, lines };
  }
  // inf16 : seule la crête est lue — peakDbOf donne le même dBFS
  // sans la pondération K/blocs de measureLoudness.
  const peak = peakDbOf(bus);
  if (peak > -60) {
    const trim = Math.round(Math.max(-24, Math.min(12, BUS_PEAK - peak)) * 10) / 10;
    if (Math.abs(trim) >= 0.5) {
      p = { ...p, tracks: p.tracks.map((t) => (t.mixer.volume <= -59 || lockedOf?.(t).has('volume') ? t : { ...t, mixer: { ...t.mixer, volume: Math.round(Math.max(-40, Math.min(6, t.mixer.volume + trim)) * 10) / 10 } })) };
      lines.push(`Gain staging : le mix culminait à ${peak >= 0 ? '+' : ''}${peak.toFixed(1)} dBFS à l’entrée du master → tous les faders ${trim > 0 ? '+' : ''}${trim.toFixed(1)} dB (crête à ${BUS_PEAK} dBFS : de la place pour la glue, la saturation et le limiteur).`);
    }
  }
  return { project: p, lines };
}

/** Where the mix peaks at the master's input, dBFS. */
const BUS_PEAK = -6;

/** Gaps of a tonal balance against a reference (ours minus theirs, dB), the body of the mix as anchor. */
/**
 * Puissance totale d'une plage de bandes, en dB (somme des parts).
 * Anti-cartoon (audit Welch 2026-12-17) : l'ancien écart en moyenne de
 * dB par bande rendait un sub concentré invisible — 57 % de l'énergie
 * dans le seul tiers d'octave 50 Hz, bandes voisines vides, moyenne
 * « normale », aucune correction, 20-60 Hz à 70 % contre 45-55 % visés.
 * En puissance sommée, la concentration compte pour ce qu'elle pèse.
 */
function bandPowerDb(db: number[], bands: number[], lo: number, hi: number): number {
  let sum = 0;
  db.forEach((x, i) => { if (bands[i] >= lo && bands[i] <= hi) sum += Math.pow(10, x / 10); });
  return 10 * Math.log10(sum + 1e-12);
}

export function toneGaps(ours: number[], bands: number[], ref: StyleReference): { sub: number; lowMid: number; presence: number; high: number } {
  const gap = (lo: number, hi: number) =>
    (bandPowerDb(ours, bands, lo, hi) - bandPowerDb(ours, bands, 125, 1600))
    - (bandPowerDb(ref.spectrum.db, bands, lo, hi) - bandPowerDb(ref.spectrum.db, bands, 125, 1600));
  return { sub: gap(40, 100), lowMid: gap(200, 500), presence: gap(2000, 5000), high: gap(6300, 10000) };
}

/** What a mix engineer does about each gap: the 808 level, the low cut of the keys, the top of the leads and hats. */
export function balanceAgainstReference(
  p: Project,
  gap: { sub: number; lowMid: number; presence: number; high: number },
  lockedOf?: LockedParamsOf,
): { project: Project; lines: string[] } {
  const lines: string[] = [];
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const tracks = p.tracks.map((t) => {
    const locked = lockedOf?.(t);
    const m = { ...t.mixer };
    // plafonds relevés (anti-cartoon) : l'ancien -4,5 dB ne pouvait pas
    // corriger un sub à 70 % de l'énergie ; -8 dB max, remontée +2,5 max
    if (t.role === 'bass' && Math.abs(gap.sub) > 1.5 && !locked?.has('volume')) m.volume = r1(m.volume - (gap.sub > 0 ? Math.min(8, gap.sub * 0.85) : -Math.min(2.5, -gap.sub * 0.5)));
    if (['chords', 'pad', 'sample', 'chops', 'counter'].includes(t.role) && gap.lowMid > 1.5 && !locked?.has('lowCut')) m.lowCut = Math.round(Math.min(320, m.lowCut * (1 + 0.15 * Math.min(4, gap.lowMid))));
    if (['melody', 'counter', 'arp', 'chords'].includes(t.role) && Math.abs(gap.presence) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-4, Math.min(4, m.eqHigh - Math.sign(gap.presence) * Math.min(3, Math.abs(gap.presence) * 0.6))));
    // the bright machines (digital, hard) can leave the top 4 dB over the style: the hats take most of it.
    // Plafond +6 dB : en afro/amapiano l'aigu manquait presque entièrement
    // (>6 kHz ≈0 %), l'ancien +3,5 ne pouvait pas le rendre.
    if (['hat', 'openhat', 'cymbal'].includes(t.role) && Math.abs(gap.high) > 1.5 && !locked?.has('eqHigh')) m.eqHigh = r1(Math.max(-6, Math.min(6, m.eqHigh - Math.sign(gap.high) * Math.min(6, Math.abs(gap.high) * 0.85))));
    return { ...t, mixer: m };
  });
  const fmt = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`;
  if (Math.abs(gap.sub) > 1.5) lines.push(`grave ${fmt(gap.sub)} → basse ${gap.sub > 0 ? 'baissée' : 'remontée'}`);
  if (gap.lowMid > 1.5) lines.push(`bas-médium ${fmt(gap.lowMid)} (boue) → coupe-bas des claviers et samples remontés`);
  if (Math.abs(gap.presence) > 1.5) lines.push(`présence ${fmt(gap.presence)} → aigus des mélodies ${gap.presence > 0 ? 'adoucis' : 'ouverts'}`);
  if (Math.abs(gap.high) > 1.5) lines.push(`extrême aigu ${fmt(gap.high)} → charleys ${gap.high > 0 ? 'adoucis' : 'éclaircis'}`);
  return { project: { ...p, tracks }, lines };
}

export interface MasterReport {
  project: Project;
  lines: string[];
  lufs?: number;
  /** the loudness aimed at (the style's, held back to keep the punch) */
  target?: number;
}

/** Master EQ moves (dB) that bring a tonal balance towards the style's reference, gently. */
export function matchTone(ours: number[], bands: number[], ref: StyleReference, lofi: boolean): { eqLow: number; eqLowMid: number; eqPresence: number; eqHigh: number } {
  // the body of the mix (125 Hz - 1.6 kHz) is the anchor; half of each
  // power-weighted gap is corrected (voir bandPowerDb : un sub concentré
  // dans un tiers d'octave doit peser, pas se moyenner avec le vide)
  const move = (lo: number, hi: number, limit: number) => {
    const gap = (bandPowerDb(ref.spectrum.db, bands, lo, hi) - bandPowerDb(ref.spectrum.db, bands, 125, 1600))
      - (bandPowerDb(ours, bands, lo, hi) - bandPowerDb(ours, bands, 125, 1600));
    return Math.round(Math.max(-limit, Math.min(limit, 0.5 * gap)) * 10) / 10;
  };
  const eqHigh = move(6300, 10000, 3.5);
  // garde-fous spectraux asymétriques : on peut couper le sub jusqu'à
  // -6 dB (audit : 70 % d'énergie 20-60 Hz) mais jamais le regonfler
  // au-delà de +2 ; l'air peut monter à +5 (afro sans aigus), couper -3
  return {
    eqLow: Math.max(-4, Math.min(2, move(40, 100, 4))),
    eqLowMid: Math.max(-3, Math.min(1.2, move(200, 500, 3))),
    eqPresence: Math.max(-1.5, Math.min(2.5, move(2000, 5000, 2.5))),
    eqHigh: lofi ? Math.min(0, eqHigh) : Math.max(-1.5, eqHigh),
  };
}

/* ------------------------------------------------------------------ */
/* Garde-fou spectral explicite (anti-cartoon, audit Welch 2026-12-17) */
/* ------------------------------------------------------------------ */

/**
 * Cibles en parts d'énergie (Welch, voir bandShares) et side/mid.
 * Mesures v3 avant garde-fou : trap sub 68,4 % / air 3,60 % /
 * side-mid 0,020 ; afro 52,1 / 1,24 / 0,026 ; amapiano 36,6 / 1,09 /
 * 0,067 (déjà dans les cibles : le garde-fou ne doit pas le toucher) ;
 * maqâm blueprint 42,5 / 0,91 / 0,015 (cibles douces, pans du
 * blueprint intacts). Les références tierces d'octave ne voyaient pas
 * ces écarts : correction directe sur la part mesurée du hook.
 */
export interface SpectralTargets {
  sub: [number, number];
  /** corps 60-120 Hz (v4) : assise basse/kick, harmonique 2 de la 808 */
  body: [number, number];
  air: [number, number];
  width: [number, number];
}

const TRAP_FAMILY = ['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'];

/**
 * LUFS combiné de patterns représentatifs (pondération mesures,
 * moyenne en puissance) : approximation du LUFS morceau complet
 * bien meilleure que le hook seul — audit parité 2026-12-18 :
 * visée hook tenue, morceau livré 4-5,5 LU sous la cible
 * (ukg -13,9 / dnb -15,0 pour cible -9,5) car les sections
 * éparses diluent le hook dense. Pur, testé.
 */
export function combineLufs(parts: Array<{ lufs: number; bars: number }>): number {
  const valid = parts.filter((x) => Number.isFinite(x.lufs) && x.bars > 0);
  if (!valid.length) return -70;
  const totalBars = valid.reduce((a, x) => a + x.bars, 0);
  const power = valid.reduce((a, x) => a + x.bars * 10 ** (x.lufs / 10), 0) / totalBars;
  return Math.round(10 * Math.log10(Math.max(power, 1e-12)) * 10) / 10;
}

export function spectralTargetsFor(genreId: string, blueprint: boolean | string = false): SpectralTargets {
  // Corps v3 mesuré : trap 9,8 % contre ~28 % en référence (l'énergie
  // libérée du sub était partie en 120-500, 26,3 %) ; afro 24,3 % et
  // amapiano 19,5 % déjà sains ; maqâm blueprint 3,3 % (palette
  // documentée, cible douce : on ne force pas un corps de trap sur
  // un oud). Plancher trap 16 % : viser 28 d'un coup exigerait de
  // regonfler le grave, ce que Lorenzo ne veut pas (sub ≤55 %).
  // Flamenco acoustique : pas de sub synthétique à viser (guitare,
  // cajón, palmas — l'énergie grave vit en 60-120 Hz, fondamentales
  // mi/la), l'air des palmas est la signature, pas un excès. Sans
  // cibles propres, le garde-fou gonflait la basse vers 15 % de sub.
  if (blueprint === 'flamenco-celtique-balkan') {
    return { sub: [0, 0.15], body: [0.05, 0.65], air: [0, 0.02], width: [0.01, 0.09] };
  }
  // v7 mesuré sur WAV : les cibles blueprint génériques (sub jusqu'à
  // 50 %, largeur dès 0,02) laissaient afrobeat/amapiano s'effondrer
  // dans le grave une fois la basse repliée à son vrai registre
  // (centroïde 639→261 / 826→172 Hz, side/mid 0,074→0,021 /
  // 0,041→0,018 vs v6). Ce sont des genres club : cibles du genre.
  // Pour les autres blueprints, pas de plancher de sub forcé sur un
  // oud/tanpura (13-14 % mesurés, c'est leur nature) et largeur
  // plancher relevée (raga 0,014, maqâm 0,017 mesurés).
  if (blueprint === 'afrobeat') {
    return { sub: [0.25, 0.4], body: [0.14, 0.32], air: [0.003, 0.014], width: [0.04, 0.08] };
  }
  // v11 (stems/diag mesurés) : en amapiano les fondamentales kick +
  // log drum vivent en 60-120 (corps reps 64,6 % avant garde-fou,
  // sub 12,6) — le plafond corps 32 % forçait bodyCut à écraser le
  // log drum (eqLow basse -6, fader -34,6) et le sub restait
  // effondré (6,4 % morceau v10). Le log possède le grave : plafond
  // corps 45 %, la coupe vise le kick (voir bodyCut), pas la basse.
  if (blueprint === 'amapiano') {
    // v15 : plancher d'air 0,3 -> 0,6 % — morceau amapiano mesuré
    // air 0,5 % (hat eqHigh saturé +6, shekere eqHigh +2,5) sous
    // l'air afro 1,3 % ; l'airBoost ne partait jamais.
    return { sub: [0.25, 0.4], body: [0.14, 0.45], air: [0.006, 0.014], width: [0.04, 0.08] };
  }
  // v11 : traditions à bourdon — après le plafond de registre basse
  // (47), l'énergie grave vit en corps 60-120 (maqâm reps 44,5 %,
  // raga 68,9 %, sub ~0-15 : pas de sub synthétique) et la boue
  // tombe (51,5→35,5 / 60,4→22,5 %). Le plafond corps générique
  // 35 % re-déclenchait bodyCut (eqLow basse -6 raga) qui
  // re-concentrait les parts en 120-500 (22,5→32,9 %). Cible de
  // tradition : corps jusqu'à 52 %, pas de plancher sub forcé.
  // Suite v11 : plafond sub 45→55 % — le libre graine 1000
  // (blueprint maqâm + piste 808, registre basse replié 31-43)
  // mesurait reps sub 47,9 % : le subCut maximal (basse/kick
  // reculés, eqLow master -7) effondrait le morceau (RMS
  // -16,6→-19,3, centroïde 377→678, boue 23,4→36,2 % en part
  // relative). Maqâm pur (reps sub 19,4 %) et raga (9,1 %) ne
  // touchent pas ce plafond ; la fusion libre garde son sub,
  // corps/boue restent gardés par leurs propres cibles.
  if (blueprint === 'maghreb-levant' || blueprint === 'inde') {
    // v12 : plafond corps 52 -> 44 % — suite v11 mesurée morceau
    // maqâm corps 54,2 % (boue 25,0), raga 46,0 % (boue 30,8) :
    // l'énergie déménagée de la boue domine maintenant en 60-120.
    // Le bodyCut générique (eqLow/fader basse, eqLow kick) + le
    // levier eqMid harmonique (voir garde-fou) rééquilibrent sans
    // rouvrir la boue : on coupe le grave ET on lève le 500-2k.
    // v13 : 44 -> 40 % — morceau v12 maqâm corps encore 49,8 %
    // (première bande, boue 25,5), raga 38,1 % (boue 33,3) : les
    // reps atterrissent sous 44 mais les sections éparses bourdon
    // reconcentrent le morceau. Le bodyCut suit (visée plafond-4)
    // et le seuil boue canal descend en parallèle (voir garde-fou)
    // pour que la part relative de boue ne remonte pas encore.
    return { sub: [0, 0.55], body: [0.03, 0.36], air: [0, 0.016], width: [0.04, 0.09] };
  }
  // v8 : plafond d'air 1,2→1,6 % (maqâm mesuré 1,54 % sur reps :
  // l'airCut éteignait riq/hat alors que le morceau finissait à
  // 0,93 % — les cymbalettes du riq sont la signature, pas un excès)
  // et plancher de largeur 0,025→0,04 (raga reps 0,040/0,029 jugés
  // « dans la cible », morceau quasi mono à 0,014 : les sections
  // éparses alap/jor diluent l'image que les reps ne voient pas).
  if (blueprint) return { sub: [0.08, 0.45], body: [0.03, 0.35], air: [0, 0.016], width: [0.04, 0.09] };
  if (TRAP_FAMILY.includes(genreId)) return { sub: [0.45, 0.55], body: [0.16, 0.32], air: [0, 0.012], width: [0.04, 0.08] };
  if (genreId === 'afrobeats' || genreId === 'amapiano') return { sub: [0.25, 0.4], body: [0.14, 0.32], air: [0.003, 0.014], width: [0.04, 0.08] };
  return { sub: [0.25, 0.55], body: [0.1, 0.34], air: [0, 0.015], width: [0.03, 0.08] };
}

/** dB à appliquer à une bande pour passer de la part s à la part aim. */
function shareDb(s: number, aim: number): number {
  const sc = Math.max(0.0005, Math.min(0.95, s));
  return 10 * Math.log10((aim * (1 - sc)) / (sc * (1 - aim)));
}

const WIDTH_TARGET: Partial<Record<TrackRole, number>> = {
  melody: 0.5, chords: 0.65, counter: 0.8, arp: 0.75, pad: 0.85,
  hat: 0.4, openhat: 0.5, perc: 0.55, cymbal: 0.65, clap: 0.35,
  fx: 0.7, sample: 0.5, chops: 0.5, voice: 0.35,
};
const PAN_TARGET: Partial<Record<TrackRole, number>> = {
  melody: 0.14, chords: -0.3, counter: 0.42, arp: -0.38, pad: 0.18,
  hat: 0.22, openhat: -0.28, perc: 0.42, cymbal: 0.32, clap: 0.18,
};

/**
 * Une passe de correction bornée vers les cibles, depuis les parts
 * mesurées sur le hook rendu. Pur et testable : ne rend que des
 * réglages (faders basse/kick/hats, eqLow/eqHigh pistes et master,
 * highCut hats, pans/widths, largeur master), jamais de notes.
 * Verrous de Lorenzo respectés paramètre par paramètre.
 */
export function spectralGuardrail(
  p: Project,
  genre: GenreProfile,
  shares: BandShares,
  opts: {
    blueprint?: boolean | string; lockedOf?: LockedParamsOf; strength?: number;
    /** part >6 kHz du pattern épars (intro/build) seul, si mesurée :
     * l'intro amapiano kick/hat dominait l'air (1,67 % sur l'extrait
     * intro+montée) alors que le combiné du morceau diluait l'excès */
    sparseAir?: number;
  } = {},
): { project: Project; lines: string[]; moved: boolean } {
  const targets = spectralTargetsFor(genre.id, opts.blueprint);
  const strength = opts.strength ?? 0.85;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  const master: MasterSettings = { ...p.master };
  const fx = { ...p.fx };
  const lines: string[] = [];
  let moved = false;
  const counters: Partial<Record<TrackRole, number>> = {};

  // visée basse dans la fourchette quand on corrige : le morceau
  // complet (couplets épars) concentre plus de sub que le hook
  const subAim = targets.sub[0] + (targets.sub[1] - targets.sub[0]) * 0.25;
  const airAim = genre.id === 'afrobeats' || genre.id === 'amapiano' ? 0.008 : 0.0075;
  let subCut = 0;
  let subBoost = 0;
  // Déclencheur v4 : avant, sub > visée+0,04 coupait afro (35,3 %)
  // et amapiano (37 %) pourtant DANS leur cible 25-40, et chaque
  // passe regonflait le bas-médium master (boue 120-500). On ne
  // coupe plus qu'au voisinage du plafond ; la visée basse ne sert
  // qu'à dimensionner la coupe quand elle a lieu.
  if (shares.sub > (opts.blueprint ? targets.sub[1] : targets.sub[1] - 0.015)) subCut = Math.min(7, -shareDb(shares.sub, subAim) * strength);
  // v8 : pas de subBoost quand le corps ou la boue sont déjà en
  // excès — amapiano reps sub 18,9 % mais corps 51,6 % : remonter
  // la basse (×2 passes) a poussé le morceau à 44,6 % de sub ;
  // raga sub 0 % reps mais boue 69 % : la basse remontée nourrit
  // le 120-500. L'énergie grave est là, elle est juste plus haut.
  // v18 : marge corps +8 pts quand la boue est contenue — dnb app
  // sub 8,8 % / corps 37,7 % (plafond 34) bloquait tout subBoost
  // pré-drive et le post-drive seul ne rattrapait pas le registre.
  // Intégration inf14 : marge bornée au corps absolu ≤ 45 % — le
  // plafond amapiano (45) + 8 laissait passer le corps 51,6 % de
  // v8 (subBoost remontait la basse, morceau poussé à 44,6 % de
  // sub) ; au-delà de 45 % le grave domine déjà, l'interdit v8 tient.
  else if (shares.sub < targets.sub[0] - 0.04 && shares.low <= Math.min(targets.body[1] + 0.08, 0.45) && shares.lowMid <= 0.35) subBoost = Math.min(3, shareDb(shares.sub, subAim) * strength);
  // v19 : sub effondré mais corps dominant (lofi v18 sub 5,7 %,
  // corps 60,7 %) — le subBoost fader est interdit (il nourrit
  // le corps, fondamentales 78/104 Hz), la couche sub sinus à
  // l'octave crée le 20-60 Hz absent sans toucher au corps.
  const subLayerBoost = subBoost === 0 && subCut === 0
    && shares.sub < targets.sub[0] - 0.04 && shares.low > 0.45
    && !opts.blueprint ? 0.45 : 0;
  // Corps 60-120 sous le plancher (trap v3 : 9,8 % pour 16 visés)
  const bodyAim = Math.min(targets.body[1] - 0.02, targets.body[0] + 0.04);
  const bodyBoost = shares.low < targets.body[0]
    ? Math.min(4, shareDb(shares.low, bodyAim) * strength) : 0;
  // v7 : corps en excès jamais coupé avant (seul le boost existait) —
  // amapiano mesuré 36 % en 60-120 Hz pour une cible ≤32, afro 33 %.
  // v8 : bodyCut renforcé (facteur 0,6→0,85) — amapiano reps corps
  // 50,0→41,2 % en deux passes pour une cible ≤32, afro 43,8 %.
  // Ne se déclenche que hors cible : rap (26,6 %) et flamenco
  // (plafond 65 %) intacts.
  // v15 : cap 3,5 -> 5 — house mesurée corps reps 72,2 -> 69,6 %
  // après deux passes (cible <=34), gamelan 60,2 -> 41,0, maqâm
  // morceau 51,2 : le cap bornait la correction avant la cible.
  const bodyCut = shares.low > targets.body[1] + 0.02
    ? Math.min(5, -shareDb(shares.low, Math.max(0.05, targets.body[1] - 0.04)) * 0.85 * strength) : 0;
  let airCut = 0;
  if (shares.air > targets.air[1] || shares.air > airAim * 1.6) airCut = Math.min(9, -shareDb(shares.air, airAim) * strength);
  const airBoost = shares.air < targets.air[0] ? 1 : 0;
  // Air d'intro différencié (amapiano seul, cause documentée v3) :
  // correction hats uniquement, ni eqHigh master ni mélodie, pour
  // ne pas éteindre l'air du drop — et l'afro (0,61 %) n'est jamais
  // concerné. Ne se déclenche que si le combiné est déjà chargé.
  const sparseAirCut = genre.id === 'amapiano' && opts.sparseAir !== undefined
    && opts.sparseAir > targets.air[1] && shares.air > 0.008
    ? Math.min(3, -shareDb(opts.sparseAir, 0.011) * 0.5 * strength) : 0;
  // v8 : présence 2-6 kHz effondrée sans garde-fou bas (amapiano
  // morceau 7,1→1,1 % v6→v7, afro 13,9→6,1) : sous 2 % en
  // afro/amapiano, les rôles qui portent la présence s'ouvrent.
  // Suite v11 : traditions à bourdon aussi (maqâm morceau présence
  // 1,4 %, centroïde tombé 383→306 Hz en v11 — moins boueux mais
  // plus mat ; raga 0,9 %). Même coupe bornée, verrous respectés.
  const droneTradition = opts.blueprint === 'maghreb-levant' || opts.blueprint === 'inde';
  // v15 : présence effondrée mesurée aussi hors afro/bourdon —
  // jazz reps 0,9-1,6 %, gamelan 0,3-0,7 %, latin 1,1-1,4 %,
  // bulerías morceau 1,4 % (palmas solo présence 29 % mais basse
  // synthétique 12 LU au-dessus : caractère enterré, pas absent).
  // Tout blueprint sous 2 % ouvre la présence ; flamenco seulement
  // si l'air n'est pas déjà en excès (garde v14 palmas).
  // Écart app/preuves (2026-12-18, MP3 Lorenzo trap : présence
  // 2-6 kHz ~3 % morceau, centroïde 293 Hz, mat) : sans blueprint
  // (genre libre/trap), tout genre sous 1,2 % reps est mat mesuré,
  // même ouverture bornée (+1,5 dB eqHigh harmoniques/passe,
  // verrous respectés, l'airCut contre-balance tout excès d'air).
  // Union inf11 : seuils v15 partout où un blueprint parle, plancher
  // écart 1,2 % en plus — sauf flamenco air en excès, où la garde
  // palmas v15 prime sur le plancher générique.
  // Parité app (audit 2026-12-18, dnb variante 4 : air morceau
  // 16,5 % pour cible ≤1,5, eqHigh mélodique +4,9) : ouvrir la
  // présence quand l'air mesuré est déjà en excès nourrit l'air.
  // Garde généralisée (avant : flamenco seul) — pas de boost si
  // air > 2× le plafond cible.
  const presenceBoost = shares.air < targets.air[1] * 2 && (((genre.id === 'afrobeats' || genre.id === 'amapiano' || droneTradition
    || (typeof opts.blueprint === 'string' && opts.blueprint !== 'flamenco-celtique-balkan')
    || (opts.blueprint === 'flamenco-celtique-balkan' && shares.air < 0.02))
    && shares.presence < 0.02)
    || (shares.presence < 0.012
      && !(opts.blueprint === 'flamenco-celtique-balkan' && shares.air >= 0.02))) ? 1 : 0;
  // Suite v11 boue maqâm : le seuil d'action 40 % ne se déclenchait
  // jamais — reps mesurés 35,5 % (fenêtre 8192 + pondération
  // patterns) pendant que le morceau auditait 41,9 % en 120-500,
  // dont 34,3 % en 120-200 (basse mutée 58 % de la boue solo,
  // darbuka-dum 12 %, ney 5 %, qanun 5 %). En bourdon, les actions
  // anti-boue (lowCut harmoniques, envois/retours reverb) partent
  // dès 32 % reps ; les autres univers gardent 40 %.
  // v13 : seuil boue canal bourdon 32 -> 26 % reps, amapiano 20 %.
  // Morceau v12 : boue maqâm 25,5 / raga 33,3 / amapiano 21,4 % en
  // hausse relative pendant que le corps baissait — mais les reps
  // mesurent sous l'ancien seuil 32/40, donc les actions canal
  // (coupe-bas harmoniques, envois et retours reverb : pratique
  // documentée, HP retours 200-400 Hz, HP pistes non-grave,
  // malinowaudio.com/blog/muddy-mix-fix,
  // quantaramusic.com/learn/why-does-my-mix-sound-muddy) ne
  // partaient jamais. Afrobeat (boue 29,8 %) et flamenco gardent
  // leurs seuils : non-régression caractère demandée.
  const amapianoMud = opts.blueprint === 'amapiano';
  // v15 : seuil canal amapiano 20 -> 16 % reps — les accords piano
  // (85 % de boue solo) et le contre (99,9 %, fondamentales
  // 196-370 Hz) restaient lowCut 125 Hz car les reps initiales
  // mesuraient sous 20 % pendant que le morceau finissait à 23,2 %.
  const mudThreshold = droneTradition ? 0.26 : amapianoMud ? 0.10 : 0.4;
  // Largeur : avant, side/mid <0,05 « élargissait » l'amapiano déjà
  // dans la cible (0,040) en remontant mélodie/accords de +1 dB.
  // On n'ouvre que sous le plancher, on ne resserre qu'au-dessus
  // du plafond (à 0,005 près pour ne pas osciller entre passes).
  const widthLow = shares.sideMid < targets.width[0];
  const widthHigh = shares.sideMid > targets.width[1] - 0.005;

  const tracks = p.tracks.map((t) => {
    const k = counters[t.role] ?? 0;
    counters[t.role] = k + 1;
    const locked = opts.lockedOf?.(t);
    const m = { ...t.mixer };
    const before = JSON.stringify(m);
    if (subCut > 0.15) {
      if (t.role === 'bass') {
        if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(4, 0.45 * subCut), -40, 6));
        if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - Math.min(1.5, 0.2 * subCut), -6, 6));
      }
      if (t.role === 'kick') {
        if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(6.5, 1.1 * subCut), -40, 6));
        if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - Math.min(3.5, 0.55 * subCut), -6, 6));
      }
    }
    if (bodyCut > 0.15) {
      // v11 amapiano : le log drum possède le grave, le kick recule
      // (pratique documentée : kick court, poids plus haut, sub
      // roulé). Avant, bodyCut écrasait la basse (eqLow -6, fader
      // -34,6 mesurés) pendant que le kick (59 % de l'énergie solo
      // du hook, crest 19) ne perdait que de l'eqLow : sub effondré
      // et crest intact. En amapiano la coupe volume vise le kick,
      // la basse ne perd que la moitié de l'eqLow.
      const logOwns = opts.blueprint === 'amapiano';
      if (t.role === 'bass') {
        // suite v11 : en amapiano l'eqLow basse ne recule plus du
        // tout — le shelf 110 Hz coupait aussi la couche sub du log
        // (eqLow basse -3,1 mesuré stems, sub morceau 8,3 %) pendant
        // que l'excès de corps venait du kick (63 % de corps solo).
        if (!logOwns && !locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - bodyCut, -6, 6));
        if (!logOwns && !locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(3.5, 0.7 * bodyCut), -40, 6));
      }
      if (t.role === 'kick') {
        // v11 amapiano : pas d'eqLow kick — le shelf 110 Hz coupe
        // aussi le sub déjà sous le plancher (reps sub 17,4→11,2 %
        // après bodyCut mesuré) ; le volume kick suffit à reculer
        // le corps sans creuser le sub.
        if (!logOwns && !locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - Math.min(3.5, 0.8 * bodyCut), -6, 6));
        // v15 : le kick porte le corps mesuré (maqâm 62,5 % du corps
        // solo, house fondamentale 60-90 Hz = 55,5 % du morceau) et
        // ne perdait que de l'eqLow shelf 110 Hz, au-dessus de sa
        // fondamentale : son fader recule aussi (simulation maqâm
        // kick -2 dB : corps morceau 51,2 -> 41,2 %, présence/air
        // en hausse). Amapiano inchangé (log possède le grave).
        if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - Math.min(2.5, (logOwns ? 0.75 : 0.5) * bodyCut), -40, 6));
      }
    }
    if (subBoost > 0.15 && t.role === 'bass' && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume + Math.min(2, 0.5 * subBoost), -40, 6));
    }
    if (bodyBoost > 0.15 && !locked?.has('eqLow')) {
      // eqLow canal = shelf 110 Hz : il lève le corps (harmonique 2
      // de la 808, knock du kick) ; le tilt master (shelf 90 Hz,
      // plus bas) reprend le sub en dessous — net : bascule
      // 20-60 → 60-120 sans regonfler le sub au-delà de la cible.
      if (t.role === 'bass') m.eqLow = r1(clamp(m.eqLow + Math.min(2.5, 0.6 * bodyBoost), -6, 6));
      if (t.role === 'kick') m.eqLow = r1(clamp(m.eqLow + Math.min(2, 0.5 * bodyBoost), -6, 6));
    }
    if (sparseAirCut > 0.15 && ['hat', 'openhat'].includes(t.role)) {
      if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - sparseAirCut, -8, 6));
      if (!locked?.has('highCut')) m.highCut = Math.min(m.highCut, 10000);
    }
    if (airCut > 0.15) {
      if (['hat', 'openhat', 'cymbal'].includes(t.role)) {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(8, 1.2 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) {
          m.highCut = Math.min(m.highCut, TRAP_FAMILY.includes(genre.id) ? 10000 : airCut > 2 ? 10000 : 12000);
        }
        if (!locked?.has('volume')) {
          m.volume = r1(clamp(m.volume - Math.min(5, 0.5 * airCut), -40, 6));
        }
      }
      if (['snare', 'clap'].includes(t.role)) {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(8, 1.2 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) m.highCut = Math.min(m.highCut, 9000);
      }
      if (['melody', 'counter', 'arp'].includes(t.role) && !locked?.has('eqHigh')) {
        m.eqHigh = r1(clamp(m.eqHigh - Math.min(2, 0.3 * airCut), -6, 6));
      }
      // Air extrême (>2,5× plafond, v4 : 16,5 % vs 1,5) : les
      // accords/pad/sample portent l'air (guitares rythmiques) et
      // n'étaient jamais coupés — eqHigh borné, verrou respecté.
      if (shares.air > targets.air[1] * 2.5
        && ['chords', 'pad', 'sample', 'chops'].includes(t.role) && !locked?.has('eqHigh')) {
        m.eqHigh = r1(clamp(m.eqHigh - Math.min(3, 0.35 * airCut), -6, 6));
      }
      // v14 : palmas/cajón flamenco exempts de l'airCut (comme la
      // boue) — le coupe-bas 10 kHz + eqHigh -1,5 posés sur les
      // palmas étaient le verrou de l'air bulerías (0,8 % morceau
      // malgré la garde TP remontée), pas la garde elle-même.
      if (t.role === 'perc' && opts.blueprint !== 'flamenco-celtique-balkan') {
        if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - Math.min(6, 0.8 * airCut), -8, 6));
        if (airCut > 1.5 && !locked?.has('highCut')) m.highCut = Math.min(m.highCut, 10000);
      }
    }
    if (airBoost) {
      // v8 : l'air afro/amapiano est porté par le shekere (perc,
      // 274-295 notes, eqHigh resté à +0,5 en v7 pendant que le hat
      // shaker épars saturait à +6) — perc éclaircie et niveaux
      // hat/perc relevés, verrous respectés paramètre par paramètre.
      if (['hat', 'openhat', 'perc'].includes(t.role) && !locked?.has('eqHigh')) {
        m.eqHigh = r1(clamp(m.eqHigh + 2, -7, 6));
      }
      if (['hat', 'openhat', 'perc'].includes(t.role) && !locked?.has('volume')) {
        m.volume = r1(clamp(m.volume + 1.5, -40, 6));
      }
    }
    // v8 boue forte (>40 % en 120-500, hors flamenco) : le coupe-bas
    // des harmoniques remonte (qanun accords lowCut 110 en v7, fader
    // -3,8, fondamentale ~370 Hz : tout passe) et leur eqLow recule,
    // en plus du peaking master. Verrous respectés.
    if (shares.lowMid > mudThreshold && opts.blueprint !== 'flamenco-celtique-balkan'
      && ['chords', 'pad', 'counter'].includes(t.role)) {
      // v9 : boue très forte (>50 %, raga reps 61-64 % v8) — le
      // coupe-bas monte plus haut et l'eqLow recule davantage ; le
      // peaking master était déjà au plancher -4 sans suffire.
      const strong = shares.lowMid > 0.5;
      // v13 : plafond coupe-bas bourdon relevé (260) — raga boue
      // morceau 32,8 % après premier rendu v13, les fondamentales
      // harmoniques vivent au-dessus, le bas de caisse est la boue.
      if (!locked?.has('lowCut')) m.lowCut = Math.round(Math.min(strong ? 300 : droneTradition ? 260 : 220,
        Math.max(m.lowCut * 1.5, droneTradition ? 220 : 0))); // v14 : tanpura/bansuri restaient à 150 (×1,5 depuis 100), porteurs boue mesurés
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - (strong ? 1.5 : 1), -6, 6));
    }
    // v9 : en boue très forte, mélodie/arpège (oud lowCut 110,
    // sitar 100, fondamentales ≥440 Hz) perdent aussi leur bas
    // inutile — résonances de caisse dans le 120-500.
    // v10 : seuil abaissé à 40 % et plafond relevé (mesuré avant :
    // maqâm reps 51,4→46,0 % après eqLowMid -4, morceau 46,4 % ;
    // raga reps 70,1→66,7 %, morceau 64,4 % — le peaking master
    // seul ne suffit plus, les résonances de caisse oud/sitar et
    // le retour de reverb portent l'étage).
    if (shares.lowMid > mudThreshold && opts.blueprint !== 'flamenco-celtique-balkan'
      && ['melody', 'arp'].includes(t.role) && !locked?.has('lowCut')) {
      m.lowCut = Math.round(Math.min(shares.lowMid > 0.5 ? 260 : droneTradition ? 240 : 200, m.lowCut * 1.3));
    }
    // v10 boue : les envois reverb des rôles harmoniques reculent
    // (qanun 0,28, tanpura 0,25, contre 0,23-0,25 mesurés avant :
    // la queue remplit les creux entre notes exactement dans le
    // 120-500). Verrou 'reverb' respecté, flamenco exempté.
    if (shares.lowMid > mudThreshold && opts.blueprint !== 'flamenco-celtique-balkan'
      && ['chords', 'pad', 'counter', 'melody', 'arp'].includes(t.role)
      && !locked?.has('reverb')) {
      m.reverb = Math.round(m.reverb * (shares.lowMid > 0.5 ? 0.8 : 0.88) * 1000) / 1000;
    }
    // v10 boue très forte (>55 %, raga reps 70 %) : le corps des
    // percussions (tabla bayan, darbuka dum) perd son bas inutile
    // sans perdre la frappe — coupe-bas borné, verrou respecté.
    if (shares.lowMid > 0.55 && opts.blueprint !== 'flamenco-celtique-balkan'
      && t.role === 'perc' && !locked?.has('lowCut')) {
      m.lowCut = Math.round(Math.min(260, m.lowCut * 1.25));
    }
    // v14 : en bourdon, les percussions de peau (tabla bayan/dayan
    // = 48,6 % de la boue solo raga mesurée aux stems) perdent leur
    // bas dès le seuil boue, pas seulement en boue très forte :
    // coupe-bas plancher 190, plafond 220, frappe préservée.
    if (droneTradition && shares.lowMid > mudThreshold
      && t.role === 'perc' && !locked?.has('lowCut')) {
      // v15 : plancher 190 -> 220, plafond 260 — simulation raga
      // (perc 230 + coupe master -4,4/270 Hz + tanpura/bansuri
      // -1 dB) : boue morceau 27,5 -> 21,3 %, corps tenu.
      m.lowCut = Math.round(Math.min(260, Math.max(m.lowCut * 1.3, 220)));
    }
    // v15 : bourdon sous la mélodie (pratique tanpura/qanun
    // documentée : le bourdon reste derrière, largeur étroite) —
    // tanpura et bansuri au même fader que le sitar portaient
    // 47,3 % de la boue solo raga ; en boue bourdon, les rôles
    // harmoniques reculent de 0,7 dB (verrou volume respecté),
    // la mélodie ne bouge pas.
    if (droneTradition && shares.lowMid > mudThreshold
      && ['chords', 'pad', 'counter'].includes(t.role) && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 0.7, -40, 6));
    }
    // v15 : boue très forte générique (latin reps 78,0 %, morceau
    // 55,8 % dont 49,4 % en 120-200 Hz) : la basse fondamentale
    // ~150 Hz est le porteur et aucun levier canal ne la touchait
    // (seul le peaking master 350 Hz, qui la manquait). Hors
    // flamenco (traité ci-dessous) et hors amapiano (log drum),
    // la basse recule en boue >45 % reps.
    if (shares.lowMid > 0.45 && opts.blueprint !== 'flamenco-celtique-balkan'
      && opts.blueprint !== 'amapiano' && t.role === 'bass') {
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - 1.5, -40, 6));
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - 1, -6, 6));
    }
    // v15 flamenco : la basse synthétique du blueprint mesurée
    // 80,7 % de l'énergie solo du hook bulerías, 12 LU au-dessus
    // de la guitare et des palmas (présence morceau 1,4 %, air
    // 1,4 %, side/mid 0,028) — ce n'est pas le corps de guitare
    // protégé par l'exemption boue, c'est un synthé qui enterre
    // le caractère acoustique. Simulation basse -3 dB : corps
    // 38,0 -> 31,6 %, médium 8,6 -> 13,5 %, présence 1,4 -> 2,3 %,
    // air 1,4 -> 2,2 %, side/mid 0,028 -> 0,044. Recul borné
    // -1,5 dB par passe quand la boue reps dépasse 45 %.
    if (opts.blueprint === 'flamenco-celtique-balkan' && shares.lowMid > 0.45
      && t.role === 'bass' && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 1.5, -40, 6));
    }
    if (presenceBoost && ['melody', 'chords', 'counter', 'arp'].includes(t.role) && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh + 1.5, -6, 6));
    }
    // v15 : en flamenco la présence est portée par les palmas/
    // cajón (palmas solo présence 29,4 % + air 34,2 %, eqHigh
    // resté +0,3) : elles s'ouvrent aussi, comme l'exemption
    // airCut v14 les protégeait.
    if (presenceBoost && opts.blueprint === 'flamenco-celtique-balkan'
      && t.role === 'perc' && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh + 1.5, -6, 6));
    }
    // v12 corps bourdon dominant (maqâm morceau 54,2 % en 60-120,
    // raga 46,0 %, boue déjà redescendue 25,0/30,8 %) : couper le
    // grave seul ferait remonter la part relative de boue. Le
    // rééquilibrage lève aussi le médium harmonique (eqMid canal,
    // peaking 1,1 kHz : étage 500-2k, au-dessus de la boue) sur
    // mélodie/accords/contre/arpège, en plus du bodyCut basse/kick.
    // Présence/air déjà ouverts par presenceBoost quand <2 %.
    if (droneTradition && bodyCut > 0.15
      && ['melody', 'chords', 'counter', 'arp'].includes(t.role)
      && !locked?.has('eqMid')) {
      // pondéré par le médium déjà présent : maqâm reps 500-2k
      // 3,4 % (levier plein, -> 8,2 %), raga 8,8 % (levier réduit,
      // sinon 19,4 % et boue relative 25,8 -> 31,9 % mesurés diag v12)
      const midNeed = Math.max(0.25, Math.min(1, (0.12 - shares.mid) / 0.09));
      m.eqMid = r1(clamp((m.eqMid ?? 0) + Math.min(1.8, 0.9 * bodyCut) * midNeed, -6, 6));
    }
    if (widthLow) {
      // les rôles larges remontent un peu : dans l'intro amapiano le
      // pad mesuré sur le drop était inaudible face au kick/hat mono,
      // ouvrir les pans ne suffisait pas (side/mid song 0,030)
      if (['melody', 'chords', 'counter', 'arp', 'pad'].includes(t.role) && !locked?.has('volume')) {
        // suite v11 : en bourdon boueux, le boost largeur (+3 dB
        // mesuré maqâm sur qanun/ney, porteurs de boue) est plafonné
        // à +1,2 dB sur accords/pad/contre — la largeur vient alors
        // des pans/widths et du master ×1,30, pas du volume des
        // pistes qui remplissent le 120-500. Mélodie/arpège gardent
        // le boost plein (présence).
        const cap = droneTradition && shares.lowMid > mudThreshold
          && ['chords', 'pad', 'counter'].includes(t.role) ? 1.2 : 3;
        const boost = clamp(2.5 * Math.log2(0.055 / Math.max(shares.sideMid, 0.004)), 0, cap);
        m.volume = r1(clamp(m.volume + boost, -40, 6));
      }
      const wTarget = WIDTH_TARGET[t.role];
      if (wTarget !== undefined && !locked?.has('width')) {
        m.width = Math.round(Math.max(m.width ?? 0, wTarget) * 100) / 100;
      }
      // pans du blueprint = palette documentée, jamais écrasés ici ;
      // v8 : mais quand la largeur mesurée est sous le plancher, un
      // pan quasi central (raga mélodie -0,1, accords 0,2) s'ouvre à
      // mi-chemin vers la cible, signe du blueprint conservé —
      // sinon le garde-fou ne peut rien pour l'image monde.
      const panBase = PAN_TARGET[t.role];
      if (panBase !== undefined && !locked?.has('pan')) {
        const target = (k % 2 === 1 ? -panBase : panBase);
        if (!opts.blueprint) {
          if (Math.abs(m.pan) < Math.abs(target)) m.pan = target;
        } else if (Math.abs(m.pan) < Math.abs(target)) {
          const signed = (m.pan < 0 ? -1 : 1) * Math.abs(target);
          m.pan = Math.round((m.pan + signed) / 2 * 100) / 100;
        }
      }
    }
    if (widthHigh && WIDTH_TARGET[t.role] !== undefined && !locked?.has('width')) {
      // resserrage v4 : avant, seule la largeur master bougeait et
      // son plancher ×0,85 bloquait la correction (rap/afro restés
      // à 0,084/0,082). Les widths des rôles larges reculent aussi,
      // plancher 0,25 : on vise ~0,06, pas le mono.
      if ((m.width ?? 0) > 0.25) m.width = Math.round(Math.max(0.25, (m.width ?? 0) * 0.85) * 100) / 100;
    }
    if (JSON.stringify(m) !== before) moved = true;
    if (subLayerBoost > 0 && t.role === 'bass' && t.bass
      && ['finger', 'pick', 'upright', 'muted', 'synth', 'acid'].includes(t.bass.type)
      && !locked?.has('volume')) {
      const beforeLayer = t.bass.subLayer ?? 0;
      const nextLayer = Math.round(clamp(beforeLayer + subLayerBoost, 0, 0.75) * 100) / 100;
      if (nextLayer !== beforeLayer) {
        moved = true;
        return { ...t, mixer: m, bass: { ...t.bass, subLayer: nextLayer } };
      }
    }
    return { ...t, mixer: m };
  });

  if (subCut > 0.15) {
    const before = master.eqLow;
    master.eqLow = r1(clamp(master.eqLow - Math.min(3, 0.35 * subCut), -7, 2));
    // eqLowMid master (peaking 350 Hz) : avant, chaque coupe de sub
    // le remontait et l'énergie libérée partait en 120-500 (trap
    // 26,3 %, corps 60-120 resté à 9,8 %). Il ne remonte plus que
    // si le bas-médium est réellement creux.
    const lowMidMove = shares.lowMid < 0.16 ? Math.min(1.5, 0.35 * subCut) : 0;
    if (lowMidMove) master.eqLowMid = r1(clamp((master.eqLowMid ?? 0) + lowMidMove, -5, 1.2));
    if (master.eqLow !== before) moved = true;
    lines.push(`sub 20-60 Hz à ${(shares.sub * 100).toFixed(1)} % de l’énergie (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)} %) → basse/kick reculés, eqLow master ${master.eqLow >= 0 ? '+' : ''}${master.eqLow.toFixed(1)} dB${lowMidMove ? `, bas-médium +${lowMidMove.toFixed(1)} dB (creux mesuré)` : ''}.`);
  }
  if (bodyBoost > 0.15) {
    // tilt : shelf master 90 Hz repris pendant que les shelf canal
    // 110 Hz lèvent basse/kick — seulement si le sub a de la marge
    // au-dessus de son plancher, sinon on ne touche pas au master.
    let tilt = 0;
    if (shares.sub > targets.sub[0] + 0.01) {
      tilt = Math.min(1.2, 0.3 * bodyBoost);
      master.eqLow = r1(clamp(master.eqLow - tilt, -7, 2));
    }
    // boue 120-500 en excès : le peaking 350 Hz recule au lieu de
    // gonfler (trap v3 : 26,3 % là, 9,8 % dans le corps)
    let mudCut = 0;
    if (shares.lowMid > 0.24) {
      mudCut = Math.min(2, -shareDb(shares.lowMid, 0.2) * 0.7 * strength);
      master.eqLowMid = r1(clamp((master.eqLowMid ?? 0) - mudCut, -5, 1.2));
    }
    moved = true;
    lines.push(`corps 60-120 Hz à ${(shares.low * 100).toFixed(1)} % (cible ${Math.round(targets.body[0] * 100)}-${Math.round(targets.body[1] * 100)} %) → eqLow basse/kick levés (harmonique 2/knock)${tilt ? `, tilt eqLow master -${tilt.toFixed(1)} dB pour tenir le sub` : ''}${mudCut ? `, boue 120-500 (${(shares.lowMid * 100).toFixed(1)} %) eqLowMid master -${mudCut.toFixed(1)} dB` : ''}.`);
  }
  // v7 : boue 120-500 coupée indépendamment du corps — avant, le
  // mudCut ne vivait que dans la branche bodyBoost, donc jamais
  // déclenché pour maqâm (53 % en 120-500, corps dans la cible) ni
  // raga (62 %). Seuil haut (34 %) et coupe bornée : le corps de
  // guitare flamenco (25-50 %) n'est pas une boue à effacer.
  // v12 : seuil bourdon 30 -> 26 % reps, visée 26 -> 22 %, facteur
    // 0,6 -> 0,9 en bourdon — le bodyCut v12 (corps 55,6 -> 44,0 %
    // reps raga, 52,3 -> 43,5 maqâm) faisait remonter la part
    // relative de boue (morceau raga 31,3 -> 36,4 %, maqâm
    // 24,2 -> 27,9 %) : la coupe 240 Hz doit suivre le déménagement
    // d'énergie, sinon on échange un corps dominant contre de la boue.
  // v13 : seuil master amapiano 20 % reps (morceau 21,4 % en
  // hausse, jamais corrigé avant), visées resserrées bourdon
  // 22 -> 19 % / amapiano 17 % et facteur bourdon 0,9 -> 1,0 :
  // la coupe suit le bodyCut v13 (plafond corps 40 %) au lieu de
  // laisser la part relative de boue remonter comme en v12
  // (+1,3 maqâm / +2,0 raga). Le drive mesuré après le garde-fou
  // compense le loudness (hook amapiano -12,4 LUFS à tenir).
  // v15 seuils master par famille mesurée (morceau avant) :
  // afrobeat boue 29,5 % eqLowMid resté 0 (seuil générique 34 %),
  // amapiano 23,2 % eqLowMid 0, jazz 38,4 / gamelan 33,8 /
  // latin 55,8 % coupés à 350 Hz alors que leur boue vit en
  // 120-200 Hz (latin 49,4 % là) : seuil afro 24 %, amapiano
  // 16 %, blueprint générique 28 %, centre du peaking par
  // famille (inde 270 : tabla dayan fondamentale ~272 Hz et
  // boue 200-350 = 17,3 % du morceau ; maghreb 230 ; afro/
  // amapiano 290, boue 200-350 dominante ; autre blueprint
  // 210, boue 120-200 dominante ; sans blueprint 350 inchangé).
  const afroMud = opts.blueprint === 'afrobeat';
  const flamencoMud = opts.blueprint === 'flamenco-celtique-balkan';
  // v15 itération 2 (rendus après mesurés) : amapiano reps boue
  // 9,9/15,8 % mais morceau 23,1 % — le drive +10 et sa saturation
  // génèrent la boue 200-350 après la mesure du garde-fou, seuil
  // 16 % jamais franchi en reps, eqLowMid resté 0. Seuil 10 %.
  // Sans blueprint (boom bap app graines quelconques, sampling
  // auto : boue morceau 33,9/34,8 %, médium 500-2k 1,2/2,3 %,
  // centroïde 236/276 Hz, eqLowMid signature +1,2 conservé) :
  // seuil 34 -> 28 %, visée 24 %, centre 290 Hz.
  const masterMudThreshold = droneTradition ? 0.26 : amapianoMud ? 0.10
    : afroMud ? 0.24 : flamencoMud ? 0.34 : opts.blueprint ? 0.28 : 0.28;
  if (shares.lowMid > masterMudThreshold) {
    // v9 : plancher -4,5 et coupe 2,5 en boue très forte (>50 %) —
    // v8 saturait à -4 en deux passes (maqâm/raga) sans atterrir.
    // v10 : seuil fort 50→45 % (maqâm reps 49,8→45,2 % après
    // retours FX, morceau resté à 46,5 % avec eqLowMid -3,9 :
    // le plancher -4 bloquait la seconde passe).
    // Suite v11 : en bourdon la boue vit en 120-200 (maqâm morceau
    // 34,3 % là, 5,3 % en 200-350) — le peaking master à 350 Hz la
    // manquait (eqLowMid -1,7 sans effet sur l'étage dominant). Le
    // centre descend à 240 Hz, visée 26 % au lieu de 28, seuil
    // 30 % reps (le morceau auditait 41,9 % quand les reps
    // mesuraient 35,5). Flamenco/autres : 350 Hz inchangé.
    const strong = shares.lowMid > 0.45;
    // v13 second rendu raga : reps boue 32,8 % après bodyCut, coupe
    // master plafonnée à -2,0, morceau boue 32,8 % (avant 29,5) —
    // le cap relevé à 2,6 en bourdon et visée 16 % : la coupe doit
    // absorber le déménagement corps->boue, pas seulement le suivre.
    // v14 : raga morceau boue 31,7 % inchangée v13 (corps 41,4 ->
    // 35,8, part relative remontée). Stems jhala : tabla bayan+dayan
    // 48,6 % de la boue solo, tanpura 20,5 %, bansuri 17,5 %.
    // Simulation sur le projet raga produit (même graine) :
    // eqLowMid -4 + retours 450 Hz + coupe-bas perc 200 / tanpura+
    // bansuri 240 -> boue 31,7 -> 26,0 %, corps 35,8 -> 35,0 %,
    // présence/air en hausse, RMS -0,8 dB repris par le drive
    // mesuré. Cap coupe bourdon 2,6 -> 3,6, plancher -4,5.
    // v15 : cap bourdon 3,6 -> 4,4 (simulation raga eqLowMid
    // -4,4 à 270 Hz : boue 27,5 -> 24,6 % avant balance pistes),
    // cap afro/amapiano/blueprint 2 -> 2,6, visées resserrées.
    const mudCut = Math.min(strong ? 2.5 : droneTradition ? 4.4 : 2.6,
      -shareDb(shares.lowMid, droneTradition ? 0.16 : amapianoMud ? 0.15 : afroMud ? 0.19 : flamencoMud ? 0.28 : opts.blueprint ? 0.22 : 0.24)
      * (droneTradition ? 1 : amapianoMud || afroMud ? 0.8 : 0.6) * strength);
    if (mudCut > 0.15) {
      master.eqLowMid = r1(clamp((master.eqLowMid ?? 0) - mudCut, strong || droneTradition ? -4.5 : -4, 1.2));
      const mudFreq = opts.blueprint === 'inde' ? 270
        : opts.blueprint === 'maghreb-levant' ? 230
        : amapianoMud || afroMud ? 290
        : flamencoMud ? undefined
        // v21 : boom bap centre 230 dès le pré-drive (boue mesurée
        // 120-160 Hz dominante au morceau v20, voir
        // postDriveMudTargets) au lieu de 290 générique.
        : opts.blueprint ? 210 : genre.id === 'boombap' ? 230 : 290;
      if (mudFreq) master.eqLowMidFreq = mudFreq;
      moved = true;
      lines.push(`boue 120-500 Hz à ${(shares.lowMid * 100).toFixed(1)} % de l’énergie → eqLowMid master ${(master.eqLowMid ?? 0) >= 0 ? '+' : ''}${master.eqLowMid.toFixed(1)} dB${mudFreq ? ` à ${mudFreq} Hz (étage de boue mesuré de la famille)` : ''} (coupe bornée, le corps reste).`);
    }
  }
  // v7 : présence 2-6 kHz sans garde-fou avant (afrobeat mesuré
  // 13,9 % en v6 contre 0,5-7 % pour les autres univers : shekere/
  // cuivres/guitare agressifs). Coupe master bornée seulement.
  if (shares.presence > 0.09) {
    // v18 : cap relevé en présence sévère (ukg app 12,7 % morceau,
    // eqPresence déjà au plancher -4 en fin de livraison)
    const presCut = Math.min(shares.presence > 0.12 ? 2.6 : 2, -shareDb(shares.presence, 0.07) * 0.5 * strength);
    if (presCut > 0.15) {
      master.eqPresence = r1(clamp((master.eqPresence ?? 0) - presCut, -4, 4));
      moved = true;
      lines.push(`présence 2-6 kHz à ${(shares.presence * 100).toFixed(1)} % de l’énergie → eqPresence master ${master.eqPresence >= 0 ? '+' : ''}${master.eqPresence.toFixed(1)} dB (dureté reculée, air intact).`);
    }
  }
  if (presenceBoost) {
    master.eqPresence = r1(clamp((master.eqPresence ?? 0) + 0.8, -4, 4));
    moved = true;
    lines.push(`présence 2-6 kHz à ${(shares.presence * 100).toFixed(1)} % de l’énergie (plancher 2 %) → eqHigh mélodie/accords/contre/arpège +1,5 dB, eqPresence master ${master.eqPresence >= 0 ? '+' : ''}${master.eqPresence.toFixed(1)} dB.`);
  }
  if (bodyCut > 0.15) {
    moved = true;
    lines.push(opts.blueprint === 'amapiano'
      ? `corps 60-120 Hz en excès à ${(shares.low * 100).toFixed(1)} % (cible ${Math.round(targets.body[0] * 100)}-${Math.round(targets.body[1] * 100)} %) → volume kick reculé, sub du log préservé (le log possède le grave).`
      : `corps 60-120 Hz en excès à ${(shares.low * 100).toFixed(1)} % (cible ${Math.round(targets.body[0] * 100)}-${Math.round(targets.body[1] * 100)} %) → eqLow basse/kick et fader basse reculés (le grave ne masque plus le reste).`);
  }
  if (sparseAirCut > 0.15) {
    moved = true;
    lines.push(`air de l’intro amapiano à ${((opts.sparseAir ?? 0) * 100).toFixed(2)} % >6 kHz (hat dominant, combiné ${(shares.air * 100).toFixed(2)} %) → eqHigh hats -${sparseAirCut.toFixed(1)} dB et highCut 10 kHz, sans toucher l’eqHigh master ni la mélodie : l’air du drop reste.`);
  }
  if (subBoost > 0.15) {
    master.eqLow = r1(clamp(master.eqLow + Math.min(1.5, 0.4 * subBoost), -7, 2));
    moved = true;
    lines.push(`sub 20-60 Hz à ${(shares.sub * 100).toFixed(1)} % (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)} %) → basse et eqLow master remontés doucement.`);
  }
  if (airCut > 0.15) {
    const extremeAir = shares.air > targets.air[1] * 2.5;
    master.eqHigh = r1(clamp(master.eqHigh - Math.min(extremeAir ? 3 : 1.5, (extremeAir ? 0.45 : 0.25) * airCut), -5, 5));
    moved = true;
    lines.push(`aigus >6 kHz à ${(shares.air * 100).toFixed(2)} % (cible ≤${(targets.air[1] * 100).toFixed(1)} %) → hats adoucis (eqHigh/highCut${TRAP_FAMILY.includes(genre.id) ? '/niveau' : ''}), mélodie/contre/arpège et eqHigh master ${master.eqHigh >= 0 ? '+' : ''}${master.eqHigh.toFixed(1)} dB.`);
  }
  if (airBoost) {
    master.eqHigh = r1(clamp(master.eqHigh + 1.2, -5, 5));
    moved = true;
    lines.push(`aigus >6 kHz à ${(shares.air * 100).toFixed(2)} % (air afro/amapiano à préserver ≥${(targets.air[0] * 100).toFixed(1)} %) → hats et eqHigh master éclaircis.`);
  }
  if (widthLow || widthHigh) {
    const before = master.width;
    if (widthLow) {
      const aim = 0.065;
      master.width = Math.round(clamp(master.width * Math.sqrt(aim / Math.max(shares.sideMid, 0.004)), 0.85, 1.3) * 100) / 100;
    } else {
      // visée 0,06 (milieu haut de la cible, pas le mono) et
      // plancher ×0,70 : l'ancien plancher ×0,85 rendait la
      // correction impossible dès la 2e passe (rap/afro restés
      // à 0,084/0,082 malgré deux passes).
      master.width = Math.round(clamp(master.width * Math.sqrt(0.06 / Math.max(shares.sideMid, 0.004)), 0.7, 1.3) * 100) / 100;
    }
    if (master.width !== before) moved = true;
    if (widthLow) {
      lines.push(`largeur side/mid à ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}) → pans/widths mélodie-accords-contre-arpège ouverts, largeur master ×${master.width.toFixed(2)} (mono <120 Hz conservé).`);
    } else {
      lines.push(`largeur side/mid à ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}) → widths des rôles larges resserrés, largeur master ramenée à ×${master.width.toFixed(2)} (visée ~0,06, pas mono).`);
    }
  }
  // v10 boue : coupe-bas des retours reverb/delay relevés (pratique
  // documentée 200-400 Hz sur les retours : la queue de reverb
  // génère une énorme énergie bas-médium). Seulement relevés,
  // jamais abaissés sous le réglage existant ; mode fx manuel de
  // Lorenzo respecté ; flamenco exempté (corps de guitare).
  if (shares.lowMid > mudThreshold && opts.blueprint !== 'flamenco-celtique-balkan'
    && fx.fxMode !== 'manual') {
    const strong = shares.lowMid > 0.5;
    // v14 : retours bourdon 420/440 (simulation raga : avec coupe
    // master -4 et coupe-bas pistes, boue 31,7 -> 26,0 % ; les
    // retours seuls ne bougent presque rien, ils accompagnent).
    const revTarget = strong ? 450 : droneTradition ? 420 : 320;
    const delTarget = strong ? 470 : droneTradition ? 440 : 340;
    const revBefore = fx.reverbLowCut ?? 220;
    const delBefore = fx.delayLowCut ?? 280;
    if (revBefore < revTarget || delBefore < delTarget) {
      fx.reverbLowCut = Math.max(revBefore, revTarget);
      fx.delayLowCut = Math.max(delBefore, delTarget);
      moved = true;
      lines.push(`boue 120-500 Hz à ${(shares.lowMid * 100).toFixed(1)} % → coupe-bas retours reverb ${revBefore}→${fx.reverbLowCut} Hz, delay ${delBefore}→${fx.delayLowCut} Hz et envois reverb harmoniques reculés (la queue ne remplit plus le bas-médium).`);
    }
  }
  return { project: { ...p, tracks, master, fx }, lines, moved };
}

/**
 * Écarts assez petits pour qu'une passe de correction bornée
 * (force 0,95) atterrisse dans les cibles : la passe de
 * vérification (4 rendus 44,1 kHz) est alors sautée. Les grosses
 * corrections (trap v3 avant garde-fou : sub 68 %) gardent leurs
 * 2 passes. La correction appliquée est identique, seule la
 * re-mesure est économisée.
 */
export function spectralClose(shares: BandShares, targets: SpectralTargets, blueprint?: boolean | string): boolean {
  return shares.sub <= targets.sub[1] + 0.06
    && shares.sub >= targets.sub[0] - 0.06
    && shares.low >= targets.body[0] - 0.04
    // v8 : l'excès de corps compte aussi — afro reps corps 43,8 %
    // (cible ≤32) jugé « écarts petits », une seule passe de bodyCut,
    // morceau resté grave/étroit. Rap 26,6 % et flamenco (plafond
    // 65 %) inchangés.
    && shares.low <= targets.body[1] + 0.06
    && shares.air <= targets.air[1] * 1.6 + 0.002
    && shares.sideMid <= targets.width[1] + 0.03
    && shares.sideMid >= targets.width[0] - 0.02
    // v8 : la boue 120-500 compte dans les « écarts petits » — maqâm
    // reps 54,8 % coupé de -2 dB puis re-mesure sautée, morceau
    // resté à 53,6 %. Flamenco exempté (corps de guitare, bulerías
    // reps 63 % : comportement v7 conservé, non-régression).
    // v16 : plafond boue par famille (avant 42 % générique : boom
    // bap app boue 34 % / médium 1,2 % jugés « écarts petits »,
    // amapiano 24 % idem — les reculs v15). Flamenco exempté
    // (corps de guitare), bourdon plafond plus doux (fondamentales
    // tabla/qanun), amapiano strict (piano+log, visée post-drive).
    && shares.lowMid <= (blueprint === 'flamenco-celtique-balkan' ? 1
      : blueprint === 'amapiano' ? 0.2
        : blueprint === 'afrobeat' ? 0.3
          : blueprint ? 0.34 : 0.32)
    // v16 : médium creux sous boue forte = pas « écarts petits »
    && !(shares.lowMid > 0.28 && shares.mid < 0.03)
    // Présence effondrée = pas « écarts petits » (écart app/preuves
    // 2026-12-18) : la re-mesure et les passes suivantes continuent.
    && shares.presence >= 0.01;
}

/** Passes max du garde-fou spectral (voir autoMaster). */
export const GUARDRAIL_MAX_PASSES = 4;

/**
 * Faut-il une passe de garde-fou de plus ? Écart app/preuves
 * 2026-12-18 : les graines quelconques de l'app (libre, sampling
 * auto) atterrissent parfois très loin des cibles (mesuré hook :
 * corps 51-65 %, sub 0,4-3 % sur 2 graines sur 5) là où les
 * graines de preuve réglées v7-v14 sont proches. Deux passes
 * bornées ne suffisaient pas et la seconde n'était jamais
 * vérifiée. On continue tant que c'est loin (max 4 passes) ;
 * proche/dans les cibles = comportement historique inchangé,
 * donc les preuves réglées ne bougent pas.
 */
export function guardrailShouldContinue(
  pass: number, moved: boolean, shares: BandShares,
  targets: SpectralTargets, blueprint?: boolean | string,
): boolean {
  return moved && pass + 1 < GUARDRAIL_MAX_PASSES
    && !spectralClose(shares, targets, blueprint);
}

/** Signature des notes d'un pattern : deux patterns identiques
 * (couplets copiés) ne se rendent qu'une fois pour le garde-fou. */
function patternSignature(p: Project, patternId: string): string {
  const pat = p.patterns.find((x) => x.id === patternId);
  if (!pat) return patternId;
  const parts: string[] = [String(pat.length)];
  for (const trackId of Object.keys(pat.notes).sort()) {
    for (const n of pat.notes[trackId]) parts.push(`${trackId}:${n.step}:${n.pitch}:${Math.round(n.len * 4)}`);
  }
  return parts.join('|');
}

/**
 * Patterns représentatifs du garde-fou pré-drive (≤4) : les plus
 * joués, intro/build toujours représentée (v3), doublons fusionnés.
 * v16 était monté à ≤6 car l'outro/pont n'étaient jamais mesurés ;
 * v17, la mesure livraison post-drive couvre TOUS les arrangements
 * distincts (deliveryWindows) : le garde-fou pré-drive redevient
 * une passe grossière ≤4, la constance finale est tenue par la
 * livraison — rendus garde-fou divisés par ~1,5 (génération).
 */
export function representativePatterns(p: Project): Array<{ id: string; bars: number; sparse: boolean }> {
  const barsByPattern = new Map<string, number>();
  for (const sec of p.sections) {
    barsByPattern.set(sec.patternId, (barsByPattern.get(sec.patternId) ?? 0) + sec.bars);
  }
  const bySignature = new Map<string, { id: string; bars: number; sparse: boolean }>();
  for (const [id, bars] of barsByPattern) {
    const pat = p.patterns.find((x) => x.id === id);
    if (!pat) continue;
    const sparse = pat.part === 'intro' || pat.part === 'build';
    const sig = patternSignature(p, id);
    const existing = bySignature.get(sig);
    if (existing) {
      existing.bars += bars;
      existing.sparse = existing.sparse || sparse;
    } else {
      bySignature.set(sig, { id, bars, sparse });
    }
  }
  const ranked = [...bySignature.values()].sort((a, b) => b.bars - a.bars);
  const reps = ranked.slice(0, 4);
  const sparseRep = ranked.find((r) => r.sparse);
  if (sparseRep && !reps.includes(sparseRep)) reps[reps.length - 1] = sparseRep;
  return reps;
}

/* ------------------------------------------------------------------ */
/* Passe post-drive (v16, reculs v15 mesurés 2026-12-18)             */
/* ------------------------------------------------------------------ */

/**
 * Seuils de boue POST-drive par famille. Le garde-fou pré-drive
 * mesure à drive 0 : la saturation master + le limiteur génèrent
 * ensuite des harmoniques 120-500 Hz (saturer du 60-120 Hz produit
 * du 120/180/240/360 Hz ; intermodulation du mix complet = boue —
 * spectral-colors.com/news/what-is-saturation, crystalkarat.com/
 * blog/master-bus-saturation : mesurer après le saturateur, à
 * niveau égalisé). Mesuré v15 : amapiano reps 9,9/15,8 % pré-drive
 * -> morceau 24,0 % (drive +10,1) ; boom bap app reps <28 % ->
 * morceau 34 % (drive +4,2, eqLowMid signature +1,2 jamais coupé) ;
 * maqâm boue relative 22,2 % après correction du corps. La passe
 * post-drive re-mesure les reps au master final et corrige borné :
 * coupe master à l'étage de boue de la famille, coupe-bas/eqLow/
 * envois des harmoniques, balance piano amapiano (accords 53 % de
 * la boue solo, mélodie lead intacte, log drum intact — piano
 * high-pass 120-180 Hz et bas-médium 200-450 surveillé :
 * musicproductionwiki.com/articles/how-to-make-amapiano,
 * mixmasterai.co/mastering/amapiano), médium creux levé (eqMid
 * canal 1,1 kHz) quand 500-2k <3,5 % sous boue forte (boom bap
 * app : 1,2 %). Flamenco exempté (corps de guitare, comme v7-v15).
 * Exporté (tests).
 */
export interface PostDriveMudTargets {
  threshold: number;
  aim: number;
  freq: number;
  cap: number;
  /** plancher eqLowMid master : boom bap it.1 mesuré -5 dB =
   * RMS morceau -4,5 dB, présence 10,3 % (caractère sample effacé) */
  floor: number;
}

export function postDriveMudTargets(
  blueprint?: boolean | string,
  genreId?: string,
): PostDriveMudTargets | null {
  if (blueprint === 'flamenco-celtique-balkan') return null;
  // v20 (inf16) : lofi/jerseyclub boue en hausse v19 (18,9 / 15,0 %
  // morceau) sous le seuil générique 24 % — jamais corrigée. Cibles
  // douces par genre (le caractère chaud lofi / sample jersey reste :
  // cap et plancher bornés, visée au-dessus des autres familles club).
  // v22 (inf18) : lofi v21 boue morceau 15,8 % en recul, eqLowMid
  // resté -0,2 (fenêtres sous le seuil 18,5 %, jamais coupée) —
  // bandes fines WAV v21 : résidu 350-500 Hz (4,9 % du morceau,
  // étage dominant de sa boue). Seuil/visée resserrés, centre
  // 320 Hz, plancher -3 (caractère chaud gardé).
  if (!blueprint && genreId === 'lofi') return { threshold: 0.17, aim: 0.15, freq: 320, cap: 1.6, floor: -3 };
  if (!blueprint && genreId === 'jerseyclub') return { threshold: 0.16, aim: 0.14, freq: 290, cap: 1.6, floor: -3 };
  // v22 : ukg v21 boue 20,9 % en recul (+0,5 pt) sous le seuil
  // générique 24 % — cible dédiée comme lofi/jerseyclub. Bandes
  // fines WAV v21 : 260-500 Hz = 13,3 % du morceau (64 % de la
  // boue) ; simulation -1 dB @300 Hz → boue 20,8 → 18,3 %.
  if (!blueprint && genreId === 'ukg') return { threshold: 0.21, aim: 0.19, freq: 300, cap: 1.6, floor: -3.5 };
  // v21 (inf17) : boom bap app graine 20261218 boue morceau
  // 27,2 % (visée 21) eqLowMid au plancher -4 @290 — bandes fines
  // du WAV v20 : 120-160 Hz = 13,3 % du morceau (47 % de la boue,
  // fondamentales des accords du sample Cmaj7/Am7/Dm7 + harmonique
  // 2 de la sub), 200-350 = 10,6 % : le peaking Q0,8 à 290 Hz
  // manquait l'étage dominant. Centre 210 Hz, plancher -4,8,
  // cap 2,4 (simulation EQ sur le WAV v20 : -5 @200 → boue
  // 27,3 → 24,4 %, corps 25,0 → 22,9 ; -4 @230 → 26,5 %).
  // v22 : boom bap v21 boue 25,0 % (visée 21) eqLowMid au nouveau
  // plancher -4,8 @210 aussi — bandes fines WAV v21 : 120-160 Hz
  // 10,1 % + 200-350 Hz 10,5 % du morceau. Simulation sur le WAV :
  // -1 dB @210 → boue 25,2 → 22,8 %, -1,5 @180 → 21,9 %, présence
  // 7,8 → 8,7 % (le caractère sample vit au-dessus, pas effacé
  // comme l'it1 -5 @290 qui avait ramené la présence de 10,3 %).
  // Plancher -5,4, cap 3,0 ; le canal sample suit (coupe-bas
  // plafond 230 Hz et eqLow -1,5/passe en boombap, voir garde-fou).
  // v25 : visée fenêtres 0,20 (avant 0,21) — biais fenêtres/
  // morceau mesuré deux vagues de suite : boucle arrêtée à
  // visée fenêtres, morceau livré boue 21,8 % (v24) puis
  // 22,0 % (v25 premier essai, eqLowMid -5,2 pour plancher
  // -5,4, leviers canal épuisés). La visée morceau reste 21 ;
  // c'est l'estimateur fenêtres qu'on corrige, pas la cible.
  // v26 (inf22) : boom bap v25 boue morceau 21,5 % (visée 21),
  // eqLowMid au plancher -5,4 @210, canal épuisé (chops
  // lowCut 230/eqLow -6, snare lowCut 140) — la boucle s'arrête
  // au plancher, pas à la visée fenêtres 20 (fenêtres finales
  // 21,5 %). Bandes fines WAV v25 : 120-160 5,9 + 200-350 10,8
  // + 350-500 3,2 %. Simulation peaking Q0,8 sur le WAV :
  // -0,6 dB @210 → boue 21,5 → 20,2 %, présence 7,0 → 7,2,
  // médium 4,7 → 4,8 (caractère sample non effacé, sub
  // +1,0 pt relatif dit). Plancher -6,0 : la coupe par passe
  // reste dimensionnée par l'écart à la visée, le plancher ne
  // fait que cesser de fermer la boucle avant elle.
  if (!blueprint && genreId === 'boombap') return { threshold: 0.24, aim: 0.2, freq: 210, cap: 3.0, floor: -6.0 };
  // v26 : amapiano GENRE libre sans blueprint (variante 6 app,
  // amapiano 0,52 + ukg 0,48) tombait sur la cible générique
  // visée fenêtres 21 % : boucle arrêtée à 21,0 % fenêtres,
  // morceau boue 19,7 %, eqLowMid -1,0 seulement, jamais
  // corrigée vers la famille (blueprint amapiano visée
  // 13,5 %). Visée genre 17 % fenêtres (fusion ukg/handpan,
  // médium morceau 15,5 % sain : pas la visée blueprint pur),
  // biais fenêtres→morceau mesuré -1,3 pt sur cette graine.
  // Simulation WAV v25 : -2 dB @290 → boue 19,7 → 15,7 %,
  // corps 42,9 → 44,8 % (déménagement relatif dit, log drum
  // intact), médium stable 15,6 %. Balance accords/contre
  // amapiano étendue au genre (postDriveGuardrail).
  if (!blueprint && genreId === 'amapiano') return { threshold: 0.19, aim: 0.17, freq: 290, cap: 2.2, floor: -4 };
  if (blueprint === 'inde') return { threshold: 0.2, aim: 0.17, freq: 270, cap: 2, floor: -5 };
  // v21 : maqâm sombre boue 17,9 % (visée 17) eqLowMid -4,7 @230
  // — bandes fines WAV v20 : le résidu vit en 260-500 Hz (11,6 %
  // du morceau, 63 % de la boue ; 120-200 seulement 5,5 % après
  // les coupes canal/percussions v20). Centre post-drive 260 Hz
  // (simulation : boue 18,0 → 17,2 %, corps +1,1, médium -0,7 ;
  // 290 Hz → 16,9 % mais médium -1,5). Le pré-drive garde 230 Hz
  // (boue reps historique 120-200).
  // Visée 0,165 : à 0,17, la condition muddy (> visée+1 pt)
  // laissait passer 17,9 % morceau sans coupe (test v21).
  // v22 : maqâm v21 boue 17,1 % (visée 17 quasi atteinte),
  // eqLowMid -4,8 @260 — bandes fines : 260-350 Hz = 6,8 % du
  // morceau, étage dominant restant. Centre 280 Hz, visée 16 %,
  // plancher -5,4 (simulation -0,7 @290 → boue 17,2 → 15,8 %,
  // médium 20,0 → 20,1 % : l'oud/qanun ne perdent rien).
  // v27 (inf23) : maqâm v26 morceau complet boue 19,1 % pour
  // fenêtres finales 15,1 % (biais fenêtres→morceau -4,0 pts,
  // eqLowMid livré -0,7 seulement, boucle fermée par la porte
  // visée+0,5, pas par le plancher -5,4). Visée fenêtres
  // 16 -> 13,5 % : c'est l'estimateur qu'on corrige, la visée
  // morceau reste ~17 %. Simulation peaking Q0,8 sur le WAV
  // v26 : -0,9 dB @280 supplémentaire (coupe dimensionnée par
  // l'écart 18,4 -> 13,5 à la 1re passe) -> boue morceau
  // ~17,3 %, médium stable, sub/corps relatifs +~1 pt dits.
  if (blueprint === 'maghreb-levant') return { threshold: 0.165, aim: 0.135, freq: 280, cap: 2.4, floor: -5.4 };
  if (blueprint === 'amapiano') return { threshold: 0.15, aim: 0.135, freq: 290, cap: 2.6, floor: -4 }; // v19 : boue v18 15,1 % arrêtée au-dessus de la visée 14, seuil/visée resserrés
  // v22 : dnb afrobeat v21 boue 27,5 % en recul (+0,5 pt),
  // eqLowMid au plancher -4 @290 — bandes fines WAV v21 :
  // 260-350 Hz = 11,6 % du morceau. Simulation -1 dB @300 →
  // boue 27,5 → 24,9 %, corps 45,1 → 46,3 % (déménagement
  // relatif dit). Plancher -4,6, cap 2,6, visée 18,5 %.
  // v26 : dnb/afrobeat v25 boue morceau 26,4 % (fenêtres
  // 28,3), eqLowMid au plancher -4,6 @290 dès la 1re passe
  // post-drive, corps morceau 46,7 %. Simulation WAV v25 :
  // -1 dB @290 → boue 26,4 → 23,8 % mais corps 46,7 → 47,9
  // (part relative) ; shelf master -1 @90 → corps 45,5 mais
  // boue 28,0 : l'EQ master seul échange corps et boue, le
  // corps se traite au canal (voir bodyHigh djembe-bass).
  // Plancher -5,2 pour que la coupe boue suive le recul
  // canal du corps au lieu de s'arrêter au plancher.
  // v27 (inf23) : dnb/afrobeat v26 boue morceau 26,6 % (fenêtres
  // 28,4), eqLowMid au plancher -5,2, corps 44,3 %. Bandes fines
  // WAV v26 : 120-200 10,8 + 200-350 13,3 + 350-500 2,2 %.
  // Simulation peaking Q0,8 : -0,8 dB @290 -> boue ~24,5 %,
  // corps +0,8 pt relatif, présence +0,4. Plancher -6,0 (aligné
  // boom bap) + leviers canal afrobeat renforcés (postDrive-
  // Guardrail) plutôt qu'un scoop master seul plus profond.
  if (blueprint === 'afrobeat') return { threshold: 0.22, aim: 0.185, freq: 290, cap: 2.6, floor: -6.0 };
  if (blueprint) return { threshold: 0.26, aim: 0.22, freq: 210, cap: 2, floor: -4 };
  // v18 : seuil 28 -> 24 %, visée 25 -> 21 %, cap 1,4 -> 1,8,
  // plancher -2,4 -> -3,0 — ukg app boue morceau 26,1 % sous
  // l'ancien seuil (jamais corrigée en livraison), boom bap app
  // 33,8 % avec eqLowMid arrêté à -0,7 (cap/passes épuisés) ;
  // -3,0 reste loin du -5 de l'it1 qui effaçait le sample.
  // v19 : cap 2,2, plancher -4 — boom bap v18 boue morceau
  // 34,3 % eqLowMid arrêté au plancher -3 (fenêtres 26,7 %) ;
  // la pratique documentée coupe 2-4 dB de bas-médium sur les
  // parties de soutien (puremix.com/blog/why-does-my-mix-sound-muddy),
  // -4 reste au-dessus du -5 qui effaçait le sample.
  return { threshold: 0.24, aim: 0.21, freq: 290, cap: 2.2, floor: -4 };
}

/**
 * Visée loudness de livraison (audit vécu Lorenzo 2026-12-18,
 * 5 appuis libre chemin app exact, base 7c9affa : LUFS morceau
 * -16,15 / -13,94 / -10,46, écart 5,7 LU entre appuis ; pire
 * reggaeton -10,6 LUFS crest 8,2 sub 48,7 % mid 3 % air 0,3 %
 * quasi mono, inverse dnb sub 9 % air 16,8 % centroïde 2574 Hz,
 * side/mid 0,023-0,065 étroit partout). La cible genre/palette
 * reste, bornée à [-13,5 ; -10,5] LUFS reps à la livraison :
 * le caractère (lofi plus doux, club plus fort) survit dans la
 * fourchette, l'écart entre appuis ne dépasse plus ~3 LU.
 * Exporté (tests).
 */
export function deliveryLufsAim(target: number): number {
  // v17 : fourchette resserrée [-13 ; -11] (avant [-13,5 ; -10,5]) —
  // écart mesuré entre appuis app encore 4,5 LU (parité 5 graines) :
  // le caractère lofi doux / club fort survit dans 2 LU, la loterie
  // entre appuis ne doit pas dépasser ~2,5 LU une fois la mesure
  // fenêtres corrigée (arrangements distincts + blocs poolés).
  // v18 : [-12,6 ; -11,4] — écart v17 mesuré 0,5 LU hors v3
  // (-12,4..-11,9), le résidu vient de l'écart fenêtres/morceau ;
  // resserrer la visée de 0,4 LU de chaque côté sans toucher au
  // caractère (lofi -12,6 reste le plus doux, club -11,4).
  // v19 : [-12,4 ; -11,6] — l'estimateur milieu-128 ramène
  // l'erreur fenêtres/morceau à ~0,25 LU (voir deliveryWindows),
  // la fourchette de caractère (1,2 LU) devenait la première
  // source d'écart entre appuis ; 0,8 LU garde lofi plus doux
  // que club sans loterie de niveau.
  // v21 (inf17) : [-12,2 ; -11,8] — écart v20 mesuré 1,1 LU hors
  // jerseyclub (1,2 avec) : ukg/jersey visée -11,6 livrés
  // -11,2/-11,1, lofi visée -12,4 livré -12,3, dnb visée -12,0
  // livré -12,1. La fourchette de caractère (0,8 LU) reste la
  // première source d'écart ; 0,4 LU garde l'ordre lofi doux /
  // club fort sans loterie de niveau entre appuis.
  // v24 (inf20) : [-12,1 ; -11,8] — le trim post-limiteur v23
  // atterrit désormais exact sur la visée (lofi v24 mesuré -12,2
  // pour -12,2 visés, ukg/jersey -11,8 pour -11,8) : la
  // fourchette de caractère de 0,4 LU devient elle-même l'écart
  // livré entre appuis, au-dessus des 0,3 LU tenus en v23 par
  // chance d'arrondi. 0,3 LU de fourchette = écart livré ≤0,3
  // par construction, ordre lofi doux / club fort conservé.
  // v25 (inf21) : [-12,03 ; -11,87] — l'écart v24 mesuré 0,2 LU
  // tenait à l'arrondi, pas à la construction : fourchette 0,3
  // + zone morte du trim morceau ±0,1 (lofi/reggaeton v24
  // trimDb=0, livrés -12,0/-11,9 pour visées -12,1/-11,9)
  // autorisaient 0,5 LU au pire cas. Fourchette 0,16 + zone
  // morte resserrée à 0,02 (songTrimDb, trim linéaire sans
  // re-rendu : la zone morte ne protégeait rien) = écart livré
  // ≤0,20 LU par construction, hors cap TP/±1,5 dB du trim.
  // L'ordre lofi doux / club fort survit, à 0,16 LU près —
  // déjà inaudible à 0,3, dit franchement.
  return Math.max(-12.03, Math.min(-11.87, target));
}

/**
 * Cap drive du re-trim livraison selon le crest reps mesuré :
 * boom bap it1/it2, la coupe boue a coûté ~4 LU morceau mais le
 * cap budget+1 bloquait la compensation alors que le crest
 * remontait 9,2 -> 12,3 dB (marge punch réelle). Crest >11 :
 * +3 dB autorisés, >9,5 : +2, sinon +1 (punch protégé).
 * Exporté (tests).
 */
export function deliveryDriveCap(maxDrive: number, crestDb: number): number {
  // v17 : crest >12 (boom bap app crest 12,3, LUFS -13,5 pour -10,5
  // visés après coupe boue) autorise +3,5 — le punch reste ≥~9 dB
  // après poussée, mesuré au re-trim final.
  // v18 : +1 dB par palier — ukg app LUFS fenêtres -12,8 pour
  // -11,4 visés, drive déjà au-dessus du cap (plafond adaptatif
  // descendu), aucun trim de récupération possible malgré un
  // crest fenêtres ~9,6 dB ; morceau livré -13,8 LUFS.
  return maxDrive + (crestDb > 12 ? 4.5 : crestDb > 11 ? 4 : crestDb > 9.5 ? 3 : 2);
}

/**
 * Cap effectif du re-trim livraison (v18) : le cap budget peut
 * être sous le drive courant (plafond adaptatif compensé en
 * drive, coupes spectrales ensuite) — reggaeton/ukg app LUFS
 * fenêtres -12,8/-11,7 pour -11,4 visés, aucun trim possible,
 * morceaux livrés -13,2/-12,7. Le crest fenêtres mesuré borne
 * la poussée supplémentaire : crest >11 : +2 dB, >9,5 : +1,5,
 * sinon +1 (punch résiduel ≥~8 dB). Exporté (tests).
 */
export function deliveryTrimCap(maxDrive: number, drive: number, crestDb: number): number {
  return Math.max(deliveryDriveCap(maxDrive, crestDb),
    drive + (crestDb > 11 ? 2 : crestDb > 9.5 ? 1.5 : 1));
}

/** Drive après re-trim livraison : jamais à contre-sens du delta
 * (bug mesuré remaster boom bap : drive +10,6 -> +9,6 alors que
 * le loudness demandait +1,7 LU, cap sous le drive courant). */
export function nextDeliveryDrive(drive: number, deltaLufs: number, cap: number): number {
  const want = drive + Math.max(-2.5, Math.min(2.5, deltaLufs)) * 0.85;
  const bounded = deltaLufs > 0 ? Math.max(drive, Math.min(cap, want))
    : Math.min(drive, Math.max(-20, want));
  return Math.round(bounded * 10) / 10;
}

/**
 * Trim sur LUFS morceau complet mesuré (v22, inf18 ; v23 inf19 :
 * post-limiteur). L'estimateur fenêtres garde un biais résiduel
 * selon la graine (v21 : ukg visée fenêtres -12,2 livré -11,4
 * morceau, jerseyclub -11,8 → -11,2, dnb -12,0 → -12,3) : une
 * mesure du morceau entier à 44,1 kHz en fin de livraison
 * (v23 : le 22,05 kHz sous-lisait ~0,5 LU, voir autoMaster)
 * corrige le niveau livré, pas l'estimateur.
 * v22 corrigeait le DRIVE (gain dans le limiteur) : ukg livré
 * -11,5 pour -12,2 visés malgré le recul de drive — la
 * saturation/limitation compense une part du recul, la pente
 * LUFS/drive n'est pas 1 et varie selon la graine, un trim
 * boucle ouverte ne peut pas atterrir juste. v23 corrige en
 * trimDb POST-limiteur (MasterSettings.trimDb) : linéaire,
 * 1 dB = 1 LU = 1 dBTP, punch/crest inchangés, caractère de
 * limitation intact. Borné ±2,0 dB (v26, avant ±1,5),
 * poussée plafonnée par la crête vraie du morceau rendu
 * (v26 : mesurée sur le même rendu, plus l'estimation
 * fenêtres — soleá v26 morceau -13,6 LUFS pour -12,03 visés,
 * trim plafonné à +0,39 par le TP fenêtres estimé -1,59
 * alors que le TP morceau réel valait -3,08 avant trim,
 * livré -13,21 : écart 1,34 LU, la construction v25 ne
 * tenait que hors cap TP estimé), jamais au-dessus de
 * -1,2 dBTP, delta <0,02 LU (v25) : aucun mouvement.
 * Retourne le trim. Exporté (tests).
 */
export function songTrimDb(
  songLufs: number, aim: number, tpEst: number,
): number {
  const delta = aim - songLufs;
  // v25 : zone morte 0,1 -> 0,02 (voir deliveryLufsAim) : le
  // trim est linéaire et sans re-rendu, la zone morte large ne
  // faisait que laisser ±0,1 LU de loterie entre appuis.
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.02) return 0;
  let move = Math.max(-2.0, Math.min(2.0, delta));
  if (move > 0) move = Math.min(move, Math.max(0, -1.2 - tpEst));
  return Math.round(move * 100) / 100;
}

/**
 * Estimation livraison après un trim de DRIVE seul (v24, inf20
 * coût génération) : avant, chaque trim re-rendait toutes les
 * fenêtres livraison à 22,05 kHz (5-8 rendus de 128 pas) pour ne
 * relire que le LUFS — parts et TP étaient déjà repris tels quels.
 * Compté sur les journaux v23 : jusqu'à 6 re-mesures par
 * autoMaster (passes post-drive + trims finaux), ~22 % du travail
 * de rendu d'une prise, pour un niveau que la vérification
 * morceau complet + trim post-limiteur (v23) rend de toute façon
 * exact au dixième. La pente LUFS/drive observée sur ces mêmes
 * journaux vaut 0,5-1,0 (ukg/lofi/reggaeton/jerseyclub ~1,0,
 * dnb 0,5-0,8 sous fort drive) : estimation à 0,85, erreur ≤0,1 LU
 * sur les trims finaux (≤0,5 dB), absorbée par le trim morceau.
 * Le TP suit le delta drive, borné par le plafond v25 (voir ci-dessous).
 * La re-mesure après plafond adaptatif est CONSERVÉE : plafond +
 * compensation drive y déplace le LUFS de façon non linéaire
 * (dnb v23 : +1,3 LU pour +0,8 dB de drive). Exporté (tests).
 */
export function estimateAfterDriveTrim<T extends { lufs: number; tp: number }>(
  reps: T, driveDelta: number, ceiling?: number,
): T & { lufsEstimated: true } {
  // v25 (inf21) : le TP ne suit plus le delta drive entier quand
  // le limiteur cape déjà la crête échantillon au plafond
  // (reps.tp au-dessus du plafond = inter-échantillon d'un signal
  // plafonné). Cause du recul lofi v24 (TP -1,7 -> -2,1, LUFS
  // +0,1) : plafond -3,1 -> -3,5 pendant que le drive montait
  // -6,4 -> -6,1 — le TP estimé gonflé du delta entier faisait
  // re-descendre le plafond adaptatif sur une crête que le
  // limiteur tenait déjà. À plafond fixe, pousser le drive ne
  // regonfle le TP que par la saturation HF : crédit 0,25 du
  // delta au-delà du plafond, delta entier sous le plafond
  // (marge réelle). Delta négatif inchangé (dnb v24 : aucun
  // recul à risquer sur un comportement mesuré tenu).
  let tpDelta = driveDelta;
  if (driveDelta > 0 && ceiling !== undefined && Number.isFinite(ceiling)) {
    const headroom = ceiling - reps.tp;
    tpDelta = headroom <= 0
      ? driveDelta * 0.25
      : Math.min(driveDelta, headroom)
        + Math.max(0, driveDelta - headroom) * 0.25;
  }
  return {
    ...reps,
    lufs: reps.lufs + driveDelta * 0.85,
    tp: reps.tp + tpDelta,
    lufsEstimated: true,
  };
}

/**
 * Porte des passes post-drive 3 et 4 (index 2 et 3, v23 inf19).
 * Avant : 3e passe seulement si boue > visée+2 pts, 4e si
 * > visée+3 — calibré quand la boue morceau valait 27-34 %.
 * Boom bap v22 : boue morceau 22,4 % pour visée 21, eqLowMid
 * arrêté à -4,9 (plancher -5,4 non atteint), eqLow chops -4,5
 * (plancher -6) : les leviers n'étaient pas épuisés, la porte
 * fermait la boucle sur un résidu connu. Porte resserrée à
 * visée+1 pt (3e) et visée+0,5 pt (4e, = porte muddy du
 * garde-fou) : la boucle reste bornée à 4 passes et ne continue
 * que si la boue mesurée reste au-dessus de la visée. Présence
 * sévère / image quasi mono gardent leur accès à la 3e passe.
 * Exporté (tests).
 */
export function postDrivePassAllowed(
  post: number, shares: BandShares, mudAim: number, fifthPass = false,
): boolean {
  if (post < 2) return true;
  if (post === 2) {
    return shares.lowMid > mudAim + 0.01
      || shares.presence > 0.09 || shares.sideMid < 0.02;
  }
  if (post === 3) return shares.lowMid > mudAim + 0.005;
  // v25 : 5e passe seulement en boue encore > visée+1 pt après
  // 4 passes (boom bap v24 boue morceau 21,8 % pour visée 21,
  // eqLowMid -5,1 pour plancher -5,4 et eqLow snare -1,2 :
  // leviers non épuisés, boucle fermée par le compte de passes).
  // Boom bap seul : en dnb v25 mesuré, la 5e passe a coûté
  // corps 47,1 -> 45,6 % et +12 rendus pour boue 26,5 -> 26,4
  // — recul corps sans gain boue, la passe y est refermée.
  return fifthPass && shares.lowMid > mudAim + 0.01;
}

export function postDriveGuardrail(
  p: Project,
  genre: GenreProfile,
  shares: BandShares,
  opts: { blueprint?: boolean | string; lockedOf?: LockedParamsOf } = {},
): { project: Project; lines: string[]; moved: boolean } {
  const t = postDriveMudTargets(opts.blueprint, genre.id);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  const drone = opts.blueprint === 'maghreb-levant' || opts.blueprint === 'inde';
  // v26 : genre amapiano libre sans blueprint = même famille
  // (balance accords/contre, plafond coupe-bas) — variante 6
  // app boue morceau 19,7 % jamais corrigée en famille, voir
  // postDriveMudTargets.
  const amapiano = opts.blueprint === 'amapiano'
    || (!opts.blueprint && genre.id === 'amapiano');
  const flamenco = opts.blueprint === 'flamenco-celtique-balkan';
  const afrobeat = opts.blueprint === 'afrobeat';
  // v17 : la 2e passe continue tant que la boue reste au-dessus de
  // visée+1 pt (maqâm v16 arrêté à 19,0 % pour visée 17 car le
  // seuil d'entrée 20 % n'était plus franchi après la 1re coupe).
  // v22 : porte visée+0,5 pt (avant +1) — lofi v21 boue 15,8 %
  // pour visée 15 % restait sous l'ancienne porte, jamais coupée.
  const muddy = !!t && shares.lowMid > Math.min(t.threshold, t.aim + 0.005);
  const midCreux = muddy && shares.mid < 0.035;
  // Profil de livraison (audit vécu 5 appuis libre, voir
  // deliveryLufsAim) : la variance entre graines app venait de
  // profils jamais revérifiés au master final — air 0,3→16,8 %,
  // sub 9→49 %, centroïde 208→2574 Hz, side/mid étroit partout.
  // Corrections bornées par passe, caractère de famille respecté
  // (trap sub haut toléré, lofi/boombap air bas toléré, flamenco
  // boue exemptée mais air/largeur gardés).
  const trapFamily = TRAP_FAMILY.includes(genre.id);
  const club = ['house', 'dnb', 'ukg', 'reggaeton', 'jerseyclub', 'afrobeats', 'amapiano'].includes(genre.id) || !!opts.blueprint;
  const airHigh = shares.air > 0.025;
  // v18 : seuil air mat relevé hors famille trap — reggaeton app
  // air morceau 0,9 % / présence 4,9 % et amapiano 0,5 % / 3,3 %
  // passaient sous l'ancien seuil (air <0,4 % et présence <4 %)
  // sans jamais déclencher l'exciter ; la famille trap garde
  // l'ancien seuil (son plafond d'air cible est 1,2 %).
  const airLow = (trapFamily
    ? shares.air < 0.004 && shares.presence < 0.04
    : shares.air < 0.0075 && shares.presence < 0.055)
    && !['lofi', 'boombap', 'phonk'].includes(genre.id) && !flamenco;
  const presenceHigh = shares.presence > 0.08;
  const presenceSevere = shares.presence > 0.1;
  // v18 : seuil sub dominant non-trap 42 -> 48 % — les fenêtres
  // frontière sur-représentent le sub du drop (ukg fenêtres
  // 48,5 % contre 30,2 % morceau) et les coupes basse répétées
  // faisaient exploser boue/présence relatives. La cible
  // spectrale générique plafonne le sub à 55 % : 48 % fenêtres
  // reste un vrai excès, pas un artefact de fenêtre.
  const subHigh = shares.sub > (trapFamily ? 0.55 : 0.48);
  // v17 : plancher sub élargi — dnb app livré sub 9,5 % (corps
  // >35 % bloquait l'ancien subLow), lofi 10,9 % (hors liste club)
  // pour un plancher de cible 25 % : le grave existe en corps, la
  // basse recule en registre, pas en niveau. Borné, 2 passes max,
  // re-mesuré entre passes ; flamenco/bourdon exempts (nature).
  // v19 : le corps dominant ne bloque plus le levier sub — lofi
  // v18 sub morceau 5,7 %, corps 60,7 % (fondamentales basse
  // MIDI 39/44 = 78/104 Hz, dans le corps) : remonter la basse
  // nourrissait le corps, pas le sub. Quand le corps domine, le
  // levier devient la couche sub à l'octave (voir plus bas),
  // pas le fader/shelf.
  const subLow = (club || ['boombap', 'lofi'].includes(genre.id))
    && shares.sub < 0.16 && !flamenco && !drone;
  // v21 : corps afrobeat >42 % aussi — sinon corps 42-45 % +
  // sub <16 % relevait le fader basse (+1,5) contre le levier
  // corps (-0,7), net +0,8 dans le corps dominant (test v21).
  const subLayerLever = subLow
    && (shares.low >= 0.45 || (opts.blueprint === 'afrobeat' && shares.low > 0.42));
  // v20 : corps afrobeat — dnb app (blueprint afrobeat) corps
  // morceau 46,1 % (stems : basse pick fondamentale 104-117 Hz
  // 76 % du corps, djembe-bass 19 %) sous l'ancien seuil 52 %
  // fenêtres, jamais reculé ; cible corps blueprint [14,32] %.
  // v21 (inf17) : seuil afrobeat 0,44 -> 0,42 — dnb v20 corps
  // fenêtres 48,6 % / morceau 49,1 % en hausse malgré le levier
  // (basse pick fondamentale 90-120 Hz = 39,3 % du morceau en
  // bandes fines, eqLow basse/kick déjà aux planchers -5/-6,
  // subLayer au plafond 0,75) : le levier part plus tôt.
  const bodyHigh = shares.low > (opts.blueprint === 'afrobeat' ? 0.42 : 0.52)
    && !flamenco && !amapiano;
  const widthLow = shares.sideMid < 0.035;
  const widthHigh = shares.sideMid > 0.11;
  if (!muddy && !airHigh && !airLow && !presenceHigh && !subHigh
    && !subLow && !bodyHigh && !widthLow && !widthHigh) {
    return { project: p, lines: [], moved: false };
  }
  const master: MasterSettings = { ...p.master };
  const fx = { ...p.fx };
  const lines: string[] = [];
  let moved = false;
  if (muddy && t) {
    const cut = Math.min(t.cap, -shareDb(shares.lowMid, t.aim) * 0.9);
    if (cut > 0.15) {
      const before = master.eqLowMid ?? 0;
      // v25 : jamais de remontée — si le pré-drive a déjà coupé
      // sous le plancher post-drive (dnb eqLowMid -4,6 pour
      // plancher générique -4), le clamp relevait la coupe au
      // lieu de la tenir.
      master.eqLowMid = Math.min(before, r1(clamp(before - cut, t.floor, 1.2)));
      master.eqLowMidFreq = t.freq;
      if (master.eqLowMid !== before) moved = true;
    }
  }
  if (midCreux && shares.presence < 0.03) {
    master.eqPresence = r1(clamp((master.eqPresence ?? 0) + 0.5, -4, 4));
    moved = true;
  }
  // v17 : moved seulement si la valeur change — présence ukg
  // 8,6 % avec eqPresence déjà au plancher -4 déclenchait une
  // 2e passe post-drive complète sans aucun mouvement réel.
  if (presenceHigh) {
    const before = master.eqPresence ?? 0;
    // v18 : présence sévère (ukg app 12,7 % morceau) coupe 1,5 dB
    master.eqPresence = Math.min(before, r1(clamp(before - (presenceSevere ? 1.5 : 1), -4, 4)));
    if (master.eqPresence !== before) moved = true;
  }
  if (airHigh) {
    const before = master.eqHigh;
    master.eqHigh = Math.min(before, r1(clamp(master.eqHigh - 1.2, -2, 5)));
    if (master.eqHigh !== before) moved = true;
  }
  if (airLow) {
    // v17 : source sans HF (reggaeton audit air 0,2-0,4 % malgré
    // eqHigh) — le shelf master seul ne crée pas d'aigus absents :
    // présence + air master ensemble, et les pistes hat/perc
    // gagnent niveau + saturation (harmoniques générées).
    const beforeHigh = master.eqHigh;
    const beforePres = master.eqPresence ?? 0;
    master.eqHigh = r1(clamp(master.eqHigh + 1.5, -5, 5));
    master.eqPresence = r1(clamp(beforePres + 0.5, -4, 4));
    if (master.eqHigh !== beforeHigh || master.eqPresence !== beforePres) moved = true;
  }
  if (subHigh) {
    const before = master.eqLow;
    master.eqLow = r1(clamp(master.eqLow - 2, -6, 2));
    if (master.eqLow !== before) moved = true;
  }
  if (subLow && !subLayerLever) {
    const before = master.eqLow;
    // v18 : sub effondré (<12 % : dnb 8,8 / lofi 9,6 morceau v17)
    // shelf master 90 Hz +1,5 — il favorise le bas du corps et le
    // sub sans regonfler les harmoniques 120-500 de la basse.
    master.eqLow = r1(clamp(master.eqLow + (shares.sub < 0.12 ? 1.5 : 1), -6, 2));
    if (master.eqLow !== before) moved = true;
  }
  if (widthLow) {
    const before = master.width;
    master.width = Math.round(clamp(master.width * 1.15, 0.85, 1.45) * 100) / 100;
    if (master.width !== before) moved = true;
  }
  if (widthHigh) {
    const before = master.width;
    master.width = Math.round(clamp(master.width * 0.9, 0.8, 1.45) * 100) / 100;
    if (master.width !== before) moved = true;
  }
  const counters: Partial<Record<TrackRole, number>> = {};
  const tracks = p.tracks.map((track) => {
    const k = counters[track.role] ?? 0;
    counters[track.role] = k + 1;
    const locked = opts.lockedOf?.(track);
    const m = { ...track.mixer };
    const before = JSON.stringify(m);
    if (muddy && ['chords', 'pad', 'counter', 'sample', 'chops'].includes(track.role)) {
      if (!locked?.has('lowCut')) {
        const capLow = drone ? 260 : amapiano ? 240
          // v19 : sample/chops sans blueprint plafond 200 (avant
          // 160) — boom bap v18 boue 34,3 % portée par le sample,
          // coupe-bas 160 au plafond dès la 1re passe ; HP
          // 100-200 Hz sur ce qui n'est pas kick/basse (puremix).
          // v20 stems : accords pluck reggaeton 86 % de boue solo
          // (25 % de la boue du mix), brass dnb 87 % — plafond
          // accords/pad/contre 220 -> 260, sample inchangé.
          // v22 : boom bap sample/chops plafond 230 Hz (v21 :
          // lowCut au plafond 200, eqLow -4,5, boue morceau
          // 25,0 % portée par les fondamentales 120-160 Hz du
          // sample) ; autres genres sans blueprint inchangés.
          : ['sample', 'chops'].includes(track.role) && !opts.blueprint
            ? (genre.id === 'boombap' ? 230 : 200) : 260;
        m.lowCut = Math.round(Math.min(capLow,
          Math.max(m.lowCut * 1.35, amapiano ? 200 : 180)));
      }
      // v19 : -1/passe sample (avant -0,5) ; v22 : -1,5/passe en
      // boom bap (eqLow sample -4,5 après 4 passes v21, plancher
      // canal -6 jamais atteint, boue encore 25,0 %).
      // v27 : afrobeat -1,5/passe (dnb v26 counter brass eqLow
      // -4 après 4 passes, plancher canal -6 jamais atteint,
      // boue morceau 26,6 % : même logique que sample boom bap).
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - (afrobeat || (['sample', 'chops'].includes(track.role) && genre.id === 'boombap') ? 1.5 : 1), -6, 6));
      if (!locked?.has('reverb')) m.reverb = Math.round(m.reverb * 0.88 * 1000) / 1000;
    }
    if (muddy && ['melody', 'arp'].includes(track.role) && !locked?.has('lowCut')) {
      // v27 : plafond 260 en afrobeat (dnb v26 mélodie eguitar
      // lowCut au plafond générique 200, eqLow 0, jamais touchée
      // alors que chords/counter sont à 260 ; fondamentales
      // guitare 120-200 = 10,8 % du morceau en bandes fines).
      m.lowCut = Math.round(Math.min(afrobeat ? 260 : 200, m.lowCut * 1.25));
      // v27 it.2 : eqLow mélodie/arpège -0,75/passe en afrobeat
      // (1er essai v27 dnb : boue 26,6 -> 25,3 % seulement,
      // eqLowMid au plancher -6,0, eqLow counter/perc au
      // plancher canal -6, mélodie eguitar eqLow resté 0).
      if (afrobeat && !locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - 0.75, -6, 6));
    }
    // v20 stems (projets v18b, fenêtre pleine, master neutre) : les
    // percussions et la snare portent une part majeure de la boue
    // et n'étaient jamais touchées — djembe-tone dnb 97 % de boue
    // solo (20 % de la boue du mix), darbuka-dum/riq maqâm 91/82 %
    // (32 % à deux), corps de snare boom bap 61 % (75 % hors
    // sample muet), snare reggaeton 59 % (18 %). Coupe-bas/eqLow
    // bornés, présence (attaque) intacte.
    // Itération mesurée : perc générique coupé = tom boom bap
    // (stem 86 % corps, 14 % boue) écrasé, part relative de boue
    // du sample remontée 26,4 -> 30,5 % morceau. Le levier ne
    // vise que les percussions porteuses de boue mesurées.
    const mudPerc = track.role === 'perc'
      && ['djembe-tone', 'darbuka-dum', 'darbuka-tek', 'riq', 'shekere', 'woodblock']
        .includes(track.drum?.type ?? '');
    if (muddy && mudPerc) {
      if (!locked?.has('lowCut')) {
        m.lowCut = Math.round(Math.min(drone ? 300 : 260, Math.max(m.lowCut * 1.35, 180)));
      }
      // v27 : -1,5/passe en afrobeat (djembe-tone/shekere dnb
      // v26 eqLow -4 après 4 passes, plancher -6 non atteint).
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - (afrobeat ? 1.5 : 1), -6, 6));
    }
    if (muddy && ['snare', 'clap'].includes(track.role)) {
      // Adouci après itérations boom bap mesurées (boue morceau
      // 26,4 -> 27,3 % malgré les coupes : le corps de snare est
      // le caractère, le sample porte la boue restante au plancher
      // eqLowMid -4) : coupe bornée 140 Hz / -0,4 dB par passe.
      if (!locked?.has('lowCut')) {
        m.lowCut = Math.round(Math.min(140, Math.max(m.lowCut * 1.2, 110)));
      }
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - 0.4, -6, 6));
    }
    // v20 : en boue sévère, la saturation piste kick/basse génère
    // les harmoniques 120-500 (kick maqâm 35 % de la boue du mix,
    // 808 reggaeton 34 % ; drive piste 0,15/0,29) — recul borné,
    // le sub fondamental ne bouge pas.
    // Basse : seulement 808 (stem reggaeton 31 % boue) — une basse
    // sub/muted/pick vit en corps (71-86 % solo), couper sa
    // saturation déplace la part relative vers la boue du sample.
    // Kick : seulement en bourdon (maqâm attribution boue 35 %).
    // Itération boom bap mesurée : drive kick coupé = sub -1,8 pt,
    // boue relative +1,7 pt (26,4 -> 28,1 % morceau) — le kick
    // y porte le sub, pas la boue du sample.
    if (muddy && t && shares.lowMid > t.aim + 0.05
      && ((track.role === 'kick' && drone)
        || (track.role === 'bass' && ['808', '808par'].includes(track.bass?.type ?? '')))
      && !locked?.has('drive')) {
      m.drive = Math.round(clamp((m.drive ?? 0) - 0.04, 0, 0.6) * 100) / 100;
    }
    // v20 balance afrobeat en boue : contre (brass 87 % boue solo)
    // et percussions reculent, accords (porteurs du médium) et
    // basse/kick intacts — même logique que le piano amapiano.
    if (muddy && opts.blueprint === 'afrobeat'
      && ['counter', 'perc'].includes(track.role) && !locked?.has('volume')) {
      // v27 : -1,0/passe (avant -0,6 ; it.1 -0,8 : boue dnb
      // 26,6 -> 25,3 % seulement) — contre brass porteur
      // mesuré aux stems, percussions djembe/shekere avec.
      m.volume = r1(clamp(m.volume - 1.0, -40, 6));
    }
    // balance piano amapiano : accords/contre reculent, la mélodie
    // lead et le log drum (basse) ne bougent pas
    if (muddy && amapiano && ['chords', 'counter'].includes(track.role) && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 0.8, -40, 6));
    }
    if (muddy && amapiano && track.role === 'arp' && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 0.5, -40, 6));
    }
    if (muddy && drone && ['chords', 'pad', 'counter'].includes(track.role) && !locked?.has('volume')) {
      // v19 : -1,2 en boue sévère — maqâm v18 boue 19,1 % pour
      // 17 visés, eqLowMid déjà au plancher -5, qanun (fond.
      // MIDI 47 = 123 Hz) porte la boue ; le bourdon recule.
      m.volume = r1(clamp(m.volume - (shares.lowMid > 0.21 ? 1.2 : 0.8), -40, 6));
    }
    if (midCreux && ['melody', 'chords', 'counter', 'arp', 'sample', 'chops'].includes(track.role)
      && !locked?.has('eqMid')) {
      // v18 : médium quasi absent (boom bap app 1,2 % morceau)
      // eqMid +2 — le caractère sample vit en 500-2k, pas en boue
      m.eqMid = r1(clamp((m.eqMid ?? 0) + (shares.mid < 0.02 ? 2 : 1.5), -6, 6));
    }
    if (airHigh && ['hat', 'openhat', 'cymbal', 'perc', 'snare', 'clap'].includes(track.role)
      && !(flamenco && track.role === 'perc')) {
      if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh - 2, -8, 6));
      if (!locked?.has('highCut')) m.highCut = Math.min(m.highCut, 10000);
    }
    if (airHigh && ['melody', 'chords', 'counter', 'arp'].includes(track.role) && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh - 0.8, -6, 6));
    }
    // présence excessive et eqPresence master au plancher (ukg
    // app 8,6 % fenêtres, -4 dB déjà) : les harmoniques reculent
    // en eqHigh canal borné, verrou respecté
    if (presenceHigh && ['melody', 'chords', 'counter', 'arp'].includes(track.role) && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh - (presenceSevere ? 1.5 : 1), -6, 6));
    }
    // v18 présence sévère : les transitoires (rim/clap/hat) portent
    // aussi le 2-6 kHz (ukg app rim fader -3,3, eqHigh déjà -8 mais
    // présence morceau 12,7 %) — eqHigh borné, et la mélodie
    // dominante recule de 0,7 dB (verrous respectés).
    if (presenceSevere && ['snare', 'clap', 'hat', 'openhat'].includes(track.role) && !locked?.has('eqHigh')) {
      m.eqHigh = r1(clamp(m.eqHigh - 1, -8, 6));
    }
    if (presenceSevere && ['melody', 'counter'].includes(track.role) && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 0.7, -40, 6));
    }
    if (airLow && ['hat', 'openhat', 'perc'].includes(track.role)) {
      if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh + 2.5, -7, 6));
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume + 1.5, -40, 6));
      if (!locked?.has('highCut')) m.highCut = Math.max(m.highCut, 14000);
      // saturation piste : génère les harmoniques HF que la source
      // n'a pas (exciter borné, verrou 'drive' respecté)
      if (!locked?.has('drive')) m.drive = Math.round(clamp((m.drive ?? 0) + 0.12, 0, 0.6) * 100) / 100;
    }
    if (airLow && ['snare', 'clap'].includes(track.role)) {
      if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh + 1.5, -7, 6));
      // v20 stems reggaeton (air morceau 0,8 %, eqHigh master déjà
      // au plafond +5, hat eqHigh +6 mais 0,3 % de l'énergie) :
      // l'air du mix vit dans la snare (50 % de l'attribution) et
      // la mélodie (31 %), pas dans le hat (17 %). Niveau snare
      // borné + harmoniques mélodie/contre/accords éclaircis.
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume + 0.7, -40, 6));
    }
    if (airLow && ['melody', 'counter', 'chords'].includes(track.role)) {
      if (!locked?.has('eqHigh')) m.eqHigh = r1(clamp(m.eqHigh + 1.5, -6, 6));
      if (!locked?.has('highCut')) m.highCut = Math.max(m.highCut, 16000);
    }
    if (subHigh && ['bass', 'kick'].includes(track.role) && !locked?.has('volume')) {
      m.volume = r1(clamp(m.volume - 1, -40, 6));
    }
    // v17 : le sub dominant peut vivre dans le sample/chops
    // (reggaeton app sub 46 % malgré basse/kick reculés) — son
    // eqLow recule aussi, sans toucher son caractère médium.
    if (subHigh && ['sample', 'chops'].includes(track.role) && !locked?.has('eqLow')) {
      m.eqLow = r1(clamp(m.eqLow - 1.5, -6, 6));
    }
    if (subLow && track.role === 'bass' && !subLayerLever) {
      // v18 : sub effondré, levier renforcé (dnb/lofi v17 restés
      // à 8,8/9,6 % après +1,5 dB) — borné, re-mesuré entre passes
      const severe = shares.sub < 0.12;
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume + (severe ? 2.5 : 1.5), -40, 6));
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow + (severe ? 1 : 0.5), -6, 6));
    }
    if (bodyHigh && ['bass', 'kick'].includes(track.role)) {
      // v19 : pas d'eqLow basse quand la couche sub est le levier
      // (le shelf 110 Hz couperait la couche qu'on vient de poser)
      // v26 : exception corps sévère afrobeat (dnb v25 corps
      // fenêtres 51-54 %, morceau 46,7 %, basse pick eqLow -5
      // jamais coupée post-drive à cause de l'exemption, couche
      // sub déjà au plafond 0,75) : le shelf canal 110 Hz vise
      // la fondamentale 90-120 (33,7 % du morceau en bandes
      // fines), la couche sinus 40-60 % y perd moins que le
      // corps. Borné au plancher canal -6.
      const severeBody = opts.blueprint === 'afrobeat' && shares.low > 0.48;
      if (!locked?.has('eqLow') && (!(subLayerLever && track.role === 'bass') || severeBody)) m.eqLow = r1(clamp(m.eqLow - 1, -6, 6));
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - 0.7, -40, 6));
    }
    // v26 : djembe-bass porteur de corps mesuré aux stems
    // (19 % du corps solo dnb, basse pick 76 %) jamais touché
    // par bodyHigh (basse/kick seuls) : recul borné en corps
    // afrobeat, l'accent percussif reste (pas de coupe-bas).
    if (bodyHigh && opts.blueprint === 'afrobeat' && track.role === 'perc'
      && track.drum?.type === 'djembe-bass') {
      if (!locked?.has('eqLow')) m.eqLow = r1(clamp(m.eqLow - 1, -6, 6));
      if (!locked?.has('volume')) m.volume = r1(clamp(m.volume - 0.5, -40, 6));
    }
    if (widthLow) {
      const wTarget = WIDTH_TARGET[track.role];
      if (wTarget !== undefined && !locked?.has('width')) {
        // v18 image quasi mono (boom bap app side/mid 0,009 malgré
        // largeur master ×1,45 au plafond) : cible width +0,2 —
        // la copie side Haas est passe-haut 250 Hz, un sample grave
        // ne s'ouvre qu'avec un gain side franc.
        const aim = shares.sideMid < 0.02 ? Math.min(0.9, wTarget + 0.2) : wTarget;
        m.width = Math.round(Math.max(m.width ?? 0, aim) * 100) / 100;
      }
      // v18 : chorus stéréo borné sur les rôles harmoniques/sample
      // en image quasi mono — délais L/R décorrélés, le seul levier
      // qui crée du side quand la source est mono et grave.
      if (shares.sideMid < 0.02
        && ['melody', 'chords', 'counter', 'arp', 'pad', 'sample', 'chops'].includes(track.role)
        && !locked?.has('chorus')) {
        m.chorus = Math.round(clamp((m.chorus ?? 0) + 0.18, 0, 0.45) * 100) / 100;
      }
      const panBase = PAN_TARGET[track.role];
      if (panBase !== undefined && !locked?.has('pan') && Math.abs(m.pan) < Math.abs(panBase)) {
        const target = (k % 2 === 1 ? -panBase : panBase);
        const signed = (m.pan < 0 ? -1 : 1) * Math.abs(target);
        m.pan = Math.round((m.pan + signed) / 2 * 100) / 100;
      }
    }
    if (JSON.stringify(m) !== before) moved = true;
    // v19 couche sub : sinus une octave sous la fondamentale,
    // mono, 40-60 % de mélange (pratique documentée :
    // vstshop.com/knowledge/serum-bass-design, app.dnbacademy.net/
    // learn/dnb-sub-bass) — l'EQ ne crée pas le 20-60 Hz absent
    // quand la fondamentale vit dans le corps (lofi v18).
    if (subLayerLever && track.role === 'bass' && track.bass
      && ['finger', 'pick', 'upright', 'muted', 'synth', 'acid'].includes(track.bass.type)
      && !locked?.has('volume')) {
      const beforeLayer = track.bass.subLayer ?? 0;
      const nextLayer = Math.round(clamp(beforeLayer + 0.3, 0, 0.75) * 100) / 100;
      if (nextLayer !== beforeLayer) {
        moved = true;
        return { ...track, mixer: m, bass: { ...track.bass, subLayer: nextLayer } };
      }
    }
    return { ...track, mixer: m };
  });
  if (muddy && fx.fxMode !== 'manual') {
    // v27 it.2 : retours afrobeat 460/480 (avant 320/340) —
    // la queue de reverb des guitares/cuivres vit en 120-500,
    // leviers canal/master déjà aux planchers sur dnb v27 it.1.
    const revTarget = drone ? 420 : afrobeat ? 460 : 320;
    const delTarget = drone ? 440 : afrobeat ? 480 : 340;
    if ((fx.reverbLowCut ?? 220) < revTarget || (fx.delayLowCut ?? 280) < delTarget) {
      fx.reverbLowCut = Math.max(fx.reverbLowCut ?? 220, revTarget);
      fx.delayLowCut = Math.max(fx.delayLowCut ?? 280, delTarget);
      moved = true;
    }
  }
  if (moved) {
    const parts: string[] = [];
    if (muddy && t) parts.push(`boue 120-500 ${(shares.lowMid * 100).toFixed(1)} % → eqLowMid master ${(master.eqLowMid ?? 0) >= 0 ? '+' : ''}${(master.eqLowMid ?? 0).toFixed(1)} dB à ${t.freq} Hz (plancher ${t.floor}), coupe-bas/eqLow harmoniques, percussions et snare reculés (porteurs de boue mesurés aux stems)${amapiano ? ', accords/contre piano -0,8 dB (mélodie et log drum intacts)' : ''}`);
    if (midCreux) parts.push(`médium 500-2k creux ${(shares.mid * 100).toFixed(1)} % → eqMid canal +${shares.mid < 0.02 ? '2' : '1,5'} dB harmoniques/samples`);
    if (airHigh) parts.push(`air >6 kHz ${(shares.air * 100).toFixed(1)} % → hats/perc adoucis, eqHigh master ${master.eqHigh >= 0 ? '+' : ''}${master.eqHigh.toFixed(1)} dB`);
    if (airLow) parts.push(`air >6 kHz ${(shares.air * 100).toFixed(2)} % mat → hats/perc, snare et harmoniques éclaircis, eqHigh master levé`);
    if (presenceHigh) parts.push(`présence 2-6k ${(shares.presence * 100).toFixed(1)} % → eqPresence master ${(master.eqPresence ?? 0) >= 0 ? '+' : ''}${(master.eqPresence ?? 0).toFixed(1)} dB`);
    if (subHigh) parts.push(`sub 20-60 ${(shares.sub * 100).toFixed(1)} % → basse/kick et eqLow master reculés`);
    if (subLow) parts.push(subLayerLever ? `sub 20-60 ${(shares.sub * 100).toFixed(1)} % effondré, corps ${(shares.low * 100).toFixed(1)} % dominant → couche sub sinus à l'octave sous la basse (le fader nourrirait le corps)` : `sub 20-60 ${(shares.sub * 100).toFixed(1)} % effondré (club) → basse et eqLow master relevés doucement`);
    if (bodyHigh) parts.push(`corps 60-120 ${(shares.low * 100).toFixed(1)} % → eqLow/fader basse-kick reculés`);
    if (widthLow) parts.push(`largeur side/mid ${shares.sideMid.toFixed(3)} étroite → pans/widths ouverts, largeur master ×${master.width.toFixed(2)}`);
    if (widthHigh) parts.push(`largeur side/mid ${shares.sideMid.toFixed(3)} excessive → largeur master ×${master.width.toFixed(2)}`);
    lines.push(`profil livraison post-drive mesuré au master final (drive ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} dB, saturation/limiteur inclus — le garde-fou pré-drive ne le voyait pas) : ${parts.join(' ; ')}.`);
  }
  return { project: { ...p, tracks, master, fx }, lines, moved };
}

/**
 * Fenêtres de mesure d'un pattern représentatif (v16) : entier si
 * <=64 pas, sinon début + fin (64 pas chacune). Avant, seuls les
 * 64 premiers pas étaient mesurés : un couplet boom bap de 256 pas
 * ou un drop amapiano de 128 n'était représenté que par son début.
 * Exporté (tests).
 */
export function repWindows(length: number): Array<{ fromStep: number; toStep: number }> {
  if (length <= 64) return [{ fromStep: 0, toStep: Math.max(1, length) }];
  return [
    { fromStep: 0, toStep: 64 },
    { fromStep: length - 64, toStep: length },
  ];
}

/**
 * Fenêtres morceau de la mesure livraison (v16 it3) : 4 fenêtres
 * 64 pas réparties sur le morceau complet (quartiles), rendues en
 * mode song — mutes de sections, automation et transitions
 * inclus. Audit dnb v4 : reps patterns air 0,61 % contre morceau
 * 16,8 % (section brillante hors fenêtres patterns) ; les reps
 * ne suffisent pas comme profil de livraison. Exporté (tests).
 */
export function songWindows(totalSteps: number): Array<{ fromStep: number; toStep: number }> {
  const total = Math.max(16, totalSteps);
  if (total <= 64) return [{ fromStep: 0, toStep: total }];
  const starts = [0, Math.floor(total * 0.33), Math.floor(total * 0.66), total - 64];
  return [...new Set(starts)].map((fromStep) => ({ fromStep, toStep: fromStep + 64 }));
}

/**
 * Fenêtres par section (v16 it3, audit dnb v4) : milieu de
 * chaque section (≤8, pondérées par sa durée), car les quartiles
 * rataient la section brillante (air fenêtres 0,60 % contre
 * 11-16 % morceau). Repli quartiles sans sections. Exporté.
 */
export function sectionWindows(
  spans: Array<{ start: number; end: number }>,
): Array<{ fromStep: number; toStep: number; weight: number }> {
  const usable = spans.filter((sp) => sp.end > sp.start).slice(0, 8);
  if (!usable.length) return songWindows(0).map((w) => ({ ...w, weight: 1 }));
  return usable.map((sp) => {
    const len = sp.end - sp.start;
    const fromStep = len <= 64 ? sp.start : sp.start + Math.floor((len - 64) / 2);
    return { fromStep, toStep: Math.min(sp.end, fromStep + 64), weight: len };
  });
}

/**
 * Fenêtres livraison v17 : une fenêtre par arrangement DISTINCT
 * (pattern + mutes + fx de section), pondérée par la durée totale
 * de cet arrangement dans le morceau, fenêtre prise au milieu de
 * sa plus longue occurrence. Avant (v16) : les 8 PREMIÈRES
 * sections, doublons compris — un morceau de 10-12 sections
 * livrait son loudness/profil sur l'intro+couplet pendant que les
 * hooks de fin (plus denses/brillants) n'étaient jamais mesurés,
 * et les sections répétées étaient rendues 2-3 fois pour rien.
 * Même couverture de tous les arrangements, moins de rendus
 * (génération plus rapide sans perdre de constance : c'est la
 * mesure qui devient plus représentative, pas plus pauvre).
 * Borné à 8 arrangements distincts (v21 inf17 : le cap 6
 * écartait un arrangement entier des morceaux app à 7-8
 * arrangements — ukg v20 pool fenêtres -11,54 pour -11,2
 * morceau, reggaeton/lofi/boom bap 8 arrangements ; découpes
 * des 6 WAV v20 aux fenêtres : MAE LUFS 0,22 -> 0,11, max
 * 0,32 -> 0,23, MAE boue 0,9 -> 0,7 pt, +20 % de pas rendus
 * par mesure). Exporté.
 */
export function deliveryWindows(
  spans: Array<{
    section: { patternId: string; muted: string[]; fx?: unknown };
    start: number; end: number;
  }>,
): Array<{ fromStep: number; toStep: number; weight: number }> {
  const groups = new Map<string, { weight: number; best: { start: number; end: number } }>();
  for (const sp of spans) {
    const len = sp.end - sp.start;
    if (len <= 0) continue;
    const key = `${sp.section.patternId}|${[...sp.section.muted].sort().join(',')}|${JSON.stringify(sp.section.fx ?? {})}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { weight: len, best: sp });
    else {
      g.weight += len;
      if (len > g.best.end - g.best.start) g.best = sp;
    }
  }
  if (!groups.size) return songWindows(0).map((w) => ({ ...w, weight: 1 }));
  const windows = [...groups.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 8)
    .map(({ weight, best }) => {
      // v19 (inf15) : fenêtre MILIEU 128 pas. Diagnostic mesuré
      // sur les 6 WAV v18 (découpes aux fenêtres, mêmes graines) :
      // la frontière 32/32 sur-lisait le LUFS ukg +1,07 / dnb
      // +0,94 (riser+impact du drop pondérés comme tout
      // l'arrangement) et sous-lisait la boue partout (biais
      // -4,4 pts ; dnb 21,3 % fenêtres contre 30,3 % morceau :
      // aucune coupe post-drive ; boom bap 26,7 contre 34,5 ;
      // sub dnb sur-lu +15,3 pts, sub lofi +4,4 pendant que le
      // corps fenêtres bloquait le levier sub). Milieu-128 :
      // MAE LUFS 0,24 (max 0,37), boue MAE 0,9 pt, sub MAE 1,9
      // sur les 6 morceaux ; milieu-64 MAE LUFS 0,38/max 0,62.
      // Le biais froid du rendu fenêtre (état compresseur/reverb
      // vide, mesuré dnb -0,15 LU avec/sans pré-roll 32) compense
      // le biais +0,12 de la découpe WAV. La frontière ne sert
      // plus qu'en sonde true-peak (boundaryTpWindow) : son TP
      // dnb -2,5 contre -4,6 au milieu, morceau -2,1.
      const len = best.end - best.start;
      const fromStep = Math.max(0, best.start + Math.floor((len - 128) / 2));
      return { fromStep, toStep: fromStep + 128, weight };
    });
  // Vitesse (inf14) : deux arrangements distincts peuvent aboutir à la
  // même fenêtre [from,to) (sections courtes en début de morceau,
  // from clampé à 0) — même rendu au bit près, poids fusionnés :
  // parts combinées et LUFS poolé strictement identiques, un rendu
  // de moins par doublon. Fusion après le slice(0,6) pour ne pas
  // changer la couverture mesurée.
  const merged = new Map<string, { fromStep: number; toStep: number; weight: number }>();
  for (const w of windows) {
    const key = `${w.fromStep}|${w.toStep}`;
    const prev = merged.get(key);
    if (prev) prev.weight += w.weight;
    else merged.set(key, { ...w });
  }
  return [...merged.values()];
}


/**
 * Sonde true-peak frontière (v19) : fenêtre 32/32 sur la frontière
 * de l'arrangement le plus lourd — le riser/impact y porte la
 * crête vraie que les fenêtres milieu-128 sous-lisent (dnb v18 :
 * TP frontière -2,5, milieu -4,6, morceau -2,1 dBTP). TP et
 * matière brillante seulement, jamais LUFS/bandes (biaisés, voir
 * deliveryWindows). Exporté (tests).
 */
export function boundaryTpWindow(
  spans: Array<{
    section: { patternId: string; muted: string[]; fx?: unknown };
    start: number; end: number;
  }>,
): { fromStep: number; toStep: number } | null {
  const groups = new Map<string, { weight: number; best: { start: number; end: number } }>();
  for (const sp of spans) {
    const len = sp.end - sp.start;
    if (len <= 0) continue;
    const key = `${sp.section.patternId}|${[...sp.section.muted].sort().join(',')}|${JSON.stringify(sp.section.fx ?? {})}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { weight: len, best: sp });
    else {
      g.weight += len;
      if (len > g.best.end - g.best.start) g.best = sp;
    }
  }
  const top = [...groups.values()].sort((a, b) => b.weight - a.weight)[0];
  if (!top || top.best.start <= 0) return null;
  const fromStep = Math.max(0, top.best.start - 32);
  return { fromStep, toStep: fromStep + 64 };
}

/**
 * Concurrence des rendus de mesure (inf15) : 3 partout par défaut —
 * 6 contextes offline simultanés font paniquer le moteur Node et
 * risquent mémoire/thermique (v17/v18). Dans le navigateur de
 * l'app (Chromium/WebView/Electron, pas le harnais Node) sur un
 * appareil ≥6 cœurs (Xiaomi 15T Pro : 8), 4 rendus en parallèle :
 * mêmes mesures au bit près (rendus déterministes indépendants),
 * mur de génération raccourci sur les phases solos/reps/fenêtres,
 * sans revenir aux 6 qui paniquaient. Exporté (tests).
 */
export function measureConcurrency(
  browser = typeof window !== 'undefined',
  cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
): number {
  return browser && typeof cores === 'number' && cores >= 6 ? 4 : 3;
}

/**
 * Map borné en concurrence (v17) : les rendus de mesure en
 * parallèle illimité (6-9 contextes offline) font paniquer le
 * moteur Node (GenericFailure, variantes app 2/3/4) et risquent
 * mémoire/thermique sur Xiaomi. Borne = measureConcurrency()
 * (3, ou 4 navigateur ≥6 cœurs) : mêmes mesures, pic mémoire
 * borné. Exporté (tests).
 */
export async function mapLimit<T, R>(
  items: T[], limit: number, fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** Sets the master chain and drives the limiter to the style's loudness. */
export async function autoMaster(project: Project, genre: GenreProfile, ctx: AgentContext, reference?: ReferenceTrack, lockedOf?: LockedParamsOf): Promise<MasterReport> {
  // Palette monde complète (vague 3) : quand le projet porte un
  // blueprint, le master suit SA palette (compression, saturation,
  // largeur, plafond, présence/air, loudness) au lieu d'être écrasé
  // par les valeurs du genre de base. La mesure corrige ensuite.
  const blueprint = project.crew?.worldDeep?.blueprintId
    ? blueprintById(project.crew.worldDeep.blueprintId) : undefined;
  const palette = blueprint?.mix;
  const ref = reference ? referenceFromTrack(reference) : palette ? undefined : referenceFor(genre.id);
  // Signature personnelle (point 2) : ses deltas master survivent au
  // reset du mastering et sont INCLUS dans la mesure qui suit, au lieu
  // d'être écrasés par les valeurs du genre.
  const sig = project.crew?.signatureApplied?.master ?? {};
  const sigClamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const master: MasterSettings = {
    ...project.master,
    // Suite v11 : glue amapiano +0,12 (0,50→0,62, ratio ~2,6,
    // seuil ~-13,7, makeup +4,1) — le loudness hook restait
    // arrêté à -15,1 LUFS pour -12, punch 14,1 : la compression
    // lente (attaque 30 ms moteur) relève le RMS soutenu du log
    // avant le limiteur au lieu de seulement pousser le budget.
    glue: sigClamp((palette
      ? Math.max(0.05, Math.min(0.85, (palette.compression.ratio - 1) / 3.2 + (palette.compression.thresholdDb + 18) / 60))
      : genre.mix.glue) + (blueprint?.id === 'amapiano' ? 0.2 : 0) + (sig.glue ?? 0), 0, 1), // v12 : glue amapiano 0,12 -> 0,20 (~0,70)
    saturation: sigClamp((palette ? palette.saturationDrive
      : genre.id === 'phonk' || genre.id === 'rage' ? 0.3 : 0.18) + (sig.saturation ?? 0), 0, 1),
    lofi: palette ? 0 : genre.mix.lofi,
    // the limiter works on samples: 0.4 dB of margin keeps inter-sample peaks under -1 dBTP
    // v12 amapiano : plafond -1,8 — crête vraie mesurée -0,7 dBTP
    // pour un plafond échantillon -1,4 (inter-échantillon du log/
    // shekere, diag v12) ; cible -1 dBTP documentée club/streaming.
ceiling: blueprint?.id === 'amapiano' ? -1.8
      // v12 flamenco : plafond -2,0 — palmas HF, crête vraie FFT 4x
      // mesurée -0,16 dBTP pour un plafond échantillon -1,4
      // (bulerías), -0,73 soleá ; cible -1 dBTP. Budget relevé en
      // parallèle pour ne pas perdre le loudness soleá.
      : blueprint?.id === 'flamenco-celtique-balkan' ? -2
      : palette ? Math.min(-1.2, palette.ceilingDbtpApprox - 0.4) : -1.4,
    width: sigClamp((palette
      ? Math.max(0.85, Math.min(1.3, palette.width + 0.15))
      : genre.id === 'lofi' || genre.id === 'boombap' ? 0.95 : ['house', 'dnb', 'ukg', 'amapiano'].includes(genre.id) ? 1.15 : 1.05) + (sig.width ?? 0), 0.2, 2),
    drive: 0,
    eqLow: sigClamp(sig.eqLow ?? 0, -6, 6),
    eqLowMid: sigClamp(sig.eqLowMid ?? 0, -6, 6),
    // centre bas-médium manuel/agent conservé (défaut moteur 350
    // si absent : aucun champ ajouté aux autres univers)
    ...(project.master.eqLowMidFreq !== undefined
      ? { eqLowMidFreq: sigClamp(project.master.eqLowMidFreq, 160, 500) } : {}),
    eqPresence: sigClamp((palette ? palette.presenceDb : 0) + (sig.eqPresence ?? 0), -6, 6),
    eqHigh: sigClamp((palette ? palette.airDb : 0) + (sig.eqHigh ?? 0), -6, 6),
    volume: 0,
    // v23 : trim de livraison remis à zéro — un re-mastering
    // (retouche, tournoi) ne doit pas hériter du trim précédent,
    // la vérification morceau complet le repose sur mesure.
    trimDb: 0,
  };
  let p: Project = { ...project, master };
  const lines: string[] = [`Chaîne master : glue ${Math.round(master.glue * 100)} %, saturation ${Math.round(master.saturation * 100)} %${master.lofi ? `, vinyle ${Math.round(master.lofi * 100)} %` : ''}, plafond ${master.ceiling} dBFS${palette ? `, largeur ×${master.width.toFixed(2)}, présence ${palette.presenceDb >= 0 ? '+' : ''}${palette.presenceDb} dB, air ${palette.airDb >= 0 ? '+' : ''}${palette.airDb} dB — palette du blueprint « ${blueprint!.name} » (compression ${palette.compression.ratio}:1 @ ${palette.compression.thresholdDb} dB, mono sous ${palette.monoBelowHz} Hz, cible ${palette.loudnessTargetLufsApprox} LUFS)` : ''}.`];
  if (!ctx.render) return { project: p, lines };
  // the loudest part (the hook) decides the level; four bars of it are enough to measure
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
  const patternId = hook?.id;
  const toStep = Math.min(hook?.length ?? 64, 64);
  // Vitesse (inf14) : seule la première écoute lit balance tonale,
  // tiers d'octave et largeur (décisions EQ/width) ; la sonde drive et
  // les mesures hook suivantes ne lisent que le loudness. Avant,
  // chaque measure() payait spectralBalance + tonalBalance (FFT) +
  // stereoWidth + short-term/LRA, écrasés sans être lus : mêmes
  // décisions et mêmes journaux, analyses mortes supprimées.
  interface HookMeasure {
    loud: LoudnessReport;
    balance?: SpectralBalance;
    tone?: ReturnType<typeof tonalBalance>;
    stereo?: ReturnType<typeof stereoWidth>;
    // inf16 : audio hook conservé pour les mesures 'loud'
    // intermédiaires (boucle drive) — short-term/TP FIR/largeur
    // n'étaient lus que sur la DERNIÈRE mesure (journal final, PSR),
    // mais payés à chaque itération. Différés à finalizeHook, sur
    // le même audio : mêmes valeurs, mêmes décisions.
    audio?: Awaited<ReturnType<NonNullable<AgentContext['render']>>>;
  }
  const measure = async (kind: 'full' | 'probe' | 'loud' = 'loud'): Promise<HookMeasure> => {
    const audio = await renderWithRetry(
      () => ctx.render!(p, { mode: 'pattern', patternId, loops: 1, sampleRate: 22050, tail: 0.5, toStep, warm: 'essential' }),
      ctx.signal,
    );
    if (kind === 'loud') {
      return { loud: measureLoudness(audio, { shortTerm: false, truePeak: false }), audio };
    }
    const loud = measureLoudness(audio, { shortTerm: false });
    // inf15 analyses mortes : la sonde drive ne lit que le loudness
    // (largeur calculée puis jetée) ; la première écoute ne lit la
    // balance tonale que face à une référence et l'équilibre
    // spectral que sans elle — l'autre FFT était écrasée sans être
    // lue. Largeur gardée sur full : décisions EQ/width la lisent.
    if (kind === 'probe') return { loud };
    return {
      loud,
      balance: ref ? undefined : spectralBalance(audio, 80),
      tone: ref ? tonalBalance(audio) : undefined,
      stereo: stereoWidth(audio),
    };
  };
  // Complète la mesure hook finale (short-term, TP, largeur) sur
  // l'audio conservé, une seule fois, avant le journal final.
  const finalizeHook = (hm: HookMeasure): HookMeasure => {
    if (!hm.audio) return hm;
    const { audio } = hm;
    return { loud: measureLoudness(audio), stereo: stereoWidth(audio) };
  };
  checkAborted(ctx.signal);
  let m: HookMeasure;
  try {
    m = await measure('full');
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    // v18 : moteur qui panique sur la première écoute — on livre
    // le master de palette plutôt que de perdre la production
    lines.push('Écoute de mastering impossible (moteur audio, relance incluse) : chaîne de palette conservée sans correction mesurée.');
    return { project: p, lines };
  }
  lines.push(`Écoute avant mastering : ${m.loud.lufs.toFixed(1)} LUFS, crête ${m.loud.truePeakDb.toFixed(1)} dBTP, largeur ${(m.stereo!.width * 100).toFixed(1)} %.`);
  if (ref) {
    // tone and width from the productions the crew listened to
    const eq = matchTone(m.tone!.db, m.tone!.bands, ref, master.lofi > 0.3);
    Object.assign(master, eq);
    const want = ref.width.median;
    master.width = Math.round(Math.max(0.9, Math.min(1.45, master.width * Math.sqrt(want / Math.max(m.stereo!.width, 1e-4)))) * 100) / 100;
    lines.push(
      `${ref.tracks > 1 ? `Comparé à ${ref.tracks} productions ${ref.style} écoutées` : `Comparé à ta référence ${ref.style}`} : EQ bas ${fmtDb(eq.eqLow)}, bas-médium ${fmtDb(eq.eqLowMid)}, présence ${fmtDb(eq.eqPresence)}, aigus ${fmtDb(eq.eqHigh)} ; largeur ×${master.width} (référence ${(want * 100).toFixed(1)} %).`,
    );
  } else {
    // tone: tame or lift the extremes
    const lowShare = m.balance!.sub + m.balance!.low;
    if (lowShare > 0.72) master.eqLow = -5;
    else if (lowShare > 0.6) master.eqLow = -3;
    else if (lowShare < 0.35) master.eqLow = 1.5;
    // v11 amapiano : le shelf master 90 Hz à -5 double-coupait le
    // sub déjà effondré (6,4 % morceau v10, cible 25-40) pendant
    // que l'excès mesuré était le corps 60-120 du kick — traité par
    // bodyCut sur le kick. Plancher -2 en amapiano seulement
    // (afrobeat sub 26,5 % sain à -5 : inchangé).
    // Suite v11 : plancher -1 — sub morceau encore 8,3 % base
    // 078c164, le shelf 90 Hz à -2 coupait la couche sub du log
    // avant même le garde-fou ; l'excès de corps reste traité par
    // bodyCut sur le volume kick, pas par le shelf master.
    if (blueprint?.id === 'amapiano') master.eqLow = Math.max(master.eqLow, -1);
    if (m.balance!.high + m.balance!.air < 0.04 && genre.id !== 'lofi') master.eqHigh = 2.5;
    else if (m.balance!.high + m.balance!.air > 0.3) master.eqHigh = -2;
  }
  // Garde-fou spectral explicite : parts d'énergie Welch rendues à
  // 44,1 kHz (à 22,05 l'air >11 kHz serait invisible), corrections
  // bornées par genre, re-mesure, 2 passes max. C'est lui qui tient
  // les cibles sub/air/largeur que les tiers d'octave ne voyaient pas.
  // Mesuré sur les patterns représentatifs du morceau (les 4 plus
  // joués, pondérés énergie × mesures), pas seulement le hook :
  // l'intro amapiano kick/hat/pad concentrait le sub et l'air hors
  // du drop pourtant dans les cibles (audit v3).
  // v13 : les patterns représentatifs servent aussi à la vérification
  // true-peak finale (le hook seul manquait la pire section bulerías :
  // hook -1,48 dBTP mesuré, morceau -0,76).
  const tpReps = representativePatterns(p);
  if (tpReps.length === 0 && patternId) tpReps.push({ id: patternId, bars: 8, sparse: false });
  // v16 mesure reps = morceau complet : <=6 patterns distincts,
  // fenêtres début+fin des patterns longs (les 3 plus joués, coût
  // borné), pondération durée x énergie RÉELLE (le plancher
  // d'énergie intro v4 diluait la boue des sections pleines dans
  // le combiné ; l'air d'intro reste mesuré à part, sparseAir).
  // Sert pré-drive, post-drive et true-peak : une seule définition.
  // v24 : le LUFS reps n'est lu qu'à la première passe (offset
  // hook→morceau) ; aux passes suivantes seule la part spectrale
  // décide — pondération K/blocs morte, sautée (décisions
  // identiques, lufs rendu -70 non lu).
  const measureReps = async (wantLufs = true) => {
    checkAborted(ctx.signal);
    const jobs = tpReps.flatMap((rep, i) => {
      const pat = p.patterns.find((x) => x.id === rep.id);
      const windows = i < 2 ? repWindows(pat?.length ?? toStep)
        : repWindows(Math.min(pat?.length ?? toStep, 64));
      return windows.map((w) => ({ rep, ...w, nWindows: windows.length }));
    });
    const measured = await mapLimit(jobs, measureConcurrency(), async (job) => {
      const audio = await renderWithRetry(() => ctx.render!(p, {
        mode: 'pattern', patternId: job.rep.id, loops: 1, sampleRate: 44100,
        tail: 0.5, fromStep: job.fromStep, toStep: job.toStep, warm: 'essential',
      }), ctx.signal);
      // inf15 : le true-peak des reps n'était lu par aucun appelant
      // (garde-fou = parts/LUFS poolé ; le TP livré vient des
      // fenêtres morceau) — FIR 4× mort sur chaque fenêtre reps,
      // décisions strictement identiques sans lui.
      const blocks = wantLufs
        ? measureLoudness(audio, { shortTerm: false, truePeak: false }).blocks
        : [];
      return { ...job, shares: bandShares(audio), blocks };
    });
    const shares = combineBandShares(measured.map(({ rep, shares: sh, nWindows }) => ({
      shares: sh, weight: rep.bars / nWindows,
    })));
    // LUFS reps : blocs poolés, gating BS.1770 global (v17) —
    // moyenner les LUFS gatés par fenêtre biaisait selon la
    // densité des sections (variance entre appuis app).
    const lufs = gatedLufsFromBlocks(measured.map((x) => ({
      blocks: x.blocks, weight: x.rep.bars / x.nWindows,
    })));
    return {
      shares,
      sparseAir: measured.find(({ rep }) => rep.sparse)?.shares.air,
      lufs,
    };
  };
  // rate 22050 = re-mesure loudness seule après plafond adaptatif
  // (v17 coût ; v24 : après un trim drive seul on estime, voir
  // estimateAfterDriveTrim) : shares/TP repris de la mesure
  // 44,1 kHz précédente.
  const measureDelivery = async (
    rate: 44100 | 22050 = 44100,
    carry?: { shares: BandShares; tp: number },
    tpProbe = false,
  ) => {
    checkAborted(ctx.signal);
    // v17 : arrangements distincts (tous, pondérés durée totale)
    // au lieu des 8 premières sections doublons compris, et LUFS
    // par blocs poolés (gating global) au lieu de la moyenne de
    // puissance des LUFS gatés par fenêtre.
    const windows = deliveryWindows(sectionSpans(p));
    const measured = await mapLimit(windows, measureConcurrency(), async (w) => {
      const audio = await renderWithRetry(() => ctx.render!(p, {
        mode: 'song', sampleRate: rate, tail: 0.5,
        fromStep: w.fromStep, toStep: w.toStep, warm: 'essential',
      }), ctx.signal);
      // inf16 : à 22,05 kHz le TP fenêtre n'est jamais lu (tp repris
      // de la mesure 44,1 kHz + delta drive) — FIR 4× mort par fenêtre.
      const loud = measureLoudness(audio, { shortTerm: false, truePeak: rate === 44100 });
      return {
        shares: rate === 44100 ? bandShares(audio) : undefined,
        tp: loud.truePeakDb, blocks: loud.blocks, weight: w.weight,
      };
    });
    const shares = carry && rate === 22050 ? carry.shares
      : combineBandShares(measured.map(({ shares: sh, weight }) => ({ shares: sh!, weight })));
    const lufs = gatedLufsFromBlocks(measured.map(({ blocks, weight }) => ({ blocks, weight })));
    let tp = carry && rate === 22050 ? carry.tp
      : Math.max(...measured.map(({ tp }) => tp));
    let bright = shares.presence + shares.air;
    // v19 sonde TP frontière (voir boundaryTpWindow) : une fenêtre
    // 32/32 sur la frontière de l'arrangement le plus lourd, TP et
    // matière brillante seulement — les fenêtres milieu-128
    // sous-lisent la crête du drop (dnb -4,6 contre -2,1 morceau).
    if (tpProbe && rate === 44100) {
      const probeWin = boundaryTpWindow(sectionSpans(p));
      if (probeWin) {
        try {
          const audio = await renderWithRetry(() => ctx.render!(p, {
            mode: 'song', sampleRate: rate, tail: 0.5,
            fromStep: probeWin.fromStep, toStep: probeWin.toStep, warm: 'essential',
          }), ctx.signal);
          const probeShares = bandShares(audio);
          // inf16 : seul le TP est lu — même valeur sans K/blocs.
          tp = Math.max(tp, truePeakDbOf(audio));
          bright = Math.max(bright, probeShares.presence + probeShares.air);
        } catch (e) {
          if ((e as Error).name === 'AbortError') throw e;
          // sonde sautée : TP milieu conservé, marges plafond inchangées
        }
      }
    }
    return { shares, sparseAir: undefined, tp, lufs, bright, lufsEstimated: false as boolean };
  };
  const hookLufs0 = m.loud.lufs;
  let firstRepsLufs: number | undefined;
  {
    p = { ...p, master: { ...master } };
    const targets = spectralTargetsFor(genre.id, blueprint?.id ?? false);
    // Coût : rendus en parallèle, passe de vérification sautée
    // quand les écarts sont petits (spectralClose). Le 44,1 kHz
    // reste : à 32 kHz l'air 16-20 kHz disparaît de la mesure et
    // l'excès d'aigus serait sous-estimé.
    for (let pass = 0; pass < GUARDRAIL_MAX_PASSES; pass++) {
      let measuredReps: Awaited<ReturnType<typeof measureReps>>;
      try {
        measuredReps = await measureReps(firstRepsLufs === undefined);
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        lines.push('Mesure du garde-fou spectral impossible (moteur audio, relance incluse) : corrections déjà appliquées conservées, passe arrêtée.');
        break;
      }
      const { shares, sparseAir, lufs: repsLufs } = measuredReps;
      if (firstRepsLufs === undefined) firstRepsLufs = repsLufs;
      lines.push(
        `Garde-fou spectral (patterns représentatifs mesurés) : sub 20-60 ${(shares.sub * 100).toFixed(1)} % (cible ${Math.round(targets.sub[0] * 100)}-${Math.round(targets.sub[1] * 100)}), corps 60-120 ${(shares.low * 100).toFixed(1)} % (cible ${Math.round(targets.body[0] * 100)}-${Math.round(targets.body[1] * 100)}), 120-500 ${(shares.lowMid * 100).toFixed(1)} %, 500-2k ${(shares.mid * 100).toFixed(1)} %, présence 2-6k ${(shares.presence * 100).toFixed(1)} %, >6 kHz ${(shares.air * 100).toFixed(2)} % (cible ≤${(targets.air[1] * 100).toFixed(1)}${sparseAir !== undefined ? `, intro seule ${(sparseAir * 100).toFixed(2)} %` : ''}), side/mid ${shares.sideMid.toFixed(3)} (cible ${targets.width[0]}-${targets.width[1]}).`,
      );
      const g = spectralGuardrail(p, genre, shares, {
        blueprint: blueprint?.id ?? false, lockedOf, strength: 0.95, sparseAir,
      });
      if (!g.moved) {
        lines.push('Dans les cibles spectrales : aucune correction du garde-fou.');
        break;
      }
      p = g.project;
      Object.assign(master, p.master);
      lines.push(...g.lines);
      if (!guardrailShouldContinue(pass, true, shares, targets, blueprint?.id ?? false)) {
        if (spectralClose(shares, targets, blueprint?.id ?? false)) {
          lines.push('Écarts petits : une passe de correction suffit, re-mesure du garde-fou sautée (rendus économisés).');
        } else {
          lines.push(`Garde-fou : ${pass + 1} passes bornées, écarts encore hors cibles — correction plafonnée, le caractère du morceau prime sur la cible.`);
        }
        break;
      }
      lines.push(`Garde-fou : écarts encore larges après la passe ${pass + 1}, je re-mesure et je corrige encore (graine quelconque de l’app, pas une graine de preuve réglée).`);
    }
  }
  // loud, but never at the cost of the punch: the limiter may only shave a few dB
  // off the peaks (the productions the crew listened to keep 9-10 dB between
  // their peaks and their loudest moments)
  const goal = master.loudness ?? 'balanced';
  const budget = limiterBudgetFor(goal, blueprint?.id, genre.id);
  const target = palette
    ? goal === 'streaming' ? Math.min(palette.loudnessTargetLufsApprox, -13)
      : goal === 'balanced' ? palette.loudnessTargetLufsApprox
        : Math.min(-9, palette.loudnessTargetLufsApprox + 2)
    : goal === 'streaming' ? Math.min(genre.mix.lufs, -13) : goal === 'balanced' ? Math.min(genre.mix.lufs, -9.5) : genre.mix.lufs;
  // where the peaks and the loudness sit before the limiter: measured 12 dB under it
  p = { ...p, master: { ...master, drive: -12 } };
  checkAborted(ctx.signal);
  let probe: Awaited<ReturnType<typeof measure>>;
  try {
    probe = await measure('probe');
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    lines.push('Sonde loudness impossible (moteur audio, relance incluse) : drive de palette conservé sans poussée mesurée.');
    return { project: { ...p, master: { ...master } }, lines };
  }
  const peakPre = probe.loud.truePeakDb + 12;
  const lufsPre = probe.loud.lufs + 12;
  // Offset hook → morceau (parité app) : LUFS reps poolé de la
  // 1re passe garde-fou moins LUFS hook initial, borné ±4 LU.
  // v17 coût : réutilise la mesure reps déjà rendue au lieu de
  // re-rendre chaque pattern à 22 kHz (6 rendus) ; l'EQ tonal
  // entre les deux mesures affecte hook et reps dans le même
  // sens, l'écart différentiel reste l'estimateur visé, et le
  // trim livraison final revérifie le loudness fenêtres.
  let songOffset = 0;
  if (tpReps.length > 1 && firstRepsLufs !== undefined) {
    songOffset = Math.max(-4, Math.min(4,
      Math.round((firstRepsLufs - hookLufs0) * 10) / 10));
    if (Math.abs(songOffset) >= 0.5) {
      lines.push(`Écart hook → morceau mesuré ${songOffset > 0 ? '+' : ''}${songOffset.toFixed(1)} LU (patterns représentatifs pondérés) : visée loudness corrigée pour le morceau complet, pas seulement le hook.`);
    }
  }
  // the limiter starts 2 dB under the ceiling; it may take `budget` dB off the highest peaks
  const maxDrive = Math.round(Math.max(-12, master.ceiling - 2 + budget - peakPre) * 10) / 10;
  const aim = Math.min(target - songOffset, lufsPre + maxDrive);
  master.drive = Math.round(Math.max(-20, Math.min(maxDrive, aim - lufsPre)) * 10) / 10;
  p = { ...p, master: { ...master } };
  checkAborted(ctx.signal);
  try {
    m = await measure();
    for (let i = 0; i < 2; i++) { // v17 : 2 itérations suffisent (delta×0,85), le trim livraison revérifie
      const delta = aim - m.loud.lufs;
      if (Math.abs(delta) < 0.4 || (delta > 0 && master.drive >= maxDrive)) break;
      master.drive = Math.round(Math.max(-20, Math.min(maxDrive, master.drive + delta * 0.85)) * 10) / 10;
      p = { ...p, master: { ...master } };
      checkAborted(ctx.signal);
      m = await measure();
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    lines.push('Re-mesure drive impossible (moteur audio, relance incluse) : drive calculé conservé, livraison non revérifiée.');
    return {
      project: { ...p, master: { ...master } }, lines,
      lufs: m.loud.lufs, target: Math.round((aim + songOffset) * 10) / 10,
    };
  }
  // v13 plafond adaptatif mesuré : le true-peak des patterns est
  // vérifié à 44,1 kHz (les mesures loudness ci-dessus tournent à
  // 22,05 kHz, où l'inter-échantillon HF est invisible). v16 : la
  // même mesure reps au master final sert aussi à la passe
  // post-drive (boue générée par saturation/limiteur, invisible
  // pré-drive — reculs v15 amapiano/boom bap/maqâm). Boucle bornée
  // 2 passes : correction post-drive, tenue du loudness visé par
  // re-trim du drive (cap budget +0,5 dB, dit dans le journal),
  // re-mesure. Le plafond adaptatif s'applique sur le TP mesuré
  // avant la boucle puis revérifié après si elle a bougé.
  // v18 : tout le bloc livraison dégrade en douceur si un rendu de
  // fenêtre échoue deux fois (panic moteur) — master courant gardé.
  try {
    checkAborted(ctx.signal);
    // v17 coût : les measure() hook intermédiaires (m écrasé sans
    // être lu entre corrections) sont supprimés ; une seule mesure
    // finale si le master a bougé après la boucle drive. Décisions
    // identiques, rendus en moins (génération plus rapide).
    let mDirty = false;
    // v17 coût : la mesure livraison (arrangements distincts, mode
    // song réel) sert aussi au plafond adaptatif — l'ancienne
    // mesure reps patterns dédiée au TP (jusqu'à 9 rendus 44,1 kHz)
    // est supprimée ; marge brightCap + garde TP finale couvrent
    // le transitoire hors fenêtres (dnb audit).
    let reps = await measureDelivery(44100, undefined, true);
    const adj = adaptiveCeiling(reps.tp, master.ceiling, master.drive, reps.bright, blueprint ? undefined : genre.id);
    if (adj.delta > 0) {
      lines.push(`True-peak fenêtres mesuré ${reps.tp.toFixed(2)} dBTP à 44,1 kHz (cible ≤-1) → plafond adaptatif ${master.ceiling.toFixed(1)} → ${adj.ceiling.toFixed(1)} dBFS, drive ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} → ${adj.drive >= 0 ? '+' : ''}${adj.drive.toFixed(1)} dB (loudness tenu, seules les crêtes inter-échantillons reculent).`);
      master.ceiling = adj.ceiling;
      master.drive = adj.drive;
      p = { ...p, master: { ...master } };
      mDirty = true;
    } else {
      lines.push(`True-peak fenêtres mesuré ${reps.tp.toFixed(2)} dBTP à 44,1 kHz (cible ≤-1) : plafond ${master.ceiling.toFixed(1)} dBFS tenu sans adaptation.`);
    }
    let postMoved = false;
    // Plafond adaptatif fort : la mesure livraison pré-adaptation
    // ne décrit plus le master, on re-mesure (rare). Sinon elle
    // sert de première mesure post-drive (v17 coût).
    if (adj.delta > 1) reps = await measureDelivery(44100, undefined, true);
    const deliveryAim = deliveryLufsAim(target);
    // retourne le delta drive appliqué (0 = aucun trim).
    // tpCap (trim final v20) : la poussée ne doit pas ramener la
    // crête vraie estimée au-dessus de -1,2 dBTP — le plafond
    // adaptatif vient de la reculer, le loudness ne la rachète pas.
    const trimLoudness = async (from: typeof reps, threshold: number, tpCap = false): Promise<number> => {
      const delta = deliveryAim - from.lufs;
      if (Math.abs(delta) < threshold || (delta > 0 && from.tp - from.lufs < 8)) return 0;
      const cap = tpCap && delta > 0
        ? Math.min(deliveryTrimCap(maxDrive, master.drive, from.tp - from.lufs),
          master.drive + Math.max(0, -1.2 - from.tp))
        : deliveryTrimCap(maxDrive, master.drive, from.tp - from.lufs);
      const next = nextDeliveryDrive(master.drive, delta, cap);
      if (next === master.drive) return 0;
      const driveDelta = Math.round((next - master.drive) * 10) / 10;
      lines.push(`Loudness livraison fenêtres ${from.lufs.toFixed(1)} LUFS${from.lufsEstimated ? ' estimé' : ''} pour ${deliveryAim.toFixed(1)} visés (fourchette -12,03/-11,87, cible genre ${target.toFixed(1)}) → drive ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} → ${next >= 0 ? '+' : ''}${next.toFixed(1)} dB (cap selon crest fenêtres).`);
      master.drive = next;
      p = { ...p, master: { ...master } };
      mDirty = true;
      return driveDelta;
    };
    const mudAim = postDriveMudTargets(blueprint?.id ?? false, genre.id)?.aim ?? 1;
    for (let post = 0; post < 5; post++) {
      // v18 : 3e passe seulement en écart sévère persistant (boom
      // bap boue 33,8 % / image 0,009, maqâm boue 19,1 % pour 17
      // visés après 2 passes v17) — coût fenêtres seulement là.
      // v21 (inf17) : 4e passe en écart très sévère persistant
      // (boom bap v20 boue fenêtres 27,3 % pour 21 visés après
      // 3 passes, eqLowMid au plancher mais eqLow sample/snare,
      // reverb et eqMid encore en mouvement ; dnb corps fenêtres
      // 48,6 % / boue 23,3 pour 19 visés) — les leviers canal
      // continuent au lieu d'arrêter la boucle sur un écart connu.
      // v22 : 4e passe dès boue > visée+3 pts (boom bap v21
      // fenêtres ~24 % pour 21 visés : la porte +4 fermait la
      // boucle avec eqLow sample à -4,5, loin de son plancher).
      // v23 : portes visée+1 / +0,5 pt (voir postDrivePassAllowed
      // — boom bap v22 boue 22,4 % visée 21, leviers non épuisés).
      if (!postDrivePassAllowed(post, reps.shares, mudAim, genre.id === 'boombap' && !blueprint)) break;
      lines.push(`Mesure post-drive (fenêtres morceau au master final) : boue 120-500 ${(reps.shares.lowMid * 100).toFixed(1)} %, médium 500-2k ${(reps.shares.mid * 100).toFixed(1)} %, présence ${(reps.shares.presence * 100).toFixed(1)} %, air ${(reps.shares.air * 100).toFixed(2)} %, corps ${(reps.shares.low * 100).toFixed(1)} %, sub ${(reps.shares.sub * 100).toFixed(1)} %, side/mid ${reps.shares.sideMid.toFixed(3)}, LUFS fenêtres ${reps.lufs.toFixed(1)}${reps.lufsEstimated ? ' estimé' : ''}.`);
      const g = postDriveGuardrail(p, genre, reps.shares, {
        blueprint: blueprint?.id ?? false, lockedOf,
      });
      if (!g.moved) {
        const dd = await trimLoudness(reps, 0.45);
        if (dd !== 0) {
          postMoved = true;
          // v24 : LUFS estimé après trim drive (voir
          // estimateAfterDriveTrim), pas de re-rendu des fenêtres.
          reps = estimateAfterDriveTrim(reps, dd, master.ceiling);
          continue;
        }
        lines.push('Profil livraison post-drive dans les cibles : aucune correction.');
        break;
      }
      postMoved = true;
      p = g.project;
      Object.assign(master, p.master);
      mDirty = true;
      lines.push(...g.lines);
      checkAborted(ctx.signal);
      const repsNow = await measureDelivery(44100, undefined, true);
      // v17 : sans trim, repsNow EST la mesure de la passe
      // suivante — pas de re-rendu des mêmes fenêtres.
      const dd = await trimLoudness(repsNow, 0.35);
      // v24 : estimation après trim drive, fenêtres non re-rendues.
      reps = dd !== 0 ? estimateAfterDriveTrim(repsNow, dd, master.ceiling) : repsNow;
    }
    // v20 (inf16) ordre final : plafond adaptatif/brillant/garde
    // TP D'ABORD, trim loudness ENSUITE. Avant, le trim final
    // atterrissait sur la visée puis le plafond adaptatif
    // remontait le drive en compensation (+1,3 dB ukg, +0,4
    // reggaeton/dnb v19) sans re-vérification : morceaux livrés
    // +0,5..0,6 LU au-dessus de la visée, première cause de
    // l'écart 1,5 LU hors jerseyclub. Diagnostic : fenêtres
    // froides vs pré-roll 32 pas identiques (±0,02 LU ukg), ce
    // n'est pas l'état FX. Si le plafond a bougé, loudness
    // re-mesuré (22050, parts reprises) et trim plafonné par la
    // crête vraie estimée (tpAfterCeilingDrop).
    const ceilingBefore = master.ceiling;
    if (postMoved) {
      lines.push(`Après passe(s) post-drive : boue fenêtres ${(reps.shares.lowMid * 100).toFixed(1)} %, médium ${(reps.shares.mid * 100).toFixed(1)} %, true-peak fenêtres ${reps.tp.toFixed(2)} dBTP.`);
      const adj2 = adaptiveCeiling(reps.tp, master.ceiling, master.drive, reps.bright, blueprint ? undefined : genre.id);
      if (adj2.delta > 0) {
        lines.push(`True-peak post-drive ${reps.tp.toFixed(2)} dBTP → plafond adaptatif ${master.ceiling.toFixed(1)} → ${adj2.ceiling.toFixed(1)} dBFS, drive ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} → ${adj2.drive >= 0 ? '+' : ''}${adj2.drive.toFixed(1)} dB.`);
        master.ceiling = adj2.ceiling;
        master.drive = adj2.drive;
        p = { ...p, master: { ...master } };
        mDirty = true;
      }
    }
    const brightCap = brightCeilingCap({ presence: reps.bright, air: 0 });
    if (brightCap < 0 && master.ceiling > brightCap) {
      lines.push(`Matière brillante (présence+air fenêtres/sonde ${(reps.bright * 100).toFixed(1)} %) → plafond ${master.ceiling.toFixed(1)} → ${brightCap.toFixed(1)} dBFS (marge true-peak inter-échantillon HF).`);
      master.ceiling = brightCap;
      p = { ...p, master: { ...master } };
      mDirty = true;
    }
    // v17 garde true-peak finale, v20 sur l'estimation APRÈS
    // baisse du plafond (avant : reps.tp pré-adaptation relu tel
    // quel, plafond redescendu de tout l'excès — ukg -5,5 -> -6,2
    // alors que le TP réel fenêtres était déjà -5,4).
    let tpEst = tpAfterCeilingDrop(reps.tp, ceilingBefore - master.ceiling);
    if (tpEst > -1.2) {
      const drop = Math.round((tpEst + 1.2) * 10) / 10;
      lines.push(`True-peak fenêtres estimé ${tpEst.toFixed(2)} dBTP encore au-dessus de -1,2 → plafond ${master.ceiling.toFixed(1)} → ${(master.ceiling - drop).toFixed(1)} dBFS sans compensation drive.`);
      master.ceiling = Math.round((master.ceiling - drop) * 10) / 10;
      p = { ...p, master: { ...master } };
      mDirty = true;
      tpEst = tpAfterCeilingDrop(reps.tp, ceilingBefore - master.ceiling);
    }
    if (master.ceiling !== ceilingBefore) {
      checkAborted(ctx.signal);
      reps = await measureDelivery(22050, { shares: reps.shares, tp: tpEst });
      lines.push(`Après plafond adaptatif : LUFS fenêtres ${reps.lufs.toFixed(1)} (visée ${deliveryAim.toFixed(1)}), true-peak estimé ${tpEst.toFixed(2)} dBTP — trim final sur cette mesure.`);
    }
    // Trim final vérifié (v17, seuil v20 0,15 : lofi v19 arrêté à
    // -12,6 fenêtres pour -12,4 visés, écart 0,2 sous l'ancien
    // seuil 0,3, morceau -12,5 pendant qu'ukg dépassait en haut).
    // v21 (inf17) : seconde itération bornée, seuil 0,1 — le
    // facteur 0,85 de nextDeliveryDrive sous-atterrit (reggaeton
    // v20 fenêtres -11,8 → -11,6 visés, dnb -11,6 → -11,8 pour
    // -12,0) et le résidu mesuré n'était jamais corrigé ; ukg
    // arrêté à -11,7 pour -11,6 (delta 0,1 sous le seuil 0,15)
    // livré -11,2 morceau. v24 : le résidu de la 2e itération est
    // estimé (pente 0,85), plus re-mesuré — voir
    // estimateAfterDriveTrim.
    for (let trim = 0; trim < 2; trim++) {
      const finalDd = await trimLoudness(reps, trim === 0 ? 0.12 : 0.1, true);
      if (finalDd === 0) break;
      postMoved = true;
      // v24 : LUFS estimé (pente 0,85) au lieu de re-rendre les
      // fenêtres à 22,05 kHz ; la vérification morceau complet
      // ci-dessous mesure le niveau livré et le trim
      // post-limiteur atterrit exact, estimation ou non.
      reps = estimateAfterDriveTrim(reps, finalDd, master.ceiling);
      lines.push(`Après trim final : LUFS fenêtres estimé ${reps.lufs.toFixed(1)} (visée ${deliveryAim.toFixed(1)}, vérifié au morceau complet), true-peak fenêtres estimé ${reps.tp.toFixed(2)} dBTP.`);
    }
    // v22 vérification morceau complet, v23 trim post-limiteur
    // (voir songTrimDb) : un rendu song entier, loudness seul,
    // trim borné sans re-rendu. Borné aux morceaux ≤2048 pas ;
    // échec moteur = master fenêtres gardé.
    // v23 taux 44,1 kHz (avant 22,05) : jerseyclub variante 3
    // avant inf19 mesuré -11,7 LUFS au rendu morceau 22,05 kHz
    // pour -11,8 visés (aucun trim), livré -11,2 au WAV 44,1 —
    // le rendu demi-taux sous-lit le loudness livré de ~0,5 LU
    // (voix/filtres/saturation rendus à Nyquist 11 kHz), le trim
    // exact sur mesure biaisée laissait le résidu. Mesurer au
    // taux de livraison supprime le biais à la source ; coût :
    // un rendu morceau 44,1 par autoMaster au lieu de 22,05.
    const spansAll = sectionSpans(p);
    const totalSteps = spansAll.length ? spansAll[spansAll.length - 1].end : 0;
    if (totalSteps > 0 && totalSteps <= 2048 && ctx.render) {
      try {
        checkAborted(ctx.signal);
        const songAudio = await renderWithRetry(() => ctx.render!(p, {
          mode: 'song', sampleRate: 44100, tail: 0.5,
          fromStep: 0, toStep: totalSteps, warm: 'essential',
        }), ctx.signal);
        const songLoud = measureLoudness(songAudio, { shortTerm: false, truePeak: true });
        const songLufs = songLoud.lufs;
        // v23 : trim post-limiteur exact (voir songTrimDb) au lieu
        // du recul de drive compensé par la limitation (ukg v22).
        // v26 : cap TP sur la crête vraie MESURÉE du morceau
        // rendu (soleá : estimation fenêtres -1,59 contre réel
        // -3,08, trim étranglé, LUFS livré -13,21).
        const trimDb = songTrimDb(songLufs, deliveryAim, songLoud.truePeakDb);
        if (trimDb !== 0) {
          lines.push(`LUFS morceau complet mesuré ${songLufs.toFixed(1)} pour ${deliveryAim.toFixed(1)} visés (fenêtres ${reps.lufs.toFixed(1)} : biais estimateur corrigé sur le morceau entier) → trim post-limiteur ${trimDb >= 0 ? '+' : ''}${trimDb.toFixed(2)} dB (linéaire, punch inchangé), borné.`);
          master.trimDb = trimDb;
          p = { ...p, master: { ...master } };
          mDirty = true;
        } else {
          lines.push(`LUFS morceau complet mesuré ${songLufs.toFixed(1)} pour ${deliveryAim.toFixed(1)} visés : dans la tolérance, aucun trim.`);
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        lines.push('Vérification LUFS morceau complet impossible (moteur audio) : trim fenêtres conservé.');
      }
    }
    if (mDirty) {
      checkAborted(ctx.signal);
      m = await measure();
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    lines.push('Mesure livraison impossible (moteur audio, relance incluse) : master courant conservé, profil non revérifié.');
    p = { ...p, master: { ...master } };
  }
  m = finalizeHook(m);
  const psr = m.loud.truePeakDb - m.loud.shortTermMax;
  if (aim + songOffset < target - 0.4) lines.push(`Je m’arrête à ${(aim + songOffset).toFixed(1)} LUFS morceau estimé au lieu de ${target.toFixed(1)} : plus fort, le limiteur écraserait le punch (${budget} dB de réduction au plus en mode ${GOAL_FR[goal]}).`);
  lines.push(
    `Après : ${m.loud.lufs.toFixed(1)} LUFS (cible ${target.toFixed(1)}), crête ${m.loud.truePeakDb.toFixed(1)} dBTP, punch (crête / 3 s les plus forts) ${psr.toFixed(1)} dB, largeur ${(m.stereo!.width * 100).toFixed(1)} %, gain dans le limiteur ${master.drive >= 0 ? '+' : ''}${master.drive.toFixed(1)} dB.`,
  );
  return { project: { ...p, master: { ...master } }, lines, lufs: m.loud.lufs, target: Math.round((aim + songOffset) * 10) / 10 };
}

/**
 * Plafond adaptatif v13 (pur, testé) : depuis le true-peak mesuré
 * des patterns à 44,1 kHz, descend le plafond de l'excès au-dessus
 * de -1,8 dBTP et remonte le drive de 70 % de la
 * baisse. Cap 1,5 dB : au-delà, c'est le contenu HF qu'il faut
 * traiter (garde passe-bas du graphe), pas écraser le master.
 * v14 (harnais réparé, mesures morceau enfin valables partout) :
 * maqâm patterns -1,32 -> morceau -0,78 dBTP, la sous-lecture
 * patterns->morceau dépasse la marge v13 ; visée -2,6 dBTP
 * patterns, cap 2,6 dB, compensation drive 50 % (à 70 %, le
 * drive regonflait les crêtes HF que le plafond venait de
 * reculer : maqâm TP -0,15 au premier essai v14).
 * Marge -1,8 mesurée : le détecteur patterns sous-lit le morceau
 * (bulerías patterns -1,41 -> morceau -0,76, raga -1,10 -> -0,92,
 * afro -1,29 -> -1,15 ; le 4x sous-lit en plus jusqu'à ~0,55 dB
 * au pire cas BS.1770). TP déjà ≤-1,8 : aucun mouvement.
 */
/**
 * Marge plafond matière brillante (v16 it3, audit dnb v4) :
 * présence+air fenêtres >8 % -> plafond échantillon ≤-4,5 dBFS,
 * car le true-peak morceau dépassait de +3,4 dB le plafond
 * échantillon (-3,0 -> TP +0,42) sur un transitoire HF hors
 * fenêtres de mesure. Exporté (tests).
 */
export function brightCeilingCap(shares: { presence: number; air: number }): number {
  return shares.presence + shares.air > 0.08 ? -4.5 : 0;
}

/**
 * True-peak estimé après baisse du plafond échantillon (v20) :
 * le limiteur cape la crête échantillon au plafond, mais la marge
 * inter-échantillon regagne une partie de la baisse quand le drive
 * compense — on ne crédite que la moitié de la baisse. Mesuré
 * ukg v19 : plafond -3,0 -> -6,2, TP fenêtres -0,53 -> -5,4 max
 * (morceau -4,3) ; l'estimation -2,1 reste conservatrice.
 * Exporté (tests).
 */
export function tpAfterCeilingDrop(tpDb: number, dropDb: number): number {
  return tpDb - Math.max(0, dropDb) * 0.5;
}

export function adaptiveCeiling(
  tpDb: number, ceiling: number, drive: number, brightShare?: number,
  genreId?: string,
): { ceiling: number; drive: number; delta: number } {
  // v26 (inf22) : marge fenêtres→morceau selon la matière
  // brillante mesurée (présence+air fenêtres/sonde). Lofi v25 :
  // bright ~3,7 %, plafond -3,2, TP morceau -1,9 à LUFS égal
  // (v23 : plafond -3,1, TP -1,7) — la visée fenêtres -3,0
  // calibre la sous-lecture des univers brillants (ukg/dnb
  // bright 8-11 %, transitoire HF hors fenêtres). Bright
  // <5 % : visée fenêtres -2,7 (0,3 dB de marge rendue, la
  // garde TP finale -1,2 et le cap trim restent) ; sinon
  // -3,0 inchangé. Jerseyclub (bright ~2,5 %, TP morceau
  // -3,4) est l'autre variante concernée, dans le sens sûr.
  // v27 (inf23) : lofi v26 TP morceau -2,9 (objectif -1,7 de
  // v23, plafond livré -2,8) malgré la visée bright -2,7 : la
  // matière brillante fenêtres/sonde du lofi v26 vaut ~5,0 %
  // (présence 4,1 + air 0,93 à la 1re mesure post-drive), juste
  // au-dessus du seuil 5 % — la visée -3,0 des univers brillants
  // s'appliquait encore. Lofi/jerseyclub (highCut ~9 kHz,
  // matière HF pauvre par genre, TP morceau v25/v26 -2,9/-3,4
  // sous les fenêtres) : visée fenêtres -2,1 dédiée famille,
  // garde TP finale -1,2 et cap trim inchangés. Autres genres :
  // règle bright v26 inchangée.
  const aimTp = genreId === 'lofi' || genreId === 'jerseyclub' ? -2.1
    : brightShare !== undefined && brightShare < 0.05 ? -2.7 : -3.0;
  if (!Number.isFinite(tpDb) || tpDb <= aimTp) return { ceiling, drive, delta: 0 };
  const delta = Math.round(Math.min(3.0, tpDb - aimTp) * 10) / 10;
  if (delta <= 0) return { ceiling, drive, delta: 0 };
  return {
    ceiling: Math.round((ceiling - delta) * 10) / 10,
    drive: Math.round((drive + delta * 0.5) * 10) / 10,
    delta,
  };
}

/** dB the limiter may take off the peaks, per loudness goal. */
const LIMITER_BUDGET: Record<LoudnessGoal, number> = { streaming: 2, balanced: 4.5, loud: 7 };

/**
 * Budget limiteur par blueprint (v9, mesuré v8) : afro/amapiano
 * visaient -12 LUFS mais s'arrêtaient à -16,2/-18,2 (RMS WAV
 * -18,8/-20,9, crest 17,4/19,5, punch 14,2/15,9 dB — les
 * transitoires shekere/kick/log drum mangeaient tout le budget
 * de 4,5 dB). Genres club : +2 dB de budget en équilibré, le
 * punch reste ≥~12 dB, loin d'un écrasement. Raga : +1 dB (cible
 * palette relevée en parallèle, crest 17,5). Rap/flamenco et
 * autres blueprints inchangés. Exporté (tests).
 * v10 (mesuré avant edf5bbd) : amapiano encore arrêté à -16,5
 * LUFS pour -12 visés (punch 15,0 dB, crest morceau 18,3),
 * afrobeat RMS -15,6 crest 14,6 — toujours loin d'un écrasement
 * club (crest visé ≥7 palette). +1 dB de budget club, absorbé
 * par le soft-clip pré-limiteur et la release raccourcie du
 * graphe (glue forte), pas par le seul limiteur.
 */
export function limiterBudgetFor(goal: LoudnessGoal, blueprintId?: string, genreId?: string): number {
  const base = LIMITER_BUDGET[goal];
  if (goal !== 'balanced') return base;
  // v15 genres club/soul sans blueprint, mesurés avant : house
  // arrêté à -13,4 LUFS pour -9,5 visés (punch 10,6), dnb -14,1
  // (punch 11,0, crest morceau 15,9), rnb -15,3 pour -10
  // (punch 11,9), lofi -15,4 pour -13 (punch 12,4) — le budget
  // générique 4,5 dB est celui du rap, pas des genres club dont
  // les transitoires kick/hat mangent le budget comme en
  // afro/amapiano (budgets blueprint déjà relevés v9-v12).
  // Club +3,5, soul/boombap/afrotrap +2, lofi +1 (cible -13,
  // caractère doux préservé). Avec blueprint, les budgets
  // blueprint ci-dessous gouvernent, inchangés.
  if (!blueprintId && genreId) {
    if (['house', 'dnb', 'ukg', 'jerseyclub', 'reggaeton'].includes(genreId)) return base + 2.5;
    if (['rnb', 'boombap', 'afrotrap'].includes(genreId)) return base + 2;
    if (genreId === 'lofi') return base + 1;
    if (['trap', 'drill'].includes(genreId)) return base + 1;
  }
  if (blueprintId === 'afrobeat') return base + 4.5;
  // v11 : +1 dB amapiano seul — crédit du soft-clip pré-limiteur
  // (1-2 dB par étage documentés, genou plafond+4,6) que le budget
  // ne comptait pas ; punch mesuré 14,5 dB après queue log/bodyCut
  // kick contre 11,9 afrobeat, crest morceau v10 18,0 : la marge
  // transitoire existe, afrobeat inchangé.
  // Suite v11 : +2 dB (budget 10,5) — base 078c164 arrêtée à
  // -16,5/-15,0 LUFS selon tirage pour -12 visés, punch
  // 15,1/13,6, crest morceau 17,0 ; après sub log + comp
  // transitoires + glue, arrêt encore à -15,1, punch 14,1 :
  // toujours loin de la dynamique club documentée (8-12 LU,
  // PLR 6-11), le RMS soutenu du log (crest 9,2) porte le gain.
  // v12 : +2 dB (budget 12,5). Variance de tirage éliminée à la
  // cause (graines stables piste/pattern, plus les uids aléatoires :
  // drive 7,5/6,8/7,3 mêmes graines avant) — la mesure loudness est
  // enfin honnête : hook ~-15 LUFS pour -12, punch ~13,5, crest
  // morceau ~16,5, PLR club documenté 6-11 dB, cible -10..-13 LUFS
  // / -1 dBTP (mastering.to, clearedtodrop, djlynux, saucemastering).
  // Le gain vient aussi de la glue/comp transitoires, pas du seul
  // budget ; punch mesuré après, plancher ~11 visé.
  // Diag v12 (budget 12,5, glue 0,70, comp +0,34) : hook -13,5
  // LUFS, punch 12,3, crête -0,7 dBTP — encore 1,5 LU sous la
  // cible, PLR ~12,8 pour 6-11 documenté club : +2 dB de budget
  // (14,5), plafond abaissé en parallèle (voir autoMaster) pour
  // l'inter-échantillon, punch plancher ~11 visé et mesuré.
  if (blueprintId === 'amapiano') return base + 10;
  if (blueprintId === 'inde') return base + 1;
  if (blueprintId === 'latin-caraibes') return base + 2.5;
  // v12 flamenco : soleá arrêtée à -19,5 LUFS pour -14 visés
  // (drive -0,6, punch 16,9, crest morceau 20,6 — les palmas/
  // cajón acoustiques mangent le budget générique 4,5) pendant
  // que bulerías atteint sa cible (-14,1, punch 12,1). +2 dB :
  // soleá regagne ~2 LU, punch reste ~15, bulerías inchangée
  // (drive limité par la visée, pas par le budget).
  if (blueprintId === 'flamenco-celtique-balkan') return base + 4.1; // +0,6 compense le plafond -2,0 (true-peak palmas)
  return base;
}
const GOAL_FR: Record<LoudnessGoal, string> = { streaming: 'streaming', balanced: 'équilibré', loud: 'fort' };

function fmtDb(x: number): string {
  return `${x > 0 ? '+' : ''}${x.toFixed(1)} dB`;
}
