// Sample-by-sample filters (RBJ audio EQ cookbook), used by the offline DSP:
// drum synthesis, vinyl pressing, analysis. Live playback uses Web Audio nodes.

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass' | 'peaking' | 'lowshelf' | 'highshelf' | 'notch';

export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  constructor(type: BiquadType, freq: number, q: number, sampleRate: number, gainDb = 0) {
    this.set(type, freq, q, sampleRate, gainDb);
  }

  set(type: BiquadType, freq: number, q: number, sampleRate: number, gainDb = 0): void {
    // Paramètres non finis bornés : un NaN d'agent/automation ne doit pas
    // empoisonner les coefficients (et donc tout le rendu) pour toujours.
    const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 44100;
    sampleRate = sr;
    freq = Number.isFinite(freq) ? freq : 1000;
    q = Number.isFinite(q) ? q : 0.707;
    gainDb = Number.isFinite(gainDb) ? Math.max(-48, Math.min(48, gainDb)) : 0;
    const f = Math.min(Math.max(freq, 5), sampleRate * 0.49);
    const w0 = (2 * Math.PI * f) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const Q = Math.min(100, Math.max(q, 0.01));
    const alpha = sin / (2 * Q);
    const A = Math.pow(10, gainDb / 40);
    let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    switch (type) {
      case 'lowpass':
        b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'notch':
        b0 = 1; b1 = -2 * cos; b2 = 1;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'peaking':
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
        break;
      case 'lowshelf': {
        const sq = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) - (A - 1) * cos + sq);
        b1 = 2 * A * ((A - 1) - (A + 1) * cos);
        b2 = A * ((A + 1) - (A - 1) * cos - sq);
        a0 = (A + 1) + (A - 1) * cos + sq;
        a1 = -2 * ((A - 1) + (A + 1) * cos);
        a2 = (A + 1) + (A - 1) * cos - sq;
        break;
      }
      case 'highshelf': {
        const sq = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) + (A - 1) * cos + sq);
        b1 = -2 * A * ((A - 1) + (A + 1) * cos);
        b2 = A * ((A + 1) + (A - 1) * cos - sq);
        a0 = (A + 1) - (A - 1) * cos + sq;
        a1 = 2 * ((A - 1) - (A + 1) * cos);
        a2 = (A + 1) - (A - 1) * cos - sq;
        break;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  /** Sets raw normalized coefficients (a0 = 1). Non-finite values are refused. */
  setCoefficients(b0: number, b1: number, b2: number, a1: number, a2: number): void {
    if (![b0, b1, b2, a1, a2].every(Number.isFinite)) return;
    this.b0 = b0; this.b1 = b1; this.b2 = b2; this.a1 = a1; this.a2 = a2;
  }

  process(x: number): number {
    const v = Number.isFinite(x) ? x : 0;
    const y = this.b0 * v + this.z1;
    this.z1 = this.b1 * v - this.a1 * y + this.z2;
    this.z2 = this.b2 * v - this.a2 * y;
    if (!Number.isFinite(y) || !Number.isFinite(this.z1) || !Number.isFinite(this.z2)) {
      // état empoisonné (entrée extrême) : repartir propre plutôt que NaN à vie
      this.reset();
      return 0;
    }
    return y;
  }

  processBuffer(data: Float32Array): Float32Array {
    for (let i = 0; i < data.length; i++) data[i] = this.process(data[i]);
    return data;
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }
}

/** One-pole low-pass, cheap smoothing. */
export class OnePole {
  private y = 0;
  private a: number;

  constructor(freq: number, sampleRate: number) {
    this.a = OnePole.coeff(freq, sampleRate);
  }

  private static coeff(freq: number, sampleRate: number): number {
    const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 44100;
    const f = Number.isFinite(freq) ? Math.max(0, Math.min(freq, sr / 2)) : 1000;
    return Math.exp((-2 * Math.PI * f) / sr);
  }

  setFreq(freq: number, sampleRate: number): void {
    this.a = OnePole.coeff(freq, sampleRate);
  }

  process(x: number): number {
    const v = Number.isFinite(x) ? x : 0;
    this.y = v + this.a * (this.y - v);
    if (!Number.isFinite(this.y)) this.y = 0;
    return this.y;
  }
}

/** Smooth saturation: full scale stays full scale, quiet parts get louder. */
export function saturate(x: number, drive: number): number {
  const v = Number.isFinite(x) ? x : 0;
  if (!Number.isFinite(drive) || drive <= 0.001) return v;
  x = v;
  const k = 1 + drive * 8;
  return Math.tanh(x * k) / Math.tanh(k);
}
