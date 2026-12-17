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
import { extensionLines } from '../agents/blind-ab-extensions';
import { genreById } from '../agents/genres';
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
import { loadTaste, saveTaste } from './session';
import { useStore } from './store';

interface SeriesRuntime {
  state: BlindSeriesState;
  champion: Project;
  battle: BlindBattle | null;
  /** index du côté champion dans le duel courant (secret) */
  championSide: 0 | 1;
  audio: Array<AudioData | null>;
  playing: 0 | 1 | null;
  preparing: boolean;
}

let runtime: SeriesRuntime | null = null;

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
}

export function blindSeriesState(): BlindSeriesView {
  if (!runtime) {
    return {
      active: false, preparing: false, round: 0, totalRounds: 0,
      played: 0, playing: null, championWins: 0, challengerWins: 0,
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
  const genre = genreById(champion.genre);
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
    const axis = axisForRound(round);
    const seed = (Date.now() % 1e9) >>> 0;
    const raw = challengerFor(runtime.champion, axis, seed);
    const finished = await mixMasterMeasured(raw, genreById(raw.genre), seriesContext(), {
      patternId: raw.patterns[0]?.id,
      tasteFx: biasFor(loadTaste(), genreById(raw.genre).id)?.fx,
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
    st.toast(`Série A/B interrompue au round ${round} : ${e instanceof Error ? e.message : String(e)}`, 'error');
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
  runtime = {
    state: createSeries(totalRounds),
    champion: current, battle: null, championSide: 0,
    audio: [null, null], playing: null, preparing: false,
  };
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
      let gain = rms > 0 ? Math.max(0.25, Math.min(4, target / rms)) : 1;
      if (peak * gain > 0.89) gain = 0.89 / Math.max(peak, 1e-6);
      runtime.audio[index] = gain === 1 ? audio
        : { sampleRate: audio.sampleRate, channels: audio.channels.map((ch) => Float32Array.from(ch, (x) => x * gain)) };
    }
    engine.stop();
    await engine.previewAudio(runtime.audio[index]!);
    runtime.playing = index;
  } catch (e) {
    st.toast(`Écoute du round impossible : ${e instanceof Error ? e.message : String(e)}`, 'error');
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
  const { taste: learnedTaste } = learnBlindChoice(loadTaste(), battle, index);
  const fed = signatureFromBlindWin(learnedTaste.signature, winner);
  const taste = fed ? { ...learnedTaste, signature: fed } : learnedTaste;
  if (!saveTaste(taste)) {
    st.toast('⚠️ Stockage plein : ce choix A/B n’a pas pu être appris sur l’appareil.', 'error');
  }
  rt.champion = winner;
  rt.state = recordRound(rt.state, {
    championWon,
    challengerReveal: revealSide(battle.sides[1 - rt.championSide]),
    championReveal: revealSide(battle.sides[rt.championSide]),
  });
  rt.battle = null;
  rt.audio = [null, null];
  rt.playing = null;
  engine.stopPreview();

  if (!rt.state.finished) {
    const lines = [
      `Round ${rt.state.played}/${rt.state.totalRounds} tranché et appris. Score de la lignée : ${rt.state.championWins} — ${rt.state.challengerWins}. Identités toujours secrètes.`,
      ...(fed ? [`Ta signature a été nourrie par la gagnante : ${describeSignature(fed)}`] : []),
    ];
    st.pushLog({ agent: 'critic', kind: 'info', text: lines[0] });
    await prepareRound();
    return lines;
  }

  const summary = summarizeSeries(rt.state, revealSide({ label: 'Version 1', project: rt.champion }));
  const lines = [
    ...(rt.state.finishReason ? [rt.state.finishReason] : []),
    ...summary.lines,
    ...extensionLines(rt.state),
    ...(fed ? [`Ta signature a été nourrie par la championne : ${describeSignature(fed)}`] : []),
  ];
  if (rt.champion.id !== st.project.id || rt.champion.updatedAt !== st.project.updatedAt) {
    st.replaceProject(rt.champion);
  }
  st.pushLog({ agent: 'critic', kind: 'done', text: lines[1] ?? lines[0]!, detail: lines.join('\n') });
  st.toast(`Série A/B terminée : championne installée, ${rt.state.played} choix appris par les agents.`);
  runtime = null;
  return lines;
}

export function cancelBlindSeries(): string[] {
  if (!runtime) return [];
  const played = runtime.state.played;
  runtime = null;
  engine.stopPreview();
  return [played
    ? `Série abandonnée après ${played} round(s) : les choix déjà faits restent appris, le projet ouvert n’a pas été remplacé.`
    : 'Série abandonnée avant le premier choix : rien n’a été appris ni remplacé.'];
}
