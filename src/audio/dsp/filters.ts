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
    const f = Math.min(Math.max(freq, 5), sampleRate * 0.49);
    const w0 = (2 * Math.PI * f) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const Q = Math.max(q, 0.01);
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

  /** Sets raw normalized coefficients (a0 = 1). */
  setCoefficients(b0: number, b1: number, b2: number, a1: number, a2: number): void {
    this.b0 = b0; this.b1 = b1; this.b2 = b2; this.a1 = a1; this.a2 = a2;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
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
    this.a = Math.exp((-2 * Math.PI * freq) / sampleRate);
  }

  setFreq(freq: number, sampleRate: number): void {
    this.a = Math.exp((-2 * Math.PI * freq) / sampleRate);
  }

  process(x: number): number {
    this.y = x + this.a * (this.y - x);
    return this.y;
  }
}

/** Smooth saturation: full scale stays full scale, quiet parts get louder. */
export function saturate(x: number, drive: number): number {
  if (drive <= 0.001) return x;
  const k = 1 + drive * 8;
  return Math.tanh(x * k) / Math.tanh(k);
}
