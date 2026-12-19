// Diagnostic lot inst11 (inf15) : paires clones du pool réel, familles
// lames/lamelles restantes >0,5 (marimba priorité) + ngoni/pizzicato/
// sitar mesurés hauts en inst10. Racines 48/60/72, couches 0,3/0,66/1
// pour les pires, 0,66 pour toutes. Coût ms/note mesuré (rendu pool
// complet, médiane de 3). Aucune écriture.
// Usage : jiti scripts/eval/inst11-diag.ts
import { renderModelNote, type InstrumentModel } from '../../src/audio/dsp/instruments';
import { modelBaseSeed, modelVariants } from '../../src/audio/engine/buffers';

const SR = 44100;
function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
interface PoolStat { mean: number; max: number; pair: string; rr: number }
function poolStat(m: InstrumentModel, root: number, layer: number): PoolStat {
  const pool = modelVariants(m);
  const takes = Array.from({ length: pool }, (_, v) =>
    renderModelNote(m, root, layer, SR, { seed: modelBaseSeed(m, root, layer), variant: v, pool }));
  let sum = 0, mx = -1, pair = '', n = 0;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    const c = corr(takes[i], takes[j]); sum += c; n++;
    if (c > mx) { mx = c; pair = `${i}-${j}`; }
  }
  // paire enchaînée en répétition réelle : RoundRobin pas de 3
  let rr = -1;
  if (pool >= 4) for (let i = 0; i < pool; i++) {
    rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
  }
  return { mean: sum / n, max: mx, pair, rr };
}

const FAMS: InstrumentModel[] = [
  'marimba', 'xylophone', 'glockenspiel', 'celesta', 'musicbox', 'kalimba',
  'steelpan', 'balafon', 'mbira', 'saron', 'vibraphone', 'bell',
  'ngoni', 'pizzicato', 'sitar', 'piano', 'nylon', 'oud',
];
console.log('== POOL APP couche 0,66 : moy60 / pire paire 48·60·72 (racine, prises) ==');
for (const m of FAMS) {
  let worst: PoolStat = { mean: 0, max: -1, pair: '', rr: -1 }, worstRoot = 0, mean60 = 0;
  for (const root of [48, 60, 72]) {
    const s = poolStat(m, root, 0.66);
    if (root === 60) mean60 = s.mean;
    if (s.max > worst.max) { worst = s; worstRoot = root; }
  }
  console.log(`${m.padEnd(12)} pool ${modelVariants(m)} moy60 ${mean60.toFixed(2)} pire ${worst.max.toFixed(2)} @${worstRoot} prises ${worst.pair} rr@racine ${worst.rr.toFixed(2)}`);
}

console.log('\n== COUCHES 0,3 / 1,0 : pire paire 48·60·72 (pires familles) ==');
for (const m of ['marimba', 'xylophone', 'kalimba', 'steelpan', 'ngoni', 'celesta'] as InstrumentModel[]) {
  for (const layer of [0.3, 1]) {
    let worst: PoolStat = { mean: 0, max: -1, pair: '', rr: -1 }, worstRoot = 0;
    for (const root of [48, 60, 72]) {
      const s = poolStat(m, root, layer);
      if (s.max > worst.max) { worst = s; worstRoot = root; }
    }
    console.log(`${m.padEnd(12)} couche ${layer} pire ${worst.max.toFixed(2)} @${worstRoot} prises ${worst.pair} rr@racine ${worst.rr.toFixed(2)}`);
  }
}

console.log('\n== COUT ms/note (pool complet racine 60 couche 0,66, médiane 3) ==');
for (const m of ['marimba', 'xylophone', 'kalimba', 'ngoni', 'piano'] as InstrumentModel[]) {
  const pool = modelVariants(m);
  const times: number[] = [];
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let v = 0; v < pool; v++) {
      renderModelNote(m, 60, 0.66, SR, { seed: modelBaseSeed(m, 60, 0.66), variant: v, pool });
    }
    times.push((performance.now() - t0) / pool);
  }
  times.sort((a, b) => a - b);
  console.log(`${m.padEnd(12)} ${times[1].toFixed(2)} ms/note`);
}
