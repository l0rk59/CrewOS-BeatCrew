// Performance frame/rendu (audit P1, P5, P4) : distribution des niveaux du
// mixeur, anti-répétition des pads, diff de synchronisation du graphe par
// référence, et caches audio bornés en LRU. Logique pure ou faux contexte,
// comme le reste de la suite — aucune mesure navigateur ici.

import { describe, expect, it } from 'vitest';
import { LruCache } from '../src/core/lru';
import { audibleTracks, newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import { planSync } from '../src/audio/engine/sync-diff';
import { peakLevel } from '../src/audio/engine/graph';
import { BufferCache } from '../src/audio/engine/buffers';
import { banksToEvict, MAX_PARSED_BANKS } from '../src/audio/banks';
import { SampleStore } from '../src/audio/samples';
import { distributeLevels, meterHeight, type MeterElement } from '../src/ui/meters';
import { HeldKeys } from '../src/ui/held-keys';

describe('vu-mètres du mixeur (P1)', () => {
  it('lit chaque piste exactement une fois par frame, pas toutes pour chacune', () => {
    const meters = new Map<string, MeterElement>();
    for (let i = 0; i < 15; i++) meters.set(`t${i}`, { style: { height: '' } });
    const reads: string[] = [];
    const updated = distributeLevels(meters, (id) => {
      reads.push(id);
      return 0.25;
    });
    expect(updated).toBe(15);
    // l'ancien code lisait 15 x 15 = 225 niveaux par frame pour 15 mètres
    expect(reads).toHaveLength(15);
    expect(new Set(reads).size).toBe(15);
    expect(meters.get('t0')!.style.height).toBe('50%');
  });

  it('borne la hauteur et tolère les niveaux aberrants', () => {
    expect(meterHeight(0)).toBe('0%');
    expect(meterHeight(-1)).toBe('0%');
    expect(meterHeight(Number.NaN)).toBe('0%');
    expect(meterHeight(1)).toBe('100%');
    expect(meterHeight(4)).toBe('100%');
    expect(meterHeight(0.25)).toBe('50%');
  });

  it('mesure la crête d’une fenêtre d’analyseur', () => {
    expect(peakLevel(new Float32Array(0))).toBe(0);
    expect(peakLevel(Float32Array.from([0.1, -0.7, 0.3]))).toBeCloseTo(0.7);
  });
});

describe('anti-répétition des pads (P5)', () => {
  it('un appui tenu ne repart pas, un nouvel appui après relâchement oui', () => {
    const held = new HeldKeys();
    expect(held.press(3)).toBe(true);
    expect(held.press(3)).toBe(false); // répétition système
    expect(held.press(3)).toBe(false);
    expect(held.press(4)).toBe(true); // autre pad, indépendant
    expect(held.release(3)).toBe(true);
    expect(held.press(3)).toBe(true);
    expect(held.release(9)).toBe(false);
  });

  it('la perte de focus relâche tout et dit quoi couper', () => {
    const held = new HeldKeys();
    held.press(1);
    held.press(2);
    expect(held.clear().sort()).toEqual([1, 2]);
    expect(held.isHeld(1)).toBe(false);
    expect(held.press(1)).toBe(true); // pas coincé après le retour du focus
  });
});

describe('diff de synchronisation du graphe (P5)', () => {
  const sync = (previous: ReturnType<typeof planSync>['snapshot'] | null, project: Project, opts = {}) =>
    planSync(previous, project, audibleTracks(project), opts);

  it('première sync : tout est appliqué ; sync identique : rien', () => {
    const project = newProject();
    const first = sync(null, project);
    expect(first.applyTracks.size).toBe(project.tracks.length);
    expect(first.applyMaster).toBe(true);
    expect(first.applyFx).toBe(true);
    const again = sync(first.snapshot, project);
    expect(again.applyTracks.size).toBe(0);
    expect(again.applyMaster).toBe(false);
    expect(again.applyFx).toBe(false);
  });

  it('un drag de slider ne réapplique que la piste touchée', () => {
    const project = newProject();
    const first = sync(null, project);
    const target = project.tracks[2];
    // ce que produit Immer quand on bouge un slider de cette piste
    const edited: Project = {
      ...project,
      tracks: project.tracks.map((t) => (t.id === target.id ? { ...t, mixer: { ...t.mixer, volume: -3 } } : t)),
    };
    const plan = sync(first.snapshot, edited);
    expect([...plan.applyTracks]).toEqual([target.id]);
    expect(plan.applyMaster).toBe(false);
    expect(plan.applyFx).toBe(false);
  });

  it('un solo réapplique les pistes dont l’audibilité change, mixer inchangé', () => {
    const project = newProject();
    const first = sync(null, project);
    const soloed: Project = {
      ...project,
      tracks: project.tracks.map((t, i) => (i === 0 ? { ...t, mixer: { ...t.mixer, solo: true } } : t)),
    };
    const plan = sync(first.snapshot, soloed);
    // la piste solo (mixer nouveau) + toutes les autres (devenues muettes)
    expect(plan.applyTracks.size).toBe(project.tracks.length);
    // et le retour en arrière aussi
    const back = sync(plan.snapshot, project);
    expect(back.applyTracks.size).toBe(project.tracks.length);
  });

  it('master, fx et BPM sont suivis par référence', () => {
    const project = newProject();
    const first = sync(null, project);
    const masterEdited: Project = { ...project, master: { ...project.master, volume: -2 } };
    const planMaster = sync(first.snapshot, masterEdited);
    expect(planMaster.applyMaster).toBe(true);
    expect(planMaster.applyTracks.size).toBe(0);
    expect(planMaster.applyFx).toBe(false);

    const bpmEdited: Project = { ...masterEdited, bpm: 90 };
    const planBpm = sync(planMaster.snapshot, bpmEdited);
    expect(planBpm.applyFx).toBe(true); // le temps de delay dépend du BPM
    expect(planBpm.applyMaster).toBe(false);

    const fxEdited: Project = { ...bpmEdited, fx: { ...bpmEdited.fx, delayFeedback: 0.5 } };
    expect(sync(planBpm.snapshot, fxEdited).applyFx).toBe(true);
  });

  it('le mode neutre des stems force le master, dans les deux sens', () => {
    const project = newProject();
    const first = sync(null, project);
    const stems = sync(first.snapshot, project, { neutralMaster: true });
    expect(stems.applyMaster).toBe(true);
    expect(sync(stems.snapshot, project, { neutralMaster: true }).applyMaster).toBe(false);
    expect(sync(stems.snapshot, project).applyMaster).toBe(true);
  });

  it('immediate réapplique tout (démarrage de lecture, rendu hors ligne)', () => {
    const project = newProject();
    const first = sync(null, project);
    const plan = sync(first.snapshot, project, { immediate: true });
    expect(plan.applyTracks.size).toBe(project.tracks.length);
    expect(plan.applyMaster).toBe(true);
    expect(plan.applyFx).toBe(true);
  });

  it('une piste supprimée puis rajoutée est réappliquée sur son nouveau strip', () => {
    const project = newProject();
    const first = sync(null, project);
    const removed: Project = { ...project, tracks: project.tracks.slice(1) };
    const planRemoved = sync(first.snapshot, removed);
    expect(planRemoved.snapshot.strips.has(project.tracks[0].id)).toBe(false);
    const back = sync(planRemoved.snapshot, project);
    expect([...back.applyTracks]).toEqual([project.tracks[0].id]);
  });

  it('onlyAudible écarte les pistes silencieuses sans perdre leur instantané', () => {
    const project = newProject();
    const heard = new Set([project.tracks[0].id]);
    const first = planSync(null, project, heard, { onlyAudible: true, immediate: true });
    expect([...first.applyTracks]).toEqual([project.tracks[0].id]);
    // sync complète ensuite : les pistes écartées n'ont jamais été appliquées
    const full = sync(first.snapshot, project);
    expect(full.applyTracks.size).toBe(project.tracks.length - 1);
    // un mixer modifié pendant un rendu onlyAudible est vu à la sync suivante
    const target = project.tracks[1];
    const edited: Project = {
      ...project,
      tracks: project.tracks.map((t) => (t.id === target.id ? { ...t, mixer: { ...t.mixer, pan: 0.5 } } : t)),
    };
    const render = planSync(full.snapshot, edited, heard, { onlyAudible: true });
    expect(render.applyTracks.size).toBe(0);
    expect([...sync(render.snapshot, edited).applyTracks]).toEqual([target.id]);
  });

  it('reverbUsed suit les envois des pistes entendues', () => {
    const project = newProject();
    const dry: Project = {
      ...project,
      tracks: project.tracks.map((t) => ({ ...t, mixer: { ...t.mixer, reverb: 0 } })),
    };
    const first = sync(null, dry);
    expect(first.reverbUsed).toBe(false);
    const wet: Project = {
      ...dry,
      tracks: dry.tracks.map((t, i) => (i === 0 ? { ...t, mixer: { ...t.mixer, reverb: 0.4 } } : t)),
    };
    const plan = sync(first.snapshot, wet);
    expect(plan.reverbUsed).toBe(true);
    expect(plan.applyFx).toBe(true); // l'impulsion de reverb doit être chargée
    // la même piste muette ne compte pas
    const muted: Project = {
      ...wet,
      tracks: wet.tracks.map((t, i) => (i === 0 ? { ...t, mixer: { ...t.mixer, mute: true } } : t)),
    };
    expect(sync(plan.snapshot, muted).reverbUsed).toBe(false);
  });
});

describe('cache LRU borné (P4)', () => {
  it('évince la moins récemment utilisée au-delà du nombre d’entrées', () => {
    const cache = new LruCache<string, number>({ maxEntries: 3 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('d', 4);
    expect(cache.size).toBe(3);
    expect(cache.has('a')).toBe(false);
    expect(cache.keys()).toEqual(['b', 'c', 'd']);
  });

  it('une lecture rend l’entrée récente et la protège de l’éviction', () => {
    const cache = new LruCache<string, number>({ maxEntries: 3 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.get('a')).toBe(1);
    cache.set('d', 4);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    // has() ne touche pas à l'ordre
    expect(cache.has('c')).toBe(true);
    cache.set('e', 5);
    expect(cache.has('c')).toBe(false);
  });

  it('borne le poids total, pas seulement le nombre', () => {
    const cache = new LruCache<string, number>({ maxEntries: 100, maxWeight: 10, weightOf: (n) => n });
    cache.set('a', 4);
    cache.set('b', 4);
    cache.set('c', 4); // 12 > 10 : 'a' part
    expect(cache.keys()).toEqual(['b', 'c']);
    expect(cache.weight).toBe(8);
  });

  it('garde seule une entrée plus lourde que la borne (jouable plutôt que redécodée)', () => {
    const cache = new LruCache<string, number>({ maxEntries: 100, maxWeight: 10, weightOf: (n) => n });
    cache.set('petit', 3);
    cache.set('énorme', 50);
    expect(cache.keys()).toEqual(['énorme']);
    expect(cache.get('énorme')).toBe(50);
  });

  it('remplacer une entrée met à jour le poids et la récence', () => {
    const cache = new LruCache<string, number>({ maxEntries: 2, maxWeight: 10, weightOf: (n) => n });
    cache.set('a', 6);
    cache.set('b', 3);
    cache.set('a', 2); // poids total 5, 'a' redevient récente
    expect(cache.weight).toBe(5);
    cache.set('c', 1);
    expect(cache.keys()).toEqual(['a', 'c']);
    expect(cache.delete('a')).toBe(true);
    expect(cache.weight).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.weight).toBe(0);
  });
});

describe('caches audio bornés en situation (P4)', () => {
  it('les AudioBuffers de samples sont évincés, les récents restent identiques', () => {
    const store = new SampleStore();
    const ids: string[] = [];
    for (let i = 0; i < 70; i++) {
      const meta = store.add(
        { sampleRate: 44100, channels: [new Float32Array(16)] },
        { name: `s${i}`, source: 'mic' },
      );
      ids.push(meta.id);
    }
    const fakeCtx = {
      sampleRate: 44100,
      createBuffer: (channels: number, length: number, sampleRate: number) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          length,
          numberOfChannels: channels,
          duration: length / sampleRate,
          getChannelData: (i: number) => data[i],
        };
      },
    } as unknown as BaseAudioContext;
    const cache = new BufferCache(fakeCtx, store);
    const first = cache.sample(ids[0]);
    let last: AudioBuffer | null = null;
    for (const id of ids.slice(1)) last = cache.sample(id);
    // plafond de 64 entrées : le premier sample a été évincé, donc recréé
    expect(cache.sample(ids[0])).not.toBe(first);
    // le plus récent, lui, est toujours le même objet (pas de recréation)
    expect(cache.sample(ids[ids.length - 1])).toBe(last);
  });

  it('les banques parsées à évincer respectent usage, mémoire seule et plafond', () => {
    const loaded = ['a', 'b', 'c', 'd', 'e', 'f'];
    // plafond 4, rien de protégé : les deux plus anciennes partent
    expect(banksToEvict(loaded, new Set(), new Set())).toEqual(['a', 'b']);
    // 'a' joue dans le projet en cours : c'est 'b' et 'c' qui partent
    expect(banksToEvict(loaded, new Set(['a']), new Set())).toEqual(['b', 'c']);
    // banque mémoire seule : jamais évincée, elle serait perdue
    expect(banksToEvict(loaded, new Set(), new Set(['a', 'b']))).toEqual(['c', 'd']);
    // celle qui vient d'être importée est protégée
    expect(banksToEvict(loaded, new Set(), new Set(), 'a')).toEqual(['b', 'c']);
    // tout est protégé : borne douce, on garde tout plutôt que casser le son
    expect(banksToEvict(loaded, new Set(loaded), new Set())).toEqual([]);
    // sous le plafond : rien à faire
    expect(banksToEvict(loaded.slice(0, MAX_PARSED_BANKS), new Set(), new Set())).toEqual([]);
  });
});
