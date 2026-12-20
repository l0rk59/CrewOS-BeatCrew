// Lot dlfix, file automatique : avant, un élément qui échouait
// (coupure arrière-plan, réseau figé…) était sauté en silence —
// message écrasé par l'élément suivant puis par « Contenu à jour »,
// bannière disparue, aucune reprise avant réouverture complète de
// l'app. C'est le « se coupe tout seul / rebascule sans raison »
// vu par Lorenzo (VCSL 2 % → VCSL Lames 0 %).
import { describe, expect, it } from 'vitest';
import {
  isRetryableDownloadError, retryDelayMs, runAutoQueue,
  type AutoQueueEvent,
} from './auto';

const item = (id: string) => ({ id, label: id });

describe('dlfix : politique de reprise bornée', () => {
  it('backoff croissant et borné', () => {
    expect(retryDelayMs(1)).toBeLessThan(retryDelayMs(2));
    expect(retryDelayMs(2)).toBeLessThan(retryDelayMs(3));
    expect(retryDelayMs(20)).toBeLessThanOrEqual(5 * 60_000);
    expect(retryDelayMs(1)).toBeGreaterThanOrEqual(1_000);
  });

  it('quota plein / OPFS absent = pas de retry aveugle ; coupure réseau = retry', () => {
    expect(isRetryableDownloadError(new Error('Stockage accordé à l’app plein pendant VCSL : écriture refusée (quota dépassé)'))).toBe(false);
    expect(isRetryableDownloadError(new Error('OPFS indisponible sur cet appareil/navigateur'))).toBe(false);
    expect(isRetryableDownloadError(new Error('coupure réseau simulée'))).toBe(true);
    expect(isRetryableDownloadError(new Error('connexion figée : aucun octet reçu depuis 60 s'))).toBe(true);
    expect(isRetryableDownloadError(new Error('GitHub limite temporairement les requêtes anonymes (quota API)'))).toBe(true);
  });
});

describe('dlfix : file qui reprend toute seule, sans geste', () => {
  it('échec transitoire : retenté après backoff, les autres éléments avancent entre-temps, échec annoncé', async () => {
    const events: AutoQueueEvent[] = [];
    const calls: string[] = [];
    let vcslAttempts = 0;
    const result = await runAutoQueue([item('vcsl'), item('lames')], {
      runItem: async (it) => {
        calls.push(it.id);
        if (it.id === 'vcsl' && ++vcslAttempts === 1) {
          throw new Error('coupure réseau (arrière-plan)');
        }
      },
      onEvent: (e) => events.push(e),
      sleep: async () => undefined,
      maxAttempts: 4,
    });
    expect(result.installed).toEqual(['lames', 'vcsl']);
    expect(result.failed).toEqual([]);
    expect(calls).toEqual(['vcsl', 'lames', 'vcsl']);
    const retry = events.find((e) => e.type === 'retry-scheduled');
    expect(retry?.item.id).toBe('vcsl');
    expect(retry && retry.type === 'retry-scheduled' ? retry.message : '').toMatch(/reprise automatique/i);
    expect(retry && retry.type === 'retry-scheduled' ? retry.message : '').toMatch(/coupure/);
  });

  it('échec définitif de session : jamais écrasé par un succès suivant, rendu dans failed avec raison', async () => {
    const result = await runAutoQueue([item('vcsl'), item('lames')], {
      runItem: async (it) => {
        if (it.id === 'vcsl') throw new Error('HTTP 404');
      },
      onEvent: () => undefined,
      sleep: async () => undefined,
      maxAttempts: 2,
    });
    expect(result.installed).toEqual(['lames']);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].item.id).toBe('vcsl');
    expect(result.failed[0].message).toMatch(/404/);
    expect(result.failed[0].attempts).toBe(2);
  });

  it('erreur non retentable (quota) : un seul essai, échec visible immédiat', async () => {
    let calls = 0;
    const result = await runAutoQueue([item('vcsl')], {
      runItem: async () => {
        calls++;
        throw new Error('Stockage accordé à l’app plein pendant VCSL : écriture refusée (quota dépassé)');
      },
      onEvent: () => undefined,
      sleep: async () => undefined,
      maxAttempts: 5,
    });
    expect(calls).toBe(1);
    expect(result.failed).toHaveLength(1);
  });

  it('annulation utilisateur : la file s’arrête, pas de retry derrière son dos', async () => {
    let cancelled = false;
    const calls: string[] = [];
    const result = await runAutoQueue([item('a'), item('b')], {
      runItem: async (it) => {
        calls.push(it.id);
        cancelled = true;
        throw new DOMException('Téléchargement annulé', 'AbortError');
      },
      onEvent: () => undefined,
      sleep: async () => undefined,
      isCancelled: () => cancelled,
    });
    expect(calls).toEqual(['a']);
    expect(result.cancelled).toBe(true);
    expect(result.failed).toEqual([]);
  });
});

describe('inf17 : pause pendant attente réseau', () => {
  it('pause posée pendant l’attente Wi-Fi : pas de départ au retour du réseau', async () => {
    const { waitPauseThenNetwork } = await import('./auto');
    let paused = false;
    let networkWaits = 0;
    let pauseWaits = 0;
    const ok = await waitPauseThenNetwork({
      isPaused: () => paused,
      isCancelled: () => false,
      waitIfPaused: async () => { pauseWaits++; paused = false; },
      waitForNetwork: async () => {
        networkWaits++;
        if (networkWaits === 1) paused = true; // pause pendant l'attente
        return true; // réseau revenu
      },
    });
    expect(ok).toBe(true);
    expect(networkWaits).toBe(2); // reboucle par la pause, pas de départ direct
    expect(pauseWaits).toBe(2);
  });

  it('annulation pendant l’attente : false, pas de départ', async () => {
    const { waitPauseThenNetwork } = await import('./auto');
    const ok = await waitPauseThenNetwork({
      isPaused: () => false,
      isCancelled: () => true,
      waitIfPaused: async () => undefined,
      waitForNetwork: async () => true,
    });
    expect(ok).toBe(false);
  });
});

describe('inf18 : Wi-Fi perdu en plein transfert, reprise après annulation', () => {
  it('waitPauseAndNetworkDuringTransfer : attend seulement si pause/réseau l’exige, dit l’attente', async () => {
    const { waitPauseAndNetworkDuringTransfer } = await import('./auto');
    const events: string[] = [];
    let networkOk = false;
    const ok = await waitPauseAndNetworkDuringTransfer({
      isPaused: () => false,
      isCancelled: () => false,
      networkOk: () => networkOk,
      waitPauseThenNetwork: async () => { networkOk = true; return true; },
      onWaitStart: () => events.push('start'),
      onWaitEnd: () => events.push('end'),
    });
    expect(ok).toBe(true);
    expect(events).toEqual(['start', 'end']);
    // Réseau OK et pas de pause : aucun détour par l'attente (par chunk).
    const fast = await waitPauseAndNetworkDuringTransfer({
      isPaused: () => false,
      isCancelled: () => false,
      networkOk: () => true,
      waitPauseThenNetwork: async () => { throw new Error('ne doit pas attendre'); },
    });
    expect(fast).toBe(true);
    // Annulé pendant l'attente : false, l'appelant avorte proprement.
    const cancelled = await waitPauseAndNetworkDuringTransfer({
      isPaused: () => false,
      isCancelled: () => true,
      networkOk: () => false,
      waitPauseThenNetwork: async () => false,
    });
    expect(cancelled).toBe(false);
  });

  it('shouldQueueAutoRestart : Reprendre pendant la fin d’annulation n’est pas perdu', async () => {
    const { shouldQueueAutoRestart } = await import('./auto');
    expect(shouldQueueAutoRestart(true, true, true)).toBe(true);
    expect(shouldQueueAutoRestart(true, false, true)).toBe(false);
    expect(shouldQueueAutoRestart(false, true, true)).toBe(false);
    expect(shouldQueueAutoRestart(true, true, false)).toBe(false);
  });
});
