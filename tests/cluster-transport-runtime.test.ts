// Vague 3 transport/runtime : client WebSocket LAN appairé testé en mocks,
// découverte mDNS seulement via pont natif, adaptateurs runtime honnêtes,
// permissions Android vérifiées. Aucun appareil réel n'est prétendu.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BoundedMeshOutbox, CrewMeshLanClient, MeshCheckpointStore, ReplayGuard,
  probeMdnsDiscovery, signMeshEnvelope, validateLanWebSocketUrl,
  validatePairingCredentials, verifySignedMeshEnvelope,
  type MeshScheduler, type MeshSocket, type PairingCredentials,
} from '../src/integration/cluster-transport';
import {
  isModelLoaded, probeNativeRuntimeBridge, resolveRuntimeAdapters, runNativeRuntime,
} from '../src/integration/native-runtime';
import { availableAdapters, nativeRuntimeRequest } from '../src/integration/model-runtime';
import { runtimeAvailable } from '../src/crewos/core/modelRuntime';

const SECRET = 'secret-partage-hors-bande-123';
const creds: PairingCredentials = {
  nodeId: 'pc-lorenzo', peerNodeId: 'xiaomi-15t-pro', pairingCode: '123-456', sharedSecret: SECRET,
};
const peerCreds: PairingCredentials = {
  nodeId: 'xiaomi-15t-pro', peerNodeId: 'pc-lorenzo', pairingCode: '123-456', sharedSecret: SECRET,
};

// Fiabilité (lot fiab2) : plus aucun comptage de macrotâches.
// L'ancien tick() attendait 6 setTimeout(0) en espérant que la chaîne
// WebCrypto (importKey -> sign/verify, threadpool libuv) ait fini :
// sous charge parallèle (suite complète, CI), 6 tours ne bornent rien
// — c'est la cause racine du flaky inf5, déjà colmatée sur un seul
// site par waitUntil. Ici chaque attente nomme l'état attendu et
// poll jusqu'à lui, bornée par une échéance large (10 s < testTimeout
// 30 s) : rapide quand c'est prêt, patiente quand la machine rame,
// et l'échec dit ce qui n'est jamais arrivé. Les assertions
// négatives (« toujours pas appairé ») ne sont lues qu'après l'état
// positif qui prouve que le traitement a eu lieu (rejectedCount).
const waitUntil = async (cond: () => boolean, label: string) => {
  const deadline = Date.now() + 10_000;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`waitUntil timeout (10 s): ${label}`);
    await new Promise((r) => setTimeout(r, 2));
  }
};

class MockSocket implements MeshSocket {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: MeshSocket['onopen'] = null;
  onmessage: MeshSocket['onmessage'] = null;
  onclose: MeshSocket['onclose'] = null;
  onerror: MeshSocket['onerror'] = null;
  constructor(public url: string) {}
  send(data: string): void { this.sent.push(data); }
  close(): void { this.closed = true; this.readyState = 3; this.onclose?.({ code: 1000 }); }
  open(): void { this.readyState = 1; this.onopen?.(); }
  receive(data: string): void { this.onmessage?.({ data }); }
  dropFromPeer(): void { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  sentTypes(): string[] { return this.sent.map((s) => (JSON.parse(s) as { type: string }).type); }
}

// Scheduler manuel fidèle : clearTimeout/clearInterval annulent
// vraiment. L'ancienne version les ignorait — un heartbeat « arrêté »
// ou une reconnexion « annulée » restait déclenchable par le test,
// ce qui pouvait masquer un bug prod ou en inventer un.
class ManualScheduler implements MeshScheduler {
  private nextId = 1;
  private timeoutMap = new Map<number, { fn: () => void; ms: number }>();
  private intervalMap = new Map<number, { fn: () => void; ms: number }>();
  get timeouts(): Array<{ fn: () => void; ms: number }> { return [...this.timeoutMap.values()]; }
  get intervals(): Array<{ fn: () => void; ms: number }> { return [...this.intervalMap.values()]; }
  setTimeout(fn: () => void, ms: number): unknown { const id = this.nextId++; this.timeoutMap.set(id, { fn, ms }); return id; }
  clearTimeout(handle: unknown): void { this.timeoutMap.delete(handle as number); }
  setInterval(fn: () => void, ms: number): unknown { const id = this.nextId++; this.intervalMap.set(id, { fn, ms }); return id; }
  clearInterval(handle: unknown): void { this.intervalMap.delete(handle as number); }
  runNextTimeout(): void {
    const first = this.timeoutMap.entries().next().value as [number, { fn: () => void }] | undefined;
    if (!first) return;
    this.timeoutMap.delete(first[0]);
    first[1].fn();
  }
  runIntervals(): void { for (const i of [...this.intervalMap.values()]) i.fn(); }
}

function makeClient(overrides: Partial<ConstructorParameters<typeof CrewMeshLanClient>[0]> = {}) {
  const sockets: MockSocket[] = [];
  const scheduler = new ManualScheduler();
  let now = 1_700_000_000_000;
  const client = new CrewMeshLanClient({
    url: 'ws://192.168.1.10:8787/crewmesh',
    credentials: creds,
    socketFactory: (url) => { const s = new MockSocket(url); sockets.push(s); return s; },
    scheduler,
    now: () => now,
    random: () => 0,
    heartbeatMs: 10_000,
    peerTimeoutMs: 30_000,
    maxReconnectAttempts: 2,
    reconnectBaseMs: 100,
    ...overrides,
  });
  return { client, sockets, scheduler, advance: (ms: number) => { now += ms; }, now: () => now };
}

// Pair isolé par test : seq propre à chaque instance, aucun état
// global partagé entre tests (l'ancien peerSeq global dépendait de
// l'ordre d'exécution et des resets manuels).
function makePeer() {
  let seq = 0;
  return async (
    type: 'hello' | 'heartbeat' | 'ack' | 'checkpoint',
    payload: Record<string, unknown>,
    nowMs: number,
  ): Promise<string> => {
    const env = await signMeshEnvelope({
      credentials: peerCreds, sessionId: 'peer-session', seq: seq++, type, payload, nowMs,
    });
    return JSON.stringify(env);
  };
}

describe('URL LAN', () => {
  it('accepte privé/loopback/.local, refuse public et secrets dans l’URL', () => {
    expect(validateLanWebSocketUrl('ws://192.168.1.10:8787').ok).toBe(true);
    expect(validateLanWebSocketUrl('wss://pc-lorenzo.local:8787/crewmesh').secure).toBe(true);
    expect(validateLanWebSocketUrl('ws://10.0.0.5:8787').hostKind).toBe('private-ipv4');
    expect(validateLanWebSocketUrl('ws://172.16.0.5:8787').ok).toBe(true);
    expect(validateLanWebSocketUrl('ws://127.0.0.1:8787').hostKind).toBe('loopback');
    expect(validateLanWebSocketUrl('ws://[fe80::1]:8787').hostKind).toBe('private-ipv6');
    expect(validateLanWebSocketUrl('ws://8.8.8.8:8787').ok).toBe(false);
    expect(validateLanWebSocketUrl('wss://example.com:8787').ok).toBe(false);
    expect(validateLanWebSocketUrl('ws://user:pass@192.168.1.10:8787').ok).toBe(false);
    expect(validateLanWebSocketUrl('ws://192.168.1.10:8787/?token=abc').ok).toBe(false);
    expect(validateLanWebSocketUrl('ws://192.168.1.10').ok).toBe(false);
    expect(validateLanWebSocketUrl('http://192.168.1.10:8787').ok).toBe(false);
    expect(validateLanWebSocketUrl('ws://192.168.1.10:8787').warning).toContain('en clair');
  });

  it('exige un secret d’appairage, pas seulement le code court', () => {
    expect(validatePairingCredentials(creds).ok).toBe(true);
    expect(validatePairingCredentials({ ...creds, sharedSecret: '123456' }).ok).toBe(false);
    expect(validatePairingCredentials({ ...creds, peerNodeId: creds.nodeId }).ok).toBe(false);
  });
});

describe('enveloppes signées', () => {
  it('signe/vérifie, expurge secrets et paroles à l’émission', async () => {
    const env = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 0, type: 'task', nowMs: 1_000_000,
      payload: { title: 'candidats', apiKey: 'ne-doit-pas-partir', lyrics: 'exclu', nested: { token: 'x', ok: 1 } },
    });
    expect(JSON.stringify(env)).not.toContain('ne-doit-pas-partir');
    expect(JSON.stringify(env)).not.toContain('lyrics');
    const verdict = await verifySignedMeshEnvelope(JSON.stringify(env), peerCreds, new ReplayGuard(), 1_000_100);
    expect(verdict.ok).toBe(true);
  });

  it('refuse altération, expiration, futur, mauvais pair et payload secret', async () => {
    const base = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 0, type: 'task', nowMs: 1_000_000, ttlMs: 30_000,
      payload: { title: 'ok' },
    });
    const tampered = { ...base, payload: { title: 'modifié' } };
    expect((await verifySignedMeshEnvelope(tampered, peerCreds, new ReplayGuard(), 1_000_100)).ok).toBe(false);
    expect((await verifySignedMeshEnvelope(base, peerCreds, new ReplayGuard(), 1_031_000)).ok).toBe(false);
    expect((await verifySignedMeshEnvelope(base, peerCreds, new ReplayGuard(), 900_000)).ok).toBe(false);
    expect((await verifySignedMeshEnvelope(base, { ...peerCreds, peerNodeId: 'autre' }, new ReplayGuard(), 1_000_100)).ok).toBe(false);
    expect((await verifySignedMeshEnvelope(base, { ...peerCreds, sharedSecret: 'autre-secret-assez-long' }, new ReplayGuard(), 1_000_100)).ok).toBe(false);
    const withSecret = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 1, type: 'task', nowMs: 1_000_000, payload: { title: 'ok' },
    });
    const forged = { ...withSecret, payload: { apiKey: 'x' } };
    expect((await verifySignedMeshEnvelope(forged, peerCreds, new ReplayGuard(), 1_000_100)).ok).toBe(false);
  });

  it('anti-replay : même id et séquence non monotone refusés', async () => {
    const guard = new ReplayGuard();
    const first = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 5, type: 'heartbeat', nowMs: 1_000_000, payload: {},
    });
    expect((await verifySignedMeshEnvelope(first, peerCreds, guard, 1_000_100)).ok).toBe(true);
    expect((await verifySignedMeshEnvelope(first, peerCreds, guard, 1_000_200)).ok).toBe(false);
    const older = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 4, type: 'heartbeat', nowMs: 1_000_000, payload: {},
    });
    expect((await verifySignedMeshEnvelope(older, peerCreds, guard, 1_000_300)).ok).toBe(false);
    const newer = await signMeshEnvelope({
      credentials: creds, sessionId: 's1', seq: 6, type: 'heartbeat', nowMs: 1_000_000, payload: {},
    });
    expect((await verifySignedMeshEnvelope(newer, peerCreds, guard, 1_000_400)).ok).toBe(true);
  });
});

describe('file et checkpoints bornés', () => {
  it('déduplique, borne et coalesce les checkpoints par tâche', () => {
    const outbox = new BoundedMeshOutbox(2);
    const item = (id: string, type: 'task' | 'checkpoint', taskId?: string) => ({
      id, type, payload: {}, createdAtMs: 0, attempts: 0, checkpointTaskId: taskId,
    });
    expect(outbox.enqueue(item('a', 'task')).accepted).toBe(true);
    expect(outbox.enqueue(item('a', 'task')).accepted).toBe(false);
    expect(outbox.enqueue(item('c1', 'checkpoint', 't1')).accepted).toBe(true);
    const coalesced = outbox.enqueue(item('c2', 'checkpoint', 't1'));
    expect(coalesced).toMatchObject({ accepted: true, coalesced: true });
    expect(outbox.size).toBe(2);
    expect(outbox.enqueue(item('b', 'task')).accepted).toBe(false);
  });

  it('progression de checkpoint monotone à étape égale', () => {
    const store = new MeshCheckpointStore();
    const cp = { taskId: 't1', stage: 'rendu', progress: 0.5, dataHash: 'h1', updatedAtMs: 1 };
    expect(store.record(cp).accepted).toBe(true);
    expect(store.record({ ...cp, progress: 0.4 }).accepted).toBe(false);
    expect(store.record({ ...cp, progress: 0.8 }).accepted).toBe(true);
    expect(store.record({ ...cp, stage: 'qc', progress: 0.1 }).accepted).toBe(true);
    expect(store.record({ ...cp, progress: 2 }).accepted).toBe(false);
  });
});

describe('client WebSocket LAN (mock)', () => {
  it('socket ouverte ≠ appairé ; file flushée après hello signé, ack suivi', async () => {
    const peerMessage = makePeer();
    const { client, sockets, now } = makeClient();
    expect(client.enqueue('task', { taskId: 't1', title: 'candidats' }, { id: 'task-1' }).accepted).toBe(true);
    client.connect();
    const socket = sockets[0]!;
    socket.open();
    await waitUntil(() => socket.sentTypes().includes('hello'), 'hello signé émis');
    expect(client.snapshot().state).toBe('awaiting-peer');
    expect(socket.sentTypes()).toEqual(['hello']); // la tâche attend l'appairage
    socket.receive(JSON.stringify({ kind: 'crewmesh', type: 'hello' })); // non signé
    await waitUntil(() => client.snapshot().rejectedCount === 1, 'hello non signé rejeté');
    expect(client.snapshot().state).toBe('awaiting-peer');
    socket.receive(await peerMessage('hello', { capabilities: [] }, now()));
    await waitUntil(
      () => client.snapshot().state === 'paired-online' && client.snapshot().unackedSize === 1,
      'appairé + tâche flushée en attente d’ack',
    );
    expect(client.snapshot()).toMatchObject({ state: 'paired-online', simulated: false, queueSize: 0, unackedSize: 1 });
    expect(socket.sentTypes()).toContain('task');
    socket.receive(await peerMessage('ack', { ackId: 'task-1' }, now()));
    await waitUntil(() => client.snapshot().unackedSize === 0, 'ack consommé');
    client.disconnect();
    expect(client.snapshot().state).toBe('closed');
  });

  it('heartbeat envoyé, checkpoint reçu stocké et acké', async () => {
    const peerMessage = makePeer();
    const { client, sockets, scheduler, now } = makeClient();
    client.connect();
    const socket = sockets[0]!;
    socket.open();
    socket.receive(await peerMessage('hello', {}, now()));
    await waitUntil(() => client.snapshot().state === 'paired-online', 'appairé');
    scheduler.runIntervals();
    await waitUntil(() => socket.sentTypes().includes('heartbeat'), 'heartbeat émis');
    socket.receive(await peerMessage('checkpoint', {
      taskId: 't9', stage: 'rendu', progress: 0.5, dataHash: 'hash-9',
    }, now()));
    await waitUntil(
      () => client.listCheckpoints().length === 1 && socket.sentTypes().includes('ack'),
      'checkpoint stocké + ack émis',
    );
    expect(client.listCheckpoints()).toHaveLength(1);
    expect(socket.sentTypes()).toContain('ack');
    client.disconnect();
  });

  it('reconnexion bornée puis failed, file conservée', async () => {
    const { client, sockets, scheduler } = makeClient();
    client.enqueue('task', { taskId: 't1' }, { id: 'task-x' });
    client.connect();
    sockets[0]!.dropFromPeer();
    expect(client.snapshot().state).toBe('reconnecting');
    scheduler.runNextTimeout();
    expect(sockets).toHaveLength(2);
    sockets[1]!.dropFromPeer();
    scheduler.runNextTimeout();
    expect(sockets).toHaveLength(3);
    sockets[2]!.dropFromPeer();
    expect(client.snapshot()).toMatchObject({ state: 'failed', queueSize: 1, reconnectAttempts: 2 });
  });

  it('déconnexion manuelle : aucune reconnexion, timers annulés', async () => {
    const { client, sockets, scheduler } = makeClient();
    client.connect();
    sockets[0]!.open();
    await waitUntil(() => sockets[0]!.sentTypes().includes('hello'), 'hello émis');
    expect(scheduler.intervals).toHaveLength(1); // heartbeat armé
    client.disconnect();
    expect(client.snapshot().state).toBe('closed');
    expect(scheduler.timeouts).toHaveLength(0);
    expect(scheduler.intervals).toHaveLength(0); // clearInterval réel, pas un no-op
  });

  it('tâche non ackée remise en file et renvoyée après ré-appairage', async () => {
    const peerMessage = makePeer();
    const { client, sockets, scheduler, now } = makeClient();
    client.connect();
    sockets[0]!.open();
    sockets[0]!.receive(await peerMessage('hello', {}, now()));
    await waitUntil(() => client.snapshot().state === 'paired-online', 'appairé');
    client.enqueue('task', { taskId: 't2' }, { id: 'task-2' });
    await waitUntil(() => client.snapshot().unackedSize === 1, 'unacked=1');
    expect(client.snapshot().unackedSize).toBe(1);
    sockets[0]!.dropFromPeer();
    expect(client.snapshot()).toMatchObject({ queueSize: 1, unackedSize: 0 });
    scheduler.runNextTimeout();
    const socket2 = sockets[1]!;
    socket2.open();
    socket2.receive(await peerMessage('hello', {}, now()));
    await waitUntil(() => client.snapshot().unackedSize === 1, 'tâche renvoyée après ré-appairage');
    const resent = socket2.sent.map((s) => JSON.parse(s) as { id: string; type: string })
      .filter((e) => e.type === 'task');
    expect(resent.map((e) => e.id)).toEqual(['task-2']);
    client.disconnect();
  });

  it('pair silencieux au-delà du timeout : fermeture + reconnexion bornée', async () => {
    const peerMessage = makePeer();
    const { client, sockets, scheduler, advance, now } = makeClient();
    client.connect();
    sockets[0]!.open();
    sockets[0]!.receive(await peerMessage('hello', {}, now()));
    await waitUntil(() => client.snapshot().state === 'paired-online', 'appairé');
    expect(client.snapshot().state).toBe('paired-online');
    advance(31_000);
    scheduler.runIntervals();
    expect(sockets[0]!.closed).toBe(true);
    expect(client.snapshot().state).toBe('reconnecting');
    client.disconnect();
    // La reconnexion armée est annulée par disconnect : plus aucun timer.
    expect(scheduler.timeouts).toHaveLength(0);
    expect(scheduler.intervals).toHaveLength(0);
  });

  it('rafale concurrente : ordre seq préservé à l’émission et à la réception', async () => {
    // Cause racine traitée en prod (chaînes send/receive) : la
    // signature/vérification WebCrypto concurrente ne garantit pas
    // son ordre d'achèvement ; sans sérialisation, le ReplayGuard
    // rejetterait des messages légitimes arrivés « trop tôt ».
    const peerMessage = makePeer();
    const { client, sockets, scheduler, now } = makeClient();
    client.connect();
    const socket = sockets[0]!;
    socket.open();
    // Réception en rafale, sans attendre entre messages : hello puis
    // 8 checkpoints signés seq croissant, livrés d'un bloc.
    const inbound = [await peerMessage('hello', {}, now())];
    for (let i = 0; i < 8; i++) {
      inbound.push(await peerMessage('checkpoint', {
        taskId: `rafale-${i}`, stage: 'rendu', progress: 0.5, dataHash: `h-${i}`,
      }, now()));
    }
    for (const raw of inbound) socket.receive(raw);
    await waitUntil(
      () => client.snapshot().state === 'paired-online' && client.listCheckpoints().length === 8,
      'rafale reçue sans rejet anti-replay',
    );
    expect(client.snapshot().rejectedCount).toBe(0);
    // Émission en rafale : tâches + heartbeats concurrents, les seq
    // sur le fil doivent être strictement croissants.
    for (let i = 0; i < 6; i++) client.enqueue('task', { taskId: `burst-${i}` }, { id: `burst-${i}` });
    scheduler.runIntervals();
    scheduler.runIntervals();
    await waitUntil(() => client.snapshot().unackedSize === 6, '6 tâches émises');
    await waitUntil(
      () => socket.sentTypes().filter((t) => t === 'heartbeat').length >= 2,
      'heartbeats émis',
    );
    const seqs = socket.sent.map((raw) => (JSON.parse(raw) as { seq: number }).seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    client.disconnect();
  });
});

describe('découverte mDNS via pont natif seulement', () => {
  it('pont absent = absent, aucun pair inventé', async () => {
    const result = await probeMdnsDiscovery(null);
    expect(result).toMatchObject({ status: 'absent', simulated: false, peers: [] });
    expect(result.reason).toContain('absent');
  });

  it('pont mock : pairs LAN gardés, destinations publiques filtrées', async () => {
    const result = await probeMdnsDiscovery({
      available: async () => ({ available: true }),
      discover: async () => ({
        peers: [
          { nodeId: 'xiaomi-15t-pro', label: 'Xiaomi', url: 'ws://192.168.1.20:8787' },
          { nodeId: 'piege', label: 'Public', url: 'wss://example.com:8787' },
        ],
      }),
    });
    expect(result.status).toBe('ready');
    expect(result.peers).toHaveLength(1);
    expect(result.peers[0]?.nodeId).toBe('xiaomi-15t-pro');
  });

  it('pont en erreur = error explicite', async () => {
    const result = await probeMdnsDiscovery({
      available: async () => { throw new Error('NsdManager indisponible'); },
      discover: async () => ({ peers: [] }),
    });
    expect(result.status).toBe('error');
    expect(result.peers).toEqual([]);
  });
});

describe('adaptateurs runtime natifs honnêtes', () => {
  it('sans pont : natifs absents, aucun modèle chargé, WASM/WebGPU sans moteur', async () => {
    const probe = await probeNativeRuntimeBridge(null);
    expect(probe).toMatchObject({ status: 'absent', adapters: [], loadedModels: [] });
    const reports = resolveRuntimeAdapters({ webgpu: true, wasm: true, nativeProbe: probe });
    const native = reports.filter((r) => r.id.endsWith('native') || r.id.includes('android'));
    expect(native.every((r) => r.state === 'bridge-absent' && !r.canLoadModel && r.loadedModelIds.length === 0)).toBe(true);
    expect(reports.find((r) => r.id === 'webgpu')?.state).toBe('capability-detected-no-engine');
    expect(reports.find((r) => r.id === 'onnx-web')?.canLoadModel).toBe(false);
    expect(reports.find((r) => r.id === 'integrated-symbolic')?.state).toBe('ready-embedded');
    expect(isModelLoaded(reports, 'qwen-small-gguf-q4')).toBe(false);
    expect(isModelLoaded(reports, 'the-brain-symbolic-v3')).toBe(true);
  });

  it('pont prêt sans modèle déclaré : bridge-ready mais rien de chargé', async () => {
    const probe = await probeNativeRuntimeBridge({
      probe: async () => ({ available: true, version: 1, adapters: ['llama-cpp-native'], loadedModels: [] }),
    });
    expect(probe.status).toBe('ready');
    const reports = resolveRuntimeAdapters({ webgpu: false, wasm: true, nativeProbe: probe });
    const llama = reports.find((r) => r.id === 'llama-cpp-native');
    expect(llama).toMatchObject({ state: 'bridge-ready', canLoadModel: true, loadedModelIds: [] });
    expect(reports.find((r) => r.id === 'litert-android')?.state).toBe('bridge-absent');
  });

  it('modèle chargé seulement si le pont le déclare pour un adaptateur prêt', async () => {
    const probe = await probeNativeRuntimeBridge({
      probe: async () => ({
        available: true, version: 1, adapters: ['llama-cpp-native'],
        loadedModels: [
          { modelId: 'qwen-small-gguf-q4', adapter: 'llama-cpp-native', loadedAtMs: 123 },
          { modelId: 'fantome', adapter: 'litert-android', loadedAtMs: 123 },
          { modelId: 'sans-date', adapter: 'llama-cpp-native' },
        ],
      }),
    });
    expect(probe.loadedModels.map((m) => m.modelId)).toEqual(['qwen-small-gguf-q4']);
    const reports = resolveRuntimeAdapters({ webgpu: false, wasm: true, nativeProbe: probe });
    expect(isModelLoaded(reports, 'qwen-small-gguf-q4')).toBe(true);
    expect(isModelLoaded(reports, 'fantome')).toBe(false);
  });

  it('exécution refusée sans pont prêt, jamais de sortie fabriquée', async () => {
    const request = nativeRuntimeRequest({
      adapter: 'llama-cpp-native', modelId: 'qwen-small-gguf-q4', task: 'language', prompt: 'test',
    });
    const absent = await probeNativeRuntimeBridge(null);
    expect((await runNativeRuntime(null, absent, request)).ok).toBe(false);
    const bridge = {
      probe: async () => ({ available: true, version: 1, adapters: ['llama-cpp-native'], loadedModels: [] }),
      run: async () => ({ status: 'done', adapter: 'llama-cpp-native', modelId: 'qwen-small-gguf-q4', output: 'ok' }),
    };
    const ready = await probeNativeRuntimeBridge(bridge);
    const result = await runNativeRuntime(bridge, ready, request);
    expect(result.ok && result.response.output).toBe('ok');
    const wrongModel = {
      ...bridge,
      run: async () => ({ status: 'done', adapter: 'llama-cpp-native', modelId: 'autre', output: 'ok' }),
    };
    expect((await runNativeRuntime(wrongModel, ready, request)).ok).toBe(false);
  });

  it('availableAdapters/runtimeAvailable : capacité ≠ moteur, plateforme ≠ pont', () => {
    const device = {
      platform: 'android' as const, ramMb: 12288, storageFreeGb: 800, cpuCores: 8,
      webgpu: true, wasmSimd: true, nativeBridge: false,
      batteryLevel: 0.8, charging: true, thermal: 'cool' as const,
    };
    expect(availableAdapters(device)).toEqual(['integrated-symbolic']);
    expect(availableAdapters({ ...device, nativeBridge: true })).toContain('litert-android');
    const caps = { platform: 'android' as const, ramGb: 12, freeStorageGb: 700, webGpu: true, wasm: true };
    expect(runtimeAvailable('litert-lm', caps)).toBe(false);
    expect(runtimeAvailable('llama.cpp', caps)).toBe(false);
    expect(runtimeAvailable('onnxruntime-web', caps)).toBe(false);
    expect(runtimeAvailable('litert-lm', { ...caps, nativeBridgeReady: true })).toBe(true);
  });
});

describe('Android + UI : permissions et honnêteté', () => {
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  const mainActivity = readFileSync(
    'android/app/src/main/java/app/beatcrew/studio/MainActivity.java', 'utf8',
  );
  const studioOs = readFileSync('src/ui/views/StudioOSView.tsx', 'utf8');

  it('permissions cluster présentes, aucune permission large ni cleartext global', () => {
    for (const permission of ['INTERNET', 'ACCESS_NETWORK_STATE', 'CHANGE_WIFI_MULTICAST_STATE']) {
      expect(manifest).toContain(`android.permission.${permission}`);
    }
    for (const forbidden of ['ACCESS_FINE_LOCATION', 'NEARBY_WIFI_DEVICES', 'ACCESS_LOCAL_NETWORK']) {
      expect(manifest).not.toContain(`uses-permission android:name="android.permission.${forbidden}"`);
    }
    expect(manifest).not.toContain('usesCleartextTraffic="true"');
  });

  it('aucun plugin natif mDNS/runtime enregistré : découverte/runtime déclarés absents', () => {
    expect(mainActivity).toContain('SecureStorePlugin');
    expect(mainActivity).not.toContain('CrewMeshDiscovery');
    expect(mainActivity).not.toContain('CrewModelRuntime');
  });

  it('UI : réel vs simulation séparés, secret jamais persisté', () => {
    expect(studioOs).toContain('transport non branché en packagé sans pont natif');
    expect(studioOs).not.toContain('transport LAN réel');
    expect(studioOs).not.toContain('ws://192.168');
    expect(studioOs).toContain('CrewMesh Cluster — simulation');
    expect(studioOs).toContain('Socket ouverte ≠ appairé');
    expect(studioOs).toContain('jamais persisté');
    expect(studioOs).not.toMatch(/localStorage[^\n]*transportSecret|persistLocalJson[^\n]*transportSecret/);
    expect(studioOs).not.toContain('ramMb: 12288');
  });
});
