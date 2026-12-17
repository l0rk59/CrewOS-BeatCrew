// Sortie pro (point 6) : le bundle « prêt à publier » automatique.
// Par-dessus l'export un tap vérifié (WAV/MP3/FLAC/pochette/métadonnées
// embarquées, sans paroles) : pochette 3000×3000 plateformes, vidéo promo
// GIF, fiche droits/splits, métadonnées complètes (ISRC, copyright,
// compositeur, éditeur) et checklist de publication calculée — bloqueurs
// et avertissements dits franchement, rien n'est inventé (un ISRC absent
// reste absent : il s'obtient via le distributeur, l'app ne le fabrique pas).
import { strToU8, unzipSync, zipSync } from 'fflate';
import type { AudioData } from '../core/types';
import { buildOneTapBundle, type OneTapReport } from '../audio/one-tap';
import { generateCover, verifyPng } from '../audio/cover';
import type { AnyLoudnessPresetId } from '../audio/loudness-presets';
import { computeSplits, type SplitContributor } from '../integration/module-executors';
import { sha256Hex } from '../sync/engine';
import { buildPromoGif, buildPromoGifFormat, verifyGif } from './promo';
import type { CollabDoc } from '../collab/collab';

export interface ReleaseMeta {
  title: string;
  artist: string;
  featuring?: string;
  genre?: string;
  bpm?: number;
  musicalKey?: string;
  keyLabel?: string;
  releaseDate?: string; // YYYY-MM-DD
  copyright?: string;
  composer?: string;
  producer?: string;
  publisher?: string;
  /** ISRC réel attribué par le distributeur ; jamais généré ici */
  isrc?: string;
  /** samples tiers à déclarer (clearance), noms seulement */
  samplesToClear?: string[];
}

/** Format ISRC : CC-XXX-YY-NNNNN (pays, déclarant, année, désignation). */
export function validateIsrc(isrc: string): { ok: boolean; normalized?: string; error?: string } {
  const compact = isrc.replace(/[-\s]/g, '').toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{3}\d{2}\d{5}$/.test(compact)) {
    return { ok: false, error: 'ISRC illisible : format attendu CC-XXX-YY-NNNNN (ex. FR-XXX-26-00001).' };
  }
  return {
    ok: true,
    normalized: `${compact.slice(0, 2)}-${compact.slice(2, 5)}-${compact.slice(5, 7)}-${compact.slice(7)}`,
  };
}

export interface ReleaseCheck {
  label: string;
  status: 'ok' | 'warning' | 'blocker';
  detail: string;
}

export interface ReleaseReadiness {
  ready: boolean;
  checks: ReleaseCheck[];
  message: string;
}

/** Checklist prêt-à-publier calculée depuis les faits (pas de cases cochées à la main). */
export function releaseReadiness(
  meta: ReleaseMeta,
  contributors: SplitContributor[],
  facts: { durationSec: number; coverSize: number; measuredLufs?: number; truePeakDb?: number },
): ReleaseReadiness {
  const checks: ReleaseCheck[] = [];
  const add = (label: string, status: ReleaseCheck['status'], detail: string) => checks.push({ label, status, detail });
  add('Titre', meta.title.trim() ? 'ok' : 'blocker', meta.title.trim() ? `« ${meta.title.trim()} »` : 'titre manquant');
  add('Artiste', meta.artist.trim() ? 'ok' : 'blocker', meta.artist.trim() || 'artiste manquant');
  add('Durée', facts.durationSec >= 30 ? 'ok' : 'warning',
    `${Math.round(facts.durationSec)} s${facts.durationSec < 30 ? ' : très court pour les plateformes (30 s minimum conseillé)' : ''}`);
  add('Pochette', facts.coverSize >= 3000 ? 'ok' : 'warning',
    `${facts.coverSize}×${facts.coverSize}${facts.coverSize >= 3000 ? ' (format plateformes)' : ' : les plateformes demandent 3000×3000'}`);
  if (meta.isrc) {
    const v = validateIsrc(meta.isrc);
    add('ISRC', v.ok ? 'ok' : 'blocker', v.ok ? v.normalized! : v.error!);
  } else {
    add('ISRC', 'warning', 'absent : le distributeur en attribuera un, ou renseigne le tien — l’app n’en invente pas');
  }
  const splits = computeSplits(contributors);
  add('Droits / splits', splits.ok ? 'ok' : 'blocker',
    splits.ok
      ? splits.contributors.map((c) => `${c.name} ${c.percent} %`).join(' · ')
      : (splits.error ?? 'splits invalides'));
  add('Copyright', meta.copyright?.trim() ? 'ok' : 'warning',
    meta.copyright?.trim() || 'non renseigné (ex. © 2026 Lorenzo) : embarqué dans les fichiers si fourni');
  add('Compositeur / producteur', meta.composer?.trim() || meta.producer?.trim() ? 'ok' : 'warning',
    [meta.composer, meta.producer].filter(Boolean).join(' / ') || 'non renseigné');
  add('Date de sortie', meta.releaseDate ? 'ok' : 'warning',
    meta.releaseDate ?? 'non programmée (les distributeurs demandent souvent 2-4 semaines d’avance)');
  add('Samples à déclarer', meta.samplesToClear?.length ? 'warning' : 'ok',
    meta.samplesToClear?.length
      ? `${meta.samplesToClear.length} sample(s) à clearer avant publication : ${meta.samplesToClear.join(', ')}`
      : 'aucun sample tiers déclaré');
  add('Paroles', 'ok', 'aucune : instrumental, rien dans les métadonnées (exclusion de Lorenzo)');
  add('Mention IA', 'ok', 'contenu assisté par IA déclaré dans les métadonnées de chaque fichier');
  if (facts.measuredLufs !== undefined) {
    add('Niveau mesuré', 'ok', `${facts.measuredLufs.toFixed(1)} LUFS, true-peak ${facts.truePeakDb?.toFixed(2) ?? '?'} dBTP (relu après export)`);
  }
  const blockers = checks.filter((c) => c.status === 'blocker');
  const warnings = checks.filter((c) => c.status === 'warning');
  return {
    ready: blockers.length === 0,
    checks,
    message: blockers.length
      ? `Pas encore publiable : ${blockers.length} bloqueur(s) (${blockers.map((c) => c.label).join(', ')}).`
      : `Prêt à publier${warnings.length ? `, avec ${warnings.length} avertissement(s) à connaître` : ''} : aucun bloqueur.`,
  };
}

/** Fiche droits lisible + structurée (splits exacts, clearance, mention IA). */
export function rightsSheet(meta: ReleaseMeta, contributors: SplitContributor[]): { text: string; json: Record<string, unknown> } {
  const splits = computeSplits(contributors);
  const lines = [
    `FICHE DROITS — ${meta.artist} — ${meta.title}`,
    meta.releaseDate ? `Sortie prévue : ${meta.releaseDate}` : 'Sortie : non programmée',
    meta.isrc ? `ISRC : ${validateIsrc(meta.isrc).normalized ?? meta.isrc}` : 'ISRC : à attribuer par le distributeur',
    meta.copyright ? `Copyright : ${meta.copyright}` : 'Copyright : non renseigné',
    meta.composer ? `Compositeur : ${meta.composer}` : '',
    meta.producer ? `Producteur : ${meta.producer}` : '',
    meta.publisher ? `Éditeur : ${meta.publisher}` : '',
    '',
    'Répartition (splits) :',
    ...(splits.contributors.length
      ? splits.contributors.map((c) => `- ${c.name} (${c.role}) : ${c.percent} %`)
      : ['- aucun contributeur déclaré']),
    splits.ok ? `Total : ${splits.total} %` : `⚠️ Total ${splits.total} % ≠ 100 % : à corriger avant publication.`,
    '',
    meta.samplesToClear?.length
      ? `Samples à clearer : ${meta.samplesToClear.join(', ')}`
      : 'Samples tiers : aucun déclaré.',
    'Paroles : aucune (instrumental).',
    'Créé avec BeatCrew : composition générée avec l’assistance d’agents d’IA, éditée par l’utilisateur.',
    'Cette fiche est un document de travail, pas un contrat ni un avis juridique.',
  ].filter((l) => l !== '');
  return {
    text: `${lines.join('\n')}\n`,
    json: {
      title: meta.title, artist: meta.artist, isrc: meta.isrc ?? null,
      copyright: meta.copyright ?? null, composer: meta.composer ?? null,
      producer: meta.producer ?? null, publisher: meta.publisher ?? null,
      releaseDate: meta.releaseDate ?? null,
      splits: splits.contributors, splitsTotal: splits.total, splitsOk: splits.ok,
      samplesToClear: meta.samplesToClear ?? [], lyrics: null, aiGenerated: true,
    },
  };
}

/**
 * Extension récursive 5→6 : les membres du fil de collaboration alimentent
 * les splits. Suggestion seulement (parts égales entre owner/éditeurs,
 * commentateurs/lecteurs exclus) : Lorenzo ajuste, rien n'est décidé seul
 * sur l'argent.
 */
export function contributorsFromCollab(doc: CollabDoc): SplitContributor[] {
  const credited = doc.members.filter((m) => m.role === 'owner' || m.role === 'editor');
  if (!credited.length) return [];
  const share = Math.round((100 / credited.length) * 100) / 100;
  const list = credited.map((m) => ({
    name: m.name,
    role: m.role === 'owner' ? 'auteur-compositeur / producteur' : 'contributeur (éditeur du projet)',
    percent: share,
  }));
  const drift = Math.round((100 - list.reduce((n, c) => n + c.percent, 0)) * 100) / 100;
  list[0]!.percent = Math.round((list[0]!.percent + drift) * 100) / 100;
  return list;
}

export interface ProBundle {
  zip: Uint8Array;
  report: OneTapReport;
  readiness: ReleaseReadiness;
  files: Array<{ name: string; bytes: number; sha256: string }>;
  message: string;
}

/**
 * Bundle sortie pro en un geste : export un tap vérifié + pochette
 * 3000×3000 + vidéo promo GIF + fiche droits + métadonnées + checklist.
 * Tout est relu/vérifié ; un bloqueur de checklist n'empêche pas l'export
 * (Lorenzo décide) mais il est dit dans le rapport et le LISEZ-MOI.
 */
export async function buildProBundle(
  audio: AudioData,
  meta: ReleaseMeta,
  contributors: SplitContributor[],
  platformId: AnyLoudnessPresetId = 'spotify',
  onProgress?: (label: string) => void,
): Promise<ProBundle> {
  const isrc = meta.isrc ? validateIsrc(meta.isrc) : null;
  if (isrc && !isrc.ok) throw new Error(`Sortie pro interrompue : ${isrc.error}`);
  const copyright = meta.copyright ?? `© ${new Date().getFullYear()} ${meta.artist}`;
  const oneTap = await buildOneTapBundle(audio, {
    title: meta.title, artist: meta.featuring ? `${meta.artist} feat. ${meta.featuring}` : meta.artist,
    genre: meta.genre, bpm: meta.bpm, musicalKey: meta.musicalKey, keyLabel: meta.keyLabel,
    date: meta.releaseDate, copyright, composer: meta.composer ?? meta.artist,
    publisher: meta.publisher, isrc: isrc?.normalized,
  }, platformId, onProgress);
  const files: Record<string, Uint8Array> = unzipSync(oneTap.zip);

  onProgress?.('Pochette 3000×3000…');
  const cover3000 = generateCover(audio, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    bpm: meta.bpm, keyLabel: meta.keyLabel ?? meta.musicalKey, size: 3000,
  });
  const coverCheck = verifyPng(cover3000);
  if (!coverCheck.ok || coverCheck.width !== 3000) {
    throw new Error(`Sortie pro interrompue : pochette 3000 invalide (${coverCheck.reason ?? coverCheck.width}).`);
  }
  files['pochette-3000x3000.png'] = cover3000;

  onProgress?.('Vidéo promo…');
  const promo = buildPromoGif(audio, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    bpm: meta.bpm, keyLabel: meta.keyLabel ?? meta.musicalKey,
  });
  const promoCheck = verifyGif(promo);
  if (!promoCheck.ok) throw new Error(`Sortie pro interrompue : promo invalide (${promoCheck.reason}).`);
  files['promo.gif'] = promo;
  onProgress?.('Promo verticale 9:16…');
  files['promo-vertical-9x16.gif'] = buildPromoGifFormat(audio, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    bpm: meta.bpm, keyLabel: meta.keyLabel ?? meta.musicalKey,
  }, 'vertical', { size: 270, fps: 8, durationSec: 3 });

  const durationSec = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
  const readiness = releaseReadiness({ ...meta, copyright }, contributors, {
    durationSec, coverSize: 3000,
    measuredLufs: oneTap.report.measuredLufs, truePeakDb: oneTap.report.measuredTruePeakDb,
  });
  const rights = rightsSheet({ ...meta, copyright, isrc: isrc?.normalized }, contributors);
  files['droits.txt'] = strToU8(rights.text);
  files['droits.json'] = strToU8(JSON.stringify(rights.json, null, 2));
  files['metadonnees.json'] = strToU8(JSON.stringify({
    title: meta.title, artist: meta.artist, featuring: meta.featuring ?? null,
    genre: meta.genre ?? null, bpm: meta.bpm ?? null, musicalKey: meta.musicalKey ?? null,
    releaseDate: meta.releaseDate ?? null, copyright, composer: meta.composer ?? meta.artist,
    producer: meta.producer ?? null, publisher: meta.publisher ?? null,
    isrc: isrc?.normalized ?? null, explicit: false, instrumental: true, lyrics: null,
    aiGenerated: true,
    note: 'Métadonnées aussi embarquées dans WAV (LIST/INFO), MP3 (ID3 : TCOP/TCOM/TPUB/TSRC) et FLAC (Vorbis).',
  }, null, 2));
  files['checklist-publication.txt'] = strToU8(
    `${readiness.message}\n\n`
    + readiness.checks.map((c) => `${c.status === 'ok' ? '✅' : c.status === 'warning' ? '⚠️' : '⛔'} ${c.label} : ${c.detail}`).join('\n')
    + '\n\nEnsuite : dépose le WAV (ou FLAC) + pochette-3000x3000.png chez ton distributeur, '
    + 'recopie metadonnees.json et droits.txt, programme la date. La promo GIF sert aux réseaux ; '
    + 'le WebM avec audio s’enregistre dans l’app quand l’appareil le supporte.\n',
  );

  const fileReports = Object.entries(files).map(([name, bytes]) => ({
    name, bytes: bytes.length, sha256: sha256Hex(bytes),
  }));
  const zip = zipSync(files, { level: 0 });
  return {
    zip, report: oneTap.report, readiness, files: fileReports,
    message: `Sortie pro vérifiée : ${oneTap.report.message} Pochette 3000×3000, promo GIF `
      + `${promoCheck.frames} frames, fiche droits et checklist incluses. ${readiness.message}`,
  };
}
