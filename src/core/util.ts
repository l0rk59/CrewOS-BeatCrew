// Petits helpers partagés par tout l'écosystème (BeatCrew, CrewOS,
// intégrations) : une seule implémentation chacun, au lieu des copies
// locales qui avaient divergé en silence. Sémantiques reprises telles
// quelles des copies d'origine.

/** Borne x à [lo, hi] (0..1 par défaut). Le clamp unique du code. */
export const clamp = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));

export const clamp01 = (x: number): number => clamp(x);

/** Objet « record » non tableau (frontières d'import/synchro). */
export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Minuscules sans accents, pour la recherche locale. */
export const foldText = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Hash déterministe FNV-1a 32 bits non signé (graines filles reproductibles).
 *  `hash32(x) | 0` redonne la valeur signée des anciennes copies locales. */
export function hash32(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function hash01(key: string): number {
  return (hash32(key) % 10000) / 10000;
}

/** Nom de fichier sûr : caractères interdits retirés, 60 caractères max. */
export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'beat';
}

/** Texte borné, caractères de contrôle neutralisés (frontières réseau). */
export const cleanControlText = (v: unknown, max: number, fallback = ''): string =>
  typeof v === 'string'
    ? [...v].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, max) || fallback
    : fallback;

/** Clés qui ne doivent jamais transiter dans un payload partagé. */
export const SECRET_KEY_RE = /(api[-_]?key|secret|token(?!s)|password|credential|authorization|private[-_]?key)/i;

const DROPPED_KEYS = ['__proto__', 'constructor', 'prototype', 'lyrics', 'paroles'];

/**
 * Assainit un payload avant partage (LAN, mesh) : secrets et paroles
 * retirés à toute profondeur, chaînes/tableaux/entrées bornés,
 * non-finis et types non JSON abandonnés. Les plafonds diffèrent par
 * transport (LAN plus large que mesh), la discipline est la même.
 */
export function sanitizePayload(
  value: unknown,
  caps: { array: number; entries: number },
  depth = 0,
): unknown {
  if (depth > 6) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value as number) ? value : undefined;
  }
  if (typeof value === 'string') return value.slice(0, 4000);
  if (Array.isArray(value)) {
    return value.slice(0, caps.array).map((v) => sanitizePayload(v, caps, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, caps.entries)) {
      if (SECRET_KEY_RE.test(key) || DROPPED_KEYS.includes(key.toLowerCase())) continue;
      const cleaned = sanitizePayload(v, caps, depth + 1);
      if (cleaned !== undefined) out[key.slice(0, 64)] = cleaned;
    }
    return out;
  }
  return undefined;
}

/** localStorage si accessible (jamais d'exception en navigation privée). */
export function defaultLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Arrondi à 2 décimales (scores et rapports affichés). */
export const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Arrondi à 3 décimales (pas, vélocités, scores fins). */
export const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Valeur finie ou repli (jamais de NaN/Infinity propagé). */
export const finiteOr = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Percentile d'un tableau déjà trié croissant (0 si vide). */
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)]!;
}
