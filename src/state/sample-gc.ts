// Purge des samples orphelins d'IndexedDB (audit R7).
//
// Un sample peut être partagé entre plusieurs projets : supprimer un sample
// ou un projet ne doit jamais effacer l'audio qu'un autre projet utilise
// encore. La règle est donc prudente : on ne supprime que ce qui est
// prouvablement orphelin — référencé par aucun projet enregistré, absent de
// la bibliothèque ouverte, de l'historique undo/redo et des bibliothèques
// stagées d'une génération en cours. Au moindre doute (un projet enregistré
// illisible, dont on ne peut pas énumérer les références), on ne purge rien.
//
// La logique est pure et reçoit ses accès au stockage en paramètres, pour
// être testée en Node avec de faux projets — dont le cas critique du sample
// partagé entre deux projets.

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/**
 * Les ids de samples qu'un projet référence : sa bibliothèque, les pistes
 * (sampler ou batterie remplacée par un sample) et le disque diggé gardé
 * dans les métadonnées de l'équipe. Renvoie null si la forme du projet ne
 * permet pas d'énumérer ses références de façon sûre (projet corrompu ou
 * d'une version inconnue) : l'appelant doit alors renoncer à purger.
 */
export function referencedSampleIds(project: unknown): Set<string> | null {
  if (!isRecord(project)) return null;
  const ids = new Set<string>();
  if (project.library !== undefined) {
    if (!Array.isArray(project.library)) return null;
    for (const id of project.library) {
      if (typeof id !== 'string') return null;
      if (id) ids.add(id);
    }
  }
  if (!Array.isArray(project.tracks)) return null;
  for (const track of project.tracks) {
    if (!isRecord(track)) return null;
    if (track.sampleId !== undefined) {
      if (typeof track.sampleId !== 'string') return null;
      if (track.sampleId) ids.add(track.sampleId);
    }
    // piste audio/voix : clips, takes (comping) et gel référencent des samples
    const audio = track.audio;
    if (audio !== undefined) {
      if (!isRecord(audio)) return null;
      for (const key of ['clips', 'takes'] as const) {
        const list = audio[key];
        if (list === undefined) continue;
        if (!Array.isArray(list)) return null;
        for (const item of list) {
          if (!isRecord(item)) return null;
          if (item.sampleId !== undefined) {
            if (typeof item.sampleId !== 'string') return null;
            if (item.sampleId) ids.add(item.sampleId);
          }
        }
      }
    }
    if (track.frozen !== undefined) {
      if (!isRecord(track.frozen)) return null;
      if (track.frozen.sampleId !== undefined) {
        if (typeof track.frozen.sampleId !== 'string') return null;
        if (track.frozen.sampleId) ids.add(track.frozen.sampleId);
      }
    }
  }
  if (project.crew !== undefined) {
    if (!isRecord(project.crew)) return null;
    if (project.crew.dig !== undefined) {
      if (!isRecord(project.crew.dig)) return null;
      const digId = project.crew.dig.sampleId;
      if (digId !== undefined) {
        if (typeof digId !== 'string') return null;
        if (digId) ids.add(digId);
      }
    }
  }
  return ids;
}

/**
 * Les ids stockés qui ne sont ni référencés ni protégés. `referenced` vaut
 * null quand un projet enregistré est illisible : rien n'est orphelin de
 * façon prouvable, on renvoie une liste vide.
 */
export function orphanSampleIds(
  storedIds: readonly string[],
  referenced: ReadonlySet<string> | null,
  protectedIds: ReadonlySet<string> | null,
): string[] {
  if (referenced === null || protectedIds === null) return [];
  return storedIds.filter((id) => !referenced.has(id) && !protectedIds.has(id));
}

export interface SampleGcDeps {
  /** ids de tous les samples présents dans le stockage */
  listStoredSampleIds(): Promise<string[]>;
  /** tous les projets enregistrés, tels quels (non normalisés) */
  listStoredProjects(): Promise<unknown[]>;
  /** efface ces samples du stockage */
  deleteStoredSamples(ids: string[]): Promise<void>;
  /**
   * ids à ne jamais effacer, relus au moment de l'appel : bibliothèque
   * ouverte, projet ouvert et son historique undo/redo, bibliothèques
   * stagées d'une génération en cours. Null si ces protections ne peuvent
   * pas être énumérées de façon sûre : on ne purge alors rien.
   */
  protectedSampleIds(): ReadonlySet<string> | null;
}

/**
 * Un balayage : énumère les références de tous les projets enregistrés,
 * puis efface les samples stockés que rien ne référence ni ne protège.
 * Les protections sont relues juste avant l'effacement, pour qu'un sample
 * revenu dans la bibliothèque ouverte pendant le balayage (import, undo…)
 * soit épargné. Renvoie les ids effacés.
 */
export async function sweepOrphanSamples(deps: SampleGcDeps): Promise<string[]> {
  const [storedIds, projects] = await Promise.all([deps.listStoredSampleIds(), deps.listStoredProjects()]);
  if (storedIds.length === 0) return [];
  const referenced = new Set<string>();
  for (const project of projects) {
    const ids = referencedSampleIds(project);
    if (ids === null) return []; // un projet illisible peut référencer n'importe quoi : on garde tout
    for (const id of ids) referenced.add(id);
  }
  const orphans = orphanSampleIds(storedIds, referenced, deps.protectedSampleIds());
  if (orphans.length === 0) return [];
  // dernier contrôle, au plus près de l'effacement
  const stillOrphans = orphanSampleIds(orphans, referenced, deps.protectedSampleIds());
  if (stillOrphans.length === 0) return [];
  await deps.deleteStoredSamples(stillOrphans);
  return stillOrphans;
}
