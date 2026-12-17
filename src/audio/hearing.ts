// HearingGuard réel (point 7) : dose d'écoute mesurée sur le niveau
// master réellement joué (RMS dBFS de l'analyseur, après volume et
// plafond de confort), pas sur un niveau déclaré à la main.
//
// Modèle : critère NIOSH — 85 dBA pendant 8 h = 100 % de dose, échange
// 3 dB (chaque +3 dB divise le temps admissible par 2). Honnêteté : le
// dBFS n'est pas un dBA ; la conversion passe par un décalage de
// calibration réglable (défaut : 0 dBFS RMS ≈ 100 dBA, hypothèse casque
// courant à plein volume). Sans sonomètre, c'est une estimation de
// protection, pas une mesure médicale — l'UI le dit. La dose ne peut que
// sous-estimer si Lorenzo écoute plus fort que la calibration.
export interface HearingSettings {
  /** dBA estimé correspondant à 0 dBFS RMS (calibration, 80..115) */
  calibrationDb: number;
  /** plafond de confort automatique activé */
  comfortCapEnabled: boolean;
  /** niveau estimé maximal visé quand le plafond est actif (dBA) */
  comfortCapDbA: number;
  /** rappel de pause après X minutes d'écoute continue */
  breakAfterMinutes: number;
}

export const DEFAULT_HEARING_SETTINGS: HearingSettings = {
  calibrationDb: 100,
  comfortCapEnabled: false,
  comfortCapDbA: 85,
  breakAfterMinutes: 60,
};

/** Minutes admissibles (NIOSH) à un niveau estimé donné. */
export function allowedMinutes(levelDbA: number): number {
  return 480 / Math.pow(2, (levelDbA - 85) / 3);
}

/** Dose % ajoutée par `seconds` au niveau estimé `levelDbA`. */
export function dosePercentFor(levelDbA: number, seconds: number): number {
  if (!Number.isFinite(levelDbA) || seconds <= 0) return 0;
  return (seconds / 60 / allowedMinutes(levelDbA)) * 100;
}

export interface HearingDay {
  date: string; // YYYY-MM-DD local
  dosePercent: number;
  listeningSeconds: number;
  /** niveau estimé moyen pondéré dose (dBA), null si rien écouté */
  peakDbA: number | null;
  sessions: number;
}

export interface HearingState {
  days: HearingDay[];
  /** écoute continue en cours (secondes au-dessus du seuil de silence) */
  continuousSeconds: number;
  lastSampleAt: number | null;
  /** dose au dernier rappel de pause (évite de répéter l'alerte) */
  lastBreakAlertDose: number;
  lastBreakAlertAt: number | null;
}

export const emptyHearingState = (): HearingState => ({
  days: [], continuousSeconds: 0, lastSampleAt: null,
  lastBreakAlertDose: 0, lastBreakAlertAt: null,
});

const SILENCE_DBFS = -55;
const dayKey = (now: number): string => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface HearingSampleResult {
  state: HearingState;
  /** niveau estimé de cet échantillon (dBA), null si silence */
  levelDbA: number | null;
  /** alerte à montrer maintenant, ou null */
  alert: string | null;
  /** atténuation de confort à appliquer (dB ≤0) si plafond actif */
  comfortCapDb: number | null;
}

/**
 * Un échantillon de niveau mesuré. `rmsDbFs` vient de l'analyseur master,
 * `dtSeconds` du temps écoulé depuis l'échantillon précédent (borné : un
 * onglet endormi ne crée pas de fausse dose). Automatique : session
 * détectée au niveau, pause détectée au silence (>2 min = continu remis
 * à zéro), alertes dose/pause sans geste.
 */
export function hearingSample(
  state: HearingState,
  settings: HearingSettings,
  rmsDbFs: number,
  dtSeconds: number,
  now = Date.now(),
): HearingSampleResult {
  const dt = Math.max(0, Math.min(10, dtSeconds));
  const silent = !Number.isFinite(rmsDbFs) || rmsDbFs < SILENCE_DBFS;
  const next: HearingState = {
    ...state,
    days: state.days.map((d) => ({ ...d })),
    lastSampleAt: now,
  };
  let alert: string | null = null;
  let levelDbA: number | null = null;
  let comfortCapDb: number | null = null;

  if (silent) {
    // Pause réelle : après 2 min de silence, l'écoute continue repart à 0.
    const silenceFor = state.lastSampleAt ? (now - state.lastSampleAt) / 1000 : 0;
    if (silenceFor > 120 || dt === 0) next.continuousSeconds = 0;
    return { state: pruneDays(next, now), levelDbA, alert, comfortCapDb };
  }

  levelDbA = rmsDbFs + settings.calibrationDb;
  const key = dayKey(now);
  let day = next.days.find((d) => d.date === key);
  if (!day) {
    day = { date: key, dosePercent: 0, listeningSeconds: 0, peakDbA: null, sessions: 0 };
    next.days.push(day);
  }
  if (next.continuousSeconds === 0) day.sessions += 1;
  next.continuousSeconds += dt;
  day.listeningSeconds += dt;
  day.dosePercent += dosePercentFor(levelDbA, dt);
  day.peakDbA = day.peakDbA === null ? levelDbA : Math.max(day.peakDbA, levelDbA);

  if (settings.comfortCapEnabled && levelDbA > settings.comfortCapDbA) {
    comfortCapDb = Math.max(-24, settings.comfortCapDbA - levelDbA);
  }

  const breakDue = next.continuousSeconds >= settings.breakAfterMinutes * 60
    && (next.lastBreakAlertAt === null || now - next.lastBreakAlertAt > settings.breakAfterMinutes * 60 * 1000);
  if (day.dosePercent >= 100 && next.lastBreakAlertDose < 100) {
    alert = `Dose d’écoute du jour atteinte (100 % du critère 85 dBA/8 h, estimation non calibrée). Pause longue recommandée, ou baisse franchement le volume.`;
    next.lastBreakAlertDose = day.dosePercent;
    next.lastBreakAlertAt = now;
  } else if (day.dosePercent >= 50 && next.lastBreakAlertDose < 50) {
    alert = `Moitié de la dose d’écoute du jour (estimation non calibrée) : pense à une pause et à baisser un peu.`;
    next.lastBreakAlertDose = day.dosePercent;
    next.lastBreakAlertAt = now;
  } else if (breakDue) {
    alert = `${settings.breakAfterMinutes} min d’écoute continue : pause de quelques minutes recommandée (oreilles + concentration).`;
    next.lastBreakAlertAt = now;
  }
  return { state: pruneDays(next, now), levelDbA, alert, comfortCapDb };
}

function pruneDays(state: HearingState, now: number): HearingState {
  const cutoff = dayKey(now - 90 * 24 * 3600 * 1000);
  return { ...state, days: state.days.filter((d) => d.date >= cutoff).sort((a, b) => (a.date < b.date ? -1 : 1)) };
}

export function hearingToday(state: HearingState, now = Date.now()): HearingDay {
  return state.days.find((d) => d.date === dayKey(now))
    ?? { date: dayKey(now), dosePercent: 0, listeningSeconds: 0, peakDbA: null, sessions: 0 };
}

/** Temps restant estimé au niveau actuel avant 100 % de dose. */
export function minutesLeftAtLevel(state: HearingState, levelDbA: number, now = Date.now()): number {
  const remaining = Math.max(0, 100 - hearingToday(state, now).dosePercent);
  return (remaining / 100) * allowedMinutes(levelDbA);
}

export function hearingSummary(state: HearingState, now = Date.now()): string {
  const today = hearingToday(state, now);
  if (!today.listeningSeconds) {
    return 'Aucune écoute mesurée aujourd’hui : la dose se remplit toute seule pendant la lecture (niveau master réel, calibration réglable, pas une mesure médicale).';
  }
  const minutes = Math.round(today.listeningSeconds / 60);
  return `Aujourd’hui : ${minutes} min d’écoute mesurée, dose estimée ${Math.round(today.dosePercent)} % du critère 85 dBA/8 h`
    + (today.peakDbA !== null ? `, niveau estimé max ${Math.round(today.peakDbA)} dBA` : '')
    + '. Estimation non calibrée (dBFS + décalage réglable), pas un avis médical.';
}

export function parseHearingState(json: string | null): HearingState {
  if (!json) return emptyHearingState();
  try {
    const parsed = JSON.parse(json) as HearingState;
    if (!parsed || !Array.isArray(parsed.days)) return emptyHearingState();
    return { ...emptyHearingState(), ...parsed };
  } catch { return emptyHearingState(); }
}

export function parseHearingSettings(json: string | null): HearingSettings {
  if (!json) return { ...DEFAULT_HEARING_SETTINGS };
  try {
    const parsed = JSON.parse(json) as Partial<HearingSettings>;
    return {
      calibrationDb: Math.max(80, Math.min(115, Number(parsed.calibrationDb) || DEFAULT_HEARING_SETTINGS.calibrationDb)),
      comfortCapEnabled: !!parsed.comfortCapEnabled,
      comfortCapDbA: Math.max(70, Math.min(95, Number(parsed.comfortCapDbA) || DEFAULT_HEARING_SETTINGS.comfortCapDbA)),
      breakAfterMinutes: Math.max(15, Math.min(240, Number(parsed.breakAfterMinutes) || DEFAULT_HEARING_SETTINGS.breakAfterMinutes)),
    };
  } catch { return { ...DEFAULT_HEARING_SETTINGS }; }
}

/** Bilan 7 jours (extension : les agents/le bilan hebdo peuvent le lire). */
export function hearingWeekSummary(state: HearingState, now = Date.now()): {
  days: number; listeningMinutes: number; totalDosePercent: number; maxDayDosePercent: number; message: string;
} {
  const cutoff = dayKey(now - 6 * 24 * 3600 * 1000);
  const week = state.days.filter((d) => d.date >= cutoff);
  const listeningMinutes = Math.round(week.reduce((n, d) => n + d.listeningSeconds, 0) / 60);
  const totalDosePercent = Math.round(week.reduce((n, d) => n + d.dosePercent, 0));
  const maxDayDosePercent = Math.round(Math.max(0, ...week.map((d) => d.dosePercent)));
  return {
    days: week.length, listeningMinutes, totalDosePercent, maxDayDosePercent,
    message: week.length
      ? `7 derniers jours : ${listeningMinutes} min d’écoute mesurée sur ${week.length} jour(s), dose cumulée estimée ${totalDosePercent} % (jour le plus chargé : ${maxDayDosePercent} %).`
      : 'Aucune écoute mesurée sur les 7 derniers jours.',
  };
}
