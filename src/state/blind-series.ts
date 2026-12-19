// Orchestration de la série A/B aveugle multi-rounds (lot modules).
// Champion–challenger : à chaque round les agents fabriquent un
// challenger depuis le champion en changeant d'axe (batterie, mélodie,
// basse, harmonie, tout), mix/master remesurés, côtés remélangés,
// écoute en extrait rendu à niveau RMS égalisé. Chaque choix apprend
// au goût (blind-ab) ; les identités ne sont révélées qu'en fin de
// série. Le projet ouvert n'est remplacé qu'à la fin, par le champion.

import {
  createBlindBattle, excerptPatternOf, learnBlindChoice, revealSide, type BlindBattle,
} from '../agents/blind-ab';
import {
  axisForRound, createSeries, recordRound, summarizeSeries,
  type BlindSeriesState, type ChallengerAxis,
} from '../agents/blind-ab-series';
import {
  adaptiveExtension, extendSeries, extensionLines, fatigueVerdict, nextChallengerAxis,
} from '../agents/blind-ab-extensions';
import { effectiveGenreProfile } from '../agents/music/scoring';
import {
  mixMasterMeasured, redoBass, redoDrums, redoHarmony, redoMelody,
} from '../agents/producer';
import { signatureFromBlindWin, describeSignature } from '../agents/signature';
import { biasFor } from '../agents/taste';
import type { AgentContext } from '../agents/types';
import { engine } from '../audio/engine/engine';
import { renderProject } from '../audio/engine/render';
import { samples } from '../audio/samples';
import { Rng } from '../core/random';
import type { AudioData, Project } from '../core/types';
import { brainNoteBlindChoice, loadTaste, saveTaste } from './session';
import { BLIND_AXIS_HISTORY_KEY } from '../integration/taste-keys';
import { useStore } from './store';
import { clamp, errorFr } from '../core/util'; // clamp unique (lot inf12, factorisation bundle)

interface SeriesRuntime {
  state: BlindSeriesState;
  champion: Project;
  battle: BlindBattle | null;
  /** axe réellement fabriqué pour le round courant (apprentissage par axe) */
  currentAxis: ChallengerAxis | null;
  /** index du côté champion dans le duel courant (secret) */
  championSide: 0 | 1;
  audio: Array<AudioData | null>;
  playing: 0 | 1 | null;
  preparing: boolean;
  /** records déjà versés à l'historique d'axes (anti double comptage) */
  axisHistorySaved: number;
}

let runtime: SeriesRuntime | null = null;
const newRuntime = (
  state: BlindSeriesState, champion: Project, axisHistorySaved = 0,
): SeriesRuntime => ({
  state, champion, battle: null, championSide: 0, currentAxis: null,
  audio: [null, null], playing: null, preparing: false, axisHistorySaved,
});
/** série terminée mais prolongeable (adaptiveExtension) : championne gardée */
let finishedRuntime: { state: BlindSeriesState; champion: Project; axisHistorySaved: number } | null = null;
/** rounds tranchés dans cette session d'app (garde-fou fatigue) */
let sessionRounds = 0;

// Historique d'axes entre séries (inf3) : seuls axe + issue par round,
// borné à 12 séries, local — l'apprentissage par axe ne repart plus de
// zéro à chaque série. Aucune identité de version n'est conservée.
const AXIS_HISTORY_KEY = BLIND_AXIS_HISTORY_KEY;
const AXES = ['batterie', 'mélodie', 'basse', 'harmonie', 'tout'];
function loadAxisHistory(): BlindSeriesState[] {
  try {
    const raw = JSON.parse(localStorage.getItem(AXIS_HISTORY_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.slice(-12).map((records) => ({
      totalRounds: 0, played: 0, championWins: 0, challengerWins: 0,
      championStreak: 0, finished: true, finishReason: null,
      records: (Array.isArray(records) ? records : [])
        .filter((r): r is { axis: ChallengerAxis; championWon: boolean } =>
          !!r && typeof r === 'object'
          && AXES.includes((r as { axis?: string }).axis ?? '')
          && typeof (r as { championWon?: unknown }).championWon === 'boolean')
        .map((r, i) => ({
          round: i + 1, axis: r.axis, championWon: r.championWon,
          challengerReveal: '', championReveal: '',
        })),
    })).filter((st) => st.records.length > 0);
  } catch { return []; }
}
/**
 * Verse les rounds pas encore historisés (fromIndex..fin) : une série
 * prolongée re-versait tout son historique à la seconde clôture et
 * l'apprentissage par axe comptait les premiers rounds deux fois.
 * Retourne le nouvel index versé.
 */
function saveAxisHistory(state: BlindSeriesState, fromIndex: number): number {
  const fresh = state.records.slice(fromIndex);
  if (!fresh.length) return state.records.length;
  try {
    const axisOf = (records: BlindSeriesState['records']) =>
      records.map((r) => ({ axis: r.axis, championWon: r.championWon }));
    const history = loadAxisHistory().map((st) => axisOf(st.records));
    history.push(axisOf(fresh));
    localStorage.setItem(AXIS_HISTORY_KEY, JSON.stringify(history.slice(-12)));
  } catch { /* historique d'axes non persisté : la série reste apprise au goût */ }
  return state.records.length;
}

export interface BlindSeriesView {
  active: boolean;
  preparing: boolean;
  round: number;
  totalRounds: number;
  played: number;
  playing: 0 | 1 | null;
  /** score de la lignée, sans identité : affichable sans casser l'aveugle */
  championWins: number;
  challengerWins: number;
  /** série serrée terminée : prolongation proposée (bouton réel, pas une promesse) */
  canExtend: boolean;
  extendReason: string | null;
}

export function blindSeriesState(): BlindSeriesView {
  if (!runtime) {
    const ext = finishedRuntime ? adaptiveExtension(finishedRuntime.state) : null;
    return {
      active: false, preparing: false, round: 0, totalRounds: finishedRuntime?.state.totalRounds ?? 0,
      played: finishedRuntime?.state.played ?? 0, playing: null,
      championWins: finishedRuntime?.state.championWins ?? 0,
      challengerWins: finishedRuntime?.state.challengerWins ?? 0,
      canExtend: !!ext && ext.addRounds > 0,
      extendReason: ext && ext.addRounds > 0 ? ext.reason : null,
    };
  }
  return {
    active: !runtime.state.finished,
    preparing: runtime.preparing,
    round: Math.min(runtime.state.totalRounds, runtime.state.played + 1),
    totalRounds: runtime.state.totalRounds,
    played: runtime.state.played,
    playing: runtime.playing,
    championWins: runtime.state.championWins,
    challengerWins: runtime.state.challengerWins,
    canExtend: false, extendReason: null,
  };
}

function seriesContext(): AgentContext {
  const st = useStore.getState();
  return {
    samples,
    render: (p, o) => renderProject(p, { ...o, samples }),
    signature: loadTaste().signature,
    log: (agent, kind, text, detail, ai) => st.pushLog({ agent, kind, text, detail, ...(ai ? { ai } : {}) }),
  };
}

function challengerFor(champion: Project, axis: ChallengerAxis, seed: number): Project {
  // Profil effectif : un challenger refait en genre pur effaçait la
  // grammaire du sous-genre/fusion de la championne (et le verrou).
  const genre = effectiveGenreProfile(champion);
  const rng = new Rng(seed);
  let p = champion;
  if (axis === 'batterie' || axis === 'tout') p = redoDrums(p, genre, rng, {});
  if (axis === 'mélodie' || axis === 'tout') p = redoMelody(p, genre, rng, {});
  if (axis === 'basse' || axis === 'tout') p = redoBass(p, genre, rng, {});
  if (axis === 'harmonie' || axis === 'tout') p = redoHarmony(p, genre, rng);
  return { ...p, id: `${champion.id}_challenger_${seed.toString(36)}`, updatedAt: Date.now() };
}

async function prepareRound(): Promise<boolean> {
  if (!runtime || runtime.state.finished) return false;
  const st = useStore.getState();
  runtime.preparing = true;
  const round = runtime.state.played + 1;
  st.setBusy(true, `Série A/B — les agents préparent le challenger du round ${round}/${runtime.state.totalRounds} en secret…`);
  try {
    // Axe appris (inf3) : les challengers reviennent vers les axes que
    // l'oreille récompense, au lieu de la rotation aveugle. Round 1 :
    // rotation classique (aucune donnée).
    const lastAxis = runtime.state.records[runtime.state.records.length - 1]?.axis ?? null;
    const axis = runtime.state.played > 0
      ? nextChallengerAxis([runtime.state, ...loadAxisHistory()], lastAxis).axis
      : axisForRound(round);
    runtime.currentAxis = axis;
    const seed = (Date.now() % 1e9) >>> 0;
    const raw = challengerFor(runtime.champion, axis, seed);
    const finished = await mixMasterMeasured(raw, effectiveGenreProfile(raw), seriesContext(), {
      patternId: raw.patterns[0]?.id,
      tasteFx: biasFor(loadTaste(), raw.genre ?? '')?.fx,
    });
    const challenger = finished.project;
    const battle = createBlindBattle(runtime.champion, challenger, seed ^ 0x5eed);
    runtime.battle = battle;
    runtime.championSide = battle.sides[0].project === runtime.champion ? 0 : 1;
    runtime.audio = [null, null];
    runtime.playing = null;
    engine.stop();
    return true;
  } catch (e) {
    const played = runtime.state.played;
    const champion = runtime.champion;
    saveAxisHistory(runtime.state, runtime.axisHistorySaved);
    st.toast(`Série A/B interrompue au round ${round} : ${errorFr(e)}`, 'error');
    if (played > 0) {
      // Ne pas perdre la championne gagnée à l'oreille parce que le
      // challenger suivant a échoué à se fabriquer.
      if (champion.id !== st.project.id || champion.updatedAt !== st.project.updatedAt) {
        st.replaceProject(champion);
      }
      st.toast(`Championne des ${played} round(s) tranchés installée malgré l’interruption.`);
    }
    runtime = null;
    return false;
  } finally {
    if (runtime) runtime.preparing = false;
    st.setBusy(false);
  }
}

export async function startBlindSeries(totalRounds = 5): Promise<boolean> {
  const st = useStore.getState();
  const current = st.project;
  if (!current.patterns.some((pt) => Object.values(pt.notes).some((ns) => ns.length))) {
    st.toast('Série A/B : génère d’abord un morceau, les agents fabriqueront les challengers tout seuls.', 'error');
    return false;
  }
  finishedRuntime = null;
  runtime = newRuntime(createSeries(totalRounds), current);
  st.pushLog({
    agent: 'critic', kind: 'info',
    text: `Série A/B aveugle lancée : ${runtime.state.totalRounds} rounds maximum, champion contre challengers secrets (batterie, mélodie, basse, harmonie…). Écoute, choisis à l’oreille — les identités ne seront révélées qu’à la fin, et chaque choix apprend aux agents.`,
  });
  return prepareRound();
}

function levelOf(audio: AudioData): { rms: number; peak: number } {
  let sum = 0; let peak = 0; let n = 0;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i += 4) {
      const v = ch[i]!; sum += v * v; n++;
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak };
}

export async function playSeriesSide(index: 0 | 1): Promise<void> {
  const st = useStore.getState();
  if (!runtime?.battle) { st.toast('Aucun round A/B en cours : lance la série d’abord.', 'error'); return; }
  if (runtime.playing === index) { engine.stopPreview(); runtime.playing = null; return; }
  st.setBusy(true, `Rendu de la Version ${index + 1}…`);
  try {
    if (!runtime.audio[index]) {
      const side = runtime.battle.sides[index].project;
      const audio = await renderProject(side, {
        mode: 'pattern', patternId: excerptPatternOf(side), loops: 2, tail: 0.5,
        sampleRate: 44100, samples,
      });
      const { rms, peak } = levelOf(audio);
      const target = Math.pow(10, -18 / 20);
      let gain = rms > 0 ? clamp(target / rms, 0.25, 4) : 1;
      if (peak * gain > 0.89) gain = 0.89 / Math.max(peak, 1e-6);
      runtime.audio[index] = gain === 1 ? audio
        : { sampleRate: audio.sampleRate, channels: audio.channels.map((ch) => Float32Array.from(ch, (x) => x * gain)) };
    }
    engine.stop();
    await engine.previewAudio(runtime.audio[index]!);
    runtime.playing = index;
  } catch (e) {
    st.toast(`Écoute du round impossible : ${errorFr(e)}`, 'error');
  } finally {
    st.setBusy(false);
  }
}

export function stopSeriesSide(): void {
  engine.stopPreview();
  if (runtime) runtime.playing = null;
}

/**
 * Choix du round : apprend au goût, met à jour la série, prépare le
 * round suivant tout seul — ou clôt la série (révélation + champion
 * installé) quand elle est décidée/terminée.
 */
export async function chooseSeriesSide(index: 0 | 1): Promise<string[]> {
  const st = useStore.getState();
  if (!runtime?.battle) return [];
  const rt = runtime;
  const battle = rt.battle!;
  const championWon = index === rt.championSide;
  const winner = battle.sides[index].project;
  const { taste: learnedTaste, alreadyCounted } = learnBlindChoice(loadTaste(), battle, index);
  const fed = alreadyCounted ? null : signatureFromBlindWin(learnedTaste.signature, winner);
  const taste = fed ? { ...learnedTaste, signature: fed } : learnedTaste;
  if (!alreadyCounted && !saveTaste(taste)) {
    // Round conservé tel quel : réessayer réapprend, rien à moitié compté.
    st.toast('⚠️ Stockage plein : ce choix A/B n’a pas pu être appris — le round reste ouvert, réessaie après avoir libéré de l’espace.', 'error');
    return ['Choix non enregistré (stockage plein) : le round reste ouvert, rien n’a été compté.'];
  }
  // Toujours noter côté cerveau (idempotent) : répare une mémoire
  // perdue sur quota quand le goût, lui, avait été sauvegardé.
  brainNoteBlindChoice(winner, battle.sides[1 - index].project);
  rt.champion = winner;
  sessionRounds++;
  rt.state = recordRound(rt.state, {
    championWon,
    axis: rt.currentAxis ?? undefined,
    challengerReveal: revealSide(battle.sides[1 - rt.championSide]),
    championReveal: revealSide(battle.sides[rt.championSide]),
  });
  rt.battle = null;
  rt.audio = [null, null];
  rt.playing = null;
  engine.stopPreview();

  if (!rt.state.finished) {
    const fatigue = fatigueVerdict(sessionRounds);
    const lines = [
      `Round ${rt.state.played}/${rt.state.totalRounds} tranché et appris. Score de la lignée : ${rt.state.championWins} — ${rt.state.challengerWins}. Identités toujours secrètes.`,
      ...(fed ? [`Ta signature a été nourrie par la gagnante : ${describeSignature(fed)}`] : []),
      ...(!fatigue.ok || sessionRounds >= 9 ? [fatigue.message] : []),
    ];
    st.pushLog({ agent: 'critic', kind: 'info', text: lines[0] });
    const prepared = await prepareRound();
    if (!prepared) {
      return [...lines, 'Le challenger suivant n’a pas pu être fabriqué : série close ici, championne installée (voir message d’erreur).'];
    }
    return lines;
  }

  const summary = summarizeSeries(rt.state, revealSide({ label: 'Version 1', project: rt.champion }));
  const lines = [
    ...(rt.state.finishReason ? [rt.state.finishReason] : []),
    ...summary.lines,
    ...extensionLines(rt.state, loadAxisHistory()),
    ...(fed ? [`Ta signature a été nourrie par la championne : ${describeSignature(fed)}`] : []),
  ];
  if (rt.champion.id !== st.project.id || rt.champion.updatedAt !== st.project.updatedAt) {
    st.replaceProject(rt.champion);
  }
  st.pushLog({ agent: 'critic', kind: 'done', text: lines[1] ?? lines[0]!, detail: lines.join('\n') });
  st.toast(`Série A/B terminée : championne installée, ${rt.state.played} choix appris par les agents.`);
  // Série serrée : la prolongation proposée dans le bilan a un vrai
  // bouton (extendBlindSeries) — championne et état conservés.
  rt.axisHistorySaved = saveAxisHistory(rt.state, rt.axisHistorySaved);
  finishedRuntime = adaptiveExtension(rt.state).addRounds > 0
    ? { state: rt.state, champion: rt.champion, axisHistorySaved: rt.axisHistorySaved } : null;
  runtime = null;
  return lines;
}

/**
 * Prolonge une série serrée terminée (+2 rounds bornés) : reprend la
 * championne installée, les rounds déjà tranchés restent appris.
 */
export async function extendBlindSeries(): Promise<string[]> {
  if (!finishedRuntime || runtime) return [];
  const ext = adaptiveExtension(finishedRuntime.state);
  if (ext.addRounds <= 0) { finishedRuntime = null; return [ext.reason]; }
  runtime = newRuntime(
    extendSeries(finishedRuntime.state, ext.addRounds),
    finishedRuntime.champion, finishedRuntime.axisHistorySaved,
  );
  finishedRuntime = null;
  const ok = await prepareRound();
  return ok
    ? [`Série prolongée de ${ext.addRounds} round(s) : à toi de trancher, identités toujours secrètes.`]
    : ['Prolongation impossible : le challenger n’a pas pu être fabriqué, la championne reste installée.'];
}

export function cancelBlindSeries(): string[] {
  finishedRuntime = null;
  if (!runtime) return [];
  const played = runtime.state.played;
  // Les rounds tranchés avant abandon nourrissent aussi l'axe appris.
  saveAxisHistory(runtime.state, runtime.axisHistorySaved);
  runtime = null;
  engine.stopPreview();
  return [played
    ? `Série abandonnée après ${played} round(s) : les choix déjà faits restent appris, le projet ouvert n’a pas été remplacé.`
    : 'Série abandonnée avant le premier choix : rien n’a été appris ni remplacé.'];
}
