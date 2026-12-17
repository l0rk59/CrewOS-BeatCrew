// Runtime HearingGuard (point 7) : échantillonne le niveau master réel
// pendant la lecture, sans aucun geste — dose persistée, alertes via
// événement, plafond de confort appliqué au moteur si activé.
// Démarré une fois depuis main.tsx ; l'import du moteur reste paresseux
// (même promesse que le déverrouillage audio) pour ne pas alourdir le shell.
import {
  hearingSample, hearingSummary, hearingToday, parseHearingSettings, parseHearingState,
  type HearingSettings, type HearingState,
} from './hearing';

export const HEARING_EVENT = 'crewos-hearing';
const STATE_KEY = 'crewos-hearing-state';
const SETTINGS_KEY = 'crewos-hearing-settings';

let state: HearingState = parseHearingState(
  typeof localStorage !== 'undefined' ? localStorage.getItem(STATE_KEY) : null,
);
let settings: HearingSettings = parseHearingSettings(
  typeof localStorage !== 'undefined' ? localStorage.getItem(SETTINGS_KEY) : null,
);
let lastLevelDbA: number | null = null;
let started = false;

export function hearingStatus(): {
  state: HearingState; settings: HearingSettings; levelDbA: number | null; summary: string;
} {
  return { state, settings, levelDbA: lastLevelDbA, summary: hearingSummary(state) };
}

export function updateHearingSettings(patch: Partial<HearingSettings>): HearingSettings {
  settings = parseHearingSettings(JSON.stringify({ ...settings, ...patch }));
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* stockage plein : réglage en mémoire */ }
  window.dispatchEvent(new CustomEvent(HEARING_EVENT, { detail: { type: 'settings' } }));
  return settings;
}

/** Démarre la surveillance (idempotent). Alertes : CustomEvent HEARING_EVENT. */
export function startHearingGuard(enginePromise: Promise<typeof import('./engine/engine')>): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  let lastTick = Date.now();
  let lastCap: number | null = null;
  window.setInterval(() => {
    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    void enginePromise.then(({ engine }) => {
      if (!engine.playing || engine.paused) {
        const result = hearingSample(state, settings, -Infinity, 0, now);
        state = result.state;
        lastLevelDbA = null;
        return;
      }
      const result = hearingSample(state, settings, engine.masterRmsDb(), dt, now);
      state = result.state;
      lastLevelDbA = result.levelDbA;
      try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* idem */ }
      const cap = settings.comfortCapEnabled ? result.comfortCapDb : null;
      if (cap !== lastCap) {
        engine.setComfortCapDb(cap);
        lastCap = cap;
      }
      if (result.alert) {
        window.dispatchEvent(new CustomEvent(HEARING_EVENT, {
          detail: { type: 'alert', message: result.alert, dosePercent: hearingToday(state, now).dosePercent },
        }));
      }
    }).catch(() => { /* moteur pas encore prêt : prochain tick */ });
  }, 1000);
}
