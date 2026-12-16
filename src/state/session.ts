// Glue between the store, the audio engine, the agents and storage:
// autosave, opening projects, running the crew (local or Claude).

import type { Project } from '../core/types';
import { newProject, normalizeProject } from '../core/project';
import type { PlayMode } from '../core/timeline';
import { engine } from '../audio/engine/engine';
import { renderProject } from '../audio/engine/render';
import { samples, SampleStore } from '../audio/samples';
import { banks } from '../audio/banks';
import { interpretPrompt, produceBeat, reviseBeat } from '../agents/producer';
import { biasFor, crewTastePrompt, emptyTaste, feedbackFor, mergeTaste, normalizeTaste, recordCorrection, recordFeedback, recordManualLocks, verdictFor, type Taste } from '../agents/taste';
import { abortable, type AgentContext, type Brief } from '../agents/types';
import type { ClaudeCrew } from '../agents/claude/crew';
import type { Workspace } from '../agents/claude/tools';
import { ensureTrainedData } from '../agents/trained-data';
import { useStore } from './store';
import { FailureGate, SerialQueue } from './autosave';
import { db, ProjectConflictError } from './db';
import { referencedSampleIds, sweepOrphanSamples } from './sample-gc';
import { unpackProject } from './files';
import { confirmAction, DEMO } from '../platform';
import { loadSecretAiKey, loadSecretKey, setSecretSaveErrorHandler } from './settings';
import { initSecureStore, secretStoreKind } from '../platform';
import { describeReference } from '../audio/reference';
import { normalizeEffectsRackState, restoreLockedEffects } from '../integration/effects-rack';
import { quarantineRaw } from './quarantine';

let saveTimer: ReturnType<typeof setTimeout> | null = null;
const savedSampleVersions = new Map<string, number>();
let run: AbortController | null = null;
let crew: ClaudeCrew | null = null;
/**
 * Le module de la crew Claude (SDK Anthropic + zod, plusieurs centaines de
 * Ko) n'est chargé qu'au premier usage du mode Claude : en mode 100 % local,
 * il n'est ni téléchargé ni parsé. Le chunk reste un fichier local de
 * dist/, donc chargeable hors ligne (Android, Electron en file://).
 */
let crewModule: typeof import('../agents/claude/crew') | null = null;

async function loadCrewModule(): Promise<typeof import('../agents/claude/crew')> {
  crewModule ??= await import('../agents/claude/crew');
  return crewModule;
}
let crewProjectId = '';
/** saves run one at a time, in order: a slow save never lands after a newer one */
const saveQueue = new SerialQueue();
/** one visible warning per failure streak, not one per edit */
const saveFailures = new FailureGate();
/**
 * > 0 while a staged sample library is being swapped in: the samples
 * subscriber must not rewrite the outgoing project's library (nor schedule
 * a save of that intermediate state) in the middle of the swap.
 */
let sampleSwapDepth = 0;
/**
 * Bibliothèques stagées d'une génération ou d'une ouverture en cours :
 * leurs samples sont protégés de la purge des orphelins (audit R7), même
 * s'ils ne sont encore référencés par aucun projet enregistré.
 */
const activeStagedStores = new Set<SampleStore>();

/**
 * Modifications non encore sauvegardées (garde multi-onglet P1-2) : le
 * flush pagehide/visibility ne part que si cet onglet a réellement
 * modifié le projet depuis sa dernière sauvegarde/chargement. Un onglet
 * propre mais périmé ne réécrit donc jamais le projet par-dessus la
 * version plus récente d'un autre onglet (et db.ts refuserait de toute
 * façon une base périmée, en conservant la version locale en conflit).
 */
let projectDirty = false;
/** Projet explicitement ouvert/importé : sa première sauvegarde écrase l'existant. */
let forceSaveProjectId: string | null = null;

function markClean(): void {
  projectDirty = false;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
}

/** Flush immédiat de l'autosave (fermeture/masquage : ne pas perdre 1,2 s de travail). */
export function flushSave(): void {
  if (!projectDirty) return; // état inchangé/périmé : ne rien réécrire
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  void saveNow();
}

function scheduleSave(): void {
  if (!db.available()) return;
  projectDirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow(), 1200);
}

/**
 * Saves the open project and its samples. Queued behind any save already
 * running (calls that pile up while one waits share it, since it reads the
 * state when it starts). Never rejects: a failure is reported by toast,
 * once per streak, instead of vanishing into the console.
 */
export function saveNow(): Promise<void> {
  if (!db.available() || !projectDirty) return Promise.resolve();
  return saveQueue.runCoalesced(saveOnce);
}

async function saveOnce(): Promise<void> {
  if (!db.available()) return;
  try {
    // project and library are captured together, so the pair saved is
    // always consistent even if a transition happens during the awaits
    const project = useStore.getState().project;
    const entries = samples.entries();
    const changed = entries.filter((e) => savedSampleVersions.get(e.meta.id) !== e.version);
    // Projet (enveloppe A/B) + samples modifiés en une seule transaction,
    // garde multi-onglet par révision de base : jamais un projet sauvegardé
    // pointant sur un sample pas encore écrit, jamais un onglet périmé qui
    // écrase la version plus récente d'un autre onglet.
    // Force à usage unique (résidu vague 5) : désarmée dès la première
    // tentative, succès OU échec — un échec (quota, conflit…) ne laisse
    // pas un écrasement forcé armé pour une sauvegarde ultérieure.
    const force = forceSaveProjectId === project.id;
    if (force) forceSaveProjectId = null;
    await db.saveProjectAndSamples(
      project,
      changed.map((e) => ({ meta: e.meta, data: e.data })),
      force ? { force: true } : {},
    );
    // Propre seulement si le projet n'a pas encore changé pendant l'écriture.
    if (useStore.getState().project === project) projectDirty = false;
    for (const e of changed) {
      // only mark it saved if the live entry is still the one just written;
      // a library swapped or edited meanwhile will be saved by the next run
      const current = samples.get(e.meta.id);
      if (current && current.version === e.version) savedSampleVersions.set(e.meta.id, e.version);
    }
    // a save that started before a project change must not claim the
    // "reopen this one" slot for the project that is no longer open
    const st = useStore.getState();
    if (st.project.id === project.id && st.settings.lastProjectId !== project.id) {
      st.setSettings({ lastProjectId: project.id });
    }
    saveFailures.reset();
  } catch (e) {
    console.warn('autosave failed', e);
    // Conflit multi-onglet : l'état reste « dirty » pour que les prochaines
    // modifications (et le flush de fermeture) continuent de mettre à jour
    // le slot conflit récupérable, sans jamais toucher au slot courant.
    if (saveFailures.shouldReport()) {
      useStore.getState().toast(
        e instanceof ProjectConflictError
          ? (e.conflictSlot === 'kept-existing'
            ? '⚠️ Ce projet a été modifié plus récemment dans un autre onglet, et le slot de conflit contient déjà la version d’un autre onglet périmé : elle est conservée telle quelle, ta version ici n’y a pas été stockée. Récupère ou efface d’abord la version en conflit depuis Projet → Mes projets, puis réessaie — en attendant, n’écrase rien et garde cet onglet ouvert.'
            : '⚠️ Ce projet a été modifié plus récemment dans un autre onglet : sa version n’a pas été écrasée. Ta version ici est conservée et récupérable depuis Projet → Mes projets (« Récupérer la version en conflit »).')
          : 'Sauvegarde automatique impossible : ton travail n’est peut-être pas enregistré sur l’appareil. Vérifie l’espace disponible.',
        'error',
      );
    }
  }
}

/**
 * Starts playback and surfaces a failure (context refused, bank unreadable)
 * as a toast instead of an unhandled rejection. Every fire-and-forget
 * play() in the UI and the session goes through here.
 */
export function startPlayback(mode: PlayMode, patternId: string | undefined, fromStep = 0, countIn = 0): void {
  void engine.play(mode, patternId, fromStep, countIn).catch((e: unknown) => {
    console.error('playback failed', e);
    const detail = e instanceof Error ? e.message : String(e);
    useStore.getState().toast(`Lecture impossible : ${detail}`, 'error');
  });
}

/**
 * Swaps a staged library into the live one. Synchronous and guarded: the
 * samples subscriber stays quiet during the swap, so the outgoing project
 * is never rewritten with the incoming library. `alreadySaved` lists the
 * entries whose audio is known to be in the database already.
 */
function commitSamples(staged: SampleStore, alreadySaved: Map<string, number> = new Map()): void {
  sampleSwapDepth++;
  try {
    samples.replaceAll(staged.entries());
    savedSampleVersions.clear();
    for (const [id, version] of alreadySaved) savedSampleVersions.set(id, version);
  } finally {
    sampleSwapDepth--;
  }
  useStore.getState().bumpSamples();
}

/**
 * Les ids de samples à ne jamais purger : la bibliothèque ouverte, le
 * projet ouvert et tout son historique undo/redo (un sample supprimé de la
 * bibliothèque mais encore référencé par un état annulable doit pouvoir
 * revenir), et les bibliothèques stagées en cours. Null si une de ces
 * sources est illisible : dans le doute, on conserve tout.
 */
function protectedSampleIds(): Set<string> | null {
  const st = useStore.getState();
  const ids = new Set<string>(samples.list().map((m) => m.id));
  for (const store of activeStagedStores) for (const m of store.list()) ids.add(m.id);
  for (const project of [st.project, ...st.past, ...st.future]) {
    const refs = referencedSampleIds(project);
    if (refs === null) return null;
    for (const id of refs) ids.add(id);
  }
  return ids;
}

let purgeInFlight: Promise<string[]> | null = null;

/**
 * Balayage des samples orphelins d'IndexedDB (audit R7) : efface les
 * samples stockés que plus aucun projet enregistré ne référence — un
 * sample partagé entre projets survit donc à la suppression d'un seul —
 * et que rien de vivant ne protège (voir protectedSampleIds). Sérialisé
 * avec l'autosave pour ne jamais croiser une écriture de projet. Une
 * demande pendant un balayage en cours attend sa fin puis relance un
 * balayage frais : celui en cours a pu lire les projets avant la
 * suppression qui motive la demande. Renvoie les ids effacés.
 */
export function purgeOrphanSamples(): Promise<string[]> {
  if (!db.available()) return Promise.resolve([]);
  if (purgeInFlight) return purgeInFlight.catch(() => [] as string[]).then(() => purgeOrphanSamples());
  let purged: string[] = [];
  const run = saveQueue.run(async () => {
    purged = await sweepOrphanSamples({
      listStoredSampleIds: () => db.listSampleIds(),
      listStoredProjects: () => db.listAllProjects(),
      deleteStoredSamples: (ids) => db.deleteSamples(ids).then(() => undefined),
      protectedSampleIds,
    });
    for (const id of purged) savedSampleVersions.delete(id);
  });
  purgeInFlight = run.then(
    () => {
      purgeInFlight = null;
      return purged;
    },
    (e: unknown) => {
      purgeInFlight = null;
      throw e;
    },
  );
  return purgeInFlight;
}

/**
 * Supprime un sample de la bibliothèque ouverte, enregistre le projet sans
 * lui, puis purge son audio du stockage s'il est devenu orphelin. S'il est
 * encore référencé par un autre projet (ou par l'historique undo/redo), il
 * reste sur l'appareil : 'kept'. Jamais de perte silencieuse.
 */
export async function deleteSampleFromLibrary(id: string): Promise<'purged' | 'kept' | 'absent'> {
  samples.remove(id);
  savedSampleVersions.delete(id);
  if (!db.available()) return 'absent';
  await saveNow();
  const purged = await purgeOrphanSamples();
  if (purged.includes(id)) return 'purged';
  const stored = await db.listSampleIds();
  return stored.includes(id) ? 'kept' : 'absent';
}

/**
 * Supprime un projet enregistré (pas celui qui est ouvert), puis purge les
 * samples devenus orphelins. Ceux qu'un autre projet partage survivent.
 * Renvoie le nombre de samples purgés.
 */
export async function deleteStoredProject(id: string): Promise<number> {
  if (useStore.getState().project.id === id) throw new Error('Ce projet est ouvert : ouvre-en un autre avant de le supprimer.');
  await saveNow();
  await db.deleteProject(id);
  const st = useStore.getState();
  if (st.settings.lastProjectId === id) st.setSettings({ lastProjectId: undefined });
  const purged = await purgeOrphanSamples();
  return purged.length;
}

/** Wires everything once at startup. */
export async function boot(): Promise<void> {
  const bootProject = useStore.getState().project;
  engine.bind(() => useStore.getState().project);
  engine.subscribe(() => useStore.getState().setTransport(
    engine.playing, engine.paused, engine.cue?.step ?? -1, engine.cue?.mode ?? null,
  ));
  useStore.subscribe((s, prev) => {
    if (s.project !== prev.project) {
      engine.sync(s.project);
      scheduleSave();
    }
    if (s.settings.metronome !== prev.settings.metronome) engine.metronome = s.settings.metronome;
  });
  samples.subscribe(() => {
    // a staged library being swapped in: the project that owns it is
    // replaced right after, in the same synchronous step
    if (sampleSwapDepth > 0) return;
    const st = useStore.getState();
    st.bumpSamples();
    const ids = samples.list().map((m) => m.id);
    const lib = st.project.library ?? [];
    if (ids.length !== lib.length || ids.some((id) => !lib.includes(id))) {
      st.replaceProject({ ...st.project, library: ids }, { history: false });
    }
    scheduleSave();
  });
  engine.metronome = useStore.getState().settings.metronome;
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushSave();
      // retour au premier plan : relance un contexte suspendu par le
      // système pendant la lecture (jamais une pause utilisateur)
      else engine.onVisible();
    });
  }
  // the list of imported sound banks (their files are read when a track plays them)
  void banks.init();
  // Restaurer le projet AVANT le coffre de clés : la fenêtre où le shell
  // affiche le projet par défaut doit être la plus courte possible, et
  // sessionReady bloque les surfaces BeatCrew jusque-là (UnifiedApp).
  const last = useStore.getState().settings.lastProjectId;
  try {
    if (db.available() && last) {
      const p = await Promise.race([
        db.loadProject(last),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('délai de restauration dépassé (8 s)')), 8000)),
      ]);
      const current = useStore.getState().project;
      const untouched = current.id === bootProject.id && current.updatedAt === bootProject.updatedAt;
      if (p && untouched) await openProject(normalizeProject(p), { fromDb: true });
      else if (p && !untouched) {
        // L'utilisateur a déjà commencé autre chose : ne jamais écraser.
        useStore.getState().toast('Ton dernier projet est toujours dans Projet → Mes projets ; je n’ai pas écrasé ce que tu venais de commencer.', 'info');
      }
    }
  } catch (e) {
    console.warn('could not reopen the last project', e);
    // Bannière d'échec de session : jamais d'écran bloqué ni de perte silencieuse.
    useStore.getState().toast('Ton dernier projet n’a pas pu être rouvert automatiquement. Il reste dans Projet → Mes projets ; rien n’a été écrasé.', 'error');
  } finally {
    useStore.getState().setSessionReady(true);
  }
  try {
    await initSecureStore();
  // Le coffre a refusé la clé : le dire, ne jamais rebascule en clair (S4).
  setSecretSaveErrorHandler(() =>
    useStore.getState().toast('La clé API n’a pas pu être enregistrée dans le coffre du système. Elle reste utilisable pour cette session, mais ne sera pas gardée après fermeture.', 'error'),
  );
  const stored = await loadSecretKey(useStore.getState().settings.clearKeyConsent);
  if (stored) {
    // Migration douce Linux basic_text (audit S4) : une clé obfusquée par une
    // version précédente continue de marcher ; le consentement est présumé
    // pour cette clé existante, l'avertissement reste affiché en permanence
    // dans les réglages, et l'utilisateur peut l'effacer d'un clic.
    const grandfather = secretStoreKind() === 'basic' && useStore.getState().settings.clearKeyConsent === undefined;
    useStore.getState().setSettings(grandfather ? { apiKey: stored, clearKeyConsent: true } : { apiKey: stored });
    if (grandfather) {
      useStore.getState().toast('Ton trousseau Linux est indisponible : ta clé API n’est qu’obfusquée sur cet appareil, pas chiffrée. Détails dans Projet → Réglages.', 'error');
    }
  } else if (useStore.getState().settings.apiKey) useStore.getState().setSettings({}); // moves a clear-text key into the secure store (or keeps it clear only with consent)
  const storedAiKey = await loadSecretAiKey(useStore.getState().settings.aiClearKeyConsent);
  if (storedAiKey) {
    const grandfatherAi = secretStoreKind() === 'basic' && useStore.getState().settings.aiClearKeyConsent === undefined;
    useStore.getState().setSettings(grandfatherAi ? { aiApiKey: storedAiKey, aiClearKeyConsent: true } : { aiApiKey: storedAiKey });
  } else if (useStore.getState().settings.aiApiKey) useStore.getState().setSettings({});
  // Purge des samples orphelins laissés par les sessions précédentes
  // (audit R7), sans bloquer le démarrage. Prudente par construction :
  // tout ce qu'un projet enregistré, le projet ouvert, son historique ou
  // une génération en cours référence est conservé.
  } catch (e) {
    // Coffre/clés illisibles : l'app reste utilisable, mais jamais en
    // silence — l'utilisateur doit savoir que ses clés ne sont pas chargées.
    console.warn('coffre de clés indisponible au démarrage', e);
    useStore.getState().toast('Le coffre de clés n’a pas pu être lu : tes clés API ne sont pas chargées pour cette session. Tes projets ne sont pas touchés ; réessaie en rouvrant l’app.', 'error');
  }
  void purgeOrphanSamples().catch((e: unknown) => console.warn('purge des samples orphelins impossible', e));
}

/**
 * Loads a project's samples from the database into a staged library. The
 * live library is untouched until the caller commits the staged one, so a
 * load that fails halfway leaves the open project exactly as it was.
 */
async function loadSamplesFor(p: Project): Promise<{ staged: SampleStore; alreadySaved: Map<string, number>; missing: string[] }> {
  const staged = new SampleStore();
  const alreadySaved = new Map<string, number>();
  const missing: string[] = [];
  const ids = new Set([...(p.library ?? []), ...p.tracks.map((t) => t.sampleId).filter((x): x is string => !!x)]);
  for (const id of ids) {
    const rec = await db.loadSample(id).catch(() => undefined);
    if (rec) {
      staged.add({ sampleRate: rec.sampleRate, channels: rec.channels }, { ...rec.meta });
      alreadySaved.set(id, 1);
    } else {
      missing.push(id);
    }
  }
  return { staged, alreadySaved, missing };
}

export async function openProject(p: Project, opts: { fromDb?: boolean; staged?: SampleStore } = {}): Promise<void> {
  // stage the incoming library first: until it is ready, the open project
  // (and its playback) stays intact
  let staged = opts.staged;
  let alreadySaved = new Map<string, number>();
  if (staged) activeStagedStores.add(staged);
  try {
    if (opts.fromDb && db.available()) {
      let missing: string[] = [];
      ({ staged, alreadySaved, missing } = await loadSamplesFor(p));
      activeStagedStores.add(staged);
      if (missing.length) {
        // Jamais de perte silencieuse : le projet s'ouvre, mais les pistes
        // concernées sonneront muettes tant que l'audio n'est pas réimporté.
        useStore.getState().toast(
          `${missing.length} sample(s) de ce projet sont introuvables sur l’appareil : les pistes concernées resteront muettes. Réimporte l’audio ou restaure un backup.`,
          'error',
        );
      }
    }
    engine.stop();
    if (staged) commitSamples(staged, alreadySaved);
  } finally {
    if (opts.staged) activeStagedStores.delete(opts.staged);
    if (staged) activeStagedStores.delete(staged);
  }
  const st = useStore.getState();
  st.replaceProject(p, { history: false });
  useStore.setState({ past: [], future: [], patternId: p.patterns[0].id, selectedTrackId: p.tracks[0]?.id ?? null, page: 0 });
  crew = null;
  // Projet ouvert = projet à rouvrir au prochain démarrage, même sans
  // modification (l'autosave d'un état inchangé ne part plus).
  if (st.settings.lastProjectId !== p.id) st.setSettings({ lastProjectId: p.id });
  if (opts.fromDb) {
    // Chargé depuis le disque : propre, base de révision mémorisée par db.
    // Le subscriber a programmé un autosave sur le replaceProject : l'annuler,
    // sinon un flush réécrirait un état inchangé (rotation previous inutile).
    forceSaveProjectId = null;
    markClean();
  } else {
    // Ouverture explicite (import, nouveau projet, idée CrewOS…) : la
    // première sauvegarde peut remplacer un enregistrement de même id.
    forceSaveProjectId = p.id;
    scheduleSave();
  }
}

export async function newEmptyProject(): Promise<void> {
  await openProject(newProject(), { staged: new SampleStore() });
  useStore.getState().clearLog();
}

export async function openStoredProject(id: string): Promise<void> {
  await saveNow();
  const p = await db.loadProject(id);
  if (!p) throw new Error('Projet introuvable');
  await openProject(normalizeProject(p), { fromDb: true });
}

/**
 * Récupère la version d'un onglet périmé conservée dans le slot conflit :
 * ouverte en COPIE (nouvel id), pour ne rien écraser d'aucun côté. Le slot
 * conflit n'est effacé qu'une fois la copie réellement sauvegardée.
 */
export async function recoverProjectConflict(id: string): Promise<void> {
  await saveNow();
  const conflict = await db.loadProjectConflict(id);
  if (!conflict) throw new Error('Aucune version en conflit conservée pour ce projet.');
  const copy: Project = {
    ...normalizeProject(conflict.project),
    id: `projet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    name: `${conflict.project.name} (version en conflit)`,
    updatedAt: Date.now(),
  };
  await openProject(copy, { fromDb: true });
  // openProject(fromDb) a marqué propre : la copie doit au contraire être
  // sauvegardée sous son nouvel id avant d'effacer le slot conflit.
  forceSaveProjectId = copy.id;
  scheduleSave();
  await saveNow();
  if (projectDirty) {
    throw new Error('La copie de récupération n’a pas pu être sauvegardée : le slot conflit est conservé, réessaie.');
  }
  // N'effacer que le conflit effectivement lu : s'il a changé depuis
  // (autre onglet), le conserver et le dire, la copie reste récupérée.
  const cleared = await db.clearProjectConflict(id, {
    writerId: conflict.writerId, savedAt: conflict.savedAt, baseRevision: conflict.baseRevision,
  });
  useStore.getState().toast(cleared
    ? `Version en conflit récupérée en copie : « ${copy.name} ». La version la plus récente reste intacte dans Mes projets.`
    : `Version en conflit récupérée en copie : « ${copy.name} ». Attention : le slot de conflit a changé depuis sa lecture, il est conservé tel quel dans Mes projets.`,
  cleared ? 'info' : 'error');
}

export async function importProject(bytes: Uint8Array): Promise<void> {
  // unpacking (and staging its samples) happens before anything live is
  // touched: a corrupt file leaves the open project intact
  const { project, samples: list } = unpackProject(bytes);
  const staged = new SampleStore();
  for (const s of list) staged.add(s.data, { ...s.meta });
  await openProject(project, { staged });
}

/**
 * What the agents work with. `store` is the live library by default; a
 * generation passes a staged one, so the samples it presses (and the
 * renders it listens to) stay out of the open project until the new beat
 * has succeeded and the library is swapped in.
 */
function agentContext(signal: AbortSignal | undefined, store: SampleStore = samples): AgentContext {
  const st = useStore.getState();
  return {
    samples: store,
    signal,
    banks: st.settings.useBanks && banks.list().length ? banks.finder() : undefined,
    // un rendu d'écoute ne bloque plus l'annulation (audit R8) : l'attente
    // se termine dès l'arrêt demandé, le résultat tardif est ignoré
    render: (p, o) => abortable(renderProject(p, { ...o, samples: store }), signal),
    log: (agent, kind, text, detail, ai) => st.pushLog({ agent, kind, text, detail, ...(ai ? { ai } : {}) }),
  };
}

export function stopCrew(): void {
  // le dire tout de suite : une phase synchrone peut encore retarder
  // l'effet de l'annulation de quelques instants (audit R8)
  if (useStore.getState().busy) useStore.getState().setBusy(true, 'Arrêt en cours…');
  run?.abort();
}

function claudeReady(): boolean {
  const s = useStore.getState().settings;
  return !DEMO && s.agentMode === 'claude' && !!s.apiKey;
}

function gatewayReady(): boolean {
  const s = useStore.getState().settings;
  return !DEMO && s.agentMode === 'gateway' && s.aiGatewayEnabled && !!s.aiModel.trim();
}

/**
 * AI Gateway hybride branché aux outils des 12 agents. Maestro orchestre,
 * chaque outil est permissionné par rôle, les actions destructives demandent
 * approbation, tout le cycle tient dans un seul undo. Si le modèle local ou
 * gratuit ne gère pas les outils, l'erreur remonte et l'équipe locale reste
 * disponible immédiatement.
 */
async function askGatewayCrew(text: string, ctx: AgentContext): Promise<void> {
  const st = useStore.getState();
  const settings = st.settings;
  const [{ runAiToolLoop }, { agentSystemPrompt, createAgentToolExecutor }] = await Promise.all([
    import('../integration/ai-tool-loop'),
    import('../integration/agent-tools'),
  ]);
  const ws: Workspace = {
    project: st.project,
    ctx,
    growth: { tracks: 0, patterns: 0, notes: 0 },
    commit: (p) => {
      ws.project = p;
      useStore.getState().replaceProject(p, { history: false });
    },
  };
  const audit: Array<{ agent: 'producer'; tool: string; ok: boolean; detail: string; at: string }> = [];
  const executor = createAgentToolExecutor({
    agent: 'producer',
    workspace: ws,
    autonomy: settings.autonomyLevel >= 3 ? 'autonome' : settings.autonomyLevel <= 1 ? 'prudent' : 'equilibre',
    audit,
    approve: ({ label, destructive }) => confirmAction(
      `${destructive ? 'Action destructive' : 'Action agent'} demandée par Maestro : ${label}\n\nApprouver ? Un undo unique pourra annuler tout le cycle.`,
    ),
  });
  st.replaceProject({ ...st.project }, { history: true });
  st.pushLog({ agent: 'producer', kind: 'start', text: `AI Gateway hybride : « ${text} »`, ai: true });
  let result: Awaited<ReturnType<typeof runAiToolLoop>>;
  try {
    result = await runAiToolLoop({
    config: {
      enabled: settings.aiGatewayEnabled,
      policy: settings.aiPolicy,
      provider: settings.aiProvider,
      baseUrl: settings.aiBaseUrl,
      model: settings.aiModel,
    },
    apiKey: settings.aiApiKey,
    system: agentSystemPrompt('producer', crewTastePrompt(loadTaste(), st.project.genre ?? '')),
    prompt: text,
    sensitivity: 'personal',
    heavy: true,
    executor,
    maxIterations: 8,
    maxToolCalls: 32,
    maxTokens: 8192,
    signal: ctx.signal,
    });
  } finally {
    // L'audit des outils réellement exécutés est journalisé même si la
    // boucle échoue ensuite : le fil ne perd jamais un fait.
    for (const entry of audit) {
      st.pushLog({
        agent: 'producer',
        kind: entry.ok ? 'tool' : 'warn',
        text: `${entry.tool} — ${entry.detail.slice(0, 180)}`,
        ai: true,
      });
    }
  }
  st.pushLog({
    agent: 'producer',
    kind: 'done',
    text: result.text || 'Cycle AI Gateway terminé.',
    detail: `Provenance ${result.provenance} · modèle ${result.model} · ${result.iterations} itération(s)${result.truncated ? ' · plafond atteint' : ''}`,
    ai: true,
  });
}

async function getCrew(ctx: AgentContext): Promise<ClaudeCrew> {
  // la crew et les modèles entraînés (ses outils lancent les moteurs locaux)
  // se chargent en parallèle, au premier usage du mode Claude
  const [{ ClaudeCrew }] = await Promise.all([loadCrewModule(), ensureTrainedData()]);
  const st = useStore.getState();
  const s = st.settings;
  const ws: Workspace = {
    project: st.project,
    ctx,
    commit: (p) => {
      ws.project = p;
      useStore.getState().replaceProject(p, { history: false });
    },
  };
  const cfg = {
    apiKey: s.apiKey,
    model: s.model,
    specialistModel: s.specialistModel,
    effort: s.effort,
    specialistEffort: s.specialistEffort,
    maxTurns: s.maxTurns,
    maxCostPerRequestUsd: s.maxCostPerRequestUsd,
  };
  if (!crew || crewProjectId !== st.project.id) {
    crew = new ClaudeCrew(cfg, ws);
    crewProjectId = st.project.id;
    crew.onUsage = (u) => useStore.getState().setUsage(u);
  } else {
    crew.setWorkspace(ws);
    // les réglages ont pu changer depuis la création de l'équipe (plafond compris)
    crew.updateConfig(cfg);
  }
  return crew;
}

async function withRun(
  label: string,
  fn: (ctx: AgentContext) => Promise<void>,
  externalSignal?: AbortSignal,
): Promise<void> {
  const st = useStore.getState();
  if (externalSignal?.aborted) {
    throw externalSignal.reason instanceof Error
      ? externalSignal.reason : new DOMException('Arrêté', 'AbortError');
  }
  if (st.busy) {
    // jamais un clic dans le vide (audit R8) : dire que l'équipe travaille
    // déjà, et comment l'arrêter si on veut autre chose
    st.toast(`L’équipe travaille déjà${st.busyLabel ? ` (${st.busyLabel})` : ''} : attends la fin, ou arrête-la avant de relancer.`);
    // Appelant autonome (signal fourni) : l'échec remonte, la mission ne
    // doit pas être journalisée « terminée » alors que rien n'a tourné.
    if (externalSignal) throw new Error('Équipe déjà au travail : mission non exécutée.');
    return;
  }
  run = new AbortController();
  const controller = run;
  // Signal externe (cycle autonome : timeout mission / arrêt Lorenzo)
  // propagé au run interne, sérialisé avec stopCrew().
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  st.setBusy(true, label);
  const ctx = agentContext(controller.signal);
  try {
    await fn(ctx);
    if (externalSignal?.aborted) {
      throw externalSignal.reason instanceof Error
        ? externalSignal.reason : new DOMException('Arrêté', 'AbortError');
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      st.pushLog({ agent: 'producer', kind: 'warn', text: 'Arrêté à ta demande. Ce qui a déjà été fait reste (annuler pour revenir en arrière).' });
    } else {
      // une erreur d'API ne peut survenir qu'après le chargement de la crew ;
      // avant cela, le message de l'erreur locale suffit, sans charger le SDK
      const msg = crewModule ? crewModule.describeApiError(e) : e instanceof Error ? e.message : String(e);
      st.pushLog({ agent: 'producer', kind: 'error', text: msg });
      st.toast(msg, 'error');
      console.error(e);
    }
    // Avec signal externe, l'appelant (cycle autonome) doit savoir que la
    // mission a échoué/été arrêtée pour la journaliser bloquée.
    if (externalSignal) throw e;
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort);
    if (run === controller) run = null;
    useStore.getState().setBusy(false);
  }
}

// ---------------------------------------------------------------- taste

const TASTE_KEY = 'beatcrew.taste';

export function loadTaste(): Taste {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(TASTE_KEY);
    if (!raw) return emptyTaste();
    const parsed = JSON.parse(raw) as unknown;
    const taste = normalizeTaste(parsed);
    // JSON valide mais forme méconnaissable alors qu'il y avait du contenu :
    // quarantaine avant que la prochaine sauvegarde n'écrase l'original.
    const hadGenres =
      typeof parsed === 'object' && parsed !== null &&
      typeof (parsed as { genres?: unknown }).genres === 'object' &&
      (parsed as { genres?: object }).genres !== null &&
      Object.keys((parsed as { genres: object }).genres).length > 0;
    if (hadGenres && Object.keys(taste.genres).length === 0) {
      quarantineRaw(TASTE_KEY, raw, 'Goût stocké illisible (forme inattendue), reparti à zéro.');
    }
    return taste;
  } catch {
    if (raw) quarantineRaw(TASTE_KEY, raw, 'Goût stocké illisible (JSON corrompu), reparti à zéro.');
    return emptyTaste();
  }
}

/** false = quota plein/indisponible : l'appelant doit le dire, pas l'avaler. */
function saveTaste(t: Taste): boolean {
  try {
    localStorage.setItem(TASTE_KEY, JSON.stringify(t));
    return true;
  } catch {
    return false;
  }
}

/** "J'aime" / "Pas pour moi" on the current beat: Visio will lean on it for this style. */
export function rateBeat(liked: boolean): void {
  const st = useStore.getState();
  const p = st.project;
  const before = loadTaste();
  const previous = verdictFor(before, p);
  if (previous === liked) {
    st.toast('Avis déjà enregistré pour cette version du beat : rien n’a été compté deux fois.');
    return;
  }
  const t = recordFeedback(before, p, liked);
  if (!saveTaste(t)) {
    st.toast('⚠️ Stockage plein : ton avis de goût n’a pas pu être sauvegardé sur l’appareil.', 'error');
    return;
  }
  const g = t.genres[p.genre ?? ''];
  if (previous !== undefined) {
    st.toast(`Avis remplacé : l’ancien vote est défait, Visio suit maintenant ton nouvel avis (${liked ? 'j’aime' : 'pas pour moi'}).`);
    return;
  }
  st.toast(liked
    ? `Noté : Visio penchera vers « ${p.crew?.vision?.lane ?? 'cette direction'} » pour tes prochains beats (${g?.likes ?? 1} j’aime sur ce style).`
    : `Noté : Visio s’éloignera de « ${p.crew?.vision?.lane ?? 'cette direction'} » la prochaine fois.`);
}

/**
 * Une retouche réussie apprend au goût du style (« plus simple »,
 * « plus calme »…) : les générations suivantes penchent en conséquence.
 * Échec de stockage dit honnêtement, jamais avalé.
 */
export function learnFromCorrection(genreId: string, instruction: string): void {
  const { taste, labels } = recordCorrection(loadTaste(), genreId, instruction);
  if (!labels.length) return;
  if (!saveTaste(taste)) {
    useStore.getState().toast('⚠️ Stockage plein : ta retouche n’a pas pu être apprise pour les prochains beats.', 'error');
    return;
  }
  useStore.getState().pushLog({
    agent: 'director', kind: 'info',
    text: `Noté pour tes prochains beats de ce style : ${labels.join(', ')} (appris de ta retouche, sur l’appareil).`,
  });
}

/** Verrou manuel posé dans le mixer : ses valeurs deviennent référence du style. */
export function learnManualLocks(): void {
  const st = useStore.getState();
  const { taste, learned } = recordManualLocks(loadTaste(), st.project);
  if (!learned.length) return;
  if (!saveTaste(taste)) {
    st.toast('⚠️ Stockage plein : ton verrou manuel n’a pas pu être appris pour les prochains beats.', 'error');
    return;
  }
  st.toast(`Verrou appris pour ce style : ${learned.join(', ')} — le mix auto des prochains beats tendra vers tes valeurs.`);
}

export function resetTaste(): void {
  saveTaste(emptyTaste());
}

/**
 * Applique le goût/feedback partagé reçu de CrewOS (bundle CrewLink).
 * Le feedback ciblant un genre connu devient un avis de goût ; le reste est
 * conservé dans l'inbox CrewOS, pas inventé en préférence musicale.
 * À appeler une seule fois par bundle (l'écran mémorise l'application).
 */
export function applyCrewTaste(imported: Taste | undefined, feedback: Array<{ targetType: string; targetId: string; liked?: boolean; corrections?: Record<string, string | number | boolean> }> = []): number {
  let taste = loadTaste();
  let applied = 0;
  if (imported && Object.keys(imported.genres).length) {
    taste = mergeTaste(taste, imported);
    applied++;
  }
  for (const item of feedback) {
    const genre = typeof item.corrections?.genre === 'string' ? item.corrections.genre : item.targetType === 'genre' ? item.targetId : '';
    if (!genre || typeof item.liked !== 'boolean') continue;
    const lane = typeof item.corrections?.lane === 'string' ? item.corrections.lane : undefined;
    const preset = typeof item.corrections?.preset === 'string' ? item.corrections.preset : undefined;
    const bpm = typeof item.corrections?.bpm === 'number' ? item.corrections.bpm : undefined;
    taste = mergeTaste(taste, {
      version: 1,
      genres: {
        [genre]: {
          likes: item.liked ? 1 : 0,
          dislikes: item.liked ? 0 : 1,
          lanes: lane ? { [lane]: item.liked ? 1 : -1 } : {},
          presets: preset ? { [preset]: item.liked ? 1 : -1 } : {},
          bpm: item.liked && bpm ? bpm : null,
        },
      },
    });
    applied++;
  }
  if (applied) saveTaste(taste);
  return applied;
}

const RECENT = 'beatcrew.recent-progressions';

/** The progressions of the last beats of a style (kept on the device), so the next beat takes another one. */
function recentProgressions(genreId: string): string[] {
  const raw = (() => { try { return localStorage.getItem(RECENT); } catch { return null; } })();
  if (!raw) return [];
  try {
    const all = JSON.parse(raw) as Record<string, string[]>;
    return Array.isArray(all[genreId]) ? all[genreId] : [];
  } catch {
    quarantineRaw(RECENT, raw, 'Progressions récentes illisibles (JSON corrompu).');
    return [];
  }
}

function rememberProgression(p: Project): void {
  const prog = p.crew?.progression;
  if (!prog || !p.genre) return;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(RECENT);
    const all = JSON.parse(raw ?? '{}') as Record<string, string[]>;
    all[p.genre] = [prog, ...(Array.isArray(all[p.genre]) ? all[p.genre] : []).filter((x) => x !== prog)].slice(0, 4);
    localStorage.setItem(RECENT, JSON.stringify(all));
  } catch {
    // Corrompu : quarantaine avant écrasement. Quota/navigation privée :
    // donnée de confort, l'échec reste sans gravité mais n'écrase rien.
    if (raw) {
      try { JSON.parse(raw); } catch { quarantineRaw(RECENT, raw, 'Progressions récentes illisibles (JSON corrompu).'); }
    }
  }
}

/**
 * Produces a beat into a staged sample library and swaps it in only once
 * the beat exists. A failure or a cancellation leaves the open project and
 * its library — in memory and in the autosave — exactly as they were.
 */
async function produceStaged(brief: Brief, ctx: AgentContext): Promise<Project> {
  const staged = new SampleStore();
  activeStagedStores.add(staged);
  try {
    const project = await produceBeat(brief, agentContext(ctx.signal, staged));
    project.library = staged.list().map((m) => m.id);
    commitSamples(staged);
    return project;
  } finally {
    activeStagedStores.delete(staged);
  }
}

/** Makes a new beat from a brief, then (Claude mode) lets Maestro refine it. */
export async function generateBeat(brief: Brief, autoplay = true, signal?: AbortSignal): Promise<void> {
  await withRun('L’équipe fabrique ton beat…', async (ctx) => {
    const st = useStore.getState();
    const wasPlaying = engine.playing && !engine.paused; // une pause ne repart pas toute seule
    const resumeMode = st.playMode;
    const resumePattern = st.patternId;
    engine.stop();
    st.clearLog();
    // the style the brief really asks for (the prompt can name another one), and what the user liked in it
    const genreId = interpretPrompt(brief.prompt ?? '').genre ?? brief.genre;
    let project: Project;
    try {
      project = await produceStaged({ ...brief, taste: brief.taste ?? biasFor(loadTaste(), genreId), feedback: brief.feedback ?? feedbackFor(loadTaste(), genreId), recentProgressions: brief.recentProgressions ?? recentProgressions(genreId) }, ctx);
    } catch (e) {
      // the old beat is intact; put its playback back the way it was
      if (wasPlaying && !engine.playing && !engine.starting) startPlayback(resumeMode, resumePattern);
      throw e;
    }
    rememberProgression(project);
    st.replaceProject(project);
    useStore.setState({ patternId: project.patterns[0].id, selectedTrackId: project.tracks[0]?.id ?? null, page: 0, playMode: brief.structure === 'song' ? 'song' : 'pattern' });
    crew = null;
    if (claudeReady()) {
      st.pushLog({ agent: 'producer', kind: 'info', text: 'Premier jet prêt. Je passe la main à l’équipe Claude pour le peaufiner.' });
      if (autoplay) startPlayback(useStore.getState().playMode, project.patterns[0].id);
      // the staged library is live now: Claude works on the real one
      const c = await getCrew(agentContext(ctx.signal));
      try {
        await c.ask(
        `Brief de l'utilisateur : style ${brief.genre}, ambiance ${brief.mood}, ${brief.structure === 'song' ? 'morceau complet' : 'boucle'}, énergie ${Math.round(brief.energy * 100)} %, complexité ${Math.round(brief.complexity * 100)} %${brief.prompt ? `. Sa demande : « ${brief.prompt} »` : ''}.\n` +
          (brief.reference ? `Morceau de référence mesuré sur l'appareil (« ${brief.reference.name} ») : ${describeReference(brief.reference)}. Vise sa couleur et son énergie sans rien copier.\n` : '') +
          'La première version a été faite par les moteurs locaux de l’équipe (ci-dessous). Fais-en un beat qui colle parfaitement au brief : réécris ce qui est faible (mélodie et batterie en priorité), délègue aux spécialistes quand il faut du savoir-faire, garde ce qui marche, vérifie le mix à l’écoute. Termine par un résumé court.',
        );
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        // Reprise après échec : la version locale est déjà là et jouable,
        // on la garde et on le dit — pas d'erreur qui écrase le beat.
        const msg = crewModule ? crewModule.describeApiError(e) : e instanceof Error ? e.message : String(e);
        st.pushLog({ agent: 'producer', kind: 'warn', text: `Peaufine Claude impossible (${msg}) : je garde la version de l’équipe locale, déjà prête et jouable.` });
      }
    } else if (gatewayReady()) {
      st.pushLog({ agent: 'producer', kind: 'info', text: 'Moteur de génération : équipe locale (0 €, rien n’a quitté l’appareil). Ton AI Gateway hybride sert aux retouches demandées dans le chat, selon ta politique local/cloud.' });
      if (autoplay) startPlayback(useStore.getState().playMode, project.patterns[0].id);
    } else if (autoplay) {
      startPlayback(useStore.getState().playMode, project.patterns[0].id);
    }
  }, signal);
}

/** A change request in plain words, to the local crew or to Claude. */
function restoreManualEffects(before: Project): void {
  let rackRaw: string | null = null;
  try {
    rackRaw = localStorage.getItem('beatcrew.effects-rack.v1');
    const rack = normalizeEffectsRackState(rackRaw ? JSON.parse(rackRaw) as unknown : null);
    const current = useStore.getState().project;
    const restored = restoreLockedEffects(before, current, rack);
    if (restored !== current) useStore.getState().replaceProject(restored, { history: false });
  } catch {
    // Verrous illisibles : ne pas casser l'action agent, mais garder une
    // copie en quarantaine au lieu de laisser le prochain save écraser.
    if (rackRaw) quarantineRaw('beatcrew.effects-rack.v1', rackRaw, 'Rack d’effets illisible (JSON corrompu).');
  }
}

export async function askCrew(text: string, signal?: AbortSignal): Promise<void> {
  await withRun('L’équipe travaille…', async (ctx) => {
    const st = useStore.getState();
    const beforeEffects = st.project;
    if (claudeReady() || gatewayReady()) {
      const engineLabel = claudeReady() ? 'Claude' : 'AI Gateway hybride';
      try {
        if (claudeReady()) {
          st.replaceProject({ ...st.project }, { history: true });
          st.pushLog({ agent: 'producer', kind: 'start', text: `« ${text} »` });
          await (await getCrew(ctx)).ask(text);
        } else {
          await askGatewayCrew(text, ctx);
        }
        restoreManualEffects(beforeEffects);
        learnFromCorrection(useStore.getState().project.genre ?? '', text);
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        // Repli local propre : routage refusé (sensible vers cloud),
        // quota, réseau, modèle sans outils… la demande est traitée par
        // l'équipe locale au lieu de mourir en erreur. Rien de sensible
        // n'est renvoyé ailleurs pour « réessayer ».
        const msg = crewModule && engineLabel === 'Claude'
          ? crewModule.describeApiError(e)
          : e instanceof Error ? e.message : String(e);
        st.pushLog({
          agent: 'producer', kind: 'warn',
          text: `${engineLabel} indisponible ou refusé (${msg}) Repli sur l’équipe locale : je traite ta demande sur l’appareil, sans nouvel envoi.`,
        });
        restoreManualEffects(beforeEffects);
      }
    }
    const r = await reviseBeat(st.project, text, ctx);
    if (r.restart) {
      const wasPlaying = engine.playing && !engine.paused; // une pause ne repart pas toute seule
      const resumeMode = st.playMode;
      const resumePattern = st.patternId;
      engine.stop();
      let project: Project;
      try {
        project = await produceStaged({ ...r.restart, taste: r.restart.taste ?? biasFor(loadTaste(), r.restart.genre), feedback: r.restart.feedback ?? feedbackFor(loadTaste(), r.restart.genre), recentProgressions: r.restart.recentProgressions ?? recentProgressions(r.restart.genre) }, ctx);
      } catch (e) {
        if (wasPlaying && !engine.playing && !engine.starting) startPlayback(resumeMode, resumePattern);
        throw e;
      }
      rememberProgression(project);
      st.replaceProject(project);
      useStore.setState({ patternId: project.patterns[0].id, selectedTrackId: project.tracks[0]?.id ?? null, page: 0 });
      if (wasPlaying) startPlayback(useStore.getState().playMode, project.patterns[0].id);
      return;
    }
    st.replaceProject(r.project);
    restoreManualEffects(beforeEffects);
    learnFromCorrection(r.project.genre ?? st.project.genre ?? '', text);
  }, signal);
}

/** Runs one local agent from its card (quick actions). */
export async function quickAction(kind: 'drums' | 'bass' | 'melody' | 'harmony' | 'sample' | 'mix' | 'master' | 'song', signal?: AbortSignal): Promise<void> {
  const phrases: Record<typeof kind, string> = {
    drums: 'refais la batterie',
    bass: 'refais la basse',
    melody: 'nouvelle mélodie',
    harmony: 'nouvelle grille d’accords',
    sample: 'digge un nouveau sample',
    mix: 'refais le mix',
    master: 'refais le master',
    song: 'fais-en un morceau complet avec une structure',
  };
  await withRun('L’équipe travaille…', async (ctx) => {
    const st = useStore.getState();
    const beforeEffects = st.project;
    const r = await reviseBeat(st.project, phrases[kind], ctx);
    st.replaceProject(r.project);
    restoreManualEffects(beforeEffects);
  }, signal);
}

export function busy(): boolean {
  return useStore.getState().busy;
}
