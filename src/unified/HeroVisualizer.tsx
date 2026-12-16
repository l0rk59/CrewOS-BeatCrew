import { useEffect, useRef } from 'react';
import { ALL_MUSIC_BLUEPRINTS, visualizerBars } from './musicBlueprints';

/**
 * Héros d'accueil : identité visuelle + visualiseur canvas léger.
 * Pas de WebGL par défaut (batterie/PC faible) ; animation coupée si
 * prefers-reduced-motion ou onglet masqué. Décoratif (aria-hidden),
 * l'information utile est en texte à côté.
 */
export function HeroVisualizer({ bpm, onPick, onCreate }: { bpm?: number; onPick?: (name: string, bpm: number, worldBlueprintId: string) => void; onCreate?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      || window.matchMedia('(max-width: 820px)').matches;
    let raf = 0;
    const draw = (t: number) => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const bars = visualizerBars(t / 1000, 48, 0.65);
      const w = width / bars.length;
      bars.forEach((v, i) => {
        const h = v * height;
        const grad = ctx.createLinearGradient(0, height, 0, height - h);
        grad.addColorStop(0, '#5b4bdb'); grad.addColorStop(0.6, '#2dd4bf'); grad.addColorStop(1, '#f5c542');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(i * w + 2, height - h, Math.max(2, w - 4), h, 4);
        ctx.fill();
      });
      if (!reduced && !document.hidden) raf = requestAnimationFrame(draw);
    };
    draw(0);
    const onVis = () => { if (!document.hidden && !reduced) raf = requestAnimationFrame(draw); };
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return (
    <section className="unified-hero" aria-label="Ton studio, ton cerveau, une seule application">
      <div>
        <h1>Ton studio, ton cerveau, une seule application.</h1>
        <p className="unified-hero-desc">BeatCrew compose, CrewOS se souvient, THE Brain propose — tu décides.
          <span className="unified-hero-desc-long"> Local-first sur Xiaomi et PC, cluster même réseau, cloud gratuit seulement en renfort consenti.</span></p>
        {onCreate && <button type="button" className="unified-hero-cta" onClick={onCreate}>Créer un morceau</button>}
        <ul className="unified-hero-tags" aria-label="Gabarits musique du monde et rap FR">
          {ALL_MUSIC_BLUEPRINTS.map((b) => (
            <li key={b.id}><button type="button" onClick={() => onPick?.(b.name, Math.round((b.bpm[0] + b.bpm[1]) / 2), b.id)}>{b.name} · {b.bpm[0]}–{b.bpm[1]} BPM</button></li>
          ))}
        </ul>
        {bpm ? <p className="unified-hero-bpm">Projet actuel : {bpm} BPM</p> : null}
      </div>
      <canvas ref={ref} width={720} height={180} aria-hidden="true" />
    </section>
  );
}
