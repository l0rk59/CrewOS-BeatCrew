// Remix et réarrangement vers un autre sous-genre (point 3).
//
// Identité préservée : tonalité, accords, mélodie, contre-chant,
// nappes, chops et voix restent note pour note. Ce qui change, en
// réel : kit de batterie du genre cible (sons + patterns régénérés
// par l'agent batterie), basse du genre cible (patch + ligne
// régénérée sur les mêmes accords), tempo ramené dans la plage du
// genre (moitié/double si plus proche), swing du genre, structure
// réarrangée selon la forme du genre cible. Le mix/master mesuré et
// la signature sont appliqués ensuite par la session, comme une
// génération normale. Aucun audio externe, aucune parole.

import type { Project, Section, Track } from '../core/types';
import { newSection } from '../core/project';
import { Rng } from '../core/random';
import { genreById, type GenreProfile } from './genres';
import { redoBass, redoDrums } from './producer';
import { buildKit, makeBass, recordedBass, recordedKit } from './music/sounds';
import type { BankFinder } from './types';

export interface RemixResult {
  project: Project;
  lines: string[];
}

/** Tempo cible : moitié/double/original, celui qui tombe dans la plage. */
export function remixBpm(bpm: number, genre: GenreProfile): number {
  const [lo, hi] = genre.bpm;
  const mid = (lo + hi) / 2;
  const candidates = [bpm / 2, bpm, bpm * 2];
  const inRange = candidates.filter((c) => c >= lo && c <= hi);
  const pool = inRange.length ? inRange : candidates;
  const best = pool.reduce((b, c) => (Math.abs(Math.log2(c / mid)) < Math.abs(Math.log2(b / mid)) ? c : b), pool[0]);
  return Math.round(Math.max(lo, Math.min(hi, best)));
}

export function remixProject(
  project: Project, targetGenreId: string, seed: number,
  banks?: BankFinder,
): RemixResult {
  const genre = genreById(targetGenreId);
  const rng = new Rng(seed >>> 0 || 1);
  const mood = project.mood ?? 'sombre';
  const lines: string[] = [];

  // Kit cible : nouveaux sons, ids réutilisés par rôle quand possible
  // (les notes mélodiques et le routage ne bougent pas), rôles manquants
  // ajoutés, anciennes pistes batterie sans équivalent retirées avec
  // leurs notes (dites dans le rapport, jamais en silence).
  const oldDrums = project.tracks.filter((t) => t.kind === 'drum');
  const usedOld = new Set<string>();
  const newKit: Track[] = buildKit(genre, mood, rng).map((t) => {
    const match = oldDrums.find((o) => o.role === t.role && !usedOld.has(o.id));
    if (match) {
      usedOld.add(match.id);
      return { ...t, id: match.id, mixer: { ...match.mixer, lockedFxParams: match.mixer.lockedFxParams } };
    }
    return t;
  });
  const removedDrums = oldDrums.filter((t) => !usedOld.has(t.id));
  // Banques installées (lot pcfix) : le kit/basse du genre cible
  // prennent l'enregistré comme une génération normale, sinon un
  // remix après installation des packs repartait en synthèse.
  const kitName = recordedKit(newKit, genre.id, banks);
  const nonDrums = project.tracks.filter((t) => t.kind !== 'drum');

  // Basse cible : patch du genre, même id, ligne régénérée plus bas.
  const oldBass = nonDrums.find((t) => t.role === 'bass');
  const newBass = makeBass(genre, mood, rng);
  const bassName = recordedBass(newBass, banks, rng);
  const tracks: Track[] = [
    ...newKit,
    ...nonDrums.map((t) => (oldBass && t.id === oldBass.id
      ? { ...newBass, id: t.id, mixer: { ...t.mixer, lockedFxParams: t.mixer.lockedFxParams } }
      : t)),
  ];
  if (!oldBass) tracks.push(newBass);

  const removedIds = new Set(removedDrums.map((t) => t.id));
  const patterns = project.patterns.map((pt) => ({
    ...pt,
    notes: Object.fromEntries(
      Object.entries(pt.notes).filter(([id]) => !removedIds.has(id)),
    ),
  }));
  // nouvelles pistes batterie/basse : entrées de notes vides, remplies par redo*
  for (const pt of patterns) {
    for (const t of tracks) pt.notes[t.id] = pt.notes[t.id] ?? [];
  }

  const bpm = remixBpm(project.bpm, genre);
  const swing = Math.round((genre.swing[0] + genre.swing[1]) / 2);
  let next: Project = {
    ...project,
    id: `${project.id}_remix_${genre.id}`,
    name: `${project.name.replace(/ \(remix [^)]+\)$/, '')} (remix ${genre.name})`,
    genre: genre.id,
    bpm,
    swing,
    tracks,
    patterns,
    updatedAt: Date.now(),
    crew: project.crew ? {
      ...project.crew,
      seed,
      vision: undefined,
      tournament: undefined,
      veto: undefined,
      review: undefined,
      signatureApplied: undefined,
    } : project.crew,
  };

  // Batterie et basse du genre cible, sur les accords d'origine.
  next = redoDrums(next, genre, rng.fork(), {});
  next = redoBass(next, genre, rng.fork(), {});

  // Réarrangement : forme du genre cible, patterns existants mappés
  // A = hook/drop (ou premier), B = couplet (ou second/premier).
  const hookPattern = next.patterns.find((pt) => pt.part === 'hook' || pt.part === 'drop') ?? next.patterns[0];
  const versePattern = next.patterns.find((pt) => pt.part === 'verse' || pt.part === 'bridge')
    ?? next.patterns.find((pt) => pt.id !== hookPattern.id) ?? hookPattern;
  const roleIds = (roles: string[]) => next.tracks.filter((t) => roles.includes(t.role)).map((t) => t.id);
  const sections: Section[] = genre.structure.map((tpl) => {
    const section = newSection(
      tpl.name,
      tpl.pattern === 'A' ? hookPattern.id : versePattern.id,
      tpl.bars,
      roleIds(tpl.mute),
    );
    section.fx = { ...(tpl.fx ?? {}) };
    return section;
  });
  next = { ...next, sections };

  lines.push(
    `Remix ${genre.name} : identité gardée (tonalité, accords, mélodie, nappes, chops note pour note), `
    + `kit et patterns batterie du genre cible, basse ${genre.bass.style} régénérée sur tes accords, `
    + `tempo ${project.bpm} → ${bpm} BPM, swing ${swing} %, structure réarrangée en ${sections.length} sections (${sections.map((s) => s.name).join(' → ')}).`,
  );
  if (kitName || bassName) {
    lines.push(`Enregistré pris dans tes banques : ${[kitName ? `kit « ${kitName} »` : '', bassName ? `basse « ${bassName} »` : ''].filter(Boolean).join(', ')}.`);
  }
  if (removedDrums.length) {
    lines.push(`Pistes batterie sans équivalent en ${genre.name}, retirées : ${removedDrums.map((t) => t.name).join(', ')} (l’original reste récupérable par undo).`);
  }
  return { project: next, lines };
}
