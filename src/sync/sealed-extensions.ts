// Sauvegarde scellée — extensions récursives (vague infinité, lot B).
//
// L'enveloppe scellée existait (sealed-backup.ts) sans écran. Extensions
// pures autour : inventaire d'une enveloppe SANS secret (ce qu'on peut
// dire avant de taper la passphrase), plan de rotation (quand re-sceller),
// règle des copies 3-2-1 adaptée, et exercice de restauration périodique
// (une sauvegarde jamais testée est un espoir). Récursif : chaque verdict
// produit la prochaine action automatique ou le seul geste demandé.

import { SEALED_FORMAT, type SnapshotRecord } from './sealed-backup';

export interface SealedInventory {
  ok: boolean;
  label?: string;
  createdAt?: number;
  ageDays?: number;
  hasPassphrase: boolean;
  hasRecoveryCode: boolean;
  sizeBytes: number;
  lines: string[];
  error?: string;
}

/** Lit l'en-tête d'une enveloppe scellée sans aucun secret. */
export function sealedInventory(sealed: string, now = Date.now()): SealedInventory {
  const sizeBytes = new TextEncoder().encode(sealed).length;
  let doc: { format?: unknown; version?: unknown; label?: unknown; createdAt?: unknown; wraps?: unknown };
  try { doc = JSON.parse(sealed) as typeof doc; } catch {
    return {
      ok: false, hasPassphrase: false, hasRecoveryCode: false, sizeBytes,
      lines: [], error: 'Fichier illisible : ce n’est pas une sauvegarde scellée CrewOS (JSON corrompu ou mauvais fichier).',
    };
  }
  if (doc.format !== SEALED_FORMAT || doc.version !== 1 || !Array.isArray(doc.wraps)) {
    return {
      ok: false, hasPassphrase: false, hasRecoveryCode: false, sizeBytes,
      lines: [], error: 'Format non reconnu : restauration refusée. Cherche un fichier « .scelle.json » exporté par l’app.',
    };
  }
  const kinds = doc.wraps.map((w) => (w as { kind?: unknown }).kind);
  const hasPassphrase = kinds.includes('passphrase');
  const hasRecoveryCode = kinds.includes('recovery');
  if (!hasPassphrase && !hasRecoveryCode) {
    return {
      ok: false, hasPassphrase, hasRecoveryCode, sizeBytes,
      lines: [], error: 'Enveloppe sans moyen d’ouverture reconnu (ni passphrase ni code de secours) : restauration impossible, re-scelle depuis l’appareil d’origine.',
    };
  }
  const createdAt = typeof doc.createdAt === 'number' && Number.isFinite(doc.createdAt) && doc.createdAt > 0
    ? doc.createdAt : undefined;
  const ageDays = createdAt ? Math.max(0, Math.floor((now - createdAt) / 86_400_000)) : undefined;
  const label = typeof doc.label === 'string' && doc.label.trim() ? doc.label.trim().slice(0, 120) : 'sauvegarde';
  const lines = [
    `« ${label} »${createdAt ? ` du ${new Date(createdAt).toLocaleDateString('fr-FR')}` : ''}${ageDays !== undefined ? ` (il y a ${ageDays} jour(s))` : ''}, ${(sizeBytes / 1024 / 1024).toFixed(1)} Mo.`,
    hasPassphrase && hasRecoveryCode
      ? 'Double ouverture : passphrase OU code de secours. Les deux perdus = irrécupérable.'
      : hasPassphrase
        ? 'Ouverture par passphrase seule : aucun code de secours sur cette enveloppe. Passphrase oubliée = irrécupérable.'
        : 'Ouverture par code de secours seul.',
  ];
  if (ageDays !== undefined && ageDays > 30) {
    lines.push('Sauvegarde de plus de 30 jours : les morceaux récents n’y sont pas. Re-scelle une version fraîche.');
  }
  if (createdAt !== undefined && createdAt > now + 86_400_000) {
    lines.push('Date de création dans le futur : horloge de l’appareil d’origine probablement fausse, âge non fiable.');
  }
  return { ok: true, label, createdAt, ageDays, hasPassphrase, hasRecoveryCode, sizeBytes, lines };
}

export interface RotationPlan {
  due: boolean;
  reasons: string[];
  /** seul geste demandé à Lorenzo, ou null si tout est automatique */
  gesture: string | null;
}

/**
 * Quand re-sceller : âge, passphrase changée depuis, code de secours
 * perdu/à régénérer (étiquette), ou aucune copie vérifiée récente.
 */
export function rotationPlan(input: {
  inventory: SealedInventory;
  passphraseChangedSince: boolean;
  recoveryCodeKept: boolean;
  lastVerifiedAt: number | null;
  now?: number;
}): RotationPlan {
  const now = input.now ?? Date.now();
  const reasons: string[] = [];
  if (!input.inventory.ok) reasons.push('enveloppe illisible');
  if ((input.inventory.ageDays ?? 0) > 30) reasons.push('sauvegarde de plus de 30 jours');
  if (input.passphraseChangedSince) reasons.push('passphrase changée depuis (l’ancienne ouvre encore cette copie)');
  if (input.inventory.hasRecoveryCode && !input.recoveryCodeKept) {
    reasons.push('code de secours non conservé : la double ouverture ne protège plus');
  }
  if (!input.inventory.hasRecoveryCode && input.inventory.ok) {
    reasons.push('pas de code de secours sur cette enveloppe');
  }
  if (!input.lastVerifiedAt || input.lastVerifiedAt > now + 86_400_000
    || now - input.lastVerifiedAt > 90 * 86_400_000) {
    reasons.push('aucune ouverture de test fiable depuis 90 jours');
  }
  return {
    due: reasons.length > 0,
    reasons,
    gesture: reasons.length
      ? 'Un seul geste : tape ta passphrase, l’app re-scelle et affiche un nouveau code de secours une fois.'
      : null,
  };
}

export interface CopyVerdict {
  level: 'ok' | 'fragile' | 'critique';
  lines: string[];
}

/**
 * Règle 3-2-1 adaptée à Lorenzo : 3 copies, 2 supports, 1 hors du
 * logement (ou cloud chiffré — l'enveloppe est déjà chiffrée).
 */
export function copiesVerdict(rawCopies: Array<{ where: string; medium: string; offsite: boolean }>): CopyVerdict {
  // La même copie déclarée trois fois ne fait pas une règle 3-2-1.
  const seen = new Set<string>();
  const copies = rawCopies.filter((c) => {
    const key = `${c.where.trim().toLowerCase()}|${c.medium.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const mediums = new Set(copies.map((c) => c.medium.trim().toLowerCase()));
  const offsite = copies.some((c) => c.offsite);
  const lines: string[] = [];
  if (copies.length >= 3 && mediums.size >= 2 && offsite) {
    return { level: 'ok', lines: [`${copies.length} copies sur ${mediums.size} supports, dont une hors site : règle 3-2-1 tenue.`] };
  }
  if (copies.length === 0) {
    return { level: 'critique', lines: ['Aucune copie de la sauvegarde scellée : un seul appareil perdu = tout perdu. Exporte-la et mets-la ailleurs.'] };
  }
  if (copies.length < 3) lines.push(`${copies.length}/3 copies : vise 3 (Xiaomi, PC, disque/clé ou cloud chiffré).`);
  if (mediums.size < 2) lines.push('Toutes les copies sur le même support : une panne les emporte ensemble.');
  if (!offsite) lines.push('Aucune copie hors du logement : vol/incendie emporterait tout. L’enveloppe est chiffrée, un cloud convient.');
  return { level: copies.length === 1 && !offsite ? 'critique' : 'fragile', lines };
}

/** Exercice de restauration : tester l'ouverture tous les 90 jours. */
export function restoreDrillDue(chain: SnapshotRecord[], now = Date.now()): {
  due: boolean; message: string;
} {
  const verified = [...chain].sort((a, b) => b.createdAt - a.createdAt).find((r) => r.verified);
  if (!verified) {
    return { due: true, message: 'Jamais d’ouverture de test : ouvre une copie avec ta passphrase (restauration à blanc, rien n’est écrasé) pour prouver qu’elle marche.' };
  }
  if (verified.createdAt > now + 86_400_000) {
    return { due: true, message: 'Ouverture vérifiée datée du futur (horloge fausse ?) : refais un exercice à blanc.' };
  }
  const ageDays = Math.max(0, Math.floor((now - verified.createdAt) / 86_400_000));
  return ageDays > 90
    ? { due: true, message: `Dernière ouverture vérifiée il y a ${ageDays} jours : exercice de restauration dû (à blanc, sans risque).` }
    : { due: false, message: `Ouverture vérifiée il y a ${ageDays} jour(s) : prochain exercice dans ${90 - ageDays} jour(s).` };
}
