// Export album complet branché : charge chaque titre sauvegardé (avec
// SES samples, pas ceux du projet ouvert), rend le morceau entier,
// filigrane IA comme tous les exports, puis assemble le ZIP d'album
// (release/album-bundle). Automatique : un geste, progression dite,
// échecs nommés titre par titre — jamais un ZIP silencieusement amputé.

import { renderProject } from '../audio/engine/render';
import { SampleStore } from '../audio/samples';
import { embedWatermark } from '../audio/dsp/watermark';
import { normalizeProject } from '../core/project';
import { keyLabel } from '../core/theory';
import type { Project } from '../core/types';
import { saveFile } from '../platform';
import {
  buildAlbumBundle, safeAlbumName, type AlbumBundleTrack,
} from '../release/album-bundle';
import { critiqueAlbum, transitionPlan } from '../agents/album-extensions';
import { db } from './db';
import { exportGenreLabel } from './files';
import { resolveArtistName } from './settings';

export interface AlbumExportResult {
  where: string | null;
  albumTitle: string;
  trackCount: number;
  totalDurationSec: number;
  albumGainDb: number;
  warnings: string[];
}

/** Samples propres à un projet chargé, + ids introuvables (dits, pas cachés). */
async function sampleStoreFor(project: Project): Promise<{ store: SampleStore; missing: string[] }> {
  const store = new SampleStore();
  const missing: string[] = [];
  for (const id of project.library ?? []) {
    const rec = await db.loadSample(id).catch(() => undefined);
    if (!rec) { missing.push(id); continue; }
    store.add(
      { sampleRate: rec.sampleRate, channels: rec.channels },
      { ...rec.meta, id: rec.id },
    );
  }
  return { store, missing };
}

export async function exportAlbumZip(
  trackIds: string[],
  opts: {
    albumTitle?: string;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<AlbumExportResult> {
  const ids = [...new Set(trackIds)].filter(Boolean);
  if (!ids.length) throw new Error('Export album : aucun titre à exporter (fabrique ou ouvre un album d’abord).');
  const rendered: AlbumBundleTrack[] = [];
  const facts: Array<{ index: number; title: string; role: string; interlude?: boolean; bpm: number; root: number; energy: number }> = [];
  let albumTitle = opts.albumTitle ?? '';
  let genre: string | undefined;
  let mood: string | undefined;
  for (let i = 0; i < ids.length; i++) {
    const stored = await db.loadProject(ids[i]!);
    if (!stored) {
      throw new Error(`Export album interrompu : le titre ${i + 1}/${ids.length} est introuvable dans Mes projets (supprimé ou non sauvegardé). Rien n’a été exporté.`);
    }
    const project = normalizeProject(stored);
    const album = project.crew?.album;
    if (!albumTitle) albumTitle = album?.title ?? project.name;
    genre ??= exportGenreLabel(project);
    mood ??= project.mood;
    opts.onProgress?.(i, ids.length, `Rendu du titre ${i + 1}/${ids.length} : ${project.name}…`);
    const { store, missing } = await sampleStoreFor(project);
    const audio = await renderProject(project, {
      mode: 'song', sampleRate: 44100, tail: 2, samples: store,
    });
    rendered.push({
      index: album?.index ?? i + 1,
      title: project.name.replace(new RegExp(`^${albumTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} — \\d+ `), ''),
      role: album?.role ?? 'titre',
      interlude: album?.interlude,
      bpm: project.bpm,
      keyLabel: keyLabel(project.key),
      genre: exportGenreLabel(project),
      audio: embedWatermark(audio),
      ...(missing.length ? { missingSamples: missing } : {}),
    });
    const last = rendered[rendered.length - 1]!;
    facts.push({
      index: last.index, title: project.name, role: last.role,
      interlude: last.interlude, bpm: last.bpm, root: project.key.root,
      // Énergie réelle du brief d'arc (crew.energy), jamais inventée.
      energy: Number.isFinite(project.crew?.energy) ? project.crew!.energy : 0.6,
    });
  }
  // Indices en double (deux albums de même titre fusionnés par la
  // découverte, titres recopiés) : renumérotation dans l'ordre
  // d'export, dite — sinon tracklist et critique se contredisent.
  // Renumérotation complète dès qu'un doublon ou un trou apparaît :
  // l'ancien drapeau progressif laissait [2,2,1] en [2,2,3] (doublon
  // survivant) et la critique triait un ordre différent du ZIP.
  const sequential = rendered.every((t, i) => t.index === i + 1);
  const renumbered = !sequential;
  if (renumbered) {
    rendered.forEach((t, i) => { t.index = i + 1; facts[i]!.index = i + 1; });
  }
  opts.onProgress?.(ids.length, ids.length, 'Assemblage du ZIP d’album (pochette, tracklist, manifeste)…');
  const bundle = buildAlbumBundle({
    albumTitle: albumTitle || 'Album', artist: resolveArtistName(), genre, mood, tracks: rendered,
  });
  const where = await saveFile(
    `${safeAlbumName(albumTitle || 'Album')} (album complet).zip`, bundle.zip, 'application/zip',
  );
  // Critique d'enchaînement (extensions album) : fluidité, ruptures et
  // fondus conseillés, dits dans le bilan — l'ordre exporté n'est pas
  // retouché sans Lorenzo.
  const critique = critiqueAlbum(facts);
  const fades = transitionPlan(facts).filter((t) => t.crossfadeSec > 0);
  return {
    where, albumTitle: albumTitle || 'Album', trackCount: rendered.length,
    totalDurationSec: bundle.totalDurationSec, albumGainDb: bundle.albumGainDb,
    warnings: [
      ...bundle.warnings,
      ...(renumbered ? ['Indices de titres incohérents (doublons ou trous) : renumérotés dans l’ordre d’export (deux albums de même titre ?).'] : []),
      ...critique.lines,
      ...(fades.length
        ? [`Transitions conseillées (non appliquées dans le ZIP, titres entiers) : ${fades.map((t) => `après le titre ${t.afterIndex}, ${t.note}`).join(' ; ')}.`]
        : []),
    ],
  };
}

/**
 * Albums retrouvables dans Mes projets (après rechargement) : titres
 * groupés par crew.album.title, triés par index. Lecture seule.
 */
export async function discoverAlbums(): Promise<Array<{ title: string; trackIds: string[] }>> {
  const infos = await db.listProjects();
  const byTitle = new Map<string, Array<{ id: string; index: number }>>();
  for (const info of infos) {
    if (info.conflictOnly) continue;
    const project = await db.loadProject(info.id).catch(() => undefined);
    const album = project?.crew?.album;
    if (!album?.title) continue;
    const list = byTitle.get(album.title) ?? [];
    list.push({ id: info.id, index: album.index });
    byTitle.set(album.title, list);
  }
  return [...byTitle.entries()]
    .map(([title, list]) => ({
      title,
      trackIds: list.sort((a, b) => a.index - b.index).map((x) => x.id),
    }))
    .filter((a) => a.trackIds.length >= 2);
}
