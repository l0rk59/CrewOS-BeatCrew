// Signature sonore personnelle (point 2, validé Lorenzo 2026-12-17).
//
// Un profil dosable (quantité globale + 5 dimensions) que les agents
// appliquent partout — génération, retouche, remix — AVANT le mix
// mesuré et le mastering, pour que le projet livré soit exactement
// celui mesuré. Verrou = profil figé (ni les agents ni la dérivation
// automatique ne le modifient) et application obligatoire ; les
// verrous manuels par piste de Lorenzo restent prioritaires sur les
// paramètres qu'ils protègent. Application idempotente : les deltas
// posés sont mémorisés dans le projet et défaits avant réapplication,
// donc appliquer deux fois ne double jamais l'effet.

import type { ChannelSettings, FxReturns, MasterSettings, Project } from '../core/types';
import { clamp } from '../core/theory';

export interface SignatureProfile {
  enabled: boolean;
  /** profil figé + application obligatoire par les agents */
  locked: boolean;
  /** dosage global 0..1 */
  amount: number;
  /** -1 froid/sec .. +1 chaud (graves, saturation douce) */
  warmth: number;
  /** -1 mat .. +1 brillant (aigus, présence) */
  brightness: number;
  /** -1 sec/proche .. +1 spatial (reverb/delay, taille) */
  space: number;
  /** -1 doux .. +1 punchy (transitoires, drive, glue) */
  punch: number;
  /** -1 centré .. +1 large (largeur master + pistes mélodiques) */
  width: number;
}

export const NEUTRAL_SIGNATURE: SignatureProfile = {
  enabled: false, locked: false, amount: 0.6,
  warmth: 0, brightness: 0, space: 0, punch: 0, width: 0,
};

const dim = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, -1, 1) * 100) / 100 : 0;

/** Frontière de confiance : profil relu du stockage ou importé. */
export function normalizeSignature(raw: unknown): SignatureProfile | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const locked = r.locked === true;
  return {
    // verrouillé = activé d'office, sinon le verrou ne protégerait rien
    enabled: locked || r.enabled === true,
    locked,
    amount: typeof r.amount === 'number' && Number.isFinite(r.amount)
      ? Math.round(clamp(r.amount, 0, 1) * 100) / 100 : 0.6,
    warmth: dim(r.warmth), brightness: dim(r.brightness), space: dim(r.space),
    punch: dim(r.punch), width: dim(r.width),
  };
}

export function signatureHash(p: SignatureProfile): string {
  return [p.enabled, p.amount, p.warmth, p.brightness, p.space, p.punch, p.width].join('|');
}

const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Dérive un profil depuis un morceau que Lorenzo aime : mesures du
 * projet réel (master, envois, drive), bornées, jamais inventées.
 * Le profil dérivé n'est pas verrouillé : il le dose et le verrouille.
 */
export function deriveSignature(project: Project): SignatureProfile {
  const melodic = project.tracks.filter((t) => ['melody', 'chords', 'counter', 'pad', 'arp', 'chops'].includes(t.role));
  const drums = project.tracks.filter((t) => t.kind === 'drum');
  const m = project.master;
  return {
    enabled: true,
    locked: false,
    amount: 0.6,
    warmth: dim(clamp((m.eqLow + (m.eqLowMid ?? 0)) / 6 + m.saturation * 0.7 - 0.15, -1, 1)),
    brightness: dim(clamp((m.eqHigh + (m.eqPresence ?? 0)) / 6, -1, 1)),
    space: dim(clamp((mean(melodic.map((t) => t.mixer.reverb)) - 0.22) * 2.4
      + (mean(melodic.map((t) => t.mixer.delay)) - 0.12) * 1.2, -1, 1)),
    punch: dim(clamp(mean(drums.map((t) => t.mixer.drive)) * 1.1 + m.glue * 0.55 - 0.25, -1, 1)),
    width: dim(clamp((m.width - 1) * 1.4, -1, 1)),
  };
}

export interface SignatureApplied {
  profileHash: string;
  master: Partial<Record<keyof MasterSettings, number>>;
  fx: Partial<Record<keyof FxReturns, number>>;
  tracks: Record<string, Partial<Record<keyof ChannelSettings, number>>>;
}

export interface SignatureResult {
  project: Project;
  /** nombre de paramètres réellement bougés (0 = rien à appliquer) */
  changed: number;
  /** paramètres épargnés par les verrous manuels de Lorenzo */
  sparedByLocks: number;
  lines: string[];
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * Applique le profil au projet. Deltas bornés et dosés par `amount` ;
 * paramètres verrouillés à la main épargnés et comptés. Réapplication
 * idempotente via crew.signatureApplied (deltas défaits d'abord).
 */
export function applySignature(project: Project, profile: SignatureProfile | undefined): SignatureResult {
  const previous = project.crew?.signatureApplied;
  // Défaire l'application précédente avant tout : jamais d'empilement.
  let base = project;
  if (previous) {
    base = {
      ...project,
      master: subtract(project.master, previous.master),
      fx: subtract(project.fx, previous.fx),
      tracks: project.tracks.map((t) => previous.tracks[t.id]
        ? { ...t, mixer: subtract(t.mixer, previous.tracks[t.id]) } : t),
      crew: project.crew ? { ...project.crew, signatureApplied: undefined } : project.crew,
    };
  }
  if (!profile?.enabled || profile.amount <= 0) {
    return { project: base, changed: 0, sparedByLocks: 0, lines: previous ? ['Signature retirée : deltas précédents défaits.'] : [] };
  }
  const a = profile.amount;
  const applied: SignatureApplied = { profileHash: signatureHash(profile), master: {}, fx: {}, tracks: {} };
  let changed = 0;
  let spared = 0;

  const master = { ...base.master };
  const masterDelta = (key: 'eqLow' | 'eqLowMid' | 'eqPresence' | 'eqHigh' | 'saturation' | 'glue' | 'width', delta: number, lo: number, hi: number) => {
    const before = (master[key] ?? 0) as number;
    const after = round3(clamp(before + delta, lo, hi));
    if (after !== before) { (master as unknown as Record<string, number>)[key] = after; applied.master[key] = round3(after - before); changed++; }
  };
  masterDelta('eqLow', profile.warmth * 1.6 * a, -6, 6);
  masterDelta('eqLowMid', profile.warmth * 0.9 * a, -6, 6);
  masterDelta('saturation', Math.max(0, profile.warmth) * 0.16 * a, 0, 1);
  masterDelta('eqHigh', profile.brightness * 1.7 * a, -6, 6);
  masterDelta('eqPresence', profile.brightness * 0.8 * a, -6, 6);
  masterDelta('glue', profile.punch * 0.14 * a, 0, 1);
  masterDelta('width', profile.width * 0.35 * a, 0.2, 2);

  const fx = { ...base.fx };
  const fxDelta = (key: 'reverbSize' | 'reverbTone' | 'delayFeedback', delta: number, lo: number, hi: number) => {
    const before = fx[key];
    const after = round3(clamp(before + delta, lo, hi));
    if (after !== before) { fx[key] = after; applied.fx[key] = round3(after - before); changed++; }
  };
  fxDelta('reverbSize', profile.space * 0.9 * a, 0.4, 6);
  fxDelta('reverbTone', profile.brightness * 0.12 * a, 0, 1);
  fxDelta('delayFeedback', profile.space * 0.1 * a, 0, 0.85);

  const tracks = base.tracks.map((t) => {
    const locks = new Set(t.mixer.lockedFxParams ?? []);
    const mixer = { ...t.mixer };
    const deltas: Partial<Record<keyof ChannelSettings, number>> = {};
    const trackDelta = (key: 'eqLow' | 'eqHigh' | 'reverb' | 'delay' | 'drive' | 'comp' | 'width' | 'transient', delta: number, lo: number, hi: number) => {
      if (!delta) return;
      if (locks.has(key)) { spared++; return; }
      const before = (mixer[key] ?? 0) as number;
      const after = round3(clamp(before + delta, lo, hi));
      if (after !== before) {
        (mixer as unknown as Record<string, number>)[key] = after;
        deltas[key] = round3(after - before);
        changed++;
      }
    };
    const melodic = ['melody', 'chords', 'counter', 'pad', 'arp', 'chops'].includes(t.role);
    const drumOrBass = t.kind === 'drum' || t.role === 'bass';
    trackDelta('eqLow', profile.warmth * (drumOrBass ? 0.9 : 0.4) * a, -12, 12);
    trackDelta('eqHigh', profile.brightness * (melodic ? 0.9 : 0.4) * a, -12, 12);
    if (melodic) {
      trackDelta('reverb', profile.space * 0.14 * a, 0, 1);
      trackDelta('delay', profile.space * 0.08 * a, 0, 1);
      trackDelta('width', profile.width * 0.22 * a, 0, 1);
    }
    if (drumOrBass) {
      trackDelta('drive', profile.punch * 0.12 * a, 0, 1);
      trackDelta('transient', profile.punch * 0.25 * a, -1, 1);
      trackDelta('comp', profile.punch * 0.1 * a, 0, 1);
    }
    if (Object.keys(deltas).length) applied.tracks[t.id] = deltas;
    return { ...t, mixer };
  });

  const dims = [
    ['chaleur', profile.warmth], ['brillance', profile.brightness], ['espace', profile.space],
    ['punch', profile.punch], ['largeur', profile.width],
  ].filter(([, v]) => Math.abs(v as number) > 0.05)
    .map(([label, v]) => `${label} ${(v as number) > 0 ? '+' : ''}${Math.round((v as number) * 100)} %`);
  return {
    project: {
      ...base, master, fx, tracks,
      crew: base.crew ? { ...base.crew, signatureApplied: applied } : base.crew,
    },
    changed,
    sparedByLocks: spared,
    lines: changed
      ? [`Signature personnelle appliquée (${Math.round(a * 100)} %${dims.length ? ` : ${dims.join(', ')}` : ''}) : ${changed} paramètre(s) bougé(s) avant le mix mesuré${spared ? `, ${spared} épargné(s) par tes verrous manuels` : ''}.`]
      : ['Signature active mais neutre : aucun paramètre bougé.'],
  };
}

function subtract<T extends object>(obj: T, deltas: Partial<Record<string, number>>): T {
  const out = { ...obj } as Record<string, unknown>;
  for (const [key, delta] of Object.entries(deltas)) {
    if (typeof delta === 'number' && typeof out[key] === 'number') {
      out[key] = round3((out[key] as number) - delta);
    }
  }
  return out as T;
}

/** Résumé FR du profil pour l'écran et les journaux agents. */
export function describeSignature(p: SignatureProfile | undefined): string {
  if (!p?.enabled) return 'Signature inactive : les agents mixent sans profil personnel.';
  const dims = [
    ['chaleur', p.warmth], ['brillance', p.brightness], ['espace', p.space],
    ['punch', p.punch], ['largeur', p.width],
  ].filter(([, v]) => Math.abs(v as number) > 0.05)
    .map(([label, v]) => `${label} ${(v as number) > 0 ? '+' : ''}${Math.round((v as number) * 100)} %`);
  return `Signature ${p.locked ? 'verrouillée' : 'active'} à ${Math.round(p.amount * 100)} %${dims.length ? ` (${dims.join(', ')})` : ' (neutre)'} : appliquée par les agents à chaque génération, retouche et remix, avant le mix mesuré.`;
}

/**
 * Extension récursive point 1 → point 2 : la version gagnante d'un duel
 * aveugle nourrit la signature. Profil absent/inactif : dérivé du
 * gagnant à dosage modeste (0,4). Profil actif non verrouillé : tiré
 * de 25 % vers le gagnant. Verrouillé : jamais touché (null).
 */
export function signatureFromBlindWin(
  current: SignatureProfile | undefined,
  winner: Project,
): SignatureProfile | null {
  if (current?.locked) return null;
  const derived = deriveSignature(winner);
  if (!current?.enabled) return { ...derived, amount: 0.4 };
  const pull = (a: number, b: number) => dim(a + (b - a) * 0.25);
  return {
    ...current,
    warmth: pull(current.warmth, derived.warmth),
    brightness: pull(current.brightness, derived.brightness),
    space: pull(current.space, derived.space),
    punch: pull(current.punch, derived.punch),
    width: pull(current.width, derived.width),
  };
}
