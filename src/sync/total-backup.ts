// Sécurité totale (point 8) — UN fichier chiffré pour tout :
// historique DAG complet des projets BeatCrew + samples (bundle de
// synchro vague 2, réutilisé tel quel) ET workspace CrewOS complet
// avec audio (backup complet existant). Avant : le workspace pouvait
// être chiffré (BackupMesh) mais l'historique BeatCrew ne partait
// qu'en clair dans le bundle de synchro.
//
// Chiffrement : AES-256-GCM, clé PBKDF2-HMAC-SHA-256 600 000
// itérations (crewos/core/phase, même enveloppe que BackupMesh).
// La passphrase n'est jamais stockée : perdue = fichier irrécupérable,
// et l'UI le dit avant l'export. Restauration : tout est déchiffré et
// validé (hashes + bundle) AVANT la moindre écriture ; l'historique
// se restaure par fusion (union DAG, rien perdu, conflits conservés),
// le workspace par la restauration existante (snapshot préalable).

import { decryptText, encryptText } from '../crewos/core/phase';
import { parseSyncBundle, sha256Hex } from './engine';

export const TOTAL_BACKUP_FORMAT = 'crewos-total-backup';
export const TOTAL_BACKUP_MAX_CHARS = 384 * 1024 * 1024;

export interface TotalBackupManifest {
  versions: number;
  projects: number;
  samples: number;
  workspaceIncluded: boolean;
  syncSha256: string;
  workspaceSha256: string | null;
}

export interface TotalBackup {
  format: typeof TOTAL_BACKUP_FORMAT;
  version: 1;
  createdAt: number;
  deviceId: string;
  /** bundle de synchro DAG (historique projets + samples), format crewos-sync */
  syncBundle: string;
  /** backup complet workspace CrewOS + audio, ou null si absent à l'export */
  workspaceBackup: string | null;
  manifest: TotalBackupManifest;
}

export function totalBackupSummary(backup: TotalBackup): string {
  const m = backup.manifest;
  return `${m.projects} projet(s), ${m.versions} version(s) d’historique, ${m.samples} sample(s)`
    + (m.workspaceIncluded ? ', workspace CrewOS + audio inclus' : ', SANS workspace CrewOS')
    + ` — créé le ${new Date(backup.createdAt).toLocaleString('fr-FR')} sur ${backup.deviceId}.`;
}

/** Assemble et valide la sauvegarde totale (avant chiffrement). */
export function buildTotalBackup(opts: {
  syncBundle: string;
  workspaceBackup: string | null;
  deviceId: string;
  now?: number;
}): TotalBackup {
  const parsed = parseSyncBundle(opts.syncBundle);
  if (!parsed.ok) {
    throw new Error(`Sauvegarde totale refusée : historique illisible (${parsed.error})`);
  }
  const projects = new Set<string>();
  const samples = new Set<string>();
  for (const v of parsed.versions) {
    if (v.kind === 'sample') samples.add(v.entityId);
    else projects.add(v.entityId);
  }
  return {
    format: TOTAL_BACKUP_FORMAT,
    version: 1,
    createdAt: opts.now ?? Date.now(),
    deviceId: opts.deviceId,
    syncBundle: opts.syncBundle,
    workspaceBackup: opts.workspaceBackup,
    manifest: {
      versions: parsed.versions.length,
      projects: projects.size,
      samples: samples.size,
      workspaceIncluded: opts.workspaceBackup !== null,
      syncSha256: sha256Hex(opts.syncBundle),
      workspaceSha256: opts.workspaceBackup ? sha256Hex(opts.workspaceBackup) : null,
    },
  };
}

export async function encryptTotalBackup(
  backup: TotalBackup, passphrase: string,
): Promise<string> {
  return encryptText(JSON.stringify(backup), passphrase);
}

export type TotalBackupParse =
  | { ok: true; backup: TotalBackup; summary: string }
  | { ok: false; error: string };

/**
 * Déchiffre et valide TOUT sans rien écrire : enveloppe, format,
 * hashes du manifeste, intégrité du bundle DAG. Le workspace est
 * validé par l'appelant (parseFullBackup) avant restauration.
 */
export async function decryptTotalBackup(
  encryptedJson: string, passphrase: string,
): Promise<TotalBackupParse> {
  if (encryptedJson.length > TOTAL_BACKUP_MAX_CHARS) {
    return { ok: false, error: 'Sauvegarde totale trop volumineuse (> 384 Mo) : lecture refusée, rien n’a été modifié.' };
  }
  let plain: string;
  try {
    plain = await decryptText(encryptedJson, passphrase);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Déchiffrement impossible.' };
  }
  let doc: unknown;
  try { doc = JSON.parse(plain); } catch {
    return { ok: false, error: 'Sauvegarde déchiffrée mais illisible (JSON corrompu) : rien n’a été appliqué.' };
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    return { ok: false, error: 'Ce fichier n’est pas une sauvegarde totale CrewOS.' };
  }
  const b = doc as Partial<TotalBackup>;
  if (b.format !== TOTAL_BACKUP_FORMAT || b.version !== 1
    || typeof b.syncBundle !== 'string'
    || (b.workspaceBackup !== null && typeof b.workspaceBackup !== 'string')
    || typeof b.manifest !== 'object' || b.manifest === null) {
    return { ok: false, error: 'Format de sauvegarde totale non reconnu ou version non prise en charge : rien n’a été appliqué.' };
  }
  const backup = b as TotalBackup;
  if (sha256Hex(backup.syncBundle) !== backup.manifest.syncSha256) {
    return { ok: false, error: 'Historique altéré dans la sauvegarde (SHA-256 du manifeste) : restauration refusée, rien n’a été appliqué.' };
  }
  if (backup.workspaceBackup !== null
    && sha256Hex(backup.workspaceBackup) !== backup.manifest.workspaceSha256) {
    return { ok: false, error: 'Workspace altéré dans la sauvegarde (SHA-256 du manifeste) : restauration refusée, rien n’a été appliqué.' };
  }
  const parsed = parseSyncBundle(backup.syncBundle);
  if (!parsed.ok) {
    return { ok: false, error: `Historique de la sauvegarde invalide (${parsed.error}) Rien n’a été appliqué.` };
  }
  if (parsed.versions.length !== backup.manifest.versions) {
    return { ok: false, error: 'Manifeste incohérent avec l’historique contenu : restauration refusée, rien n’a été appliqué.' };
  }
  return { ok: true, backup, summary: totalBackupSummary(backup) };
}
