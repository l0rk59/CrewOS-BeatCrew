// Realistic Audio Engine BeatCrew : réalisme sans gros modèle obligatoire.
// Modélisation physique (cordes Karplus-Strong étendu, membranes modales,
// corps résonants), multisamples round-robin/vélocités/articulations/legato,
// convolution IR (FFT), neural DSP minuscule (MLP résiduel réel), rendu
// hybride par piste, freeze/bounce et QC A/B de réalisme.
//
// Honnêteté : ceci rapproche du réalisme acoustique pour cordes, peaux,
// piano/keys et textures ; ce n'est pas une génération audio neuronale
// type diffusion et ne remplace ni de vrais multisamples licenciés, ni
// l'écoute de Lorenzo.

import type { AudioData, Project, Track } from '../../core/types';
import { audioQc } from './excellence';
import { clamp, finiteOr as finite } from '../../core/util';
import { mulberry32 as seededRandom } from '../../core/random';


/** PRNG déterministe (mulberry32) : rendus reproductibles, A/B honnêtes. */
export { seededRandom };

export const midiToFreq = (midi: number) => 440 * 2 ** ((clamp(midi, 0, 127) - 69) / 12);

/* ------------------------------------------------- modélisation physique */

export interface PluckedStringOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number; // 0..1
  brightness?: number; // 0..1 position/attaque du médiator
  damping?: number; // 0..1 étouffement
  body?: number; // 0..1 résonance du corps
  seed?: number;
  /** raideur de corde 0..1 : dispersion (partiels aigus étirés) */
  stiffness?: number;
  /** articulation : mute/staccato étouffent, accent ouvre le spectre */
  articulation?: Articulation;
}

/**
 * Corde pincée Karplus-Strong étendu : excitation bruit filtrée selon la
 * vélocité, boucle avec allpass fractionnaire (accordage fin), pertes
 * fréquentielles, puis corps résonant modal. Léger : O(n) par voix.
 */
export function renderPluckedString(midi: number, options: PluckedStringOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 2.5, 2.5), 0.05, 12);
  let velocity = clamp(finite(options.velocity ?? 0.8, 0.8), 0.01, 1);
  const brightness = clamp(finite(options.brightness ?? 0.55, 0.55), 0, 1);
  let damping = clamp(finite(options.damping ?? 0.25, 0.25), 0, 1);
  const body = clamp(finite(options.body ?? 0.5, 0.5), 0, 1);
  const stiffness = clamp(finite(options.stiffness ?? 0.4, 0.4), 0, 1);
  if (options.articulation === 'accent') velocity = clamp(velocity + 0.15, 0.01, 1);
  if (options.articulation === 'mute') damping = clamp(damping + 0.55, 0, 1);
  if (options.articulation === 'staccato') damping = clamp(damping + 0.35, 0, 1);
  const freq = midiToFreq(midi);
  const out = new Float32Array(Math.round(sr * seconds));
  const seed = options.seed ?? (midi * 2654435761);
  // t60 déduit de l'étouffement ; fort = corde qui tient plus longtemps
  const t60 = clamp((3.6 * Math.pow(261.6 / freq, 0.3)) * (1 - damping * 0.82) * (0.85 + velocity * 0.35), 0.08, 9);

  // Une polarisation : KS étendu (excitation triangulaire + onglet,
  // perte de boucle selon matériau/vélocité, dispersion de raideur
  // compensée dans l'accordage, fractionnaire exact).
  const polarization = (f0: number, polT60: number, gain: number, polSeed: number) => {
    const period = sr / f0;
    const blend = clamp(0.5 - brightness * 0.16 - velocity * 0.08, 0.2, 0.5);
    const aDisp = -0.3 * stiffness;
    const dispDelay = stiffness > 0.01 ? (1 - aDisp) / (1 + aDisp) : 0;
    const budget = period - blend - dispDelay;
    const delayLen = Math.max(2, Math.floor(budget - 0.001));
    const frac = clamp(budget - delayLen, 0.001, 0.999);
    const apCoef = (1 - frac) / (1 + frac);
    const g = Math.pow(10, -3 / (polT60 * f0));
    const rand = seededRandom(polSeed);
    const line = new Float32Array(delayLen);
    const pickAt = clamp(0.24 - brightness * 0.14 - velocity * 0.04, 0.05, 0.4);
    let lp = 0;
    const lpCoef = 0.1 + 0.85 * brightness * (0.3 + 0.7 * velocity);
    const noiseMix = (0.35 + velocity * 0.9) * velocity;
    for (let i = 0; i < delayLen; i++) {
      const x = i / delayLen;
      const tri = x < pickAt ? x / pickAt : (1 - x) / (1 - pickAt);
      lp += lpCoef * ((rand() * 2 - 1) - lp);
      line[i] = (tri - 0.5) * 0.7 * velocity + lp * noiseMix;
    }
    let mean = 0;
    for (let i = 0; i < delayLen; i++) mean += line[i];
    mean /= delayLen;
    for (let i = 0; i < delayLen; i++) line[i] -= mean;
    let idx = 0;
    let prev = 0;
    let apPrevIn = 0;
    let apPrevOut = 0;
    let dx = 0;
    let dy = 0;
    for (let n = 0; n < out.length; n++) {
      const cur = line[idx];
      let v = g * ((1 - blend) * cur + blend * prev);
      if (stiffness > 0.01) {
        const d = aDisp * v + dx - aDisp * dy;
        dx = v;
        dy = d;
        v = d;
      }
      const ap = apCoef * v + apPrevIn - apCoef * apPrevOut;
      apPrevIn = v;
      apPrevOut = ap;
      line[idx] = ap;
      prev = cur;
      out[n] += cur * gain;
      idx = idx + 1 >= delayLen ? 0 : idx + 1;
    }
  };

  polarization(freq, t60, 1, seed);
  // deuxième polarisation désaccordée de quelques cents, couplée au
  // corps : battement + double décroissance (anti-clone, anti-orgue)
  const polCents = 1.8 + (Math.abs(Math.floor(seed)) % 25) / 10;
  polarization(freq * Math.pow(2, polCents / 1200), t60 * 0.55, 0.34, seed ^ 0x9e3779b9);

  if (body > 0.01) {
    const resonated = modalBody(out, sr, [98, 196, 392, 620], body * 0.5);
    for (let i = 0; i < out.length; i++) out[i] += resonated[i] * body * 0.7;
  }
  // bruit de médiator/onglet : racle aigu ∝ vélocité², seedé
  const rand = seededRandom(seed ^ 0x51ab);
  let hpPrev = 0;
  let hpIn = 0;
  const scrapeN = Math.min(out.length, Math.round(sr * (0.004 + velocity * 0.01)));
  for (let i = 0; i < scrapeN; i++) {
    const noise = rand() * 2 - 1;
    const hp = 0.92 * (hpPrev + noise - hpIn);
    hpPrev = hp;
    hpIn = noise;
    out[i] += hp * (0.008 + velocity * velocity * 0.07) * Math.exp((-4 * i) / scrapeN);
  }
  return normalizePeak(out, 0.35 + 0.54 * velocity);
}

export interface MembraneOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number;
  tension?: number; // 0..1
  damping?: number;
  seed?: number;
}

/**
 * Inclinaison spectrale de membrane selon la frappe (v4) : un coup
 * fort excite les modes aigus, un coup doux ne garde que le fondamental.
 * Facteur du mode m, borné, neutre ≈ vel 0,6 pour les modes graves.
 */
export function membraneModeTilt(velocity: number, mode: number): number {
  const v = clamp(finite(velocity, 0.85), 0.01, 1);
  return Math.pow(0.45 + 0.75 * v, Math.max(0, mode) * 0.55);
}

/** Membrane modale (kick/snare/tom acoustiques) : modes de Bessel approchés. */
export function renderMembrane(midi: number, options: MembraneOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 1.2, 1.2), 0.05, 6);
  const velocity = clamp(finite(options.velocity ?? 0.85, 0.85), 0.01, 1);
  const tension = clamp(finite(options.tension ?? 0.5, 0.5), 0, 1);
  const damping = clamp(finite(options.damping ?? 0.4, 0.4), 0, 1);
  const base = midiToFreq(midi) * (0.7 + 0.6 * tension);
  const ratios = [1, 1.59, 2.14, 2.3, 2.65, 2.92, 3.5, 4.06];
  const out = new Float32Array(Math.round(sr * seconds));
  const rand = seededRandom(options.seed ?? 987654321);
  const phases = ratios.map(() => rand() * Math.PI * 2);
  for (let n = 0; n < out.length; n++) {
    const t = n / sr;
    let v = 0;
    for (let m = 0; m < ratios.length; m++) {
      const decay = Math.exp(-t * (6 + damping * 26) * (1 + m * 0.55));
      v += Math.sin(2 * Math.PI * base * ratios[m] * t + phases[m]) * decay
        * membraneModeTilt(velocity, m) / (1 + m * 0.9);
    }
    // Bruit d'attaque de baguette/peau, très court, suit la frappe.
    if (n < sr * 0.012) v += (rand() * 2 - 1) * (1 - n / (sr * 0.012)) * 0.35 * (0.4 + 0.6 * velocity);
    out[n] = v * velocity;
  }
  // Avant : crête normalisée à 0,92 quelle que soit la vélocité —
  // la dynamique était effacée. Maintenant le niveau suit la frappe.
  return normalizePeak(out, 0.3 + 0.62 * velocity);
}

/** Corps résonant : banque de résonateurs deux-pôles (modal synthesis). */
export function modalBody(input: Float32Array, sampleRate: number, modesHz: number[], amount = 0.4): Float32Array {
  const out = new Float32Array(input.length);
  const states = modesHz.slice(0, 12).map((hz) => {
    const f = clamp(hz, 30, sampleRate / 2 - 100);
    // Q ~12 : le mode sonne quelques centaines de ms dans le grave.
    // Gain normalisé pour un pic ≈ amount/modes à la résonance
    // (avant : pic ×100+ dans le grave, le corps écrasait la note).
    const q = 12;
    const r = Math.exp((-Math.PI * f) / (q * sampleRate));
    const w = (2 * Math.PI * f) / sampleRate;
    return {
      r, cos: Math.cos(w), y1: 0, y2: 0,
      gain: (amount / Math.max(1, modesHz.length)) * 2 * (1 - r) * Math.sin(w),
    };
  });
  for (let n = 0; n < input.length; n++) {
    let v = 0;
    for (const s of states) {
      const y = input[n] * s.gain + 2 * s.r * s.cos * s.y1 - s.r * s.r * s.y2;
      s.y2 = s.y1;
      s.y1 = y;
      v += y;
    }
    out[n] = v;
  }
  return out;
}

export function normalizePeak(channel: Float32Array, peak = 0.89): Float32Array {
  let max = 0;
  for (const v of channel) max = Math.max(max, Math.abs(v));
  if (max <= 1e-9) return channel;
  const g = clamp(peak, 0.01, 1) / max;
  if (Math.abs(g - 1) < 1e-6) return channel;
  const out = new Float32Array(channel.length);
  for (let i = 0; i < channel.length; i++) out[i] = channel[i] * g;
  return out;
}

/* ------------------------------------------- corde frottée (stick-slip) */

export interface BowedStringOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number; // 0..1 vitesse d'archet
  bowPressure?: number; // 0..1 force d'appui
  bowPosition?: number; // 0..1 distance au chevalet (0 = sul ponticello)
  vibrato?: number; // 0..1 profondeur (entrée retardée)
  body?: number; // 0..1 caisse (violon/violoncelle selon registre)
  seed?: number;
  articulation?: Articulation;
}

/**
 * Corde frottée waveguide : deux lignes à retard (sillet/chevalet)
 * séparées par le point d'archet, jonction de diffusion à friction
 * stick-slip (la corde colle à l'archet puis glisse une fois par
 * période — mouvement de Helmholtz), pertes au chevalet, bruit de
 * colophane proportionnel au glissement, vibrato retardé par modulation
 * des délais, caisse modale. Avant : aucun modèle frotté, seulement une
 * wavetable statique « strings » sans archet.
 */
export function renderBowedString(midi: number, options: BowedStringOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 2.5, 2.5), 0.1, 12);
  const velocity = clamp(finite(options.velocity ?? 0.75, 0.75), 0.01, 1);
  const pressure = clamp(finite(options.bowPressure ?? 0.55, 0.55), 0.02, 1);
  const beta = clamp(0.05 + finite(options.bowPosition ?? 0.35, 0.35) * 0.22, 0.04, 0.3);
  const vibratoAmt = clamp(finite(options.vibrato ?? 0.7, 0.7), 0, 1);
  const bodyAmt = clamp(finite(options.body ?? 0.6, 0.6), 0, 1);
  const freq = midiToFreq(midi);
  const period = sr / freq;
  const out = new Float32Array(Math.round(sr * seconds));
  const rand = seededRandom(options.seed ?? (midi * 40503 + 17));
  // ligne à retard puissance de deux : masque au lieu de modulo par
  // échantillon (coût rendu lot inst2, valeurs identiques : le délai
  // reste < size, seul le tampon grandit)
  let size = 16;
  while (size < Math.ceil(period) + 8) size <<= 1;
  const mask = size - 1;
  const nut = new Float32Array(size);
  const bridge = new Float32Array(size);
  for (let i = 0; i < size; i++) { nut[i] = (rand() * 2 - 1) * 0.002; bridge[i] = (rand() * 2 - 1) * 0.002; }
  let write = 0;
  const read = (line: Float32Array, delay: number) => {
    const pos = write - delay;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const a = line[i0 & mask];
    const b = line[(i0 + 1) & mask];
    return a + (b - a) * fr;
  };
  const bowVelBase = 0.22 + velocity * 0.85;
  const attack = options.articulation === 'staccato' ? 0.03 : 0.05 + (1 - velocity) * 0.09;
  const releaseStart = Math.max(attack, seconds - (options.articulation === 'staccato' ? 0.35 : 0.18));
  let bridgeLp = 0;
  let outLp = 0;
  let outLp2 = 0;
  let noiseLp = 0;
  let noiseLp2 = 0;
  const vibPhase = rand() * Math.PI * 2;
  const vibRate = 5.35 * (0.94 + rand() * 0.12); // lot inst9 : vitesse de vibrato propre à la prise
  // paramètres lents (enveloppe, vibrato ~5,35 Hz) recalculés par bloc de
  // 32 échantillons (0,7 ms) au lieu de sin/pow/exp par échantillon :
  // écart de hauteur < 0,05 cent, coût rendu divisé (lot inst2)
  let env = 0;
  let bowVel = 0;
  let fMax = 0;
  let nutDelay = period * (1 - beta);
  let bridgeDelay = period * beta;
  let scratch = 1.6;
  // rayonnement 2 pôles : le signal au chevalet est quasi dent de scie
  // jusqu'à Nyquist ; la caisse rayonne surtout sous ~4 kHz (bridge
  // hill ~2,7 kHz puis chute). Un seul pôle laissait le centroïde à
  // 5,5-6,3 kHz et le doux plus brillant que le fort (mesuré lot inst2 :
  // 6050 doux > 5413 fort avant, 5524 > 5338 après le 1er correctif).
  // lot inst3, mesuré : centroïde sustain 2852 Hz en doux vs 2868 en
  // fort (insensible à la vélocité) et bruit inter-harmonique à
  // -6,7 dB en doux (plus de bruit que d'harmoniques : le modèle ne
  // verrouillait pas Helmholtz, crunch d'archet lent trop appuyé —
  // diagramme de Schelleng : à basse vitesse d'archet, la force max
  // avant crunch chute). Rayonnement plus fermé en doux, colophane
  // ∝ vitesse au carré, fMax recalé ci-dessous.
  // lot inst9, mesuré paramètres app : centroïde sustain la3 fort
  // 566 Hz, air >6 kHz 0,18 % (doux 340 Hz) — le rayonnement 2 pôles
  // fermait tout, cordes « mat » sans HF. Ouvert surtout en fort
  // (le chevalet rayonne ses aigus quand l'archet pousse), le doux
  // reste sombre : la dynamique spectrale s'élargit au lieu de se
  // déplacer. Colophane relevée et moins passe-bas dans la boucle.
  const radCoef = 0.2 + velocity * 0.52;
  const rosinGain = (0.007 + pressure * 0.034) * (0.12 + velocity * velocity * 0.88);
  // morsure d'archet (lot inst10) : mesuré, le HF d'attaque relatif
  // était inversé (doux 0,16-0,22 contre fort 0,02-0,03) — en fort
  // le fondamental montait sans le « catch » de colophane qui signe
  // un vrai coup d'archet appuyé. Bruit bande haute ~3-7 kHz,
  // attaque ~6 ms, extinction ~40 ms, ∝ vélocité²·pression : en
  // doux il est quasi absent, en fort il mord puis le ton prend.
  const biteAmp = 0.13 * velocity * velocity * velocity * velocity * (0.4 + pressure * 0.6);
  const biteDecay = Math.exp(-1 / (0.04 * sr));
  const biteRampK = 1 - Math.exp(-1 / (0.006 * sr));
  let biteEnv = 1;
  let biteRamp = 0;
  let biteLp = 0;
  for (let n = 0; n < out.length; n++) {
    if ((n & 31) === 0) {
      const t = n / sr;
      // enveloppe d'archet : capture de Helmholtz progressive, relâchement
      env = Math.min(1, t / attack);
      env = env * env * (3 - 2 * env);
      if (t > releaseStart) env *= Math.exp(-(t - releaseStart) / 0.09);
      bowVel = bowVelBase * env;
      // Schelleng : force d'archet admissible ∝ vitesse d'archet ;
      // à pression égale, le doux doit appuyer moins, sinon
      // glissements multiples = bruit (mesuré -6,7 dB inter-harm.)
      fMax = (0.25 + pressure * 1.5) * (0.55 + velocity * 0.45) * Math.max(0.02, env);
      scratch = t < attack * 1.6 ? 1.6 : 1;
      // vibrato retardé : modulation des délais (hauteur), pas un LFO d'amp
      const vibRamp = clamp((t - 0.32) / 0.45, 0, 1);
      const cents = vibratoAmt * 24 * vibRamp * Math.sin(2 * Math.PI * vibRate * t + vibPhase);
      const scale = Math.pow(2, -cents / 1200);
      nutDelay = Math.max(2, period * (1 - beta) * scale);
      bridgeDelay = Math.max(1.5, period * beta * scale);
    }
    const nutOut = read(nut, nutDelay);
    const bridgeOutRaw = read(bridge, bridgeDelay);
    // pertes au chevalet : réflexion inversée + passe-bas (corps qui boit)
    bridgeLp += 0.32 * (bridgeOutRaw - bridgeLp);
    const bridgeOut = -0.985 * bridgeLp - 0.01 * bridgeOutRaw;
    const nutRefl = -0.995 * nutOut;
    // friction stick-slip : résolution implicite approchée (3 itérations)
    // v_corde(point d'archet) = ondes entrantes + force de friction
    const incoming = nutRefl + bridgeOut;
    let force = 0;
    let dv = bowVel - incoming;
    // 3 itérations nécessaires (lot inst3, mesuré : à 2, le bruit
    // inter-harmonique remonte à -2,5 dB en pression forte)
    for (let it = 0; it < 3; it++) {
      dv = bowVel - (incoming + force);
      // exp rationnelle : la courbe de friction
      // bouge de < 1 % près du stick, le coût par échantillon chute
      const q = (dv / 0.4) ** 2;
      force = fMax * Math.tanh(dv / 0.07) / (1 + 0.45 * q + 0.101 * q * q + 0.015 * q * q * q);
    }
    const toNut = bridgeOut + force * 0.5;
    const toBridge = nutRefl + force * 0.5;
    nut[write & mask] = clamp(toNut, -2.5, 2.5);
    bridge[write & mask] = clamp(toBridge, -2.5, 2.5);
    write++;
    // bruit de colophane : bande limitée (avant : différence = souffle
    // aigu constant qui rendait le doux plus brillant que le fort),
    // proportionnel à la vitesse d'archet, fort pendant le glissement
    const slip = clamp(Math.abs(dv) * 1.6, 0, 1);
    const noise = rand() * 2 - 1;
    noiseLp += 0.36 * (noise - noiseLp);
    noiseLp2 += 0.035 * (noise - noiseLp2);
    outLp += radCoef * (bridgeOutRaw - outLp);
    outLp2 += radCoef * (outLp - outLp2);
    biteLp += 0.5 * (noise - biteLp);
    biteRamp += (1 - biteRamp) * biteRampK;
    const bite = (noise - biteLp) * biteAmp * biteEnv * biteRamp;
    biteEnv *= biteDecay;
    out[n] = outLp2 * 1.5 + (noiseLp - noiseLp2) * rosinGain * slip * scratch * env + bite;
  }
  if (bodyAmt > 0.01) {
    // caisse : modes d'air/bois + bridge hill ~2,7 kHz
    const cello = midi < 55;
    const modes = cello ? [98, 175, 240, 420, 1500] : [275, 460, 530, 1000, 2700];
    const resonated = modalBody(out, sr, modes, bodyAmt * 0.85);
    for (let i = 0; i < out.length; i++) out[i] = out[i] * 0.82 + resonated[i] * bodyAmt * 0.85;
  }
  // fondu de fin propre
  const fade = Math.min(out.length, Math.round(0.03 * sr));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalizePeak(out, 0.32 + 0.55 * velocity);
}

/* ------------------------------------------------------ vents (waveguide) */

export type WindKind = 'clarinet' | 'sax' | 'flute' | 'brass';

export interface WindOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number; // 0..1 pression de souffle
  breath?: number; // 0..1 bruit de souffle
  vibrato?: number; // 0..1
  seed?: number;
  articulation?: Articulation;
}

/**
 * Vent waveguide : tuyau à retard fermé par réflexion passe-bas au
 * pavillon, excitateur non linéaire par famille — anche auto-oscillante
 * (clarinette : tuyau fermé-ouvert, harmoniques impaires ; sax : conique,
 * toutes harmoniques), jet d'air (flûte : souffle dominant), lèvres
 * (cuivres : enrichissement spectral quand on pousse). Souffle injecté
 * dans le tuyau (filtré par lui), coup de langue à l'attaque, vibrato
 * de pression retardé, hauteur qui se pose après l'attaque.
 * Avant : wavetables statiques sans souffle ni anche.
 */
export function renderWind(midi: number, kind: WindKind, options: WindOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 2.5, 2.5), 0.1, 12);
  const velocity = clamp(finite(options.velocity ?? 0.75, 0.75), 0.01, 1);
  const breathAmt = clamp(finite(options.breath ?? (kind === 'flute' ? 0.65 : 0.35), 0.35), 0, 1);
  const vibratoAmt = clamp(finite(options.vibrato ?? 0.6, 0.6), 0, 1);
  const freq = midiToFreq(midi);
  const period = sr / freq;
  const out = new Float32Array(Math.round(sr * seconds));
  const rand = seededRandom(options.seed ?? (midi * 65599 + kind.length * 131));
  // longueur du tuyau : clarinette fermée-ouverte = demi-période inversée
  const boreLen = kind === 'clarinet' ? period / 2 : period;
  let size = 16;
  while (size < Math.ceil(period) + 8) size <<= 1;
  const mask = size - 1;
  const bore = new Float32Array(size);
  let write = 0;
  const read = (delay: number) => {
    const pos = write - delay;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const a = bore[i0 & mask];
    const b = bore[(i0 + 1) & mask];
    return a + (b - a) * fr;
  };
  const attack = options.articulation === 'staccato' ? 0.025 : 0.04 + (1 - velocity) * 0.06;
  const releaseStart = Math.max(attack, seconds - (options.articulation === 'staccato' ? 0.3 : 0.16));
  let reflLp = 0;
  let breathLp = 0;
  let breathLp2 = 0;
  let radLp = 0;
  let phase = rand() * Math.PI * 2;
  const vibPhase = rand() * Math.PI * 2;
  // lot inst9 : variation de prise seedée — avant, seules la phase
  // initiale et le souffle changeaient, l'excitateur déterministe
  // verrouillait la forme d'onde (corrélations de graines 0,33-0,47,
  // paires à 0,97). Vitesse/profondeur de vibrato, micro-désaccord
  // (±3 cents, jamais faux) et balance de souffle propres à la prise.
  const vibRate = 5.1 * (0.93 + rand() * 0.14);
  const vibDepth = 0.8 + rand() * 0.45;
  const detuneCents = (rand() * 2 - 1) * 3;
  const breathMul = 0.8 + rand() * 0.5;
  // micro-jitter cycle à cycle (pression humaine, seedé)
  let jitter = 1;
  let jitterTarget = 1;
  // souffle : il croît plus vite que le ton quand on pousse, et il est
  // bande-limitée. Avant : bruit aigu ∝ env seul — flûte douce centroïde
  // 3650 Hz contre 2406 en fort, clarinette/sax/cuivre inversés aussi
  // (mesuré lot inst2) : le doux sonnait en souffle, le fort en ton.
  const breathGain = breathAmt * (kind === 'flute' ? 0.13 : 0.05) * Math.pow(velocity, 1.35) * breathMul;
  // air de souffle direct (lot inst10) : le souffle injecté dans le
  // tuyau est passe-bas par construction — mesuré, part >6 kHz du
  // sustain fort flûte 0,03 %, clarinette 0,01 % : aucun « chiff »
  // de jet ni souffle d'anche, les vents sonnaient en tuyau fermé.
  // Une part du bruit rayonne sans passer par le tuyau (jet sur
  // l'embouchure, fuites d'anche), bande haute, ∝ vélocité^2,6 :
  // présente en fort, quasi absente en doux. Intégration inf14 :
  // exposant 1,6 -> 2,6 — à 1,6 la flûte douce (v 0,35) gardait
  // un centroïde de 1694 Hz (souffle aigu dominant, le défaut
  // inst2) ; le fort (0,95) est quasi inchangé.
  const airGain = breathAmt * (kind === 'flute' ? 0.3 : kind === 'sax' ? 0.16
    : kind === 'clarinet' ? 0.14 : 0.09) * Math.pow(velocity, 2.6) * breathMul;
  let airLp = 0;
  // paramètres lents par bloc de 32 (enveloppe, vibrato, pose de hauteur)
  let env = 0;
  let pressure = 0;
  let delay = boreLen * 0.972;
  let phaseInc = (2 * Math.PI * freq) / sr;
  let clarK = 1.1;
  const clarOff = 0.1 * velocity;
  for (let n = 0; n < out.length; n++) {
    if ((n & 31) === 0) {
      const t = n / sr;
      env = Math.min(1, t / attack);
      env = env * env * (3 - 2 * env);
      // coup de langue : surpression brève à l'attaque
      const tongue = 1 + 0.35 * Math.exp(-t / 0.035) * (options.articulation === 'legato' ? 0.3 : 1);
      if (t > releaseStart) env *= Math.exp(-(t - releaseStart) / 0.07);
      if ((n & 255) === 0) jitterTarget = 1 + (rand() * 2 - 1) * 0.035;
      jitter += 0.128 * (jitterTarget - jitter);
      const vibRamp = clamp((t - 0.3) / 0.4, 0, 1);
      const vibSin = Math.sin(2 * Math.PI * vibRate * t + vibPhase);
      const vib = 1 + vibratoAmt * 0.028 * vibDepth * vibRamp * vibSin;
      pressure = (0.3 + velocity * 0.85) * env * tongue * vib * jitter;
      // hauteur qui se pose : quelques cents de dérive à l'attaque
      const settleCents = detuneCents + 9 * Math.exp(-t / 0.06) + vibratoAmt * 13 * vibDepth * vibRamp * vibSin;
      delay = Math.max(2, boreLen * 0.972 * Math.pow(2, -settleCents / 1200));
      phaseInc = (2 * Math.PI * freq * Math.pow(2, settleCents / 1200)) / sr;
      clarK = 1.1 + velocity * 2.4 * env;
    }
    const boreOut = read(delay);
    // réflexion au pavillon : les aigus rayonnent (sortent), les graves reviennent
    reflLp += (kind === 'brass' ? 0.42 : 0.3) * (boreOut - reflLp);
    const reflected = -0.94 * reflLp;
    // souffle : bruit injecté dans le tuyau, donc coloré par ses modes
    const noise = rand() * 2 - 1;
    breathLp += (kind === 'flute' ? 0.34 : 0.24) * (noise - breathLp);
    breathLp2 += 0.03 * (noise - breathLp2);
    const breathNoise = (breathLp - breathLp2) * breathGain * env;
    // Excitateur forcé + tuyau résonant : l'auto-oscillation anche/jet
    // pure saute de mode ou sature en DC aux extrêmes de vélocité en
    // rendu déterministe (mesuré) ; ici la forme d'onde de l'excitateur
    // (anche, jet, lèvres) nourrit le peigne modal du tuyau, qui impose
    // ses résonances, et le souffle traverse le tuyau comme le vrai.
    phase += phaseInc;
    const sin = Math.sin(phase);
    let exciter: number;
    if (kind === 'clarinet') {
      // anche sur tuyau fermé : quasi-carré doux, paires en fort
      exciter = (Math.tanh(clarK * (sin + clarOff)) - Math.tanh(clarK * clarOff)) / Math.tanh(clarK);
    } else if (kind === 'sax') {
      // anche conique : dent de scie adoucie, buzz d'anche
      const frac = (phase / (2 * Math.PI)) % 1;
      // lot inst9 : excitateur mesuré hors ligne — tanh(k·scie) avec
      // k croissant et la loi de puissance p>1 inversaient tous deux
      // le spectre (centroïde harmonique 2,92 doux → 2,33 fort ; H2
      // 1,7× le fondamental en doux pour la loi de puissance). k
      // décroissant : doux quasi-carré rond (2,35), fort scie riche
      // (3,29) — l'anche qui s'ouvre laisse passer les harmoniques.
      exciter = Math.tanh((2.6 - 1.6 * velocity) * (2 * frac - 1)) * 0.8 + 0.25 * sin;
    } else if (kind === 'flute') {
      // jet : fondamental dominant, octave qui monte avec le souffle
      exciter = sin + (0.14 + velocity * 0.34) * Math.sin(2 * phase + 0.4)
        + velocity * 0.08 * Math.sin(3 * phase);
    } else {
      // lèvres : impulsion qui se resserre quand on pousse (brassiness)
      const threshold = clamp(0.02 + velocity * 0.68, 0.02, 0.75); // doux : lèvres ouvertes (sinus) ; fort : fermeture nette (impulsion)
      const lip = Math.max(0, sin - threshold) / Math.max(0.08, 1 - threshold);
      exciter = Math.tanh((lip - 0.3) * (1.2 + velocity * 2.2)) * 1.1;
    }
    // lot inst9 : feedback sax abaissé — à 0,84 la résonance du
    // tuyau au fondamental explosait en fort (amplitude ×6,6 doux→
    // fort contre ×~2 pour les harmoniques, mesuré) et le centroïde
    // s'inversait malgré l'excitateur enrichi
    const feedback = kind === 'clarinet' ? reflected * 0.7
      : -reflected * (kind === 'brass' ? 0.86 - velocity * 0.3 : kind === 'sax' ? 0.72 : 0.84);
    const boreIn = feedback + exciter * pressure * 0.55 + breathNoise;
    bore[write & mask] = clamp(boreIn, -2.5, 2.5);
    write++;
    // rayonnement : ce qui sort au pavillon (passe-bas de pavillon :
    // l'onde dans le tuyau est plus carrée que le son rayonné)
    // rayonnement qui s'ouvre avec la dynamique (doux plus sombre)
    // lot inst9, mesuré : centroïdes sustain fort sax 378 / clarinette
    // 284 / cuivres 422 Hz, air ≈ 0 % — pavillon trop fermé, vents
    // « mat ». Ouvert par famille, toujours plus sombre en doux.
    const radCoef = (kind === 'clarinet' ? 0.3 : kind === 'sax' ? 0.64 : kind === 'brass' ? 0.44 + velocity * 0.5 : 0.72)
      * (kind === 'brass' ? 1 : 0.6 + velocity * 0.4);
    radLp += radCoef * (boreOut - radLp);
    // présence de pavillon (lot inst9) : les modes aigus du tuyau
    // rayonnent d'autant mieux qu'on pousse — sans ce terme, ouvrir
    // le passe-bas ne déplaçait pas le centroïde (fondamental trop
    // dominant en puissance : sax doux 404 > fort 347 Hz mesuré,
    // inversé par le souffle relatif en doux)
    const presScale = kind === 'clarinet' ? 0.75 : kind === 'flute' ? 0.45 : 1;
    const presence = (boreOut - radLp) * presScale * (0.04 + 0.62 * velocity * velocity);
    // non-linéarité d'anche/lèvres au rayonnement (lot inst9) : le
    // tuyau+boucle sont trop passe-bas pour que le pavillon seul
    // enrichisse (présence seule : centroïde inchangé mesuré). La
    // fermeture de l'anche/des lèvres crée les harmoniques quand on
    // pousse — fonction impaire, la clarinette garde ses impaires.
    const k = kind === 'sax' ? 0.8 + 2.3 * velocity * velocity
      : kind === 'brass' ? 0.8 + 1.9 * velocity * velocity
      : kind === 'clarinet' ? 0.7 + 1.3 * velocity * velocity
      : 0.6 + 0.5 * velocity * velocity;
    const radiated = Math.tanh(k * (radLp * 1.05 + presence)) / Math.tanh(k * 0.85);
    // buzz d'anche/lèvres direct (lot inst9) : une part de
    // l'excitateur rayonne sans passer par le tuyau, ∝ vélocité²
    const buzz = kind === 'flute' ? 0 : exciter * 0.1 * velocity * velocity * env;
    airLp += 0.62 * (noise - airLp);
    out[n] = radiated + buzz - reflected * 0.18 + breathNoise * 0.5
      + (noise - airLp) * airGain * env;
  }
  // inclinaison spectrale de rayonnement (lot inst9) : le sax
  // restait inversé (centroïde 696 doux → 427 fort mesuré, H2 >
  // fondamental en doux : le peigne du tuyau sonne ses harmoniques
  // quand la pression est basse, le fondamental sature en fort).
  // Un vrai pavillon/anche assombrit le doux et ouvre le fort :
  // mélange passe-haut ∝ vélocité², négatif en doux.
  {
    const tilt = (kind === 'sax' ? -0.5 + 1.15 * velocity * velocity
      : -0.35 + 0.85 * velocity * velocity);
    let lp = 0;
    for (let i = 0; i < out.length; i++) {
      lp += 0.22 * (out[i] - lp);
      out[i] += tilt * (out[i] - lp);
    }
  }
  const fade = Math.min(out.length, Math.round(0.03 * sr));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalizePeak(out, 0.3 + 0.56 * velocity);
}

/* ---------------------------------------------------------- convolution IR */

function fft(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((invert ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
        const vi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Convolution FFT mono (IR réverbération / corps / ampli). Bornée en taille. */
export function convolveIr(input: Float32Array, ir: Float32Array, wet = 0.35): Float32Array {
  const maxLen = 1 << 21;
  const size = Math.min(maxLen, 1 << Math.ceil(Math.log2(Math.max(2, input.length + ir.length))));
  const aRe = new Float64Array(size);
  const aIm = new Float64Array(size);
  const bRe = new Float64Array(size);
  const bIm = new Float64Array(size);
  aRe.set(input.subarray(0, size));
  // Normalisation d'énergie de l'IR : sans elle, une IR longue explose le
  // gain (mesuré +13 dB de crête sur la reverb noyau).
  let irEnergy = 0;
  for (let i = 0; i < Math.min(ir.length, size); i++) irEnergy += ir[i]! * ir[i]!;
  const irScale = irEnergy > 0 ? 1 / Math.sqrt(irEnergy) : 1;
  for (let i = 0; i < Math.min(ir.length, size); i++) bRe[i] = ir[i]! * irScale;
  fft(aRe, aIm, false);
  fft(bRe, bIm, false);
  for (let i = 0; i < size; i++) {
    const re = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    const im = aRe[i] * bIm[i] + aIm[i] * bRe[i];
    aRe[i] = re;
    aIm[i] = im;
  }
  fft(aRe, aIm, true);
  const outLen = Math.min(maxLen, input.length + ir.length - 1);
  const out = new Float32Array(outLen);
  const w = clamp(wet, 0, 1);
  for (let i = 0; i < outLen; i++) {
    const dry = i < input.length ? input[i] : 0;
    out[i] = dry * (1 - w) + aRe[i] * w;
  }
  return out;
}

/** IR synthétique d'espace (studio/room/hall) déterministe, pré-delay inclus. */
export function syntheticImpulseResponse(
  sampleRate: number,
  kind: 'studio' | 'room' | 'hall' | 'plate' = 'room',
  seed = 424242,
): Float32Array {
  const seconds = kind === 'hall' ? 2.8 : kind === 'plate' ? 1.8 : kind === 'room' ? 1.1 : 0.55;
  const preDelay = Math.round(sampleRate * (kind === 'hall' ? 0.045 : 0.018));
  const out = new Float32Array(Math.round(sampleRate * seconds));
  const rand = seededRandom(seed);
  let lp = 0;
  const damp = kind === 'plate' ? 0.35 : 0.55;
  for (let i = preDelay; i < out.length; i++) {
    const t = (i - preDelay) / sampleRate;
    const noise = rand() * 2 - 1;
    lp += damp * (noise - lp);
    const early = t < 0.08 && rand() > 0.92 ? noise * 0.7 : 0;
    out[i] = (lp + early) * Math.exp(-t * (kind === 'hall' ? 2.2 : 4.5)) * 0.5;
  }
  return out;
}

/* ------------------------------------------------------------ multisamples */

export type Articulation = 'normal' | 'staccato' | 'legato' | 'pizzicato' | 'mute' | 'accent';

export interface MultisampleZone {
  id: string;
  sampleId: string;
  rootMidi: number;
  lowMidi: number;
  highMidi: number;
  velocityLow: number; // 0..127
  velocityHigh: number;
  roundRobin: number;
  articulation: Articulation;
  license: string;
  provenance: string;
}

export interface MultisampleChoice {
  zone: MultisampleZone;
  pitchRatio: number;
  gain: number;
  crossfadeMs: number;
  humanize: { timingMs: number; velocityDelta: number; detuneCents: number };
  reason: string;
}

/**
 * Choix multisample : zone note+vélocité+articulation, round-robin qui
 * évite la répétition immédiate, legato = crossfade, humanisation bornée
 * et déterministe. Aucune zone sans licence claire n'est choisie.
 */
export function chooseMultisample(
  zones: MultisampleZone[],
  input: { midi: number; velocity: number; articulation?: Articulation; previousZoneId?: string; seed?: number; humanize?: number },
): MultisampleChoice | null {
  const velocity = clamp(Math.round(input.velocity), 1, 127);
  const articulation = input.articulation ?? 'normal';
  const usable = zones.filter((z) =>
    z.license.trim().length > 0
    && !/unknown|unclear|non.?commercial/i.test(z.license)
    && input.midi >= z.lowMidi && input.midi <= z.highMidi);
  if (!usable.length) return null;
  const scored = usable.map((zone) => {
    let score = 100;
    if (zone.articulation === articulation) score += 40;
    else if (articulation === 'legato' && zone.articulation === 'normal') score += 10;
    else score -= 25;
    if (velocity >= zone.velocityLow && velocity <= zone.velocityHigh) score += 30;
    else score -= Math.min(30, Math.abs(velocity - (velocity < zone.velocityLow ? zone.velocityLow : zone.velocityHigh)) / 3);
    score -= Math.abs(input.midi - zone.rootMidi) * 2;
    if (zone.id === input.previousZoneId) score -= 18; // anti mitraillette
    return { zone, score };
  }).sort((a, b) => b.score - a.score || a.zone.roundRobin - b.zone.roundRobin);
  const best = scored[0].zone;
  const rand = seededRandom(input.seed ?? (input.midi * 131 + velocity * 17 + best.roundRobin));
  const humanize = clamp(input.humanize ?? 0.5, 0, 1);
  return {
    zone: best,
    pitchRatio: 2 ** ((input.midi - best.rootMidi) / 12),
    gain: 0.35 + 0.65 * (velocity / 127),
    crossfadeMs: articulation === 'legato' ? 90 : articulation === 'staccato' ? 12 : 35,
    humanize: {
      timingMs: (rand() * 2 - 1) * 9 * humanize,
      velocityDelta: Math.round((rand() * 2 - 1) * 7 * humanize),
      detuneCents: (rand() * 2 - 1) * 6 * humanize,
    },
    reason: `Zone ${best.id} (${best.articulation}, RR${best.roundRobin}, racine MIDI ${best.rootMidi}) choisie pour note ${input.midi}, vélocité ${velocity} ; licence « ${best.license} ».`,
  };
}

/* -------------------------------------------------------------- neural DSP */

export interface NeuralDspModel {
  id: string;
  kind: 'saturation' | 'amp' | 'reverb-tail' | 'restore' | 'width';
  format: 'mlp-json' | 'onnx' | 'litert' | 'executorch';
  license: string;
  sizeMb: number;
  /** MLP minuscule intégré : couches [entrée...cachées, sortie]. */
  weights?: number[][][];
  biases?: number[][];
}

export const BUILTIN_NEURAL_DSP: NeuralDspModel[] = [
  {
    id: 'crew-neural-saturation-v1', kind: 'saturation', format: 'mlp-json',
    license: 'CrewOS/BeatCrew local — poids synthétiques maison', sizeMb: 0.01,
    weights: [
      [[1.4], [-1.1], [0.7], [-0.5]],
      [[0.9, -0.8, 0.45, -0.35]],
    ],
    biases: [[0.05, -0.04, 0.02, -0.01], [0]],
  },
  {
    id: 'crew-neural-amp-clean-v1', kind: 'amp', format: 'mlp-json',
    license: 'CrewOS/BeatCrew local — poids synthétiques maison', sizeMb: 0.01,
    weights: [
      [[1.1], [-0.9], [0.45]],
      [[0.95, -0.85, 0.3]],
    ],
    biases: [[0.02, -0.02, 0], [0]],
  },
];

/** Inférence MLP résiduelle réelle, bornée ; modèles externes = adaptateurs. */
export function applyNeuralDsp(channel: Float32Array, model: NeuralDspModel, amount = 0.6): Float32Array {
  if (!model.weights?.length || !model.biases?.length) return channel;
  const out = new Float32Array(channel.length);
  const mix = clamp(amount, 0, 1);
  let lp = 0;
  for (let n = 0; n < channel.length; n++) {
    lp += 0.25 * (channel[n] - lp);
    let activations = [channel[n], lp].slice(0, model.weights[0][0]?.length ?? 1);
    for (let layer = 0; layer < model.weights.length; layer++) {
      const w = model.weights[layer];
      const b = model.biases[layer] ?? [];
      const next: number[] = [];
      for (let unit = 0; unit < w.length; unit++) {
        let sum = b[unit] ?? 0;
        for (let i = 0; i < Math.min(activations.length, w[unit].length); i++) sum += activations[i] * w[unit][i];
        next.push(layer === model.weights.length - 1 ? Math.tanh(sum) : Math.tanh(sum));
      }
      activations = next;
    }
    out[n] = channel[n] * (1 - mix) + activations[0] * mix;
  }
  return out;
}

/* --------------------------------------------------------- rendu hybride */

export type RealisticEngineKind = 'physical-string' | 'physical-membrane' | 'multisample' | 'synth' | 'cloud-audio' | 'cluster-render';

export interface TrackRenderPlan {
  trackId: string;
  trackName: string;
  engine: RealisticEngineKind;
  realism: number; // 0..100 estimé, à valider à l'oreille
  cpuPercent: number;
  freezeRecommended: boolean;
  steps: string[];
  reason: string;
}

export function planHybridRender(project: Project, options: { multisampleZones?: number; cloudAllowed?: boolean; clusterNodes?: number } = {}): TrackRenderPlan[] {
  return project.tracks.map((track: Track) => {
    const role = `${track.role} ${track.name}`.toLowerCase();
    let engine: RealisticEngineKind = 'synth';
    let realism = 62;
    let cpu = 4;
    let reason = 'Synthèse BeatCrew propre et légère, adaptée au PC faible.';
    if (/guitar|guitare|piano|keys|clavier|harp|corde|string/.test(role)) {
      engine = (options.multisampleZones ?? 0) > 0 ? 'multisample' : 'physical-string';
      realism = engine === 'multisample' ? 88 : 78;
      cpu = engine === 'multisample' ? 6 : 9;
      reason = engine === 'multisample'
        ? 'Multisamples licenciés round-robin/vélocités : le plus réaliste en local.'
        : 'Corde pincée modélisée + corps résonant, sans gros modèle.';
    } else if (track.kind === 'drum' || /kick|snare|tom|perc/.test(role)) {
      engine = 'physical-membrane';
      realism = 80;
      cpu = 5;
      reason = 'Membrane modale + attaque, layering avec les drums synthétisés.';
    } else if (/texture|pad|ambient|choir|orchestr/.test(role) && options.cloudAllowed) {
      engine = 'cloud-audio';
      realism = 90;
      cpu = 1;
      reason = 'Texture réaliste via cloud gratuit configuré, puis import/quarantaine/droits.';
    } else if ((options.clusterNodes ?? 0) >= 2 && /master|stem|render/.test(role)) {
      engine = 'cluster-render';
      realism = 84;
      cpu = 2;
      reason = 'Rendu lourd réparti CrewMesh PC + Android.';
    }
    return {
      trackId: track.id,
      trackName: track.name,
      engine,
      realism,
      cpuPercent: cpu,
      freezeRecommended: cpu >= 9,
      steps: [
        `Moteur ${engine}`,
        'Humanisation timing/vélocité bornée',
        'Convolution IR espace + effets auto/manuel verrous préservés',
        'QC réalisme A/B avant freeze',
      ],
      reason,
    };
  });
}

export interface FreezeBounceManifest {
  kind: 'beatcrew-freeze-bounce';
  version: 1;
  projectId: string;
  trackId: string;
  engine: RealisticEngineKind;
  sampleRate: number;
  bitDepth: 24 | 32;
  sourceHash: string;
  frozenAt: string;
  reversible: true;
  note: string;
}

export function freezeBounceManifest(input: {
  project: Project; plan: TrackRenderPlan; sampleRate?: number; bitDepth?: 24 | 32; now?: Date;
}): FreezeBounceManifest {
  const source = `${input.project.id}:${input.plan.trackId}:${input.project.updatedAt}:${input.plan.engine}`;
  let h = 2166136261;
  for (const ch of source) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
  return {
    kind: 'beatcrew-freeze-bounce', version: 1,
    projectId: input.project.id, trackId: input.plan.trackId, engine: input.plan.engine,
    sampleRate: input.sampleRate ?? 48000, bitDepth: input.bitDepth ?? 32,
    sourceHash: `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}`,
    frozenAt: (input.now ?? new Date()).toISOString(), reversible: true,
    note: 'Freeze réversible : le MIDI et les réglages manuels verrouillés restent la source de vérité.',
  };
}

/* -------------------------------------------------------------- QC réalisme */

export interface RealismQc {
  score: number;
  spectralCentroidHz: number;
  transientRatio: number;
  dynamicRangeDb: number;
  noiseFloorDb: number;
  issues: string[];
  verdict: 'convaincant' | 'a-ameliorer' | 'synthetique';
}

export function realismQc(audio: AudioData): RealismQc {
  const channel = audio.channels[0] ?? new Float32Array(0);
  const sr = audio.sampleRate || 44100;
  let crossings = 0;
  let peak = 0;
  let sumSq = 0;
  let transientEnergy = 0;
  let totalEnergy = 0;
  const transientSamples = Math.min(channel.length, Math.round(sr * 0.03));
  for (let i = 0; i < channel.length; i++) {
    const v = channel[i];
    peak = Math.max(peak, Math.abs(v));
    sumSq += v * v;
    totalEnergy += v * v;
    if (i < transientSamples) transientEnergy += v * v;
    if (i > 0 && Math.sign(v) !== Math.sign(channel[i - 1]) && Math.abs(v) > 0.01) crossings++;
  }
  const duration = Math.max(0.001, channel.length / sr);
  const centroidProxy = clamp((crossings / duration) * 0.5, 40, 16000);
  const rms = Math.sqrt(sumSq / Math.max(1, channel.length));
  const dynamicRangeDb = rms > 1e-9 ? 20 * Math.log10(Math.max(peak, 1e-9) / rms) : 0;
  const tail = channel.subarray(Math.floor(channel.length * 0.9));
  const tailRms = Math.sqrt([...tail].reduce((s, v) => s + v * v, 0) / Math.max(1, tail.length));
  const noiseFloorDb = tailRms > 1e-9 ? 20 * Math.log10(tailRms) : -120;
  const transientRatio = totalEnergy > 0 ? transientEnergy / totalEnergy : 0;
  const qc = audioQc(audio);
  const issues: string[] = [];
  if (centroidProxy < 300) issues.push('Spectre trop sombre : attaque/réalisme faibles.');
  if (centroidProxy > 9000) issues.push('Spectre trop brillant/numérique : adoucir ou filtrer.');
  if (dynamicRangeDb < 6) issues.push('Dynamique écrasée : vélocités/humanisation à renforcer.');
  if (transientRatio < 0.02) issues.push('Attaque peu lisible : transient ou articulation à revoir.');
  if (noiseFloorDb > -45) issues.push('Queue/bruit trop présent pour un rendu propre.');
  issues.push(...qc.issues.slice(0, 3));
  const score = Math.round(clamp(
    92 - issues.length * 9 - Math.abs(centroidProxy - 2200) / 220 - Math.max(0, 10 - dynamicRangeDb) * 1.5,
    5, 98,
  ));
  return {
    score,
    spectralCentroidHz: Math.round(centroidProxy),
    transientRatio: Number(transientRatio.toFixed(4)),
    dynamicRangeDb: Number(dynamicRangeDb.toFixed(2)),
    noiseFloorDb: Number(noiseFloorDb.toFixed(2)),
    issues,
    verdict: score >= 78 ? 'convaincant' : score >= 55 ? 'a-ameliorer' : 'synthetique',
  };
}

export function compareRealismAb(a: AudioData, b: AudioData): { winner: 'A' | 'B' | 'egalite'; a: RealismQc; b: RealismQc; explanationFr: string } {
  const qa = realismQc(a);
  const qb = realismQc(b);
  const winner = Math.abs(qa.score - qb.score) <= 3 ? 'egalite' : qa.score > qb.score ? 'A' : 'B';
  return {
    winner, a: qa, b: qb,
    explanationFr: winner === 'egalite'
      ? `A/B réalisme quasi égal (${qa.score} vs ${qb.score}) : tranche à l'oreille, en aveugle si possible.`
      : `Version ${winner} plus convaincante au QC proxy (${qa.score} vs ${qb.score}) ; validation à l'oreille toujours requise.`,
  };
}

export const REALISTIC_PRESETS = {
  'piano-rap-fr-melancolique': {
    label: 'Piano rap FR mélancolique', engine: 'multisample' as RealisticEngineKind,
    articulation: 'normal' as Articulation, humanize: 0.55, ir: 'room' as const, wet: 0.28,
    note: 'Mineur, espace voix, vélocités douces, reverb courte contrôlée.',
  },
  'guitare-cloud': {
    label: 'Guitare cloud pincée', engine: 'physical-string' as RealisticEngineKind,
    articulation: 'pizzicato' as Articulation, humanize: 0.7, ir: 'hall' as const, wet: 0.38,
    note: 'Cordes modélisées, corps résonant, delay tempo-sync en send.',
  },
  'drums-acoustiques-drill': {
    label: 'Drums acoustiques drill', engine: 'physical-membrane' as RealisticEngineKind,
    articulation: 'accent' as Articulation, humanize: 0.35, ir: 'studio' as const, wet: 0.16,
    note: 'Membranes modales layerées, centre solide, mono compatible.',
  },
  'texture-cinematique': {
    label: 'Texture cinématique hybride', engine: 'cloud-audio' as RealisticEngineKind,
    articulation: 'legato' as Articulation, humanize: 0.45, ir: 'plate' as const, wet: 0.42,
    note: 'Cloud gratuit configuré ou cluster, puis édition locale et droits vérifiés.',
  },
} as const;
