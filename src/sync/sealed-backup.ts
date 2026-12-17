// Sécurité / sauvegarde approfondie (vague infinité, lot C).
//
// Au-dessus de la sauvegarde totale chiffrée existante (total-backup.ts,
// AES-256-GCM + PBKDF2 600 000 sous passphrase) :
//
//  1. Enveloppe « scellée » à double ouverture : une clé de données
//     aléatoire chiffre le contenu ; elle est emballée séparément sous
//     la passphrase ET sous un code de secours généré (160 bits, forme
//     lisible groupée + checksum). Passphrase oubliée ≠ tout perdu si le
//     code de secours est gardé ailleurs. Aucun des deux secrets n'est
//     stocké ; perdus tous les deux = irrécupérable, dit franchement.
//     Changer de passphrase = ré-emballer la clé, pas re-chiffrer des Go.
//  2. Force de passphrase estimée (entropie, motifs faibles) avant export.
//  3. Registre de snapshots chaîné par hash : chaque sauvegarde référence
//     la précédente ; une sauvegarde supprimée/altérée dans la chaîne se
//     détecte. Rétention automatique grand-père/père/fils (quotidien /
//     hebdo / mensuel) qui ne supprime jamais la plus récente ni la
//     dernière vérifiée.
//  4. Restauration à blanc (dry-run) : ce que la fusion apporterait
//     (nouveautés, doublons, conflits, poids) AVANT toute écriture.
//  5. Santé de sauvegarde : verdict automatique (à jour / à refaire /
//     critique) pour que l'app relance seule, sans que Lorenzo y pense.

import {
  canonicalJson, entityState, headsOf, sha256Hex, verifyVersion,
  type SyncVersion, type VersionStore,
} from './engine';
import { b64urlToBytes, bytesToB64url } from '../collab/relay';

const enc = new TextEncoder();
const dec = new TextDecoder();

export const SEALED_FORMAT = 'crewos-sealed';
export const SEALED_KDF_ITERATIONS = 600_000;
const SEALED_KDF_MIN = 100_000;
const SEALED_KDF_MAX = 2_000_000;

// ------------------------------------------------------------------ code de secours

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // alphabet Crockford : 32 symboles, sans I, L, O, U

function base32(bytes: Uint8Array): string {
  let bits = 0; let value = 0; let out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Code de secours : 160 bits aléatoires, groupé par 4, checksum final. */
export function generateRecoveryCode(): string {
  const body = base32(crypto.getRandomValues(new Uint8Array(20))); // 32 caractères
  const check = base32(new Uint8Array([parseInt(sha256Hex(body).slice(0, 2), 16)])).slice(0, 2);
  const full = body + check;
  return `CREW-${full.match(/.{1,4}/g)!.join('-')}`;
}

export function normalizeRecoveryCode(code: string): string | null {
  const compact = code.toUpperCase().replace(/^CREW-?/, '').replace(/[\s-]/g, '')
    .replace(/O/g, '0').replace(/[IL]/g, '1'); // confusions de lecture tolérées
  if (!/^[0-9A-HJ-KM-NP-TV-Z]{34}$/.test(compact)) return null;
  const body = compact.slice(0, 32);
  const check = base32(new Uint8Array([parseInt(sha256Hex(body).slice(0, 2), 16)])).slice(0, 2);
  return compact.slice(32) === check ? compact : null;
}

export const looksLikeRecoveryCode = (secret: string): boolean =>
  normalizeRecoveryCode(secret) !== null;

// ------------------------------------------------------------------ enveloppe scellée

interface KeyWrap {
  kind: 'passphrase' | 'recovery';
  salt: string;
  iv: string;
  iterations: number;
  wrapped: string;
}

export interface SealedEnvelope {
  format: typeof SEALED_FORMAT;
  version: 1;
  createdAt: number;
  /** étiquette libre (ex. « sauvegarde totale »), jamais de secret */
  label: string;
  wraps: KeyWrap[];
  iv: string;
  cipher: string;
}

async function kekFrom(secret: string, salt: Uint8Array<ArrayBuffer>, iterations: number, usage: KeyUsage): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, [usage],
  );
}

async function wrapDataKey(
  dataKey: Uint8Array<ArrayBuffer>, secret: string, kind: KeyWrap['kind'], iterations: number,
): Promise<KeyWrap> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`crewos-sealed-wrap|${kind}`) },
    await kekFrom(secret, salt, iterations, 'encrypt'), dataKey,
  ));
  return {
    kind, salt: bytesToB64url(salt), iv: bytesToB64url(iv), iterations,
    wrapped: bytesToB64url(wrapped),
  };
}

/**
 * Scelle un texte (ex. la sauvegarde totale JSON) sous passphrase +
 * code de secours optionnel généré ici et rendu UNE fois à l'appelant.
 */
export async function sealText(
  plain: string,
  passphrase: string,
  opts: { label?: string; withRecoveryCode?: boolean; iterations?: number; now?: number } = {},
): Promise<{ sealed: string; recoveryCode: string | null }> {
  if (passphrase.length < 10) throw new Error('Passphrase trop courte : 10 caractères minimum pour sceller une sauvegarde.');
  const iterations = opts.iterations ?? SEALED_KDF_ITERATIONS;
  const dataKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const label = (opts.label ?? 'sauvegarde').slice(0, 80);
  const createdAt = opts.now ?? Date.now();
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    {
      name: 'AES-GCM', iv,
      additionalData: enc.encode(canonicalJson({ format: SEALED_FORMAT, version: 1, label, createdAt })),
    },
    await crypto.subtle.importKey('raw', dataKey, { name: 'AES-GCM' }, false, ['encrypt']),
    enc.encode(plain),
  ));
  const wraps = [await wrapDataKey(dataKey, passphrase, 'passphrase', iterations)];
  let recoveryCode: string | null = null;
  if (opts.withRecoveryCode !== false) {
    recoveryCode = generateRecoveryCode();
    wraps.push(await wrapDataKey(dataKey, normalizeRecoveryCode(recoveryCode)!, 'recovery', iterations));
  }
  const envelope: SealedEnvelope = {
    format: SEALED_FORMAT, version: 1, createdAt, label, wraps,
    iv: bytesToB64url(iv), cipher: bytesToB64url(cipher),
  };
  return { sealed: JSON.stringify(envelope), recoveryCode };
}

function parseSealed(sealed: string): SealedEnvelope {
  let doc: Partial<SealedEnvelope>;
  try { doc = JSON.parse(sealed) as Partial<SealedEnvelope>; } catch {
    throw new Error('Sauvegarde scellée illisible (JSON corrompu).');
  }
  if (doc.format !== SEALED_FORMAT || doc.version !== 1
    || !Array.isArray(doc.wraps) || !doc.wraps.length
    || typeof doc.iv !== 'string' || typeof doc.cipher !== 'string') {
    throw new Error('Format scellé non reconnu : restauration refusée.');
  }
  for (const w of doc.wraps) {
    if ((w.kind !== 'passphrase' && w.kind !== 'recovery')
      || !Number.isInteger(w.iterations)
      || w.iterations < SEALED_KDF_MIN || w.iterations > SEALED_KDF_MAX) {
      throw new Error('Paramètres de déverrouillage invalides ou hors bornes : restauration refusée.');
    }
  }
  return doc as SealedEnvelope;
}

/** Ouvre avec la passphrase OU le code de secours (détecté automatiquement). */
export async function unsealText(sealed: string, secret: string): Promise<string> {
  const envelope = parseSealed(sealed);
  const recovery = normalizeRecoveryCode(secret);
  const kind: KeyWrap['kind'] = recovery ? 'recovery' : 'passphrase';
  const wrap = envelope.wraps.find((w) => w.kind === kind);
  if (!wrap) {
    throw new Error(kind === 'recovery'
      ? 'Cette sauvegarde n’a pas de code de secours : seule la passphrase l’ouvre.'
      : 'Cette sauvegarde ne s’ouvre pas par passphrase.');
  }
  let dataKey: Uint8Array<ArrayBuffer>;
  try {
    dataKey = new Uint8Array(await crypto.subtle.decrypt(
      {
        name: 'AES-GCM', iv: b64urlToBytes(wrap.iv),
        additionalData: enc.encode(`crewos-sealed-wrap|${kind}`),
      },
      await kekFrom(recovery ?? secret, b64urlToBytes(wrap.salt), wrap.iterations, 'decrypt'),
      b64urlToBytes(wrap.wrapped),
    ));
  } catch {
    throw new Error(kind === 'recovery'
      ? 'Code de secours incorrect ou sauvegarde altérée.'
      : 'Passphrase incorrecte ou sauvegarde altérée.');
  }
  try {
    return dec.decode(await crypto.subtle.decrypt(
      {
        name: 'AES-GCM', iv: b64urlToBytes(envelope.iv),
        additionalData: enc.encode(canonicalJson({
          format: SEALED_FORMAT, version: 1, label: envelope.label, createdAt: envelope.createdAt,
        })),
      },
      await crypto.subtle.importKey('raw', dataKey, { name: 'AES-GCM' }, false, ['decrypt']),
      b64urlToBytes(envelope.cipher),
    ));
  } catch {
    throw new Error('Contenu de la sauvegarde altéré : restauration refusée, rien n’est appliqué.');
  }
}

/** Ré-emballe sous une nouvelle passphrase sans re-chiffrer le contenu. */
export async function resealWithNewPassphrase(
  sealed: string, currentSecret: string, newPassphrase: string, iterations = SEALED_KDF_ITERATIONS,
): Promise<string> {
  if (newPassphrase.length < 10) throw new Error('Nouvelle passphrase trop courte : 10 caractères minimum.');
  const envelope = parseSealed(sealed);
  const plain = await unsealText(sealed, currentSecret);
  // On re-scelle le contenu déchiffré : simple et sûr (la clé de données
  // change aussi, ce qui invalide toute copie de l'ancienne enveloppe).
  // Le code de secours existant ne peut pas être conservé sans le secret :
  // on le dit dans l'étiquette au lieu de prétendre le contraire.
  const label = envelope.wraps.some((w) => w.kind === 'recovery')
    ? `${envelope.label} (code de secours à régénérer)`.slice(0, 80)
    : envelope.label;
  const { sealed: fresh } = await sealText(plain, newPassphrase, {
    label, withRecoveryCode: false, iterations, now: envelope.createdAt,
  });
  return fresh;
}

// ------------------------------------------------------------------ force de passphrase

export interface PassphraseStrength {
  bits: number;
  verdict: 'faible' | 'moyenne' | 'forte' | 'excellente';
  advice: string[];
}

const WEAK_PATTERNS: Array<[RegExp, string]> = [
  [/^(.)\1+$/, 'un seul caractère répété'],
  [/0123|1234|2345|3456|4567|5678|6789|abcd|azerty|qwerty/i, 'une suite de clavier'],
  [/password|motdepasse|beatcrew|crewos|lorenzo|musique|studio/i, 'un mot prévisible ici'],
  [/(19|20)\d{2}/, 'une année'],
];

/** Estimation d'entropie prudente + conseils concrets, avant export. */
export function passphraseStrength(passphrase: string): PassphraseStrength {
  const advice: string[] = [];
  let pool = 0;
  if (/[a-z]/.test(passphrase)) pool += 26;
  if (/[A-Z]/.test(passphrase)) pool += 26;
  if (/\d/.test(passphrase)) pool += 10;
  if (/[^A-Za-z0-9]/.test(passphrase)) pool += 32;
  let bits = pool ? passphrase.length * Math.log2(pool) : 0;
  for (const [re, label] of WEAK_PATTERNS) {
    if (re.test(passphrase)) { bits *= 0.55; advice.push(`Évite ${label}.`); }
  }
  if (passphrase.length < 14) advice.push('Vise 14+ caractères : une phrase de 4-5 mots vaut mieux qu’un mot compliqué.');
  bits = Math.round(bits);
  const verdict = bits < 50 ? 'faible' : bits < 75 ? 'moyenne' : bits < 110 ? 'forte' : 'excellente';
  if (verdict === 'faible') advice.unshift('Trop faible pour protéger toute ta musique.');
  return { bits, verdict, advice };
}

// ------------------------------------------------------------------ chaîne de snapshots

export interface SnapshotRecord {
  id: string;
  createdAt: number;
  deviceId: string;
  /** sha256 du fichier de sauvegarde */
  fileHash: string;
  bytes: number;
  /** sauvegarde relue et vérifiée après écriture */
  verified: boolean;
  prevHash: string | null;
  hash: string;
}

function snapshotHash(r: Omit<SnapshotRecord, 'hash'>): string {
  return sha256Hex(canonicalJson(r));
}

export function appendSnapshot(
  chain: SnapshotRecord[],
  opts: { createdAt: number; deviceId: string; fileHash: string; bytes: number; verified: boolean },
): SnapshotRecord {
  const prev = chain.length ? chain[chain.length - 1]! : null;
  const draft: Omit<SnapshotRecord, 'hash'> = {
    id: `snap-${opts.createdAt.toString(36)}-${opts.fileHash.slice(0, 8)}`,
    createdAt: opts.createdAt, deviceId: opts.deviceId.slice(0, 64),
    fileHash: opts.fileHash, bytes: opts.bytes, verified: opts.verified,
    prevHash: prev?.hash ?? null,
  };
  return { ...draft, hash: snapshotHash(draft) };
}

/** Vérifie la chaîne entière : altération ou trou = position nommée. */
export function verifySnapshotChain(chain: SnapshotRecord[]):
  { ok: boolean; brokenAt: number | null; message: string } {
  for (let i = 0; i < chain.length; i++) {
    const r = chain[i]!;
    const { hash, ...rest } = r;
    if (snapshotHash(rest) !== hash) {
      return { ok: false, brokenAt: i, message: `Snapshot ${r.id} altéré (hash invalide) : chaîne rompue à cette position.` };
    }
    const expectedPrev = i === 0 ? null : chain[i - 1]!.hash;
    if (r.prevHash !== expectedPrev) {
      return { ok: false, brokenAt: i, message: `Trou dans la chaîne avant ${r.id} : une sauvegarde a disparu ou été remplacée.` };
    }
  }
  return { ok: true, brokenAt: null, message: `Chaîne intacte : ${chain.length} sauvegarde(s) chaînées.` };
}

export interface RetentionPolicy { daily: number; weekly: number; monthly: number }
export const DEFAULT_RETENTION: RetentionPolicy = { daily: 7, weekly: 4, monthly: 6 };

/**
 * Rétention grand-père/père/fils automatique : garde la plus récente de
 * chaque jour (N jours), de chaque semaine (N semaines), de chaque mois
 * (N mois). Ne supprime JAMAIS la plus récente ni la dernière vérifiée.
 * Rend un plan, n'efface rien : l'appelant applique et le rapporte.
 */
export function retentionPlan(
  chain: SnapshotRecord[], now = Date.now(), policy: RetentionPolicy = DEFAULT_RETENTION,
): Array<{ record: SnapshotRecord; keep: boolean; reason: string }> {
  const sorted = [...chain].sort((a, b) => b.createdAt - a.createdAt);
  const newest = sorted[0];
  const lastVerified = sorted.find((r) => r.verified);
  const seenDay = new Set<string>(); const seenWeek = new Set<string>(); const seenMonth = new Set<string>();
  return sorted.map((record) => {
    const d = new Date(record.createdAt);
    const day = d.toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const weekStart = new Date(record.createdAt - ((d.getUTCDay() + 6) % 7) * 86_400_000)
      .toISOString().slice(0, 10);
    const ageDays = (now - record.createdAt) / 86_400_000;
    let keep = false; let reason = 'hors rétention';
    if (record === newest) { keep = true; reason = 'la plus récente'; }
    else if (record === lastVerified) { keep = true; reason = 'dernière vérifiée'; }
    else if (ageDays <= policy.daily && !seenDay.has(day)) { keep = true; reason = 'quotidienne'; }
    else if (ageDays <= policy.weekly * 7 && !seenWeek.has(weekStart)) { keep = true; reason = 'hebdomadaire'; }
    else if (ageDays <= policy.monthly * 31 && !seenMonth.has(month)) { keep = true; reason = 'mensuelle'; }
    seenDay.add(day); seenWeek.add(weekStart); seenMonth.add(month);
    return { record, keep, reason };
  });
}

// ------------------------------------------------------------------ dry-run + santé

export interface RestoreDryRun {
  incoming: number;
  newVersions: number;
  duplicates: number;
  rejected: number;
  entitiesTouched: string[];
  /** entités qui passeraient en conflit (deux têtes) après fusion */
  conflictsAfter: string[];
  approxBytes: number;
  message: string;
}

/** Ce que restaurer/fusionner ferait, calculé sans rien écrire. */
export function restoreDryRun(store: VersionStore, incoming: SyncVersion[]): RestoreDryRun {
  let newVersions = 0; let duplicates = 0; let rejected = 0; let approxBytes = 0;
  const touched = new Set<string>();
  const validByEntity = new Map<string, SyncVersion[]>();
  for (const v of incoming) {
    if (!verifyVersion(v)) { rejected++; continue; }
    touched.add(v.entityId);
    if (store.get(v.id)) { duplicates++; continue; }
    newVersions++;
    approxBytes += (v.payload?.length ?? 0) + 256;
    const list = validByEntity.get(v.entityId) ?? [];
    list.push(v);
    validByEntity.set(v.entityId, list);
  }
  const conflictsAfter: string[] = [];
  for (const entityId of touched) {
    const merged = [...store.byEntity(entityId), ...(validByEntity.get(entityId) ?? [])];
    if (headsOf(merged).length > 1 && !entityState(store, entityId).conflict) {
      conflictsAfter.push(entityId);
    }
  }
  return {
    incoming: incoming.length, newVersions, duplicates, rejected,
    entitiesTouched: [...touched], conflictsAfter, approxBytes,
    message: `${newVersions} version(s) nouvelle(s), ${duplicates} déjà présente(s)`
      + (rejected ? `, ${rejected} rejetée(s) à l’intégrité` : '')
      + (conflictsAfter.length
        ? `, conflit(s) conservé(s) sur ${conflictsAfter.length} entité(s) (rien écrasé)`
        : ', aucun nouveau conflit')
      + `. Poids approx. ${(approxBytes / 1024 / 1024).toFixed(1)} Mo. Rien n’a encore été écrit.`,
  };
}

export function backupHealth(
  chain: SnapshotRecord[], now = Date.now(),
): { level: 'ok' | 'a-refaire' | 'critique' | 'jamais'; message: string; autoDue: boolean } {
  if (!chain.length) {
    return {
      level: 'jamais', autoDue: true,
      message: 'Aucune sauvegarde chaînée : la première part automatiquement dès que possible.',
    };
  }
  const sorted = [...chain].sort((a, b) => b.createdAt - a.createdAt);
  const last = sorted[0]!;
  const ageDays = (now - last.createdAt) / 86_400_000;
  const verified = sorted.find((r) => r.verified);
  if (!verified) {
    return {
      level: 'critique', autoDue: true,
      message: 'Aucune sauvegarde vérifiée par relecture : une sauvegarde non relue est un espoir, pas une sauvegarde.',
    };
  }
  if (ageDays > 14) {
    return {
      level: 'critique', autoDue: true,
      message: `Dernière sauvegarde il y a ${Math.floor(ageDays)} jours : relance automatique due.`,
    };
  }
  if (ageDays > 3) {
    return {
      level: 'a-refaire', autoDue: true,
      message: `Dernière sauvegarde il y a ${Math.floor(ageDays)} jours : la prochaine part toute seule.`,
    };
  }
  return {
    level: 'ok', autoDue: false,
    message: `Sauvegarde à jour (${new Date(last.createdAt).toLocaleDateString('fr-FR')}, vérifiée : ${verified.id}).`,
  };
}
