import { describe, expect, it } from 'vitest';
import {
  allowedMinutes, DEFAULT_HEARING_SETTINGS, dosePercentFor, emptyHearingState,
  hearingSample, hearingSummary, hearingToday, minutesLeftAtLevel,
  hearingWeekSummary, parseHearingSettings, parseHearingState, type HearingSettings,
} from './hearing';

const NOW = new Date('2026-12-17T14:00:00').getTime();
const settings: HearingSettings = { ...DEFAULT_HEARING_SETTINGS, calibrationDb: 100 };

describe('HearingGuard : modèle de dose NIOSH', () => {
  it('85 dBA = 480 min, +3 dB divise par deux', () => {
    expect(allowedMinutes(85)).toBe(480);
    expect(allowedMinutes(88)).toBe(240);
    expect(allowedMinutes(100)).toBeCloseTo(15, 5);
    expect(dosePercentFor(85, 480 * 60)).toBeCloseTo(100, 5);
    expect(dosePercentFor(-Infinity, 60)).toBe(0);
  });
});

describe('HearingGuard : échantillons mesurés', () => {
  it('accumule dose, sessions et niveau depuis le dBFS mesuré', () => {
    let state = emptyHearingState();
    // -15 dBFS RMS + calibration 100 = 85 dBA estimés, 10 échantillons de 10 s
    for (let i = 0; i < 10; i++) {
      const r = hearingSample(state, settings, -15, 10, NOW + i * 10000);
      state = r.state;
      expect(r.levelDbA).toBe(85);
    }
    const today = hearingToday(state, NOW);
    expect(today.listeningSeconds).toBe(100);
    expect(today.sessions).toBe(1);
    expect(today.dosePercent).toBeCloseTo(dosePercentFor(85, 100), 6);
    expect(today.peakDbA).toBe(85);
    expect(hearingSummary(state, NOW)).toContain('dose estimée');
  });

  it('silence : pas de dose, pause longue remet le continu à zéro', () => {
    let state = emptyHearingState();
    state = hearingSample(state, settings, -10, 10, NOW).state;
    expect(state.continuousSeconds).toBe(10);
    const after = hearingSample(state, settings, -Infinity, 0, NOW + 5 * 60 * 1000);
    expect(after.state.continuousSeconds).toBe(0);
    expect(hearingToday(after.state, NOW).listeningSeconds).toBe(10);
  });

  it('dt borné : un onglet endormi ne crée pas de fausse dose', () => {
    const r = hearingSample(emptyHearingState(), settings, -5, 3600, NOW);
    expect(hearingToday(r.state, NOW).listeningSeconds).toBe(10);
  });

  it('alertes dose 50 % puis 100 %, une seule fois chacune', () => {
    let state = emptyHearingState();
    // 100 dBA estimés : 15 min = 100 %. Échantillons de 10 s à 0 dBFS.
    const alerts: string[] = [];
    for (let i = 0; i < 100; i++) {
      const r = hearingSample(state, settings, 0, 10, NOW + i * 10000);
      state = r.state;
      if (r.alert) alerts.push(r.alert);
    }
    expect(hearingToday(state, NOW).dosePercent).toBeGreaterThan(100);
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toContain('Moitié');
    expect(alerts[1]).toContain('100 %');
  });

  it('rappel de pause après écoute continue', () => {
    const s: HearingSettings = { ...settings, breakAfterMinutes: 15 };
    let state = emptyHearingState();
    let alert: string | null = null;
    // -25 dBFS = 75 dBA : dose faible, seul le continu déclenche
    for (let i = 0; i < 100 && !alert; i++) {
      const r = hearingSample(state, s, -25, 10, NOW + i * 10000);
      state = r.state;
      alert = r.alert;
    }
    expect(alert).toContain('pause');
  });

  it('plafond de confort : atténuation calculée seulement si activé', () => {
    const off = hearingSample(emptyHearingState(), settings, -5, 1, NOW);
    expect(off.comfortCapDb).toBeNull();
    const on = hearingSample(emptyHearingState(),
      { ...settings, comfortCapEnabled: true, comfortCapDbA: 85 }, -5, 1, NOW);
    expect(on.levelDbA).toBe(95);
    expect(on.comfortCapDb).toBe(-10);
  });

  it('minutes restantes et persistance tolérante', () => {
    const state = hearingSample(emptyHearingState(), settings, -15, 10, NOW).state;
    expect(minutesLeftAtLevel(state, 85, NOW)).toBeLessThan(480);
    expect(parseHearingState(JSON.stringify(state)).days).toHaveLength(1);
    expect(parseHearingState('corrompu').days).toEqual([]);
    expect(parseHearingSettings('{"calibrationDb":999}').calibrationDb).toBe(115);
  });
});

describe('HearingGuard : bilan hebdomadaire', () => {
  it('cumule 7 jours, ignore plus vieux', () => {
    let state = emptyHearingState();
    state = hearingSample(state, settings, -15, 10, NOW - 10 * 24 * 3600 * 1000).state;
    state = hearingSample(state, settings, -15, 10, NOW).state;
    const week = hearingWeekSummary(state, NOW);
    expect(week.days).toBe(1);
    expect(week.listeningMinutes).toBe(0);
    expect(week.message).toContain('7 derniers jours');
  });
});
