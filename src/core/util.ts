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
  s.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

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

/** Nombre en décimale FR (« 1,5 »), jamais NaN/Infinity affiché. */
export const frNum = (v: number, decimals = 1): string =>
  (Number.isFinite(v) ? v : 0).toFixed(decimals).replace('.', ',');

/**
 * Erreur dite en français (lot fiab4) : les messages navigateur/
 * WebView (« Failed to fetch dynamically imported module… »,
 * QuotaExceededError, NotAllowedError…) arrivaient tels quels dans
 * les toasts et écrans d'erreur. Les messages déjà français (nos
 * erreurs métier) passent inchangés ; les familles connues sont
 * traduites avec la conduite à tenir, le reste est encadré en
 * français sans inventer de cause.
 */
export function errorFr(e: unknown): string {
  const raw = e instanceof Error ? e.message
    : typeof e === 'string' ? e : '';
  const msg = raw.trim();
  if (!msg) return 'erreur inconnue';
  // Code HTTP seul (« HTTP 404 » des packs) : traduit, code gardé —
  // il sert au diagnostic et aux classifications de reprise.
  const http = msg.match(/^HTTP (\d{3})$/i);
  if (http) return `source refusée ou injoignable (HTTP ${http[1]}) : réessaie plus tard`;
  const known: Array<[RegExp, string]> = [
    // Exception brute du moteur (« fetch is not defined » affiché tel
    // quel dans la bannière packs, audit vécu) : jamais montrée.
    [/is not defined|is not a function|not a constructor|cannot read propert|cannot set propert|undefined is not|null is not|typeerror|referenceerror|syntaxerror|rangeerror/i,
      'erreur technique de l’app : réessaie dans un instant, tes projets sont intacts'],
    [/dynamically imported module|chunk|loading (css|module)|import\(\)/i,
      'module non chargé : réessaie, tes projets sont intacts'],
    [/quota|storage.*(full|exceeded)|exceeded.*quota/i,
      'stockage local plein : libère de l’espace puis réessaie'],
    [/notallowed|permission denied|denied permission|user denied/i,
      'permission refusée : autorise-la dans les réglages système'],
    [/abort/i, 'opération annulée'],
    // Micro (audit inf13 : « Requested device not found » /
    // « Could not start audio source » affichés bruts en anglais).
    [/requested device|device not found|no (audio )?(input|microphone)|microphone.*(not|unavailable)|could not start audio|notreadable|overconstrained/i,
      'micro introuvable ou déjà utilisé : branche un micro, ferme l’app qui l’utilise, puis réessaie'],
    [/notfound|not found|no such file/i, 'élément introuvable'],
    [/decode|encodingerror|unable to decode|invalid.*audio/i,
      'audio illisible par l’appareil'],
    [/failed to fetch|networkerror|load failed|network request failed/i,
      'réseau injoignable : vérifie la connexion'],
    [/securityerror|insecure|not secure/i,
      'bloqué par la sécurité du navigateur'],
    [/invalidstate|invalid state/i,
      'état incompatible : réessaie dans un instant'],
  ];
  for (const [re, fr] of known) {
    if (!re.test(msg)) continue;
    // « Lecture impossible : Failed to fetch… » : garder le préfixe
    // français de l'appelant, traduire seulement la cause technique.
    const cut = msg.indexOf(' : ');
    const head = cut > 0 ? msg.slice(0, cut) : '';
    return head && /[àâäéèêëîïôöùûüç]|(\b(le|la|les|des|ton|tes|pas|pour|avec|dans|impossible)\b)/i.test(head)
      ? `${head} : ${fr}` : fr;
  }
  // Déjà français (accents ou mots-outils) : inchangé, c'est notre texte.
  if (/[àâäéèêëîïôöùûüç]|(\b(le|la|les|des|ton|tes|pas|pour|avec|dans|impossible|réessaie)\b)/i.test(msg)) {
    return msg;
  }
  // Inconnu et pas français : message FR générique, l'exception brute
  // ne s'affiche jamais (audit vécu : « fetch is not defined » en UI).
  return 'erreur technique : réessaie dans un instant, tes projets sont intacts';
}

/**
 * Échéance sur une promesse qui peut pendre sans jamais rejeter
 * (IndexedDB bloqué par un autre onglet, decodeAudioData muet,
 * lecture OPFS figée — lot pcfix : « Lecture des projets locaux… »
 * et Salamander à 100 % pour toujours). Rejette avec `message`
 * après `ms` ; la promesse d'origine continue en arrière-plan, son
 * résultat tardif est ignoré par l'appelant.
 */
export function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); },
    );
  });
}
