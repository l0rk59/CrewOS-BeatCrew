// Drum synthesis in plain TypeScript. Every drum sound of BeatCrew is made
// here from a few parameters, so the kits are royalty free and the agents
// can design new sounds. The result is a mono sample, played by the engine.
//
// Each drum can come from one of six machines (DrumSound.model), each with its
// own way of making it: the classic recipes below, an analog machine, a
// digital one, an acoustic kit with hand percussion, a dusty 12-bit sampler
// and hard layered modern drums. Same parameters, different instruments.
//
// Réalisme des frappes (vague « trop faux instruments », 2026-12-17) : ce qui
// trahissait la synthèse, mesuré avant/après dans drums.test.ts —
//   * aucun bruit de contact (peau, doigts, baguette, batte) sur les
//     membranes et les slaps : des sinusoïdes pures, pas des frappes ;
//   * modes toujours en phase 0 et amplitudes fixes : le round-robin ne
//     changeait que le bruit, la sonnerie restait identique (corrélation
//     0,87-0,97 entre variantes) — effet mitraillette sur les percussions
//     tonales. Chaque frappe a maintenant son point de frappe seedé :
//     phases, amplitudes et micro-désaccords de modes ;
//   * ghost notes à peine plus sombres que les accents (centroïde -2 %) :
//     quatre couches de vélocité timbrales, feutrées en bas ;
//   * hats/cymbales à 99 % au-dessus de 6 kHz, sans corps ni tick de
//     baguette ; décroissances simples exponentielles tronquées au bout
//     du buffer (t-40 dB = durée) au lieu du double decay d'une peau.

import type { DrumModel, DrumSound, DrumType } from '../../core/types';
import { Rng } from '../../core/random';
import { hash32 } from '../../core/util';
import { Biquad, saturate } from './filters';

const TWO_PI = Math.PI * 2;

const LEVELS: Record<DrumType, number> = {
  kick: 1,
  kick808: 1,
  snare: 0.9,
  clap: 0.85,
  snap: 0.75,
  rim: 0.7,
  hat: 0.55,
  openhat: 0.5,
  ride: 0.45,
  crash: 0.5,
  tom: 0.85,
  conga: 0.8,
  perc: 0.7,
  cowbell: 0.6,
  shaker: 0.45,
  woodblock: 0.65,
  bongo: 0.75,
  tambourine: 0.5,
  clave: 0.6,
  triangle: 0.45,
  riser: 0.55,
  impact: 0.9,
  'darbuka-dum': 0.9, 'darbuka-tek': 0.75, 'darbuka-ka': 0.65,
  'tabla-dayan': 0.8, 'tabla-bayan': 0.85,
  'djembe-bass': 0.95, 'djembe-tone': 0.85, 'djembe-slap': 0.8,
  'cajon-bass': 0.9, 'cajon-slap': 0.8, palmas: 0.75,
  timbale: 0.8, agogo: 0.65, guiro: 0.55, shekere: 0.5, riq: 0.6,
  'conga-slap': 0.8, 'conga-muted': 0.7,
};

/** 808-style metallic partials (Hz), scaled for hats and cymbals. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

function semis(t: number): number {
  return Math.pow(2, t / 12);
}

function typeHash(type: string): number {
  let h = 7;
  for (let i = 0; i < type.length; i++) h = (h * 31 + type.charCodeAt(i)) >>> 0;
  return h;
}

function finish(out: Float32Array, sr: number, level: number, drive: number): Float32Array {
  if (drive > 0) for (let i = 0; i < out.length; i++) out[i] = saturate(out[i], drive);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const g = peak > 0 ? (0.95 * level) / peak : 0;
  const fade = Math.min(out.length, Math.floor(sr * 0.006));
  for (let i = 0; i < out.length; i++) out[i] *= g;
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  // a very short fade-in avoids a click when the attack starts away from zero
  const fin = Math.min(out.length, 8);
  for (let i = 0; i < fin; i++) out[i] *= (i + 1) / (fin + 1);
  return out;
}

function noiseGen(rng: Rng): () => number {
  return () => rng.next() * 2 - 1;
}

/** Renders a drum sound to a mono sample, with the machine it comes from. */
export function renderDrum(p: DrumSound, sr: number): Float32Array {
  const model = p.model ?? 'classic';
  if (model !== 'classic') {
    const made = machineDrum(p, model, sr);
    if (made) return made;
  }
  return classicDrum(p, sr);
}

function classicDrum(p: DrumSound, sr: number): Float32Array {
  const rng = new Rng((p.seed * 7919 + typeHash(p.type)) >>> 0);
  const vary = (amount: number) => 1 + (rng.next() * 2 - 1) * amount;
  const noise = noiseGen(rng);
  const decay = Math.max(0.2, Math.min(3, p.decay)) * vary(0.06);
  const tune = semis(p.tune) * vary(0.015);
  const level = LEVELS[p.type] ?? 0.8;

  switch (p.type) {
    case 'kick':
    case 'kick808': {
      const is808 = p.type === 'kick808';
      const f0 = (is808 ? 46 : 52) * tune * (0.92 + p.tone * 0.2);
      // the pitch falls to the fundamental in 10-25 ms: the attack is felt as a punch
      // and the sub arrives with it (a slower fall sounds soft and laser-like).
      // 808 : le circuit réel saute à ~130 Hz pendant ~6 ms (le punch), puis
      // « soupire » lentement vers le bas dans la queue (fuite du bridged-T) —
      // deux mouvements, pas un glide de 30 ms qui sonne laser.
      // lot inst9 : geste de batte seedé — avant, phase 0 et chute de
      // hauteur identiques à chaque variante (corrélations kick
      // 0,66 moy / 0,99 max mesurées) : point de frappe, vitesse de
      // chute, longueur et balance clic/thump varient par coup.
      const fStart = f0 * (is808 ? 2.2 + p.punch * 1.1 : 2 + p.punch * 3.2) * vary(0.09);
      const tauP = (is808 ? 0.0075 : 0.008 + (1 - p.punch) * 0.02) * vary(0.28);
      const len = is808 ? 0.9 * decay + 0.35 : 0.32 * decay + 0.12;
      const tauA = len * (is808 ? 0.42 : 0.33) * vary(0.09);
      // lot inst10 : balance clic/thump et sous-octave propres au
      // coup (élargir phase/tau dégrade |corr| entre variantes,
      // mesuré : paires inversées ou enveloppes réalignées).
      // Intégration inf14 : plancher 0,7 (l'ancien minimum) — à
      // 0,45× l'attaque d'un coup passait sous la détection
      // d'onsets (densité kick listen 2,0 pour 3 coups écrits) ;
      // la dispersion vers le haut, elle, est conservée.
      const clickMul = Math.max(0.7, vary(0.55));
      const thumpMul = Math.max(0.7, vary(0.55));
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const clickHp = new Biquad('highpass', 2500 + p.tone * 3000, 0.7, sr);
      const thumpBp = new Biquad('bandpass', 210 + p.tone * 160, 1.1, sr);
      let phase = (rng.next() * 2 - 1) * 0.55;
      // tiré après la phase : l'ordre RNG historique des autres
      // paramètres du coup est préservé (intégration inf14)
      const subMul = vary(0.5);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const sigh = is808 ? 1 - 0.035 * (1 - Math.exp(-t / 0.3)) : 1;
        const f = f0 * sigh + (fStart - f0) * Math.exp(-t / tauP);
        phase += (TWO_PI * f) / sr;
        const att = Math.min(1, t / 0.0006);
        let s = Math.sin(phase) * Math.exp(-t / tauA) * att;
        // sous-octave réduite (~0,08) : avant 0,25×tone gonflait le 20-40 Hz
        if (!is808) s += 0.08 * subMul * Math.sin(phase * 0.5) * Math.exp(-t / (tauA * 0.7)) * (0.5 + 0.5 * p.tone);
        // 808 : la boucle de régénération sature un peu — harmoniques 2/3
        // faibles qui meurent bien avant le fondamental (le « grit » lisible
        // sur petit haut-parleur, absent d'une sinusoïde pure)
        if (is808) s += (0.07 * Math.sin(phase * 2) * Math.exp(-t / 0.09) + 0.035 * Math.sin(phase * 3) * Math.exp(-t / 0.045)) * (0.5 + p.drive);
        const nz = noise();
        const click = clickHp.process(nz) * Math.exp(-t / 0.0035) * (0.35 + p.noise) * p.punch;
        // la batte sur la peau : un thump grave-bref sous le clic, pas que du HF
        const thump = thumpBp.process(nz) * Math.exp(-t / 0.006) * (0.25 + p.punch * 0.55);
        out[i] = s + click * 0.6 * clickMul + thump * 0.5 * thumpMul;
      }
      return finish(out, sr, level, 0.1 + p.drive * 0.9);
    }

    case 'snare': {
      const len = 0.3 * decay + 0.14;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const f1 = 185 * tune * (0.92 + p.tone * 0.16);
      const hp = new Biquad('highpass', 900 + p.tone * 1400, 0.7, sr);
      const lpw = new Biquad('lowpass', 6500 + p.tone * 5000, 0.7, sr);
      const pk = new Biquad('peaking', 3000 + p.tone * 1500, 0.9, sr, 3);
      const tauNoise = 0.07 * decay + 0.02;
      // peau : modes de membrane (1 / 1,59 / 2,14) plutôt que deux sinusoïdes
      // accordées, phases et amplitudes du point de frappe seedées, double
      // décroissance (la peau claque puis sonne), + mode de fût ~420 Hz
      const c = ctxOf(p, sr);
      addModes(out, sr, [
        { f: f1, a: 0.85, t60: 0.2 * decay },
        { f: f1 * 1.594, a: 0.44, t60: 0.13 * decay },
        { f: f1 * 2.136, a: 0.26, t60: 0.09 * decay },
        { f: 420 * tune, a: 0.11, t60: 0.06 * decay },
      ], 0, { hit: c, doubleDecay: 0.58 });
      // tension de peau sous le coup : la hauteur se pose depuis ~+25 %
      addSweep(out, sr, f1, f1 * 1.25, 0.012, 0.03 * decay, 0.28, 0, 0, (rng.next() * 2 - 1) * 1.2);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        // les timbres rebondissent sur la peau inférieure au rythme du corps :
        // leur bruit est modulé (buzz), pas un souffle statique de synthé.
        // Ils répondent aussi avec 1-2 ms de retard (couplage par l'air du fût).
        const buzz = 0.72 + 0.28 * Math.cos(TWO_PI * f1 * t) * Math.exp(-t / 0.09);
        const onset = Math.min(1, Math.max(0, (t - 0.0012) / 0.002));
        const wires = pk.process(lpw.process(hp.process(noise()))) * Math.exp(-t / tauNoise) * buzz * onset;
        const click = noise() * Math.exp(-t / 0.002) * p.punch * 0.5;
        out[i] += wires * (0.3 + p.noise * 0.8) + click;
      }
      return finish(out, sr, level, p.drive);
    }

    case 'clap':
    case 'snap': {
      const isSnap = p.type === 'snap';
      const len = (isSnap ? 0.14 : 0.36) * decay + 0.12;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const bp = new Biquad('bandpass', (isSnap ? 2300 : 1100) * (0.8 + p.tone * 0.8) * tune, isSnap ? 1.6 : 1.1, sr);
      const hp = new Biquad('highpass', 500, 0.7, sr);
      const bursts = isSnap ? [0] : [0, 0.0095, 0.019, 0.029].map((b) => b * vary(0.1));
      const tauTail = (isSnap ? 0.03 : 0.065) * decay + 0.02;
      const lastBurst = bursts[bursts.length - 1];
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let env = 0;
        for (const b of bursts) if (t >= b) env = Math.max(env, Math.exp(-(t - b) / 0.0045));
        if (t >= lastBurst) env = Math.max(env, 0.75 * Math.exp(-(t - lastBurst) / tauTail));
        out[i] = bp.process(hp.process(noise())) * env;
      }
      return finish(out, sr, level, p.drive);
    }

    case 'rim':
    case 'woodblock': {
      const isWood = p.type === 'woodblock';
      const len = 0.09 * decay + 0.05;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      // lot inst9 : modes seedés (rim corrélé 0,70/0,94 avant, phases
      // et fréquences fixes) — point de frappe sur le cercle/bloc.
      const fa = (isWood ? 1050 : 1700) * tune * (0.85 + p.tone * 0.3) * vary(0.012);
      const fb = (isWood ? 2450 : 420) * tune * vary(0.012);
      const hp = new Biquad('highpass', 2000, 0.7, sr);
      let pa = (rng.next() * 2 - 1) * Math.PI;
      let pb = (rng.next() * 2 - 1) * Math.PI;
      const ampB = 0.6 * vary(0.35);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        pa += (TWO_PI * fa) / sr;
        pb += (TWO_PI * fb) / sr;
        out[i] =
          Math.sin(pa) * Math.exp(-t / ((isWood ? 0.03 : 0.009) * decay)) +
          Math.sin(pb) * ampB * Math.exp(-t / ((isWood ? 0.012 : 0.016) * decay)) +
          hp.process(noise()) * Math.exp(-t / 0.003) * (0.3 + p.noise) * p.punch;
      }
      return finish(out, sr, level, p.drive);
    }

    case 'hat':
    case 'openhat':
    case 'ride':
    case 'crash':
    case 'shaker': {
      const kind = p.type;
      // un shaker, ce sont des graines contre une coque — pas un souffle de
      // hat : on réutilise le modèle à grains de la machine acoustique
      if (kind === 'shaker') return acoustic(p, ctxOf(p, sr)) ?? new Float32Array(1);
      const len =
        kind === 'hat' ? 0.11 * decay + 0.035
        : kind === 'openhat' ? 0.55 * decay + 0.1
        : kind === 'ride' ? 1.6 * decay + 0.2
        : 1.9 * decay + 0.3;
      const tau =
        kind === 'hat' ? 0.02 * decay + 0.007
        : kind === 'openhat' ? 0.16 * decay + 0.04
        : kind === 'ride' ? 0.6 * decay
        : 0.55 * decay + 0.15;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const scale = (kind === 'ride' ? 1.15 : 1.55 + p.tone * 0.9) * tune;
      const freqs = METAL.map((f) => f * scale * vary(0.01));
      const phases = freqs.map(() => rng.next());
      // avant : deux passe-haut ~6 kHz + BP 9,5 kHz = 99 % de l'énergie
      // au-dessus de 6 kHz, un spray sans corps. Une vraie cymbale a le
      // « chick » grave-médium, le tick de la baguette et le wash 2-6 kHz.
      const hp1 = new Biquad('highpass', (kind === 'ride' || kind === 'crash' ? 2600 : 3200) + p.tone * 2600, 0.8, sr);
      const bp = new Biquad('bandpass', 8200 + p.tone * 4200, 0.7, sr);
      const bodyBp = new Biquad('bandpass', kind === 'ride' ? 1400 : 4200 + p.tone * 1200, kind === 'ride' ? 0.9 : 1.4, sr);
      const tickBp = new Biquad('bandpass', 3400 + p.tone * 1400, 1.3, sr);
      const metalMix = 1 - p.noise * 0.7;
      const noiseMix = 0.3 + p.noise;
      // corps présent mais sous le shimmer : à 0,85/2,1 kHz le hat
      // classic se classait « snare » et polluait le chroma de l'oreille
      const bodyAmp = kind === 'hat' ? 1.2 : kind === 'openhat' ? 0.8 : 0.4;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let metal = 0;
        for (let k = 0; k < freqs.length; k++) {
          const ph = (phases[k] + (freqs[k] * i) / sr) % 1;
          metal += ph < 0.5 ? 1 : -1;
        }
        metal /= freqs.length;
        let env = Math.exp(-t / tau);
        if (kind === 'ride') env = 0.55 * env + 0.45 * Math.exp(-t / 0.05);
        if (kind === 'crash') env *= 0.55 + 0.45 * Math.min(1, t / 0.03); // la crash « s'ouvre »
        const nz = noise();
        const s = metal * metalMix + nz * noiseMix;
        // corps : le même cluster métallique entendu plus bas (chick/wash),
        // qui meurt plus vite que le shimmer aigu
        const body = bodyBp.process(metal + nz * 0.5) * bodyAmp * Math.exp(-t / (tau * 0.85 + 0.005));
        // tick de baguette sur le métal, 2 ms
        const tick = tickBp.process(nz) * Math.exp(-t / 0.0022) * (0.25 + p.punch * 0.75);
        out[i] = bp.process(hp1.process(s)) * env + body * Math.min(1, env * 3) + tick;
      }
      if (kind === 'ride' || kind === 'crash') {
        // ping/cloche : modes inharmoniques graves-médiums de la coupole,
        // phases de frappe — sans eux une ride n'est qu'un souffle aigu
        const c = ctxOf(p, sr);
        const baseF = (kind === 'ride' ? 620 : 480) * tune;
        addModes(out, sr, [1, 1.43, 2.01, 2.87, 4.16].map((r, i) => ({
          f: baseF * r * vary(0.01),
          a: (kind === 'ride' ? 0.16 : 0.1) / (1 + i * 0.7),
          t60: (kind === 'ride' ? 1.5 : 1.1) * decay / (1 + i * 0.55),
        })), 0, { hit: c });
      }
      return finish(out, sr, level, p.drive * 0.5);
    }

    case 'tom':
    case 'conga':
    case 'perc': {
      const base = p.type === 'tom' ? 110 : p.type === 'conga' ? 230 : 620;
      const f0 = base * tune * (0.88 + p.tone * 0.3);
      const dropAmt = (p.type === 'tom' ? 0.6 : p.type === 'conga' ? 0.3 : 0.5) * vary(0.18);
      const tauDrop = (p.type === 'tom' ? 0.06 : 0.015) * vary(0.25);
      const tauA = (p.type === 'tom' ? 0.17 : p.type === 'conga' ? 0.11 : 0.05) * decay;
      const len = tauA * 5 + 0.03;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const c = ctxOf(p, sr);
      // peau : modes de membrane inharmoniques par-dessus le sweep du corps
      // (avant : une sinusoïde seule = un « boing » de synthé), double decay
      const ratios = p.type === 'conga' ? [1.5, 1.98, 2.44] : [1.594, 2.136, 2.653];
      addModes(out, sr, ratios.map((r, i) => ({
        f: f0 * r,
        a: [0.34, 0.2, 0.11][i],
        t60: tauA * 4.4 / (1 + i * 0.9),
      })), 0, { hit: c, doubleDecay: 0.7 });
      // résonance de fût (tom/conga : le bois chante sous la peau)
      if (p.type !== 'perc') addModes(out, sr, [{ f: f0 * 2.9, a: 0.07, t60: tauA * 1.6 }], 0, { hit: c });
      // lot inst9 : phase du corps seedée — le sweep partait en phase
      // 0 à chaque coup et verrouillait la forme d'onde (conga 0,32,
      // tom paires à 0,99 mesurés)
      let ph = (rng.next() * 2 - 1) * 2.4; // lot inst10 : conga moy 0,33/max 0,92
      const envFast = 0.78 * vary(0.22);
      const envSlow = 0.34 * vary(0.3);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = f0 * (1 + dropAmt * Math.exp(-t / tauDrop));
        ph += (TWO_PI * f) / sr;
        const tri = p.type === 'perc' ? (2 / Math.PI) * Math.asin(Math.sin(ph)) : Math.sin(ph);
        // double décroissance du corps : claque d'abord, sonne ensuite ;
        // balance rapide/lente propre au coup (main plus ou moins posée)
        const env = envFast * Math.exp(-t / (tauA * 0.55)) + envSlow * Math.exp(-t / (tauA * 1.7));
        out[i] += tri * env;
      }
      // contact : main/baguette sur la peau (thump + claque), pas un clic HF
      addContact(out, c, p, {
        thumpHz: p.type === 'tom' ? 320 : 620,
        tickHz: p.type === 'tom' ? 2400 : 3600,
        amp: p.type === 'tom' ? 0.5 : 0.75,
      });
      return finish(out, sr, level, p.drive);
    }

    case 'cowbell': {
      const len = 0.42 * decay + 0.1;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const fa = 562 * tune * vary(0.008);
      const fb = 845 * tune * vary(0.008);
      const bp = new Biquad('bandpass', 1300 + p.tone * 1200, 1.4, sr);
      const pha = rng.next(); // lot inst9 : phases de frappe (paires à 0,99 avant)
      const phb = rng.next();
      const tauRing = 0.11 * decay * vary(0.15);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const a = (pha + fa * t) % 1 < 0.5 ? 1 : -1;
        const b = (phb + fb * t) % 1 < 0.5 ? 1 : -1;
        const env = 0.6 * Math.exp(-t / 0.012) + 0.4 * Math.exp(-t / tauRing);
        out[i] = bp.process((a + b) * 0.5) * env;
      }
      return finish(out, sr, level, 0.15 + p.drive);
    }

    case 'bongo':
    case 'clave':
    case 'triangle':
    case 'tambourine': {
      // hand percussion: the acoustic recipes are the only ones
      return acoustic(p, ctxOf(p, sr)) ?? new Float32Array(1);
    }

    default: {
      // percussions articulées monde : un seul mécanisme, l'acoustique
      if (WORLD_PERC.has(p.type)) return worldPerc(p, ctxOf(p, sr));
      return new Float32Array(1);
    }

    case 'riser': {
      const len = 3.2 * decay;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const bp = new Biquad('bandpass', 300, 2, sr);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const x = t / len;
        const fc = 250 * Math.pow(9000 / 250, x) * (0.8 + p.tone * 0.4);
        if (i % 32 === 0) bp.set('bandpass', fc, 2.2, sr);
        ph += (TWO_PI * (180 * Math.pow(8, x) * tune)) / sr;
        const env = x * x;
        out[i] = (bp.process(noise()) * 0.9 + Math.sin(ph) * 0.12 * (1 - p.noise * 0.6)) * env;
      }
      return finish(out, sr, level, 0);
    }

    case 'impact': {
      const len = 2.4 * decay;
      const n = Math.floor(len * sr);
      const out = new Float32Array(n);
      const lp = new Biquad('lowpass', 1200 + p.tone * 3000, 0.7, sr);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = (35 + 45 * Math.exp(-t / 0.12)) * tune;
        ph += (TWO_PI * f) / sr;
        const boom = Math.sin(ph) * Math.exp(-t / (0.5 * decay));
        const air = lp.process(noise()) * Math.exp(-t / (0.35 * decay)) * (0.3 + p.noise * 0.5);
        out[i] = boom + air;
      }
      return finish(out, sr, level, p.drive);
    }
  }
  return new Float32Array(1);
}


/* ------------------------------------------------------------------ */
/* Percussions articulées monde (vague 4)                              */
/* ------------------------------------------------------------------ */

export const WORLD_PERC = new Set<DrumType>([
  'darbuka-dum', 'darbuka-tek', 'darbuka-ka', 'tabla-dayan', 'tabla-bayan',
  'djembe-bass', 'djembe-tone', 'djembe-slap', 'cajon-bass', 'cajon-slap',
  'palmas', 'timbale', 'agogo', 'guiro', 'shekere', 'riq',
  'conga-slap', 'conga-muted',
]);

interface PercSpec {
  /** fondamentale membrane/caisse Hz (0 = bruit seul) */
  f0: number;
  /** ratios de modes membrane (chargée au centre = harmoniques tabla) */
  ratios: number[];
  /** durée s à decay 1 */
  dur: number;
  /** chute de hauteur initiale (rapport) et tau */
  drop: number;
  /** bruit d'attaque : [centre BP, tau, niveau] */
  slap: [number, number, number];
  /** graines/jingles : [nombre, centre BP, tau] */
  grains?: [number, number, number];
  /** raclement güiro : impulsions périodiques descendantes */
  scrape?: boolean;
  /** résonance de corps fixe (Helmholtz/fût/tapa) : [Hz, amplitude, t60 s] */
  body?: [number, number, number];
  /** glide montant des modes (gamak du bayan) : rapport atteint en ~180 ms */
  glide?: number;
  /** crack large bande de la claque (doigts qui fouettent la peau) 0..1 */
  crack?: number;
  /** amplitudes de modes sur mesure (articulation = modes sélectionnés) */
  amps?: number[];
}

const PERC: Partial<Record<DrumType, PercSpec>> = {
  // darbuka : dum = centre grave résonant, tek = bord sec aigu, ka = main faible
  'darbuka-dum': { f0: 128, ratios: [1, 1.59, 2.14, 2.65], dur: 0.55, drop: 1.35, slap: [900, 0.004, 0.35], body: [96, 0.35, 0.4], crack: 0.25 },
  'darbuka-tek': { f0: 620, ratios: [1, 1.9, 3.1], dur: 0.16, drop: 1.12, slap: [3400, 0.003, 0.8], crack: 0.8 },
  'darbuka-ka': { f0: 480, ratios: [1, 2.1], dur: 0.11, drop: 1.08, slap: [2600, 0.0025, 0.6], crack: 0.55 },
  // tabla : dayan chargé (syahi) = modes harmoniques chantants ;
  // bayan = grave modulé par la pression du talon (gamak montant, ~180 ms)
  'tabla-dayan': { f0: 262, ratios: [1, 2, 3, 4.02, 5.01], dur: 0.7, drop: 1.04, slap: [2200, 0.003, 0.45], crack: 0.5 },
  'tabla-bayan': { f0: 118, ratios: [1, 1.5, 2.2, 3.1], dur: 0.65, drop: 1.06, slap: [700, 0.005, 0.4], glide: 1.19, crack: 0.3 },
  // djembé (acoustique mesurée) : basse = résonance Helmholtz du fût
  // 65-80 Hz indépendante de la tension ; ton = mode (0,1) 300-420 Hz ;
  // slap = modes (2,1)/(0,2)/(3,1) 700-1000 Hz + crack des doigts.
  // Avant : ton 196 / slap 340 Hz = un bongo, pas un djembé.
  'djembe-bass': { f0: 305, ratios: [1, 1.59], amps: [0.32, 0.14], dur: 0.7, drop: 1.12, slap: [500, 0.005, 0.35], body: [74, 1, 0.85], crack: 0.3 },
  'djembe-tone': { f0: 305, ratios: [1, 1.59, 2.14, 2.65], dur: 0.45, drop: 1.1, slap: [1600, 0.003, 0.55], body: [74, 0.14, 0.3], crack: 0.55 },
  'djembe-slap': { f0: 690, ratios: [1, 1.31, 1.66, 2.28], amps: [1, 0.62, 0.45, 0.26], dur: 0.28, drop: 1.14, slap: [3800, 0.0025, 1], crack: 1 },
  // cajón : basse = Helmholtz caisse+port ~70 Hz + tapa ; slap = bord de
  // tapa + timbres internes qui buzzent contre le panneau
  'cajon-bass': { f0: 165, ratios: [1, 2.1, 3.4], amps: [0.55, 0.3, 0.16], dur: 0.5, drop: 1.18, slap: [420, 0.004, 0.5], body: [72, 0.95, 0.6], crack: 0.35 },
  'cajon-slap': { f0: 210, ratios: [1, 2.8, 4.6], amps: [0.42, 0.34, 0.2], dur: 0.3, drop: 1.1, slap: [2400, 0.003, 0.9], grains: [140, 5200, 0.06], body: [880, 0.5, 0.07], crack: 0.85 },
  // palmas : mains sèches, plusieurs claquements décalés (sordas/claras)
  palmas: { f0: 0, ratios: [], dur: 0.32, drop: 1, slap: [1500, 0.004, 1], grains: [14, 1500, 0.05], body: [430, 0.22, 0.05], crack: 0.7 },
  // timbale : coque métal peu profonde, modes aigus, rimshot
  timbale: { f0: 392, ratios: [1, 1.59, 2.14, 2.92, 3.6], dur: 0.5, drop: 1.1, slap: [4200, 0.002, 0.7], body: [1240, 0.16, 0.09], crack: 0.75 },
  // agogô : double cloche, modes métalliques inharmoniques
  agogo: { f0: 880, ratios: [1, 1.48, 2.51, 3.92], dur: 0.55, drop: 1.02, slap: [3600, 0.002, 0.5], crack: 0.45 },
  // güiro : raclement de baguette sur rainures + corps creux
  guiro: { f0: 0, ratios: [], dur: 0.42, drop: 1, slap: [2800, 0.002, 0.4], scrape: true, body: [720, 0.14, 0.16] },
  // shekere : graines sur calebasse, grains denses + knock de la calebasse
  shekere: { f0: 0, ratios: [], dur: 0.3, drop: 1, slap: [5200, 0.002, 0.3], grains: [260, 6400, 0.06], body: [185, 0.2, 0.09] },
  // riq : peau + cymbalettes (jingles aigus, avant inaudibles : 0,1 % > 6 kHz)
  riq: { f0: 320, ratios: [1, 1.59, 2.4], dur: 0.45, drop: 1.08, slap: [2800, 0.003, 0.7], grains: [230, 7600, 0.16], crack: 0.6 },
  // conga : slap = harmonique claquant, muted = main qui étouffe
  'conga-slap': { f0: 330, ratios: [1, 2.5, 4.1], dur: 0.22, drop: 1.18, slap: [3600, 0.0025, 1], crack: 1 },
  'conga-muted': { f0: 190, ratios: [1, 1.7], dur: 0.16, drop: 1.06, slap: [1200, 0.004, 0.45], crack: 0.35 },
};

function worldPerc(p: DrumSound, c: Ctx): Float32Array {
  const spec = PERC[p.type]!;
  // buffer plus long que la sonnerie : avant t60 = dur×1,5 dans un buffer
  // de dur, la queue était tronquée par le fade de fin (> -40 dB au bout)
  const out = buf(c, spec.dur * c.decay * 1.3 + 0.08);
  const f0 = spec.f0 * c.tune * (0.88 + p.tone * 0.28);
  if (f0 > 0) {
    addModes(out, c.sr, spec.ratios.map((r, i) => ({
      f: f0 * r * c.vary(0.008),
      a: spec.amps?.[i] ?? [1, 0.5, 0.3, 0.18, 0.1][i] ?? 0.08,
      t60: spec.dur * c.decay * 1.15 / (1 + i * 0.9),
    })), 0, { hit: c, doubleDecay: 0.68, glide: spec.glide });
    // tension de peau : la hauteur se pose depuis un peu au-dessus. Court
    // et discret : avant, ce sweep statique survivait aux modes et figeait
    // la hauteur (le gamak du bayan était inaudible). Au bayan il monte
    // avec les modes (sigh négatif = glide montant).
    addSweep(out, c.sr, f0, f0 * spec.drop * c.vary(0.06), 0.03 * c.vary(0.3), spec.dur * c.decay * 0.18, 0.34 * (spec.amps?.[0] ?? 1) * c.vary(0.25), 0, spec.glide ? -(spec.glide - 1) * 0.85 : 0, (c.rng.next() * 2 - 1) * 2.6);
    // bruit de peau : la membrane elle-même bruisse en vibrant (queue
    // organique sous les modes, niveau bas, suit la décroissance)
    addNoise(out, c, {
      amp: 0.05 + p.noise * 0.05,
      tau: spec.dur * c.decay * 0.32,
      bp: [Math.min(5200, f0 * 4.2) * (0.85 + p.tone * 0.4), 0.8],
      attack: 0.002,
    });
  }
  if (spec.body) {
    const [bf, ba, bt] = spec.body;
    addModes(out, c.sr, [{ f: bf * c.tune * c.vary(0.01), a: ba, t60: bt * c.decay }], 0, { hit: c, doubleDecay: 0.3 });
  }
  addNoise(out, c, {
    amp: spec.slap[2] * (0.35 + p.punch * 0.85) * (0.6 + p.noise * 0.7),
    tau: spec.slap[1] * c.vary(0.25), bp: [spec.slap[0] * (0.8 + p.tone * 0.5) * c.vary(0.18), 1.1],
  });
  // crack large bande : les doigts/baguette qui fouettent — un slap sans
  // ça n'est qu'une note de bongo accordée (mesuré : 1 % d'énergie > 2 kHz
  // dans l'attaque, contre l'essentiel du geste réel)
  if (spec.crack) {
    addNoise(out, c, {
      amp: spec.crack * (0.3 + p.punch * 0.9) * (0.55 + p.noise * 0.75),
      tau: 0.0028, hp: 1800 + p.tone * 1600,
    });
    addNoise(out, c, {
      amp: spec.crack * 0.5 * (0.3 + p.punch * 0.8),
      tau: 0.007, bp: [spec.slap[0] * 0.55, 0.9],
    });
  }
  if (spec.scrape) {
    // güiro : la baguette accroche chaque rainure, taux qui ralentit
    const bp = new Biquad('bandpass', 2400 + p.tone * 1600, 1.4, c.sr);
    let t = 0;
    let rate = 95;
    while (t < spec.dur * c.decay) {
      const from = Math.floor(t * c.sr);
      const env = Math.min(1, t / 0.03) * Math.exp(-t / (spec.dur * c.decay * 0.7));
      for (let i = 0; i < 90 && from + i < out.length; i++) {
        out[from + i] += bp.process(c.noise()) * env * Math.exp(-i / 22) * 0.9;
      }
      t += 1 / rate;
      rate *= 0.965;
    }
  }
  if (spec.grains) {
    const [count, centre, tau] = spec.grains;
    const bp = new Biquad('bandpass', centre * (0.85 + p.tone * 0.4), 0.9, c.sr);
    const len = out.length / c.sr;
    for (let g = 0; g < count; g++) {
      const t = len * Math.pow(c.rng.next(), 1.5);
      const env = Math.min(1, t / 0.012) * Math.exp(-t / (tau * c.decay + 0.02));
      const from = Math.floor(t * c.sr);
      for (let i = 0; i < 40 && from + i < out.length; i++) {
        out[from + i] += bp.process(c.noise()) * env * Math.exp(-i / 9) * 1.05;
      }
    }
  }
  return finish(out, c.sr, c.level, p.drive * 0.35);
}

/** Stable key of a drum sound, for caching its rendered sample. */
const NO_VARIANTS = new Set<DrumSound['type']>(['riser', 'impact']);

/**
 * The same drum struck by a hand: four round-robin variants (a different
 * strike point each: mode phases/amplitudes, noise, tone, length, pitch)
 * and four velocity layers. A ghost note is not just a quieter accent: the
 * head barely tensions, the wires/click stay muffled, the ring is shorter
 * and darker — measured before this change, ghost vs accent differed by
 * ~2 % of spectral centroid; a real hand differs by far more.
 */
export function drumVariant(p: DrumSound, variant: number, vel: number): DrumSound {
  if (NO_VARIANTS.has(p.type)) return p;
  const v = ((Math.round(variant) % 4) + 4) % 4;
  // 0 ghost feutré · 1 doux · 2 médium · 3 accent (le son de référence)
  const layer = vel < 0.35 ? 0 : vel < 0.6 ? 1 : vel < 0.85 ? 2 : 3;
  if (v === 0 && layer === 3) return p;
  const jitter = [0, 1, -1, 0.5][v];
  const c01 = (x: number) => Math.max(0, Math.min(1, x));
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  // par couche : [Δtone, Δpunch, Δnoise, ×decay, Δdrive, Δtune]
  const L: Array<[number, number, number, number, number, number]> = [
    [-0.24, -0.38, -0.3, 0.76, -0.18, -0.05],
    [-0.13, -0.2, -0.15, 0.89, -0.08, -0.02],
    [-0.05, -0.07, -0.05, 0.96, -0.02, 0],
    [0.02, 0.04, 0.03, 1.02, 0.03, 0.01],
  ];
  const [dTone, dPunch, dNoise, xDecay, dDrive, dTune] = L[layer];
  return {
    ...p,
    seed: p.seed + v * 101,
    tone: r3(c01(p.tone + jitter * 0.04 + dTone)),
    decay: r3(Math.max(0.2, p.decay * (1 + jitter * 0.045) * xDecay)),
    punch: r3(c01(p.punch + jitter * 0.05 + dPunch)),
    noise: r3(c01(p.noise + jitter * 0.05 + dNoise)),
    drive: r3(c01(p.drive + dDrive)),
    tune: r3(p.tune + jitter * 0.07 + dTune),
  };
}

/** Round-robin index of a hit: the same for live playback and offline renders. */
export function hitVariant(trackId: string, step: number): number {
  return hash32(`${trackId}:${Math.round(step * 4)}`) % 4;
}

export function drumKey(p: DrumSound): string {
  return [p.type, p.model ?? 'classic', p.tune, p.decay, p.tone, p.punch, p.drive, p.noise, p.seed].map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join('|');
}

// ------------------------------------------------------------------ machines

/** French names of the machines, for the interface. */
export const DRUM_MODEL_LABELS: Record<DrumModel, string> = {
  classic: 'Classique',
  analog: 'Analogique',
  digital: 'Numérique',
  acoustic: 'Acoustique',
  dusty: 'Sampler 12 bits',
  hard: 'Dure (trap moderne)',
};

interface Ctx {
  sr: number;
  rng: Rng;
  noise: () => number;
  vary: (amount: number) => number;
  /** clamped length multiplier, with a little of this hit's own variation */
  decay: number;
  /** pitch multiplier */
  tune: number;
  level: number;
}

function ctxOf(p: DrumSound, sr: number, salt = 0): Ctx {
  const rng = new Rng((p.seed * 7919 + typeHash(p.type) + salt * 104729) >>> 0);
  const vary = (amount: number) => 1 + (rng.next() * 2 - 1) * amount;
  return {
    sr,
    rng,
    noise: () => rng.next() * 2 - 1,
    vary,
    decay: Math.max(0.2, Math.min(3, p.decay)) * vary(0.06),
    tune: semis(p.tune) * vary(0.015),
    level: LEVELS[p.type] ?? 0.8,
  };
}

interface Mode {
  f: number;
  a: number;
  /** seconds to fall by 60 dB */
  t60: number;
}

interface ModesOpts {
  /**
   * Point de frappe de cette frappe (seedé par la variante) : phases,
   * amplitudes et micro-désaccords des modes varient comme quand la main
   * ou la baguette ne retombe jamais exactement au même endroit. Sans ça,
   * les modes en phase 0 sonnent identiques à chaque coup (mitraillette),
   * même avec un bruit différent.
   */
  hit?: Ctx;
  /**
   * Double décroissance d'une peau : poids de la chute rapide (t60×0,32)
   * devant la sonnerie lente. Une exponentielle simple sonne « orgue ».
   */
  doubleDecay?: number;
  /** glide montant des fréquences (gamak) : rapport atteint en ~180 ms */
  glide?: number;
}

/** Decaying sine modes (recursive oscillators), from sample `from`. */
function addModes(out: Float32Array, sr: number, modes: Mode[], from = 0, opts: ModesOpts = {}): void {
  const dd = opts.doubleDecay ?? 0;
  modes.forEach((m, idx) => {
    if (m.f <= 0 || m.f >= sr * 0.45 || m.a === 0) return;
    let f = m.f;
    let a = m.a;
    let t60 = m.t60;
    // le fondamental garde une phase quasi nulle (le punch reste aligné),
    // les modes supérieurs partent où la frappe les laisse
    let phase = 0;
    if (opts.hit) {
      const r = opts.hit.rng;
      f *= 1 + (r.next() * 2 - 1) * 0.006;
      // lot inst9 : dispersion d'amplitude et phase du fondamental
      // élargies — membranes monde encore corrélées 0,4-0,8 entre
      // variantes (conga-muted 0,81, cajon-bass 0,70, tabla-bayan 0,68)
      // lot inst10 : membranes monde encore moy 0,23-0,33 (conga/
      // timbale/bongo) — dispersion du fondamental élargie
      a *= idx === 0 ? 0.7 + r.next() * 0.6 : 0.5 + r.next() * 1.0;
      t60 *= idx === 0 ? 0.8 + r.next() * 0.4 : 0.75 + r.next() * 0.5;
      phase = (r.next() * 2 - 1) * (idx === 0 ? 2.6 : Math.PI);
    }
    const w = (TWO_PI * f) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let c = Math.cos(phase);
    let s = Math.sin(phase);
    const kSlow = Math.exp(Math.log(0.001) / Math.max(1, t60 * sr));
    const kFast = Math.exp(Math.log(0.001) / Math.max(1, t60 * 0.32 * sr));
    let ampSlow = a * (1 - dd);
    let ampFast = a * dd;
    const n = Math.min(out.length - from, Math.ceil(t60 * sr * 1.1));
    if (opts.glide && opts.glide !== 1) {
      // fréquences intégrées échantillon par échantillon (le talon presse
      // la peau du bayan pendant qu'elle sonne) — réservé aux modes graves
      let ph = phase;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const g = 1 + (opts.glide - 1) * (1 - Math.exp(-t / 0.09));
        ph += (TWO_PI * f * g) / sr;
        out[from + i] += (ampSlow + ampFast) * Math.sin(ph);
        ampSlow *= kSlow;
        ampFast *= kFast;
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      out[from + i] += (ampSlow + ampFast) * s;
      const nc = c * cw - s * sw;
      s = s * cw + c * sw;
      c = nc;
      ampSlow *= kSlow;
      ampFast *= kFast;
    }
  });
}

interface NoiseShape {
  amp: number;
  /** decay time constant, s */
  tau: number;
  hp?: number;
  lp?: number;
  /** band-pass centre and Q */
  bp?: [number, number];
  /** seconds before it starts */
  at?: number;
  /** attack, s */
  attack?: number;
}

function addNoise(out: Float32Array, c: Ctx, n: NoiseShape): void {
  const hp = n.hp ? new Biquad('highpass', n.hp, 0.7, c.sr) : null;
  const lp = n.lp ? new Biquad('lowpass', n.lp, 0.7, c.sr) : null;
  const bp = n.bp ? new Biquad('bandpass', n.bp[0], n.bp[1], c.sr) : null;
  const from = Math.floor((n.at ?? 0) * c.sr);
  const len = Math.min(out.length - from, Math.ceil(n.tau * 7 * c.sr));
  const att = Math.max(1, (n.attack ?? 0.0004) * c.sr);
  for (let i = 0; i < len; i++) {
    let x = c.noise();
    if (hp) x = hp.process(x);
    if (lp) x = lp.process(x);
    if (bp) x = bp.process(x);
    out[from + i] += x * n.amp * Math.min(1, i / att) * Math.exp(-i / (n.tau * c.sr));
  }
}

/** A sine whose pitch falls from start to f0 (kicks, toms, 808s). */
function addSweep(out: Float32Array, sr: number, f0: number, start: number, tauP: number, tauA: number, amp: number, shape = 0, sigh = 0, phase0 = 0): void {
  // lot inst9 : phase de départ seedée par l'appelant — le sweep de
  // tension en phase 0 verrouillait les membranes monde (conga-muted
  // encore 0,79 de corrélation moyenne |corr| après le geste modes)
  let ph = phase0;
  const norm = shape > 0 ? Math.tanh(1 + shape * 3) : 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    // sigh : lente dérive de la queue (descendante : fuite du bridged-T
    // 808 ; négative : glide montant, talon sur le bayan)
    const drift = sigh !== 0 ? 1 - sigh * (1 - Math.exp(-t / 0.3)) : 1;
    ph += (TWO_PI * (f0 * drift + (start - f0) * Math.exp(-t / tauP))) / sr;
    let x = Math.sin(ph);
    if (shape > 0) x = Math.tanh(x * (1 + shape * 3)) / norm;
    out[i] += x * amp * Math.min(1, t / 0.0006) * Math.exp(-t / tauA);
  }
}

/**
 * Le contact : ce qui touche la peau avant qu'elle sonne. Un thump
 * grave-bref (paume/batte/baguette qui écrase) + un tick médium-aigu
 * (doigts/pointe). Sans cette couche, une membrane synthétisée n'a pas
 * de geste — juste une note qui démarre.
 */
/**
 * Bruit de timbres : les fils rebondissent sur la peau inférieure au
 * rythme du corps du tambour — leur bruit est modulé en amplitude (buzz)
 * et démarre 1-2 ms après la frappe (couplage par l'air du fût). Un
 * souffle blanc à enveloppe lisse, c'est le timbre « faux » par excellence.
 */
function addWireNoise(out: Float32Array, c: Ctx, bodyHz: number, o: { amp: number; tau: number; hp: number; lp?: number; bp?: [number, number] }): void {
  const hp = new Biquad('highpass', o.hp, 0.7, c.sr);
  const lp = o.lp ? new Biquad('lowpass', o.lp, 0.7, c.sr) : null;
  const bp = o.bp ? new Biquad('bandpass', o.bp[0], o.bp[1], c.sr) : null;
  const len = Math.min(out.length, Math.ceil(o.tau * 7 * c.sr));
  for (let i = 0; i < len; i++) {
    const t = i / c.sr;
    let x = hp.process(c.noise());
    if (lp) x = lp.process(x);
    if (bp) x = bp.process(x);
    const buzz = 0.7 + 0.3 * Math.cos(TWO_PI * bodyHz * t) * Math.exp(-t / 0.1);
    const onset = Math.min(1, Math.max(0, (t - 0.0012) / 0.0022));
    out[i] += x * o.amp * buzz * onset * Math.exp(-t / o.tau);
  }
}

function addContact(out: Float32Array, c: Ctx, p: DrumSound, o: { thumpHz: number; tickHz: number; amp: number }): void {
  const k = o.amp * (0.35 + p.punch * 0.85) * (0.6 + p.noise * 0.65);
  addNoise(out, c, { amp: k * 0.85, tau: 0.0055, bp: [o.thumpHz * (0.85 + p.tone * 0.4), 1] });
  addNoise(out, c, { amp: k * 0.7, tau: 0.0024, bp: [o.tickHz * (0.85 + p.tone * 0.45), 1.2] });
}

/** The metallic square-wave cluster of analog hats and cymbals. */
function addMetal(out: Float32Array, c: Ctx, scale: number, amp: number, tau: number): void {
  const freqs = METAL.map((f) => f * scale * c.vary(0.01));
  const phases = freqs.map(() => c.rng.next());
  for (let i = 0; i < out.length; i++) {
    let m = 0;
    for (let k = 0; k < freqs.length; k++) m += (phases[k] + (freqs[k] * i) / c.sr) % 1 < 0.5 ? 1 : -1;
    out[i] += (m / freqs.length) * amp * Math.exp(-i / (tau * c.sr));
  }
}

function filterAll(out: Float32Array, filters: Biquad[]): void {
  for (let i = 0; i < out.length; i++) {
    let x = out[i];
    for (const f of filters) x = f.process(x);
    out[i] = x;
  }
}

const buf = (c: Ctx, seconds: number) => new Float32Array(Math.max(32, Math.floor(seconds * c.sr)));

/**
 * Percussions du monde et shaker dans les machines non acoustiques :
 * avant, analog/digital/hard retombaient sur le rendu classic à
 * l'identique — choisir une machine ne changeait rien. Même geste,
 * couleur de la machine : analog chaud et rond, digital brillant et sec,
 * hard saturé avec le crack devant.
 */
function flavored(p: DrumSound, c: Ctx, model: DrumModel): Float32Array | null {
  if (!WORLD_PERC.has(p.type) && p.type !== 'shaker') return null;
  const x = p.type === 'shaker' ? acoustic(p, c) : worldPerc(p, c);
  if (!x) return null;
  if (model === 'analog') {
    filterAll(x, [new Biquad('lowpass', 6800 + p.tone * 2200, 0.7, c.sr), new Biquad('peaking', 240, 1, c.sr, 1.5)]);
    return finish(x, c.sr, c.level, 0.12 + p.drive * 0.5);
  }
  if (model === 'digital') {
    filterAll(x, [new Biquad('highpass', 90, 0.7, c.sr), new Biquad('highshelf', 5200, 0.7, c.sr, 3)]);
    return finish(x, c.sr, c.level, 0.08 + p.drive * 0.5);
  }
  // hard
  filterAll(x, [new Biquad('highpass', 70, 0.7, c.sr), new Biquad('highshelf', 6000, 0.7, c.sr, 2)]);
  return finish(x, c.sr, c.level, 0.45 + p.drive * 0.45);
}

function machineDrum(p: DrumSound, model: DrumModel, sr: number): Float32Array | null {
  const c = ctxOf(p, sr, 1);
  switch (model) {
    case 'analog':
      return analog(p, c);
    case 'digital':
      return digital(p, c);
    case 'acoustic':
      return acoustic(p, c);
    case 'hard':
      return hard(p, c);
    case 'dusty':
      return crunch(acoustic(p, c) ?? classicDrum(p, sr), p, c);
    default:
      return null;
  }
}

/** 80s analog machines: round sine kicks, hissy snares, square-wave metal. */
function analog(p: DrumSound, c: Ctx): Float32Array | null {
  switch (p.type) {
    case 'kick':
    case 'kick808': {
      const long = p.type === 'kick808';
      const f0 = (long ? 45 : 49) * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, (long ? 1.3 : 0.45) * c.decay + 0.12);
      const len = out.length / c.sr;
      // Kick court + knock à l'octave (stems v3 : le kick analog
      // portait 54 % de l'énergie du mix, 92 % sous 60 Hz, tau ~0,21 s
      // fusionné avec la 808). Il claque dans 60-250 Hz, le sub
      // soutenu appartient à la basse.
      addSweep(out, c.sr, f0, f0 * (long ? 2.4 + p.punch * 0.8 : 1.25 + p.punch * 0.7), long ? 0.0075 : 0.018 + (1 - p.punch) * 0.016, len * (long ? 0.38 : 0.28), 0.88, 0, long ? 0.035 : 0, (c.rng.next() * 2 - 1) * 0.6);
      // le clic du trigger/tone : avant, le kick analog n'avait aucun bruit
      // d'attaque (0 % > 2 kHz) — une sinusoïde de sub qui démarre, fausse
      addNoise(out, c, { amp: (long ? 0.16 : 0.3) * (0.4 + p.punch) * (0.5 + p.noise * 0.7), tau: 0.0028, hp: 2200 + p.tone * 2600 });
      addNoise(out, c, { amp: 0.22 * (0.4 + p.punch * 0.8), tau: 0.005, bp: [230 + p.tone * 150, 1.1] });
      // knock à l'octave allongé (v4, corps 60-120 Hz trap à 9,8 %
      // contre ~28 % en référence) : tau 0,035→0,06 et départ moins
      // haut, l'énergie du knock reste dans le corps au lieu de
      // filer en 120-500. Mesuré en boucle (4 coups/2 s, Welch) :
      // corps du kick analog 14,3 % → 17,4 % de son énergie, sub
      // 83,7 % → 80,6 %.
      if (!long) addSweep(out, c.sr, f0 * 2, f0 * 2.6, 0.006, 0.06, 0.5, 0, 0, (c.rng.next() * 2 - 1) * 1.2);
      return finish(out, c.sr, c.level, 0.05 + p.drive * 0.6);
    }
    case 'snare': {
      const out = buf(c, 0.3 * c.decay + 0.1);
      const f = 180 * c.tune * (0.9 + p.tone * 0.25);
      // the analog snare is mostly its two tuned bodies — mais le bruit de
      // timbres du circuit existe (avant : 92 % de l'énergie sous 250 Hz,
      // un tom déguisé). Bruit relevé, buzz modulé par le corps, point de
      // frappe seedé sur les modes.
      addModes(out, c.sr, [{ f, a: 1, t60: 0.2 * c.decay + 0.06 }, { f: f * 1.85, a: 0.55, t60: 0.12 * c.decay + 0.04 }], 0, { hit: c, doubleDecay: 0.6 });
      addWireNoise(out, c, f, { amp: 0.34 + p.noise * 0.6, tau: 0.055 * c.decay + 0.014, hp: 2400 + p.tone * 1500, lp: 12000 });
      return finish(out, c.sr, c.level, p.drive * 0.8);
    }
    case 'clap': {
      const out = buf(c, 0.45 * c.decay + 0.1);
      const centre = 1000 * c.tune * (0.65 + p.tone * 0.9) * c.vary(0.15);
      for (const at of [0, 0.0085, 0.0175]) addNoise(out, c, { amp: 1, tau: 0.004, bp: [centre, 1.4], hp: 600, at: at * c.vary(0.08) });
      addNoise(out, c, { amp: 0.8, tau: (0.06 + p.noise * 0.1) * c.decay + 0.02, bp: [centre * 1.1, 1.2], hp: 600, at: 0.026 });
      return finish(out, c.sr, c.level, p.drive * 0.6);
    }
    case 'hat':
    case 'openhat':
    case 'ride':
    case 'crash': {
      const open = p.type !== 'hat';
      const tau = p.type === 'hat' ? 0.011 * c.decay + 0.006 : p.type === 'openhat' ? 0.17 * c.decay + 0.05 : 0.42 * c.decay + 0.14;
      const out = buf(c, tau * 6 + 0.02);
      addMetal(out, c, (p.type === 'ride' ? 0.9 : 1) * c.tune, 1, tau);
      if (open) addNoise(out, c, { amp: 0.15 + p.noise * 0.3, tau, hp: 7000 });
      filterAll(out, [new Biquad('bandpass', 10000 + p.tone * 1500, 1.3, c.sr), new Biquad('highpass', 5600 + p.tone * 1000, 0.7, c.sr)]);
      // le « chick » grave-médium du cluster entendu plus bas + tick : le
      // hat analog reste métallique, mais il a un corps (avant 97 % > 6 kHz)
      const body = new Float32Array(out.length);
      addMetal(body, c, (p.type === 'ride' ? 0.9 : 1) * c.tune, p.type === 'hat' ? 0.34 : 0.26, tau * 0.6 + 0.003);
      filterAll(body, [new Biquad('bandpass', 2300 + p.tone * 900, 0.9, c.sr)]);
      for (let i = 0; i < out.length; i++) out[i] += body[i];
      addNoise(out, c, { amp: 0.3 * (0.35 + p.punch), tau: 0.002, bp: [3600 + p.tone * 1200, 1.3] });
      if (p.type === 'ride' || p.type === 'crash') {
        addModes(out, c.sr, [1, 1.43, 2.01, 2.87].map((r, i) => ({
          f: 600 * c.tune * r, a: 0.1 / (1 + i * 0.7), t60: 1.3 * c.decay / (1 + i * 0.55),
        })), 0, { hit: c });
      }
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'tom':
    case 'conga':
    case 'perc':
    case 'bongo': {
      const base = p.type === 'tom' ? 100 : p.type === 'conga' ? 240 : p.type === 'bongo' ? 380 : 600;
      const f0 = base * c.tune * (0.88 + p.tone * 0.3);
      const tauA = (p.type === 'tom' ? 0.22 : p.type === 'perc' ? 0.06 : 0.12) * c.decay;
      const out = buf(c, tauA * 6 + 0.02);
      addSweep(out, c.sr, f0, f0 * 1.15, 0.04, tauA, 1, 0, 0, (c.rng.next() * 2 - 1) * 1.4);
      // modes de membrane + contact : le tom/conga analog n'était qu'un
      // sweep sinusoïdal (aucun bruit d'attaque mesuré)
      addModes(out, c.sr, [1.594, 2.136].map((r, i) => ({
        f: f0 * r, a: [0.3, 0.17][i], t60: tauA * 3.6 / (1 + i * 0.9),
      })), 0, { hit: c, doubleDecay: 0.7 });
      addContact(out, c, p, { thumpHz: p.type === 'tom' ? 300 : 580, tickHz: 3000, amp: 0.55 });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    case 'snap': {
      const out = buf(c, 0.12 * c.decay + 0.05);
      const centre = 2100 * c.tune * (0.7 + p.tone * 0.8) * c.vary(0.15);
      addNoise(out, c, { amp: 1, tau: 0.005, bp: [centre, 1.6], hp: 700 });
      addNoise(out, c, { amp: 0.5, tau: 0.025 * c.decay + 0.01, bp: [centre * 1.15, 1.3], hp: 700, at: 0.006 });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    case 'rim':
    case 'clave': {
      const out = buf(c, 0.06 * c.decay + 0.03);
      const f = (p.type === 'clave' ? 2500 : 1700) * c.tune;
      addModes(out, c.sr, [{ f, a: 1, t60: (p.type === 'clave' ? 0.16 : 0.05) * c.decay }, { f: p.type === 'clave' ? f * 2.4 : 500 * c.tune, a: 0.5, t60: 0.03 }], 0, { hit: c });
      addNoise(out, c, { amp: 0.35 * (0.35 + p.punch), tau: 0.0018, bp: [3200, 1.2] });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    default:
      return flavored(p, c, 'analog');
  }
}

/** Late 80s hybrid machines: clicky shaped kicks, tuned noisy snares, sampled-noise hats. */
function digital(p: DrumSound, c: Ctx): Float32Array | null {
  switch (p.type) {
    case 'kick':
    case 'kick808': {
      const f0 = (p.type === 'kick808' ? 47 : 55) * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, (p.type === 'kick808' ? 0.9 : 0.38) * c.decay + 0.12);
      addSweep(out, c.sr, f0, f0 * (3 + p.punch * 2), 0.006 + (1 - p.punch) * 0.006, (out.length / c.sr) * 0.35, 1, 0.4, 0, (c.rng.next() * 2 - 1) * 0.8);
      // knock d'octave (v4 corps 60-120) : le digital n'avait que le
      // clic et le sub façonné, corps mesuré ~9 % en boucle
      if (p.type === 'kick') addSweep(out, c.sr, f0 * 2, f0 * 2.8, 0.005, 0.055, 0.5, 0, 0, (c.rng.next() * 2 - 1) * 1.2);
      addNoise(out, c, { amp: 0.3 + p.punch * 0.5, tau: 0.0035, hp: 3000 + p.tone * 2000 });
      return finish(out, c.sr, c.level, 0.25 + p.drive * 0.7);
    }
    case 'snare': {
      const out = buf(c, 0.32 * c.decay + 0.1);
      const f = 190 * c.tune * (0.9 + p.tone * 0.25);
      let ph1 = 0;
      let ph2 = 0;
      const tauB = 0.06 * c.decay;
      for (let i = 0; i < out.length; i++) {
        const t = i / c.sr;
        const drop = 1 + 0.6 * Math.exp(-t / 0.012);
        ph1 += (TWO_PI * f * drop) / c.sr;
        ph2 += (TWO_PI * f * 1.82 * drop) / c.sr;
        out[i] = (Math.sin(ph1) * 0.7 + Math.sin(ph2) * 0.4) * Math.exp(-t / tauB);
      }
      // the digital snare is mostly noise: wide and full — but the tail
      // was as loud at 150 ms as the attack (tau 0,15) : un souffle qui
      // tient, pas des timbres. Queue raccourcie, buzz modulé par le corps.
      addWireNoise(out, c, f, { amp: 0.9 + p.noise * 0.9, tau: 0.085 * c.decay + 0.02, hp: 450, lp: 8500 + p.tone * 3500 });
      return finish(out, c.sr, c.level, 0.1 + p.drive * 0.7);
    }
    case 'clap': {
      const out = buf(c, 0.36 * c.decay + 0.1);
      const centre = 1300 * c.tune * (0.65 + p.tone * 0.9) * c.vary(0.15);
      const gap = 0.009 + c.rng.next() * 0.005;
      for (let k = 0; k < 4; k++) addNoise(out, c, { amp: 1, tau: 0.0045, bp: [centre, 1], hp: 900, at: k * gap * c.vary(0.1) });
      addNoise(out, c, { amp: 0.7, tau: (0.05 + p.noise * 0.08) * c.decay + 0.02, bp: [centre * 1.08, 1], hp: 900, at: 4 * gap });
      return finish(out, c.sr, c.level, p.drive * 0.6);
    }
    case 'hat':
    case 'openhat': {
      const tau = p.type === 'hat' ? 0.024 * c.decay + 0.008 : 0.17 * c.decay + 0.05;
      const out = buf(c, tau * 6 + 0.02);
      const n = new Float32Array(out.length);
      for (let i = 0; i < n.length; i++) n[i] = c.noise() * Math.exp(-i / (tau * c.sr));
      const bands = [7100, 9800, 12500].map((f) => new Biquad('bandpass', f * (0.9 + p.tone * 0.2), 4, c.sr));
      // corps « chick » 1,8-3,5 kHz : sans lui, 98 % de l'énergie > 6 kHz
      const bodyBp = new Biquad('bandpass', 2400 + p.tone * 900, 0.9, c.sr);
      for (let i = 0; i < out.length; i++) {
        let x = 0;
        for (const b of bands) x += b.process(n[i]);
        const t = i / c.sr;
        out[i] = x + n[i] * 0.25 + bodyBp.process(n[i]) * 1.5 * Math.exp(-t / (tau * 0.55 + 0.003));
      }
      filterAll(out, [new Biquad('highpass', 2300 + p.tone * 900, 0.7, c.sr)]);
      addNoise(out, c, { amp: 0.32 * (0.35 + p.punch), tau: 0.002, bp: [3800 + p.tone * 1200, 1.3] });
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'ride':
    case 'crash': {
      const tau = (p.type === 'ride' ? 0.55 : 0.48) * c.decay + 0.16;
      const out = buf(c, tau * 6);
      addNoise(out, c, { amp: p.type === 'crash' ? 0.9 : 0.4, tau, hp: 5000, attack: p.type === 'crash' ? 0.01 : 0.001 });
      addMetal(out, c, 2.3 * c.tune, 0.5, tau);
      filterAll(out, [new Biquad('highpass', 2600, 0.7, c.sr)]);
      // ping de coupole + tick : sans eux, souffle aigu pur (99 % > 6 kHz)
      addModes(out, c.sr, [1, 1.43, 2.01, 2.87].map((r, i) => ({
        f: 590 * c.tune * r, a: 0.13 / (1 + i * 0.7), t60: 1.4 * c.decay / (1 + i * 0.55),
      })), 0, { hit: c });
      addNoise(out, c, { amp: 0.35 * (0.35 + p.punch), tau: 0.002, bp: [3700 + p.tone * 1200, 1.2] });
      return finish(out, c.sr, c.level, p.drive * 0.3);
    }
    case 'tom':
    case 'conga': {
      const f0 = (p.type === 'tom' ? 115 : 250) * c.tune * (0.88 + p.tone * 0.3);
      const tauA = (p.type === 'tom' ? 0.2 : 0.1) * c.decay;
      const out = buf(c, tauA * 6 + 0.02);
      addSweep(out, c.sr, f0, f0 * 1.8, 0.04, tauA, 1, 0.3, 0, (c.rng.next() * 2 - 1) * 1.4);
      addModes(out, c.sr, [1.594, 2.136].map((r, i) => ({
        f: f0 * r, a: [0.28, 0.16][i], t60: tauA * 3.4 / (1 + i * 0.9),
      })), 0, { hit: c, doubleDecay: 0.7 });
      addContact(out, c, p, { thumpHz: 420, tickHz: 3400, amp: 0.6 });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    case 'snap': {
      const out = buf(c, 0.14 * c.decay + 0.05);
      const centre = 2600 * c.tune * (0.7 + p.tone * 0.8) * c.vary(0.15);
      for (const at of [0, 0.007]) addNoise(out, c, { amp: 1, tau: 0.004, bp: [centre, 1.3], hp: 1200, at });
      addNoise(out, c, { amp: 0.45, tau: 0.03 * c.decay + 0.01, bp: [centre, 1], hp: 1200, at: 0.012 });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    case 'rim': {
      const out = buf(c, 0.05 * c.decay + 0.02);
      addModes(out, c.sr, [{ f: 2200 * c.tune, a: 1, t60: 0.035 }, { f: 3600 * c.tune, a: 0.5, t60: 0.02 }], 0, { hit: c });
      addNoise(out, c, { amp: 0.4, tau: 0.002, hp: 3000 });
      return finish(out, c.sr, c.level, p.drive * 0.5);
    }
    default:
      return flavored(p, c, 'digital');
  }
}

/** Circular membrane mode ratios (drum heads). */
const MEMBRANE = [1, 1.594, 2.136, 2.296, 2.653, 2.918];

/** A real kit and hand percussion: membranes, shells, snare wires, cymbal modes, a small room. */
function acoustic(p: DrumSound, c: Ctx): Float32Array | null {
  const room = (out: Float32Array, amp: number, tau = 0.06) => addNoise(out, c, { amp, tau: tau * c.decay, lp: 2500, attack: 0.004 });
  switch (p.type) {
    case 'kick':
    case 'kick808': {
      const f0 = (p.type === 'kick808' ? 50 : 58) * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, 0.55 * c.decay + 0.15);
      const amps = [1, 0.35, 0.18, 0.12, 0.08];
      const t60s = [0.5, 0.2, 0.13, 0.1, 0.08];
      addModes(out, c.sr, MEMBRANE.slice(0, 5).map((r, i) => ({ f: f0 * r, a: amps[i], t60: t60s[i] * c.decay })), 0, { hit: c, doubleDecay: 0.65 });
      addSweep(out, c.sr, f0, f0 * 1.7, 0.012, 0.04, 0.6, 0, 0, (c.rng.next() * 2 - 1) * 1.4);
      // the beater (feutre sur peau : thump + claque), then shell and room
      addContact(out, c, p, { thumpHz: 260, tickHz: 2800 + p.tone * 1600, amp: 0.85 });
      addModes(out, c.sr, [
        { f: 120 * c.tune, a: 0.1, t60: 0.12 },
        { f: 196 * c.tune, a: 0.06, t60: 0.08 },
        { f: 315 * c.tune, a: 0.035, t60: 0.05 },
      ], 0, { hit: c });
      room(out, 0.04);
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'snare': {
      const f0 = 195 * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, 0.45 * c.decay + 0.12);
      const amps = [1, 0.5, 0.35, 0.25, 0.2, 0.12];
      const t60s = [0.2, 0.13, 0.1, 0.08, 0.07, 0.05];
      addModes(out, c.sr, MEMBRANE.map((r, i) => ({ f: f0 * r * c.vary(0.01), a: amps[i] * 1.2, t60: t60s[i] * c.decay * 1.4 })), 0, { hit: c, doubleDecay: 0.58 });
      // mode de fût (bois/métal chante ~400 Hz sous la peau)
      addModes(out, c.sr, [{ f: 415 * c.tune, a: 0.12, t60: 0.09 * c.decay }], 0, { hit: c });
      // the wires buzz as long as the head moves — modulés par le corps,
      // retardés de 1-2 ms ; the stick, then the room
      addWireNoise(out, c, f0, { amp: 0.5 + p.noise * 0.55, tau: 0.13 * c.decay + 0.03, hp: 1400, bp: [3400 + p.tone * 1500, 0.8] });
      addContact(out, c, p, { thumpHz: 480, tickHz: 4200, amp: 0.6 });
      room(out, 0.08, 0.12);
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'tom':
    case 'conga':
    case 'bongo':
    case 'perc': {
      const base = p.type === 'tom' ? 105 : p.type === 'conga' ? 230 : p.type === 'bongo' ? 420 : 520;
      const f0 = base * c.tune * (0.9 + p.tone * 0.25);
      const long = p.type === 'tom' ? 0.6 : p.type === 'conga' ? 0.28 : 0.14;
      const out = buf(c, long * c.decay * 1.3 + 0.05);
      const ratios = p.type === 'conga' || p.type === 'bongo' ? [1, 1.5, 1.98, 2.44] : MEMBRANE.slice(0, 4);
      addModes(out, c.sr, ratios.map((r, i) => ({ f: f0 * r, a: [1, 0.45, 0.25, 0.15][i], t60: long * c.decay / (1 + i * 0.8) })), 0, { hit: c, doubleDecay: 0.68 });
      // the head tightens under the hit: the pitch settles from a little above
      addSweep(out, c.sr, f0, f0 * 1.08, 0.05, long * c.decay * 0.3, 0.35, 0, 0, (c.rng.next() * 2 - 1) * 1.4);
      // hands slap, sticks click : thump de paume + claque de doigts/baguette
      addContact(out, c, p, {
        thumpHz: p.type === 'tom' ? 320 : 640,
        tickHz: p.type === 'tom' ? 2400 : 3800,
        amp: p.type === 'tom' ? 0.55 : 0.85,
      });
      if (p.type === 'tom') room(out, 0.04, 0.1);
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'hat':
    case 'openhat': {
      // openhat : 2,6 s de buffer et t-40 dB à 2 s avant — un vrai open
      // hat s'éteint en ~1 s ; fermé : le chick doit rester sec
      const tau = p.type === 'hat' ? 0.028 * c.decay + 0.01 : 0.21 * c.decay + 0.05;
      const out = buf(c, tau * 6 + 0.03);
      const n = new Float32Array(out.length);
      for (let i = 0; i < n.length; i++) n[i] = c.noise() * Math.exp(-i / (tau * c.sr));
      const bands = [3100, 4800, 6900, 9300, 12200].map((f) => new Biquad('bandpass', f * c.vary(0.04) * (0.92 + p.tone * 0.16), 6, c.sr));
      // corps « chick » des deux cymbales qui se touchent (400 Hz-2,5 kHz)
      const chick = new Biquad('bandpass', 1500 + p.tone * 700, 0.9, c.sr);
      for (let i = 0; i < out.length; i++) {
        let x = 0;
        for (const b of bands) x += b.process(n[i]);
        const t = i / c.sr;
        out[i] = x * 0.8 + n[i] * 0.2 + chick.process(n[i]) * (p.type === 'hat' ? 1.1 : 0.6) * Math.exp(-t / (tau * 0.5 + 0.003));
      }
      filterAll(out, [new Biquad('highpass', 1650 + p.tone * 800, 0.7, c.sr)]);
      // tick de baguette (pointe sur le dessus / épaule sur le bord)
      addNoise(out, c, { amp: 0.4 * (0.35 + p.punch), tau: 0.0018, bp: [4200 + p.tone * 1400, 1.2] });
      return finish(out, c.sr, c.level, p.drive * 0.3);
    }
    case 'ride':
    case 'crash': {
      const crash = p.type === 'crash';
      const out = buf(c, (crash ? 2.6 : 2.2) * c.decay + 0.3);
      const modes: Mode[] = [];
      for (let k = 0; k < 28; k++) {
        const f = 380 * Math.pow(9000 / 380, c.rng.next()) * c.tune;
        modes.push({ f, a: (0.6 / Math.sqrt(f / 400)) * (0.5 + c.rng.next()), t60: (crash ? 1.6 : 2) * c.decay * (0.6 + c.rng.next() * 0.8) });
      }
      if (!crash) modes.push({ f: 2300 * c.tune, a: 0.5, t60: 1.2 * c.decay });
      addModes(out, c.sr, modes, 0, { hit: c });
      addNoise(out, c, { amp: crash ? 0.9 : 0.3, tau: (crash ? 0.5 : 0.25) * c.decay, hp: 2500, attack: crash ? 0.012 : 0.001 });
      addNoise(out, c, { amp: 0.4 * (0.35 + p.punch), tau: 0.002, bp: [3600 + p.tone * 1200, 1.2] });
      filterAll(out, [new Biquad('highpass', 300, 0.7, c.sr)]);
      return finish(out, c.sr, c.level, p.drive * 0.3);
    }
    case 'clap': {
      // a few people clapping, never quite together, in a room
      const out = buf(c, 0.4 * c.decay + 0.12);
      const hands = 5 + Math.floor(c.rng.next() * 3);
      let at = 0;
      for (let h = 0; h < hands; h++) {
        addNoise(out, c, { amp: 0.6 + c.rng.next() * 0.4, tau: 0.005, bp: [(900 + c.rng.next() * 900) * c.tune * (0.7 + p.tone * 0.7), 1.1], at });
        at += 0.006 + c.rng.next() * 0.009;
      }
      addNoise(out, c, { amp: 0.25 + c.rng.next() * 0.25, tau: (0.08 + c.rng.next() * 0.1) * c.decay, lp: 3000 + p.tone * 3000, hp: 400, at });
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
    case 'snap': {
      // a finger snap: the slap of the finger on the palm, a skin pop, a little room
      const out = buf(c, 0.16 * c.decay + 0.05);
      const centre = (1800 + c.rng.next() * 1400) * c.tune * (0.75 + p.tone * 0.5);
      addNoise(out, c, { amp: 1, tau: 0.0035, bp: [centre, 2] });
      addModes(out, c.sr, [{ f: centre * 0.55, a: 0.35, t60: 0.03 }]);
      addNoise(out, c, { amp: 0.2 + c.rng.next() * 0.2, tau: (0.04 + c.rng.next() * 0.05) * c.decay, lp: 5000, hp: 600, at: 0.004 });
      return finish(out, c.sr, c.level, p.drive * 0.3);
    }
    case 'shaker': {
      // beads hitting the shell: many tiny grains under a short swell
      const out = buf(c, 0.16 * c.decay + 0.06);
      const len = out.length / c.sr;
      for (let g = 0; g < 260; g++) {
        const t = len * Math.pow(c.rng.next(), 1.6);
        const env = Math.min(1, t / 0.015) * Math.exp(-t / (0.05 * c.decay));
        const from = Math.floor(t * c.sr);
        for (let i = 0; i < 24 && from + i < out.length; i++) out[from + i] += c.noise() * env * Math.exp(-i / 5) * 0.5;
      }
      filterAll(out, [new Biquad('bandpass', 6000 + p.tone * 3000, 0.9, c.sr), new Biquad('highpass', 3000, 0.7, c.sr)]);
      return finish(out, c.sr, c.level, 0);
    }
    case 'tambourine': {
      const out = buf(c, 0.4 * c.decay + 0.1);
      const jingles: Mode[] = [];
      for (let k = 0; k < 10; k++) jingles.push({ f: (4000 + c.rng.next() * 5000) * c.tune, a: 0.3 + c.rng.next() * 0.3, t60: (0.15 + c.rng.next() * 0.2) * c.decay });
      addModes(out, c.sr, jingles, 0, { hit: c });
      addNoise(out, c, { amp: 0.4 + p.noise * 0.4, tau: 0.05 * c.decay, hp: 5000 });
      addModes(out, c.sr, [{ f: 210 * c.tune, a: 0.25 * p.punch, t60: 0.05 }], 0, { hit: c });
      return finish(out, c.sr, c.level, 0);
    }
    case 'triangle': {
      const f = 1250 * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, 2.6 * c.decay + 0.1);
      addModes(out, c.sr, [1, 2.62, 4.38, 6.86, 9.1].map((r, i) => ({ f: f * r, a: [1, 0.6, 0.4, 0.25, 0.12][i], t60: [2.6, 1.6, 1.1, 0.7, 0.4][i] * c.decay })), 0, { hit: c });
      addNoise(out, c, { amp: 0.2 * p.punch, tau: 0.001, hp: 4000 });
      return finish(out, c.sr, c.level, 0);
    }
    case 'clave':
    case 'woodblock':
    case 'rim': {
      const f = (p.type === 'clave' ? 2500 : p.type === 'woodblock' ? 1050 : 520) * c.tune * (0.9 + p.tone * 0.2);
      const ratios = p.type === 'rim' ? [1, 3.2, 6.5] : [1, 2.33, 3.9];
      const out = buf(c, 0.12 * c.decay + 0.04);
      addModes(out, c.sr, ratios.map((r, i) => ({ f: f * r, a: [1, 0.45, 0.2][i], t60: [p.type === 'clave' ? 0.18 : 0.08, 0.04, 0.02][i] * c.decay })), 0, { hit: c, doubleDecay: 0.5 });
      addNoise(out, c, { amp: 0.3 * p.punch, tau: 0.0015, hp: 2500 });
      return finish(out, c.sr, c.level, p.drive * 0.3);
    }
    default:
      if (WORLD_PERC.has(p.type)) return worldPerc(p, c);
      return null;
    case 'cowbell': {
      const f = 540 * c.tune;
      const out = buf(c, 0.5 * c.decay + 0.1);
      addModes(out, c.sr, [1, 1.48, 2.5, 3.9].map((r, i) => ({ f: f * r, a: [1, 0.8, 0.35, 0.2][i], t60: [0.4, 0.35, 0.18, 0.1][i] * c.decay })), 0, { hit: c });
      addNoise(out, c, { amp: 0.3 * p.punch, tau: 0.002, hp: 1500 });
      return finish(out, c.sr, c.level, p.drive * 0.4);
    }
  }
}

/** Modern trap and rage: layered, saturated, clipped. */
function hard(p: DrumSound, c: Ctx): Float32Array | null {
  switch (p.type) {
    case 'kick':
    case 'kick808': {
      const f0 = (p.type === 'kick808' ? 45 : 50) * c.tune * (0.9 + p.tone * 0.2);
      const out = buf(c, (p.type === 'kick808' ? 1.1 : 0.4) * c.decay + 0.1);
      // même dé-fusion que l'analog : sub plus court, le knock porte
      addSweep(out, c.sr, f0, f0 * (p.type === 'kick808' ? 2.3 : 1.4), p.type === 'kick808' ? 0.0075 : 0.02, (out.length / c.sr) * (p.type === 'kick808' ? 0.36 : 0.28), 0.88, 0, p.type === 'kick808' ? 0.035 : 0, (c.rng.next() * 2 - 1) * 0.6);
      // knock recentré dans le corps (v4) : 140 Hz/tau 0,018 mettait
      // l'énergie en 120-500 (corps mesuré 3,4 % en boucle, le plus
      // faible des machines) ; ~100 Hz/tau 0,06 la met en 60-120
      // (corps 10,6 %, sub 91,4 % → 84,2 %), sans regonfler le sub.
      addSweep(out, c.sr, 100 * c.tune, 260, 0.005, 0.06, 0.7, 0, 0, (c.rng.next() * 2 - 1) * 1.2);
      addNoise(out, c, { amp: 0.5 + p.punch * 0.4, tau: 0.003, hp: 3500 });
      return finish(out, c.sr, c.level, 0.55 + p.drive * 0.45);
    }
    case 'snare': {
      const d = digital({ ...p, drive: 0 }, c);
      // couche clap raccourcie : avant, la queue à 150 ms valait l'attaque
      const cl = analog({ ...p, type: 'clap', drive: 0, decay: p.decay * 0.55 }, ctxOf(p, c.sr, 7));
      if (!d || !cl) return null;
      const out = new Float32Array(Math.max(d.length, cl.length));
      for (let i = 0; i < out.length; i++) out[i] = (d[i] ?? 0) + 0.9 * (cl[i] ?? 0);
      // lift above 5 kHz before the clipper, borné (stems v3 : la
      // snare hard portait 87 % de l'énergie >6 kHz du mix trap)
      filterAll(out, [new Biquad('highpass', 160, 0.7, c.sr), new Biquad('highshelf', 5000, 0.7, c.sr, 2.5)]);
      return finish(out, c.sr, c.level, 0.65 + p.drive * 0.35);
    }
    case 'clap': {
      const a = analog({ ...p, drive: 0 }, c);
      const b = digital({ ...p, drive: 0, seed: p.seed + 17 }, ctxOf(p, c.sr, 9));
      if (!a || !b) return null;
      const lag = Math.floor(0.004 * c.sr);
      const out = new Float32Array(Math.max(a.length, b.length + lag));
      for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + 0.8 * (i >= lag ? b[i - lag] ?? 0 : 0);
      return finish(out, c.sr, c.level, 0.4 + p.drive * 0.5);
    }
    case 'hat':
    case 'openhat': {
      const h = digital({ ...p, tone: Math.min(1, p.tone + 0.25), decay: p.decay * 0.8, drive: 0 }, c);
      if (!h) return null;
      // HP 5,2 kHz (pas 8) : le hat trap reste aigu mais garde un chick
      filterAll(h, [new Biquad('highpass', 3000, 0.7, c.sr)]);
      return finish(h, c.sr, c.level, 0.2 + p.drive * 0.4);
    }
    default:
      return flavored(p, c, 'hard') ?? analog(p, c);
  }
}

/** Through an old 12-bit sampler: held samples (aliasing), 12-bit steps, a soft top, a little tape. */
function crunch(x: Float32Array, p: DrumSound, c: Ctx): Float32Array {
  const out = new Float32Array(x.length);
  const hold = 2;
  const lp = new Biquad('lowpass', 5500 + p.tone * 3000, 0.7, c.sr);
  const lp2 = new Biquad('lowpass', 7000 + p.tone * 3000, 0.7, c.sr);
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % hold === 0) held = x[i];
    const q = Math.round(held * 2048) / 2048;
    out[i] = Math.tanh(lp2.process(lp.process(q)) * 2.2) / Math.tanh(2.2) + c.noise() * 0.0015;
  }
  return finish(out, c.sr, c.level, p.drive * 0.3);
}
