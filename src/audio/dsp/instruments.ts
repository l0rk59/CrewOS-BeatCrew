// Modelled instruments. Simple oscillators sound like toys; these models
// follow how the real instruments make sound, and each note is rendered once
// (every three semitones, two strengths) then played back like a sampler:
//   - piano: two or three slightly detuned strings per note, stretched
//     (inharmonic) partials, higher partials dying faster, the hammer's thump,
//     a brighter spectrum when struck harder;
//   - electric piano: a tine and its pickup (FM), with the "bark" of hard hits;
//   - bells, music box, kalimba, marimba: the vibration modes of metal bars,
//     tines and wooden bars, each with its own decay, and the mallet's click;
//   - guitar and harp: a plucked string (Karplus-Strong with a pick position
//     and a fractional delay for exact tuning), a wooden body for the guitar;
//   - and their cousins: nylon and electric guitars, koto, harpsichord (with
//     its 4' string), clavinet, pizzicato strings, Wurlitzer, celesta,
//     vibraphone (with its motor), steel pan.
//
// Vague « réalisme des instruments » (verdict Lorenzo 2026-12-17 : « trop
// faux instruments »). Diagnostic des tells synthétiques corrigés ici :
//   - tous les modes partaient en phase nulle (pile cohérente d'orgue) →
//     phases physiques/seedées par mode ;
//   - décroissance simple exponentielle → double décroissance (prompt +
//     aftersound : couplage table d'harmonie / deux polarisations) ;
//   - crête normalisée identique à toute vélocité et RMS parfois inversé
//     (doux plus fort que fort) → niveau de couche qui suit le jeu ;
//   - même buffer clone à chaque répétition → variation seedée par note
//     (round-robin de modèle : désaccord, point de frappe/pincement,
//     excitation, décroissance), déterministe à graine égale ;
//   - corps = sinus fixes identiques pour toutes les notes → résonateurs
//     modaux pilotés par le signal de la note (commuted body) ;
//   - vélocité = simple brillance globale → temps de contact de
//     l'excitateur (marteau feutre, maillet, médiator) qui filtre les
//     modes aigus quand on joue doux, bruits de jeu proportionnels.
// Sources consultées (aucun code/preset copié) : voir le rapport de vague ;
// notamment CCRMA/J.O. Smith (EKS, waveguide), inharmonicité B et double
// décroissance du piano, modes de barre libre 1 : 2,756 : 5,404 : 8,933,
// modes de cantilever 6,27/17,55 (tine), round-robin anti-mitraillette.

import { Biquad, OnePole } from './filters';
import { Rng } from '../../core/random';
import { clamp } from '../../core/theory';
import type { InstrumentModel } from '../../core/types';

export type { InstrumentModel };

export const MODELS: InstrumentModel[] = [
  'piano', 'epiano', 'wurli', 'bell', 'celesta', 'musicbox', 'kalimba', 'marimba', 'vibraphone', 'steelpan',
  'guitar', 'nylon', 'eguitar', 'harp', 'koto', 'harpsichord', 'clav', 'pizzicato',
  'oud', 'qanun', 'sitar', 'tanpura', 'kora', 'ngoni', 'guzheng',
  'balafon', 'mbira', 'saron', 'gender', 'gong', 'handpan',
  'xylophone', 'glockenspiel', 'tubular',
];

/** Notes are rendered at this rate; the audio context resamples them. */
export const MODEL_SR = 44100;

/** Rendered roots, every three semitones: playback never shifts a note by more than 1.5 semitones. */
export function modelRoot(pitch: number): number {
  return Math.round(pitch / 3) * 3;
}

/**
 * Brillance continue selon la vélocité (anti-cartoon : avant, deux couches
 * seulement, le timbre sautait d'un coup à vel 0,62 comme un jouet).
 * Quantifiée en 4 pas pour le cache de rendus : 0 = doux/sombre,
 * 1 = fort/brillant, interpolée dans chaque modèle.
 */
export function modelLayer(vel: number): number {
  const b = Math.max(0, Math.min(1, (vel - 0.3) / 0.65));
  return Math.round(b * 3) / 3;
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Articulations de base du rendu par note (optionnelles, rétrocompatibles). */
export type ModelArticulation = 'normal' | 'staccato' | 'mute' | 'accent' | 'legato';

export interface RenderModelOptions {
  /**
   * Graine de variation par note (round-robin de modèle) : deux notes
   * identiques avec des graines différentes ne sont pas des clones
   * (micro-désaccord, point de frappe/pincement, bruit d'excitation,
   * phases, décroissance ± quelques %), mais la même graine rend
   * exactement le même buffer (A/B et projets reproductibles).
   * Sans graine : variation par défaut dérivée du modèle/de la note.
   */
  seed?: number;
  /**
   * Index de prise 0,1,2… dans le pool round-robin. Avec seed :
   * seed est la graine de BASE commune au pool, la graine de prise
   * est modelVariantSeed(seed, variant) et le geste est stratifié
   * par prise (lot inst10, voir gesture). Sans seed : base dérivée
   * du modèle/de la note, même stratification.
   */
  variant?: number;
  /** taille du pool round-robin (grille stratifiée du geste) */
  pool?: number;
  articulation?: ModelArticulation;
}

/** Graine stable pour la n-ième répétition d'une note (anti-mitraillette). */
export function modelVariantSeed(base: number, repeat: number): number {
  let h = (Math.floor(base) ^ Math.imul(Math.floor(repeat) + 1, 2654435761)) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  return h >>> 0;
}

/** Micro-variations d'exécution dérivées d'une graine (bornées, musicales). */
interface Variation {
  seed: number;
  /** index de prise dans le pool round-robin (lot inst10) + graine de
   * base commune au pool : permet le geste stratifié (voir gesture) */
  take?: number;
  baseSeed?: number;
  /** taille du pool round-robin (grille stratifiée, lot inst10) */
  pool?: number;
  detuneCents: number; // ±2,5 cents : jamais faux, jamais clone
  brightMul: number; // 0,92..1,08
  decayMul: number; // 0,94..1,06
  strikeJitter: number; // ±0,012 sur le point de frappe/pincement (fraction)
  noiseMul: number; // 0,75..1,25 bruits de jeu
  bodyMul: number; // 0,85..1,15 résonances de corps
  phaseSeed: number;
}

function variation(seed: number, take?: number, baseSeed?: number, pool?: number, kind = ''): Variation {
  const rng = new Rng(seed);
  // lot inst13 (inf17) : mbira/xylophone/pizzicato seuls — leurs
  // pires paires douces restaient à 0,77-0,83 après inst12, presque
  // toujours adjacentes/enroulées (0-7, 6-7, 1-2, 2-3) : les dims
  // en pas de 1 (phase fondamentale, polMix, polCents) avancent
  // ensemble d'1/8 entre adjacentes, et les tirages libres
  // (bright/noise/body/strike) pouvaient recoller la paire. Pour ces
  // trois familles, ces quatre tirages sont élargis en libre et
  // désaccord/décroissance élargis en pool ; stratifiés (pas de 3
  // ou 1), mesuré grille large, ils recollaient l'enchaînée RR ou
  // les adjacentes (écart 1/8 dans un sens ou l'autre, RR moyen
  // pizzicato +0,25) — le libre élargi sépare en espérance toutes
  // les paires. Toutes les autres familles sont bit-identiques.
  const softTarget = kind === 'mbira' || kind === 'xylophone' || kind === 'pizzicato';
  // lot inst16 (inf20) : audit des 34 familles, les plus clones en
  // enchaînée RR sont les pools de 4 longs (piano moyRR 0,67,
  // tanpura 0,60, oud 0,58, kora/gender 0,56, sitar 0,55) + epiano
  // (crest fort 20,4, centroïde plat). Même cause que les douces
  // inst13 : tirages libres trop serrés qui recollent les paires.
  // Élargis en libre pour ces sept familles, autres bit-identiques.
  // epiano exclu après mesure : geste/variation élargis = crest
  // fort 17,2→21,2 et moyRR 0,36→0,45 (promptMul**1,6 tue le corps)
  // lot inst17 (inf21) : restants de l'audit inst16 — vibraphone
  // 0,48, guitar/nylon 0,45, handpan 0,44 de moyRR, pools de 4
  // longs comme les cibles inst16 : même élargissement libre.
  // Epiano toujours exclu (crest, voir epiano()).
  const wideTarget = softTarget || kind === 'piano'
    || kind === 'gender' || kind === 'oud' || kind === 'sitar'
    || kind === 'tanpura' || kind === 'kora'
    || kind === 'vibraphone' || kind === 'guitar' || kind === 'nylon'
    || kind === 'handpan'
    // lot inst18 (inf22) : wurli/harp/clav/bell, suivants de l'audit
    // inst16 (moyRR 0,42-0,43, pire paire clav 0,79 à 84/0,3)
    || kind === 'wurli' || kind === 'harp' || kind === 'clav'
    || kind === 'bell';
  // pré-tirages dans l'ordre historique ; en pool, désaccord et
  // décroissance sont stratifiés (lot inst10 : la phase du
  // fondamental seule ne décorrèle pas la pire paire d'un pool de 8
  // — écart minimal ~0,7 rad, cos ≈ 0,78 — le désaccord fait
  // dériver la phase sur la durée de la note et la décroissance
  // change la forme d'enveloppe, deux dimensions orthogonales)
  const detuneRaw = rng.float(-3.5, 3.5);
  const brightMul = rng.float(0.88, 1.12);
  const decayRaw = rng.float(0.9, 1.1);
  const strikeJitter = rng.float(-0.012, 0.012);
  const noiseMul = rng.float(0.75, 1.25);
  const bodyMul = rng.float(0.85, 1.15);
  const phaseSeed = Math.floor(rng.float(0, 1e9));
  // stratification seulement en vrai pool (taille connue) : une
  // variante libre garde le geste historique (lot inst10, mesuré :
  // stratifier sans pool inversait la couche gender MIDI 48)
  const strat = take !== undefined && baseSeed !== undefined && pool !== undefined;
  // lot inst11 : jitter ±0,02 en u (avant ±0,05) — à ±0,05 deux
  // prises adjacentes en grille (écart 1/8) pouvaient se rejoindre
  // en désaccord/décroissance et reformer la paire clone mesurée
  const uDetune = strat
    ? stratifiedU(baseSeed!, 'variation', kind === 'mbira' ? 3 : 5, take!, pool, ((detuneRaw + 3.5) / 7 - 0.5) * 0.04) // lot inst14 : désaccord mbira en pas de 1 (pires paires -0,08..-0,18 mesurées grille large ; xylo/pizz en pas de 1 dégradaient pire ou RR, rejetés)
    : null;
  const uDecay = strat
    ? stratifiedU(baseSeed!, 'variation', 6, take!, pool, ((decayRaw - 0.9) / 0.2 - 0.5) * 0.04)
    : null;
  // lot inst13 : tirages libres élargis (pool, familles ciblées)
  const uSoft = (raw01: number): number | null =>
    strat && wideTarget ? raw01 : null;
  const uBright = uSoft((brightMul - 0.88) / 0.24);
  const uStrikeJ = uSoft((strikeJitter + 0.012) / 0.024);
  const uNoise = uSoft((noiseMul - 0.75) / 0.5);
  const uBody = uSoft((bodyMul - 0.85) / 0.3);
  return {
    seed,
    take,
    baseSeed,
    pool,
    // lot inst3 : fourchettes élargies — à ±2,5 cents/±6 % les
    // répétitions modales restaient corrélées 0,87–0,96 (clones
    // perceptifs) ; un vrai jeu varie plus, sans jamais sonner faux
    // lot inst13 : ±6,5 cents pour les trois familles douces (la
    // dérive de phase sur la durée du corps décorrèle la paire
    // adjacente, toujours sous le seuil de fausseté perçue)
    detuneCents: uDetune === null ? detuneRaw : (uDetune * 2 - 1) * (kind === 'mbira' ? 9.5 : kind === 'xylophone' ? 10 : softTarget ? 11 : kind === 'gender' || kind === 'bell' ? 6 : kind === 'wurli' || kind === 'handpan' ? 7 : wideTarget ? 8.5 : 5), // lot inst19 : gender/bell ±6, wurli/handpan ±7 (avant ±10-11, justesse) ; lot inst16 : ±8,5 autres ciblées
    brightMul: uBright === null ? brightMul : 0.84 + uBright * 0.32, // lot inst14 (couche xylo élargie essayée lot inst15 : RR en hausse, rejetée)
    // lot inst13 : décroissance 0,80-1,20 pour les ciblées (main/
    // maillet/doigt qui étouffe plus ou moins), 0,86-1,14 ailleurs
    decayMul: uDecay === null ? decayRaw
      : kind === 'mbira' ? 0.76 + uDecay * 0.48 : softTarget ? 0.70 + uDecay * 0.60 : kind === 'gender' || kind === 'handpan' || kind === 'wurli' || kind === 'bell' ? 0.64 + uDecay * 0.72 // lot inst19
      : wideTarget ? 0.74 + uDecay * 0.52 : 0.86 + uDecay * 0.28, // lot inst16 : 0,74-1,26 ciblées ; lot inst15 : 0,70-1,30 xylo/pizz
    strikeJitter: uStrikeJ === null ? strikeJitter : (uStrikeJ * 2 - 1) * ((kind === 'gender' || kind === 'handpan' || kind === 'wurli' || kind === 'bell') ? 0.026 : 0.019), // lot inst14
    noiseMul: uNoise === null ? noiseMul : (kind === 'gender' || kind === 'handpan' || kind === 'wurli' || kind === 'bell') ? 0.45 + uNoise * 1.15 : 0.58 + uNoise * 0.84, // lot inst14
    bodyMul: uBody === null ? bodyMul : (kind === 'gender' || kind === 'handpan' || kind === 'wurli' || kind === 'bell') ? 0.55 + uBody * 0.9 : 0.68 + uBody * 0.64, // lot inst14
    phaseSeed,
  };
}

interface Mode {
  /** frequency in Hz */
  f: number;
  /** amplitude */
  a: number;
  /** seconds to fall by 60 dB (composante rapide / prompt) */
  t60: number;
  /** double décroissance : t60 de la composante lente (aftersound) */
  t60Slow?: number;
  /** part 0..1 de l'amplitude portée par la composante lente */
  slowMix?: number;
  /** phase de départ (rad) ; défaut : étalée par hash de la fréquence */
  phase?: number;
}

/** Phase déterministe étalée : casse la pile cohérente « orgue » des modes. */
function modePhase(f: number, phaseSeed: number): number {
  let h = (Math.round(f * 16) ^ phaseSeed) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  return ((h >>> 0) / 4294967295 - 0.5) * 1.7; // ±0,85 rad
}

/**
 * Variation de frappe par mode (lot inst3) : deux répétitions seedées
 * des familles modales/lames restaient corrélées à 0,87–0,96 (epiano
 * 0,956) — le point de frappe ne changeait que la phase. Un vrai
 * maillet qui tombe 2 mm à côté rééquilibre les modes : amplitude
 * ±22 % et t60 ±8 % par mode, seedés, fondamental presque stable
 * (la hauteur et le niveau perçus ne bougent pas).
 */
function modeJitter(seed: number, ratio: number): { amp: number; t60: number } {
  let h = (seed ^ Math.imul(Math.round(ratio * 64) + 1, 2654435761)) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  const u = (h >>> 0) / 4294967295 - 0.5;
  let h2 = (h ^ 0x9e3779b9) >>> 0;
  h2 ^= h2 >> 13; h2 = Math.imul(h2, 1274126177); h2 ^= h2 >> 16;
  const u2 = (h2 >>> 0) / 4294967295 - 0.5;
  const depth = ratio > 1.4 ? 0.8 : 0.5;
  return { amp: 1 + u * depth, t60: 1 + u2 * 0.16 };
}

/** Adds decaying sine modes (recursive oscillators: no sin() per sample). */
function addModes(out: Float32Array, sr: number, modes: Mode[], phaseSeed = 0): void {
  for (const m of modes) {
    if (m.f <= 0 || m.f >= sr * 0.45 || m.a <= 0) continue;
    const w = (2 * Math.PI * m.f) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const ph = m.phase ?? modePhase(m.f, phaseSeed);
    let c = Math.cos(ph);
    let s = Math.sin(ph);
    const slowMix = clamp(m.slowMix ?? 0, 0, 0.9);
    let ampFast = m.a * (1 - slowMix);
    let ampSlow = m.a * slowMix;
    const kFast = Math.exp(Math.log(0.001) / Math.max(1, m.t60 * sr));
    const tSlow = Math.max(m.t60, m.t60Slow ?? m.t60);
    const kSlow = Math.exp(Math.log(0.001) / Math.max(1, tSlow * sr));
    // coût rendu (lot inst2) : un mode dont l'amplitude totale est tombée
    // sous 2·10⁻⁵ (≈ -94 dBFS, sous le plancher de quantification 16 bits
    // du mix) ne coûte plus d'échantillons. Avant, la queue lente du piano
    // (t60Slow jusqu'à 2,1× t60) tournait sur toute la durée du buffer
    // même à -100 dB. Le seuil est absolu : aucun changement audible,
    // la normalisation finale borne la crête à ≤ 0,92.
    const FLOOR = 2e-5;
    if (ampFast + ampSlow <= FLOOR) continue;
    // instant où chaque composante passe sous le plancher (décroissance
    // exponentielle : t = t60 · log10(amp/FLOOR) / 3)
    const tAudible = Math.max(
      ampFast > FLOOR ? m.t60 * Math.log10(ampFast / FLOOR) / 3 : 0,
      ampSlow > FLOOR ? tSlow * Math.log10(ampSlow / FLOOR) / 3 : 0,
    );
    const n = Math.min(out.length, Math.ceil(Math.min(tSlow * 1.05, tAudible + 0.02) * sr));
    if (ampSlow <= FLOOR) {
      // chemin rapide (lot inst4) : la plupart des modes n'ont pas de
      // composante lente — une décroissance de moins par échantillon,
      // résultat identique à l'arrondi près
      let amp = ampFast;
      for (let i = 0; i < n; i++) {
        out[i] += amp * s;
        const nc = c * cw - s * sw;
        s = s * cw + c * sw;
        c = nc;
        amp *= kFast;
      }
    } else {
      for (let i = 0; i < n; i++) {
        out[i] += (ampFast + ampSlow) * s;
        const nc = c * cw - s * sw;
        s = s * cw + c * sw;
        c = nc;
        ampFast *= kFast;
        ampSlow *= kSlow;
      }
    }
  }
}

/**
 * Filtre de contact de l'excitateur : un marteau/maillet/médiator doux
 * reste en contact plus longtemps et n'excite presque pas les modes dont
 * la période est plus courte que le contact. fc monte avec la vélocité.
 */
function contactGain(f: number, fc: number): number {
  const x = f / Math.max(200, fc);
  return 1 / Math.sqrt(1 + x * x * x * x);
}

/**
 * Corps résonant piloté par la note (modal body commuté) : banque de
 * résonateurs deux-pôles nourris par le signal déjà rendu, ajoutée en
 * parallèle. Le corps sonne donc avec l'énergie et la décroissance de la
 * note, au lieu de sinus fixes identiques pour toutes les hauteurs.
 */
function addResonantBody(
  out: Float32Array, sr: number,
  modes: Array<{ f: number; q: number; gain: number }>,
): void {
  if (!modes.length) return;
  // coût rendu : le corps ne sonne que nourri par la note. On borne le
  // balayage au dernier échantillon audible de la source + la queue de
  // résonance du mode le plus long (Q/(πf) · ln(10⁴) ≈ chute de 80 dB).
  // Lot inst4 : la copie source est bornée à cette limite (avant :
  // slice pleine longueur, jusqu'à 7 s copiées pour rien).
  let lastAudible = out.length - 1;
  while (lastAudible > 0 && Math.abs(out[lastAudible]) < 2e-5) lastAudible--;
  const ringSec = Math.max(...modes.map((m) => (Math.max(1, m.q) / (Math.PI * Math.max(20, m.f))) * 9.2));
  const limit = Math.min(out.length, lastAudible + Math.ceil(ringSec * sr) + 64);
  const src = out.slice(0, limit);
  for (const m of modes) {
    if (m.f <= 20 || m.f >= sr * 0.45 || m.gain <= 0) continue;
    // rayon du pôle depuis le Q : décroissance du mode ≈ Q/(π f) secondes
    const r = Math.exp((-Math.PI * m.f) / (Math.max(1, m.q) * sr));
    const cos = Math.cos((2 * Math.PI * m.f) / sr);
    // gain crête ≈ m.gain à la résonance : |dénominateur| ≈ 2(1-r)·sin(ω)
    const g = m.gain * 2 * (1 - r) * Math.sin((2 * Math.PI * m.f) / sr);
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < limit; i++) {
      const y = g * src[i] + 2 * r * cos * y1 - r * r * y2;
      y2 = y1;
      y1 = y;
      out[i] += y;
    }
  }
}

/** A short filtered noise burst: hammer, mallet or pick. */
function addClick(out: Float32Array, sr: number, ms: number, cutoff: number, amp: number, seed: number, highpass = 0): void {
  const rng = new Rng(seed);
  const lp = new OnePole(cutoff, sr);
  const hp = highpass > 0 ? new Biquad('highpass', highpass, 0.7, sr) : null;
  const n = Math.min(out.length, Math.round((ms / 1000) * sr));
  for (let i = 0; i < n; i++) {
    const env = Math.exp((-6 * i) / n);
    let x = lp.process(rng.float(-1, 1));
    if (hp) x = hp.process(x);
    out[i] += x * amp * env;
  }
}

/**
 * Geste d'exécution des familles lames/lamelles les plus « clones »
 * (lot inst-suite, recul inst3 : répétitions marimba/kalimba/
 * xylophone/balafon corrélées > 0,91, paires jusqu'à 0,999 en doux —
 * le fondamental sinus dominait et la balance des modes seedée ne
 * suffisait pas). Ce qui varie d'un vrai coup à l'autre, seedé par
 * prise, déterministe à graine égale :
 * - point de frappe le long de la lame : au centre le mode 4× est
 *   presque éteint, décalé il revient — balance des modes physique
 *   (forme de mode en cos(π·√ratio·x), normalisée sur le fondamental
 *   pour que la hauteur/le niveau perçus ne bougent pas) ;
 * - deux polarisations du fondamental (verticale/horizontale),
 *   fendues de quelques cents selon l'angle du maillet : le battement
 *   et la forme d'enveloppe changent à chaque prise, comme les
 *   vraies lames — c'est ce qui casse la corrélation du corps de note
 *   sans désaccorder l'instrument (la dominante reste sur f0, voir
 *   polarizedFundamental) ;
 * - dureté de contact du maillet/onglet (fc ×0,55..1,7) ;
 * - part lente de la double décroissance et décroissances des modes
 *   supérieurs plus dispersées ;
 * - corps/tube/calebasse : fréquences et gains jitterés par prise
 *   (voir addBody), bruit de jeu structuré (voir addGestureNoise).
 */
interface Gesture {
  /** décalage du point de frappe par rapport au centre, -0,32..0,32 */
  strikeX: number;
  hardnessMul: number;
  /** fente totale des deux polarisations du fondamental, en cents */
  polCents: number;
  /** part d'amplitude de la polarisation secondaire, 0,4..0,78 */
  polMix: number;
  /**
   * Phase relative de la polarisation secondaire : l'angle du maillet
   * l'excite avec un déphasage quelconque. Sans elle, les deux
   * polarisations partent en phase à chaque prise et les enveloppes
   * de battement restent corrélées > 0,94 (mesuré) malgré la fente.
   */
  polPhase: number;
  /**
   * Phase du fondamental, ±1,9 rad (élargie lot inst4 : paires bell/handpan graines 42/43 encore à 0,87-0,88) : instant/point de contact du
   * maillet (à 131 Hz, 1,45 rad ≈ 1,8 ms, dans la durée de contact
   * seedée). Élargie depuis ±1,1 quand la dominante a été recentrée
   * sur f0 (voir polarizedFundamental) : sa fréquence ne varie plus
   * d'une prise à l'autre, c'est cette phase relative aux modes
   * supérieurs et au bruit qui rend la décorrélation du corps de
   * note (corrélations moyennes 8 prises 0,41-0,55 après, contre
   * 0,42-0,66 avant recentrage et 0,53-0,70 recentré sans elle).
   */
  fundPhase: number;
  /** durée de contact maillet/lame (ms) : rampe d'attaque de la lame */
  contactMs: number;
  /** décroissance rapide (prompt) du fondamental, ×0,5..1,6 */
  promptMul: number;
  slowMix: number;
  buzzFreq: number;
  buzzGainMul: number;
  buzzDelayMs: number;
  buzzPow: number;
}

/**
 * Geste stratifié par prise (lot inst10) : mesuré dans le pool réel
 * de l'app (graines modelSeed, racines 48/60/72), la pire paire de
 * prises restait corrélée 0,90-0,98 sur les lames/claviers
 * (celesta/wurli 0,98, xylophone 0,97, piano 0,96, mbira 0,95)
 * alors que la moyenne était basse : des tirages uniformes
 * indépendants finissent toujours par regrouper deux prises proches
 * en phase de fondamental — c'est cette paire-là que l'oreille
 * entend comme un clone en répétition. Quand l'index de prise et la
 * graine de base du pool sont connus, les dimensions dominantes du
 * geste (phase du fondamental, phase de polarisation, point de
 * frappe, contact, dureté) sont placées en suite à faible
 * discrépance (pas irrationnels distincts par dimension, rotation
 * seedée par la base : chaque note a sa rotation, les prises d'un
 * même pool sont étalées par construction) + un jitter seedé borné
 * pour ne pas sonner mécanique. Les tirages RNG sont consommés dans
 * le même ordre qu'avant : tout le reste du geste est inchangé.
 * Sans index de prise (graine libre), comportement historique.
 */
function stratifiedU(
  baseSeed: number, kind: string, dim: number, take: number,
  pool: number | undefined, jitter: number,
): number {
  const kindHash = [...kind].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 2166136261);
  let h = (baseSeed ^ kindHash ^ Math.imul(dim + 1, 2654435761)) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  const rot = (h >>> 0) / 4294967296;
  // Grille de pool quand la taille est connue : le pas doré seul
  // laissait les prises distantes de 5 (Fibonacci) retomber proches
  // en phase (Δu ≈ 0,09, pire paire encore 0,93-0,97 mesurée) ; la
  // grille permutée par dimension garantit un écart ≥ 1/pool par
  // dimension entre deux prises quelconques du pool.
  if (pool !== undefined && pool > 1) {
    // multiplicateurs choisis par recherche exhaustive (écart
    // pondéré minimal entre paires, pools 4 et 8) : deux groupes
    // de dimensions en permutations opposees. Lot inst11 : un
    // objectif 1-cos(Δphase) suggérait d'inverser les groupes
    // (polarisation ×3 contre fondamental ×1) — rejeté au rendu
    // mesuré (xylophone 0,87→0,95, kalimba 0,88→0,92 pire paire) :
    // ce n'est pas la grille du geste qui recolle les paires
    // adjacentes, mais le tube/corps en tirage libre et les phases
    // des modes supérieurs (stratifiés lot inst11, voir addBody).
    const mult = [1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 1][dim % 11];
    const slot = ((take * mult) % pool + pool) % pool;
    const u = rot + (slot + 0.5) / pool + jitter;
    return u - Math.floor(u);
  }
  const step = [
    0.6180339887, 0.7548776662, 0.4142135624, 0.569840291, 0.6823278038,
    0.3183098862, 0.7320508076, 0.2360679775, 0.527864045, 0.4655712319,
  ][dim % 10];
  const u = rot + take * step + jitter;
  return u - Math.floor(u);
}

/**
 * u stratifié pour une dimension hors gesture (lot inst11) : phase
 * d'excitation des pincées/monde, fente de polarisation. Null hors
 * pool (graine libre = comportement historique). Jitter ±0,01 en u :
 * la grille garantit l'écart, le jitter ne doit pas le refermer.
 */
function poolU(v: Variation, kind: string, dim: number, raw01: number): number | null {
  if (v.take === undefined || v.baseSeed === undefined || v.pool === undefined) return null;
  return stratifiedU(v.baseSeed, kind, dim, v.take, v.pool, (raw01 - 0.5) * 0.02);
}

/**
 * Décalage de phase commun des modes supérieurs, stratifié en pool
 * (lot inst11, dim 5 : pas de 3 entre prises adjacentes, Δ≈2,4 rad).
 * Leurs phases de hash sont bornées ±0,85 rad (modePhase) : d'une
 * prise à l'autre elles restaient presque alignées et recollaient
 * les paires adjacentes (mode 4× marimba ≈ même phase mesurée sur
 * les 8 prises). Le point/instant de contact réel tourne ces modes
 * ensemble par rapport au fondamental. Hors pool : 0, historique.
 */
function upperPhaseOffset(v: Variation, kind: string): number {
  const u = poolU(v, `${kind}modes`, 5, (v.phaseSeed % 1000) / 1000);
  return u === null ? 0 : (u * 2 - 1) * Math.PI;
}

function gesture(seed: number, kind: string, take?: number, baseSeed?: number, pool?: number, polPhaseDim = 1): Gesture {
  const rng = new Rng((seed ^ 0x51ab3f) >>> 0);
  // lot inst13 : point de frappe mbira/xylophone plus dispersé
  const wide = kind === 'kalimba' ? 0.42 : kind === 'mbira' || kind === 'xylophone' ? 0.88 : kind === 'gender' || kind === 'vibraphone' || kind === 'handpan' || kind === 'wurli' || kind === 'bell' ? 0.82 : 0.64; // lot inst16/17/18 ; lot inst14 : frappe encore dispersée
  const strat = take !== undefined && baseSeed !== undefined && pool !== undefined;
  // u stratifié d'une dimension, ou null hors pool ; le jitter vient
  // du tirage historique pour garder une part de hasard. Lot inst11 :
  // jitter des phases (dims 0-1) réduit à ±0,01 en u (avant ±0,03) —
  // il refermait l'écart de grille 1/8 entre prises adjacentes
  // (Δphase 0,78 rad théorique, jusqu'à 0,4 mesuré) et reformait
  // la paire clone ; la rotation seedée par note varie déjà tout.
  const uOf = (dim: number, raw01: number): number | null =>
    strat
      ? stratifiedU(baseSeed!, kind, dim, take!, pool, (raw01 - 0.5) * (dim < 2 ? 0.02 : 0.06))
      : null;
  // pré-tirages dans l'ordre historique (la stratification remplace
  // la valeur, jamais l'ordre des tirages suivants)
  const strikeRaw = rng.next();
  const uStrike = uOf(7, strikeRaw); // lot inst11 : pas de 3 entre adjacentes
  const hardRaw = rng.float(0.55, 1.7);
  const uHard = uOf(8, (hardRaw - 0.55) / 1.15);
  // fente de polarisation stratifiée (lot inst11, dim 10) : avant
  // tirage libre, deux prises pouvaient battre à la même vitesse
  // lot inst13 : fente mbira/xylophone élargie (battement du corps
  // plus variable d'un coup à l'autre, décorrèle les adjacentes)
  const polRange: [number, number] =
    kind === 'xylophone' ? [2.5, 18]
      : kind === 'mbira' ? [1.2, 12.5] // lot inst14 : fente élargie
        : kind === 'gender' ? [1.2, 18] // lot inst19 : fente élargie (desaccord reduit)
          : kind === 'handpan' || kind === 'wurli' || kind === 'bell' ? [1.2, 16] // lot inst19
          : kind === 'vibraphone' ? [1.2, 11] // lot inst17/18
          : kind === 'glockenspiel' || kind === 'musicbox' ? [5, 12] : [2.5, 8];
  const polCentsRaw = rng.float(polRange[0], polRange[1]);
  const uPolCents = uOf(10, (polCentsRaw - polRange[0]) / (polRange[1] - polRange[0]));
  const polCents = uPolCents === null
    ? polCentsRaw : polRange[0] + uPolCents * (polRange[1] - polRange[0]);
  const polMixRaw = rng.float(0.4, 0.78);
  const uPolMix = uOf(2, (polMixRaw - 0.4) / 0.38);
  const polPhaseRaw = rng.float(-Math.PI, Math.PI);
  // lot inst12 : mbira/xylophone passent polPhaseDim=6 (pas de 3) —
  // dims 0/1 toutes deux en pas de 1, les phases fondamentale et
  // polarisation avançaient ensemble entre prises adjacentes et la
  // paire douce restait clone (0,84-0,88) ; en pas de 3 la
  // polarisation tourne de 2,4 rad entre adjacentes, la paire RR
  // (pas de 3, marge mesurée -0,18..0,38) absorbe le rapprochement
  const uPol = strat
    ? stratifiedU(baseSeed!, polPhaseDim === 1 ? kind : `${kind}pol`, polPhaseDim, take!, pool,
      ((polPhaseRaw / Math.PI + 1) / 2 - 0.5) * 0.02)
    : null;
  const fundRaw = rng.float(-1, 1);
  const uFund = uOf(0, (fundRaw + 1) / 2);
  const contactRange: [number, number] =
    kind === 'gender' ? [1.2, 7] // lot inst16
      : kind === 'marimba' || kind === 'vibraphone' ? [1.5, 6]
      // lot inst13 : contact xylophone allongé/dispersé (0,9-3,4 ms,
      // crest fort/moyen 12,9 mesuré) et mbira 0,8-5,2 ms
      : kind === 'xylophone' ? [0.8, 3.9]
        : kind === 'mbira' ? [0.6, 6.0] // lot inst14 : contact élargi (crest/geste)
          : kind === 'glockenspiel' || kind === 'musicbox'
            || kind === 'saron' ? [0.6, 2.5]
            : kind === 'handpan' || kind === 'steelpan' || kind === 'gong' ? [2, 7] : [1, 4.5];
  const contactRaw = rng.float(contactRange[0], contactRange[1]);
  const uContact = uOf(6, (contactRaw - contactRange[0]) / (contactRange[1] - contactRange[0]));
  const promptRaw = rng.float(0.5, 1.6);
  const uPrompt = uOf(5, (promptRaw - 0.5) / 1.1); // lot inst14 : enveloppe en pas de 1 essayée, pires paires en hausse, rejetée
  const slowRaw = rng.float(0.14, 0.5);
  const uSlow = uOf(9, (slowRaw - 0.14) / 0.36);
  // pré-tirages buzz dans l'ordre historique (lot inst13)
  const buzzFreqRaw = rng.float(1700, 3500);
  const buzzGainRaw = rng.float(0.45, 1.55);
  const buzzDelayRaw = rng.float(0, 12);
  const buzzPowRaw = rng.float(1.5, 2.7);
  // lot inst13 : buzz capsules mbira élargi en libre (fréquence/
  // gain/délai/exposant) — stratifié, mesuré grille large, il
  // recollait l'enchaînée RR ; balafon/gong bit-identiques
  const uBuzz = (raw01: number): number | null =>
    strat && kind === 'mbira' ? raw01 : null;
  const uBuzzFreq = uBuzz((buzzFreqRaw - 1700) / 1800);
  const uBuzzGain = uBuzz((buzzGainRaw - 0.45) / 1.1);
  const uBuzzDelay = uBuzz(buzzDelayRaw / 12);
  const uBuzzPow = uBuzz((buzzPowRaw - 1.5) / 1.2);
  return {
    strikeX: ((uStrike ?? strikeRaw) - 0.5) * wide,
    // lot inst13 : dureté effective mbira/xylophone plus dispersée
    hardnessMul: uHard === null ? hardRaw
      : kind === 'mbira' || kind === 'xylophone' || kind === 'gender'
        || kind === 'piano' || kind === 'vibraphone' || kind === 'handpan' || kind === 'wurli' || kind === 'bell' // lot inst17/18
        ? 0.42 * Math.pow(2.2 / 0.42, uHard) // lot inst14/16
        : 0.55 * Math.pow(1.7 / 0.55, uHard),
    polCents,
    // lot inst11 : enveloppe/battement plus dispersés en pool
    // lot inst13 : mbira/xylophone 0,16-0,96 — la part de la
    // polarisation secondaire (battement du corps, prolongée en
    // doux lot inst12) varie davantage d'un coup à l'autre, c'est
    // l'énergie orthogonale qui sépare les paires adjacentes douces
    polMix: uPolMix === null ? polMixRaw
      : kind === 'mbira' || kind === 'xylophone' ? 0.10 + uPolMix * 0.88 // lot inst14 (plancher xylo 0,35 essayé lot inst15 : pire 0,82, rejeté)
        : kind === 'gender' || kind === 'vibraphone' || kind === 'handpan' || kind === 'wurli' || kind === 'bell' ? 0.14 + uPolMix * 0.78 // lot inst16/17/18
          : 0.28 + uPolMix * 0.57,
    polPhase: uPol === null ? polPhaseRaw : (uPol * 2 - 1) * Math.PI,
    // marimba (lot inst7) : ±2,6 rad — famille la plus clone restante
    // à MIDI 60 (0,58) malgré le geste, le tube re-verrouille le corps
    // de note ; 2,6 rad à 261 Hz ≈ 1,6 ms, dans le contact feutre seedé
    // lot inst9 : élargi partout (défaut 1,9→2,7) — mesuré, les
    // familles restées à 1,9-2,2 (mbira, celesta, kalimba, wurli…)
    // retombaient clones à certaines hauteurs quand les 4 phases du
    // pool se regroupaient du même signe (mbira 0,92 à MIDI 48,
    // 0,90 à 72, contre 0,12 à 60 : hasard de graine, pas de registre)
    // lot inst10 : +-3,1 rad (presque pi) — en pool de 8 l'écart
    // minimal de phase entre prises passe de 0,68 à 0,78 rad.
    // Gender ombak garde 2,7 : à 3,1 le facteur de crête du
    // battement inverse la couche forte à MIDI 48 (-0,36 dB mesuré)
    // Intégration inf14 : 3,1 seulement en pool stratifié — en
    // graine libre l'amplitude historique tient (marimba 2,9,
    // autres 2,7) : à 3,1 partout, la corrélation moyenne balafon
    // 48 passait sous le plancher « même note » (-0,008 mesuré).
    fundPhase: uFund === null
      ? fundRaw * (kind === 'marimba' ? 2.9 : 2.7)
      : (uFund * 2 - 1) * 3.1, // lot inst19 : gender 3,1 (essayé inst16 seul, rejeté ; tient avec le reste du lot)
    // lot inst4 : geste étendu aux familles restantes les plus clones
    // (musicbox 0,89, saron 0,86, steelpan 0,83, mbira/gender 0,79,
    // celesta 0,78, glockenspiel 0,76 mesurés avant, 8 prises)
    contactMs: uContact === null
      ? contactRaw
      : contactRange[0] + uContact * (contactRange[1] - contactRange[0]),
    // lot inst13 : enveloppe mbira/xylophone plus dispersée en pool
    // (prompt 0,34-1,96, part lente 0,05-0,60, pas de 3) — la forme
    // du corps sépare les paires adjacentes que la phase recolle
    promptMul: uPrompt === null ? promptRaw
      : kind === 'xylophone' ? 0.45 + uPrompt * 1.70 : kind === 'mbira' ? 0.28 + uPrompt * 1.85
        : kind === 'wurli' || kind === 'bell' ? 0.35 + uPrompt * 1.9 // lot inst19
          : kind === 'gender' || kind === 'handpan' ? 0.22 + uPrompt * 2.3 // lot inst19
          : kind === 'piano' || kind === 'vibraphone' ? 0.34 + uPrompt * 1.9
          : 0.4 + uPrompt * 1.4, // lot inst15 : plancher xylo relevé
    slowMix: uSlow === null ? slowRaw
      : kind === 'mbira' || kind === 'xylophone' ? 0.03 + uSlow * 0.62
        : kind === 'wurli' || kind === 'bell' ? 0.05 + uSlow * 0.65 // lot inst19
          : kind === 'gender' || kind === 'handpan' ? 0.02 + uSlow * 0.75 // lot inst19
          : kind === 'piano' || kind === 'vibraphone' ? 0.04 + uSlow * 0.6
          : 0.08 + uSlow * 0.47, // lot inst14
    buzzFreq: uBuzzFreq === null ? buzzFreqRaw : 1400 + uBuzzFreq * 2600, // lot inst14
    buzzGainMul: uBuzzGain === null ? buzzGainRaw : 0.28 + uBuzzGain * 1.65, // lot inst14
    buzzDelayMs: uBuzzDelay === null ? buzzDelayRaw : uBuzzDelay * 16, // lot inst14
    buzzPow: uBuzzPow === null ? buzzPowRaw : 1.2 + uBuzzPow * 1.8, // lot inst14
  };
}

/** Excitation d'un mode selon le point de frappe (voir Gesture). */
function strikeFactor(ratio: number, strikeX: number, bright01 = 0.66, floorScale = 1): number {
  if (ratio <= 1.4) return 1;
  const num = Math.abs(Math.cos(Math.PI * Math.sqrt(ratio) * strikeX));
  const den = Math.max(0.45, Math.abs(Math.cos(Math.PI * strikeX)));
  // plancher selon vélocité : frappée fort, la lame réveille ses modes
  // supérieurs même près d'un nœud (contact court, non-linéarité) —
  // sans lui, certaines prises fortes restaient aussi sombres que le
  // doux (centroïde ×1,02 mesuré, lot inst-suite)
  const floor = (ratio < 7 ? 0.45 + 0.45 * bright01 : 0.45) * floorScale; // lot inst13 : plancher abaissé mbira/xylo, le nœud de frappe s'entend
  return clamp(num / den, floor, 1.35);
}

/**
 * Fondamental dédoublé en deux polarisations (voir Gesture) : remplace
 * le mode fondamental unique des familles ciblées. Énergie totale
 * conservée à ~±5 % (normalisation quadratique).
 *
 * Centrage de hauteur : la polarisation principale (la plus forte et
 * la plus longue) reste accordée sur f0, la secondaire est fendue
 * au-dessus de polCents. Centrer la fente sur f0 (±polCents/2) était
 * faux : les deux polarisations n'ont ni même amplitude (polMix
 * 0,4..0,78) ni même décroissance, donc la hauteur perçue/mesurée
 * suit la dominante, pas la moyenne des deux fréquences — mesuré
 * (Goertzel 50-400 ms, lot inst-suite) : biais -2,8 cents en
 * moyenne sur marimba/kalimba/balafon, -4,4 sur xylophone,
 * extrêmes à -12,5 (marimba 48, graine par défaut) et -13,5 sur
 * 72 prises, là où le modèle sans geste restait à -0,3 ± 1,9.
 * La lame réelle est d'ailleurs accordée sur sa polarisation
 * principale, celle qui couple au tube/caisse ; l'autre s'écarte.
 *
 * La secondaire meurt aussi nettement plus vite (prompt ×0,42,
 * aftersound ×0,55 et part lente ×0,4, contre ×0,72/×0,8/×0,7) :
 * non couplée au résonateur, elle rayonne mal et s'éteint tôt.
 * Sans cela, une secondaire presque aussi forte que la principale
 * (polMix → 0,78) en quasi-opposition de phase tire le pic mesuré
 * loin sous f0 par interférence (marimba 48 par défaut : -9 cents
 * dominante recentrée mais secondaire lente, polMix 0,77, écart de
 * phase 2,6 rad). Son battement d'attaque, lui, est conservé :
 * c'est lui qui décorrèle les prises, pas sa queue.
 *
 * Après recentrage (même mesure, 72 prises par famille, MIDI
 * 48/60/72) : moyennes -0,25..-0,37 cents, écarts-types 2,2-2,3
 * (le désaccord d'exécution ±3,5 cents commun à tous les modèles
 * fait l'essentiel), extrêmes -6..+4, graines par défaut à
 * -4,5..+2 — centrées comme le modèle sans geste, fente et
 * variation entre prises intactes.
 */
function polarizedFundamental(m: Mode, g: Gesture, secDecayMul = 0.42): Mode[] {
  const norm = Math.sqrt(1 + g.polMix * g.polMix);
  return [
    {
      f: m.f, a: m.a / norm,
      t60: m.t60 * g.promptMul, t60Slow: m.t60Slow, slowMix: g.slowMix,
      phase: g.fundPhase,
    },
    {
      f: m.f * Math.pow(2, g.polCents / 1200), a: (m.a * g.polMix) / norm,
      t60: m.t60 * secDecayMul * g.promptMul, t60Slow: m.t60Slow ? m.t60Slow * (0.55 + (secDecayMul - 0.42) * 0.6) : undefined,
      slowMix: clamp(g.slowMix * 0.4, 0.03, 0.5), phase: g.polPhase,
    },
  ];
}

/**
 * Bruit de jeu structuré des lames/lamelles : « thump » grave du
 * maillet sur le bois (25-55 ms, coupure seedée), « tok » de lame en
 * bande autour de 2-3×f0, et pour la kalimba le raclement d'onglet +
 * le grésillement de la lamelle contre le chevalet (60-140 ms).
 * Tout est proportionnel à la vélocité et seedé : deux prises ne
 * partagent ni le même bruit ni la même couleur d'attaque.
 */
function addGestureNoise(
  out: Float32Array, sr: number, kind: string, f0: number,
  bright01: number, v: Variation,
): void {
  const rng = new Rng((v.seed ^ 0x7c91d5) >>> 0);
  const nm = v.noiseMul;
  // lot inst12 (inf16) : mbira/xylophone en doux mesurés sinus quasi
  // purs (centroïde d'attaque ≈ f0, HF ≈ 0 %) — le bruit mécanique
  // (onglet, maillet bois, capsules) ne baisse pas aussi vite que le
  // ton quand on joue doux : courbe de bruit aplatie pour ces deux
  // familles, le fort garde l'avantage spectral (tests inst2/inst3).
  const softMech = kind === 'mbira' || kind === 'xylophone';
  // lot inst16 : thump/tok élargis en libre aussi gender/epiano
  // (composante orthogonale, leurs corps longs restaient verrouillés)
  const mechWide = softMech || kind === 'gender' || kind === 'vibraphone' || kind === 'handpan' || kind === 'wurli' || kind === 'bell'; // lot inst17/18 ; epiano essayé inst16 : crest max 25,7, rejeté
  const vel = softMech ? 0.82 + bright01 * 0.5 : 0.55 + bright01 * 0.7; // lot inst8 : en doux le bruit de jeu fait une vraie part de l'attaque
  // lot inst13 : thump/tok mbira/xylophone élargis en libre +
  // amplitude du tok dispersée par prise — stratifiés, mesuré
  // grille large, ils recollaient l'enchaînée RR ; autres
  // familles inchangées
  const uMech = (raw01: number): number | null =>
    mechWide && v.pool !== undefined ? raw01 : null;
  // thump : masse du maillet / doigt sur la caisse
  const thumpDurRaw = rng.float(24, 55);
  const thumpFcRaw = rng.float(240, 820);
  const uThumpDur = uMech((thumpDurRaw - 24) / 31);
  const uThumpFc = uMech((thumpFcRaw - 240) / 580);
  addClick(out, sr,
    uThumpDur === null ? thumpDurRaw : 18 + uThumpDur * 48, // lot inst14
    uThumpFc === null ? thumpFcRaw : 180 + uThumpFc * 840,
    (kind === 'xylophone' || kind === 'glockenspiel' || kind === 'bell' ? 0.15 : 0.21)
      * (softMech ? 0.92 + bright01 * 0.35 : 0.65 + bright01 * 0.45) * nm, v.seed * 83 + 7);
  // tok : résonance bruitée de la lame elle-même
  {
    const tokRatioRaw = rng.float(1.8, 3.2);
    const tokDurRaw = rng.float(0.012, 0.03);
    const uTokRatio = uMech((tokRatioRaw - 1.8) / 1.4);
    const uTokDur = uMech((tokDurRaw - 0.012) / 0.018);
    const uTokAmp = uMech((v.phaseSeed % 1000) / 1000);
    const bp = new Biquad('bandpass',
      clamp(f0 * (uTokRatio === null ? tokRatioRaw : 1.4 + uTokRatio * 2.3), 400, 9000), 1.6, sr); // lot inst14
    const n = Math.min(out.length,
      Math.round((uTokDur === null ? tokDurRaw : 0.008 + uTokDur * 0.032) * sr)); // lot inst14
    const amp = (kind === 'marimba' ? 0.36 : 0.56) * vel * nm
      * (kind === 'xylophone' ? 1.9 - bright01 * 1.25 : softMech ? 1.7 - bright01 * 0.15 : 1) // lot inst13/14 : tok fort redescendu (crest), doux présent
      * (uTokAmp === null ? 1 : softMech ? 0.45 + uTokAmp * 1.15 : 0.35 + uTokAmp * 1.3)
      * (kind === 'epiano' ? 0.72 : 1); // lot inst17 : tok epiano redescendu (crest fort max 21,7)
    const nrng = new Rng(v.seed * 89 + 3);
    for (let i = 0; i < n; i++) {
      out[i] += bp.process(nrng.float(-1, 1)) * amp * Math.exp((-5 * i) / n);
    }
  }
  if (kind === 'kalimba' || kind === 'mbira') {
    // onglet qui rac le long de la lamelle avant de la lâcher
    addClick(out, sr, rng.float(16, 38), rng.float(3800, 7200),
      // lot inst12 : raclement d'onglet mbira relevé en doux (mesuré
      // inaudible : HF attaque 0,01 %) — c'est la signature du jeu
      0.025 * vel * nm * (kind === 'mbira' ? 2.0 - bright01 * 1.0 : 1), v.seed * 97 + 11, 1800);
    // grésillement chevalet : suit l'amplitude, meurt avant la lamelle
    const bp = new Biquad('bandpass', rng.float(2300, 4300), 0.9, sr);
    const dur = rng.float(0.06, 0.14);
    const n = Math.min(out.length, Math.round(dur * sr));
    const amp = 0.035 * (0.25 + bright01) * nm * rng.float(0.4, 1.3)
      * (kind === 'mbira' ? 2.0 - bright01 * 0.8 : 1); // lot inst12 : grésillement chevalet présent en doux
    const nrng = new Rng(v.seed * 101 + 5);
    for (let i = 0; i < n; i++) {
      const env = Math.exp((-3.2 * i) / n);
      out[i] += bp.process(nrng.float(-1, 1)) * amp * env * env;
    }
  }
}

/**
 * Air d'excitation (lot inst9) : le bruit de contact réel vit aussi
 * au-dessus de 5 kHz — feutre qui écrase, maillet dur, onglet,
 * mécanique — et il croît plus vite que le ton quand on frappe fort.
 * Mesuré avant : part d'énergie >6 kHz sur 0-300 ms en fort ≈ 0,00 %
 * pour piano/epiano/wurli et toutes les lames/modales (centroïde
 * d'attaque piano fort 657 Hz, bell 405, marimba 528, contre
 * 2000+ pour les pincés) — les clics existants sont passe-bas
 * 2-5 kHz et le « tok » vise 2-3×f0. C'est une cause directe du
 * « mat/sans HF » des sources type reggaeton (piano/nylon/cordes).
 * Bruit bande 5,2-8,6 kHz seedé, 4-9 ms, ∝ vélocité² : en doux il
 * est quasi absent (un vrai pianissimo n'a pas d'air), en fort il
 * donne l'attaque sans brillance permanente — il meurt en <10 ms,
 * le corps de note garde son spectre.
 */
function addExcitationAir(
  out: Float32Array, sr: number, bright01: number, v: Variation,
  scale = 1, legato = false, f0 = 261.6,
): void {
  // registre : dans l'aigu le fondamental est court et l'air à pleine
  // échelle écrasait le RMS de couche (musicbox MIDI 72 : pas de
  // couche -0,71 dB mesuré, test inst8) — l'air recule en √f0
  scale *= clamp(Math.pow(523 / Math.max(60, f0), 0.75), 0.3, 1.15);
  const rng = new Rng((v.seed ^ 0x61a7) >>> 0);
  const bp = new Biquad('bandpass', rng.float(5200, 8600), 0.65, sr);
  const n = Math.min(out.length, Math.round(rng.float(0.007, 0.015) * sr));
  // calibré mesuré : à 0,42 d'amplitude/5 ms l'air restait à 0,00 %
  // (énergie négligeable devant le fondamental sur 45 ms)
  const amp = scale * (0.03 + 1.5 * bright01 * bright01)
    * v.noiseMul * rng.float(0.7, 1.3) * (legato ? 0.45 : 1);
  const nrng = new Rng((v.seed ^ 0x61b3) >>> 0);
  for (let i = 0; i < n; i++) {
    out[i] += bp.process(nrng.float(-1, 1)) * amp * Math.exp((-3.2 * i) / n);
  }
}

/**
 * Rampe de contact : la lame ne sonne pas à pleine amplitude dès la
 * première microseconde — le maillet feutre reste en contact quelques
 * ms (plus long en marimba doux, bref en xylophone dur), seedé par
 * prise. Appliquée aux modes seuls : le bruit de contact, lui,
 * précède la lame. C'est aussi ce qui décorrèle l'attaque (45 % de
 * l'énergie d'une note de marimba est dans les 50 premières ms).
 */
function applyContactRamp(out: Float32Array, sr: number, contactMs: number): void {
  const n = Math.min(out.length, Math.round((contactMs / 1000) * sr));
  for (let i = 0; i < n; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
}

/**
 * Rotation commune des modes (lot inst17) : décalage temporel
 * stratifié ±0,25 période du fondamental, appliqué aux modes seuls
 * avant corps/bruit. La phase du fondamental seule est bornée
 * ±2,7-3,1 rad (au-delà, crest/couche cassent, gender inst16) et
 * les modes supérieurs gardent leurs phases relatives : deux
 * prises du pool de 4 retombaient corrélées 0,5-0,7 malgré la
 * grille. Un vrai coup n'est jamais synchrone à la fraction de
 * période près : tout le spectre tourne ensemble, sans toucher
 * crête ni RMS de couche. Hors pool : rien, historique.
 */
function rotateModes(out: Float32Array, sr: number, f0: number, v: Variation, kind: string, amount = 0.5): void {
  // dim 17 pas de 3 : pas de 1 essayé, aligné sur la grille
  // fundPhase, moyRR gender 0,40→0,73 mesuré, rejeté
  const u = poolU(v, `${kind}rot`, 17, (v.phaseSeed % 1000) / 1000);
  if (u === null) return;
  const shift = Math.round((u - 0.5) * amount * (sr / Math.max(30, f0))); // lot inst18 : amount dosé (voir wurli/bell)
  if (shift === 0) return;
  const src = out.slice();
  out.fill(0);
  for (let i = 0; i < out.length; i++) {
    const j = i - shift;
    if (j >= 0 && j < src.length) out[i] = src[j];
  }
}

/**
 * Amortissement de jeu (lot inst17) : la main/le feutre étouffe la
 * lame en cours de note (pencet gender, pédale vibraphone, main
 * handpan) — instant et profondeur stratifiés en pool. Composante
 * temporelle orthogonale dans le corps long, là où la corrélation
 * des pools de 4 vit. Hors pool : rien, historique.
 */
function applyDamping(out: Float32Array, sr: number, v: Variation, kind: string, dur: number, depthScale = 1): void {
  const uT = poolU(v, `${kind}damp`, 18, ((v.phaseSeed >> 3) % 1000) / 1000);
  const uD = poolU(v, `${kind}damp`, 19, ((v.phaseSeed >> 6) % 1000) / 1000);
  if (uT === null || uD === null) return;
  const t0 = (0.16 + uT * 0.42) * dur;
  const depth = Math.min(0.85, (0.2 + uD * 0.45) * depthScale); // lot inst18 : profondeur dosée par famille/couche
  const tau = 0.2 + ((v.phaseSeed >> 9) % 1000) / 1000 * 0.5;
  const start = Math.round(t0 * sr);
  for (let i = start; i < out.length; i++) {
    const dt = (i - start) / sr;
    out[i] *= (1 - depth) + depth * Math.exp(-dt / tau);
  }
}

/**
 * Cible RMS par famille (lot inst4) : médiane mesurée à MIDI 60,
 * couche 0,66 avant ce lot, dynamique doux→fort mesurée (dB) et
 * ratio de registre RMS(72)/RMS(60). Sans elle, le round-robin des
 * cordes pincées sautait en niveau de ×1,5-1,7 entre prises (crête
 * normalisée, énergie libre) — un tell de synthèse aussi audible
 * que le clone spectral. La cible conserve le niveau moyen et la
 * dynamique de chaque famille ; seule la dispersion entre prises
 * de même note/couche est supprimée.
 */
// lot inst8 : cibles epiano/bell/musicbox/guitar/saron/gender/
// handpan/glockenspiel/tubular abaissées ~1 dB — mesuré, leur fort
// butait sur le plafond crête 0,92 et la couche 0,66→1 s'inversait
// (epiano MIDI 60 : -0,98 dB par pas) ; nylon dynamique cible relevée
// (2,6→3,4 dB, mesuré 2,49-2,80 doux→fort, le plus plat des pincés).
const RMS_TARGET: Record<string, [number, number, number]> = {
  // piano (lot inst7) : médiane mesurée avant 0,058 à MIDI 60/0,66,
  // cible abaissée ~1 dB — le fort butait sur le plafond crête 0,92
  // et le ratio RMS entre prises restait 1,13-1,24 (aucune cible avant)
  piano: [0.052, 3.9, 0.92],
  epiano: [0.046, 4.7, 0.80], wurli: [0.067, 4.5, 1.02],
  bell: [0.072, 3.3, 0.97], celesta: [0.076, 3.8, 0.98],
  musicbox: [0.072, 4.2, 0.99], kalimba: [0.055, 4.1, 0.97],
  // vibraphone (lot inst7) : cible 0,055→0,049, les prises à fort
  // facteur de crête restaient sous la cible (ratio RMS 1,22 en fort)
  marimba: [0.052, 4.2, 0.93], vibraphone: [0.049, 5.0, 1.0],
  steelpan: [0.051, 3.3, 0.97],
  // lot inst7 : cibles guitar/nylon/sitar/ngoni abaissées ~1 dB —
  // l'excitation seedée a relevé le facteur de crête, le plafond
  // 0,92 empêchait d'atteindre la cible dans le grave (ratios RMS
  // entre prises 1,26-1,54 mesurés à MIDI 36/48)
  guitar: [0.045, 5.9, 0.86], nylon: [0.051, 3.4, 0.80],
  eguitar: [0.068, 4.8, 0.90], harp: [0.049, 5.7, 1.29],
  koto: [0.042, 6.8, 0.76], harpsichord: [0.036, 6.2, 1.0],
  clav: [0.038, 5.1, 1.15], pizzicato: [0.049, 3.7, 0.93],
  oud: [0.053, 4.6, 0.82], qanun: [0.046, 3.6, 0.90],
  sitar: [0.074, 5.3, 0.91], tanpura: [0.078, 3.8, 1.11],
  kora: [0.059, 4.4, 0.86], ngoni: [0.080, 4.8, 0.76],
  guzheng: [0.043, 4.4, 0.82],
  balafon: [0.060, 4.0, 0.98], mbira: [0.063, 5.5, 0.92],
  // saron (lot inst10) : cible 0,060->0,056, la phase fondamentale
  // élargie à ±3,1 rad relève le facteur de crête et la couche
  // 0,66->1 s'inversait de -0,34 dB à MIDI 48 (mesuré inst8)
  saron: [0.056, 4.0, 0.88],
  // gender cible abaissée lot inst6 : le jeu ombak gestué a relevé le
  // facteur de crête, le fort butait sur le plafond 0,92 et la
  // dynamique doux→fort tombait à ~2,0-2,6 dB (mesuré) ; -1,2 dB de
  // cible rend la dynamique, niveau moyen quasi inchangé en mix
  gender: [0.064, 4.3, 1.05],
  // handpan (lot inst7) : cible 0,078→0,064 comme gender lot inst6 —
  // plafond crête atteint dès la couche 0,66, ratio RMS 1,32 en fort
  gong: [0.063, 6.0, 1.02], handpan: [0.060, 3.1, 1.05],
  xylophone: [0.056, 3.1, 0.99], glockenspiel: [0.068, 4.8, 0.94],
  tubular: [0.053, 3.5, 0.82],
};
function rmsNormFor(kind: string, midi: number, bright: number): number | undefined {
  const t = RMS_TARGET[kind];
  if (!t) return undefined;
  const reg = Math.pow(t[2], clamp((midi - 60) / 12, -2, 3));
  // dynamique de couche homogénéisée (cible inst3 : +2,5..+6 dB)
  const dyn = clamp(t[1], 2.8, 4.6); // lot inst8 : au-delà, le fort butait sur le plafond crête et la couche s'inversait
  return t[0] * reg * Math.pow(10, ((bright - 0.66) * dyn) / 20);
}

/** Dernier échantillon audible + marge : borne les boucles pleine longueur. */
function audibleLimit(out: Float32Array, sr: number, padSec: number): number {
  let last = out.length - 1;
  while (last > 0 && Math.abs(out[last]) < 2e-5) last--;
  return Math.min(out.length, last + Math.ceil(padSec * sr) + 64);
}

interface FinishOpts {
  /** couche de vélocité 0..1 : le niveau suit le jeu (plus de crête unique) */
  bright?: number;
  /** calibration de niveau par famille (dB), ex. keys trop grasses */
  levelDb?: number;
  /**
   * Pente dynamique de couche (dB doux→fort, par-dessus la courbe
   * commune). Lot inst3, mesuré famille par famille à MIDI 60 : le RMS
   * de couche allait de +1,5 dB (harpe) à +11,3 dB (qanun) — avec les
   * ~14 dB du gain de lecture, certaines familles explosaient en fort
   * pendant que d'autres ne bougeaient pas. Cible commune ≈ +4,5 dB
   * de couche ; dynDb = écart mesuré à corriger, par famille.
   */
  dynDb?: number;
  articulation?: ModelArticulation;
  seed?: number;
  /**
   * Normalisation RMS cible (familles lames, lot inst-suite) : la
   * normalisation crête seule faisait varier le niveau perçu de
   * ±3 dB entre prises (phase/contact changent la crête d'attaque,
   * pas l'énergie) — un round-robin ne doit pas sauter en volume.
   * Le gain vise ce RMS ; la crête calibrée peut être dépassée de
   * 25 % pour l'atteindre (plafond absolu 0,92 inchangé) : borner
   * le gain par la crête laissait les prises à fort facteur de
   * crête sous la cible (xylophone ×1,16 entre prises mesuré après
   * recentrage des polarisations, seuil ×1,12), alors que le niveau
   * perçu, lui, est le RMS — de vraies prises égales en volume
   * n'ont pas des crêtes égales.
   */
  rmsNorm?: number;
  /**
   * Genou doux systématique sur les crêtes (lot inst13, xylophone
   * seul) : seuil en fraction de la crête pré-gain. L'empilement
   * des modes à 2-4 ms donnait un crest médian 12,9-13,4 en
   * moyen/fort (recul inst12) malgré tick/clic/air redescendus —
   * l'amortissement non linéaire lame/maillet et le limiteur de
   * prise réelle écrasent ce pic sans toucher le corps.
   */
  kneeRatio?: number;
}

function finish(out: Float32Array, sr: number, midi = 60, opts: FinishOpts = {}): Float32Array {
  const bright = clamp(opts.bright ?? 0.66, 0, 1);
  // articulations : étouffement (mute/staccato) = décroissance imposée
  // par la main/l'étouffoir + petit bruit d'étouffement à l'attaque
  if (opts.articulation === 'mute' || opts.articulation === 'staccato') {
    const tau = opts.articulation === 'mute' ? 0.07 : 0.15;
    for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / (tau * sr));
    addClick(out, sr, 14, 900, 0.05, (opts.seed ?? midi) * 97 + 5);
  }
  // saturation parallèle douce passe-bas ~6 kHz : une copie saturée et
  // assombrie sous le signal propre — corps et harmoniques paires sans
  // l'agressivité métallique des partiels aigus nus (anti-cartoon)
  // bloque-DC (~14 Hz) : bark asymétrique, buzz jawari et excitations
  // ne doivent pas laisser d'offset qui mange la crête
  // passe unique bloque-DC + saturation (lot inst2 : deux balayages
  // pleine longueur fusionnés, résultat identique)
  let dcX = 0;
  let dcY = 0;
  // passe-bas 7,8 kHz inliné (même coefficient que OnePole, sans appel
  // de méthode par échantillon)
  const lpA = Math.exp((-2 * Math.PI * 7800) / sr);
  let lpY = 0;
  const tanhBias = Math.tanh(0.06);
  // crête mesurée pendant la passe saturation (lot inst3 : un balayage
  // pleine longueur de moins par note rendue)
  let maxPre = 0;
  // coût rendu (lot inst4) : la queue sous -94 dBFS ne paie plus la
  // saturation/DC/gain pleine longueur (buffers jusqu'à 7 s) ; le
  // résultat est identique au-dessus du plancher, silence exact après
  const limit = audibleLimit(out, sr, 0.05);
  for (let i = 0; i < limit; i++) {
    const x0 = out[i];
    dcY = x0 - dcX + 0.998 * dcY;
    dcX = x0;
    const x = dcY;
    lpY = x + lpA * (lpY - x);
    // légère asymétrie (v4) : harmoniques paires de corps, zéro exact
    // à silence, crête renormalisée juste après donc bornée.
    const y = x + 0.16 * (Math.tanh(1.8 * lpY + 0.06) - tanhBias);
    out[i] = y;
    const ay = Math.abs(y);
    if (ay > maxPre) maxPre = ay;
  }
  if (limit < out.length) out.fill(0, limit);
  // a 1.5 ms fade in (no click), 40 ms fade out at the end of the render
  const fin = Math.round(0.0015 * sr);
  for (let i = 0; i < fin && i < out.length; i++) out[i] *= i / fin;
  const fout = Math.min(out.length, Math.round(0.09 * sr));
  for (let i = 0; i < fout; i++) out[out.length - 1 - i] *= i / fout;
  if (opts.kneeRatio !== undefined && maxPre > 0) {
    const thr = maxPre * clamp(opts.kneeRatio, 0.3, 0.9);
    const span = Math.max(1e-6, maxPre - thr);
    for (let i = 0; i < limit; i++) {
      const x = out[i]; const ax = Math.abs(x);
      if (ax > thr) out[i] = Math.sign(x) * (thr + span * Math.tanh((ax - thr) / span));
    }
    maxPre = thr + span * Math.tanh(1);
  }
  // compensation de registre : -2 dB/octave au-dessus de MIDI 72, au lieu
  // du pic constant 0,85 qui rendait les aigus aussi forts que le médium
  // (la mélodie aiguë écrasait tout, effet comptine).
  // Niveau de couche : avant, crête 0,85 à toute vélocité et RMS parfois
  // inversé (doux plus « gros » que fort, mesuré piano/bell/marimba).
  // La couche porte maintenant une part de dynamique (le gain de lecture
  // fait le reste) : accent +1 dB.
  // lot inst2, mesuré : à crête normalisée, le fort (plus de transitoire
  // aigu = facteur de crête plus haut) sortait en RMS SOUS le doux
  // (epiano -1,5 dB, piano/bell/harp -0,5..-1 dB doux→fort) : dynamique
  // inversée, tell de synthèse. Courbe plus creuse : le doux recule de
  // ~1,7 dB, le fort ne bouge pas, le RMS suit enfin le jeu.
  const layerGain = (0.44 + 0.56 * Math.pow(bright, 1.25)) * (opts.articulation === 'accent' ? 1.12 : 1);
  const peak = Math.min(0.92, 0.85 * layerGain
    * Math.pow(10, ((opts.levelDb ?? 0) + (bright - 0.5) * (opts.dynDb ?? 0)
      - (2 * Math.max(0, midi - 72)) / 12) / 20));
  // les fondus d'entrée/sortie ne peuvent que baisser la crête :
  // maxPre reste une borne sûre, le niveau final est inchangé à
  // l'échantillon de crête près (hors fondu, cas général)
  if (maxPre > 0) {
    let gain = peak / maxPre;
    if (opts.rmsNorm) {
      let e = 0;
      for (let i = 0; i < limit; i++) e += out[i] * out[i];
      const rmsPre = Math.sqrt(e / Math.max(1, out.length));
      if (rmsPre > 0) {
        // lot inst8, mesuré : le cap peak*1,25 défaisait la cible RMS
        // dans l'aigu (compensation de registre de la crête) — qanun/
        // kora/clav à MIDI 84 sortaient plus faibles en fort qu'en
        // moyen (-0,5 à -1,4 dB par pas de couche). La cible RMS est
        // le niveau perçu ; seul le plafond absolu 0,92 borne le gain.
        gain = opts.rmsNorm / rmsPre;
        if (gain * maxPre > 0.92) {
          // crête qui empêche d'atteindre la cible (bark epiano,
          // attaque musicbox/glockenspiel : RMS fort SOUS le moyen
          // mesuré) : genou doux sur les seules crêtes, seuil d'autant
          // plus bas que le déficit est grand — comme le limiteur
          // d'une prise réelle, pas un drive permanent. Une passe,
          // uniquement sur les notes plafonnées.
          const ratio = (0.92 / maxPre) * rmsPre / opts.rmsNorm;
          const thr = maxPre * clamp(ratio * ratio, 0.3, 0.72);
          const span = Math.max(1e-6, maxPre - thr);
          let e2 = 0; let peak2 = 0;
          for (let i = 0; i < limit; i++) {
            const x = out[i]; const ax = Math.abs(x);
            const y = ax <= thr ? x
              : Math.sign(x) * (thr + span * Math.tanh((ax - thr) / span));
            out[i] = y; e2 += y * y;
            const ay = Math.abs(y); if (ay > peak2) peak2 = ay;
          }
          const rms2 = Math.sqrt(e2 / Math.max(1, out.length));
          gain = Math.min(opts.rmsNorm / Math.max(1e-9, rms2), 0.92 / Math.max(1e-9, peak2));
        }
      }
    }
    for (let i = 0; i < limit; i++) out[i] *= gain;
  }
  return out;
}

/**
 * Caisse derrière la lame : résonateurs de corps pilotés par la note
 * (avant : sinus 205/315/395 Hz identiques, en phase, pour toutes les
 * notes et toutes les familles — un « boum » de synthèse reconnaissable)
 * + bruit de résonateur très court.
 */
function addBody(
  out: Float32Array, sr: number, seed: number, amount = 1, tubeHz = 0,
  jitterSeed = 0, v?: Variation, kind = 'body',
): void {
  // lot inst-suite : corps jitteré par prise (familles lames ciblées) —
  // fréquences ±4 %, gains ×0,6..1,45, tube ±1,5 %/×0,6..1,4 : la
  // caisse/calebasse ne répond jamais deux fois à l'identique, et le
  // tube désaccordé d'un cheveu bat contre le fondamental autrement
  // à chaque coup. Sans jitterSeed : corps historique inchangé.
  // Lot inst11 : en pool, le jitter du tube/corps est stratifié
  // (dims 5-8, pas de 3 entre prises adjacentes) — en tirage libre,
  // la phase du tube Q16 désaccordé ±5 % recollait les paires
  // adjacentes malgré l'écart de phase du fondamental (marimba
  // prises 2-3 : phases mesurées -0,64/-0,74 rad, corr 0,91, alors
  // que la grille les sépare de 0,78 rad). Part stratifiée 85-100 %,
  // résidu libre par mode pour ne pas sonner mécanique.
  const jr = jitterSeed ? new Rng(jitterSeed) : null;
  const strat = (dim: number, raw01: number, share: number): number => {
    if (!v) return raw01;
    const u = poolU(v, `${kind}body`, dim, raw01);
    return u === null ? raw01 : share * u + (1 - share) * raw01;
  };
  // lot inst14 : caisse mbira/xylophone jitterée plus large (les
  // modes 205/315/470 Hz communs recollaient les adjacentes) ;
  // autres familles bit-identiques
  const softBody = kind === 'mbira' || kind === 'xylophone' || kind === 'bell' || kind === 'gender' || kind === 'handpan'; // lot inst19
  const jf = () => {
    if (!jr) return 1;
    const raw = jr.float(0.96, 1.04);
    const u = strat(6, (raw - 0.96) / 0.08, 0.85);
    return softBody ? 0.925 + 0.15 * u : 0.96 + 0.08 * u;
  };
  const jg = () => {
    if (!jr) return 1;
    const raw = jr.float(0.6, 1.45);
    const u = strat(8, (raw - 0.6) / 0.85, 0.85);
    return softBody ? 0.42 + 1.3 * u : 0.6 + 0.85 * u;
  };
  const modes = [
    { f: 205 * jf(), q: 9, gain: 0.5 * amount * jg() },
    { f: 315 * jf(), q: 11, gain: 0.34 * amount * jg() },
    { f: 470 * jf(), q: 13, gain: 0.2 * amount * jg() },
  ];
  // tube résonateur accordé sur la note (marimba/vibraphone/celesta) :
  // il renforce le fondamental et allonge sa queue, comme le vrai tube.
  if (tubeHz > 40) {
    // lot inst7 : tube désaccordé ±3 % et gain ×0,5-1,6 par prise —
    // à ±1,5 % le tube marimba re-verrouillait la phase du
    // fondamental à chaque coup (corrélation 0,60 à MIDI 60 malgré
    // le geste, contre 0,29 à MIDI 48 loin des modes de caisse)
    const tfRaw = jr ? jr.float(0.95, 1.05) : 1;
    const tgRaw = jr ? jr.float(0.35, 1.8) : 1;
    // lot inst17 : tube gender/vibraphone désaccordé/gain plus
    // dispersés en pool — le tube f0 Q16 re-verrouillait la phase
    // du fondamental (gender moyRR 0,51, vibraphone 0,48 restants)
    const wideTube = (kind === 'gender' || kind === 'vibraphone') && v?.pool !== undefined;
    modes.push({
      f: tubeHz * (jr ? wideTube ? 0.92 + 0.16 * strat(5, (tfRaw - 0.95) / 0.1, 1)
        : 0.95 + 0.1 * strat(5, (tfRaw - 0.95) / 0.1, 1) : 1), q: 16,
      gain: 0.38 * amount * (jr ? wideTube ? 0.22 + 1.68 * strat(7, (tgRaw - 0.35) / 1.45, 1)
        : 0.35 + 1.45 * strat(7, (tgRaw - 0.35) / 1.45, 1) : 1),
    });
  }
  addResonantBody(out, sr, modes);
  addClick(out, sr, 40, 850, 0.012 * amount, seed);
}

// ------------------------------------------------------------------ piano

/**
 * Coefficient d'inharmonicité B du piano (f_n = n·f0·√(1+B·n²)) :
 * cordes filées graves et aigus courts plus raides, médium plus souple.
 * Ordres de grandeur publiés : ~5·10⁻⁵ à 10⁻³ selon registre/instrument.
 */
export function pianoInharmonicityB(midi: number): number {
  const m = clamp(midi, 12, 115);
  return clamp(0.00007 * Math.pow(2, ((m - 42) / 12) * 1.15), 0.00003, 0.004);
}

function piano(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(5.2 - (midi - 36) * 0.055, 1.4, 5);
  const out = new Float32Array(Math.round(dur * sr));
  const B = pianoInharmonicityB(midi);
  const detune = midi < 40 ? [-0.7, 0.7] : [-1.1, 0.15, 1.2];
  const maxN = Math.max(1, Math.min(40, Math.floor((sr * 0.44) / f0), Math.floor(13000 / f0)));
  // Geste seedé (lot inst7) : le piano était la famille la plus clone
  // restante (corrélation moyenne 0,66 entre 8 prises à MIDI 60/0,66,
  // 0,72 en doux, paires à 0,97) — aucun geste, seules les micro-
  // variations communes. Un vrai coup varie par la dureté effective
  // du feutre (contact ∝ force^-1/4, Hall/Askenfelt), le point exact
  // du marteau (les partiels à nœud près du point de frappe bougent
  // le plus), la balance des 2-3 cordes de l'unisson (le marteau ne
  // les touche jamais à égalité) et leur désaccord relatif, qui
  // règle le battement de la queue. Tout est seedé, déterministe.
  const gest = gesture(v.seed, 'piano', v.take, v.baseSeed, v.pool);
  // lot inst16 : audit 34 familles, piano pire enchaînée du catalogue
  // (moyRR 0,58-0,67 toutes couches/racines) — les phases des
  // partiels supérieurs restaient bornées ±0,85 rad (modePhase) et
  // la phase fondamentale réduite ×0,75 : en pool de 4, l'écart de
  // grille ne valait que ~1,16 rad et le corps restait verrouillé.
  // En pool : phase fondamentale pleine, rotation commune stratifiée
  // des partiels supérieurs (upperPhaseOffset, comme les lames
  // inst11) + dispersion de phase par partiel élargie, balance
  // d'unisson/feutre/point de marteau plus dispersés. Hors pool :
  // historique inchangé.
  const inPool = v.pool !== undefined;
  const upPhase = upperPhaseOffset(v, 'piano');
  const srng = new Rng((v.seed ^ 0x7069) >>> 0);
  // feutre non linéaire : doux = contact long, spectre rond ; fort =
  // feutre qui se raidit, contact court, partiels aigus en force.
  const rolloff = (1.8 - bright * 0.85) * (inPool ? srng.float(0.86, 1.14) : srng.float(0.92, 1.08));
  const contactFc = (1600 + 9500 * bright * bright) * gest.hardnessMul;
  const strike = 1 / 7.6 + v.strikeJitter + (inPool ? srng.float(-0.026, 0.026) : srng.float(-0.016, 0.016)); // marteau vers 1/8 de la corde
  const base = clamp(5.5 * Math.pow(261.6 / f0, 0.55), 0.8, 12) * v.decayMul * (0.92 + bright * 0.16);
  const modes: Mode[] = [];
  detune.forEach((cents, stringIdx) => {
    // balance et désaccord de chaque corde de l'unisson, par prise :
    // la corde dominante reste proche de f0 (hauteur perçue stable),
    // les autres s'écartent — battement propre à chaque coup
    const stringGain = inPool ? srng.float(0.58, 1.42) : srng.float(0.72, 1.28);
    const stringCents = cents + (inPool ? srng.float(-1.7, 1.7) : srng.float(-0.9, 0.9)) * (stringIdx === 0 ? 0.4 : 1);
    const dt = Math.pow(2, (stringCents + v.detuneCents * 0.4) / 1200);
    for (let n = 1; n <= maxN; n++) {
      // coût rendu (lot inst3) : au-delà du 16e partiel, le battement
      // des 3 cordes désaccordées n'est plus audible (t60 court,
      // amplitude faible) mais coûtait 2/3 des modes aigus. Une seule
      // corde centrale y porte l'énergie totale (amplitude inchangée
      // en somme) : ~-30 % de modes, spectre mesuré inchangé.
      if (n > 16 && stringIdx !== detune.length - 1) continue;
      const fn = n * f0 * Math.sqrt(1 + B * n * n) * dt;
      // balance des partiels par prise (point de marteau + feutre) :
      // fondamental presque stable, partiels supérieurs dispersés
      const j = modeJitter(v.seed + stringIdx * 271, n);
      const a = ((Math.abs(Math.sin(Math.PI * n * strike)) + 0.08) / Math.pow(n, rolloff))
        * contactGain(fn, contactFc) * stringGain
        * (n === 1 ? 1 + (j.amp - 1) * 0.3 : 1 + (j.amp - 1) * (inPool ? 1.3 : 0.85))
        / (n > 16 ? 1 : detune.length);
      const t60 = (base / (1 + 0.045 * Math.pow(n, 1.6) * (1 + bright * 0.25)))
        * (n === 1 ? 1 : j.t60);
      // double décroissance (compound decay) : chute rapide couplée à la
      // table, puis queue lente des cordes désaccordées — le « chant »
      // du piano, absent d'une exponentielle unique. Surtout les graves
      // partiels ; les aigus meurent d'un bloc. Part lente seedée par
      // prise (couplage corde/table selon l'angle du coup).
      modes.push({
        f: fn, a, t60: t60 * 0.5 * (n === 1 ? gest.promptMul ** 0.7 : 1),
        t60Slow: t60 * 2.1,
        slowMix: clamp((0.42 / (1 + n * 0.22)) * (0.6 + gest.slowMix), 0.03, 0.55),
        // phase du fondamental seedée (lot inst7) : instant/point de
        // contact du marteau, commune aux cordes de l'unisson à un
        // cheveu près — sans elle le corps de note restait corrélé
        // 0,64 malgré le geste (même leçon que fundPhase des lames)
        ...(n === 1
          ? { phase: gest.fundPhase * (inPool ? 1 : 0.75) + stringIdx * 0.12 }
          : inPool ? { phase: modePhase(fn, v.phaseSeed) * 2.1 + upPhase } : {}),
      });
    }
  });
  // modes longitudinaux (compression le long de la corde) : partiels
  // inharmoniques aigus, brefs, surtout quand on frappe fort
  modes.push(
    { f: f0 * 6.31, a: 0.012 + bright * 0.03, t60: 0.22 },
    { f: f0 * 12.9, a: 0.006 + bright * 0.018, t60: 0.1 },
    // duplex / segment sympathique : halo aigu très faible et long
    // lot inst16 : niveau/phase du duplex dispersés en pool (halo
    // sympathique jamais amorcé pareil d'un coup à l'autre)
    { f: f0 * 4.02, a: inPool ? 0.004 + ((v.phaseSeed >> 4) % 1000) / 1000 * 0.016 : 0.01, t60: base * 0.7, ...(inPool ? { phase: upPhase * 0.7 } : {}) },
    { f: f0 * 8.05, a: 0.005, t60: base * 0.45 },
  );
  addModes(out, sr, modes, v.phaseSeed);
  // bruits de jeu : feutre (grave, suit la force), excitation de corde
  // (bande aiguë, quasi absente en doux), mécanique de touche discrète
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  // bruits de jeu seedés en couleur (lot inst7) : thump de marteau et
  // mécanique ne partagent ni coupure ni durée d'une prise à l'autre
  const nrng = new Rng((v.seed ^ 0x6e70) >>> 0);
  addClick(out, sr, (16 + bright * 8) * nrng.float(0.7, 1.4),
    (420 + bright * 500) * nrng.float(0.65, 1.5),
    (0.03 + bright * 0.055) * nm * nrng.float(0.7, 1.35), v.seed * 7 + 11);
  addClick(out, sr, 5 + bright * 4, (2600 + bright * 3800) * gest.hardnessMul,
    (0.004 + bright * bright * 0.05) * nm, v.seed * 13 + 7, 1400);
  addClick(out, sr, nrng.float(18, 38), nrng.float(200, 460), 0.012 * nm, v.seed * 17 + 3);
  addExcitationAir(out, sr, bright, v, 0.8, art === 'legato', f0);
  // table d'harmonie : résonateurs pilotés par la note (bas-médium),
  // jitterés par prise (lot inst7 : mêmes 4 fréquences fixes avant)
  const brng = new Rng((v.seed ^ 0x626f) >>> 0);
  addResonantBody(out, sr, [
    { f: 98 * brng.float(0.96, 1.04), q: 7, gain: 0.32 * v.bodyMul * brng.float(0.65, 1.4) },
    { f: 185 * brng.float(0.96, 1.04), q: 9, gain: 0.42 * v.bodyMul * brng.float(0.65, 1.4) },
    { f: 325 * brng.float(0.96, 1.04), q: 11, gain: 0.3 * v.bodyMul * brng.float(0.65, 1.4) },
    { f: 540 * brng.float(0.96, 1.04), q: 13, gain: 0.16 * v.bodyMul * brng.float(0.65, 1.4) },
  ]);
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed, dynDb: 1.5,
    rmsNorm: rmsNormFor('piano', midi, bright),
    kneeRatio: 0.84 - bright * 0.24, // lot inst16 : crest fort contenu (médian 14,1 après v1)
  });
}

// ------------------------------------------------------------------ electric piano

function epiano(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  // Tine + tonebar (diapason asymétrique), pas un FM sinus : modes de
  // cantilever inharmoniques 6,27 / 17,55 qui meurent vite (l'attaque
  // « cloche »), fondamental couplé au tonebar (paire battante, double
  // décroissance), puis micro magnétique non linéaire : le bark naît de
  // l'amplitude du tine dans le champ, donc il s'éteint avec la note.
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(4.2 - (midi - 48) * 0.045, 1.2, 4.5);
  const out = new Float32Array(Math.round(dur * sr));
  const t60 = clamp(3.4 * Math.pow(261.6 / f0, 0.45), 0.7, 6) * v.decayMul;
  // geste seedé (lot inst4, répétitions corrélées 0,78 avant, RMS
  // ×1,43 entre prises) : dureté du marteau, fente tine/tonebar et
  // part du tonebar varient par prise comme un vrai coup
  const gest = gesture(v.seed, 'epiano', v.take, v.baseSeed, v.pool);
  const contactFc = (900 + 9000 * bright * bright) * gest.hardnessMul;
  // lot inst17 : crest fort médian 16,5/max 21,7 (en hausse
  // inst16) — cause : promptMul**1,6 descendait à 0,23 et slowMix
  // à 0,08 sur certaines prises, corps quasi vide sous un pic
  // d'attaque plein (crest = pic/RMS sur tout le buffer). Plancher
  // d'enveloppe : le tine couplé au tonebar soutient toujours.
  const modes: Mode[] = [
    { f: f0, a: 1 + bright * 0.55, t60: t60 * 0.42 * (0.62 + 0.52 * gest.promptMul) ** 1.6, t60Slow: t60 * (1.2 + bright * 0.45) * (0.9 + gest.slowMix), slowMix: 0.3 + 0.45 * gest.slowMix, phase: gest.fundPhase }, // lot inst18 : planchers relevés (crest fort max 17,8 restant)
    // tonebar : fente seedée 2,5-8 cents, part seedée (battement propre à la prise)
    // lot inst16 : part/décroissance tonebar dispersées en libre en
    // pool (le battement tine/tonebar tenait le corps, moyRR 0,45)
    { f: f0 * Math.pow(2, (gest.polCents * 1.9) / 1200), a: 0.8 * gest.polMix, t60: t60 * 0.8, t60Slow: t60 * 1.5, slowMix: 0.42, phase: gest.polPhase }, // lot inst17 : sustain tonebar
    // lot inst16 : centroïde d'attaque plat mesuré (265→311 Hz
    // doux→fort à MIDI 60, HF 0,07 % en fort) — le fondamental
    // écrasait les modes de tine ; modes supérieurs relevés en fort
    // (le bark d'un vrai Rhodes est spectral, pas qu'un clic)
    { f: f0 * 2.001, a: (0.1 + bright * 0.22) * contactGain(f0 * 2, contactFc), t60: t60 * 0.5 },
    { f: f0 * 2 * Math.pow(2, (gest.polCents * 2.4) / 1200), a: 0.16 * gest.polMix, t60: t60 * 0.38, phase: gest.polPhase },
    { f: f0 * 3.02, a: (0.02 + bright * 0.2) * contactGain(f0 * 3, contactFc), t60: 0.5 },
    { f: f0 * 6.27, a: (0.03 + bright * 0.40) * contactGain(f0 * 6.27, contactFc), t60: 0.16 }, // lot inst17 : bark spectral, pas x² (0,44 essayé : crest max 17,6→18,3, rejeté)
    { f: f0 * 17.55, a: (0.01 + bright * 0.1) * contactGain(f0 * 17.55, contactFc), t60: 0.05 },
  ];
  // frappe du marteau sur le tine : balance des modes seedée (lot
  // inst3, répétitions corrélées 0,956 avant — quasi clones)
  // lot inst16 : phases des modes supérieurs dispersées essayées,
  // crest fort 17,2→22,2 mesuré, rejetées (alignement de crête)
  for (const m of modes) {
    const j = modeJitter(v.seed, m.f / f0);
    // lot inst4 : dispersion renforcée (paire de graines 42/43 encore
    // corrélée 0,89 malgré une moyenne de 0,27 sur 8 prises)
    m.a *= m.f > f0 * 1.4 ? 1 + (j.amp - 1) * 1.5 : j.amp;
    m.t60 *= j.t60 ** 2;
    if (m.t60Slow) m.t60Slow *= j.t60;
    if (m.f > f0 * 1.4) m.f *= Math.pow(2, (j.amp - 1) * 14 / 1200);
  }
  addModes(out, sr, modes, v.phaseSeed);
  applyContactRamp(out, sr, gest.contactMs * (0.85 + bright * 0.55)); // lot inst18 : feutre fort, pic étalé (crest)
  // micro : asymétrie (harmoniques paires) ∝ amplitude instantanée —
  // fort = bark à l'attaque qui fond dans un sustain presque pur
  let env = 0;
  const envK = Math.exp(-1 / (0.09 * sr));
  const bark = (0.04 + bright * bright * 0.17) * (0.65 + gest.polMix); // lot inst17/18 : bark fort redescendu (x² aiguise le pic, crest) ; relevé essayé inst16, crest 23,8, rejeté
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    env = Math.max(Math.abs(x), env * envK);
    out[i] = x + bark * env * x * x + 0.12 * bark * env * env * x * x * x;
  }
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  // lot inst16 : clic redescendu (crest fort médian 17,2/max 20,4
  // mesurés à MIDI 60, pire du catalogue) + genou d'attaque ci-dessous
  addClick(out, sr, 7, 2400 + bright * 2600, (0.08 + bright * 0.06) * nm, v.seed * 19 + 5, 700);
  addClick(out, sr, 18, 380, 0.16 * nm, v.seed * 23 + 9); // marteau néoprène / mécanique
  addGestureNoise(out, sr, 'epiano', f0, bright, v);
  addExcitationAir(out, sr, bright, v, 1.05, art === 'legato', f0); // lot inst16 : air redescendu (crête), plancher air testé
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed, levelDb: -3.5 + bright * 3,
    rmsNorm: rmsNormFor('epiano', midi, bright),
    kneeRatio: 0.86 - bright * 0.26, // lot inst18 : genou d'attaque (inst16 rejeté avant planchers inst17/18)
  });
}

/** Wurlitzer: a steel reed near a pickup, more odd harmonics, a growl when struck hard. */
function wurli(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  // Anche d'acier frappée + micro électrostatique : harmoniques plutôt
  // impaires, mode d'anche inharmonique bref, growl d'ampli ∝ amplitude
  // (il s'éteint avec la note, pas un drive constant de preset).
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(3 - (midi - 48) * 0.035, 1, 3.4);
  const out = new Float32Array(Math.round(dur * sr));
  const t60 = clamp(2.4 * Math.pow(261.6 / f0, 0.45), 0.6, 4.5) * v.decayMul;
  // lot inst4 : aucun jitter de modes avant (répétitions 0,81, les
  // plus clones des claviers) — balance d'anche seedée par prise,
  // dureté de marteau et fondamentale dédoublée (anche + résonance)
  const gest = gesture(v.seed, 'wurli', v.take, v.baseSeed, v.pool);
  // lot inst18 : wurli moyRR 0,43, pire 0,68 à 84 doux — phases des
  // modes supérieurs bornées ±0,85 rad et balance d'anche serrée,
  // le corps harmonique restait verrouillé (même cause que piano
  // inst16). En pool : rotation commune des modes supérieurs +
  // dispersion de phase/balance élargies, rotation temporelle et
  // étouffoir en cours de note ci-dessous. Hors pool inchangé.
  const upPhase = upperPhaseOffset(v, 'wurli');
  const contactFc = (1200 + 6500 * bright * bright) * gest.hardnessMul;
  const modes: Mode[] = [];
  for (let n = 1; n <= 9; n++) {
    const odd = n % 2 === 1;
    const j = modeJitter(v.seed, n);
    modes.push({
      // lot inst8 : modes supérieurs désaccordés par prise comme les
      // lames (wurli paires consécutives corrélées 0,95 mesurées)
      f: f0 * n * Math.sqrt(1 + 0.0004 * n * n)
        * (n > 1 ? Math.pow(2, ((j.amp - 1) * (v.pool !== undefined ? 24 : 16)) / 1200) : 1), // lot inst19
      a: (odd ? 1 : 0.38) / Math.pow(n, 1.35 - bright * 0.6) * contactGain(f0 * n, contactFc)
        * (n === 1 ? 1 + (j.amp - 1) * 0.3 : v.pool !== undefined ? 1 + (j.amp - 1) * 1.5 : j.amp),
      t60: (t60 / (1 + 0.35 * (n - 1))) * (n === 1 ? 0.55 * gest.promptMul : v.pool !== undefined ? j.t60 ** 2.2 : j.t60),
      t60Slow: n === 1 ? t60 * 1.3 : undefined,
      slowMix: n === 1 ? gest.slowMix : 0,
      phase: n === 1 ? gest.fundPhase
        : v.pool !== undefined ? modePhase(f0 * n, v.phaseSeed) * 2.1 + upPhase : undefined,
    });
  }
  modes.push({
    f: f0 * Math.pow(2, gest.polCents / 1200), a: 0.5 * gest.polMix,
    t60: t60 * 0.4, phase: gest.polPhase,
  });
  modes.push({ f: f0 * 5.9, a: (0.03 + bright * 0.14) * contactGain(f0 * 5.9, contactFc), t60: 0.12 });
  addModes(out, sr, modes, v.phaseSeed);
  rotateModes(out, sr, f0, v, 'wurli', 0.6); // lot inst18 (rotation dosée 0,25 essayée : moyRR 0,38→0,63, rejetée)
  applyContactRamp(out, sr, gest.contactMs);
  let env = 0;
  const envK = Math.exp(-1 / (0.07 * sr));
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    env = Math.max(Math.abs(x), env * envK);
    const drive = 1 + (0.25 + bright * 1.5) * Math.min(1, env * 1.6);
    out[i] = Math.tanh(x * drive) / Math.tanh(1 + (0.25 + bright * 1.5) * 0.8);
  }
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, 6, 2200 + bright * 2400, (0.14 + bright * 0.16) * nm, v.seed * 29 + 4, 600);
  addClick(out, sr, 20, 340, 0.03 * nm, v.seed * 31 + 8);
  addGestureNoise(out, sr, 'wurli', f0, bright, v);
  addExcitationAir(out, sr, bright, v, 1.1, art === 'legato', f0);
  applyDamping(out, sr, v, 'wurli', dur); // lot inst18 : étouffoir feutre
  if (v.pool !== undefined) {
    // lot inst18 : anches voisines sympathiques + rebond de marteau
    // en pool, renforcés dans le grave (pire paire 0,72-0,75 à
    // MIDI 36 : fondamental quasi seul, période longue)
    const lowReg = clamp((60 - midi) / 24, 0, 1);
    const srng = new Rng((v.seed ^ 0x7379) >>> 0);
    // voisines stratifiées essayées inst18 : pire 36 0,75→0,78, rejetées
    addModes(out, sr, [0.944, 1.059].map((r) => ({
      f: f0 * r * Math.pow(2, srng.float(-6, 6) / 1200),
      a: 0.16 * srng.float(0.3, 1.3) * (0.85 + bright * 0.3) * (1 + lowReg * 0.9), // lot inst19
      t60: dur * srng.float(0.14, 0.38),
      phase: srng.float(-Math.PI, Math.PI),
    })), v.phaseSeed);
    const rrng = new Rng((v.seed ^ 0x7262) >>> 0);
    const uReb = poolU(v, 'wurlireb', 16, rrng.next());
    const rebGain = (0.03 + (uReb ?? 0.5) * 0.14) * (1 + lowReg * 0.8); // lot inst19
    const reb = new Float32Array(Math.min(out.length, Math.round(sr * 0.4)));
    addModes(reb, sr, [
      { f: f0, a: rebGain, t60: dur * 0.3, phase: rrng.float(-Math.PI, Math.PI) },
      { f: f0 * 3, a: rebGain * 0.35, t60: dur * 0.1, phase: rrng.float(-Math.PI, Math.PI) },
    ], v.phaseSeed);
    applyContactRamp(reb, sr, gest.contactMs);
const delay = Math.round((rrng.float(30, 95) / 1000) * sr);
    for (let i = 0; i < reb.length && delay + i < out.length; i++) out[delay + i] += reb[i];
  }
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed, levelDb: -6, dynDb: -4.5,
    rmsNorm: rmsNormFor('wurli', midi, bright),
  });
}

// ------------------------------------------------------------------ bars and tines

type BarKind = 'bell' | 'celesta' | 'musicbox' | 'kalimba' | 'marimba' | 'vibraphone' | 'steelpan';

function bars(midi: number, bright01: number, sr: number, kind: BarKind, v: Variation, art: ModelArticulation): Float32Array {
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(523.25 / f0, 0.35);
  let modes: Mode[];
  let dur: number;
  let click: [number, number, number, number];
  // avant : 0,45..1,0 — mesuré marimba centroïde identique doux/fort.
  // Le maillet doux ne réveille presque que le fondamental.
  // Lot inst3 : centroïde doux→fort seulement ×1,13–1,27 sur les lames
  // et corps quasi sinus (énergie >2,2·f0 à -37..-45 dB après 150 ms,
  // centroïde = f0 exact) : pente de contact plus franche et modes
  // supérieurs renforcés/allongés ci-dessous, par famille.
  const bright = 0.16 + 1.2 * Math.pow(bright01, 1.15);
  switch (kind) {
    case 'bell':
      // a glockenspiel-like bar with a bell's octave: shimmering, long
      dur = clamp(3.2 * reg, 1.2, 4);
      modes = [
        { f: f0 * 0.5, a: 0.06, t60: 3.8 * reg },
        { f: f0, a: 1, t60: 3.2 * reg },
        { f: f0 * 2.0, a: 0.16 * bright, t60: 1.8 * reg },
        { f: f0 * 2.756, a: 0.42 * bright, t60: 1.1 * reg },
        { f: f0 * 5.404, a: 0.2 * bright, t60: 0.45 * reg },
        { f: f0 * 8.933, a: 0.08 * bright, t60: 0.2 * reg },
        { f: f0 * 13.34, a: 0.035 * bright, t60: 0.09 * reg },
      ];
      click = [4, 5200, 0.04 * bright, 1600];
      break;
    case 'musicbox':
      // a steel comb tine, plucked
      dur = clamp(2.2 * reg, 0.8, 2.6);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 6.27, a: 0.34 * bright, t60: 0.5 * reg },
        { f: f0 * 17.55, a: 0.1 * bright, t60: 0.14 },
        { f: f0 * 34.4, a: 0.03 * bright, t60: 0.05 },
      ];
      click = [3, 5600, 0.05 * bright, 2200];
      break;
    case 'kalimba':
      // a tine on a wooden box
      dur = clamp(1.8 * reg, 0.7, 2.4);
      modes = [
        { f: f0, a: 1, t60: 1.5 * reg },
        { f: f0 * 2.02, a: 0.16 * bright, t60: 0.7 * reg },
        // overtone de lamelle : présent et pas trop bref, sinon le
        // fort reste aussi sombre que le doux (centroïde ×1,10 mesuré)
        { f: f0 * 5.8, a: 0.74 * bright, t60: 0.44 },
        { f: f0 * 14.9, a: 0.11 * bright, t60: 0.1 },
      ];
      click = [5, 4000, 0.06 * bright, 0];
      break;
    case 'celesta':
      // hammered steel plates over wooden resonators: a softer, shorter bell
      dur = clamp(2.2 * reg, 0.9, 2.8);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 2.0, a: 0.46 * bright, t60: 1.15 * reg },
        { f: f0 * 3.9, a: 0.24 * bright, t60: 0.5 * reg },
        { f: f0 * 6.8, a: 0.06 * bright, t60: 0.16 * reg },
      ];
      click = [5, 3500, 0.05 * bright, 0];
      break;
    case 'vibraphone':
      // aluminium bars tuned 1:4:10, long sustain (the motor is added below)
      dur = clamp(4 * reg, 1.6, 5);
      modes = [
        { f: f0, a: 1, t60: 4 * reg },
        { f: f0 * 3.93, a: 0.34 * bright, t60: 0.9 * reg },
        { f: f0 * 9.02, a: 0.05 * bright, t60: 0.2 * reg },
        { f: f0 * 16.1, a: 0.015 * bright, t60: 0.06 * reg },
      ];
      click = [4, 3000, 0.04 * bright, 0];
      break;
    case 'steelpan':
      // a hammered note area of a steel drum: almost harmonic partials, a bright strike
      dur = clamp(2 * reg, 0.8, 2.6);
      modes = [
        { f: f0, a: 1, t60: 1.6 * reg },
        { f: f0 * 2.004, a: 0.6 * bright, t60: 1.1 * reg },
        { f: f0 * 2.997, a: 0.3 * bright, t60: 0.6 * reg },
        { f: f0 * 4.01, a: 0.14 * bright, t60: 0.35 * reg },
        { f: f0 * 5.02, a: 0.06 * bright, t60: 0.2 * reg },
      ];
      click = [6, 2200, 0.07 * bright, 0];
      break;
    default:
      // a rosewood bar tuned 1:4:10 over its resonator tube
      dur = clamp(1.4 * reg, 0.5, 2);
      modes = [
        { f: f0, a: 1, t60: 1.2 * reg },
        // mode 4x de la lame accordée 1:4:10 : présent à l'attaque
        // réelle ~150-300 ms, pas 50 ms — avant, sinus pur dès 100 ms
        { f: f0 * 3.98, a: 0.66 * bright, t60: 0.38 * reg },
        { f: f0 * 9.86, a: 0.22 * bright, t60: 0.13 },
        { f: f0 * 16.4, a: 0.05 * bright, t60: 0.05 },
      ];
      click = [6, 2500, 0.08 * bright, 0];
  }
  const out = new Float32Array(Math.round(dur * sr));
  // geste d'exécution : marimba/kalimba (lot inst-suite), étendu lot
  // inst4 aux autres lames/lamelles mesurées clones (musicbox 0,89,
  // steelpan 0,83, celesta 0,78, bell/vibraphone 0,62-0,69 et
  // centroïde doux→fort quasi plat musicbox/vibraphone/celesta)
  const gest = gesture(v.seed, kind, v.take, v.baseSeed, v.pool, 1);
  // contact du maillet : dureté par famille, fc monte avec la vélocité
  const hardness = kind === 'bell' || kind === 'musicbox' ? 2600
    : kind === 'steelpan' || kind === 'kalimba' ? 1500 : 680;
  const contactFc = (hardness + 7500 * bright01 * bright01) * gest.hardnessMul;
  const upPhase = upperPhaseOffset(v, kind);
  const shaped: Mode[] = [];
  for (const m of modes) {
    const ratio = m.f / f0;
    // point de frappe seedé : balance des modes par prise (lot inst3)
    const j = modeJitter(v.seed, ratio);
    // lot inst17 : vibraphone moyRR 0,48, centroïde 262→400 —
    // fondamental+tube quasi seuls, modes 4x/10x trop faibles en
    // fort et balance par prise trop serrée (comme gender inst16)
    const vibra = kind === 'vibraphone' || kind === 'bell'; // lot inst18 : bell moyRR 0,42, même traitement lame
    const strike = strikeFactor(ratio, gest.strikeX, bright01, kind === 'bell' ? 0.35 : vibra ? 0.55 : 1); // lot inst19
    const a = m.a * (1 + (j.amp - 1) * (vibra && ratio > 1.4 ? 1.5 : 0.75)) * strike
      // celesta (lot inst7) : pente de brillance des modes supérieurs
      // renforcée — centroïde doux→fort retombé à ×1,176 (seuil ×1,18)
      * (ratio > 1.4
        ? contactGain(m.f, contactFc) * (kind === 'celesta' ? 0.68 + 0.7 * bright01 : kind === 'bell' ? 0.85 + 0.62 * bright01 : vibra ? 0.62 + 0.85 * bright01 : 0.8 + 0.45 * bright01) // lot inst19 // lot inst17 : pente vibraphone
        : 1);
    // décroissances des modes supérieurs plus dispersées par prise
    const decaySpread = ratio > 1.4
      ? modeJitter(v.seed ^ 0x2f6e, ratio).t60 ** 2 : 1;
    const t60 = m.t60 * (vibra && ratio > 1.4 ? j.t60 ** 2.2 : j.t60) * decaySpread * v.decayMul * (0.94 + bright01 * 0.12); // lot inst17
    if (ratio < 1.4 && ratio > 0.7) {
      // fondamental : double décroissance (lame + tube/caisse couplés),
      // dédoublé en deux polarisations pour les familles ciblées
      const fund: Mode = { f: m.f, a, t60: t60 * 0.55, t60Slow: t60 * 1.5, slowMix: 0.32 };
      shaped.push(...polarizedFundamental(fund, gest));
    } else {
      // mode supérieur désaccordé par prise (lot inst7) : les paires de
      // prises lames restaient corrélées jusqu'à 0,98 — les modes aigus
      // tombaient exactement aux mêmes fréquences à chaque coup, alors
      // qu'une lame réelle les fend selon le point et l'angle de frappe.
      // Fondamental intact (hauteur perçue), ±7 cents sur les modes.
      const fMode = ratio > 1.4 ? m.f * Math.pow(2, ((j.amp - 1) * (kind === 'bell' && v.pool !== undefined ? 24 : 16)) / 1200) : m.f; // lot inst19
      shaped.push({ f: fMode, a, t60, phase: modePhase(fMode, v.phaseSeed) * (kind === 'bell' ? 2.1 : 1) + upPhase });
      // paire dédoublée (mode dégénéré fendu par les imperfections de la
      // lame) : battement lent, le « shimmer » des vraies lames/cloches
      if (ratio > 1.8 && a > 0.02) {
        const cents = kind === 'bell' && v.pool !== undefined
          ? 1.2 + ((v.phaseSeed % 1000) / 1000) * 11 : 2.5 + (v.phaseSeed % 40) / 10;
        const fSplit = fMode * Math.pow(2, cents / 1200);
        shaped.push({ f: fSplit, a: a * (kind === 'bell' && v.pool !== undefined ? 0.12 + ((v.phaseSeed >> 3) % 1000) / 1000 * 0.62 : 0.38), t60: t60 * 0.9, phase: modePhase(fSplit, v.phaseSeed) * (kind === 'bell' ? 2.1 : 1) + upPhase });
      }
    }
  }
  addModes(out, sr, shaped, v.phaseSeed);
  if (kind === 'vibraphone' || kind === 'bell') rotateModes(out, sr, f0, v, kind, kind === 'bell' ? 0.6 : 0.5); // lot inst17/18 (dosée 0,25 bell : moyRR 0,30→0,50, rejetée)
  applyContactRamp(out, sr, gest.contactMs);
  // bruit de maillet : feutre/bois selon famille, ∝ vélocité, seedé
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, click[0] + bright01 * 2, click[1] * (0.55 + bright01 * 0.7),
    click[2] * (2.5 + bright01 * 2) * nm / Math.max(0.16, bright), v.seed * 37 + kind.length, click[3]);
  const tube = kind === 'marimba' || kind === 'vibraphone' || kind === 'celesta' ? f0 : 0;
  addBody(out, sr, v.seed * 41 + kind.length,
    (kind === 'marimba' || kind === 'kalimba' ? 1.2 : 0.8) * v.bodyMul, tube,
    (v.seed ^ 0x3d7a) >>> 0, v, kind);
  addGestureNoise(out, sr, kind, f0, bright01, v);
  addExcitationAir(out, sr, bright01, v, 0.75, art === 'legato', f0);
  if ((kind === 'vibraphone' || kind === 'bell') && v.pool !== undefined) {
    // lot inst17/18 : lames voisines sympathiques + rebond de maillet
    // en pool (même composante orthogonale que gender/mbira) — le
    // corps long 1:4:10 + tube restait verrouillé moyRR 0,48
    const srng = new Rng((v.seed ^ 0x7379) >>> 0);
    addModes(out, sr, [0.944, 1.059].map((r) => ({
      f: f0 * r * Math.pow(2, srng.float(-6, 6) / 1200),
      // lot inst18 : voisines bell renforcées dans le grave (pire
      // paire 0,67 à MIDI 36/0,3, fondamental quasi seul)
      a: (kind === 'bell' ? 0.17 : 0.10) * srng.float(0.3, 1.3) * (0.85 + bright01 * 0.3) // lot inst19
        * (kind === 'bell' ? 1 + clamp((60 - midi) / 24, 0, 1) * 0.9 : 1),
      t60: dur * srng.float(0.14, 0.38),
      phase: srng.float(-Math.PI, Math.PI),
    })), v.phaseSeed);
    const rrng = new Rng((v.seed ^ 0x7262) >>> 0);
    const uReb = poolU(v, 'vibraphonereb', 16, rrng.next());
    const rebGain = ((kind === 'bell' ? 0.03 : 0.02) + (uReb ?? 0.5) * (kind === 'bell' ? 0.14 : 0.08)) * (kind === 'bell' ? 1 + clamp((60 - midi) / 24, 0, 1) * 0.8 : 1); // lot inst19
    const reb = new Float32Array(Math.min(out.length, Math.round(sr * 0.4)));
    addModes(reb, sr, [
      { f: f0, a: rebGain, t60: dur * 0.3, phase: rrng.float(-Math.PI, Math.PI) },
      { f: f0 * (kind === 'bell' ? 2.756 : 3.93), a: rebGain * 0.35, t60: dur * 0.1, phase: rrng.float(-Math.PI, Math.PI) }, // lot inst18
    ], v.phaseSeed);
    applyContactRamp(reb, sr, gest.contactMs);
    const delay = Math.round((rrng.float(30, 95) / 1000) * sr);
    for (let i = 0; i < reb.length && delay + i < out.length; i++) out[delay + i] += reb[i];
  }
  if (kind === 'vibraphone') {
    // moteur : vitesse/phase/profondeur seedées par prise (avant :
    // trémolo 5,2 Hz en phase identique à chaque répétition, un
    // métronome de synthèse) ; borné à l'audible (coût)
    const mrng = new Rng((v.seed ^ 0x6d6f) >>> 0);
    const rateRaw = mrng.float(3.8, 6.4);
    const depthRaw = mrng.float(0.18, 0.34);
    const phaseRaw = mrng.float(0, Math.PI * 2);
    // lot inst17 : moteur stratifié en pool (tirages libres, deux
    // prises retombaient au même trémolo et recollaient le corps)
    const uRate = poolU(v, 'vibramotor', 13, (rateRaw - 3.8) / 2.6);
    const uDepth = poolU(v, 'vibramotor', 14, (depthRaw - 0.18) / 0.16);
    const uPhaseM = poolU(v, 'vibramotor', 15, phaseRaw / (Math.PI * 2));
    const rate = uRate === null ? rateRaw : 3.4 + uRate * 3.6;
    const depth = uDepth === null ? depthRaw : 0.12 + uDepth * 0.3;
    const phase = uPhaseM === null ? phaseRaw : uPhaseM * Math.PI * 2;
    const lim = audibleLimit(out, sr, 0);
    for (let i = 0; i < lim; i++) {
      out[i] *= 1 - depth + depth * Math.cos((2 * Math.PI * rate * i) / sr + phase);
    }
  }
  if (kind === 'vibraphone' || kind === 'bell') applyDamping(out, sr, v, kind, dur); // lot inst17/18 : pédale/main
  const levelDb = kind === 'bell' ? 2.5 : kind === 'musicbox' ? 1.5
    : kind === 'marimba' ? -3 : kind === 'vibraphone' ? -3
    : kind === 'kalimba' || kind === 'steelpan' ? -2 : 0;
  // dynamique de couche mesurée (lot inst3) : bell trop plate, celesta trop raide
  const dynDb = kind === 'bell' ? 2 : kind === 'celesta' ? -0.5 : kind === 'marimba' ? 1 : 0;
  return finish(out, sr, midi, {
    bright: bright01, articulation: art, seed: v.seed, levelDb, dynDb,
    rmsNorm: rmsNormFor(kind, midi, bright01),
  });
}

// ------------------------------------------------------------------ plucked strings

type StringKind = 'guitar' | 'nylon' | 'eguitar' | 'harp' | 'koto' | 'harpsichord' | 'clav' | 'pizzicato';

interface StringSpec {
  /** seconds of note at middle C */
  dur: number;
  /** seconds to fall by 60 dB at middle C */
  t60: number;
  /** excitation brightness (Hz) for soft and hard plucks */
  soft: number;
  hard: number;
  /** pluck position along the string (removes those harmonics) */
  pick: number;
  /** raideur de corde 0..1 : dispersion allpass (partiels étirés) */
  stiffness: number;
  /** perte de boucle : 0,5 = moyenne KS classique (sombre vite), bas = acier qui garde ses aigus */
  blend: number;
  /** modes de corps pilotés par la note [Hz, Q, gain] */
  bodyModes?: Array<[number, number, number]>;
  /** resonances of the body or pickup after the string */
  body?: (sr: number) => Biquad[];
}

const STRINGS: Record<StringKind, StringSpec> = {
  guitar: { dur: 3, t60: 4.2, soft: 1700, hard: 6500, pick: 0.14, stiffness: 0.45, blend: 0.42, bodyModes: [[98, 8, 0.5], [196, 10, 0.42], [392, 12, 0.24], [620, 14, 0.12]], body: (sr) => [new Biquad('peaking', 105, 2.5, sr, 5), new Biquad('peaking', 220, 3, sr, 3), new Biquad('highshelf', 4500, 0.7, sr, -3)] },
  nylon: { dur: 3, t60: 3.4, soft: 1100, hard: 3600, pick: 0.2, stiffness: 0.15, blend: 0.5, bodyModes: [[95, 8, 0.55], [200, 10, 0.4], [410, 12, 0.2]], body: (sr) => [new Biquad('peaking', 95, 2.5, sr, 6), new Biquad('highshelf', 3000, 0.7, sr, -6)] },
  eguitar: { dur: 3.6, t60: 6, soft: 2000, hard: 7000, pick: 0.12, stiffness: 0.5, blend: 0.36, body: (sr) => [new Biquad('peaking', 1800, 1.2, sr, 4), new Biquad('lowpass', 5600, 0.8, sr), new Biquad('highpass', 90, 0.7, sr)] },
  harp: { dur: 4.2, t60: 6, soft: 1700, hard: 6200, pick: 0.3, stiffness: 0.35, blend: 0.4, bodyModes: [[110, 7, 0.3], [240, 9, 0.22], [520, 12, 0.1]] },
  koto: { dur: 2.6, t60: 3, soft: 2800, hard: 8500, pick: 0.08, stiffness: 0.55, blend: 0.38, bodyModes: [[300, 9, 0.3], [800, 12, 0.16]], body: (sr) => [new Biquad('peaking', 300, 2, sr, 3), new Biquad('highshelf', 5000, 0.7, sr, -2)] },
  harpsichord: { dur: 2.2, t60: 2.4, soft: 5500, hard: 11000, pick: 0.07, stiffness: 0.7, blend: 0.3, bodyModes: [[250, 9, 0.26], [900, 12, 0.12]], body: (sr) => [new Biquad('peaking', 2500, 1.5, sr, 3)] },
  clav: { dur: 1.2, t60: 0.9, soft: 3800, hard: 10000, pick: 0.1, stiffness: 0.65, blend: 0.32, body: (sr) => [new Biquad('peaking', 1200, 2, sr, 6), new Biquad('highpass', 120, 0.7, sr)] },
  pizzicato: { dur: 1, t60: 0.7, soft: 1400, hard: 4200, pick: 0.25, stiffness: 0.2, blend: 0.48, bodyModes: [[280, 9, 0.45], [480, 11, 0.28], [1200, 14, 0.1]], body: (sr) => [new Biquad('peaking', 2700, 1, sr, 4), new Biquad('highshelf', 5000, 0.7, sr, -5)] },
};

interface PluckOpts {
  stiffness?: number; // 0..1 dispersion
  blend?: number; // perte de boucle (0,5 = KS classique)
  bright?: number; // 0..1 vélocité : excitation + perte
  /** part de bruit d'onglet/médiator dans l'excitation, seedée par prise */
  exciteMul?: number;
  /**
   * Rotation de l'excitation initiale, en fraction de période
   * (lot inst7) : le relâcher du doigt n'est jamais instantané ni
   * synchrone — la phase du fondamental varie d'une prise à l'autre.
   * Sans elle, le triangle de déplacement verrouillait la forme
   * d'onde en doux (pizzicato 0,92 de corrélation malgré le geste).
   */
  phaseShift?: number;
}

/**
 * Corde pincée Karplus-Strong étendu (EKS) : excitation en déplacement
 * triangulaire au point de pincement (harmoniques en sin(nπp)/n²) mêlée
 * au bruit d'onglet/médiator selon la vélocité, filtre de perte de boucle
 * réglable par matériau, allpass de dispersion (raideur : partiels aigus
 * étirés, retard de groupe compensé dans l'accordage), accordage
 * fractionnaire exact.
 */
function pluck(out: Float32Array, sr: number, f0: number, t60: number, cutoff: number, pickAt: number, seed: number, gain = 1, opts: PluckOpts = {}): void {
  const period = sr / f0;
  const bright = clamp(opts.bright ?? 0.66, 0, 1);
  const blend = clamp((opts.blend ?? 0.5) - bright * 0.1, 0.18, 0.5);
  // dispersion : allpass a<0, les aigus voyagent plus vite (raideur)
  const stiff = clamp(opts.stiffness ?? 0.3, 0, 1);
  const aDisp = -0.32 * stiff;
  const dispDelay = stiff > 0.01 ? (1 - aDisp) / (1 + aDisp) : 0; // retard DC de l'allpass
  // délai total = anneau + blend (perte) + dispersion + fractionnaire
  const budget = period - blend - dispDelay;
  const L = Math.max(2, Math.floor(budget - 0.001));
  const frac = clamp(budget - L, 0.001, 0.999);
  const C = (1 - frac) / (1 + frac);
  const g = Math.pow(10, -3 / (t60 * f0));
  const rng = new Rng(seed);
  const ring = new Float32Array(L);
  const smooth = new OnePole(cutoff, sr);
  const pick = clamp(pickAt, 0.03, 0.5);
  // déplacement triangulaire initial (doigt qui tire puis lâche) :
  // doux = surtout le triangle (rond), fort = bruit d'onglet en plus.
  // Lot inst7 : la part de bruit est seedée par prise (chair/onglet/
  // médiator jamais amorcés pareil) — en doux, le triangle déterministe
  // dominait et les répétitions pizzicato/nylon/ngoni restaient
  // corrélées 0,73-0,92, les plus clones de tout le catalogue en doux.
  const noiseMix = (0.5 + bright * 0.85) * (opts.exciteMul ?? 1);
  for (let i = 0; i < L; i++) {
    const x = i / L;
    const tri = x < pick ? x / pick : (1 - x) / (1 - pick);
    ring[i] = (tri - 0.5) * 0.6 + smooth.process(rng.float(-1, 1)) * noiseMix;
  }
  // position de pincement sur la composante bruit : peigne d'excitation
  const pickN = Math.max(1, Math.round(L * pick));
  const ex = ring.slice();
  for (let i = 0; i < L; i++) ring[i] = ex[i] - 0.55 * ex[(i + pickN) % L];
  // moyenne nulle : sinon le mode DC de la boucle sonne en grondement
  let mean = 0;
  for (let i = 0; i < L; i++) mean += ring[i];
  mean /= L;
  for (let i = 0; i < L; i++) ring[i] -= mean;
  // rotation d'excitation (voir PluckOpts.phaseShift) : décalage
  // circulaire fractionnaire par interpolation linéaire, borné à
  // l'anneau — aucun coût sur la boucle, hauteur inchangée
  const shift = (opts.phaseShift ?? 0) * L;
  if (Math.abs(shift) > 0.01) {
    const src = ring.slice();
    for (let i = 0; i < L; i++) {
      const pos = (((i - shift) % L) + L) % L;
      const i0 = Math.floor(pos);
      const frac2 = pos - i0;
      ring[i] = src[i0] * (1 - frac2) + src[(i0 + 1) % L] * frac2;
    }
  }
  let idx = 0;
  let prev = 0;
  // coût rendu (lot inst4) : la corde sous -94 dBFS deux fenêtres de
  // suite ne paie plus la fin du buffer (jusqu'à 5,5 s)
  let winMax = 0;
  let quietWins = 0;
  let apx = 0;
  let apy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < out.length; i++) {
    const y = ring[idx];
    let v = g * ((1 - blend) * y + blend * prev);
    if (stiff > 0.01) {
      const d = aDisp * v + dx - aDisp * dy;
      dx = v;
      dy = d;
      v = d;
    }
    const ap = C * v + apx - C * apy;
    apx = v;
    apy = ap;
    ring[idx] = ap;
    prev = y;
    idx = idx + 1 >= L ? 0 : idx + 1;
    out[i] += y * gain;
    if (i > sr * 0.2) {
      const ay = Math.abs(y);
      if (ay > winMax) winMax = ay;
      if ((i & 1023) === 1023) {
        quietWins = winMax < 2e-5 ? quietWins + 1 : 0;
        winMax = 0;
        if (quietWins >= 2) break;
      }
    }
  }
}

function plucked(midi: number, bright: number, sr: number, kind: StringKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = STRINGS[kind];
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(261.6 / f0, 0.35);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 5.5) * sr));
  const t60 = clamp(spec.t60 * Math.pow(261.6 / f0, 0.3), 0.3, 9) * v.decayMul * (0.92 + bright * 0.18);
  // geste d'excitation seedé (lot inst7) : dureté chair/onglet/médiator
  // (coupure ×0,72-1,35), part de bruit et point de pincement varient
  // par prise, davantage en doux où le doigt « cherche » la corde —
  // avant, seul ±0,012 de point de pincement séparait deux prises
  // douces (pizzicato 0,92, nylon 0,73 de corrélation en doux).
  const erng = new Rng((v.seed ^ 0x6578) >>> 0);
  // lot inst14 : registre aigu pizzicato (RR 84 mesuré 0,52/0,76 en
  // couche 0,3/0,66 avant, contre ≤0,25 à 72) — corde courte, le
  // doigt couvre une part plus grande de la corde : geste élargi
  // progressivement au-dessus de MIDI 60, pizzicato seul
  const pizzReg = kind === 'pizzicato' ? clamp((midi - 60) / 24, 0, 1) : 0;
  // lot inst17 : guitar/nylon moyRR 0,45 (doux grave pire paire
  // 0,65/0,75 à MIDI 36) — mêmes causes que pizzicato avant
  // inst12-15 : point/excitation/polarisation en tirages libres
  // serrés, relâcher court. Traitements pizzicato dosés guitare,
  // gatés : eguitar/harp/koto/harpsichord/clav bit-identiques.
  const gtr = kind === 'guitar' || kind === 'nylon';
  // lot inst18 : harp/clav (moyRR 0,43/0,42, pire clav 0,79 à
  // 84/0,3, crest max 16,7/17,8) — même traitement pincé élargi
  // que guitar/nylon inst17, gaté : eguitar/koto/harpsichord
  // bit-identiques. Corde sympathique harpe seule (clavinet :
  // étouffoirs, pas de sympathie libre).
  const widePluck = gtr || kind === 'harp' || kind === 'clav';
  // lot inst13 : coupure d'excitation pizzicato élargie en tirage
  // libre (dureté chair/onglet) — stratifiée en pas de 3, mesuré
  // grille large, elle recollait l'enchaînée RR (écart 1/8 entre
  // prises distantes de 3, RR moyen +0,25) ; autres pincées
  // bit-identiques. Même leçon pour les dims secondaires ci-dessous :
  // élargies en libre, pas stratifiées.
  const cutLo = 0.72 - (1 - bright) * 0.14 - (kind === 'pizzicato' ? 0.20 : widePluck ? 0.12 : 0); // lot inst14/17
  const cutHi = 1.35 + (1 - bright) * 0.2 + (kind === 'pizzicato' ? 0.30 : widePluck ? 0.18 : 0); // lot inst17
  const cutoff = spec.soft * Math.pow(spec.hard / spec.soft, bright)
    * erng.float(cutLo, cutHi) * (kind === 'nylon' ? 1.32 : gtr ? 1.18 : kind === 'harp' ? 0.84 : 1); // lot inst17/18 : centroïdes doux restaurés (harpe 429→693 mesuré v1)
  // fort = on pince plus près du chevalet (plus brillant), doux = plus rond
  // lot inst8 : doux pincé encore clone (pizz 0,62, guitare 0,51)
  // lot inst13 : point de pincement pizzicato encore plus dispersé
  const pickSpread = (0.02 + (1 - bright) * 0.06) * (kind === 'pizzicato' ? 1.85 : widePluck ? 1.5 : 1); // lot inst14/17
  const pickRaw = erng.float(-pickSpread, pickSpread);
  // lot inst12 : point de pincement (dim 9) et part d'excitation
  // (dim 7) stratifiés en pool, pizzicato seul — tirages libres,
  // deux prises retombaient proches sur ces dimensions (pire paire
  // douce 0,88, enchaînée RR 0,52-0,63 mesurées, les pires des
  // pincées). Dims pas de 3 (adjacentes écartées, RR absorbée par
  // la phase élargie) : en pas de 1 la pire paire pizzicato à
  // couche 0,3 remontait à 0,86, et appliquées à toutes les
  // pincées nylon doux passait 0,46→0,71 — d'où le gate pizzicato
  const uPick = kind === 'pizzicato' || widePluck ? poolU(v, kind, 9, (pickRaw / pickSpread + 1) / 2) : null; // lot inst17 : stratifié guitare
  const pickAt = clamp(spec.pick * (1.12 - bright * 0.3) + v.strikeJitter
    + (uPick === null ? pickRaw : (uPick * 2 - 1) * pickSpread * (1 + pizzReg * 0.45)), 0.04, 0.45); // lot inst14
  const stiffRaw = kind === 'pizzicato' || widePluck ? erng.float(0.68, 1.36) : erng.float(0.85, 1.15); // lot inst14/17 : dispersion par prise
  const exciteLo = 0.62 - (1 - bright) * 0.25;
  const exciteHi = 1.45 + (1 - bright) * 0.45;
  const exciteDraw = erng.float(exciteLo, exciteHi);
  const uExcite = kind === 'pizzicato' || widePluck ? poolU(v, kind, 7, (exciteDraw - exciteLo) / (exciteHi - exciteLo)) : null; // lot inst17
  const exciteRaw = (uExcite === null ? exciteDraw
    : (exciteLo - 0.22) + uExcite * (exciteHi - exciteLo + 0.44)) * (1 + pizzReg * 0.25); // lot inst13/14/17 : part de bruit élargie, aigu pizz renforcé
  const phaseRaw = erng.float(-1, 1);
  // lot inst11 : phase d'excitation stratifiée en pool (dim 0) —
  // tirage libre, deux prises du pool retombaient en phase
  // (pizzicato pire paire 0,74, nylon 0,69 mesurées)
  const uPhase = poolU(v, kind, 0, (phaseRaw + 1) / 2); // lot inst14 : dim 6 essayée, RR 0,65-0,72 mesurée, rejetée
  // lot inst13 : perte de boucle pizzicato par prise (chair du
  // doigt qui étouffe plus ou moins les aigus), tirage libre seedé
  const blendJitter = kind === 'pizzicato'
    ? (((v.phaseSeed >> 5) % 1000) / 1000 - 0.5) * 0.16 * (1 + pizzReg * 0.7)
    : widePluck ? (((v.phaseSeed >> 5) % 1000) / 1000 - 0.5) * 0.14 : 0; // lot inst14/17 : ±0,08/±0,07, aigu pizz élargi
  const opts: PluckOpts = {
    stiffness: spec.stiffness * (kind === 'pizzicato' ? 1 + (stiffRaw - 1) * (1 + pizzReg * 0.5) : stiffRaw), // lot inst14/17
    blend: spec.blend + blendJitter, bright,
    exciteMul: exciteRaw,
    // pizzicato/nylon (doigt, pas de médiator) : relâcher plus
    // dispersé — pizzicato doux restait à 0,81 de corrélation
    phaseShift: (uPhase === null ? phaseRaw : uPhase * 2 - 1) * (1.55 - bright * 0.75)
      // lot inst12 : relâcher pizzicato élargi (0,17→0,30 de période
      // max en doux ≈ ±1,7 ms à MIDI 60, roulement du doigt) — la
      // grille de phase adjacente ne valait que 0,39 rad, d'où les
      // paires enchaînées à 0,52-0,63 mesurées
      * (kind === 'pizzicato' ? 0.36 : kind === 'nylon' ? 0.19 : kind === 'guitar' ? 0.15 : kind === 'harp' ? 0.17 : kind === 'clav' ? 0.18 : 0.09), // lot inst13/17/18 : relâcher élargi
  };
  pluck(out, sr, f0, t60, cutoff, pickAt, v.seed * 31 + kind.length, 1, opts);
  // deuxième polarisation : la corde vibre aussi dans l'autre plan,
  // légèrement désaccordé et couplé au corps (décroît plus vite) —
  // battement et double décroissance des vraies cordes pincées.
  // Lot inst4 : fente/part seedées plus larges (angle du médiator/
  // doigt) et point de pincement de la 2e polarisation décalé.
  // Lot inst7 : fourchettes encore élargies (part 0,16-0,58, fente
  // 1-7 cents) — l'angle d'attaque réel varie d'autant.
  const prng = new Rng((v.seed ^ 0x706c) >>> 0);
  const polCentsRaw = prng.float(1.0, 7.0);
  // lot inst11 : fente (dim 10) et phase (dim 1, contre le
  // fondamental dim 0) de la 2e polarisation stratifiées en pool
  // lot inst13 : pizzicato seul, fente de polarisation élargie
  // (0,6-8 cents, dim 10 pas de 1) et tirages secondaires de la 2e
  // polarisation élargis en libre (décroissance/coupure/point/
  // excitation) — stratifiés, ils recollaient l'enchaînée RR
  const pizz = kind === 'pizzicato';
  const uPolCents = poolU(v, kind, 10, (polCentsRaw - 1) / 6);
  const polCents = uPolCents === null ? polCentsRaw
    : pizz ? 0.5 + uPolCents * 9.0 : widePluck ? 0.5 + uPolCents * 8.5 : 1 + uPolCents * 6; // lot inst14/17
  const polT60 = pizz || widePluck ? prng.float(0.22, 0.92) : prng.float(0.34, 0.76); // lot inst14/17
  const polCut = pizz || widePluck ? prng.float(0.45, 1.08) : prng.float(0.6, 0.95); // lot inst17
  const polPick = pizz || widePluck ? prng.float(-0.07, 0.07) : prng.float(-0.04, 0.04); // lot inst17
  const polGainDraw = prng.float(0.12, 0.66);
  // lot inst12 : part de 2e polarisation stratifiée en pool (dim 8, pizzicato)
  const uPolGain = pizz || widePluck ? poolU(v, kind, 8, (polGainDraw - 0.12) / 0.54) : null; // lot inst17
  const polGain = uPolGain === null ? polGainDraw : 0.05 + uPolGain * 0.78 + pizzReg * (uPolGain - 0.5) * 0.24; // lot inst14/17
  const polExcite = pizz || widePluck ? prng.float(0.5, 1.6) : prng.float(0.7, 1.3); // lot inst14/17
  const polPhaseRaw = prng.float(-1, 1);
  const uPolPhase = poolU(v, kind, 1, (polPhaseRaw + 1) / 2);
  pluck(out, sr, f0 * Math.pow(2, polCents / 1200), t60 * polT60,
    cutoff * polCut, clamp(pickAt + polPick, 0.04, 0.45),
    v.seed * 43 + kind.length, polGain,
    {
      ...opts, exciteMul: (opts.exciteMul ?? 1) * polExcite,
      // la 2e polarisation part avec sa propre phase (angle d'attaque)
      phaseShift: (uPolPhase === null ? polPhaseRaw : uPolPhase * 2 - 1)
        * (kind === 'pizzicato' ? 0.5 + (1 - bright) * 0.22 : widePluck ? 0.32 + (1 - bright) * 0.2 : 0.22 + (1 - bright) * 0.14), // lot inst13/14/17 : phase pol élargie
    });
  // lot inst14 : claquement de relâcher pizzicato en pool — la
  // corde tirée par le doigt claque contre la touche/caisse et se
  // ré-excite brièvement, délai/gain/phase libres par prise
  // (composante orthogonale : la pire paire douce restait à 0,78 et
  // l'enchaînée aiguë à 0,55-0,71 après élargissement du geste)
  if (kind === 'pizzicato' && v.pool !== undefined) {
    const srng = new Rng((v.seed ^ 0x736c) >>> 0);
    const slap = new Float32Array(Math.min(out.length, Math.round(sr * 0.4)));
    pluck(slap, sr, f0 * Math.pow(2, srng.float(-4, 4) / 1200),
      t60 * srng.float(0.3, 0.6), cutoff * srng.float(1.1, 2.0),
      clamp(pickAt + srng.float(-0.08, 0.08), 0.04, 0.45),
      v.seed * 61 + kind.length,
      (0.10 + bright * 0.16) * srng.float(0.5, 1.5) * (0.7 + pizzReg * 1.7), // lot inst15 : claquement aigu renforcé
      { ...opts, exciteMul: (opts.exciteMul ?? 1) * srng.float(0.8, 1.6), phaseShift: srng.float(-0.5, 0.5) });
    const delay = Math.round((srng.float(0.8, 4.5) / 1000) * sr);
    for (let i = 0; i < slap.length && delay + i < out.length; i++) out[delay + i] += slap[i];
  }
  // lot inst15 : corde à vide sympathique pizzicato en pool —
  // quinte au-dessus, amorcée avec retard et montée lente
  // (octave en dessous essayée : recollait l'aigu via la caisse),
  // gain/phase stratifiés
  // dims 11/12 (pas de 1 : l'enchaînée RR pas de 3, pire à 84
  // mesurée 0,61/0,63/0,51, tombe loin sur ces dimensions).
  if (kind === 'pizzicato' && v.pool !== undefined) {
    const yrng = new Rng((v.seed ^ 0x7370) >>> 0);
    const uGain = poolU(v, 'pizzsym', 11, yrng.next());
    const uPhaseS = poolU(v, 'pizzsym', 12, yrng.next());
    const sym = new Float32Array(Math.min(out.length, Math.round(sr * 0.5)));
    pluck(sym, sr, f0 * 1.5 * Math.pow(2, yrng.float(-5, 5) / 1200),
      t60 * yrng.float(0.35, 0.65), cutoff * yrng.float(0.5, 0.85),
      clamp(pickAt + yrng.float(-0.06, 0.06), 0.04, 0.45),
      v.seed * 67 + kind.length,
      (0.05 + (uGain ?? 0.5) * 0.26) * (0.65 + pizzReg * 1.1),
      { ...opts, exciteMul: (opts.exciteMul ?? 1) * yrng.float(0.5, 1.0),
        phaseShift: ((uPhaseS ?? 0.5) * 2 - 1) * 0.5 });
    const delay = Math.round((yrng.float(3, 11) / 1000) * sr);
    const rise = Math.max(1, Math.round(0.018 * sr));
    for (let i = 0; i < sym.length && delay + i < out.length; i++) {
      out[delay + i] += sym[i] * Math.min(1, i / rise);
    }
  }
  // lot inst17 : corde à vide sympathique guitar/nylon en pool —
  // les autres cordes résonnent faiblement (quinte/octave selon
  // famille), amorcée en retard, gain/phase stratifiés dims 11/12
  if ((gtr || kind === 'harp') && v.pool !== undefined) { // lot inst18 : harpe sympathique
    const yrng = new Rng((v.seed ^ 0x7370) >>> 0);
    const uGain = poolU(v, `${kind}sym`, 11, yrng.next());
    const uPhaseS = poolU(v, `${kind}sym`, 12, yrng.next());
    const sym = new Float32Array(Math.min(out.length, Math.round(sr * 0.5)));
    pluck(sym, sr, f0 * (kind === 'nylon' || kind === 'harp' ? 2 : 1.5) * Math.pow(2, yrng.float(-5, 5) / 1200), // lot inst18
      t60 * yrng.float(0.35, 0.65), cutoff * yrng.float(0.5, 0.85),
      clamp(pickAt + yrng.float(-0.06, 0.06), 0.04, 0.45),
      v.seed * 67 + kind.length,
      0.04 + (uGain ?? 0.5) * 0.2,
      { ...opts, exciteMul: (opts.exciteMul ?? 1) * yrng.float(0.5, 1.0),
        phaseShift: ((uPhaseS ?? 0.5) * 2 - 1) * 0.5 });
    const delay = Math.round((yrng.float(3, 11) / 1000) * sr);
    const rise = Math.max(1, Math.round(0.018 * sr));
    for (let i = 0; i < sym.length && delay + i < out.length; i++) {
      out[delay + i] += sym[i] * Math.min(1, i / rise);
    }
  }
  // a harpsichord couples a second string an octave up (the 4' choir)
  if (kind === 'harpsichord') {
    pluck(out, sr, f0 * 2, t60 * 0.7, spec.hard, 0.09, v.seed * 37 + 3, 0.35, opts);
  }
  if (kind === 'eguitar') {
    // micro magnétique : peigne de position (le point écouté de la corde)
    // + légère saturation d'entrée d'ampli ∝ vélocité
    const delay = Math.max(1, Math.round((sr / f0) * 0.22));
    const src = out.slice();
    const drive = 1 + bright * 0.9;
    for (let i = 0; i < out.length; i++) {
      const comb = src[i] - 0.55 * (i >= delay ? src[i - delay] : 0);
      out[i] = Math.tanh(comb * drive) / Math.tanh(drive);
    }
  }
  if (spec.bodyModes) {
    // corps jitteré par prise (fréquences ±4 %, gains ×0,6-1,45,
    // lot inst7 — la caisse ne répond jamais deux fois à l'identique)
    const brng = new Rng((v.seed ^ 0x626f) >>> 0);
    addResonantBody(out, sr, spec.bodyModes.map(([f, q, gain]) => ({
      // lot inst12 : caisse pizzicato jitterée plus large (les modes
      // 280/480 Hz communs recollaient les prises, moyenne +0,25)
      // lot inst13 : jitter caisse pizzicato encore élargi en libre
      // (stratifié, il recollait l'enchaînée RR, grille large)
      f: f * (kind === 'pizzicato' ? brng.float(0.90, 1.10) : widePluck ? brng.float(0.92, 1.08) : brng.float(0.96, 1.04)), // lot inst14/17
      q: q * (kind === 'pizzicato' ? brng.float(0.68, 1.4) : widePluck ? brng.float(0.72, 1.35) : brng.float(0.85, 1.18)), // lot inst17
      gain: gain * v.bodyMul * (kind === 'pizzicato' ? brng.float(0.25, 2.0) : widePluck ? brng.float(0.35, 1.85) : brng.float(0.6, 1.45)), // lot inst14/17
    })));
  }
  if (spec.body) {
    const body = spec.body(sr);
    const lim = audibleLimit(out, sr, 0.3);
    for (let i = 0; i < lim; i++) {
      let x = out[i];
      for (const b of body) x = b.process(x);
      out[i] = x;
    }
  }
  // bruits de jeu : médiator/onglet qui racle (aigu, ∝ vélocité²),
  // doigt sur la corde (grave, surtout doux), frette discrète en fort
  const nm = v.noiseMul * (art === 'legato' ? 0.4 : 1);
  addClick(out, sr, 4 + bright * 7, 3200 + bright * 4200, (0.006 + bright * bright * 0.04) * nm, v.seed * 47 + kind.length, 1600);
  addClick(out, sr, 22, 650, (0.03 - bright * 0.014) * nm, v.seed * 53 + kind.length);
  // raclement chair/onglet le long de la corde avant le lâcher (lot
  // inst7, comme les cordes du monde lot inst6) : bande seedée autour
  // de la coupure d'excitation, présent même en doux où il fait une
  // vraie part de l'attaque pincée réelle
  {
    const nrng = new Rng((v.seed ^ 0x6e6f) >>> 0);
    // lot inst13 : raclement pizzicato élargi en libre (bande/
    // durée/amplitude), autres pincées inchangées
    const pizzScrape = kind === 'pizzicato';
    const bp = new Biquad('bandpass', clamp(cutoff
      * (pizzScrape ? nrng.float(0.45, 2.1) : widePluck ? nrng.float(0.5, 2.0) : nrng.float(0.7, 1.6)), 800, 9000), 1.1, sr); // lot inst14/17
    const n = Math.min(out.length, Math.round(
      (pizzScrape ? nrng.float(0.005, 0.046) : widePluck ? nrng.float(0.006, 0.04) : nrng.float(0.01, 0.03)) * sr)); // lot inst14/17
    const amp = (kind === 'pizzicato' || kind === 'nylon' ? 0.032 : 0.024)
      * (0.4 + bright * 0.85) * nm * (pizzScrape ? 1.15 : 1)
      * (pizzScrape || widePluck ? nrng.float(0.45, 1.75) : 1); // lot inst14/17
    const srng2 = new Rng(v.seed * 103 + kind.length);
    for (let i = 0; i < n; i++) {
      out[i] += bp.process(srng2.float(-1, 1)) * amp * Math.exp((-4 * i) / n);
    }
  }
  if (bright > 0.72 && (kind === 'guitar' || kind === 'eguitar')) {
    addClick(out, sr, 9, 5200, 0.016 * nm, v.seed * 59 + 1, 2600);
  }
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed,
    levelDb: kind === 'eguitar' ? -2 : kind === 'pizzicato' ? -1.5 : 0,
    // dynamique de couche mesurée (lot inst3) : eguitar/clav trop raides, harpe trop plate
    dynDb: kind === 'eguitar' ? -5 : kind === 'clav' ? -3 : kind === 'harp' ? 3
      : kind === 'harpsichord' ? -1.5 : kind === 'nylon' ? -1 : 0,
    rmsNorm: rmsNormFor(kind, midi, bright),
    // lot inst14 : genou d'attaque pizzicato (crest moyen/fort
    // 11,3/12,4 médian, max 14,6 mesurés), autres pincées inchangées
    kneeRatio: kind === 'pizzicato' ? 0.80 - bright * 0.28
      : kind === 'harp' ? 0.82 - bright * 0.26 : kind === 'clav' ? 0.76 - bright * 0.30 : undefined, // lot inst15/18 : crest harp/clav 16,7/17,8
  });
}


// ------------------------------------------------------------------ monde (vague 4)
// Mécanismes distincts, pas des renommages : chœurs de cordes désaccordées
// (oud double, qanun triple), chevalet jawari qui bourdonne + cordes
// sympathiques (sitar, tanpura), mirliton/buzz (balafon, mbira, ngoni),
// bronze en paires ombak désaccordées de quelques cents (saron, gender,
// gong), modes de coque accordés 1:2:3 (handpan), lames bois/métal et
// tubes (xylophone, glockenspiel, tubular). Tout est synthèse locale,
// rendu par note comme les autres modèles : aucun fichier audio.

type WorldStringKind = 'oud' | 'qanun' | 'sitar' | 'tanpura' | 'kora' | 'ngoni' | 'guzheng';

interface WorldStringSpec {
  dur: number; t60: number; soft: number; hard: number; pick: number;
  /** cordes du chœur, désaccord en cents */
  courses: number[];
  /** jawari/buzz 0..1 : saturation asymétrique + bruit de chevalet */
  buzz: number;
  /** cordes sympathiques : ratios excités en retard, niveau relatif */
  sympathetic?: number[];
  body: Array<[number, number, number]>; // [freq, Q, gain dB] résonances caisse
}

const WORLD_STRINGS: Record<WorldStringKind, WorldStringSpec> = {
  // oud : chœurs doubles, risha (médiator long) brillant, caisse en poire grave
  oud: { dur: 2.6, t60: 2.8, soft: 2600, hard: 6500, pick: 0.16, courses: [-2.5, 2.5], buzz: 0.08, body: [[140, 2, 6], [320, 2.5, 4], [900, 2, 2]] },
  // qanun : chœurs triples métalliques, onglet dur, table mince brillante, court
  qanun: { dur: 2.0, t60: 1.9, soft: 4200, hard: 9500, pick: 0.07, courses: [-3, 0, 3], buzz: 0.05, body: [[420, 2, 4], [1400, 2, 4], [3200, 1.5, 3]] },
  // sitar : jawari (chevalet plat = buzz harmonique), chikari + sympathiques
  sitar: { dur: 3.4, t60: 3.6, soft: 3000, hard: 7000, pick: 0.1, courses: [0], buzz: 0.55, sympathetic: [2, 3, 4, 5, 6], body: [[260, 2, 5], [700, 2, 3], [1800, 1.5, 3]] },
  // tanpura : bourdon jawari long, harmoniques qui « chantent » en tournant
  tanpura: { dur: 5.0, t60: 6.5, soft: 1800, hard: 3600, pick: 0.22, courses: [-2, 2], buzz: 0.7, sympathetic: [2, 3, 4], body: [[180, 2, 6], [520, 2, 3]] },
  // kora : cordes nylon sur calebasse, attaque douce, résonance grave ronde
  kora: { dur: 3.0, t60: 3.4, soft: 2000, hard: 4800, pick: 0.24, courses: [0], buzz: 0.04, body: [[110, 2.5, 7], [240, 2, 4], [600, 2, 2]] },
  // ngoni : corde peau/calebasse + anneau buzz qui grésille à l'attaque
  ngoni: { dur: 1.6, t60: 1.5, soft: 2400, hard: 5600, pick: 0.14, courses: [0], buzz: 0.85, body: [[200, 2, 6], [800, 2, 3]] },
  // guzheng : onglet brillant, longue résonance, ponts mobiles (aigus libres)
  guzheng: { dur: 3.6, t60: 4.2, soft: 3800, hard: 9000, pick: 0.08, courses: [-2, 2], buzz: 0.03, body: [[300, 2, 4], [1000, 2, 3], [2600, 1.5, 2]] },
};

function worldString(midi: number, bright: number, sr: number, kind: WorldStringKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = WORLD_STRINGS[kind];
  // ngoni aigu mesuré +6,0 cents à MIDI 72 (inf11 : membrane peau +
  // buzz inst7 tirent le pic Goertzel, période KS courte) contre
  // 0 à 60 et +1 à 48 : compensation -3 cents au-dessus de 60,
  // progressive, rien dans le grave déjà juste/bas.
  const tuneCents = kind === 'ngoni' ? -3 * clamp((midi - 60) / 12, 0, 1) : 0;
  const f0 = midiHz(midi) * Math.pow(2, (v.detuneCents + tuneCents) / 1200);
  const reg = Math.pow(261.6 / f0, 0.3);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 6) * sr));
  const t60 = clamp(spec.t60 * reg, 0.3, 9) * v.decayMul * (0.92 + bright * 0.18);
  const cutoff = spec.soft * Math.pow(spec.hard / spec.soft, bright);
  // lot inst16 : oud/sitar/tanpura/kora parmi les plus clones en
  // enchaînée (moyRR 0,55-0,60) — la rotation d'excitation ne
  // valait que ±0,09-0,19 période (écart de grille pool4 ≈ 25°,
  // cos ≈ 0,9) et le triangle déterministe tenait le corps en doux.
  // En pool, pour ces quatre familles : rotation élargie (comme le
  // relâcher pizzicato inst12/13), chœurs/caisse/sympathiques/
  // jawari plus dispersés en libre. qanun/ngoni/guzheng et hors
  // pool : bit-identiques (tirages consommés dans le même ordre,
  // seules les échelles changent).
  const wideWorld = v.pool !== undefined
    && (kind === 'oud' || kind === 'sitar' || kind === 'tanpura' || kind === 'kora');
  // lot inst16 : aigu doux encore clone par endroits (kora 84/0,15
  // pire 0,82, sitar 84/0,3 0,60) — corde courte, le geste couvre
  // une part plus grande de la corde (même leçon pizzReg inst14)
  // (oud/sitar/tanpura : élargissement aigu essayé, oud 84/0,66
  // recollé 0,29→0,64 mesuré, rejeté ; kora seul le garde)
  const wideReg = wideWorld && kind === 'kora' ? clamp((midi - 60) / 24, 0, 1) : 0;
  const wScale = (x: number, k: number): number => wideWorld ? 1 + (x - 1) * k : x;
  // lot inst4 : chœurs désaccordés/balancés par prise (avant : mêmes
  // cents et gains à chaque coup, seul le bruit d'excitation changeait)
  const crng = new Rng((v.seed ^ 0x636f) >>> 0);
  spec.courses.forEach((cents, i) => {
    // excitation seedée plus large (lot inst6) : point de pincement
    // ±0,045, brillance ×0,7..1,35, décroissance ±18 % par chœur —
    // à ±0,02/±15 % les prises ngoni/sitar restaient corrélées
    // 0,51-0,60 (une 2e polarisation KS essayée puis retirée :
    // elle remontait la corrélation, battement commun entre prises)
    const cCents = crng.float(-1, 1) * (1.8 + (1 - bright) * 1.4) * (wideWorld ? 1.9 : 1);
    const cT60 = wScale(crng.float(0.82, 1.18), 1.9);
    const cCut = wScale(crng.float(0.7 - (1 - bright) * 0.12, 1.35 + (1 - bright) * 0.15), 1.7);
    const cPick = crng.float(-0.045, 0.045) * (1.7 - bright * 0.9) * (wideWorld ? 1.8 + wideReg * 0.9 : 1);
    const cGain = wScale(crng.float(0.8 - (1 - bright) * 0.1, 1.2 + (1 - bright) * 0.1), 1.8);
    // part de bruit d'excitation seedée par chœur (lot inst7 : en
    // doux ngoni/sitar/tanpura restaient corrélés 0,61-0,83)
    const cExcite = wScale(crng.float(0.6 - (1 - bright) * 0.15, 1.5 + (1 - bright) * 0.25), 1.5 + wideReg * 0.7);
    const cPhaseRaw = crng.float(-1, 1);
    // lot inst11 : phase d'excitation stratifiée en pool (chœur 0
    // dim 0, autres chœurs dim 1 contre lui) — ngoni pire paire
    // 0,92 à MIDI 72 en tirage libre, sitar 0,81
    const uPhase = poolU(v, `${kind}${i}`, i === 0 ? 0 : 1, (cPhaseRaw + 1) / 2);
    pluck(out, sr, f0 * Math.pow(2, (cents + cCents) / 1200),
      t60 * cT60, cutoff * cCut,
      clamp(spec.pick * (1.1 - bright * 0.25) + v.strikeJitter + cPick, 0.04, 0.45),
      v.seed * 41 + i * 131 + kind.length,
      ((i === 0 ? 1 : 0.72) * cGain) / Math.sqrt(spec.courses.length),
      {
        stiffness: 0.4, blend: 0.42, bright,
        exciteMul: cExcite,
        phaseShift: (uPhase === null ? cPhaseRaw : uPhase * 2 - 1)
          * (wideWorld ? (0.24 + (1 - bright) * 0.2) * (1 + wideReg * 0.55) : 0.09 + (1 - bright) * 0.1), // lot inst16
      });
  });
  // sympathiques : excitées par la note, elles montent en retard puis tiennent
  if (spec.sympathetic) {
    const srng = new Rng((v.seed ^ 0x7379) >>> 0);
    const modes: Mode[] = spec.sympathetic.map((r, i) => ({
      // lot inst7 : accordage et niveau des sympathiques plus dispersés
      // (elles ne sont jamais accordées au cent près, ni excitées pareil)
      f: f0 * r * Math.pow(2, srng.float(-6, 6) * (wideWorld ? 1.7 : 1) / 1200),
      a: (0.16 / r) * wScale(srng.float(0.4, 1.7), 1.6),
      t60: t60 * (0.75 - i * 0.08) * wScale(srng.float(0.75, 1.3), 1.7),
      phase: srng.float(-Math.PI, Math.PI),
    }));
    const tail = new Float32Array(out.length);
    addModes(tail, sr, modes, v.phaseSeed);
    const rise = Math.round((0.03 + srng.next() * (wideWorld ? 0.26 : 0.16)) * sr);
    const lim = audibleLimit(tail, sr, 0);
    for (let i = 0; i < lim; i++) out[i] += tail[i] * Math.min(1, i / rise) * (0.7 + bright * 0.3);
  }
  // jawari : le chevalet mange le fondamental, la corde le garde quand
  // même — part et décroissance seedées par prise (lot inst6 : sitar
  // 0,52 / tanpura 0,47 de corrélation entre prises, le fondamental
  // jawari identique à chaque coup tenait le corps de note)
  const jrng = new Rng((v.seed ^ 0x6a77) >>> 0);
  if (spec.buzz > 0.4) {
    const jAmp = wScale(jrng.float(0.5, 1.5), 1.6);
    const jT60 = wScale(jrng.float(0.6, 1.45), 1.6);
    const jSlow = wScale(jrng.float(0.7, 1.35), 1.6);
    const jMixRaw = jrng.float(0.12, 0.6);
    const jMix = wideWorld ? clamp(0.36 + (jMixRaw - 0.36) * 1.7, 0.04, 0.78) : jMixRaw;
    // phase propre (lot inst7) : le fondamental jawari partait avec la
    // même phase relative à la corde à chaque prise ; stratifiée en
    // pool dim 1 (lot inst11, contre la corde dim 0)
    const jPhaseRaw = jrng.float(-Math.PI, Math.PI);
    const uJPhase = poolU(v, `${kind}jawari`, 1, (jPhaseRaw / Math.PI + 1) / 2);
    addModes(out, sr, [{
      f: f0, a: 0.32 * jAmp,
      t60: t60 * 0.4 * jT60,
      t60Slow: t60 * 0.95 * jSlow,
      slowMix: jMix,
      phase: uJPhase === null ? jPhaseRaw : (uJPhase * 2 - 1) * Math.PI,
    }], v.phaseSeed);
  }
  // membrane peau du ngoni (lot inst7) : résonateur grave piloté par
  // la note, fréquence/gain seedés — la calebasse couverte de peau
  // répond sous la corde, jamais deux fois à l'identique
  if (kind === 'ngoni') {
    const mrng = new Rng((v.seed ^ 0x6d65) >>> 0);
    addResonantBody(out, sr, [
      { f: mrng.float(165, 265), q: mrng.float(6, 12), gain: 0.4 * mrng.float(0.6, 1.45) },
      { f: mrng.float(420, 680), q: mrng.float(8, 15), gain: 0.2 * mrng.float(0.6, 1.45) },
    ]);
  }
  // caisse : résonances du corps jitterées par prise (lot inst6 :
  // fréquences ±3,5 %, gains ±25 % — avant, les mêmes biquads fixes
  // pour toutes les prises et toutes les notes, signature de synthèse)
  const brng = new Rng((v.seed ^ 0x626f) >>> 0);
  const body = spec.body.map(([f, q, g]) => new Biquad(
    'peaking', f * wScale(brng.float(0.965, 1.035), 2.1), q * wScale(brng.float(0.85, 1.18), 1.8), sr,
    g * wScale(brng.float(0.75, 1.25), 1.9) * v.bodyMul,
  ));
  const bodyLim = audibleLimit(out, sr, 0.3);
  for (let i = 0; i < bodyLim; i++) {
    let x = out[i];
    for (const b of body) x = b.process(x);
    out[i] = x;
  }
  if (spec.buzz > 0.02) {
    // jawari / mirliton : la corde frotte le chevalet plat — saturation
    // asymétrique qui crée les harmoniques + grésillement proportionnel
    // à l'amplitude (le buzz suit la note, il ne la précède pas).
    const rng = new Rng(v.seed * 53 + kind.length);
    // chevalet/anneau buzz jamais amorcé pareil (lot inst6 : ngoni
    // 0,60 de corrélation, la plus clone des cordes du monde — drive,
    // seuil et niveau de grésillement seedés par prise)
    const hp = new Biquad('highpass', 1800 * jrng.float(0.65, 1.5), 0.7, sr);
    const buzzMul = jrng.float(0.6, 1.45);
    const drive = 1 + spec.buzz * 3.2 * buzzMul;
    const norm = Math.tanh(drive);
    // seuil d'amorçage du chevalet/anneau seedé (lot inst7) : le buzz
    // ne s'allume pas au même niveau d'enveloppe à chaque coup, et
    // son grésillement meurt donc à un instant différent
    const buzzThreshold = wideWorld
      ? clamp(0.21 + (jrng.float(0.08, 0.34) - 0.21) * 1.7, 0.03, 0.48)
      : jrng.float(0.08, 0.34);
    // le grésillement du chevalet suit l'amplitude au carré : il meurt
    // avant la corde (mesuré lot inst2 : à ∝|x| il gardait le centroïde
    // collé en haut jusqu'à 400 ms, signature de bruit de synthèse)
    let env = 0;
    const envK = Math.exp(-1 / (0.03 * sr));
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      env = Math.max(Math.abs(x), env * envK);
      // coût (lot inst4) : buzz inaudible sous le plancher, on arrête
      if (env < 0.002 && i > sr * 0.1) break;
      const shaped = Math.tanh(x * drive + spec.buzz * 0.18 * x * x) / norm;
      const lit = clamp((env - buzzThreshold) / Math.max(0.1, 1 - buzzThreshold), 0, 1);
      out[i] = shaped * 0.92 + hp.process(rng.float(-1, 1)) * Math.min(1, env) * lit * Math.min(1, env * 2.4 * buzzMul) * spec.buzz * 0.06 * buzzMul * (0.4 + bright * 0.6);
    }
  }
  addClick(out, sr, 3 + bright * 5, cutoff, (0.015 + bright * bright * 0.05) * v.noiseMul, v.seed * 59 + 2, 1200);
  // bruit de jeu structuré (lot inst6) : raclement du risha/onglet/
  // doigt le long de la corde avant le lâcher + toc de caisse, seedés
  // et proportionnels à la vélocité — les cordes du monde n'avaient
  // qu'un click générique, identique en couleur à chaque prise.
  {
    const nrng = new Rng((v.seed ^ 0x6e6f) >>> 0);
    const scrapeAmp = (kind === 'ngoni' ? 0.05 : kind === 'kora' || kind === 'tanpura' ? 0.02 : 0.035)
      * (0.35 + bright * 0.9) * v.noiseMul;
    const bp = new Biquad('bandpass', clamp(cutoff * wScale(nrng.float(0.7, 1.5), 1.7), 900, 9000), 1.1, sr);
    const n = Math.min(out.length, Math.round(nrng.float(0.012, 0.032) * (wideWorld ? 1.5 : 1) * sr));
    const srng2 = new Rng(v.seed * 103 + 7);
    for (let i = 0; i < n; i++) {
      out[i] += bp.process(srng2.float(-1, 1)) * scrapeAmp * Math.exp((-4 * i) / n);
    }
    // toc grave de la caisse/calebasse sous la main ou le médiator
    addClick(out, sr, nrng.float(22, 48), nrng.float(220, 700),
      (kind === 'ngoni' || kind === 'kora' ? 0.04 : 0.026) * (0.6 + bright * 0.5) * v.noiseMul,
      v.seed * 107 + 3);
  }
  const levelDb = spec.buzz > 0.4 ? -5 : -2;
  // dynamique de couche mesurée (lot inst3) : qanun +11,3 dB, oud/tanpura/
  // guzheng ~+9 — avec le gain de lecture, le fort écrasait le mix
  const dynDb = kind === 'qanun' ? -6.5 : kind === 'oud' || kind === 'tanpura' || kind === 'guzheng' ? -4
    : kind === 'sitar' || kind === 'ngoni' ? -3 : kind === 'kora' ? -1 : 0;
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed, levelDb, dynDb,
    rmsNorm: rmsNormFor(kind, midi, bright),
    // lot inst16 : crest doux oud contenu (max 15,5 après v1)
    kneeRatio: kind === 'oud' && v.pool !== undefined ? 0.82 - bright * 0.22 : undefined,
  });
}

type ModalKind = 'balafon' | 'mbira' | 'saron' | 'gender' | 'gong' | 'handpan'
  | 'xylophone' | 'glockenspiel' | 'tubular';

interface ModalSpec {
  dur: number;
  /** [ratio, amplitude, t60 relatif] des modes */
  modes: Array<[number, number, number]>;
  /** paire ombak : second jeu désaccordé de N cents (battement lent) */
  ombakCents: number;
  /** mirliton/buzz 0..1 */
  buzz: number;
  click: [number, number, number];
  /** montée lente du gong (les modes graves arrivent après l'impact) */
  swell?: number;
}

const MODALS: Record<ModalKind, ModalSpec> = {
  // balafon : lame de bois sur calebasse + mirliton qui bourdonne
  balafon: { dur: 1.5, modes: [[1, 1, 1], [3.92, 0.32, 0.22], [9.4, 0.08, 0.07], [0.5, 0.12, 0.5]], ombakCents: 0, buzz: 0.8, click: [6, 2200, 0.09] },
  // mbira : lamelle métal sur caisse, buzz des capsules
  mbira: { dur: 2.2, modes: [[1, 1, 1], [4.6, 0.3, 0.18], [11.2, 0.09, 0.05], [0.98, 0.26, 0.8]], ombakCents: 0, buzz: 0.65, click: [4, 5200, 0.06] }, // lot inst12 : modes supérieurs + lamelle voisine relevés (doux = sinus mesuré)
  // saron : lame de bronze épaisse, paire ombak, amortissement main (court)
  saron: { dur: 2.4, modes: [[1, 1, 1], [2.76, 0.42, 0.5], [5.4, 0.18, 0.22], [8.9, 0.06, 0.1]], ombakCents: 7, buzz: 0, click: [4, 6400, 0.05] },
  // gender : lame bronze mince sur tubes résonateurs, long et doux, ombak
  gender: { dur: 4.2, modes: [[1, 1, 1], [2.74, 0.3, 0.55], [5.43, 0.1, 0.25]], ombakCents: 5, buzz: 0, click: [5, 3600, 0.035] },
  // gong : modes inharmoniques graves, montée après l'impact, ombak
  // 7 cents (à 9 le pic mesuré du gong grave atteignait 6,0 cents)
  gong: { dur: 6.0, modes: [[1, 1, 1], [1.48, 0.7, 0.9], [2.09, 0.55, 0.8], [2.94, 0.4, 0.65], [4.2, 0.26, 0.5], [5.9, 0.14, 0.35]], ombakCents: 7, buzz: 0.12, click: [8, 1600, 0.06], swell: 0.55 },
  // handpan : coque acier, modes accordés 1:2:3 (fondamentale/octave/quinte)
  handpan: { dur: 3.6, modes: [[1, 1, 1], [2, 0.55, 0.8], [3.01, 0.3, 0.55], [4.16, 0.1, 0.3]], ombakCents: 0, buzz: 0, click: [5, 2800, 0.045] },
  // xylophone : lame bois dure, modes 1:3:6, très court et claquant
  xylophone: { dur: 0.9, modes: [[1, 1, 1], [3.01, 0.58, 0.42], [6.2, 0.3, 0.18], [9.8, 0.11, 0.07]], ombakCents: 0, buzz: 0, click: [3, 7000, 0.1] }, // lot inst12 : modes aigus relevés (claquant bois, doux mesuré sinus)
  // glockenspiel : lame acier aiguë, modes hauts inharmoniques, brillant long
  glockenspiel: { dur: 2.8, modes: [[1, 1, 1], [2.99, 0.35, 0.6], [5.8, 0.16, 0.3], [9.7, 0.05, 0.12]], ombakCents: 0, buzz: 0, click: [3, 10000, 0.06] },
  // tubular : tube suspendu, partiels de cloche étirés, hum grave
  tubular: { dur: 4.6, modes: [[0.5, 0.35, 1], [1, 1, 0.9], [2.02, 0.5, 0.6], [2.74, 0.34, 0.45], [3.76, 0.2, 0.3], [5.4, 0.08, 0.16]], ombakCents: 0, buzz: 0, click: [4, 4200, 0.05] },
};

function modal(midi: number, bright01: number, sr: number, kind: ModalKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = MODALS[kind];
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(523.25 / f0, 0.32);
  const dur = clamp(spec.dur * reg, 0.4, 7);
  const out = new Float32Array(Math.round(dur * sr));
  // lot inst12 : mbira/xylophone, plancher de modes supérieurs en
  // doux — mesurés centroïde d'attaque 266-267 Hz à couche 0,15
  // (≈ f0 à MIDI 60, sinus pur) et corps sans dynamique spectrale
  // (centroïde corps doux→fort ×1,03-1,05) ; une vraie lame bois /
  // lamelle garde ses modes et son bruit de jeu en pianissimo.
  const softKind = kind === 'mbira' || kind === 'xylophone';
  // lot inst16 : gender moyRR 0,56 et centroïde d'attaque plat
  // (264→293 Hz doux→fort) — fondamental quasi seul, tube f0 qui
  // re-verrouille la phase. Plancher de modes supérieurs relevé
  // (pente gardée), comme mbira/xylo inst12-14 mais dosé bronze.
  const genderKind = kind === 'gender';
  // lot inst17 : handpan moyRR 0,44, centroïde 267→446 — modes
  // harmoniques 1:2:3 quasi absents en doux (fondamental seul =
  // clone) ; plancher relevé + pente, comme gender inst16.
  // Gender : centroïde toujours plat 293→286 après inst16, pente
  // spectrale franche (doux plus mat, fort plus ouvert).
  const handpanKind = kind === 'handpan';
  const bright = softKind ? 1.42 + bright01 * 0.46
    : genderKind ? 0.95 + bright01 * 1.0 // lot inst17 v2 : doux abaissé essayé, moyRR 0,51→0,54, rejeté
    : handpanKind ? 0.6 + bright01 * 1.0 : 0.28 + bright01 * 1.0; // lot inst14/16/17
  // geste d'exécution : xylophone/balafon (lot inst-suite), étendu
  // lot inst4 à mbira/saron/gender/glockenspiel/handpan/tubular/gong
  // (corrélations 0,69-0,86 avant ; mbira était le recul assumé du
  // lot lames). Jeu ombak : geste sur le jeu principal seul, le jeu
  // désaccordé garde son battement propre.
  const gest = gesture(v.seed, kind, v.take, v.baseSeed, v.pool, kind === 'xylophone' ? 6 : 1); // lot inst12 : mbira mesurée pire en dim 6 (0,90 doux), xylophone meilleure (0,78) ; gender dim 6 essayée inst16, rejetée
  // lot inst6 : le jeu ombak reçoit son propre geste seedé (avant :
  // geste sur le jeu principal seul, jeu désaccordé strictement
  // identique à chaque prise — gender 0,63 / saron 0,50 de
  // corrélation, les plus clones des familles sans pack enregistré).
  // Fente ombak ±35 % et balance du jeu seedées : le battement
  // change de vitesse et de profondeur à chaque coup, comme deux
  // lames réelles frappées à des endroits légèrement différents.
  const gestOmbak = gesture((v.seed ^ 0x6f6d) >>> 0, kind, v.take === undefined ? undefined : v.take + 3, v.baseSeed === undefined ? undefined : (v.baseSeed ^ 0x6f6d) >>> 0, v.pool);
  const orng = new Rng((v.seed ^ 0x6f62) >>> 0);
  // lot inst16 : fente/balance ombak gender plus dispersées en pool
  // (le battement ombak tenait le corps, moyRR 0,54 après v1)
  // lot inst17 : fente/balance ombak gender stratifiées en pool
  // (tirages libres inst16, deux prises retombaient au même
  // battement et recollaient le corps long, moyRR 0,51 restant)
  const ombakDraw = genderKind && v.pool !== undefined ? orng.float(0.35, 1.8) : 0;
  const uOmbak = genderKind ? poolU(v, 'genderombak', 13, (ombakDraw - 0.35) / 1.45) : null;
  const sets = spec.ombakCents > 0
    ? [0, spec.ombakCents * (genderKind && v.pool !== undefined
      ? 0.15 + (uOmbak ?? 0.5) * 2.1 : orng.float(0.65, 1.35))] : [0]; // lot inst19
  sets.forEach((cents, setIdx) => {
    const g = setIdx === 0 ? gest : gestOmbak;
    const contactFc = (softKind || genderKind ? 1000 + 9500 * bright01 * bright01 : 1100 + 8000 * bright01 * bright01) * g.hardnessMul; // lot inst14/16
    const dt = Math.pow(2, cents / 1200);
    // le jeu ombak désaccordé bat contre le principal, plus faible que lui
    const setGainDraw = genderKind && setIdx > 0 && v.pool !== undefined ? orng.float(0.22, 0.88) : 0;
    const uSetGain = genderKind && setIdx > 0 ? poolU(v, 'genderombak', 14, (setGainDraw - 0.22) / 0.66) : null;
    const setGain = setIdx === 0 ? 1
      : genderKind && v.pool !== undefined ? 0.08 + (uSetGain ?? 0.5) * 0.95 : orng.float(0.42, 0.68); // lot inst19
    const shaped: Mode[] = [];
    let fundCount = 0;
    for (const [r, a, t] of spec.modes) {
      // pente spectrale par ratio en plus du contact absolu : à f0 grave
      // le filtre de contact (Hz absolus) ne voyait rien et le gong
      // sonnait identique doux/fort (centroïde 950→944 mesuré, lot inst2)
      const tilt = r > 1.4 ? Math.pow(r, -(softKind || genderKind || handpanKind ? 0.38 : 0.55) * (0.65 - bright01)) : 1; // lot inst17
      // point de frappe seedé par prise (lot inst3 : corrélations
      // 0,87–0,95 entre répétitions avant)
      const j = modeJitter(v.seed + setIdx * 131, r);
      const strike = strikeFactor(r, g.strikeX, bright01, softKind ? 0.4 : genderKind || handpanKind ? 0.35 : 1); // lot inst19
      // lot inst13 : équilibre des modes supérieurs mbira/xylophone
      // plus dispersé par prise (±50 % contre ±30 %) — le point de
      // frappe exact rééquilibre la lame, et c'est cette énergie
      // hors fondamental qui sépare les paires adjacentes en doux
      const amp = a * (1 + (j.amp - 1) * (softKind ? (r > 1.4 ? 1.85 : 1.1) : genderKind || handpanKind ? (r > 1.4 ? 1.5 : 1.0) : 0.75)) * strike // lot inst14/16/17
        * (r > 1.4 ? bright * contactGain(f0 * r, contactFc) * tilt * (softKind ? 1.52 + 0.14 * bright01 : genderKind ? 1.45 + 0.25 * bright01 : handpanKind ? 1.2 + 0.25 * bright01 : 0.8 + 0.45 * bright01) : 1) // lot inst19 : plancher doux ; lot inst14/16/17 : pentes
        * setGain / (sets.length > 1 ? 1.55 : 1);
      const decaySpread = r > 1.4 ? modeJitter(v.seed ^ 0x2f6e, r).t60 ** 2 : 1;
      const t60 = Math.max(0.03, dur * 0.82 * t)
        * Math.pow(j.t60, softKind && r > 1.4 ? 3.4 : (genderKind || handpanKind) && r > 1.4 ? 2.2 : 1) // lot inst14/16/17
        * decaySpread * v.decayMul * (0.94 + bright01 * 0.12);
      if (r > 0.7 && r < 1.4) {
        const fund: Mode = { f: f0 * r * dt, a: amp, t60: t60 * 0.55, t60Slow: t60 * 1.45, slowMix: 0.3 };
        // polarisations sur les deux jeux (lot inst6), chacune avec
        // son geste : la dominante de chaque jeu reste sur sa f0
        // lot inst9 : un second mode quasi-fondamental (mbira 0,98)
        // reçoit son propre geste — avant, même phase/polarisation
        // que le fondamental, mbira restait corrélée 0,87-0,92 entre
        // prises à MIDI 48/72 malgré l'élargissement de fundPhase
        const fg = fundCount++ === 0 ? g : gesture((v.seed ^ 0x2f6e) >>> 0, kind, v.take === undefined ? undefined : v.take + 5, v.baseSeed === undefined ? undefined : (v.baseSeed ^ 0x2f6e) >>> 0, v.pool);
        // lot inst12 : en doux, la polarisation secondaire des
        // mbira/xylophone meurt moins vite (0,42→0,77 du prompt) :
        // le battement pp décorrèle le corps de note, où la pire
        // paire douce restait à 0,84-0,88 (fondamental quasi seul)
        shaped.push(...polarizedFundamental(fund, fg,
          softKind ? 0.42 + (1 - bright01) * 0.62
            : genderKind || handpanKind ? 0.42 + (1 - bright01) * 0.45 : 0.42)); // lot inst13/14/16/17
      } else {
        // mode supérieur désaccordé par prise et par jeu (lot inst7,
        // même raison que les lames : paires à 0,9+ malgré le geste)
        const fMode = r > 1.4
          ? f0 * r * dt * Math.pow(2, ((j.amp - 1) * ((genderKind || handpanKind) && v.pool !== undefined ? 24 : 16)) / 1200) : f0 * r * dt; // lot inst19
        const upPhase = upperPhaseOffset(v, `${kind}${setIdx}`);
        // lot inst14 : phases des modes supérieurs élargies
        // essayées (×1,8 et cercle complet) : crest en baisse mais
        // pires paires moyen/fort en hausse mesurées, rejetées
        // lot inst16 : gender seul ×2,1 (comme piano/epiano, son
        // corps long restait verrouillé moyRR 0,54 après v1)
        shaped.push({ f: fMode, a: amp, t60, phase: modePhase(fMode, v.phaseSeed + setIdx * 7919) * (genderKind || handpanKind ? 2.1 : 1) + upPhase });
        // paire dédoublée des modes aigus (battement), sauf ombak déjà double
        if (r > 1.8 && amp > 0.02 && sets.length === 1) {
          // lot inst13 : fente/part de la paire mbira/xylophone
          // élargies en libre (avant : part fixe 0,36 — battement
          // quasi identique entre prises)
          const uSplit = (softKind || handpanKind) && v.pool !== undefined ? (v.phaseSeed % 1000) / 1000 : null;
          const uSplitGain = (softKind || handpanKind) && v.pool !== undefined ? ((v.phaseSeed >> 3) % 1000) / 1000 : null;
          const fSplit = fMode * Math.pow(2,
            (uSplit === null ? 2.5 + (v.phaseSeed % 40) / 10 : 1.2 + uSplit * 8.3) / 1200); // lot inst14
          shaped.push({
            f: fSplit,
            a: amp * (uSplitGain === null ? 0.36 : 0.12 + uSplitGain * 0.56), // lot inst14
            t60: t60 * 0.9, phase: modePhase(fSplit, v.phaseSeed + setIdx * 7919) * (genderKind || handpanKind ? 2.1 : 1) + upPhase,
          });
        }
      }
    }
    addModes(out, sr, shaped, v.phaseSeed + setIdx * 7919);
  });
  if (genderKind || handpanKind) rotateModes(out, sr, f0, v, kind, 0.6); // lot inst17 (rotation handpan dosée 0,35 essayée : moyRR 0,38→0,47, rejetée ; fort handpan reculé dit)
  // lot inst14 : lamelles/lames voisines sympathiques en pool —
  // le coup excite faiblement les voisines (±1-2 demi-tons), gain/
  // phase/décroissance libres par prise : composante orthogonale
  // au fondamental qui sépare les adjacentes douces (pire 0,75-0,78
  // après élargissement du geste) sans désaccorder la dominante
  if ((softKind || genderKind || handpanKind) && v.pool !== undefined) { // lot inst17 : champs voisins handpan
    const srng = new Rng((v.seed ^ 0x7379) >>> 0);
    const ratios = kind === 'mbira' ? [0.891, 1.122] : [0.944, 1.059]; // voisines xylo ±2 essayées lot inst15 : pire en hausse, rejetées
    const ampMax = kind === 'mbira' ? 0.22 : genderKind ? 0.19 : handpanKind ? 0.17 : 0.16; // lot inst19 (0,21 gender essayé inst16, rejeté)
    // lot inst18 : gain/phase des voisines gender/handpan
    // stratifiés (dims 11/12 pas de 1, comme sympathique pizz
    // inst15) + renfort grave — tirages libres, deux prises
    // distance 2 retombaient alignées (gender pire 0,68 à 36 doux)
    const uNeighGain = genderKind ? (srng.next(), null) : handpanKind ? poolU(v, `${kind}neigh`, 11, srng.next()) : null; // gender stratifié essayé inst18 : moyRR 0,40→0,45, rejeté
    const uNeighPhase = genderKind ? (srng.next(), null) : handpanKind ? poolU(v, `${kind}neigh`, 12, srng.next()) : null;
    const lowReg = genderKind || handpanKind ? 1 + clamp((60 - midi) / 24, 0, 1) * 0.9 : 1;
    addModes(out, sr, ratios.map((r, ri) => ({
      f: f0 * r * Math.pow(2, srng.float(-6, 6) / 1200),
      a: ampMax * (uNeighGain === null ? srng.float(0.3, 1.3)
        : 0.25 + ((uNeighGain + ri * 0.37) % 1) * 1.15)
        * (kind === 'mbira' ? 0.95 + bright01 * 0.3 : handpanKind ? 0.7 + bright01 * 0.95 : genderKind ? 0.85 + bright01 * 0.3 : 0.75 + bright01 * 0.45) * lowReg, // lot inst14/16/17/18 : champs voisins handpan fort (recul inst17)
      t60: dur * srng.float(0.14, 0.38),
      phase: uNeighPhase === null ? srng.float(-Math.PI, Math.PI)
        : (((uNeighPhase + ri * 0.41) % 1) * 2 - 1) * Math.PI,
    })), v.phaseSeed);
  }
  // lot inst15 : rebond de maillet/onglet en pool — second contact
  // faible et retardé (28-85 ms xylo, 20-60 ms mbira), gain
  // stratifié dim 16 (pas de 3 : adjacentes écartées), délai libre.
  // Composante temporelle orthogonale : les pires paires douces
  // restaient 0,69-0,77 malgré geste/voisines, et l'énergie retardée
  // contient le crest (max moyen xylo 17,2 mesuré).
  if ((softKind || genderKind || handpanKind) && v.pool !== undefined) { // lot inst17 : rebond doigt handpan
    const rrng = new Rng((v.seed ^ 0x7262) >>> 0);
    const uReb = poolU(v, `${kind}reb`, 16, rrng.next());
    const rebGain = ((kind === 'xylophone' ? 0.03 : 0.02)
      + (uReb ?? 0.5) * (kind === 'xylophone' ? 0.14 : genderKind || handpanKind ? 0.13 : 0.09)) // lot inst19
      * (genderKind || handpanKind ? 1 + clamp((60 - midi) / 24, 0, 1) * 0.8 : 1); // lot inst17/18
    const reb = new Float32Array(Math.min(out.length, Math.round(sr * 0.4)));
    addModes(reb, sr, [
      { f: f0, a: rebGain, t60: dur * 0.3, phase: rrng.float(-Math.PI, Math.PI) },
      { f: f0 * (kind === 'xylophone' ? 3.01 : genderKind ? 2.74 : handpanKind ? 2.0 : 4.6), a: rebGain * 0.35, t60: dur * 0.1, phase: rrng.float(-Math.PI, Math.PI) }, // lot inst17
    ], v.phaseSeed);
    applyContactRamp(reb, sr, gest.contactMs);
    const delayRaw = kind === 'xylophone'
      ? rrng.float(28, 85) : genderKind || handpanKind ? rrng.float(30, 95) : rrng.float(20, 60);
    // lot inst18 : délai de rebond gender/handpan stratifié dim 15
    const uDelay = handpanKind ? poolU(v, `${kind}reb`, 15, (delayRaw - 30) / 65) : null; // gender stratifié essayé inst18 : moyRR 0,43, rejeté
    const delay = Math.round((uDelay === null ? delayRaw : 24 + uDelay * 82) / 1000 * sr); // lot inst17/18
    for (let i = 0; i < reb.length && delay + i < out.length; i++) out[delay + i] += reb[i];
  }
  // lot inst13 : rampe de contact xylophone allongée en fort
  // (crête d'attaque par empilement des modes à 2-4 ms, crest
  // médian fort 12,9 lot inst12) ; doux quasi inchangé
  applyContactRamp(out, sr, kind === 'xylophone'
    ? gest.contactMs * (0.8 + bright01 * 1.0) : gest.contactMs); // lot inst14 : rampe fort allongée (crest)
  if (spec.swell) {
    // le gong « s'ouvre » : les modes graves montent après l'impact
    // lot inst8 : montée seedée (avant enveloppe identique à chaque
    // coup — gong grave corrélé 0,63 entre prises mesuré)
    const srng = new Rng((v.seed ^ 0x7377) >>> 0);
    const rise = Math.round(spec.swell * srng.float(0.7, 1.35) * sr);
    const floor = srng.float(0.18, 0.5);
    for (let i = 0; i < Math.min(rise, out.length); i++) {
      const x = i / rise;
      out[i] *= floor + (1 - floor) * x * x;
    }
  }
  if (spec.buzz > 0.02) {
    // mirliton/capsules : le buzz est excité par la vibration, il s'éteint
    // donc plus vite qu'elle et croît avec la force de frappe. Avant :
    // ∝|out| sans vélocité — centroïde balafon 3184 Hz doux / 3122 fort
    // et encore 3307 à 400 ms (bruit constant, le tell le plus faux des
    // familles monde, mesuré lot inst2). ∝ env² : décroissance double.
    const rng = new Rng(v.seed * 67 + kind.length);
    // balafon (lot inst-suite) : le mirliton ne s'amorce jamais deux
    // fois pareil — fréquence de bande, gain, délai d'amorçage et
    // exposant d'enveloppe seedés par prise. Mbira/gong inchangés.
    const bp = new Biquad('bandpass', gest.buzzFreq, 0.8, sr);
    let env = 0;
    const envK = Math.exp(-1 / (0.025 * sr));
    // lot inst12 : buzz capsules mbira présent en doux (courbe
    // aplatie, seuil d'amorçage abaissé) — mesuré HF attaque
    // 0,01 % en doux contre 0,22 % en fort, signature absente en pp
    const buzzGain = spec.buzz * 0.27
      * (kind === 'mbira' ? 1.02 + bright01 * 1.15 : 0.3 + bright01 * 0.9) * gest.buzzGainMul; // lot inst14
    const buzzDelay = Math.round((gest.buzzDelayMs / 1000) * sr);
    for (let i = 0; i < out.length; i++) {
      env = Math.max(Math.abs(out[i]), env * envK);
      // buzz inaudible sous env 2·10⁻³ : on arrête de payer le bruit
      if (env < 0.002 && i > sr * 0.05) break;
      if (i < buzzDelay) continue;
      // seuil d'amorçage du mirliton : sous ~-16 dB d'enveloppe, la
      // membrane ne vibre plus — le buzz meurt avant la lame (sans
      // seuil, centroïde encore à 3,1 kHz à 400 ms, mesuré)
      const drive = Math.pow(clamp(kind === 'mbira'
        ? (env * 1.9 - 0.18) / 0.82 : (env * 1.6 - 0.25) / 0.75, 0, 1), gest.buzzPow);
      out[i] += bp.process(rng.float(-1, 1)) * drive * buzzGain;
    }
  }
  addClick(out, sr, (spec.click[0] + bright01 * 2) * (softKind ? 1.9 - bright01 * 0.9 : 1),
    Math.min(spec.click[1], 7000) * (softKind ? 0.75 + bright01 * 0.55 : 0.55 + bright01 * 0.7) * gest.hardnessMul,
    // lot inst12 : clic maillet/onglet mbira/xylophone relevé en doux
    // lot inst13 : xylophone fort, clic redescendu (facteur de crête
    // fort 11,1→12,9 lot inst12, recul dit) — le doux garde son
    // clic, le fort n'a pas besoin d'un transitoire qui écrase le RMS
    Math.min(softKind ? 0.5 : 0.3, spec.click[2] * (kind === 'xylophone'
      ? 5.2 - bright01 * 2.4 : softKind ? 4.7 + bright01 * 1.4 : 3.5 + bright01 * 2)) * v.noiseMul, // lot inst14 : clic fort contenu (crest) sans éteindre le fort
    v.seed * 71 + kind.length, 900);
  if (kind !== 'gong') {
    // lot inst16 : corps/tube gender reculés (le tube f0 Q16
    // re-verrouillait la phase du fondamental à chaque coup)
    addBody(out, sr, v.seed * 29 + kind.length,
      (genderKind ? 0.44 : handpanKind ? 0.62 : 0.7) * v.bodyMul, kind === 'gender' ? f0 : 0, // lot inst17 : corps gender/handpan reculés
      (v.seed ^ 0x3d7a) >>> 0, v, kind);
  }
  addGestureNoise(out, sr, kind, f0, bright01, v);
  // buzz mirliton/capsules déjà HF : air réduit pour gong/balafon/mbira
  addExcitationAir(out, sr, bright01, v,
    // lot inst12 : air d'attaque présent en doux mbira/xylophone
    // (HF mesurée 0,00-0,01 % en doux, l'amp ∝ vélocité² l'éteignait)
    // lot inst13 : air xylophone fort réduit (crest, voir clic)
    kind === 'xylophone' ? 2.9 - bright01 * 2.55
      : kind === 'mbira' ? 1.8 - bright01 * 1.25 // lot inst14
        : kind === 'gong' ? 0.35 : kind === 'balafon' ? 0.55 : 0.75,
    art === 'legato', f0);
  if (kind === 'xylophone') {
    // lot inst12 : « tick » HF du maillet dur sur lame bois, présent
    // en doux (HF attaque mesurée 0,00 % à toutes couches avant :
    // clic passe-bas + air ∝ vélocité², énergie HF négligeable)
    const trng = new Rng((v.seed ^ 0x7469) >>> 0);
    // lot inst13 : tick élargi en libre (fréquence/durée/amplitude)
    const tickFreqRaw = trng.float(6000, 9000);
    const tickDurRaw = trng.float(0.005, 0.01);
    const tickAmpRaw = trng.float(0.7, 1.3);
    const uTickFreq = v.pool !== undefined ? (tickFreqRaw - 6000) / 3000 : null;
    const uTickDur = v.pool !== undefined ? (tickDurRaw - 0.005) / 0.005 : null;
    const uTickAmp = v.pool !== undefined ? (tickAmpRaw - 0.7) / 0.6 : null;
    const bp = new Biquad('bandpass',
      uTickFreq === null ? tickFreqRaw : 5000 + uTickFreq * 5000, 0.8, sr); // lot inst14
    const n = Math.min(out.length, Math.round(
      (uTickDur === null ? tickDurRaw : 0.0035 + uTickDur * 0.009) * sr)); // lot inst14
    // lot inst13 : tick fort nettement redescendu (0,55→0,10 à
    // couche 1, crest fort 12,9 mesuré), doux quasi inchangé
    const amp = (1.0 - bright01 * 0.88) * v.noiseMul
      * (uTickAmp === null ? tickAmpRaw : 0.42 + uTickAmp * 1.16); // lot inst14 // calibré mesuré : à 0,34 la part HF restait à 0,01 %
    const nrng = new Rng((v.seed ^ 0x746a) >>> 0);
    for (let i = 0; i < n; i++) {
      out[i] += bp.process(nrng.float(-1, 1)) * amp * Math.exp((-3.5 * i) / n);
    }
  }
  if (genderKind || handpanKind) applyDamping(out, sr, v, kind, dur); // lot inst17 : main/pencet (profondeur renforcée essayée inst18 : aucun effet mesuré, rejetée)
  const levelDb = kind === 'handpan' || kind === 'gender' || kind === 'tubular' ? 2
    : kind === 'gong' || kind === 'balafon' || kind === 'xylophone' ? -2
    : kind === 'mbira' ? -1 : kind === 'glockenspiel' ? 1 : 0;
  const dynDb = kind === 'handpan' ? 2.5 : kind === 'tubular' ? 2 : kind === 'xylophone' ? 0.5 : 0;
  return finish(out, sr, midi, {
    bright: bright01, articulation: art, seed: v.seed, levelDb, dynDb,
    rmsNorm: rmsNormFor(kind, midi, bright01),
    // lot inst13/14 : genou d'attaque xylophone plus bas en fort
    // (crest moyen médian 12,4/max 16,6 avant) ; mbira nouveau
    // (crest fort 12,1, max doux 15,1 avant), autres inchangées
    kneeRatio: kind === 'xylophone' ? 0.70 - bright01 * 0.36
      : kind === 'mbira' ? 0.78 - bright01 * 0.30 : undefined, // lot inst15 : genoux abaissés (crest max)
  });
}

/**
 * Renders one note of a modelled instrument (mono, MODEL_SR unless given).
 * Options seed/variant/articulation : variation par note déterministe
 * (anti-mitraillette) sans casser les appelants historiques — sans
 * option, graine par défaut dérivée du modèle et de la note.
 * Pour brancher le round-robin en lecture, l'appelant doit inclure la
 * graine dans sa clé de cache (ex. modelVariantSeed(hashPistePas, 0)).
 */
export function renderModelNote(
  model: InstrumentModel, midi: number, layer: number, sr = MODEL_SR,
  options: RenderModelOptions = {},
): Float32Array {
  const m = clamp(Math.round(midi), 12, 115);
  const art: ModelArticulation = options.articulation ?? 'normal';
  let bright = clamp(layer, 0, 1);
  if (art === 'accent') bright = clamp(bright + 0.18, 0, 1);
  if (art === 'legato') bright = clamp(bright - 0.06, 0, 1);
  const modelHash = [...model].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 2166136261);
  const baseSeed = (options.seed ?? modelHash ^ Math.imul(m + 1, 2654435761)) >>> 0;
  const seed = options.variant !== undefined
    ? modelVariantSeed(baseSeed, options.variant)
    : baseSeed;
  const v = variation(seed, options.variant, options.variant !== undefined ? baseSeed : undefined, options.pool, model);
  bright = clamp(bright * v.brightMul, 0, 1);
  switch (model) {
    case 'piano':
      return piano(m, bright, sr, v, art);
    case 'epiano':
      return epiano(m, bright, sr, v, art);
    case 'wurli':
      return wurli(m, bright, sr, v, art);
    case 'guitar':
    case 'nylon':
    case 'eguitar':
    case 'harp':
    case 'koto':
    case 'harpsichord':
    case 'clav':
    case 'pizzicato':
      return plucked(m, bright, sr, model, v, art);
    case 'oud':
    case 'qanun':
    case 'sitar':
    case 'tanpura':
    case 'kora':
    case 'ngoni':
    case 'guzheng':
      return worldString(m, bright, sr, model, v, art);
    case 'balafon':
    case 'mbira':
    case 'saron':
    case 'gender':
    case 'gong':
    case 'handpan':
    case 'xylophone':
    case 'glockenspiel':
    case 'tubular':
      return modal(m, bright, sr, model, v, art);
    default:
      return bars(m, bright, sr, model, v, art);
  }
}
