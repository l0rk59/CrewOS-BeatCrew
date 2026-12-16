import { describe, expect, it } from 'vitest';
import {
  abLevelMatched, agentApplyParams, automationSegments, benchmarkInsert,
  createInsertProcessor, effectiveParamValue, masterOffline, processInsertOffline,
} from './realtime';
import { instantiatePlugin, setPluginParam } from './internalSuite';

const SR = 44100;
const sine = (freq: number, amp: number, seconds = 0.5) => {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
};
const rms = (buf: Float32Array, from = 0) => {
  let sum = 0;
  for (let i = from; i < buf.length; i++) sum += buf[i]! ** 2;
  return Math.sqrt(sum / Math.max(1, buf.length - from));
};
const zeroCrossings = (buf: Float32Array, from = 4096) => {
  let count = 0;
  for (let i = Math.max(1, from); i < buf.length; i++) {
    if ((buf[i - 1]! < 0) !== (buf[i]! < 0)) count++;
  }
  return count;
};

describe('noyaux temps réel gate/de-esser/restauration/pitch-formant', () => {
  it('gate : ferme sous le seuil, ouvre au-dessus, sidechain et latence lookahead', () => {
    const params = { threshold: -30, range: 40, hold: 20, attack: 0.5, release: 60 };
    const quiet = processInsertOffline('gate', sine(220, 0.003), params);
    expect(rms(quiet, 4096)).toBeLessThan(rms(sine(220, 0.003)) * 0.05);
    const loudIn = sine(220, 0.6);
    const loud = processInsertOffline('gate', loudIn, params);
    expect(rms(loud, 4096)).toBeGreaterThan(rms(loudIn) * 0.8);
    // sidechain fort ouvre un signal faible
    const ducked = processInsertOffline('gate', sine(220, 0.003), params, { sidechain: sine(110, 0.8) });
    expect(rms(ducked, 4096)).toBeGreaterThan(rms(sine(220, 0.003)) * 0.7);
    expect(createInsertProcessor('gate', SR).latencySamples).toBe(128);
    // étatique par blocs : deux blocs = un bloc (continuité temps réel)
    const proc = createInsertProcessor('gate', SR);
    const whole = proc.process(loudIn, params);
    const proc2 = createInsertProcessor('gate', SR);
    const half = Math.floor(loudIn.length / 2);
    const joined = new Float32Array(loudIn.length);
    joined.set(proc2.process(loudIn.subarray(0, half), params), 0);
    joined.set(proc2.process(loudIn.subarray(half), params), half);
    expect(Math.max(...joined.map((x, i) => Math.abs(x - whole[i]!)))).toBeLessThan(1e-6);
    // changement de paramètres entre blocs bien pris en compte
    const proc3 = createInsertProcessor('gate', SR);
    proc3.process(loudIn, { ...params, threshold: -60 });
    const closed = proc3.process(loudIn, { ...params, threshold: 0, range: 60, release: 20 });
    expect(rms(closed, 8192)).toBeLessThan(rms(loudIn) * 0.1);
  });

  it('de-esser : réduit la sibilance aiguë, laisse les graves quasi intacts', () => {
    const params = { freq: 6000, threshold: -24, range: 12, attack: 0.5, release: 40 };
    const sibilant = sine(9500, 0.7);
    const out = processInsertOffline('deesser', sibilant, params);
    expect(rms(out, 4096)).toBeLessThan(rms(sibilant) * 0.55);
    const low = sine(180, 0.7);
    const lowOut = processInsertOffline('deesser', low, params);
    expect(rms(lowOut, 4096)).toBeGreaterThan(rms(low) * 0.9);
  });

  it('restauration : clic retiré, ronflement 50 Hz atténué, signal propre préservé', () => {
    const clean = sine(330, 0.4);
    const clicked = Float32Array.from(clean);
    clicked[10000] = 1;
    clicked[10001] = -1;
    const repaired = processInsertOffline('restoration', clicked, { declick: 1, denoise: 0, dehum: 0 });
    expect(Math.abs(repaired[10002]!)).toBeLessThan(0.6);
    const hum = sine(50, 0.5);
    const dehumed = processInsertOffline('restoration', hum, { declick: 0, denoise: 0, dehum: 1, humFreq: 50 });
    expect(rms(dehumed, 8192)).toBeLessThan(rms(hum) * 0.35);
    const preserved = processInsertOffline('restoration', clean, { declick: 0.5, denoise: 0.2, dehum: 0.3, humFreq: 50 });
    expect(rms(preserved, 4096)).toBeGreaterThan(rms(clean) * 0.85);
    expect(preserved.every((x) => Number.isFinite(x))).toBe(true);
  });

  it('pitch-formant : +12 double la hauteur, -12 la divise, formant borné', () => {
    const input = sine(220, 0.5, 0.6);
    const base = zeroCrossings(input);
    const up = processInsertOffline('pitch-formant', input, { semitones: 12, cents: 0, formant: 0, mix: 1, output: 0 });
    expect(zeroCrossings(up) / base).toBeGreaterThan(1.55);
    expect(zeroCrossings(up) / base).toBeLessThan(2.5);
    const down = processInsertOffline('pitch-formant', input, { semitones: -12, cents: 0, formant: 0, mix: 1, output: 0 });
    expect(zeroCrossings(down) / base).toBeGreaterThan(0.3);
    expect(zeroCrossings(down) / base).toBeLessThan(0.75);
    const formant = processInsertOffline('pitch-formant', input, { semitones: 0, cents: 35, formant: 7, mix: 0.8, output: 3 });
    expect(formant.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true);
    expect(rms(formant, 4096)).toBeGreaterThan(0.05);
    expect(createInsertProcessor('pitch-formant', SR).latencySamples).toBe(1024);
  });

  it('automation échantillon par échantillon lissée (anti-zipper)', () => {
    const input = sine(440, 0.5, 0.3);
    const out = processInsertOffline('pitch-formant', input, { semitones: 0, mix: 1 }, {
      paramAt: (i) => ({ semitones: (i / input.length) * 12, mix: 1, formant: 0, cents: 0, output: 0 }),
    });
    expect(out.every((x) => Number.isFinite(x))).toBe(true);
    let maxDelta = 0;
    for (let i = 4097; i < out.length; i++) maxDelta = Math.max(maxDelta, Math.abs(out[i]! - out[i - 1]!));
    expect(maxDelta).toBeLessThan(0.35);
  });
});

describe('verrous, automation fidèle, CPU mesuré, A/B, mastering', () => {
  it('paramètre verrouillé gelé contre agent ET automation', () => {
    let inst = instantiatePlugin('gate');
    inst = setPluginParam(inst, 'threshold', -18, 'manuel');
    inst = { ...inst, mode: 'auto', automation: [{ param: 'threshold', points: [{ step: 0, value: -60 }, { step: 16, value: -3 }] }] };
    expect(effectiveParamValue(inst, 'threshold', 8)).toBe(-18);
    expect(automationSegments(inst, 'threshold', 0, 16)).toEqual([{ step: 0, value: -18 }]);
    const result = agentApplyParams(inst, { threshold: -50, range: 30 });
    expect(result.refused).toContain('threshold');
    expect(result.applied).toContain('range');
    expect(result.instance.params.threshold).toBe(-18);
    const manual = agentApplyParams({ ...inst, mode: 'manuel', locked: [] }, { range: 10 });
    expect(manual.refused).toEqual(['range']);
  });

  it('segments d’automation exacts aux bornes et points intérieurs', () => {
    const inst = {
      ...instantiatePlugin('compressor'),
      automation: [{ param: 'threshold', points: [{ step: 0, value: -30 }, { step: 16, value: -10 }, { step: 32, value: -20 }] }],
    };
    expect(automationSegments(inst, 'threshold', 8, 24)).toEqual([
      { step: 8, value: -20 }, { step: 16, value: -10 }, { step: 24, value: -15 },
    ]);
  });

  it('CPU mesuré et latences étiquetés pour les 4 inserts', () => {
    for (const id of ['gate', 'deesser', 'restoration', 'pitch-formant'] as const) {
      const bench = benchmarkInsert(id, SR, 0.2, 3);
      expect(Number.isFinite(bench.cpuPercentMeasured)).toBe(true);
      expect(bench.cpuPercentMeasured).toBeGreaterThanOrEqual(0);
      expect(bench.cpuPercentMeasured).toBeLessThan(100);
      expect(bench.label).toMatch(/mesuré/);
      expect(bench.latencyMs).toBeCloseTo((bench.latencySamples / SR) * 1000, 1);
    }
  });

  it('A/B à niveau RMS égal : le gain de compensation est rapporté', () => {
    const a = sine(440, 0.5);
    const b = sine(440, 0.125);
    const result = abLevelMatched(a, b);
    expect(result.gainDbAppliedToB).toBeCloseTo(12, 0);
    expect(Math.abs(result.b.rmsDb - result.a.rmsDb)).toBeLessThan(1.5);
    expect(result.label).toMatch(/RMS/);
  });

  it('mastering offline : ceiling true-peak respecté, QC + traduction', () => {
    const left = sine(110, 0.95, 0.4);
    const right = sine(110, 0.95, 0.4);
    const result = masterOffline([left, right], SR, { ceiling: -1, glue: 0.5, width: 1.1 });
    expect(result.truePeakDbApprox).toBeLessThanOrEqual(-0.99);
    expect(result.qc.clippedSamples).toBe(0);
    expect(result.translation.profiles.map((p) => p.id)).toContain('telephone');
    expect(result.label).toMatch(/approximatif/);
    expect(Number.isFinite(result.loudnessApproxLufs)).toBe(true);
  });
});
