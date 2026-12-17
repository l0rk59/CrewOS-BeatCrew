// Sortie pro approfondie, côté données (vague infinité, lot C).
//
// Par-dessus le bundle prêt-à-publier (pro.ts) : profils de livraison,
// validation UPC/EAN, verdicts loudness par plateforme depuis la mesure
// réelle, rétroplanning de sortie calculé, paquet de métadonnées
// structuré. Honnêteté : les profils sont des repères génériques du
// marché, pas les cahiers des charges contractuels d'un distributeur
// nommé (ils changent, et l'app ne doit pas inventer leurs conditions) ;
// aucun prix, aucun délai garanti, aucun code (ISRC/UPC) fabriqué —
// l'app valide ceux de Lorenzo, le distributeur attribue les siens.
// Instrumental partout : langue « zxx » (pas de contenu linguistique),
// aucune parole dans les métadonnées.

import { PLATFORM_PRESETS } from '../audio/loudness-presets';
import { validateIsrc, type ReleaseCheck, type ReleaseMeta } from './pro';

export interface DeliveryMeta extends ReleaseMeta {
  /** code-barres de la sortie, attribué par le distributeur ou Lorenzo */
  upc?: string;
  catalogNumber?: string;
  label?: string;
  /** territoire ISO ou 'worldwide' */
  territory?: string;
  /** année d'enregistrement (P-line) */
  recordingYear?: number;
}

// ------------------------------------------------------------------ codes

/** UPC-A : 12 chiffres, clé de contrôle modulo 10 (poids 3/1). */
export function validateUpc(upc: string): { ok: boolean; normalized?: string; error?: string } {
  const compact = upc.replace(/[\s-]/g, '');
  if (!/^\d{12}$/.test(compact)) {
    return { ok: false, error: 'UPC illisible : 12 chiffres attendus (celui du distributeur, l’app n’en invente pas).' };
  }
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += Number(compact[i]) * (i % 2 === 0 ? 3 : 1);
  const check = (10 - (sum % 10)) % 10;
  if (check !== Number(compact[11])) {
    return { ok: false, error: 'UPC invalide : clé de contrôle incorrecte (faute de frappe probable).' };
  }
  return { ok: true, normalized: compact };
}

/** EAN-13 : 13 chiffres, clé modulo 10 (poids 1/3). */
export function validateEan13(ean: string): { ok: boolean; normalized?: string; error?: string } {
  const compact = ean.replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(compact)) return { ok: false, error: 'EAN illisible : 13 chiffres attendus.' };
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(compact[i]) * (i % 2 === 0 ? 1 : 3);
  const check = (10 - (sum % 10)) % 10;
  if (check !== Number(compact[12])) return { ok: false, error: 'EAN invalide : clé de contrôle incorrecte.' };
  return { ok: true, normalized: compact };
}

// ------------------------------------------------------------------ profils de livraison

export interface DeliveryProfile {
  id: string;
  label: string;
  /** délai de dépôt conseillé avant sortie (jours) — repère, pas une garantie */
  leadDays: number;
  /** pitch playlists éditoriales : jours avant sortie, null si sans objet */
  pitchLeadDays: number | null;
  audioFormats: string[];
  minSampleRate: number;
  minBitDepth: number;
  coverMin: number;
  coverMax: number;
  note: string;
}

export const DELIVERY_PROFILES: DeliveryProfile[] = [
  {
    id: 'streaming-standard', label: 'Streaming (distributeur classique)',
    leadDays: 28, pitchLeadDays: 21,
    audioFormats: ['wav', 'flac'], minSampleRate: 44100, minBitDepth: 16,
    coverMin: 3000, coverMax: 3000,
    note: 'Repère générique : dépôt 3-4 semaines avant pour laisser le temps au pitch éditorial (Spotify demande le pitch au moins 7 jours avant, 3 semaines conseillées). À confirmer chez ton distributeur.',
  },
  {
    id: 'streaming-express', label: 'Streaming express',
    leadDays: 7, pitchLeadDays: null,
    audioFormats: ['wav', 'flac'], minSampleRate: 44100, minBitDepth: 16,
    coverMin: 3000, coverMax: 3000,
    note: 'Sortie rapide possible chez certains distributeurs, mais sans pitch éditorial réaliste. Repère à confirmer.',
  },
  {
    id: 'vente-directe', label: 'Vente directe (Bandcamp & co)',
    leadDays: 1, pitchLeadDays: null,
    audioFormats: ['wav', 'flac', 'mp3'], minSampleRate: 44100, minBitDepth: 16,
    coverMin: 1400, coverMax: 5000,
    note: 'Tu contrôles date et prix ; les métadonnées embarquées du bundle suffisent.',
  },
  {
    id: 'archive', label: 'Archive / dépôt de preuve',
    leadDays: 0, pitchLeadDays: null,
    audioFormats: ['wav', 'flac'], minSampleRate: 48000, minBitDepth: 24,
    coverMin: 3000, coverMax: 5000,
    note: 'Qualité maximale conservée avec fiche droits et hashes : preuve d’antériorité de travail, pas un dépôt légal.',
  },
];

export const deliveryProfile = (id: string): DeliveryProfile =>
  DELIVERY_PROFILES.find((p) => p.id === id) ?? DELIVERY_PROFILES[0]!;

// ------------------------------------------------------------------ verdicts plateforme

export interface PlatformVerdict {
  platformId: string;
  label: string;
  targetLufs: number;
  ceilingDbTp: number;
  source: string;
  /** gain de normalisation estimé appliqué par la plateforme (dB) */
  estimatedGainDb: number;
  verdict: 'conforme' | 'baisse' | 'hausse-plafonnee' | 'true-peak-risque';
  detail: string;
}

/**
 * Ce que chaque plateforme fera du master mesuré : normalisation vers sa
 * cible, hausse plafonnée par le true-peak (jamais au-delà du plafond).
 * Estimation depuis la mesure réelle relue après export, pas une promesse.
 */
export function platformVerdicts(measuredLufs: number, truePeakDb: number): PlatformVerdict[] {
  return PLATFORM_PRESETS.map((p) => {
    const wanted = p.targetLufs - measuredLufs;
    const headroom = p.ceilingDbTp - truePeakDb;
    const gain = Math.round(Math.min(wanted, Math.max(0, headroom)) * 10) / 10;
    const overCeiling = truePeakDb > p.ceilingDbTp;
    const verdict: PlatformVerdict['verdict'] = overCeiling
      ? 'true-peak-risque'
      : wanted < -0.5 ? 'baisse'
        : wanted > 0.5 && gain < wanted - 0.05 ? 'hausse-plafonnee'
          : 'conforme';
    const detail = overCeiling
      ? `True-peak ${truePeakDb.toFixed(2)} dBTP au-dessus du plafond ${p.ceilingDbTp} : risque de distorsion à l’encodage, re-master conseillé.`
      : verdict === 'baisse'
        ? `Baissé d’environ ${Math.abs(gain).toFixed(1)} dB par la normalisation : la dynamique reste, le niveau s’aligne.`
        : verdict === 'hausse-plafonnee'
          ? `Hausse limitée à +${gain.toFixed(1)} dB par le true-peak (cible ${p.targetLufs} LUFS non atteinte) : master plus dense ou accepter plus bas.`
          : `Dans la cible (${p.targetLufs} LUFS ±0,5) : normalisation quasi neutre.`;
    return {
      platformId: p.id, label: p.label, targetLufs: p.targetLufs,
      ceilingDbTp: p.ceilingDbTp, source: p.source,
      estimatedGainDb: overCeiling ? Math.round(wanted * 10) / 10 : gain,
      verdict, detail,
    };
  });
}

// ------------------------------------------------------------------ rétroplanning

export interface ReleaseMilestone {
  label: string;
  date: string; // YYYY-MM-DD
  status: 'passe' | 'aujourdhui' | 'a-venir';
  detail: string;
}

const DAY = 86_400_000;
const isoDay = (t: number): string => new Date(t).toISOString().slice(0, 10);

/**
 * Rétroplanning automatique depuis la date de sortie : dépôt, pitch,
 * pré-save, promo. Une échéance passée est dite, pas maquillée.
 */
export function releaseTimeline(
  releaseDate: string, profile: DeliveryProfile, now = Date.now(),
): { feasible: boolean; milestones: ReleaseMilestone[]; message: string } {
  const release = Date.parse(`${releaseDate}T12:00:00Z`);
  if (!Number.isFinite(release)) {
    return { feasible: false, milestones: [], message: 'Date de sortie illisible (AAAA-MM-JJ attendu).' };
  }
  const today = isoDay(now);
  const mk = (label: string, offsetDays: number, detail: string): ReleaseMilestone => {
    const date = isoDay(release - offsetDays * DAY);
    return {
      label, date, detail,
      status: date < today ? 'passe' : date === today ? 'aujourdhui' : 'a-venir',
    };
  };
  const milestones: ReleaseMilestone[] = [
    mk('Master figé + bundle sortie pro', profile.leadDays + 3, 'Plus de retouche après : tout changement relance les délais.'),
    mk('Dépôt chez le distributeur', profile.leadDays, profile.note),
  ];
  if (profile.pitchLeadDays !== null) {
    milestones.push(mk('Pitch playlists éditoriales', profile.pitchLeadDays,
      'Pitch rédigé depuis les métadonnées (genre, humeur, histoire du morceau), sans paroles.'));
  }
  milestones.push(
    mk('Pré-save + annonce', 14, 'Lien pré-save du distributeur, promo verticale du bundle.'),
    mk('Promo réseaux (J-7)', 7, 'GIF promo + extrait du refrain/drop.'),
    mk('Sortie', 0, 'Vérifier la présence sur les plateformes et le niveau normalisé.'),
    mk('Bilan J+7', -7, 'Écoutes, verdicts, ce que la crew apprend pour le prochain.'),
  );
  const deposit = milestones[1]!;
  const feasible = deposit.status !== 'passe';
  return {
    feasible, milestones,
    message: feasible
      ? `Plan tenable pour le ${releaseDate} (${profile.label}) : dépôt au plus tard le ${deposit.date}.`
      : `Trop juste pour le ${releaseDate} en ${profile.label} : le dépôt devait partir le ${deposit.date}. Repousse la sortie ou passe en express/vente directe.`,
  };
}

// ------------------------------------------------------------------ contrôle de livraison

export interface DeliveryFacts {
  format: string;
  sampleRate: number;
  bitDepth: number;
  coverSize: number;
  durationSec: number;
  measuredLufs?: number;
  truePeakDb?: number;
}

/** Contrôle de livraison complet contre un profil, depuis les faits mesurés. */
export function deliveryCheck(
  meta: DeliveryMeta, facts: DeliveryFacts, profile: DeliveryProfile, now = Date.now(),
): { ready: boolean; checks: ReleaseCheck[]; message: string } {
  const checks: ReleaseCheck[] = [];
  const add = (label: string, status: ReleaseCheck['status'], detail: string) =>
    checks.push({ label, status, detail });

  add('Format audio', profile.audioFormats.includes(facts.format.toLowerCase()) ? 'ok' : 'blocker',
    `${facts.format.toUpperCase()} (acceptés : ${profile.audioFormats.join(', ').toUpperCase()})`);
  add('Échantillonnage', facts.sampleRate >= profile.minSampleRate ? 'ok' : 'blocker',
    `${facts.sampleRate} Hz (minimum ${profile.minSampleRate})`);
  add('Profondeur', facts.bitDepth >= profile.minBitDepth ? 'ok' : 'warning',
    `${facts.bitDepth} bits (minimum conseillé ${profile.minBitDepth})`);
  add('Pochette', facts.coverSize >= profile.coverMin && facts.coverSize <= profile.coverMax ? 'ok' : 'warning',
    `${facts.coverSize}×${facts.coverSize} (attendu ${profile.coverMin}–${profile.coverMax}, carrée)`);
  if (meta.isrc) {
    const v = validateIsrc(meta.isrc);
    add('ISRC', v.ok ? 'ok' : 'blocker', v.ok ? v.normalized! : v.error!);
  } else {
    add('ISRC', 'warning', 'absent : le distributeur l’attribuera');
  }
  if (meta.upc) {
    const v = validateUpc(meta.upc);
    const ean = v.ok ? v : validateEan13(meta.upc);
    add('UPC/EAN', ean.ok ? 'ok' : 'blocker', ean.ok ? ean.normalized! : ean.error!);
  } else {
    add('UPC/EAN', 'warning', 'absent : le distributeur l’attribuera');
  }
  add('Label', meta.label?.trim() ? 'ok' : 'warning',
    meta.label?.trim() || 'non renseigné (souvent le nom d’artiste en indépendant)');
  add('Territoire', 'ok', meta.territory?.trim() || 'worldwide (défaut)');
  add('Langue', 'ok', 'zxx — instrumental, aucune parole (exclusion de Lorenzo)');
  add('Mention IA', 'ok', 'contenu assisté par IA déclaré');
  if (meta.releaseDate) {
    const tl = releaseTimeline(meta.releaseDate, profile, now);
    add('Délai de dépôt', tl.feasible ? 'ok' : 'blocker', tl.message);
  } else {
    add('Délai de dépôt', 'warning', `date non programmée (${profile.leadDays} jours de délai repère)`);
  }
  if (facts.measuredLufs !== undefined && facts.truePeakDb !== undefined) {
    const risky = platformVerdicts(facts.measuredLufs, facts.truePeakDb)
      .filter((v) => v.verdict === 'true-peak-risque');
    add('True-peak plateformes', risky.length ? 'warning' : 'ok',
      risky.length
        ? `au-dessus du plafond sur ${risky.map((v) => v.platformId).join(', ')}`
        : 'sous les plafonds des plateformes connues');
  }
  const blockers = checks.filter((c) => c.status === 'blocker');
  return {
    ready: blockers.length === 0,
    checks,
    message: blockers.length
      ? `Livraison ${profile.label} bloquée : ${blockers.map((c) => c.label).join(', ')}.`
      : `Livraison ${profile.label} prête (avertissements éventuels à connaître).`,
  };
}

// ------------------------------------------------------------------ paquet métadonnées

/**
 * Paquet de métadonnées structuré à recopier chez le distributeur.
 * Inspiré des champs usuels (type DDEX) mais ce n'est PAS un fichier
 * DDEX officiel — dit dans le paquet lui-même.
 */
export function metadataPack(meta: DeliveryMeta): Record<string, unknown> {
  const year = meta.recordingYear ?? (meta.releaseDate ? Number(meta.releaseDate.slice(0, 4)) : new Date().getFullYear());
  return {
    format: 'crewos-metadata-pack',
    version: 1,
    note: 'Paquet de travail à recopier chez le distributeur ; pas un fichier DDEX officiel.',
    release: {
      title: meta.title,
      artist: meta.artist,
      featuring: meta.featuring ?? null,
      label: meta.label ?? null,
      catalogNumber: meta.catalogNumber ?? null,
      upc: meta.upc ? (validateUpc(meta.upc).normalized ?? validateEan13(meta.upc).normalized ?? null) : null,
      releaseDate: meta.releaseDate ?? null,
      territory: meta.territory ?? 'worldwide',
      genre: meta.genre ?? null,
      pLine: `℗ ${year} ${meta.label ?? meta.artist}`,
      cLine: meta.copyright ?? `© ${year} ${meta.artist}`,
    },
    track: {
      title: meta.title,
      isrc: meta.isrc ? (validateIsrc(meta.isrc).normalized ?? null) : null,
      bpm: meta.bpm ?? null,
      musicalKey: meta.musicalKey ?? null,
      language: 'zxx',
      instrumental: true,
      explicit: false,
      lyrics: null,
      composer: meta.composer ?? meta.artist,
      producer: meta.producer ?? null,
      publisher: meta.publisher ?? null,
      samplesToClear: meta.samplesToClear ?? [],
      aiGenerated: true,
      aiDisclosure: 'Composition générée avec l’assistance d’agents d’IA, éditée et validée par l’artiste.',
    },
  };
}
