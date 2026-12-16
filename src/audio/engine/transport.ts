// Pure transport logic, kept apart from the Web Audio engine so it can be
// tested in Node: the generation token that makes play()/stop() race-free,
// and the resync calculation that skips the backlog after the app has been
// in the background instead of firing it all at once.

/**
 * A generation counter for asynchronous starts. Every play() takes a token
 * with begin(); every stop() (and every newer play()) invalidates the
 * tokens taken before it. A start that finds its token stale after an
 * await must abandon: a second play supersedes the first, and a stop
 * during warm-up prevents playback from starting at all.
 */
export class GenerationGate {
  private generation = 0;

  /** Takes the token for a new start, invalidating any start in flight. */
  begin(): number {
    return ++this.generation;
  }

  /** Invalidates every token taken so far (stop). */
  invalidate(): number {
    return ++this.generation;
  }

  isCurrent(token: number): boolean {
    return token === this.generation;
  }
}

export interface ResyncInput {
  /** AudioContext.currentTime at this tick, in seconds */
  now: number;
  /** the anchor the step grid is hung on */
  anchorTime: number;
  anchorStep: number;
  /** the next step not yet scheduled (fractional) */
  nextStep: number;
  /** seconds per step at the current tempo */
  stepSec: number;
  /** how far ahead of now the scheduler normally works, in seconds */
  lookahead: number;
  /** where playback resumes, relative to now (default 0.06 s) */
  lead?: number;
}

/**
 * Decides whether the scheduler has fallen so far behind (throttled timers
 * in the background) that catching up would clamp a burst of past notes to
 * "now". Returns the step to resume from — the position the grid has
 * reached by now, so the musical phase is preserved and the missed steps
 * are simply skipped — or null when the lag is within twice the lookahead
 * and normal scheduling should continue.
 */
/**
 * Borne une cible de seek/cue dans la boucle en cours. Morceau : clamp
 * dans [0, longueur) — chercher après la fin vise la dernière fraction de
 * pas, jamais un silence hors grille. Pattern : modulo, la boucle est
 * circulaire. Entrée non finie ou boucle vide : 0.
 */
export function clampSeekStep(step: number, loopLen: number, mode: 'pattern' | 'song'): number {
  if (!Number.isFinite(step) || !Number.isFinite(loopLen) || loopLen <= 0) return 0;
  if (mode === 'pattern') return ((step % loopLen) + loopLen) % loopLen;
  return Math.max(0, Math.min(step, Math.max(0, loopLen - 0.001)));
}

export function resyncStep(input: ResyncInput): number | null {
  const { now, anchorTime, anchorStep, nextStep, stepSec, lookahead } = input;
  const lead = Math.max(0, input.lead ?? 0.06);
  if (![now, anchorTime, anchorStep, nextStep, stepSec, lookahead].every(Number.isFinite)) return null;
  if (stepSec <= 0 || lookahead < 0) return null;
  const nextStepTime = anchorTime + (nextStep - anchorStep) * stepSec;
  const lag = now - nextStepTime;
  if (lag <= 2 * lookahead) return null;
  return anchorStep + (now + lead - anchorTime) / stepSec;
}
