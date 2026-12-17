// Sortie pro — extensions récursives (vague infinité, lot B).
//
// Au-dessus du bundle prêt-à-publier (pro.ts) et des profils de livraison
// (distributor.ts) : préflight d'ALBUM entier (cohérence loudness entre
// titres, ISRC par titre, doublons), fiche pitch sans paroles, et choix
// de date de sortie raisonné (jour de semaine, délais du profil).
// Honnêteté inchangée : aucun code fabriqué, aucun prix/délai garanti,
// profils génériques à confirmer chez le distributeur choisi.

import {
  deliveryProfile, metadataPack, platformVerdicts, releaseTimeline,
  type DeliveryMeta,
} from './distributor';
import { validateIsrc, type ReleaseCheck } from './pro';

export interface AlbumTrackDelivery {
  index: number;
  title: string;
  durationSec: number;
  isrc?: string;
  measuredLufs?: number;
  truePeakDb?: number;
  interlude?: boolean;
}

export interface AlbumPreflight {
  ready: boolean;
  checks: ReleaseCheck[];
  totalDurationSec: number;
  /** écart LUFS max entre titres (hors interludes), null si non mesuré */
  loudnessSpreadDb: number | null;
  lines: string[];
}

/**
 * Préflight album : ce qu'un distributeur rejetterait ou ce qui sonnerait
 * incohérent d'un titre à l'autre. Mesures réelles seulement — un titre
 * non mesuré est dit, pas estimé.
 */
export function albumPreflight(tracks: AlbumTrackDelivery[]): AlbumPreflight {
  const checks: ReleaseCheck[] = [];
  const add = (label: string, status: ReleaseCheck['status'], detail: string) =>
    checks.push({ label, status, detail });
  const sorted = [...tracks].sort((a, b) => a.index - b.index);
  const finiteDuration = (t: AlbumTrackDelivery) =>
    Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : 0;
  const totalDurationSec = sorted.reduce((sum, t) => sum + finiteDuration(t), 0);

  add('Nombre de titres', sorted.length >= 2 ? 'ok' : 'blocker',
    sorted.length >= 2 ? `${sorted.length} titres` : 'un album/EP demande au moins 2 titres');
  const indexes = sorted.map((t) => t.index);
  const dupIndex = indexes.filter((v, i) => indexes.indexOf(v) !== i);
  add('Numérotation', dupIndex.length ? 'blocker' : 'ok',
    dupIndex.length ? `indices en double : ${[...new Set(dupIndex)].join(', ')}` : 'indices uniques, ordre stable');
  const titles = sorted.map((t) => t.title.trim().toLowerCase());
  const dupTitle = titles.filter((v, i) => v && titles.indexOf(v) !== i);
  add('Titres', dupTitle.length ? 'warning' : 'ok',
    dupTitle.length ? `titres identiques : ${[...new Set(dupTitle)].join(', ')} (les plateformes les confondent)` : 'titres distincts');
  const short = sorted.filter((t) => !t.interlude && finiteDuration(t) < 30);
  add('Durées', short.length ? 'warning' : 'ok',
    short.length
      ? `${short.length} titre(s) sous 30 s hors interlude : ${short.map((t) => t.title).join(', ')}`
      : `durée totale ${Math.floor(Math.round(totalDurationSec) / 60)} min ${String(Math.round(totalDurationSec) % 60).padStart(2, '0')}`);

  const isrcs = sorted.map((t) => t.isrc).filter(Boolean) as string[];
  const badIsrc = isrcs.filter((c) => !validateIsrc(c).ok);
  const normalizedIsrcs = isrcs.map((c) => validateIsrc(c).normalized ?? c.trim().toUpperCase());
  const dupIsrc = normalizedIsrcs.filter((v, i) => normalizedIsrcs.indexOf(v) !== i);
  add('ISRC par titre',
    badIsrc.length || dupIsrc.length ? 'blocker' : isrcs.length === sorted.length ? 'ok' : 'warning',
    badIsrc.length ? `ISRC invalide(s) : ${badIsrc.join(', ')}`
      : dupIsrc.length ? `même ISRC sur plusieurs titres : ${[...new Set(dupIsrc)].join(', ')} — un ISRC = un enregistrement`
        : isrcs.length === sorted.length ? 'un ISRC valide par titre'
          : `${isrcs.length}/${sorted.length} ISRC renseignés : le distributeur attribuera les manquants`);

  const measured = sorted.filter((t) => !t.interlude && t.measuredLufs !== undefined && Number.isFinite(t.measuredLufs));
  let loudnessSpreadDb: number | null = null;
  if (measured.length >= 2) {
    const values = measured.map((t) => t.measuredLufs!);
    loudnessSpreadDb = Math.round((Math.max(...values) - Math.min(...values)) * 10) / 10;
    add('Cohérence loudness', loudnessSpreadDb <= 2 ? 'ok' : loudnessSpreadDb <= 4 ? 'warning' : 'blocker',
      `écart ${loudnessSpreadDb} LUFS entre titres (hors interludes)${loudnessSpreadDb > 2 ? ' : l’album sautera de niveau d’un titre à l’autre, gain d’album commun conseillé' : ''}`);
  } else {
    add('Cohérence loudness', 'warning',
      `${measured.length}/${sorted.filter((t) => !t.interlude).length} titres mesurés : mesure les autres avant dépôt (rien n’est estimé ici)`);
  }
  const peakMeasured = sorted.filter((t) => t.truePeakDb !== undefined && Number.isFinite(t.truePeakDb));
  const hotPeak = peakMeasured.filter((t) => t.truePeakDb! > -1);
  add('True-peak', hotPeak.length || peakMeasured.length < sorted.length ? 'warning' : 'ok',
    hotPeak.length
      ? `${hotPeak.length} titre(s) au-dessus de -1 dBTP : risque à l’encodage plateforme`
      : peakMeasured.length === sorted.length
        ? 'tous les titres mesurés sous -1 dBTP'
        : `${peakMeasured.length}/${sorted.length} titres mesurés en true-peak : les autres ne sont pas vérifiés (rien n’est estimé ici)`);
  add('Langue / paroles', 'ok', 'zxx — instrumental, aucune parole dans les métadonnées');
  add('Mention IA', 'ok', 'contenu assisté par IA déclaré sur chaque titre');

  const blockers = checks.filter((c) => c.status === 'blocker');
  return {
    ready: blockers.length === 0, checks, totalDurationSec, loudnessSpreadDb,
    lines: [
      blockers.length
        ? `Album non déposable : ${blockers.map((c) => c.label).join(', ')}.`
        : 'Album déposable (avertissements éventuels à connaître).',
      ...checks.filter((c) => c.status !== 'ok').map((c) => `${c.label} : ${c.detail}`),
    ],
  };
}

/** Paquet métadonnées album : un bloc par titre, ordre + ISRC, zxx partout. */
export function albumMetadataPack(
  album: DeliveryMeta, tracks: AlbumTrackDelivery[],
): Record<string, unknown> {
  return {
    format: 'crewos-album-metadata-pack',
    version: 1,
    note: 'Paquet de travail à recopier chez le distributeur ; pas un fichier DDEX officiel. Aucun code fabriqué.',
    release: (metadataPack(album) as { release: unknown }).release,
    tracks: [...tracks].sort((a, b) => a.index - b.index).map((t) => ({
      trackNumber: t.index,
      title: t.title,
      durationSec: Math.round(t.durationSec),
      isrc: t.isrc ? (validateIsrc(t.isrc).normalized ?? null) : null,
      language: 'zxx', instrumental: true, explicit: false, lyrics: null,
      aiGenerated: true,
    })),
  };
}

export interface PitchSheet {
  lines: string[];
  text: string;
}

/**
 * Fiche pitch playlists : faits seulement (genre, tempo, tonalité,
 * histoire de fabrication), aucune parole, aucune promesse d'écoutes.
 */
export function pitchSheet(meta: DeliveryMeta & { mood?: string; story?: string }): PitchSheet {
  const lines = [
    `${meta.artist} — « ${meta.title} »${meta.genre ? ` (${meta.genre}${meta.mood ? `, ${meta.mood}` : ''})` : ''}`,
    `Instrumental${meta.bpm ? `, ${meta.bpm} BPM` : ''}${meta.musicalKey ? `, ${meta.musicalKey}` : ''}. Langue : zxx (aucune parole).`,
    meta.story?.trim()
      ? meta.story.trim()
      : 'Fabriqué avec une crew d’agents IA dirigée et validée à l’oreille par l’artiste ; contenu assisté par IA déclaré.',
    meta.releaseDate ? `Sortie visée : ${meta.releaseDate}.` : 'Date de sortie à confirmer avec le distributeur.',
  ];
  return { lines, text: lines.join('\n') };
}

export interface ReleaseDateAdvice {
  date: string;
  weekdayFr: string;
  verdict: string;
  feasible: boolean;
}

const WEEKDAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

/**
 * Choix de date : le vendredi est le jour de sortie standard du streaming
 * (nouveautés hebdo), mais seulement si le délai du profil le permet —
 * sinon on propose le premier vendredi tenable, dit franchement.
 */
export function releaseDateAdvice(
  wantedDate: string, profileId: string, now = Date.now(),
): ReleaseDateAdvice {
  const profile = deliveryProfile(profileId);
  const wanted = Date.parse(`${wantedDate}T12:00:00Z`);
  if (!Number.isFinite(wanted)) {
    return { date: wantedDate, weekdayFr: '?', verdict: 'Date illisible (AAAA-MM-JJ attendu).', feasible: false };
  }
  const timeline = releaseTimeline(wantedDate, profile, now);
  const weekday = WEEKDAYS_FR[new Date(wanted).getUTCDay()]!;
  if (timeline.feasible && weekday === 'vendredi') {
    return { date: wantedDate, weekdayFr: weekday, feasible: true, verdict: `Vendredi ${wantedDate} : jour standard des nouveautés, délai ${profile.label} tenu. ${timeline.message}` };
  }
  // Premier vendredi dont le dépôt est encore tenable.
  let candidate = wanted;
  for (let i = 0; i < 120; i++) {
    const d = new Date(candidate);
    if (d.getUTCDay() === 5) {
      const iso = d.toISOString().slice(0, 10);
      if (releaseTimeline(iso, profile, now).feasible) {
        return {
          date: iso, weekdayFr: 'vendredi', feasible: true,
          verdict: timeline.feasible
            ? `${weekday} ${wantedDate} est tenable, mais le vendredi ${iso} aligne la sortie sur les nouveautés hebdo des plateformes.`
            : `${wantedDate} est trop juste en ${profile.label} : premier vendredi tenable, le ${iso}.`,
        };
      }
    }
    candidate += 86_400_000;
  }
  return { date: wantedDate, weekdayFr: weekday, feasible: false, verdict: timeline.message };
}

/** Résumé plateformes en une ligne par verdict, pour l'écran sortie pro. */
export function platformSummaryLines(measuredLufs: number, truePeakDb: number): string[] {
  return platformVerdicts(measuredLufs, truePeakDb)
    .map((v) => `${v.label} : ${v.detail}`);
}
