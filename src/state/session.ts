// Glue between the store, the audio engine, the agents and storage:
// autosave, opening projects, running the crew (local or Claude).

import type { Project } from '../core/types';
import { isEmptyProject, newProject, normalizeProject, songDurationSeconds } from '../core/project';
import type { PlayMode } from '../core/timeline';
import { engine } from '../audio/engine/engine';
import { renderProject } from '../audio/engine/render';
import { samples, SampleStore } from '../audio/samples';
import { banks } from '../audio/banks';
import { interpretPrompt, mixMasterMeasured, produceBeat, redoBass, redoDrums, redoMelody, reviseBeat } from '../agents/producer';
import { createBlindBattle, excerptPatternOf, learnBlindChoice, revealSide, type BlindBattle } from '../agents/blind-ab';
import { Rng } from '../core/random';
import { errorFr } from '../core/util';
import { remixProject } from '../agents/remix';
import { applySignature, deriveSignature, describeSignature, normalizeSignature, signatureFromBlindWin, type SignatureProfile } from '../agents/signature';
import { biasFor, candidateFeatures, crewTastePrompt, emptyTaste, feedbackFor, freeBiasFor, mergeTaste, normalizeTaste, recordCorrection, recordFeedback, recordManualLocks, tasteRecap, verdictFor, type Taste } from '../agents/taste';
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
import { applyAutoEffectsRack, EFFECTS_RACK_KEY, normalizeEffectsRackState, restoreLockedEffects, type EffectsRackState } from '../integration/effects-rack';
import { chooseAutoBrief, decideAutoCrew } from '../integration/auto-crew';
import {
  creationPhaseLabel, decideCreationResume, type CreationInProgress,
} from '../integration/creation-progress';
import {
  nextRadioBrief, normalizeRadioHistory, pushRadioHistory, radioMoodProfile,
  type RadioHistoryEntry, type RadioState,
} from '../integration/radio';
import { subgenreById } from '../agents/subgenres';
import { KILL_SWITCH_MESSAGE, readAutonomyFlags, writeAutonomyFlags } from '../integration/autonomy-source';
import { genreById } from '../agents/genres';
import {
  applyTasteBridge, isVirginTaste, mapLearningTaste, seedMappedTaste,
} from '../integration/taste-bridge';
import { LEARNING_TASTE_KEY, TASTE_KEY, TASTE_SEED_KEY } from '../integration/taste-keys';
import { autoMaster } from '../agents/music/mixing';
import { reviewProject } from '../agents/music/critic';
import { quarantineRaw } from './quarantine';
import {
  applyMemoryCorrection, BRAIN_MEMORY_KEY, brainContextSummary, brainRecapLines,
  emptyBrainMemory, normalizeBrainMemoryState, parseMemoryCommands, recordBlindChoiceEpisode, recordCorrectionEpisode, recordEpisode,
  resolveOutcome, type BrainMemoryState, type EpisodeFeatures,
} from '../integration/brain-memory';
import { deliberate, diagnoseProjectNotes, reflectOnTake, repairKeepDecision } from '../integration/brain-deliberation';
import {
  auditVerdictCoherence, repairBrainFromTaste, verdictCoherenceLine,
} from '../integration/brain-verdict-loop';
import {
  ANTICIPATION_IDLE_DELAY_MS, ANTICIPATION_MIN_INTERVAL_MS,
  anticipationBrief, decideAnticipation, isStrongTake,
  type AnticipationKind,
} from '../integration/brain-anticipation';

let saveTimer: ReturnType<typeof setTimeout> | null = null;
const savedSampleVersions = new Map<string, number>();
let run: AbortController | null = null;
let crew: ClaudeCrew | null = null;
/**
 * Le module de la crew Claude (client Anthropic interne + outils) n'est
 * chargé qu'au premier usage du mode Claude : en mode 100 % local,
 * il n'est ni téléchargé ni parsé. Le chunk reste un fichier local de
 * dist/, donc chargeable hors ligne (Android, Electron en file://).
 */
let crewModule: typeof import('../agents/claude/crew') | null = null;

async function loadCrewModule(): Promise<typeof import('../agents/claude/crew')> {
  crewModule ??= await import('../agents/claude/crew');
  return crewModule;
}
let crewProjectId = '';
/** Variante Pareto-diverse du dernier tournoi (stade notes), pour A/B. */
let paretoVariant: { project: Project; seed: string; global: number | null; strengths: string[] } | null = null;

// ---------------------------------------------------------- A/B aveugle (point 1)
//
// Duel intégré : version ouverte contre variante Pareto du tournoi si
// elle existe, sinon variante fabriquée automatiquement (batterie,
// mélodie et basse refaites, même identité, mix/master remesurés).
// Écoute en extrait rendu (boucle principale x2), niveau RMS égalisé
// entre les deux côtés, aucune métadonnée affichée avant le choix.
// Le projet ouvert n'est jamais touché pendant l'écoute ; le gagnant
// n'est installé qu'au choix, et le choix apprend au goût (blind-ab).

let blindBattle: BlindBattle | null = null;
let blindAudio: Array<import('../core/types').AudioData | null> = [null, null];
let blindPlaying: 0 | 1 | null = null;

export function blindBattleState(): { active: boolean; playing: 0 | 1 | null; battles: number } {
  return { active: blindBattle !== null, playing: blindPlaying, battles: loadTaste().blind?.battles ?? 0 };
}

export async function startBlindBattle(): Promise<boolean> {
  const st = useStore.getState();
  const current = st.project;
  if (!current.patterns.some((pt) => Object.values(pt.notes).some((ns) => ns.length))) {
    st.toast('A/B aveugle : génère d’abord un morceau, les agents fabriqueront la seconde version tout seuls.', 'error');
    return false;
  }
  st.setBusy(true, 'Les agents préparent la seconde version en secret…');
  try {
    const genre = genreById(current.genre);
    let variant: Project;
    if (paretoVariant && paretoVariant.project.id !== current.id) {
      const finished = await mixMasterMeasured(paretoVariant.project, genre, agentContext(undefined), {
        patternId: paretoVariant.project.patterns[0]?.id,
      });
      variant = finished.project;
    } else {
      const rng = new Rng((Date.now() % 1e9) >>> 0);
      const redone = redoBass(redoMelody(redoDrums(current, genre, rng, {}), genre, rng, {}), genre, rng, {});
      const finished = await mixMasterMeasured(
        { ...redone, id: `${current.id}_blind`, updatedAt: Date.now() },
        genre, agentContext(undefined), { patternId: redone.patterns[0]?.id },
      );
      variant = finished.project;
    }
    blindBattle = createBlindBattle(current, variant, (Date.now() % 1e9) >>> 0);
    blindAudio = [null, null];
    blindPlaying = null;
    engine.stop();
    st.pushLog({
      agent: 'critic', kind: 'info',
      text: 'A/B aveugle prêt : deux versions, même extrait, même niveau, aucune étiquette. Écoute Version 1 et Version 2, choisis à l’oreille — on te dira ensuite qui était qui, et les agents apprendront de ton choix.',
    });
    return true;
  } catch (e) {
    st.toast(`A/B aveugle impossible : ${errorFr(e)}`, 'error');
    return false;
  } finally {
    st.setBusy(false);
  }
}

/** RMS + crête d'un extrait, pour égaliser le niveau des deux côtés. */
function levelOf(audio: import('../core/types').AudioData): { rms: number; peak: number } {
  let sum = 0; let peak = 0; let n = 0;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i += 4) {
      const v = ch[i]; sum += v * v; n++;
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak };
}

export async function playBlindSide(index: 0 | 1): Promise<void> {
  const st = useStore.getState();
  if (!blindBattle) { st.toast('Aucun duel A/B en cours : lance-le d’abord.', 'error'); return; }
  if (blindPlaying === index) { engine.stopPreview(); blindPlaying = null; return; }
  st.setBusy(true, `Rendu de la Version ${index + 1}…`);
  try {
    if (!blindAudio[index]) {
      const side = blindBattle.sides[index].project;
      const patternId = excerptPatternOf(side);
      const audio = await renderProject(side, { mode: 'pattern', patternId, loops: 2, tail: 0.5, sampleRate: 44100 });
      // Niveau égalisé : même RMS cible pour les deux côtés, crête bornée.
      const { rms, peak } = levelOf(audio);
      const target = Math.pow(10, -18 / 20);
      let gain = rms > 0 ? Math.max(0.25, Math.min(4, target / rms)) : 1;
      if (peak * gain > 0.89) gain = 0.89 / Math.max(peak, 1e-6);
      blindAudio[index] = gain === 1 ? audio
        : { sampleRate: audio.sampleRate, channels: audio.channels.map((ch) => Float32Array.from(ch, (x) => x * gain)) };
    }
    engine.stop();
    await engine.previewAudio(blindAudio[index]!);
    blindPlaying = index;
  } catch (e) {
    st.toast(`Écoute A/B impossible : ${errorFr(e)}`, 'error');
  } finally {
    st.setBusy(false);
  }
}

export function stopBlindSide(): void {
  engine.stopPreview();
  blindPlaying = null;
}

/** Choix aveugle : apprend, révèle, installe le gagnant. */
export function chooseBlindSide(index: 0 | 1): string[] {
  const st = useStore.getState();
  if (!blindBattle) return [];
  const battle = blindBattle;
  const { taste: learnedTaste, learned, alreadyCounted } = learnBlindChoice(loadTaste(), battle, index);
  // Récursif 1 → 2 : le gagnant nourrit la signature (jamais si
  // verrouillée, jamais deux fois pour la même paire déjà tranchée).
  const fedSignature = alreadyCounted ? null
    : signatureFromBlindWin(learnedTaste.signature, battle.sides[index].project);
  const taste = fedSignature ? { ...learnedTaste, signature: fedSignature } : learnedTaste;
  if (!alreadyCounted && !saveTaste(taste)) {
    // Duel conservé : réessayer le même choix réapprendra, rien perdu
    // ni compté à moitié (cerveau pas encore noté).
    st.toast('⚠️ Stockage plein : ton choix A/B n’a pas pu être appris — le duel reste ouvert, réessaie après avoir libéré de l’espace.', 'error');
    return ['Choix non enregistré (stockage plein) : le duel reste ouvert, rien n’a été compté.'];
  }
  const winner = battle.sides[index].project;
  const loser = battle.sides[1 - index].project;
  // Toujours noter côté cerveau (idempotent par paire) : si le goût
  // avait été sauvegardé mais la mémoire perdue sur quota, re-choisir
  // la même paire répare la mémoire au lieu de la laisser trouée.
  brainNoteBlindChoice(winner, loser);
  // La perdante reste récupérable en variante Pareto (ré-échange possible).
  paretoVariant = { project: loser, seed: 'blind-loser', global: null, strengths: [] };
  blindBattle = null;
  blindAudio = [null, null];
  blindPlaying = null;
  engine.stopPreview();
  if (winner.id !== st.project.id || winner.updatedAt !== st.project.updatedAt) {
    st.replaceProject(winner);
  }
  const lines = [
    `C’était : Version ${index + 1} = ${revealSide(battle.sides[index])} · Version ${2 - index} = ${revealSide(battle.sides[1 - index])}.`,
    ...learned.slice(1),
    'La version écartée reste en réserve : tu peux la ré-échanger si tu changes d’avis.',
    ...(fedSignature ? [`Ta signature a été nourrie par la gagnante : ${describeSignature(fedSignature)}`] : []),
  ];
  st.pushLog({ agent: 'critic', kind: 'done', text: lines[0], detail: lines.slice(1).join('\n') });
  st.toast(`Choix aveugle appris : les agents pencheront comme ton oreille (${taste.blind?.battles ?? 1} duel(s)).`);
  return lines;
}

export function cancelBlindBattle(): void {
  blindBattle = null;
  blindAudio = [null, null];
  blindPlaying = null;
  engine.stopPreview();
}


/**
 * Remix vers un autre sous-genre (point 3) : identité mélodique
 * gardée, batterie/basse/tempo/structure du genre cible, puis même
 * pipeline mesuré que la génération (rack, signature, mix, master).
 * L'original devient la variante en réserve : le prochain duel
 * aveugle opposera remix et original à l'oreille (récursif 3 → 1).
 */
export async function remixCurrent(targetGenreId: string): Promise<boolean> {
  const st = useStore.getState();
  const current = st.project;
  if (!current.patterns.some((pt) => Object.values(pt.notes).some((ns) => ns.length))) {
    st.toast('Remix : génère d’abord un morceau, les agents le réarrangeront dans l’autre style.', 'error');
    return false;
  }
  st.setBusy(true, 'Les agents remixent dans le nouveau style…');
  try {
    const genre = genreById(targetGenreId);
    const { project: remixed, lines } = remixProject(
      current, targetGenreId, (Date.now() % 1e9) >>> 0,
      useStore.getState().settings.useBanks && banks.list().length ? banks.finder() : undefined,
    );
    const finished = await mixMasterMeasured(remixed, genre, agentContext(undefined), {
      patternId: remixed.patterns[0]?.id,
      tasteFx: biasFor(loadTaste(), genre.id)?.fx,
    });
    paretoVariant = { project: current, seed: 'pre-remix', global: null, strengths: [] };
    st.replaceProject(finished.project);
    useStore.setState({ playMode: 'song', patternId: finished.project.patterns[0].id });
    st.pushLog({
      agent: 'arranger', kind: 'done', text: lines[0],
      detail: [...lines.slice(1), 'L’original est en réserve : lance un duel aveugle pour trancher remix contre original à l’oreille, ou ré-échange pour revenir.'].join('\n'),
    });
    st.toast(`Remix ${genre.name} prêt : écoute, garde, retouche ou jette (undo = original).`);
    startPlayback('song', finished.project.patterns[0].id);
    return true;
  } catch (e) {
    st.toast(`Remix impossible : ${errorFr(e)}`, 'error');
    return false;
  } finally {
    st.setBusy(false);
  }
}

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
    const detail = errorFr(e);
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
    engine.playing, engine.paused, engine.cue?.step ?? -1, engine.cue?.mode ?? null, engine.starting,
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
  // Crew autonome (défaut activée) : à l'ouverture, les agents créent
  // d'eux-mêmes un morceau complet — proposition séparée si un projet est
  // en cours, jamais d'écrasement. App ouverte uniquement, 1×/jour.
  repairVerdictLoopOnBoot();
  const current = useStore.getState().project;
  void maybeAutoCreateOnBoot(current.id === bootProject.id && current.updatedAt === bootProject.updatedAt)
    .catch((e: unknown) => console.warn('crew autonome au démarrage impossible', e));
  // Cerveau : album ouvert incomplet → suite préparée en idle borné
  // (re-vérifiée au tir : proposition en attente/batterie/pause = report).
  const bootAlbum = current.crew?.album;
  if (bootAlbum && bootAlbum.index < bootAlbum.total) scheduleAnticipation('album-open');
  // Contenu + modèles IA locale en automatique (demande de Lorenzo
  // 2026-12-17) : arrière-plan non bloquant dès l'ouverture,
  // Essentiel d'abord, jamais sur données mobiles détectées,
  // progression discrète dans la bannière, pause à un tap.
  const dl = useStore.getState().settings;
  // Non bloquant ET non concurrent : l'installation d'un pack
  // (décompression, indexation) partage le thread principal avec la
  // génération autonome d'ouverture et ses rendus mesurés. On attend
  // la fin de la génération en cours (plafond 2 min : les
  // téléchargements restent automatiques, juste pas pendant le
  // premier morceau), puis on démarre en arrière-plan comme avant.
  void (async () => {
    const deadline = Date.now() + 120_000;
    while (useStore.getState().busy && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const { startAutoDownloads } = await import('../packs/auto');
    await startAutoDownloads({
      enabled: dl.autoDownloads,
      tier: dl.autoDownloadTier,
      toast: (text, kind) => useStore.getState().toast(text, kind),
    });
  })().catch((e: unknown) => console.warn('téléchargement automatique au démarrage impossible', e));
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
    // Rack de Lorenzo : le pipeline l'applique AVANT mix/master mesurés.
    effectsRack: loadEffectsRack(),
    // Signature personnelle : appliquée par les agents avant le mix mesuré.
    signature: loadTaste().signature,
    // Variante Pareto du tournoi borné : conservée pour l'A/B.
    onTournamentVariant: (variant, info) => {
      paretoVariant = { project: variant, ...info };
    },
    log: (agent, kind, text, detail, ai) => {
      st.pushLog({ agent, kind, text, detail, ...(ai ? { ai } : {}) });
      // Étape réelle affichée pendant l'attente (inf20) : la phase
      // vient de l'événement journal, jamais d'un pourcentage inventé.
      const phase = creationPhaseLabel(agent, kind, text);
      if (phase) useStore.getState().setBusyPhase(phase);
    },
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
      const msg = crewModule ? crewModule.describeApiError(e) : errorFr(e);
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

// ---------------------------------------------------------------- cerveau
//
// Mémoire épisodique décision → résultat + profil explicite de Lorenzo
// (integration/brain-memory.ts), délibération avant production et
// auto-réflexion après mesure (brain-deliberation.ts), anticipation
// bornée (brain-anticipation.ts). Le goût (ci-dessous) reste maître des
// pondérations par caractéristiques ; le cerveau coordonne par
// interfaces, sans réécrire goût/tournoi/scorer.

export function loadBrainMemory(): BrainMemoryState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(BRAIN_MEMORY_KEY);
    if (!raw) return emptyBrainMemory();
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeBrainMemoryState(parsed);
    // Perte partielle ou totale à la normalisation : quarantaine de
    // l'original avant que la prochaine sauvegarde ne l'écrase
    // (dédupliquée : relire le même contenu ne spamme pas). Le reste
    // lisible est sauvé et utilisé, la perte n'est jamais silencieuse.
    const root = typeof parsed === 'object' && parsed !== null
      ? parsed as { episodes?: unknown; preferences?: unknown; exclusions?: unknown } : null;
    const rawCount = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    const dropped = Math.max(0, rawCount(root?.episodes) - normalized.episodes.length)
      + Math.max(0, rawCount(root?.preferences) - normalized.preferences.length)
      + Math.max(0, rawCount(root?.exclusions) - normalized.exclusions.length);
    if (dropped > 0) {
      quarantineRaw(BRAIN_MEMORY_KEY, raw,
        `Mémoire du cerveau partiellement illisible (${dropped} entrée(s) écartée(s), reste sauvé).`);
    }
    return normalized;
  } catch {
    if (raw) quarantineRaw(BRAIN_MEMORY_KEY, raw, 'Mémoire du cerveau illisible (JSON corrompu), repartie à zéro.');
    return emptyBrainMemory();
  }
}

/** false = quota plein : l'appelant le dit, jamais avalé. Sur quota,
 * compaction d'abord : les plus vieux épisodes NON jugés (décisions
 * sans verdict, anticipations) sont sacrifiés avant de perdre le
 * verdict qu'on vient d'enregistrer — jugés, préférences et
 * exclusions ne sont jamais compactés, et la compaction est dite. */
export function saveBrainMemory(state: BrainMemoryState): boolean {
  try {
    localStorage.setItem(BRAIN_MEMORY_KEY, JSON.stringify(state));
    return true;
  } catch {
    const droppable = state.episodes
      .filter((e) => e.outcome?.liked === undefined && e.kind !== 'correction')
      .sort((a, b) => a.at - b.at);
    for (const dropCount of [Math.ceil(droppable.length / 2), droppable.length]) {
      if (!dropCount) continue;
      const drop = new Set(droppable.slice(0, dropCount).map((e) => e.id));
      try {
        localStorage.setItem(BRAIN_MEMORY_KEY, JSON.stringify({
          ...state, episodes: state.episodes.filter((e) => !drop.has(e.id)),
        }));
        useStore.getState().pushLog({
          agent: 'director', kind: 'warn',
          text: `Stockage plein : ${dropCount} vieil(s) épisode(s) non jugé(s) oublié(s) pour sauvegarder ta mémoire (verdicts, préférences et exclusions intacts). Exporte une sauvegarde totale pour tout garder.`,
        });
        return true;
      } catch { /* compaction insuffisante : essayer plus, puis dire l'échec */ }
    }
    return false;
  }
}

/** Récap visible/corrigeable pour la discussion (faits, calibration). */
export function brainRecap(): string[] {
  const memory = loadBrainMemory();
  const lines = brainRecapLines(memory);
  // Cohérence goût/cerveau (cerveau6) : divergence dite, jamais masquée.
  const coherence = verdictCoherenceLine(auditVerdictCoherence(loadTaste(), memory));
  if (coherence) lines.splice(Math.max(0, lines.length - 1), 0, coherence);
  return lines;
}

/**
 * Réparation automatique de la boucle verdicts au démarrage
 * (cerveau6) : un verdict présent au journal de goût mais absent de
 * la mémoire cerveau (quota entre les deux écritures, restauration
 * partielle, oubli côté cerveau) est réinjecté sans prédiction
 * inventée ; idempotent, dit dans le fil seulement si ça a réparé.
 */
export function repairVerdictLoopOnBoot(): void {
  try {
    const { state, report } = repairBrainFromTaste(loadBrainMemory(), loadTaste());
    if (!report.backfilled && !report.conflictsResolved) return;
    if (!saveBrainMemory(state)) {
      useStore.getState().toast('⚠️ Stockage plein : la mémoire du cerveau n’a pas pu être réparée depuis tes verdicts de goût.', 'error');
      return;
    }
    useStore.getState().pushLog({
      agent: 'director', kind: 'info',
      text: `Boucle verdicts réparée : ${report.backfilled} verdict(s) récupéré(s) du journal de goût dans la mémoire du cerveau`
        + `${report.conflictsResolved ? `, ${report.conflictsResolved} conflit(s) tranché(s) au plus récent daté` : ''} — aucun verdict ni prédiction inventés.`,
    });
  } catch (e) {
    console.warn('réparation boucle verdicts impossible', e);
  }
}

/** « Ce que la crew a appris » fidèle : goût ET mémoire cerveau, faits
 * des deux stocks, sans double ligne d'instruction. */
export function crewLearnedLines(): string[] {
  const taste = tasteRecap(loadTaste());
  const brain = brainRecap()
    .filter((line) => !line.startsWith('Corrige-moi en phrase'));
  const lines = [...taste, ...brain];
  return [...new Set(lines)].slice(0, 10);
}

/** Contexte borné morceau + Lorenzo pour Qwen (provenance étiquetée côté UI). */
export function brainChatContext(project: Project): string {
  return brainContextSummary(loadBrainMemory(), {
    genre: project.genre, mood: project.mood, bpm: project.bpm,
    energy: project.crew?.energy, complexity: project.crew?.complexity,
    sources: project.crew?.free?.sources.map((s) => `${s.kind}:${s.id}`),
  }, Date.now(), 900, project.id);
}

/**
 * Commande mémoire dite en phrase (« je préfère… », « plus jamais
 * de… », « oublie… ») : action réelle sur le profil, ligne de retour
 * honnête. null = pas une commande mémoire.
 */
export function applyBrainMemoryCommand(text: string): string | null {
  const commands = parseMemoryCommands(text);
  if (!commands.length) return null;
  // Phrase composée : toutes les commandes dans l'ordre, une seule
  // sauvegarde — jamais une moitié appliquée si le stockage refuse.
  let state = loadBrainMemory();
  const lines: string[] = [];
  for (const command of commands) {
    const applied = applyMemoryCorrection(state, command, Date.now());
    state = applied.state;
    lines.push(applied.line);
  }
  if (!saveBrainMemory(state)) {
    return 'Stockage plein : ta correction mémoire n’a pas pu être sauvegardée sur l’appareil.';
  }
  const line = lines.join(' ');
  useStore.getState().pushLog({ agent: 'director', kind: 'info', text: line });
  return line;
}

function episodeFeaturesOf(project: Project): EpisodeFeatures {
  return {
    genre: project.genre, mood: project.mood, bpm: project.bpm,
    energy: project.crew?.energy, complexity: project.crew?.complexity,
    density: candidateFeatures(project).density,
    sources: project.crew?.free?.sources.map((s) => `${s.kind}:${s.id}`),
    structure: project.crew?.structure,
  };
}

/** Épisode décision/verdict le plus récent DATÉ d'un projet (inf16) :
 * le dernier inséré pouvait être un vieil import en fin de tableau et
 * masquer une réparation cerveau nécessaire (ou en déclencher une
 * fausse). Égalité de date : le plus tard inséré gagne. */
function latestBrainEpisodeFor(projectId: string) {
  return loadBrainMemory().episodes
    .filter((e) => e.projectId === projectId
      && (e.kind === 'decision' || e.kind === 'verdict'))
    .reduce<BrainMemoryState['episodes'][number] | undefined>(
      (best, e) => !best
        || Math.max(e.at, e.outcome?.at ?? 0) >= Math.max(best.at, best.outcome?.at ?? 0)
        ? e : best, undefined);
}

/** Verdict réel → épisode résolu + anticipation du prochain (bornée).
 * Renvoie vrai si la mémoire a réellement changé (inf15 : les toasts
 * « mémoire réparée » ne s'affichent que si réparation il y a eu —
 * avant, un épisode en attente d'une version plus récente faisait
 * annoncer une réparation que resolveOutcome n'avait pas faite). */
function brainResolveVerdict(project: Project, liked: boolean): boolean {
  const before = loadBrainMemory();
  const next = resolveOutcome(before, {
    projectId: project.id, liked, at: Date.now(),
    // Version réellement jugée : un verdict sur une ancienne version ne
    // doit pas résoudre la prédiction d'une version plus récente.
    versionAt: project.updatedAt,
    decision: `Verdict sur « ${project.name} »`,
    features: episodeFeaturesOf(project),
  });
  if (!saveBrainMemory(next)) {
    useStore.getState().toast('⚠️ Stockage plein : ton verdict n’a pas pu nourrir la mémoire du cerveau.', 'error');
    return false;
  }
  // Anticipation seulement sur un verdict réellement nouveau/changé :
  // re-taper « garder » sur un morceau déjà gardé ne relance pas la
  // préparation en arrière-plan (jamais intrusive) — y compris quand
  // resolveOutcome rafraîchit traits/date du même avis (inf17).
  const previousLiked = before.episodes
    .filter((e) => e.projectId === project.id && e.outcome?.liked !== undefined)
    .reduce<{ liked: boolean; at: number } | undefined>(
      (best, e) => !best || e.outcome!.at >= best.at
        ? { liked: e.outcome!.liked!, at: e.outcome!.at } : best, undefined)?.liked;
  const verdictChanged = next !== before && previousLiked !== liked;
  if (verdictChanged) scheduleAnticipation(liked ? 'kept' : 'discarded', project.id);
  return verdictChanged;
}

/** Retouche → épisode correction borné (direction + projet), dédoublonné. */
function brainNoteCorrection(instruction: string): void {
  const project = useStore.getState().project;
  const next = recordCorrectionEpisode(loadBrainMemory(), {
    projectId: project.id, instruction, at: Date.now(),
    features: episodeFeaturesOf(project),
  });
  if (!saveBrainMemory(next)) {
    useStore.getState().toast('⚠️ Stockage plein : ta retouche n’a pas pu nourrir la mémoire du cerveau.', 'error');
  }
}

/**
 * Choix aveugle → mémoire du cerveau (signal comparatif borné, en plus
 * du goût) : sans ça, la délibération ignorait les duels d'oreille.
 */
export function brainNoteBlindChoice(winner: Project, loser: Project): void {
  // Clé de paire stable (versions triées) : re-choisir la même paire
  // remplace l'épisode au lieu d'en empiler un second, changer d'avis
  // remplace la direction sans gonfler les habitudes.
  const pairId = [`${winner.id}@${winner.updatedAt}`, `${loser.id}@${loser.updatedAt}`]
    .sort().join('|');
  const next = recordBlindChoiceEpisode(loadBrainMemory(), {
    id: pairId,
    at: Date.now(),
    winner: episodeFeaturesOf(winner),
    loser: episodeFeaturesOf(loser),
  });
  if (!saveBrainMemory(next)) {
    useStore.getState().toast('⚠️ Stockage plein : ton choix aveugle n’a pas pu nourrir la mémoire du cerveau.', 'error');
  }
}

// ---------------------------------------------------------------- taste

export function loadTaste(): Taste {
  let raw: string | null = null;
  let taste: Taste;
  try {
    raw = localStorage.getItem(TASTE_KEY);
    if (!raw) {
      taste = emptyTaste();
    } else {
      const parsed = JSON.parse(raw) as unknown;
      taste = normalizeTaste(parsed);
      // Perte partielle ou totale à la normalisation (genres ou journal
      // des verdicts) : quarantaine de l'original avant écrasement,
      // dédupliquée ; le reste lisible est sauvé, jamais de perte muette.
      const root = typeof parsed === 'object' && parsed !== null
        ? parsed as { genres?: unknown; verdicts?: unknown } : null;
      const keyCount = (v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v)
        ? Object.keys(v).length : 0);
      const dropped = Math.max(0, keyCount(root?.genres) - Object.keys(taste.genres).length)
        + Math.max(0, keyCount(root?.verdicts) - Object.keys(taste.verdicts ?? {}).length);
      if (dropped > 0) {
        quarantineRaw(TASTE_KEY, raw,
          `Goût stocké partiellement illisible (${dropped} entrée(s) écartée(s), reste sauvé).`);
      }
    }
  } catch {
    if (raw) quarantineRaw(TASTE_KEY, raw, 'Goût stocké illisible (JSON corrompu), reparti à zéro.');
    taste = emptyTaste();
  }
  return syncTasteBridge(taste);
}

/**
 * Pont goût effectif (vague 2) : learning.taste CrewOS (miroir
 * localStorage du store) alimente les affinités du Taste unique ;
 * au premier lancement (goût vierge, drapeau absent), le seed Spotify
 * observé est appliqué une fois avec provenance. Les verdicts de
 * Lorenzo ne sont jamais touchés ni fabriqués.
 */
function syncTasteBridge(taste: Taste): Taste {
  try {
    const mirror = localStorage.getItem(LEARNING_TASTE_KEY);
    if (mirror) {
      const tags = JSON.parse(mirror) as unknown;
      if (typeof tags === 'object' && tags !== null && !Array.isArray(tags)) {
        const mapped = mapLearningTaste(tags as Record<string, number>);
        if (Object.keys(mapped.affinities).length || Object.keys(mapped.moodAffinities).length) {
          const next = applyTasteBridge(taste, mapped, 'learning.taste CrewOS (Spotify/feedback)');
          if (JSON.stringify(next.affinities) !== JSON.stringify(taste.affinities)
            || JSON.stringify(next.moodAffinities) !== JSON.stringify(taste.moodAffinities)) {
            saveTaste(next);
          }
          return next;
        }
      }
    }
    if (isVirginTaste(taste) && !localStorage.getItem(TASTE_SEED_KEY)) {
      const seeded = applyTasteBridge(
        taste, seedMappedTaste(),
        'seed Spotify de premier lancement (métadonnées observées, corrigeable)',
      );
      // Drapeau seulement si le goût seedé est réellement sauvegardé :
      // avant, un quota plein posait le drapeau et perdait le seed.
      if (saveTaste(seeded)) {
        localStorage.setItem(TASTE_SEED_KEY, new Date().toISOString());
      }
      return seeded;
    }
  } catch {
    // Stockage indisponible : le goût en mémoire reste utilisable.
  }
  return taste;
}

/** Récap visible de l'apprentissage, pour l'accueil (import paresseux). */
export function tasteRecapLines(): string[] {
  return tasteRecap(loadTaste());
}

/** false = quota plein/indisponible : l'appelant doit le dire, pas l'avaler.
 * Sur quota, compaction du journal d'abord (plus anciens verdicts
 * d'abord ; compteurs, scores et duels restent) avant de perdre le
 * verdict qu'on vient de donner — compaction dite, jamais silencieuse. */
export function saveTaste(t: Taste): boolean {
  try {
    localStorage.setItem(TASTE_KEY, JSON.stringify(t));
    return true;
  } catch {
    const entries = Object.entries(t.verdicts ?? {});
    for (const dropCount of [Math.ceil(entries.length / 2), entries.length]) {
      if (!dropCount) continue;
      try {
        localStorage.setItem(TASTE_KEY, JSON.stringify({
          ...t, verdicts: Object.fromEntries(entries.slice(dropCount)),
        }));
        useStore.getState().pushLog({
          agent: 'director', kind: 'warn',
          text: `Stockage plein : les ${dropCount} plus anciens verdicts du journal de goût ont été oubliés pour sauvegarder (compteurs et penchants intacts). Exporte une sauvegarde totale pour tout garder.`,
        });
        return true;
      } catch { /* compaction insuffisante : essayer plus, puis dire l'échec */ }
    }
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
    // Réparation (cerveau4) : goût sauvegardé mais mémoire cerveau
    // perdue sur un quota plein — re-taper le même avis répare la
    // mémoire au lieu d'être bloqué par « déjà enregistré ».
    const resolved = latestBrainEpisodeFor(p.id);
    if (resolved?.outcome?.liked !== liked && brainResolveVerdict(p, liked)) {
      st.toast('Avis déjà dans le goût : mémoire du cerveau réparée avec le même verdict, rien compté deux fois.');
      return;
    }
    st.toast('Avis déjà enregistré pour cette version du beat : rien n’a été compté deux fois.');
    return;
  }
  const t = recordFeedback(before, p, liked);
  if (!saveTaste(t)) {
    st.toast('⚠️ Stockage plein : ton avis de goût n’a pas pu être sauvegardé sur l’appareil.', 'error');
    return;
  }
  brainResolveVerdict(p, liked);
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
 * Verdict garder / pas pour moi sur un titre sauvegardé (album, radio,
 * récents) sans l'ouvrir : même apprentissage que rateBeat, dédoublonné
 * par verdictFor, échec de stockage dit franchement. Renvoie le verdict
 * effectif, ou undefined si le titre est introuvable.
 */
export async function rateStoredProject(id: string, liked: boolean): Promise<boolean | undefined> {
  const st = useStore.getState();
  const project = st.project.id === id ? st.project : await db.loadProject(id).catch(() => undefined);
  if (!project) {
    st.toast('Titre introuvable : verdict non enregistré.', 'error');
    return undefined;
  }
  const before = loadTaste();
  const previous = verdictFor(before, project);
  if (previous === liked) {
    const resolved = latestBrainEpisodeFor(project.id);
    if (resolved?.outcome?.liked !== liked && brainResolveVerdict(project, liked)) {
      st.toast(`Avis déjà dans le goût pour « ${project.name} » : mémoire du cerveau réparée.`);
      return liked;
    }
    st.toast(`Avis déjà enregistré pour « ${project.name} ».`);
    return liked;
  }
  if (!saveTaste(recordFeedback(before, project, liked))) {
    st.toast('⚠️ Stockage plein : verdict non sauvegardé.', 'error');
    return previous;
  }
  brainResolveVerdict(project, liked);
  st.toast(liked
    ? `« ${project.name} » gardé.`
    : `« ${project.name} » écarté (conservé dans Mes projets).`);
  return liked;
}

/**
 * Une retouche réussie apprend au goût du style (« plus simple »,
 * « plus calme »…) : les générations suivantes penchent en conséquence.
 * Échec de stockage dit honnêtement, jamais avalé.
 */
export function learnFromCorrection(genreId: string, instruction: string): void {
  // Goût d'abord (inf15, même ordre que les verdicts) : avant, le
  // cerveau apprenait la retouche même si le goût échouait sur quota,
  // et le toast disait « pas apprise » alors qu'elle penchait déjà.
  const { taste, labels } = recordCorrection(loadTaste(), genreId, instruction);
  if (!labels.length) return;
  if (!saveTaste(taste)) {
    useStore.getState().toast('⚠️ Stockage plein : ta retouche n’a pas pu être apprise pour les prochains beats.', 'error');
    return;
  }
  brainNoteCorrection(instruction);
  useStore.getState().pushLog({
    agent: 'director', kind: 'info',
    text: `Noté pour tes prochains beats${genreId ? ' de ce style et en libre' : ' en libre'} : ${labels.join(', ')} (appris de ta retouche, sur l’appareil).`,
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


export function loadSignature(): SignatureProfile | undefined {
  return loadTaste().signature;
}

/** Enregistre le profil (verrouillé = figé : refus si on tente de le bouger). */
export function saveSignature(profile: SignatureProfile): boolean {
  const st = useStore.getState();
  const current = loadTaste();
  if (current.signature?.locked && profile.locked
    && JSON.stringify(normalizeSignature(profile)) !== JSON.stringify(current.signature)) {
    st.toast('Signature verrouillée : déverrouille-la d’abord pour la modifier.', 'error');
    return false;
  }
  const next = normalizeSignature(profile);
  if (!saveTaste({ ...current, signature: next })) {
    st.toast('⚠️ Stockage plein : ta signature n’a pas pu être sauvegardée.', 'error');
    return false;
  }
  st.toast(describeSignature(next));
  return true;
}

/** Dérive le profil depuis le morceau ouvert (mesures réelles, dosable ensuite). */
export function deriveSignatureFromCurrent(): SignatureProfile | null {
  const st = useStore.getState();
  if (loadTaste().signature?.locked) {
    st.toast('Signature verrouillée : déverrouille-la d’abord pour la redériver.', 'error');
    return null;
  }
  const derived = deriveSignature(st.project);
  if (!saveSignature(derived)) return null;
  st.pushLog({
    agent: 'mix', kind: 'info',
    text: `Signature dérivée de « ${st.project.name} » : ${describeSignature(derived)} Dose-la, verrouille-la si elle te ressemble.`,
  });
  return derived;
}

/** Applique le profil au morceau ouvert tout de suite (undo possible). */
export function applySignatureToCurrent(): void {
  const st = useStore.getState();
  const profile = loadSignature();
  if (!profile?.enabled) {
    st.toast('Signature inactive : active-la ou dérive-la depuis ce morceau d’abord.', 'error');
    return;
  }
  const result = applySignature(st.project, profile);
  if (result.project !== st.project) st.replaceProject(result.project);
  st.toast(result.lines[0] ?? describeSignature(profile));
}

export function resetTaste(): boolean {
  const saved = saveTaste(emptyTaste());
  try {
    // Reset explicite : le seed de premier lancement ne revient pas.
    localStorage.setItem(TASTE_SEED_KEY, new Date().toISOString());
  } catch { /* stockage indisponible */ }
  return saved;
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
  // Échec de sauvegarde dit (-1) : l'appelant ne doit pas marquer le
  // bundle comme appliqué, sinon le goût importé serait perdu en silence.
  if (applied && !saveTaste(taste)) return -1;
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
  const { project, staged } = await produceProposal(brief, ctx);
  try {
    commitSamples(staged);
    return project;
  } finally {
    activeStagedStores.delete(staged);
  }
}

/**
 * Produit un morceau complet SANS toucher au projet ouvert ni à sa
 * bibliothèque : la proposition autonome reste stagée jusqu'à ce que
 * Lorenzo l'écoute/la garde (commit) ou la jette (abandon du staged).
 */
async function produceProposal(brief: Brief, ctx: AgentContext): Promise<{ project: Project; staged: SampleStore }> {
  const staged = new SampleStore();
  activeStagedStores.add(staged);
  try {
    // Cerveau : délibération avant production (hypothèses concurrentes,
    // débat des rôles, prédiction annoncée), brief ajusté borné —
    // genre/humeur/BPM/clé/verrou jamais touchés, libre par défaut.
    const memory = loadBrainMemory();
    const eco = typeof brief.tournament === 'object'
      && (brief.tournament.budgetMs ?? 3000) <= 1500;
    const deliberatedAt = Date.now();
    useStore.getState().setBusyPhase('Délibération de la crew…');
    const deliberation = deliberate(brief, memory, deliberatedAt, {
      resourceBudget: eco ? 'eco' : 'normal',
    });
    const st = useStore.getState();
    st.pushLog({
      agent: 'director', kind: 'think', text: deliberation.lines[0]!,
      detail: [
        ...deliberation.plan.map((s) => `· ${s.step} (${s.owner}) — vérifie : ${s.verify}`),
        ...deliberation.debate
          .filter((v) => v.hypothesisId === deliberation.chosen.id)
          .map((v) => `${v.agent} [${v.criterion}] ${v.score > 0 ? '+' : ''}${v.score} : ${v.argument}`),
      ].join('\n'),
    });
    st.pushLog({ agent: 'critic', kind: 'think', text: deliberation.lines[1]! });
    let produced = await produceBeat(deliberation.brief, agentContext(ctx.signal, staged));
    // Auto-réflexion après mesure : faute dure mesurée (review/notes/
    // exclusion déclarée) → UNE réparation ciblée, gardée seulement si
    // la review remesurée est meilleure. Verrous : reviseBeat passe par
    // le même pipeline mesuré + rack, rien n'écrase un verrou.
    const reviewScores = produced.crew?.review ?? {};
    const reflection = reflectOnTake({
      predictedKeepProb: deliberation.predicted.keepProb,
      reviewScores,
      vetoActive: !!produced.crew?.veto?.active,
    });
    const noteFaults = diagnoseProjectNotes(produced).filter((f) => f.score < 50);
    const excludedPreset = memory.exclusions.find((ex) => produced.tracks.some((t) =>
      (t.synth?.preset ?? '').toLowerCase().includes(ex.toLowerCase())
      || t.name.toLowerCase().includes(ex.toLowerCase())));
    const repair = reflection.repair ?? noteFaults[0]
      ?? (excludedPreset
        ? { criterion: `exclusion « ${excludedPreset} »`, score: 0, role: 'sound' as const, repairInstruction: 'change les sons, nouveaux timbres' }
        : null);
    st.pushLog({ agent: 'critic', kind: 'think', text: reflection.lines.join(' ') });
    if (repair && !ctx.signal?.aborted) {
      useStore.getState().setBusyPhase('Réparation ciblée, remesurée avant d’être gardée…');
      try {
        const revised = await reviseBeat(
          produced, repair.repairInstruction,
          agentContext(ctx.signal, staged),
          ((produced.crew?.seed ?? 1) ^ 0x2f6e2b1) >>> 0,
        );
        if (!revised.restart) {
          const beforeMean = reflection.diagnosis.reviewMean;
          const afterScores = revised.project.crew?.review ?? {};
          const afterMean = Object.values(afterScores).length
            ? Object.values(afterScores).reduce((a, v) => a + v, 0) / Object.values(afterScores).length
            : 0;
          const stillExcluded = !!excludedPreset && revised.project.tracks.some((t) =>
            (t.synth?.preset ?? '').toLowerCase().includes(excludedPreset.toLowerCase())
            || t.name.toLowerCase().includes(excludedPreset.toLowerCase()));
          const afterHardFaults = diagnoseProjectNotes(revised.project)
            .filter((f) => f.score < 50).length;
          const decision = repairKeepDecision({
            beforeMean, afterMean: Math.round(afterMean * 10) / 10,
            beforeHardFaults: noteFaults.length, afterHardFaults, stillExcluded,
          });
          if (decision.keep) {
            produced = revised.project;
            st.pushLog({
              agent: repair.role, kind: 'done',
              text: `Réparation ciblée gardée (${repair.criterion}) : ${decision.reason}.`,
            });
          } else {
            st.pushLog({
              agent: 'critic', kind: 'warn',
              text: `Réparation ciblée écartée (${repair.criterion}) : ${decision.reason}, je garde la prise d’origine.`,
            });
          }
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        st.pushLog({
          agent: 'critic', kind: 'warn',
          text: `Réparation ciblée impossible (${errorFr(e)}) : prise d’origine conservée.`,
        });
      }
    }
    // Épisode décision → résultat : prédiction annoncée AVANT verdict,
    // review mesurée attachée ; le verdict de Lorenzo résoudra.
    const finalScores = produced.crew?.review ?? {};
    const reviewMean = Object.values(finalScores).length
      ? Math.round((Object.values(finalScores).reduce((a, v) => a + v, 0)
        / Object.values(finalScores).length) * 10) / 10 : undefined;
    // Id unique par production : l'id projet est déterministe par
    // graine, régénérer la même graine remplaçait l'épisode déjà jugé
    // (calibration perdue, habitudes fantômes). Le verdict résout la
    // décision la plus récente du projet.
    const decisionSaved = saveBrainMemory(recordEpisode(loadBrainMemory(), {
      id: `decision-${produced.id}@${produced.updatedAt}`,
      at: Date.now(), kind: 'decision', projectId: produced.id,
      decision: `Hypothèse « ${deliberation.chosen.label} » pour « ${produced.name} » (${deliberation.chosen.rationale})`,
      features: episodeFeaturesOf(produced),
      predicted: {
        keepProb: deliberation.predicted.keepProb,
        confidence: deliberation.predicted.confidence,
        at: deliberatedAt,
        ...(reviewMean !== undefined ? { reviewMean } : {}),
      },
      // Snapshot débat (sans arguments) : fiabilité des rôles et UCB
      // appris sur le verdict réel qui résoudra cet épisode.
      deliberation: {
        chosen: deliberation.chosen.id,
        votes: deliberation.debate.map((v) => ({
          agent: v.agent, hypothesisId: v.hypothesisId,
          score: v.score, criterion: v.criterion,
        })),
      },
      outcome: {
        ...(reviewMean !== undefined ? { reviewMean } : {}),
        veto: !!produced.crew?.veto?.active, at: Date.now(),
      },
      importance: 0.65,
    }));
    if (!decisionSaved) {
      st.pushLog({
        agent: 'director', kind: 'warn',
        text: 'Stockage plein : la prédiction de ce morceau n’a pas pu être mémorisée — ton verdict nourrira quand même le goût, mais pas la calibration du cerveau.',
      });
    }
    // Ordre vague 2 : le rack auto a été appliqué dans produceBeat, avant
    // le mix mesuré et le mastering. Rien ne change après le master —
    // seule la bibliothèque de samples stagée est attachée ici.
    const project = { ...produced, library: staged.list().map((m) => m.id) };
    return { project, staged };
  } catch (e) {
    activeStagedStores.delete(staged);
    throw e;
  }
}

/** État du rack d'effets (mode auto/assisté/manuel + verrous de Lorenzo). */
function loadEffectsRack(): EffectsRackState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(EFFECTS_RACK_KEY);
    return normalizeEffectsRackState(raw ? JSON.parse(raw) as unknown : null);
  } catch {
    if (raw) quarantineRaw(EFFECTS_RACK_KEY, raw, 'Rack d’effets illisible (JSON corrompu).');
    return normalizeEffectsRackState(null);
  }
}

/**
 * Rack auto hors génération (retouche Claude/gateway/locale) : mêmes
 * règles que le pipeline — mode, verrous, journal. Retourne le projet
 * résultant sans l'installer ; l'appelant remesure si ça a bougé.
 */
function applyAutoEffectsLogged(project: Project): Project {
  const result = applyAutoEffectsRack(project, loadEffectsRack());
  const st = useStore.getState();
  if (result.mode === 'auto') {
    st.pushLog({
      agent: 'mix', kind: 'done',
      text: `Effets réglés automatiquement par les agents (${result.applied} réglage(s) piste(s) + retours reverb/delay${result.skipped ? `, ${result.skipped} ignoré(s) par verrou/bypass` : ''}). Touche-les en manuel dans Mix quand tu veux : tes verrous ne seront jamais écrasés.`,
      detail: result.explanations.join('\n'),
    });
  } else {
    st.pushLog({
      agent: 'mix', kind: 'info',
      text: result.explanations[0] ?? 'Effets non modifiés automatiquement.',
      detail: result.explanations.join('\n'),
    });
  }
  return result.project;
}

/** Signature des paramètres audio (mixer + retours + master). */
function audioParamsSignature(project: Project): string {
  return JSON.stringify({
    tracks: project.tracks.map((t) => [t.id, t.mixer]),
    fx: project.fx,
    master: project.master,
  });
}

/**
 * Après une retouche agent : rack auto ré-appliqué, verrous restaurés,
 * puis — si un paramètre audio a bougé — mastering remesuré et review
 * recalculée avant livraison. Zéro paramètre modifié après le master
 * sans remesure (vague 2), y compris sur les chemins Claude/gateway.
 */
async function reapplyAutoEffects(beforeEffects: Project, ctx: AgentContext): Promise<void> {
  const st = useStore.getState();
  const current = st.project;
  let next = restoreLockedEffects(beforeEffects, applyAutoEffectsLogged(current), loadEffectsRack());
  if (audioParamsSignature(next) !== audioParamsSignature(current)) {
    const genre = genreById(next.genre);
    const mastered = await autoMaster(next, genre, agentContext(ctx.signal));
    next = mastered.project;
    const review = reviewProject(next, {
      lockExpected: ['808', 'dembow'].includes(genre.bass.style) && !next.crew?.worldDeep,
    });
    next = { ...next, crew: next.crew ? { ...next.crew, review: review.scores } : next.crew };
    st.pushLog({
      agent: 'master', kind: 'done',
      text: mastered.lufs !== undefined
        ? `Master remesuré après les effets auto : ${mastered.lufs.toFixed(1)} LUFS. Le projet livré est exactement celui mesuré.`
        : 'Master refait après les effets auto : le projet livré est exactement celui mesuré.',
      detail: [...mastered.lines, ...review.lines].join('\n'),
    });
  }
  if (next !== current) st.replaceProject(next, { history: false });
}

export interface AlbumResult {
  title: string;
  tracks: Array<{ id: string; name: string; role: string; interlude: boolean; saved: boolean }>;
  /** titres non sauvegardés (base indisponible/pleine), dits franchement */
  unsaved: number;
}

/**
 * Album complet automatique : plan d'arc (agents/album.ts), puis chaque
 * titre produit par le pipeline ordinaire et sauvegardé dès qu'il existe
 * (un arrêt en cours garde les titres déjà faits dans Mes projets).
 * À la fin, le premier titre s'ouvre et joue : ouvrir → écouter.
 */
export async function generateAlbum(
  opts: import('../agents/album').AlbumOptions,
  autoplay = true,
  signal?: AbortSignal,
): Promise<AlbumResult | null> {
  const { planAlbum } = await import('../agents/album');
  const plan = planAlbum(opts);
  let result: AlbumResult | null = null;
  await withRun(`L’équipe fabrique l’album « ${plan.title} »…`, async (ctx) => {
    const st = useStore.getState();
    engine.stop();
    st.clearLog();
    st.pushLog({
      agent: 'producer', kind: 'start',
      text: `Album « ${plan.title} » : ${plan.tracks.length} titres, arc ${plan.tracks.map((t) => t.role).join(' → ')}. Même univers (${plan.genre}, ${plan.mood}), tonique commune, tempo de base ${plan.baseBpm} BPM modulé par l’arc, interludes courts. Chaque titre est produit et sauvegardé un par un ; tu peux arrêter, les titres déjà faits resteront dans Mes projets.`,
      detail: plan.arcSummary,
    });
    const done: AlbumResult['tracks'] = [];
    const recent: string[] = [];
    let firstStaged: SampleStore | null = null;
    let firstProject: Project | null = null;
    for (const track of plan.tracks) {
      st.setBusy(true, `Album « ${plan.title} » — titre ${track.index}/${plan.tracks.length} : ${track.title} (${track.role})…`);
      st.pushLog({
        agent: 'producer', kind: 'info',
        text: `Titre ${track.index}/${plan.tracks.length} — « ${track.title} » (${track.role}${track.interlude ? ', interlude court' : ''}, énergie d’arc ${Math.round(track.arcEnergy * 100)} %).`,
      });
      const brief: Brief = {
        ...track.brief,
        taste: biasFor(loadTaste(), plan.genre),
        feedback: feedbackFor(loadTaste(), plan.genre),
        recentProgressions: [...recent],
      };
      const { project, staged } = await produceProposal(brief, ctx);
      const withAlbum: Project = {
        ...project,
        crew: project.crew ? {
          ...project.crew,
          album: {
            title: plan.title, index: track.index, total: plan.tracks.length,
            role: track.role, ...(track.interlude ? { interlude: true } : {}),
          },
        } : project.crew,
      };
      if (withAlbum.crew?.progression) recent.unshift(withAlbum.crew.progression);
      let saved = false;
      if (db.available()) {
        try {
          await db.saveProjectAndSamples(withAlbum, staged.entries().map((e) => ({ meta: e.meta, data: e.data })));
          saved = true;
        } catch (e) {
          st.pushLog({
            agent: 'producer', kind: 'warn',
            text: `Titre ${track.index} produit mais non sauvegardé (${errorFr(e)}) : il ne survivra pas à la fermeture sauf si c’est celui qu’on ouvre.`,
          });
        }
      }
      if (!firstProject) {
        firstProject = withAlbum;
        firstStaged = staged;
      } else {
        activeStagedStores.delete(staged);
      }
      done.push({ id: withAlbum.id, name: withAlbum.name, role: track.role, interlude: track.interlude, saved });
      rememberProgression(withAlbum);
    }
    const unsaved = done.filter((t) => !t.saved).length;
    result = { title: plan.title, tracks: done, unsaved };
    st.pushLog({
      agent: 'producer', kind: 'done',
      text: `Album « ${plan.title} » terminé : ${done.length} titres (${done.filter((t) => t.interlude).length} interlude(s)), ${done.length - unsaved} sauvegardé(s) dans Mes projets sous « ${plan.title} — … »${unsaved ? `, ${unsaved} non sauvegardé(s) (base indisponible ou pleine) — seul le titre ouvert ci-dessous est conservé en mémoire` : ''}. J’ouvre le premier titre.`,
      detail: plan.arcSummary,
    });
    if (firstProject && firstStaged) {
      commitSamples(firstStaged);
      activeStagedStores.delete(firstStaged);
      st.replaceProject(firstProject);
      useStore.setState({
        patternId: firstProject.patterns[0].id,
        selectedTrackId: firstProject.tracks[0]?.id ?? null,
        page: 0, playMode: 'song',
      });
      if (autoplay) startPlayback('song', firstProject.patterns[0].id);
    }
  }, signal);
  return result;
}

/** Goût branché sur un brief : libre = caractéristiques, sinon style explicite. */
function tasteForBrief(brief: Brief, genreId: string, free: boolean) {
  const taste = loadTaste();
  return {
    taste: brief.taste ?? (free ? freeBiasFor(taste) : biasFor(taste, genreId)),
    feedback: brief.feedback ?? (free ? undefined : feedbackFor(taste, genreId)),
    recentProgressions: brief.recentProgressions ?? (free ? [] : recentProgressions(genreId)),
  };
}

/** Makes a new beat from a brief, then (Claude mode) lets Maestro refine it. */
export async function generateBeat(brief: Brief, autoplay = true, signal?: AbortSignal): Promise<void> {
  // Marqueur de reprise (inf20) : reload en pleine création manuelle
  // = dit une fois au boot, projet précédent intact. Effacé dans le
  // finally de cette session (succès, échec, arrêt) ; seul un
  // rechargement le laisse derrière lui.
  // Ne jamais écraser le marqueur d'une création autonome en cours
  // (tap pendant qu'elle tourne : withRun refusera, son marqueur doit
  // survivre pour la reprise).
  const manualStartedAt = Date.now();
  const before = loadAutoCrewRecord();
  if (!before.inProgress) {
    saveAutoCrewRecord({
      ...before,
      inProgress: {
        startedAt: manualStartedAt, asCurrent: false, manual: true, variant: 0,
        label: brief.free || !brief.genre ? 'libre' : brief.genre,
      },
    });
  }
  try {
    await generateBeatRun(brief, autoplay, signal);
  } finally {
    const record = loadAutoCrewRecord();
    if (record.inProgress?.manual && record.inProgress.startedAt === manualStartedAt) {
      saveAutoCrewRecord({ ...record, inProgress: null });
    }
  }
}

async function generateBeatRun(brief: Brief, autoplay: boolean, signal?: AbortSignal): Promise<void> {
  await withRun('L’équipe fabrique ton beat…', async (ctx) => {
    const st = useStore.getState();
    const wasPlaying = engine.playing && !engine.paused; // une pause ne repart pas toute seule
    const resumeMode = st.playMode;
    const resumePattern = st.patternId;
    engine.stop();
    st.clearLog();
    // the style the brief really asks for (the prompt can name another one), and what the user liked in it
    const genreId = subgenreById(brief.subgenre)?.genre ?? interpretPrompt(brief.prompt ?? '').genre ?? brief.genre;
    // Libre par défaut : goût par caractéristiques des morceaux
    // gardés/jetés, pas par étiquette de genre.
    const free = brief.free || !genreId;
    let project: Project;
    try {
      project = await produceStaged({ ...brief, ...tasteForBrief(brief, genreId, free) }, ctx);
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
      const beforeClaude = useStore.getState().project;
      const c = await getCrew(agentContext(ctx.signal));
      try {
        await c.ask(
        `Brief de l'utilisateur : style ${brief.free || !brief.genre ? 'libre' : brief.genre}, ambiance ${brief.mood || 'libre'}, ${brief.structure === 'song' ? 'morceau complet' : 'boucle'}, énergie ${Math.round(brief.energy * 100)} %, complexité ${Math.round(brief.complexity * 100)} %${brief.prompt ? `. Sa demande : « ${brief.prompt} »` : ''}.\n` +
          (brief.reference ? `Morceau de référence mesuré sur l'appareil (« ${brief.reference.name} ») : ${describeReference(brief.reference)}. Vise sa couleur et son énergie sans rien copier.\n` : '') +
          'La première version a été faite par les moteurs locaux de l’équipe (ci-dessous). Fais-en un beat qui colle parfaitement au brief : réécris ce qui est faible (mélodie et batterie en priorité), délègue aux spécialistes quand il faut du savoir-faire, garde ce qui marche, vérifie le mix à l’écoute. Termine par un résumé court.',
        );
        await reapplyAutoEffects(beforeClaude, ctx);
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        // Reprise après échec : la version locale est déjà là et jouable,
        // on la garde et on le dit — pas d'erreur qui écrase le beat.
        const msg = crewModule ? crewModule.describeApiError(e) : errorFr(e);
        st.pushLog({ agent: 'producer', kind: 'warn', text: `Peaufine Claude impossible (${msg}) : je garde la version de l’équipe locale, déjà prête et jouable.` });
      }
    } else if (gatewayReady()) {
      st.pushLog({ agent: 'producer', kind: 'info', text: 'Moteur de génération : équipe locale (0 €, rien n’a quitté l’appareil). Ton AI Gateway hybride sert aux retouches demandées dans le chat, selon ta politique local/cloud.' });
      if (autoplay) startPlayback(useStore.getState().playMode, project.patterns[0].id);
    } else if (autoplay) {
      startPlayback(useStore.getState().playMode, project.patterns[0].id);
    }
    // Prise forte mesurée : variante anticipée en idle borné (avant :
    // déclencheur décrit mais jamais branché). Toutes les bornes
    // s'appliquent au tir (autonomie, batterie, fenêtre 6 h, proposition
    // en attente, annulable) — jamais pendant l'écoute en cours forcée.
    if (isStrongTake(useStore.getState().project.crew?.review)) {
      scheduleAnticipation('strong-take');
    }
  }, signal);
}

/** A change request in plain words, to the local crew or to Claude. */
function restoreManualEffects(before: Project): void {
  let rackRaw: string | null = null;
  try {
    rackRaw = localStorage.getItem(EFFECTS_RACK_KEY);
    const rack = normalizeEffectsRackState(rackRaw ? JSON.parse(rackRaw) as unknown : null);
    const current = useStore.getState().project;
    const restored = restoreLockedEffects(before, current, rack);
    if (restored !== current) useStore.getState().replaceProject(restored, { history: false });
  } catch {
    // Verrous illisibles : ne pas casser l'action agent, mais garder une
    // copie en quarantaine au lieu de laisser le prochain save écraser.
    if (rackRaw) quarantineRaw(EFFECTS_RACK_KEY, rackRaw, 'Rack d’effets illisible (JSON corrompu).');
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
        await reapplyAutoEffects(beforeEffects, ctx);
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
          : errorFr(e);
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
        // Restart = retouche réussie aussi : goût libre si libre (avant :
        // biais du genre d'ancre seulement) et apprentissage de la
        // direction demandée (avant : return avant learnFromCorrection,
        // « plus simple, refais » n'apprenait rien).
        project = await produceStaged({ ...r.restart, ...tasteForBrief(r.restart, r.restart.genre, !!r.restart.free || !r.restart.genre) }, ctx);
      } catch (e) {
        if (wasPlaying && !engine.playing && !engine.starting) startPlayback(resumeMode, resumePattern);
        throw e;
      }
      rememberProgression(project);
      st.replaceProject(project);
      useStore.setState({ patternId: project.patterns[0].id, selectedTrackId: project.tracks[0]?.id ?? null, page: 0 });
      learnFromCorrection(project.genre ?? '', text);
      if (wasPlaying) startPlayback(useStore.getState().playMode, project.patterns[0].id);
      return;
    }
    st.replaceProject(r.project);
    await reapplyAutoEffects(beforeEffects, ctx);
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
    await reapplyAutoEffects(beforeEffects, ctx);
  }, signal);
}

export function busy(): boolean {
  return useStore.getState().busy;
}

// ---------------------------------------------------------- crew autonome
//
// Lorenzo : « les agents devraient créer seuls, sans que je lance quoi que
// ce soit ». À l'ouverture (et sur demande explicite), la crew produit un
// morceau complet — composition 12 agents, arrangement, effets auto, mix,
// mastering/QC — sans aucun geste. Projet en cours = proposition séparée
// sauvegardée dans Mes projets, jamais d'écrasement ; premier lancement =
// le morceau devient le projet ouvert. Une fois par jour, app ouverte
// uniquement, pause/arrêt faciles, rien n'est publié/dépensé/supprimé.

const AUTO_CREW_KEY = 'beatcrew.auto-crew.v1';

interface AutoCrewRecord {
  lastRunAt: number;
  proposalId: string | null;
  proposalName: string | null;
  /** dernière anticipation cerveau (fenêtre 6 h, brain-anticipation) */
  lastAnticipationAt?: number;
  /** tentatives de création autonome (variante de graine, libre3) */
  attempts?: number;
  /** création en cours (inf20) : présent au boot = interrompue par
   *  un rechargement/fermeture, reprise dite une fois, jamais doublée */
  inProgress?: CreationInProgress | null;
}

function loadAutoCrewRecord(): AutoCrewRecord {
  try {
    const raw = localStorage.getItem(AUTO_CREW_KEY);
    if (!raw) return { lastRunAt: 0, proposalId: null, proposalName: null };
    const parsed = JSON.parse(raw) as Partial<AutoCrewRecord>;
    return {
      lastRunAt: typeof parsed.lastRunAt === 'number' && Number.isFinite(parsed.lastRunAt) ? parsed.lastRunAt : 0,
      proposalId: typeof parsed.proposalId === 'string' && parsed.proposalId ? parsed.proposalId : null,
      proposalName: typeof parsed.proposalName === 'string' && parsed.proposalName ? parsed.proposalName : null,
      lastAnticipationAt: typeof parsed.lastAnticipationAt === 'number' && Number.isFinite(parsed.lastAnticipationAt)
        ? parsed.lastAnticipationAt : 0,
      attempts: typeof parsed.attempts === 'number' && Number.isFinite(parsed.attempts)
        ? Math.max(0, Math.floor(parsed.attempts)) : 0,
      inProgress: (() => {
        const m = parsed.inProgress;
        if (!m || typeof m !== 'object') return null;
        const startedAt = typeof m.startedAt === 'number' && Number.isFinite(m.startedAt) ? m.startedAt : 0;
        if (!startedAt) return null;
        return {
          startedAt,
          asCurrent: m.asCurrent === true,
          label: typeof m.label === 'string' && m.label ? m.label : 'libre',
          variant: typeof m.variant === 'number' && Number.isFinite(m.variant)
            ? Math.max(0, Math.floor(m.variant)) : 0,
          ...(m.manual === true ? { manual: true } : {}),
          ...(m.anticipation === true ? { anticipation: true } : {}),
        };
      })(),
    };
  } catch {
    return { lastRunAt: 0, proposalId: null, proposalName: null };
  }
}

function saveAutoCrewRecord(record: AutoCrewRecord): void {
  try {
    // Le compteur de tentatives survit aux enregistrements partiels
    // (garder/jeter/proposition) : sinon la variante de graine
    // repartait à 0 et le même morceau revenait le même jour.
    const previous = loadAutoCrewRecord();
    const merged = {
      ...record,
      attempts: record.attempts === undefined ? previous.attempts ?? 0 : record.attempts,
      // Marqueur de reprise (inf20) : préservé sauf effacement
      // explicite (null) — garder/jeter ne doit pas l'enterrer.
      inProgress: record.inProgress === undefined ? previous.inProgress ?? null : record.inProgress,
    };
    localStorage.setItem(AUTO_CREW_KEY, JSON.stringify(merged));
  } catch {
    // Stockage plein : la proposition reste dans Mes projets, seul le
    // pointeur de bannière est perdu — jamais bloquant.
  }
}

/** Proposition stagée en mémoire (samples non commités) en attente d'écoute. */
let autoProposal: { project: Project; staged: SampleStore } | null = null;
/** Projet de Lorenzo pendant l'écoute en aperçu d'une proposition. */
let previewPrevious: Project | null = null;

function setAutoCrewOff(message: string): void {
  useStore.getState().setAutoCrew({ status: 'off', message });
}

/**
 * Point d'entrée boot : décide (logique pure auto-crew.ts) puis agit.
 * Ne bloque jamais le démarrage ; le fil d'activité montre le travail.
 */
export async function maybeAutoCreateOnBoot(untouchedDefault: boolean): Promise<void> {
  const st = useStore.getState();
  const record = loadAutoCrewRecord();
  const flags = readAutonomyFlags();
  // Reprise après rechargement pendant une création (inf20) : le
  // marqueur persisté dit ce qui tournait. Avant, la création
  // repartait en silence avec une autre graine (tentative comptée,
  // attente doublée sans un mot), ou un second morceau le même jour
  // si le premier avait atterri juste avant le reload.
  const marker = record.inProgress ?? null;
  if (marker) {
    const crewAllowed = st.settings.autoCrew && st.settings.autonomyLevel >= 2
      && !flags.killSwitch && !flags.paused && !DEMO;
    const resume = decideCreationResume(marker, {
      hasPendingProposal: !!record.proposalId,
      // Atterri = projet CRÉÉ pendant la fenêtre de création (pas un
      // vieux projet simplement retouché depuis).
      currentLanded: !isEmptyProject(st.project) && st.project.createdAt >= marker.startedAt,
      untouchedDefault,
      crewAllowed,
    });
    if (resume.action === 'landed') {
      saveAutoCrewRecord({
        ...record, inProgress: null,
        lastRunAt: Math.max(record.lastRunAt, marker.startedAt),
      });
      st.setAutoCrew({
        status: 'current',
        message: `Reprise après rechargement : « ${st.project.name} » avait fini juste avant — rien recréé en double. Écoute, garde, retouche ou jette.`,
        proposalName: st.project.name,
        proposalGenre: st.project.genre,
        at: marker.startedAt,
      });
      return;
    }
    if (resume.action === 'resume') {
      await runAutoCreation(resume.asCurrent, undefined, marker);
      return;
    }
    // Dite une fois, marqueur consommé, puis décision normale du boot.
    saveAutoCrewRecord({ ...record, inProgress: null });
    if (resume.action === 'tell-only') {
      st.pushLog({
        agent: 'producer', kind: 'warn',
        text: resume.reason === 'manual'
          ? 'Reprise après rechargement : création manuelle interrompue, projet intact. Relance-la dans Créer.'
          : resume.reason === 'anticipation'
            ? 'Reprise après rechargement : préparation interrompue, rien perdu.'
            : 'Reprise après rechargement : crew en pause, création non relancée.',
      });
    }
  }
  const decision = decideAutoCrew({
    enabled: st.settings.autoCrew,
    autonomyLevel: st.settings.autonomyLevel,
    killSwitch: flags.killSwitch,
    paused: flags.paused,
    demo: DEMO,
    hasPendingProposal: !!record.proposalId,
    lastRunAt: record.lastRunAt,
    now: Date.now(),
    untouchedDefault,
  });
  if (decision.action === 'skip') {
    if (flags.killSwitch || flags.paused || !st.settings.autoCrew || st.settings.autonomyLevel < 2) setAutoCrewOff(decision.reason);
    else st.setAutoCrew({ status: 'idle', message: decision.reason });
    return;
  }
  if (decision.action === 'show-pending') {
    await showPendingAutoProposal(record);
    return;
  }
  await runAutoCreation(decision.action === 'create-current');
}

/** Recharge la proposition d'une session précédente (samples stagés). */
async function showPendingAutoProposal(record: AutoCrewRecord): Promise<void> {
  const st = useStore.getState();
  if (!record.proposalId || !db.available()) return;
  try {
    const stored = await db.loadProject(record.proposalId);
    if (!stored) {
      saveAutoCrewRecord({ ...record, proposalId: null, proposalName: null });
      return;
    }
    const project = normalizeProject(stored);
    const { staged } = await loadSamplesFor(project);
    activeStagedStores.add(staged);
    autoProposal = { project, staged };
    st.setAutoCrew({
      status: 'ready',
      message: `La crew a créé « ${project.name} » toute seule. Écoute-la, garde-la ou jette-la — ton projet en cours n’a pas été touché.`,
      proposalName: project.name,
      proposalGenre: project.genre,
      at: record.lastRunAt,
    });
  } catch (e) {
    console.warn('proposition autonome illisible', e);
    st.setAutoCrew({
      status: 'error',
      message: 'La proposition de la crew n’a pas pu être relue. Demande-lui un autre morceau ci-dessous — ton projet en cours n’a pas été touché.',
    });
  }
}

/** Création autonome complète (pipeline entier, zéro geste). */
async function runAutoCreation(
  asCurrent: boolean,
  preset?: { brief: Brief; label: string; anticipation?: AnticipationKind },
  resume?: CreationInProgress,
): Promise<void> {
  const st = useStore.getState();
  if (st.busy) {
    st.setAutoCrew({
      status: 'error',
      message: 'L’équipe travaille déjà : la crew autonome réessaiera à la prochaine ouverture, ou demande-lui un morceau quand elle aura fini.',
    });
    return;
  }
  // Variante persistée AVANT la création : un échec ou un Jeter
  // suivi d'une demande donne une autre graine, pas un rejeu.
  const recordBefore = loadAutoCrewRecord();
  // Reprise (inf20) : même variante déjà comptée, brief recalculé au
  // jour du début interrompu — même graine, pas un second morceau.
  const variant = resume ? resume.variant : recordBefore.attempts ?? 0;
  const { brief, label } = preset
    ?? chooseAutoBrief(
      loadTaste(), resume ? resume.startedAt : Date.now(),
      useStore.getState().settings.styleLock, variant,
    );
  const startedAt = Date.now();
  saveAutoCrewRecord({
    ...recordBefore,
    attempts: preset || resume ? recordBefore.attempts : variant + 1,
    inProgress: {
      startedAt, asCurrent, label, variant,
      ...(preset?.anticipation ? { anticipation: true } : {}),
    },
  });
  st.setAutoCrew({
    status: 'working',
    at: startedAt,
    message: resume
      ? `Reprise après rechargement : la création interrompue (${label}) repart de la même graine — rien n’est perdu, rien n’est doublé. Composition, arrangement, effets, mix et mastering automatiques…`
      : `La crew crée un morceau toute seule (${label}) : composition, arrangement, effets, mix et mastering automatiques…`,
  });
  let done = false;
  await withRun('La crew crée un morceau pour toi…', async (ctx) => {
    if (asCurrent) st.clearLog();
    if (resume) {
      st.pushLog({
        agent: 'producer', kind: 'warn',
        text: 'Reprise après rechargement : je repars de la même graine que la création interrompue, pas d’un nouveau tirage.',
      });
    }
    st.pushLog({
      agent: 'producer', kind: 'start',
      text: asCurrent
        ? `Mode autonome : je crée ton premier morceau complet (${label}), sans que tu aies rien à lancer.`
        : `Mode autonome : je crée une proposition (${label}) sans toucher ton projet en cours.`,
    });
    const { project, staged } = await produceProposal(
      { ...brief, ...tasteForBrief(brief, brief.genre, !!brief.free) },
      ctx,
    );
    rememberProgression(project);
    const now = Date.now();
    if (asCurrent) {
      try {
        commitSamples(staged);
      } finally {
        activeStagedStores.delete(staged);
      }
      st.replaceProject(project);
      useStore.setState({ patternId: project.patterns[0].id, selectedTrackId: project.tracks[0]?.id ?? null, page: 0, playMode: 'song' });
      saveAutoCrewRecord({ lastRunAt: now, proposalId: null, proposalName: null, inProgress: null, lastAnticipationAt: preset?.anticipation ? now : loadAutoCrewRecord().lastAnticipationAt });
      st.setAutoCrew({
        status: 'current',
        message: `La crew a créé « ${project.name} » toute seule, effets et mix compris. Appuie sur Écouter — ou demande une retouche.`,
        proposalName: project.name,
        proposalGenre: project.genre,
        at: now,
      });
    } else {
      autoProposal = { project, staged };
      // Sauvegardée comme projet séparé : retrouvable dans Mes projets
      // même si l'app se ferme avant l'écoute. Jamais d'écrasement.
      if (db.available()) {
        await db.saveProjectAndSamples(
          project,
          staged.entries().map((e) => ({ meta: e.meta, data: e.data })),
          { force: true },
        ).catch((e: unknown) => console.warn('proposition autonome non sauvegardée', e));
      }
      saveAutoCrewRecord({ lastRunAt: now, proposalId: project.id, proposalName: project.name, inProgress: null, lastAnticipationAt: preset?.anticipation ? now : loadAutoCrewRecord().lastAnticipationAt });
      st.setAutoCrew({
        status: 'ready',
        message: `La crew a créé « ${project.name} » toute seule. Écoute-la, garde-la ou jette-la — ton projet en cours n’a pas été touché.`,
        proposalName: project.name,
        proposalGenre: project.genre,
        at: now,
      });
    }
    st.pushLog({
      agent: 'producer', kind: 'done',
      text: `Morceau autonome prêt : « ${project.name} » (${project.tracks.length} pistes, ${project.bpm} BPM, arrangement + effets auto + mix + mastering terminés). Exports WAV/MP3 prêts dans Agents ou Projet.`,
    });
    done = true;
  });
  if (!done) {
    // Arrêt/échec vécu dans cette session : pas de marqueur fantôme,
    // la reprise ne concerne que le rechargement en pleine création.
    saveAutoCrewRecord({ ...loadAutoCrewRecord(), inProgress: null });
  }
  if (!done && useStore.getState().autoCrew.status === 'working') {
    // Statut terminal explicite (pas 'idle', indistinguable du boot) :
    // l'UI et les tests savent que la tentative est terminée en échec/arrêt.
    useStore.getState().setAutoCrew({
      status: 'error',
      message: 'Création autonome arrêtée ou en échec. La crew réessaiera à la prochaine ouverture, ou demande-lui un morceau ci-dessous.',
    });
  }
}

/** Bouton « Demander un morceau à la crew » : création immédiate, hors rythme quotidien. */
export async function requestAutoProposal(): Promise<void> {
  const st = useStore.getState();
  if (readAutonomyFlags().killSwitch) {
    st.toast('Kill switch actif : désactive-le (Réglages ou Studio OS) pour relancer la crew autonome.', 'error');
    setAutoCrewOff(KILL_SWITCH_MESSAGE);
    return;
  }
  if (st.busy) {
    st.toast('L’équipe travaille déjà : attends la fin ou arrête-la.');
    return;
  }
  if (!st.settings.autoCrew) st.setSettings({ autoCrew: true });
  if (st.settings.autonomyLevel < 2) st.setSettings({ autonomyLevel: 2 });
  await runAutoCreation(false);
}

/**
 * Écouter la proposition SANS la garder : elle s'ouvre en aperçu,
 * le projet de Lorenzo est sauvegardé et restaurable en un tap
 * (« Revenir à mon projet »). Avant, écouter = garder d'abord.
 */
export async function previewAutoProposal(): Promise<void> {
  const st = useStore.getState();
  if (!autoProposal) {
    if (st.autoCrew.status === 'current') startPlayback('song', st.project.patterns[0]?.id);
    return;
  }
  const { project, staged } = autoProposal;
  await saveNow();
  previewPrevious = st.project;
  await openProject(project, { staged });
  useStore.setState({ playMode: 'song' });
  st.setAutoCrew({
    status: 'preview',
    message: `Aperçu de « ${project.name} » : écoute, puis garde-la ou reviens à « ${previewPrevious.name} » — rien n’est perdu.`,
    proposalName: project.name,
    proposalGenre: project.genre,
    previousName: previewPrevious.name,
    at: loadAutoCrewRecord().lastRunAt,
  });
  startPlayback('song', project.patterns[0]?.id);
}

/** Revenir au projet de Lorenzo après un aperçu (proposition conservée). */
export async function returnFromAutoPreview(): Promise<void> {
  const st = useStore.getState();
  const previous = previewPrevious;
  previewPrevious = null;
  if (!previous) return;
  engine.stop();
  await openProject(previous, { fromDb: db.available() });
  const proposal = autoProposal?.project;
  st.setAutoCrew({
    status: proposal ? 'ready' : 'idle',
    message: proposal
      ? `Tu es revenu à « ${previous.name} ». La proposition « ${proposal.name} » t’attend : écoute-la, garde-la ou jette-la.`
      : `Tu es revenu à « ${previous.name} ».`,
    proposalName: proposal?.name,
    proposalGenre: proposal?.genre,
    at: loadAutoCrewRecord().lastRunAt,
  });
}

/** Écouter + garder la proposition : elle devient le projet ouvert. */
/**
 * Garder/jeter une proposition autonome nourrit le goût comme
 * J'aime / Pas pour moi (même recordFeedback, anti double comptage
 * par version) : chaque verdict de Lorenzo apprend aux agents.
 */
function recordProposalVerdict(project: Project, liked: boolean): void {
  // Même ordre que rateBeat (goût d'abord) : avant, le cerveau était
  // résolu et l'anticipation programmée même si le goût échouait sur
  // quota — divergence goût/cerveau créée par le chemin proposition.
  const before = loadTaste();
  if (verdictFor(before, project) === liked) {
    // Réparation mémoire si le cerveau, lui, avait perdu ce verdict.
    const resolved = latestBrainEpisodeFor(project.id);
    if (resolved?.outcome?.liked !== liked) brainResolveVerdict(project, liked);
    return;
  }
  if (!saveTaste(recordFeedback(before, project, liked))) {
    useStore.getState().toast('⚠️ Stockage plein : ton verdict n’a pas pu être appris pour les prochains beats.', 'error');
    return;
  }
  brainResolveVerdict(project, liked);
}

/** Fin commune « garder » (aperçu confirmé ou proposition ouverte). */
function finishKeepProposal(project: Project, previousName: string, play: boolean): void {
  const st = useStore.getState();
  const record = loadAutoCrewRecord();
  saveAutoCrewRecord({ ...record, proposalId: null, proposalName: null });
  st.setAutoCrew({
    status: 'current',
    message: `« ${project.name} » est à toi. Ton projet précédent « ${previousName} » reste dans Mes projets.`,
    proposalName: project.name,
    proposalGenre: project.genre,
    at: record.lastRunAt,
  });
  st.toast(`Proposition gardée : « ${project.name} ». « ${previousName} » reste dans Mes projets.`);
  if (play) startPlayback('song', project.patterns[0]?.id);
}

export async function keepAutoProposal(play = true): Promise<void> {
  const st = useStore.getState();
  if (st.autoCrew.status === 'preview' && autoProposal) {
    // Déjà ouverte en aperçu : garder = confirmer, sans réouvrir.
    const { project } = autoProposal;
    recordProposalVerdict(project, true);
    const previousName = previewPrevious?.name ?? 'ton projet précédent';
    autoProposal = null;
    previewPrevious = null;
    finishKeepProposal(project, previousName, play);
    return;
  }
  if (!autoProposal) {
    // Morceau autonome déjà ouvert (premier lancement) : garder
    // explicite depuis la bannière = verdict positif appris.
    if (st.autoCrew.status === 'current') recordProposalVerdict(st.project, true);
    // juste écouter.
    if (st.autoCrew.status === 'current' && play) {
      startPlayback('song', st.project.patterns[0]?.id);
    }
    return;
  }
  const { project, staged } = autoProposal;
  recordProposalVerdict(project, true);
  autoProposal = null;
  await saveNow(); // le projet précédent reste intact dans Mes projets
  const previousName = st.project.name;
  await openProject(project, { staged });
  useStore.setState({ playMode: 'song' });
  finishKeepProposal(project, previousName, play);
}

/** Jeter la proposition : le fichier reste dans Mes projets, et la
 * crew pourra en créer une autre dès la prochaine ouverture (le
 * rythme quotidien ne punit pas un rejet) ou tout de suite sur demande. */
export async function discardAutoProposal(): Promise<void> {
  const st = useStore.getState();
  // Jeter = verdict négatif appris (avant de restaurer l'ancien projet).
  const discarded = autoProposal?.project ?? (st.autoCrew.status === 'current' ? st.project : null);
  if (discarded) recordProposalVerdict(discarded, false);
  if (st.autoCrew.status === 'preview') await returnFromAutoPreview();
  if (autoProposal) {
    activeStagedStores.delete(autoProposal.staged);
    autoProposal = null;
  }
  saveAutoCrewRecord({
    lastRunAt: 0, proposalId: null, proposalName: null,
    lastAnticipationAt: loadAutoCrewRecord().lastAnticipationAt,
  });
  st.setAutoCrew({
    status: 'idle',
    message: 'Proposition écartée (elle reste retrouvable dans Mes projets). La crew en créera une autre à la prochaine ouverture — ou tout de suite si tu lui demandes.',
  });
}

/**
 * Verdict dit en phrase dans la discussion (« je garde ce morceau »,
 * « jette-le ») : même apprentissage qu'au bouton. Proposition en
 * aperçu ou morceau autonome ouvert = garder/jeter la proposition ;
 * proposition en attente non ouverte = verdict sur le morceau OUVERT
 * (celui qu'il écoute), jamais sur une proposition pas encore entendue.
 */
export async function applyVerbalVerdict(liked: boolean): Promise<string> {
  const st = useStore.getState();
  const name = st.project.name;
  // Promesse fidèle (inf15) : « la suite se prépare » seulement si une
  // anticipation est réellement programmée ET éligible (autonomie,
  // pause/kill, fenêtre 6 h, pas de proposition en attente). Avant,
  // c'était promis même crew en pause ou fenêtre consommée.
  const suite = (): string => {
    const flags = readAutonomyFlags();
    const record = loadAutoCrewRecord();
    const eligible = anticipationStatus().status === 'scheduled'
      && useStore.getState().settings.autoCrew
      && useStore.getState().settings.autonomyLevel >= 2
      && !flags.killSwitch && !flags.paused && !autoProposal && !record.proposalId
      && !(record.lastAnticipationAt && record.lastAnticipationAt <= Date.now()
        && Date.now() - record.lastAnticipationAt < ANTICIPATION_MIN_INTERVAL_MS);
    return eligible
      ? (liked ? ', la suite se prépare en arrière-plan (bornée, annulable)'
        : ', autre direction préparée en arrière-plan (bornée, annulable)')
      : '';
  };
  if (st.autoCrew.status === 'preview' && autoProposal) {
    if (liked) await keepAutoProposal(false); else await discardAutoProposal();
    return liked
      ? `« ${name} » gardé : goût et mémoire du cerveau nourris${suite()}.`
      : `« ${name} » jeté : verdict appris${suite()}.`;
  }
  if (st.autoCrew.status === 'current') {
    if (liked) await keepAutoProposal(false); else await discardAutoProposal();
    return liked
      ? `« ${name} » gardé : goût et mémoire du cerveau nourris${suite()}.`
      : `« ${name} » écarté : verdict appris (le morceau reste dans Mes projets)${suite()}.`;
  }
  const already = verdictFor(loadTaste(), st.project) === liked;
  rateBeat(liked);
  return already
    ? `Verdict déjà enregistré pour « ${name} » : rien compté deux fois.`
    : liked
      ? `« ${name} » gardé : goût et mémoire du cerveau nourris${suite()}.`
      : `« ${name} » jeté : verdict appris${suite()}.`;
}

/** Pause facile : plus aucune création automatique jusqu'à réactivation. */
export function pauseAutoCrew(): void {
  cancelAnticipation('Crew autonome en pause : anticipation annulée.');
  const st = useStore.getState();
  writeAutonomyFlags({ paused: true });
  st.setSettings({ autoCrew: false });
  if (st.busy && st.autoCrew.status === 'working') stopCrew();
  setAutoCrewOff('Crew autonome en pause : les agents attendent ta demande. Réactive-la quand tu veux.');
}

/** Réactivation depuis la bannière ou les réglages : relance réelle. */
export async function resumeAutoCrew(): Promise<void> {
  const st = useStore.getState();
  // Réactiver depuis la bannière lève pause ET kill switch : un seul geste,
  // une seule vérité (sinon la bannière promettrait ce que le kill bloque).
  writeAutonomyFlags({ paused: false, killSwitch: false });
  st.setSettings({ autoCrew: true });
  if (st.settings.autonomyLevel < 2) st.setSettings({ autonomyLevel: 2 });
  if (!st.busy && !autoProposal && st.autoCrew.status !== 'current') {
    await runAutoCreation(false);
    return;
  }
  st.setAutoCrew({
    status: st.autoCrew.status === 'off' ? 'idle' : st.autoCrew.status,
    message: 'Crew autonome réactivée : elle créera un morceau à la prochaine ouverture — ou tout de suite si tu lui demandes.',
  });
}

// ---------------------------------------------------------- anticipation cerveau
//
// Après un verdict (garder/jeter), un album ouvert incomplet ou une
// prise forte, le cerveau prépare la suite en idle borné : proposition
// séparée sauvegardée (même slot/bannière que la crew autonome),
// projet ouvert et verrous intacts, annulable, batterie respectée.

let anticipationTimer: ReturnType<typeof setTimeout> | null = null;
type AnticipationTrigger = 'kept' | 'discarded' | 'album-open' | 'strong-take';
let anticipationPending: { trigger: AnticipationTrigger; projectId: string } | null = null;
let anticipationState: { status: 'idle' | 'scheduled' | 'working'; message: string } = {
  status: 'idle', message: 'Anticipation : rien en préparation. Après ton prochain verdict, je préparerai la suite tout seul.',
};

export function anticipationStatus(): { status: string; message: string } {
  return { ...anticipationState };
}

export function cancelAnticipation(reason = 'Anticipation annulée à ta demande. Rien n’a été préparé ni écrasé.'): void {
  if (anticipationTimer) { clearTimeout(anticipationTimer); anticipationTimer = null; }
  anticipationPending = null;
  if (anticipationState.status === 'working' && useStore.getState().busy) stopCrew();
  anticipationState = { status: 'idle', message: reason };
}

async function batteryState(): Promise<{ level: number | null; charging: boolean | null }> {
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (!nav.getBattery) return { level: null, charging: null };
    // getBattery peut pendre sur certains WebView : inconnu après 1,5 s
    // plutôt qu'une anticipation bloquée ou décidée sur un état périmé.
    const battery = await Promise.race([
      nav.getBattery(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    return battery
      ? { level: battery.level, charging: battery.charging }
      : { level: null, charging: null };
  } catch {
    return { level: null, charging: null };
  }
}

/** Programme une anticipation idle (décision pure re-vérifiée au tir). */
export function scheduleAnticipation(
  trigger: AnticipationTrigger,
  projectId?: string,
): void {
  const triggerProjectId = projectId ?? useStore.getState().project.id;
  if (anticipationState.status === 'working') {
    // Verdict pendant une préparation : mémorisé et re-décidé après
    // (bornes fenêtre/proposition en attente), jamais perdu ni fondu
    // dans la préparation en cours (déclencheur capturé, pas global).
    anticipationPending = { trigger, projectId: triggerProjectId };
    return;
  }
  // Dernier verdict prime ET relance le délai idle : avant, un second
  // verdict à 7,9 s laissait le timer tirer 0,1 s plus tard, pendant
  // que Lorenzo enchaînait ses écoutes.
  if (anticipationTimer) clearTimeout(anticipationTimer);
  anticipationState = {
    status: 'scheduled',
    message: 'Anticipation programmée en arrière-plan (idle, bornée, annulable) : je préparerai la suite sans toucher ton projet.',
  };
  anticipationTimer = setTimeout(() => {
    anticipationTimer = null;
    void runAnticipation(trigger, triggerProjectId).catch((e: unknown) =>
      console.warn('anticipation impossible', e));
  }, ANTICIPATION_IDLE_DELAY_MS);
}

async function runAnticipation(
  trigger: AnticipationTrigger,
  triggerProjectId: string,
): Promise<void> {
  const battery = await batteryState();
  // État relu APRÈS l'attente batterie : pause/kill/busy/proposition
  // survenus entre-temps doivent compter, pas l'instantané d'avant.
  const st = useStore.getState();
  const flags = readAutonomyFlags();
  const record = loadAutoCrewRecord();
  const decision = decideAnticipation({
    enabled: st.settings.autoCrew,
    autonomyLevel: st.settings.autonomyLevel,
    killSwitch: flags.killSwitch, paused: flags.paused,
    demo: DEMO, busy: st.busy,
    hasPendingProposal: !!autoProposal || !!record.proposalId,
    lastAnticipationAt: record.lastAnticipationAt ?? 0,
    now: Date.now(),
    batteryLevel: battery.level, charging: battery.charging,
    trigger, currentProject: st.project, triggerProjectId,
  });
  if (decision.action === 'skip') {
    anticipationState = { status: 'idle', message: `Anticipation reportée : ${decision.reason}` };
    return;
  }
  const { brief, label } = anticipationBrief(
    decision.kind,
    // Verdict sur un autre projet que l'ouvert : brief libre sans
    // contraste sur les traits du mauvais morceau (cerveau6).
    triggerProjectId !== st.project.id ? null : st.project,
    loadBrainMemory(), Date.now(), trigger,
  );
  anticipationState = { status: 'working', message: `${decision.reason} (${label})` };
  st.pushLog({ agent: 'director', kind: 'info', text: decision.reason });
  // La tentative consomme la fenêtre de 6 h dès le départ : avant,
  // seul un succès la consommait — un échec/annulation relançait une
  // production complète au verdict suivant, en boucle intrusive.
  saveAutoCrewRecord({ ...loadAutoCrewRecord(), lastAnticipationAt: Date.now() });
  if (!saveBrainMemory(recordEpisode(loadBrainMemory(), {
    id: `anticipation-${Date.now()}`, at: Date.now(), kind: 'anticipation',
    decision: decision.reason, features: episodeFeaturesOf(st.project), importance: 0.5,
  }))) {
    st.pushLog({
      agent: 'director', kind: 'warn',
      text: 'Stockage plein : cette anticipation n’a pas pu être journalisée dans la mémoire du cerveau (la proposition, elle, suit le chemin habituel).',
    });
  }
  try {
    await runAutoCreation(false, {
      brief: { ...brief, ...tasteForBrief(brief, brief.genre, !!brief.free) },
      label, anticipation: decision.kind,
    });
  } finally {
    if (anticipationState.status === 'working') {
      anticipationState = {
        status: 'idle',
        message: useStore.getState().autoCrew.status === 'ready'
          ? 'Anticipation prête : la suite t’attend en proposition, écoute/garde/jette quand tu veux.'
          : 'Anticipation terminée sans proposition (voir le fil d’activité) : rien n’a été écrasé.',
      };
    }
    const pending = anticipationPending;
    anticipationPending = null;
    if (pending) scheduleAnticipation(pending.trigger, pending.projectId);
  }
}

// ---------------------------------------------------------- radio personnelle
//
// Point 5 : flux continu selon l'humeur. La crew produit un morceau
// complet (vrai pipeline, bibliothèque stagée), le joue, pré-génère le
// suivant pendant l'écoute et enchaîne à la fin du morceau. Chaque
// morceau joué est un vrai projet sauvegardé (Mes projets + historique
// de versions) : « garder au passage » apprend le goût et marque
// l'historique radio, sans interrompre le flux. Arrêter la radio
// n'arrête pas le morceau en cours et ne supprime rien. La radio ne
// redémarre pas toute seule au rechargement (politique audio du
// navigateur + zéro surprise) : un tap la relance.

const RADIO_HISTORY_KEY = 'beatcrew.radio-history.v1';
let radioToken = 0;
let radioIndex = 0;
let radioRecentGenres: string[] = [];
let radioAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
let radioPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let radioPrefetch: { project: Project; staged: SampleStore } | null = null;
let radioPrefetching = false;
let radioSeedBase = 1;

export function loadRadioHistory(): RadioHistoryEntry[] {
  try {
    const raw = localStorage.getItem(RADIO_HISTORY_KEY);
    return raw ? normalizeRadioHistory(JSON.parse(raw) as unknown) : [];
  } catch {
    return [];
  }
}

function saveRadioHistory(history: RadioHistoryEntry[]): void {
  try { localStorage.setItem(RADIO_HISTORY_KEY, JSON.stringify(history)); } catch { /* confort */ }
}

function setRadio(patch: Partial<RadioState>): void {
  const st = useStore.getState();
  st.setRadio({ ...st.radio, ...patch });
}

function clearRadioTimers(): void {
  if (radioAdvanceTimer) { clearTimeout(radioAdvanceTimer); radioAdvanceTimer = null; }
  if (radioPrefetchTimer) { clearTimeout(radioPrefetchTimer); radioPrefetchTimer = null; }
}

/** Produit le prochain morceau radio (stagé, projet ouvert intact). */
async function produceRadioTrack(
  token: number,
): Promise<{ project: Project; staged: SampleStore } | null> {
  const mood = useStore.getState().radio.mood;
  const choice = nextRadioBrief({
    mood, taste: loadTaste(), recentGenres: radioRecentGenres,
    index: radioIndex, seedBase: radioSeedBase,
  });
  radioIndex += 1;
  let produced: { project: Project; staged: SampleStore } | null = null;
  const signal = new AbortController();
  try {
    await withRun(`Radio ${radioMoodProfile(mood).label} : la crew prépare le prochain morceau…`, async (ctx) => {
      useStore.getState().pushLog({
        agent: 'producer', kind: 'info',
        text: `📻 Radio ${radioMoodProfile(mood).label} : ${choice.reason}.`,
      });
      produced = await produceProposal(choice.brief, ctx);
    }, signal.signal);
  } catch {
    // withRun a déjà journalisé/toasté l'échec ; la radio le dit aussi.
    if (token === radioToken) {
      setRadio({ status: 'error', message: 'La radio n’a pas pu produire le morceau suivant (détail dans le fil). Relance-la quand tu veux — rien n’est perdu.' });
    }
    return null;
  }
  if (token !== radioToken) {
    // Radio arrêtée/relancée pendant la production : abandonner le stagé.
    if (produced) activeStagedStores.delete((produced as { staged: SampleStore }).staged);
    return null;
  }
  return produced;
}

async function playRadioTrack(
  token: number, track: { project: Project; staged: SampleStore },
): Promise<void> {
  if (token !== radioToken) return;
  await saveNow(); // le morceau précédent reste dans Mes projets
  if (token !== radioToken) return;
  const { project, staged } = track;
  await openProject(project, { staged });
  useStore.setState({ playMode: 'song' });
  rememberProgression(project);
  radioRecentGenres = [...(project.crew?.free?.sources.map((x) => x.id) ?? []), project.genre ?? '', ...radioRecentGenres].filter(Boolean).slice(0, 8);
  saveRadioHistory(pushRadioHistory(loadRadioHistory(), {
    projectId: project.id, name: project.name, genre: project.genre,
    mood: useStore.getState().radio.mood, at: Date.now(),
  }));
  const played = useStore.getState().radio.playedCount + 1;
  setRadio({
    status: 'playing', currentName: project.name, currentGenre: project.genre,
    nextName: undefined, playedCount: played,
    message: `📻 « ${project.name} » — le suivant se prépare pendant l’écoute. Garde-le au passage s’il te plaît.`,
  });
  startPlayback('song', project.patterns[0]?.id);
  // Enchaînement à la fin réelle du morceau ; pré-génération 60 s avant
  // (ou tout de suite si le morceau est court) pour éviter le silence.
  const durationMs = Math.max(20, songDurationSeconds(project)) * 1000;
  clearRadioTimers();
  radioPrefetchTimer = setTimeout(() => { void prefetchRadioNext(token); },
    Math.max(0, durationMs - 60_000));
  radioAdvanceTimer = setTimeout(() => { void advanceRadio(token); }, durationMs);
}

async function prefetchRadioNext(token: number): Promise<void> {
  if (token !== radioToken || radioPrefetch || radioPrefetching) return;
  if (useStore.getState().busy) return; // réessayé à l'enchaînement
  radioPrefetching = true;
  try {
    const next = await produceRadioTrack(token);
    if (next && token === radioToken) {
      radioPrefetch = next;
      setRadio({ nextName: next.project.name,
        message: `📻 En écoute — « ${next.project.name} » est prêt et enchaînera tout seul.` });
    }
  } finally {
    radioPrefetching = false;
  }
}

async function advanceRadio(token: number): Promise<void> {
  if (token !== radioToken) return;
  if (radioPrefetch) {
    const next = radioPrefetch;
    radioPrefetch = null;
    await playRadioTrack(token, next);
    return;
  }
  setRadio({ status: 'generating', nextName: undefined,
    message: '📻 La crew prépare le morceau suivant…' });
  const next = await produceRadioTrack(token);
  if (next) await playRadioTrack(token, next);
}

/** Démarre (ou relance avec une autre humeur) la radio personnelle. */
export async function startRadio(mood: string): Promise<void> {
  const st = useStore.getState();
  if (st.busy) {
    st.toast('L’équipe travaille déjà : attends la fin, ou arrête-la avant de lancer la radio.');
    return;
  }
  radioToken += 1;
  const token = radioToken;
  radioIndex = 0;
  radioRecentGenres = [];
  radioSeedBase = Math.floor(Date.now() / 1000) % 100000;
  clearRadioTimers();
  if (radioPrefetch) { activeStagedStores.delete(radioPrefetch.staged); radioPrefetch = null; }
  setRadio({
    status: 'generating', mood, currentName: undefined, nextName: undefined,
    playedCount: 0, keptCount: 0,
    message: `📻 Radio ${radioMoodProfile(mood).label} : la crew prépare le premier morceau…`,
  });
  await saveNow(); // ton projet en cours reste intact dans Mes projets
  const first = await produceRadioTrack(token);
  if (first) await playRadioTrack(token, first);
}

/** Change d'humeur sans couper le morceau en cours : le suivant suivra. */
export function setRadioMood(mood: string): void {
  const st = useStore.getState();
  if (st.radio.status === 'off' || st.radio.status === 'error') {
    setRadio({ mood });
    return;
  }
  // Le pré-généré éventuel était de l'ancienne humeur : on l'écarte
  // (stagé abandonné, jamais sauvegardé) et on reprépare.
  if (radioPrefetch) { activeStagedStores.delete(radioPrefetch.staged); radioPrefetch = null; }
  setRadio({ mood, nextName: undefined,
    message: `📻 Humeur ${radioMoodProfile(mood).label} dès le prochain morceau.` });
  if (st.radio.status === 'playing') void prefetchRadioNext(radioToken);
}

/** Garder au passage : goût appris + marque dans l'historique, flux intact. */
export async function keepRadioTrack(): Promise<void> {
  const st = useStore.getState();
  if (st.radio.status !== 'playing') return;
  // Garder deux fois le même morceau ne compte qu'une fois (compteur vrai).
  if (loadRadioHistory().some((h) => h.projectId === st.project.id && h.kept)) {
    setRadio({ message: `💾 « ${st.project.name} » est déjà gardé : compté une seule fois, la radio continue.` });
    return;
  }
  rateBeat(true);
  const history = loadRadioHistory().map((h) =>
    h.projectId === st.project.id ? { ...h, kept: true } : h);
  saveRadioHistory(history);
  await saveNow();
  setRadio({ keptCount: st.radio.keptCount + 1,
    message: `💾 « ${st.project.name} » gardé (Mes projets + goût appris). La radio continue.` });
}

/** Passer au morceau suivant tout de suite (sans verdict négatif). */
export async function skipRadioTrack(): Promise<void> {
  const st = useStore.getState();
  if (st.radio.status !== 'playing') return;
  clearRadioTimers();
  if (radioPrefetch) {
    const next = radioPrefetch;
    radioPrefetch = null;
    await playRadioTrack(radioToken, next);
    return;
  }
  if (st.busy) {
    st.toast('Le morceau suivant est déjà en préparation : il enchaînera dès qu’il est prêt.');
    // Enchaîner dès la fin de la pré-génération en cours.
    const token = radioToken;
    const wait = setInterval(() => {
      if (token !== radioToken) { clearInterval(wait); return; }
      if (radioPrefetch) { clearInterval(wait); void advanceRadio(token); }
      else if (!radioPrefetching && !useStore.getState().busy) clearInterval(wait);
    }, 1000);
    return;
  }
  await advanceRadio(radioToken);
}

/** Arrête le flux (le morceau en cours reste, rien n'est supprimé). */
export function stopRadio(): void {
  radioToken += 1;
  clearRadioTimers();
  if (radioPrefetch) { activeStagedStores.delete(radioPrefetch.staged); radioPrefetch = null; }
  if (useStore.getState().busy) stopCrew();
  setRadio({ status: 'off', nextName: undefined,
    message: 'Radio arrêtée. Le morceau en cours reste à toi ; relance la radio quand tu veux.' });
}
