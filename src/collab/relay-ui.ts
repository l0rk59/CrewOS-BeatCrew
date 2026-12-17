// Relais E2EE — couche UI pure (vague infinité, lot B relais).
//
// Tout ce que l'écran du relais doit décider, sans React ni réseau :
// validation de l'URL, code d'appairage/invitation (pairing), état
// honnête affiché, traduction des erreurs en français actionnable,
// vue de la file d'attente, décision de synchro automatique, présence.
//
// Honnêteté d'abord : AUCUN serveur n'est déployé. Sans URL collée par
// Lorenzo, l'état dit « non configuré », rien ne part, et le transport
// réel reste le bundle fichier. Avec une URL, l'état ne devient
// « en ligne » qu'après un vrai test de capacités réussi — jamais sur
// la seule foi d'un champ rempli.

import type { CollabRole } from './collab';
import { COLLAB_ROLES } from './collab';
import {
  b64urlToBytes, bytesToB64url, projectKeyFingerprint,
  type OutboxEntry, type PresenceEntry, type RelayCapabilities,
} from './relay';

// ------------------------------------------------------------------ config

export interface RelayConfig {
  /** URL https du relais hébergé par Lorenzo ; vide = aucun serveur */
  url: string;
  /** synchro automatique quand le relais répond (défaut : oui) */
  autoSync: boolean;
}

export const EMPTY_RELAY_CONFIG: RelayConfig = { url: '', autoSync: true };

export type RelayUrlVerdict =
  | { ok: true; normalized: string; local: boolean }
  | { ok: false; error: string };

/** Même règle que RelayClientV2, mais dite en français avant tout appel. */
export function validateRelayUrl(raw: string): RelayUrlVerdict {
  const url = raw.trim().replace(/\/+$/, '');
  if (!url) {
    return { ok: false, error: 'Aucune URL : aucun serveur de relais n’est déployé pour l’instant. Colle l’URL https de ton relais quand tu l’hébergeras (recette dans la doc), ou continue par bundle fichier.' };
  }
  let parsed: URL;
  try { parsed = new URL(url); } catch {
    return { ok: false, error: 'URL illisible : colle l’adresse complète, par exemple https://relais.ton-domaine.fr' };
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'URL refusée : retire la partie après « ? » ou « # » — colle seulement l’adresse du relais, les routes sont ajoutées par l’app.' };
  }
  if (parsed.protocol === 'http:' && !local) {
    return { ok: false, error: 'URL refusée : https obligatoire hors localhost (le jeton et les enveloppes ne doivent jamais voyager en clair).' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'URL refusée : seuls https (ou http en localhost pour tester) sont acceptés.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL refusée : ne mets pas d’identifiant/mot de passe dans l’URL, le jeton se colle dans son champ dédié.' };
  }
  return { ok: true, normalized: url, local };
}

// ------------------------------------------------------------------ pairing / invitation

export const PAIRING_PREFIX = 'crewos-relais-';
export const PAIRING_TTL_MS = 14 * 24 * 3600_000;

export interface PairingInvite {
  version: 2;
  url: string;
  projectId: string;
  projectName: string;
  role: Exclude<CollabRole, 'owner'>;
  /** jeton créé côté hébergeur (RelayCore.addToken), transmis en privé */
  token: string;
  /** clé de projet emballée sous le jeton (wrapProjectKeyForInvite) */
  wrappedKey: string;
  /** empreinte de la clé, à vérifier de vive voix après acceptation */
  fingerprint: string;
  inviterName: string;
  expiresAt: number;
}

/**
 * Code d'appairage à envoyer en privé (message chiffré, en main propre).
 * Il contient le jeton : qui le lit peut rejoindre le salon avec le rôle
 * indiqué jusqu'à expiration/révocation côté hébergeur. L'UI doit le dire.
 */
export function encodePairingInvite(invite: PairingInvite): string {
  return PAIRING_PREFIX + bytesToB64url(new TextEncoder().encode(JSON.stringify(invite)));
}

export type PairingParse =
  | { ok: true; invite: PairingInvite }
  | { ok: false; error: string };

export function parsePairingInvite(raw: string, now = Date.now()): PairingParse {
  const text = raw.trim();
  if (!text.startsWith(PAIRING_PREFIX)) {
    return { ok: false, error: `Code d’appairage illisible : il doit commencer par « ${PAIRING_PREFIX} ». Vérifie que tu as collé le code entier, sans espace coupé.` };
  }
  let doc: Partial<PairingInvite>;
  try {
    doc = JSON.parse(new TextDecoder().decode(b64urlToBytes(text.slice(PAIRING_PREFIX.length)))) as Partial<PairingInvite>;
  } catch {
    return { ok: false, error: 'Code d’appairage corrompu : impossible à décoder. Demande à l’expéditeur de le régénérer.' };
  }
  if (doc.version !== 2 || typeof doc.url !== 'string' || typeof doc.projectId !== 'string' || !doc.projectId
    || typeof doc.token !== 'string' || !doc.token
    || typeof doc.wrappedKey !== 'string' || !doc.wrappedKey
    || typeof doc.fingerprint !== 'string' || !doc.fingerprint.trim()
    || typeof doc.expiresAt !== 'number' || !Number.isFinite(doc.expiresAt)) {
    return { ok: false, error: 'Code d’appairage incomplet ou d’une autre version : régénère-le depuis l’appareil propriétaire.' };
  }
  const urlVerdict = validateRelayUrl(doc.url);
  if (!urlVerdict.ok) return { ok: false, error: `Code d’appairage refusé : ${urlVerdict.error}` };
  if (doc.expiresAt <= now) {
    return { ok: false, error: `Invitation expirée le ${new Date(doc.expiresAt).toLocaleDateString('fr-FR')} : demande un nouveau code à l’expéditeur.` };
  }
  const role = doc.role === 'editor' || doc.role === 'commenter' ? doc.role : 'viewer';
  return {
    ok: true,
    invite: {
      version: 2, url: urlVerdict.normalized, projectId: doc.projectId,
      projectName: typeof doc.projectName === 'string' ? doc.projectName.slice(0, 120) : 'Projet partagé',
      role, token: doc.token, wrappedKey: doc.wrappedKey,
      fingerprint: doc.fingerprint,
      inviterName: typeof doc.inviterName === 'string' ? doc.inviterName.slice(0, 60) : 'Quelqu’un',
      expiresAt: doc.expiresAt,
    },
  };
}

export function pairingInviteSummary(invite: PairingInvite, now = Date.now()): string {
  const days = Math.max(0, Math.ceil((invite.expiresAt - now) / 86_400_000));
  return `${invite.inviterName} t’invite sur « ${invite.projectName} » en ${COLLAB_ROLES[invite.role].label.toLowerCase()} via ${invite.url}. `
    + `Empreinte de clé à vérifier de vive voix : ${invite.fingerprint}. Expire dans ${days} jour(s). `
    + 'Le contenu voyagera chiffré de bout en bout : le relais ne pourra pas le lire.';
}

/** L'empreinte déballée doit égaler celle annoncée, sinon on refuse. */
export function fingerprintMatches(projectKey: string, announced: string): boolean {
  try { return projectKeyFingerprint(projectKey) === announced.trim().toUpperCase(); }
  catch { return false; }
}

// ------------------------------------------------------------------ erreurs FR

/**
 * Traduit une erreur réseau/protocole en français actionnable.
 * Ne masque jamais le fait que rien n'est parti.
 */
export function relayErrorFr(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const http = raw.match(/HTTP (\d{3})/);
  if (http) {
    const code = Number(http[1]);
    if (code === 401 || code === 403) {
      return 'Relais : jeton refusé (expiré, révoqué ou rôle insuffisant pour cette action). Rien n’est parti ; la file garde tout. Demande un nouveau jeton à l’hébergeur.';
    }
    if (code === 404) {
      return 'Relais : salon ou route introuvable (URL ou projet inconnu côté serveur). Rien n’est parti ; vérifie l’URL et que le salon a été créé côté hébergeur.';
    }
    if (code === 413) {
      return 'Relais : enveloppe trop grosse pour le relais. Les gros samples passent par bundle fichier ; le reste reste en file.';
    }
    if (code === 429) {
      return 'Relais : débit limité côté serveur. La file réessaiera toute seule avec un délai croissant, rien n’est perdu.';
    }
    if (code >= 500) {
      return `Relais : erreur serveur (${code}). La file garde tout et réessaiera automatiquement.`;
    }
    return `Relais : réponse ${code} inattendue. Rien n’est marqué comme partagé, la file garde tout.`;
  }
  if (/incompatible|protocole v2/i.test(raw)) {
    return 'Relais incompatible : ce serveur ne parle pas le protocole v2 chiffré de bout en bout. Envoi refusé par sécurité — rien n’est parti en clair.';
  }
  if (/https requise|Relais refusé/i.test(raw)) return raw;
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(raw)) {
    return 'Relais injoignable (réseau coupé, serveur éteint ou URL fausse). Tout reste en file sur l’appareil et repartira tout seul quand ça répondra.';
  }
  if (/enveloppe|déchiffr|GCM|SHA-256|rejetée/i.test(raw)) {
    return `Enveloppe rejetée à la vérification (${raw}) : contenu altéré ou mauvaise clé de projet. Rien n’a été appliqué.`;
  }
  if (/clé de projet|passphrase/i.test(raw)) return raw;
  return raw || 'Erreur inconnue du relais : rien n’est marqué comme partagé, la file garde tout.';
}

// ------------------------------------------------------------------ état honnête

export type RelayStatusKind =
  | 'non-configure' | 'url-invalide' | 'a-tester' | 'en-ligne'
  | 'injoignable' | 'file-en-attente' | 'lettres-mortes';

export interface RelayStatus {
  kind: RelayStatusKind;
  tone: 'neutre' | 'ok' | 'attention' | 'erreur';
  titre: string;
  detail: string;
}

export interface RelayStatusInput {
  config: RelayConfig;
  /** capacités du dernier test réussi, null si jamais testé/réussi */
  capabilities: RelayCapabilities | null;
  lastError: string | null;
  lastSyncAt: number | null;
  pending: number;
  dead: number;
  online: boolean;
}

export function relayStatus(input: RelayStatusInput): RelayStatus {
  const { config, capabilities, lastError, lastSyncAt, pending, dead, online } = input;
  if (!config.url.trim()) {
    return {
      kind: 'non-configure', tone: 'neutre',
      titre: 'Relais non configuré — aucun serveur déployé',
      detail: 'Rien ne part vers internet. Le transport réel aujourd’hui : le bundle fichier ci-dessus. '
        + 'Quand tu hébergeras le relais (recette dans la doc), colle son URL https ici : la synchro deviendra automatique, chiffrée de bout en bout.',
    };
  }
  const verdict = validateRelayUrl(config.url);
  if (!verdict.ok) {
    return { kind: 'url-invalide', tone: 'erreur', titre: 'URL du relais refusée', detail: verdict.error };
  }
  if (dead > 0) {
    return {
      kind: 'lettres-mortes', tone: 'attention',
      titre: `${dead} envoi(s) en lettre morte`,
      detail: 'Après 12 échecs, ces enveloppes attendent une relance manuelle (bouton ci-dessous). Rien n’est perdu : elles sont toujours sur l’appareil, chiffrées.',
    };
  }
  if (lastError) {
    return {
      kind: 'injoignable', tone: 'attention',
      titre: online ? 'Relais injoignable pour l’instant' : 'Hors ligne — file en attente',
      detail: `${lastError}${pending ? ` ${pending} enveloppe(s) en file repartiront toutes seules.` : ''}`,
    };
  }
  if (!capabilities) {
    return {
      kind: 'a-tester', tone: 'neutre',
      titre: 'URL renseignée, relais pas encore vérifié',
      detail: 'Teste la connexion : l’app ne dira « en ligne » qu’après une vraie réponse du serveur au protocole v2 chiffré.',
    };
  }
  if (pending > 0) {
    return {
      kind: 'file-en-attente', tone: 'neutre',
      titre: `Relais en ligne — ${pending} enveloppe(s) en file`,
      detail: config.autoSync
        ? 'Elles partiront toutes seules au prochain tour automatique (ou bouton « Synchroniser maintenant »).'
        : 'Synchro automatique coupée : utilise « Synchroniser maintenant ».',
    };
  }
  return {
    kind: 'en-ligne', tone: 'ok',
    titre: 'Relais en ligne, file vide',
    detail: `Protocole v2 chiffré de bout en bout, enveloppes ≤ ${Math.round(capabilities.maxEnvelopeBytes / 1024 / 1024)} Mo.`
      + (lastSyncAt ? ` Dernière synchro : ${new Date(lastSyncAt).toLocaleString('fr-FR')}.` : ''),
  };
}

// ------------------------------------------------------------------ file d'attente (vue)

export interface OutboxView {
  pending: number;
  dead: number;
  dueNow: number;
  /** prochain réessai (ms epoch) parmi les en-attente non dues, ou null */
  nextRetryAt: number | null;
  lines: string[];
}

export function formatDelayFr(ms: number): string {
  if (ms <= 0) return 'maintenant';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `dans ${Math.max(1, sec)} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `dans ${min} min`;
  const h = Math.floor(min / 60);
  return `dans ${h} h ${String(min % 60).padStart(2, '0')}`;
}

export function outboxView(entries: OutboxEntry[], now = Date.now()): OutboxView {
  const pendingEntries = entries.filter((e) => e.state === 'pending');
  const deadEntries = entries.filter((e) => e.state === 'dead');
  const dueNow = pendingEntries.filter((e) => e.nextRetryAt <= now).length;
  const future = pendingEntries.filter((e) => e.nextRetryAt > now).map((e) => e.nextRetryAt);
  const nextRetryAt = future.length ? Math.min(...future) : null;
  const lines: string[] = [];
  if (!entries.length) lines.push('File d’envoi vide : tout est parti (ou rien à envoyer).');
  if (pendingEntries.length) {
    lines.push(`${pendingEntries.length} enveloppe(s) chiffrée(s) en attente`
      + (dueNow ? `, ${dueNow} prête(s) maintenant` : '')
      + (nextRetryAt ? `, prochain réessai automatique ${formatDelayFr(nextRetryAt - now)}` : '')
      + '. Hors ligne, rien n’est perdu.');
  }
  if (deadEntries.length) {
    const last = deadEntries.map((e) => e.lastError).find(Boolean);
    lines.push(`${deadEntries.length} lettre(s) morte(s) après échecs répétés${last ? ` (dernière erreur : ${relayErrorFr(last)})` : ''} — relançable(s) ci-dessous.`);
  }
  const attempts = Math.max(0, ...entries.map((e) => e.attempts));
  if (attempts > 0 && pendingEntries.length) {
    lines.push(`Tentatives max sur une enveloppe : ${attempts}/12 avant lettre morte (délai croissant automatique).`);
  }
  return { pending: pendingEntries.length, dead: deadEntries.length, dueNow, nextRetryAt, lines };
}

// ------------------------------------------------------------------ synchro automatique

export const AUTO_SYNC_INTERVAL_MS = 90_000;

export interface AutoSyncInput {
  config: RelayConfig;
  hasTokenAndKey: boolean;
  online: boolean;
  visible: boolean;
  syncing: boolean;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  now: number;
}

/**
 * Décision pure du tour automatique : zéro geste quand tout est prêt,
 * aucun appel quand ce n'est pas configuré (pas de serveur = pas de bruit).
 */
export function shouldAutoSync(input: AutoSyncInput): { run: boolean; reason: string } {
  if (!input.config.url.trim()) return { run: false, reason: 'aucun relais configuré' };
  if (!validateRelayUrl(input.config.url).ok) return { run: false, reason: 'URL invalide' };
  if (!input.config.autoSync) return { run: false, reason: 'synchro automatique coupée' };
  if (!input.hasTokenAndKey) return { run: false, reason: 'jeton ou clé de projet manquant' };
  if (!input.online) return { run: false, reason: 'hors ligne' };
  if (!input.visible) return { run: false, reason: 'app en arrière-plan' };
  if (input.syncing) return { run: false, reason: 'synchro déjà en cours' };
  // Dernier essai daté du futur (horloge fausse) : écart négatif,
  // la synchro auto ne repartait jamais. On le traite comme absent.
  const lastAttempt = input.lastAttemptAt && input.lastAttemptAt <= input.now
    ? input.lastAttemptAt : null;
  if (lastAttempt && input.now - lastAttempt < AUTO_SYNC_INTERVAL_MS) {
    return {
      run: false,
      reason: input.nextRetryAt && input.nextRetryAt > input.now
        ? 'backoff de la file en cours' : 'tour récent',
    };
  }
  return { run: true, reason: 'tour automatique dû' };
}

// ------------------------------------------------------------------ présence

export const PRESENCE_TTL_MS = 45_000;

export function presenceView(entries: PresenceEntry[], now = Date.now()): string[] {
  // Une présence datée du futur (horloge fausse) n'est pas éternelle.
  const fresh = entries.filter((e) => Number.isFinite(e.at) && now - e.at <= PRESENCE_TTL_MS && e.at - now <= PRESENCE_TTL_MS);
  if (!fresh.length) return ['Personne d’autre en ligne sur ce salon pour l’instant (présence éphémère, 45 s).'];
  return [...fresh]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => `${e.name} — ${COLLAB_ROLES[e.role]?.label ?? e.role}${e.state ? ` · ${e.state}` : ''}`);
}
