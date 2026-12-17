// Grands modèles : verdicts honnêtes par appareil, tuiles, reprise.
import { describe, expect, it } from 'vitest';
import {
  BIG_MUSIC_MODELS, bigModelVerdicts, createTiledJob, parseTiledJob,
  runTiledJob, serializeTiledJob, tilePlan, tiledJobProgress,
} from '../src/integration/big-models';

const phone = { webGpu: true, shaderF16: true, mobile: true, clusterNodes: 0, aceEndpointConfigured: false };

describe('verdicts grands modèles', () => {
  it('Suno impossible partout (poids non publics), licences NC écartées', () => {
    const v = bigModelVerdicts({ ...phone, vramGb: 24, mobile: false });
    expect(v.find((x) => x.modelId === 'suno')?.route).toBe('impossible-ici');
    expect(v.find((x) => x.modelId === 'musicgen')?.route).toBe('impossible-ici');
    expect(v.find((x) => x.modelId === 'yue')?.route).toBe('impossible-ici');
  });
  it('téléphone : aucun DiT promis, raison VRAM dite', () => {
    const v = bigModelVerdicts(phone);
    const ace = v.find((x) => x.modelId === 'ace-step-15-turbo');
    expect(ace?.route).toBe('impossible-ici');
    expect(ace?.reason).toContain('VRAM');
  });
  it('GPU 8 Go : ACE-Step turbo local, XL non ; endpoint configuré = route officielle', () => {
    const v = bigModelVerdicts({ ...phone, mobile: false, vramGb: 8 });
    expect(v.find((x) => x.modelId === 'ace-step-15-turbo')?.route).toBe('local-gpu');
    expect(v.find((x) => x.modelId === 'ace-step-15-xl')?.route).toBe('impossible-ici');
    const v2 = bigModelVerdicts({ ...phone, aceEndpointConfigured: true });
    expect(v2.find((x) => x.modelId === 'ace-step-15-turbo')?.route).toBe('endpoint-officiel');
  });
  it('catalogue chiffré : poids INT8 < BF16, licences présentes', () => {
    for (const m of BIG_MUSIC_MODELS.filter((x) => x.paramsB > 0)) {
      expect(m.weightsGb.int8).toBeLessThan(m.weightsGb.bf16);
      expect(m.licence.length).toBeGreaterThan(3);
    }
  });
});

describe('génération par tuiles', () => {
  it('plan avec recouvrement, couverture complète', () => {
    const tiles = tilePlan(180, 30, 2);
    expect(tiles[0].startSec).toBe(0);
    const last = tiles[tiles.length - 1];
    expect(last.startSec + last.durationSec).toBe(180);
    expect(tiles[1].overlapSec).toBe(2);
  });
  it('job : progression, checkpoint, reprise sans refaire', async () => {
    const job = createTiledJob('test', 'moteur-interne', 90, 30);
    const done: number[] = [];
    const controller = new AbortController();
    await runTiledJob(job, async (tile) => {
      done.push(tile.index);
      if (tile.index === 0) controller.abort();
    }, controller.signal);
    expect(job.status).toBe('annulé');
    expect(job.doneTiles).toEqual([0]);
    const revived = parseTiledJob(serializeTiledJob(job));
    expect(revived?.doneTiles).toEqual([0]);
    await runTiledJob(revived!, async (tile) => { done.push(tile.index); }, new AbortController().signal);
    expect(revived!.status).toBe('terminé');
    expect(tiledJobProgress(revived!)).toBe(1);
    expect(done.filter((i) => i === 0)).toHaveLength(1);
  });
  it('erreur tuile : job en erreur, tuiles faites conservées ; en-cours relu = pause', async () => {
    const job = createTiledJob('test', 'moteur-interne', 90, 30);
    await runTiledJob(job, async (tile) => {
      if (tile.index === 1) throw new Error('boom');
    }, new AbortController().signal);
    expect(job.status).toBe('erreur');
    expect(job.doneTiles).toEqual([0]);
    job.status = 'en-cours';
    expect(parseTiledJob(serializeTiledJob(job))?.status).toBe('pause');
  });
});
