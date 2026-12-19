import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { engine } from '../audio/engine/engine';
import { samples } from '../audio/samples';
import { banks, type BankInfo } from '../audio/banks';
import type { SampleMeta } from '../core/types';
import { useStore } from '../state/store';

/** Calls fn on every animation frame while active. */
export function useFrame(fn: () => void, active = true): void {
  const ref = useRef(fn);
  // Mise à jour après commit, pas pendant le rendu (react-hooks/refs) :
  // la boucle rAF lit toujours la dernière closure committée.
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    if (!active) return;
    let id = 0;
    const loop = () => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active]);
}

/**
 * The play position in steps, refreshed at ~30 fps. En pause la position
 * est gelée (horloge suspendue) mais le rAF continue : un seek en pause
 * se voit immédiatement. À l'arrêt, le cue du scrub s'affiche.
 */
export function usePlayhead(): number {
  const playing = useStore((s) => s.playing);
  const cueStep = useStore((s) => s.cueStep);
  const [pos, setPos] = useState(-1);
  const last = useRef(0);
  useFrame(() => {
    const now = performance.now();
    if (now - last.current < 33) return;
    last.current = now;
    setPos(engine.position());
  }, playing);
  return playing ? pos : cueStep;
}

export function useSamples(): SampleMeta[] {
  useStore((s) => s.sampleRev);
  return samples.list();
}

/** The SoundFont banks imported on this device (re-renders when one is added or removed). */
export function useBanks(): BankInfo[] {
  // getServerSnapshot = même lecture (référence stable `infos`) :
  // sans lui, tout rendu serveur/pré-rendu de PlayerB plantait
  // (audit vécu inf13, harnais de rendu des surfaces).
  return useSyncExternalStore((fn) => banks.subscribe(fn), () => banks.list(), () => banks.list());
}

export function fmtPos(step: number): string {
  if (step < 0) return '—';
  const bar = Math.floor(step / 16) + 1;
  const beat = Math.floor((step % 16) / 4) + 1;
  return `${bar}.${beat}`;
}
