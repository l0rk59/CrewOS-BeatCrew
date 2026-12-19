// Panic moteur v18 (2026-12-19) : la variante 3 jerseyclub du
// chemin app mourait au digger (GenericFailure natif, processus
// tué, non rattrapable en JS). Repro minimal : OfflineAudioContext
// node-web-audio-api, 14 s, 3 suspend/resume sans même scheduler
// de notes -> panic intermittent en quelques essais, pire sous
// contention CPU. Le même graphe en scheduling complet rend sans
// faute. Chromium (Xiaomi/PC) n'est pas concerné : le progressif
// y reste le défaut (window présent), hors navigateur on schedule
// tout d'un coup — mêmes notes aux mêmes temps, audio identique.
import { describe, expect, it, vi } from 'vitest';
import { progressiveByDefault, segmentPlan } from './render';

describe('v18 rendu progressif selon environnement', () => {
  it('hors navigateur (Node, harnais) : non-progressif par défaut', () => {
    expect(typeof window).toBe('undefined');
    expect(progressiveByDefault()).toBe(false);
  });
  it('navigateur (window présent) : progressif par défaut', () => {
    vi.stubGlobal('window', {});
    try {
      expect(progressiveByDefault()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('v18 rendu segmenté sans suspend', () => {
  it('segments 128 pas, pré-roll 64, couverture exacte sans trou', () => {
    const plan = segmentPlan(0, 896);
    expect(plan).toHaveLength(7);
    expect(plan[0]).toEqual({ fromStep: 0, toStep: 128, keepFromStep: 0 });
    expect(plan[1]).toEqual({ fromStep: 64, toStep: 256, keepFromStep: 128 });
    expect(plan[6]).toEqual({ fromStep: 704, toStep: 896, keepFromStep: 768 });
    // les zones gardées pavent [0, 896) exactement
    let covered = 0;
    for (const seg of plan) {
      expect(seg.keepFromStep).toBe(covered);
      covered = seg.toStep;
    }
    expect(covered).toBe(896);
  });
  it('fenêtre décalée : pré-roll borné au début de fenêtre', () => {
    const plan = segmentPlan(100, 500);
    expect(plan[0]).toEqual({ fromStep: 100, toStep: 228, keepFromStep: 100 });
    expect(plan[plan.length - 1].toStep).toBe(500);
  });
});
