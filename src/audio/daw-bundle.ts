// Bundle DAW pro (point 7) — manifeste et mode d'emploi purs/testables.
// Le rendu réel (stems, MIDI, MusicXML, projet) vit dans state/files.ts ;
// ici on décrit le bundle honnêtement et on le rend vérifiable (SHA-256
// de chaque fichier, réutilise le hash du moteur de synchro vague 2).

import type { Project } from '../core/types';
import { keyLabel } from '../core/theory';
import { sha256Hex } from '../sync/engine';

export interface DawFileEntry {
  name: string;
  bytes: number;
  sha256: string;
}

export function dawManifest(
  project: Project, files: Record<string, Uint8Array>, exportedAt = Date.now(),
): string {
  const entries: DawFileEntry[] = Object.entries(files)
    .filter(([name]) => name !== 'manifest.json')
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, data]) => ({ name, bytes: data.length, sha256: sha256Hex(data) }));
  return JSON.stringify({
    format: 'beatcrew-daw-bundle',
    version: 1,
    project: project.name,
    bpm: project.bpm,
    key: keyLabel(project.key),
    genre: project.genre ?? null,
    mood: project.mood ?? null,
    exportedAt: new Date(exportedAt).toISOString(),
    aiGenerated: true,
    files: entries,
  }, null, 2);
}

/** Vérifie un manifeste contre les fichiers présents (intégrité du bundle). */
export function verifyDawManifest(
  manifestJson: string, files: Record<string, Uint8Array>,
): { ok: boolean; problems: string[] } {
  let doc: unknown;
  try { doc = JSON.parse(manifestJson); } catch { return { ok: false, problems: ['manifest.json illisible'] }; }
  const entries = (doc as { files?: unknown })?.files;
  if (!Array.isArray(entries)) return { ok: false, problems: ['manifest.json sans liste de fichiers'] };
  const problems: string[] = [];
  for (const raw of entries) {
    const e = raw as Partial<DawFileEntry>;
    if (typeof e.name !== 'string') { problems.push('entrée sans nom'); continue; }
    const data = files[e.name];
    if (!data) { problems.push(`${e.name} : absent`); continue; }
    if (data.length !== e.bytes) problems.push(`${e.name} : taille différente`);
    else if (sha256Hex(data) !== e.sha256) problems.push(`${e.name} : SHA-256 différent (fichier altéré)`);
  }
  return { ok: problems.length === 0, problems };
}

export function dawReadme(project: Project, mode: 'song' | 'pattern', stemsNote: string): string {
  const sections = project.sections.length
    ? project.sections.map((s, i) => `  ${i + 1}. ${s.name} — ${s.bars} mesure(s)`).join('\n')
    : '  (pattern seul)';
  return [
    `${project.name} — bundle DAW BeatCrew`,
    `${project.genre ?? 'style libre'}${project.mood ? ` · ${project.mood}` : ''} · ${Math.round(project.bpm)} BPM · ${keyLabel(project.key)} · swing ${project.swing}`,
    `Mode : ${mode === 'pattern' ? 'pattern joué 2 fois + queue 2 s (stems/MIDI/partition)' : 'morceau complet + queue 2 s (stems)'}`,
    '',
    'Contenu :',
    '  stems/            une piste par fichier WAV 24 bits, alignés au sample près',
    '  midi/morceau.mid  MIDI type 1, une piste par instrument, tempo/signature/automations',
    '  midi/pistes/      les mêmes pistes en fichiers MIDI séparés',
    '  partition.musicxml partition quantifiée (MuseScore, Finale, Sibelius, Dorico…)',
    '  projet.beatcrew   le projet BeatCrew complet (samples inclus), réouvrable dans l’app',
    '  manifest.json     SHA-256 de chaque fichier (vérification d’intégrité)',
    '',
    'Dans ton DAW (FL Studio, Ableton, Logic, Cubase, Reaper…) :',
    `  1. Règle le tempo du projet DAW à ${Math.round(project.bpm)} BPM avant d’importer.`,
    '  2. Glisse les stems à la mesure 1 : ils sont alignés entre eux, queue d’effets incluse.',
    '  3. Importe midi/morceau.mid si tu veux rééditer les notes (swing, microtons en pitch-bend,',
    '     automations en CC 7/10/74/91/94). Batterie sur le canal 10, notes General MIDI.',
    '  4. La partition est quantifiée à la double-croche : pour le groove exact, c’est le MIDI.',
    '',
    'Structure :',
    sections,
    '',
    stemsNote,
    'Chaque fichier audio porte le filigrane IA BeatCrew ; composition générée avec',
    'l’assistance d’agents d’IA, puis éditable par l’utilisateur.',
    '',
  ].join('\n');
}
