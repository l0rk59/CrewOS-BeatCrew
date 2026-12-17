import { useEffect, useMemo, useRef, useState } from 'react';
import { samples } from '../../audio/samples';
import { UxHead } from './UxHead';
import { renderProject } from '../../audio/engine/render';
import { audioQc, SIGNATURE_MASTER_PRESETS, type AudioQc, type SignaturePresetId } from '../../audio/dsp/excellence';
import { enableMidi, onMidiMessage } from '../../audio/midi-input';
import { CREW } from '../../agents/types';
import {
  agentEvaluation,
  AUTONOMY_LEVELS,
  normalizeAutonomousState,
  planAutonomousCycle,
  recordAttributedFeedback,
  runAutonomousLoop,
  type AutonomousRunResult,
  type AutonomousMission,
  type AutonomousState,
} from '../../integration/autonomous';
import { AUTONOMOUS_STATE_KEY, readAutonomyFlags, writeAutonomyFlags } from '../../integration/autonomy-source';
import {
  compareBenchmarks,
  detectHardware,
  distillationJsonl,
  ensembleDecision,
  EMBEDDED_COMPONENTS,
  EMBEDDED_INTELLIGENCE_BUDGET,
  LOCAL_BENCHMARKS,
  loraPreparationManifest,
  routeIntelligence,
  RUNTIME_ADAPTERS,
  preindexRagEmbeddings,
  searchRag,
  searchRagHybrid,
  type HardwareProfile,
  type RagDocument,
} from '../../integration/local-intelligence';
import {
  applyMixerSnapshot,
  applySignaturePreset,
  audienceScore,
  bandmateNotes,
  buildBeatCrewDeepLink,
  careerPipeline,
  controllerDesign,
  dawPackManifest,
  DEFAULT_AUTOMATION_RULES,
  diagnosticsReport,
  FREE_RESOURCE_SOURCES,
  legacyArchiveManifest,
  LISTENING_WORLDS,
  liveSetReadiness,
  makeLanEnvelope,
  mixerSnapshot,
  normalizeSpotifyTracks,
  openCrewExport,
  originalityCheck,
  pairingCodeFromSeed,
  parseBeatCrewDeepLink,
  parseVoiceCommand,
  privacyInventory,
  projectDashboard,
  projectToMusicXml,
  resourceDecision,
  signatureProfile,
  spotifyTasteProfile,
  SPOTIFY_TASTE_SEED,
  tasteArtistsForPlan,
  syncLicensingReadiness,
  universalSearch,
  visualSpec,
  WORKFLOW_TEMPLATES,
  type MixerSnapshot,
} from '../../integration/studio-os';
import {
  normalizeIndexingState,
  nextIndexingBatch,
  planIntelligentCleanup,
  planSelectiveSync,
  storageDashboard,
  TIER_DESCRIPTIONS,
  type IntelligenceStorageEntry,
} from '../../integration/intelligence-storage';
import {
  generateBestCandidate,
  intelligenceTransparency,
  parseRichBrief,
  planTwelveAgents,
  runLorenzoBenchmarks,
} from '../../integration/strong-local-intelligence';
import {
  brainCrewLinkEntity,
  defaultBrainMemory,
  normalizeBrainMemory,
  thinkWithBrain,
  type BrainMemory,
} from '../../integration/the-brain';
import {
  applyNeuralDsp, BUILTIN_NEURAL_DSP, compareRealismAb, convolveIr, freezeBounceManifest,
  planHybridRender, REALISTIC_PRESETS, renderMembrane, renderPluckedString, syntheticImpulseResponse,
} from '../../audio/dsp/realistic';
import { encodeWav } from '../../audio/dsp/wav';
import { CLOUD_MUSIC_PROVIDERS, cloudMusicDecision } from '../../integration/cloud-music';
import {
  benchmarkDevice, chooseModel, CREW_MODEL_CATALOG, detectWebCapabilities, RUNTIME_ADAPTERS as MODEL_RUNTIME_ADAPTERS,
} from '../../integration/model-runtime';
import {
  defaultMeshNodes, meshPairingCode, runLocalMeshWorker, scheduleMeshTasks, splitPipeline, type MeshTask,
} from '../../integration/crewmesh';
import { routeBrainV3 } from '../../integration/brain-v3';
import {
  CrewMeshLanClient, lanTransportPackagedNote, validateLanWebSocketUrl,
  type MeshClientSnapshot, type MdnsDiscoveryResult,
} from '../../integration/cluster-transport';
import {
  isModelLoaded, resolveRuntimeAdapters,
  type NativeRuntimeProbe, type RuntimeAdapterReport,
} from '../../integration/native-runtime';
import { discoverCrewMeshPeers, probeCrewModelRuntime } from '../../integration/native-bridges';
import {
  backupManifest, completenessSummary, diagnosticsReport as completenessDiagnostics, HELP_TOPICS_FR, nextOnboardingStep,
  normalizeOnboarding, offlineReadiness, ONBOARDING_STEPS,
} from '../../integration/completeness';
import { APP_VERSION, confirmAction, DEMO, platform, saveFile } from '../../platform';
import { startSpotifyOAuth } from '../../crewos/core/spotify-session';
import { exportStems, exportWav, safeName } from '../../state/files';
import { askCrew, generateBeat, loadTaste, quickAction, rateBeat } from '../../state/session';
import { useStore } from '../../state/store';
import { loadLocalJson, persistLocalJson } from '../../state/storage-alerts';
import {
  missionCompletedEvents, userFeedbackContributions, userFeedbackEventId,
} from './studio-feedback';
import { Icon } from '../Icon';

const AUTO_KEY = AUTONOMOUS_STATE_KEY; // source unique autonomie (autonomy-source)
const MIX_KEY = 'beatcrew.mixer-snapshots.v1';
const BRAIN_KEY = 'beatcrew.the-brain.v1';

function loadAutonomous(): AutonomousState {
  // JSON corrompu : quarantaine + alerte (storage-alerts), pas de reset muet.
  return normalizeAutonomousState(loadLocalJson(AUTO_KEY, null, { label: 'l’état autonome Studio OS' }));
}

function persistAutonomous(state: AutonomousState): void {
  persistLocalJson(AUTO_KEY, state, 'l’état autonome Studio OS');
}

async function downloadJson(name: string, value: unknown): Promise<void> {
  await saveFile(name, new TextEncoder().encode(JSON.stringify(value, null, 2)), 'application/json');
}

export function StudioOSView() {
  const project = useStore((s) => s.project);
  const settings = useStore((s) => s.settings);
  const patternId = useStore((s) => s.patternId);
  const selectedTrackId = useStore((s) => s.selectedTrackId);
  const toast = useStore.getState().toast;
  const [autonomous, setAutonomous] = useState<AutonomousState>(() => {
    const loaded = loadAutonomous();
    const flags = readAutonomyFlags();
    return { ...loaded, level: settings.autonomyLevel, paused: flags.paused, killSwitch: flags.killSwitch };
  });
  const [missions, setMissions] = useState<AutonomousMission[]>([]);
  const [busy, setBusy] = useState('');
  const [qc, setQc] = useState<AudioQc | null>(null);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [query, setQuery] = useState('');
  const [ragQuery, setRagQuery] = useState('rap français mélancolique 808 piano');
  const [strongBrief, setStrongBrief] = useState('Beat rap FR mélancolique 142 BPM piano sombre 808 lisible, espace pour la voix, sans copier So La Lune');
  const [spotifyText, setSpotifyText] = useState('');
  const [spotifyProfile, setSpotifyProfile] = useState<ReturnType<typeof spotifyTasteProfile> | null>(null);
  const [deepLink, setDeepLink] = useState(buildBeatCrewDeepLink({ action: 'open-studio', entityId: project.id, label: project.name }));
  const [voiceText, setVoiceText] = useState('');
  const [midiLog, setMidiLog] = useState<string[]>([]);
  const [mixSnapshots, setMixSnapshots] = useState<MixerSnapshot[]>(() => {
    const loaded = loadLocalJson<unknown>(MIX_KEY, [], { label: 'les snapshots mixer A/B' });
    return Array.isArray(loaded) ? loaded as MixerSnapshot[] : [];
  });
  const beforeCycle = useRef<typeof project | null>(null);
  // Cycle autonome sérialisé : un seul à la fois, arrêt propagé par signal.
  const cycleAbort = useRef<AbortController | null>(null);
  const autonomousRef = useRef(autonomous);
  useEffect(() => { autonomousRef.current = autonomous; }, [autonomous]);
  const [deviceBenchmark, setDeviceBenchmark] = useState<ReturnType<typeof benchmarkDevice> | null>(null);
  // Transport LAN réel (distinct de la simulation CrewMesh ci-dessous).
  const meshClientRef = useRef<CrewMeshLanClient | null>(null);
  const [transportUrl, setTransportUrl] = useState('');
  const [transportNodeId, setTransportNodeId] = useState('pc-lorenzo');
  const [transportPeerId, setTransportPeerId] = useState('xiaomi-15t-pro');
  const [transportCode, setTransportCode] = useState('');
  const [transportSecret, setTransportSecret] = useState('');
  const [transportSnapshot, setTransportSnapshot] = useState<MeshClientSnapshot | null>(null);
  const [transportLog, setTransportLog] = useState<string[]>([]);
  const [mdnsResult, setMdnsResult] = useState<MdnsDiscoveryResult | null>(null);
  const [runtimeProbe, setRuntimeProbe] = useState<NativeRuntimeProbe | null>(null);
  const transportPaired = transportSnapshot?.state === 'paired-online';
  useEffect(() => {
    let cancelled = false;
    // Échec de sonde dit comme tel : sans catch, l'écran affichait
    // « sonde en cours… » pour toujours.
    void probeCrewModelRuntime()
      .then((probe) => { if (!cancelled) setRuntimeProbe(probe); })
      .catch((e: unknown) => {
        if (!cancelled) setRuntimeProbe({
          status: 'error', simulated: false, adapters: [], loadedModels: [],
          reason: `Sonde du pont natif en échec : ${e instanceof Error ? e.message : 'erreur inconnue'}. Aucun modèle natif chargé.`,
        });
      });
    void discoverCrewMeshPeers()
      .then((result) => { if (!cancelled) setMdnsResult(result); })
      .catch((e: unknown) => {
        if (!cancelled) setMdnsResult({
          status: 'error', simulated: false, serviceType: '_crewmesh._tcp', peers: [],
          reason: `Découverte mDNS en échec : ${e instanceof Error ? e.message : 'erreur inconnue'}.`,
        });
      });
    return () => { cancelled = true; meshClientRef.current?.disconnect(); meshClientRef.current = null; };
  }, []);
  const [meshLog, setMeshLog] = useState<string[]>([]);
  const [onboarding, setOnboarding] = useState(() =>
    normalizeOnboarding(loadLocalJson('beatcrew.onboarding.v1', null, { label: 'l’onboarding Studio OS' })));
  const [brainMemory, setBrainMemory] = useState<BrainMemory>(() => {
    const raw = loadLocalJson(BRAIN_KEY, null, { label: 'la mémoire THE Brain' });
    return raw ? normalizeBrainMemory(raw) : defaultBrainMemory();
  });

  const library = samples.list();
  const dashboard = useMemo(
    () => projectDashboard(project, { sampleCount: library.length, rightsAlerts: 0, qualityScore: qc?.score }),
    [project, library.length, qc],
  );
  const searchResults = useMemo(() => universalSearch(project, query, library), [project, query, library]);
  const signature = useMemo(() => signatureProfile(spotifyProfile?.artists.map((a) => a.name)), [spotifyProfile]);
  const originality = useMemo(() => originalityCheck(project), [project]);
  const ragDocs = useMemo<RagDocument[]>(() => [
    // Seed Spotify seulement si un profil réel est chargé, jamais par défaut
    ...(spotifyProfile ? [{
      id: 'taste-spotify-seed', kind: 'taste' as const, title: 'Goût Spotify de Lorenzo',
      text: `${spotifyProfile.artists.map((a) => a.name).join(' ')} ${SPOTIFY_TASTE_SEED.genres.join(' ')} ${SPOTIFY_TASTE_SEED.moods.join(' ')}`,
      tags: ['rap-fr', 'melancolique', 'signature'], updatedAt: new Date().toISOString(),
    }] : []),
    {
      id: project.id, kind: 'project', title: project.name,
      text: `${project.genre ?? ''} ${project.mood ?? ''} ${project.bpm} BPM ${project.tracks.map((t) => `${t.name} ${t.role}`).join(' ')} ${project.crew?.vision?.signature ?? ''}`,
      tags: [project.genre ?? 'trap', project.mood ?? ''], updatedAt: new Date(project.updatedAt).toISOString(),
    },
    ...library.slice(0, 200).map((s) => ({
      id: s.id, kind: 'sample' as const, title: s.name,
      text: `${s.source} ${s.bpm ?? ''} ${s.key ?? ''}`, tags: [s.source], updatedAt: new Date(s.createdAt).toISOString(),
    })),
  ], [project, library, spotifyProfile]);
  // Lexical immédiat, puis hybride lexical+cosinus e5 si le modèle
  // opt-in est prêt (sinon résultats lexicaux inchangés).
  const lexicalRagResults = useMemo(() => searchRag(ragDocs, ragQuery), [ragDocs, ragQuery]);
  const [hybridRag, setHybridRag] = useState<{ key: string; results: typeof lexicalRagResults } | null>(null);
  const ragKey = `${ragQuery}\n${ragDocs.map((d) => d.id).join(',')}`;
  const ragResults = hybridRag?.key === ragKey ? hybridRag.results : lexicalRagResults;
  useEffect(() => { void preindexRagEmbeddings(ragDocs); }, [ragDocs]);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      void searchRagHybrid(ragDocs, ragQuery).then((results) => {
        if (alive) setHybridRag({ key: ragKey, results });
      }).catch(() => undefined);
    }, 350);
    return () => { alive = false; clearTimeout(timer); };
  }, [ragDocs, ragQuery, ragKey]);
  const route = routeIntelligence({
    sensitivity: 'personal',
    qualityNeed: 80,
    latencyBudgetMs: 30000,
    batteryLevel: hardware?.batteryLevel ?? null,
    charging: hardware?.charging ?? null,
    localQuality: settings.aiModel ? 82 : 68,
    cloudQuality: 88,
    localLatencyMs: 12000,
    cloudLatencyMs: 6000,
  });
  const richBrief = useMemo(() => parseRichBrief(strongBrief), [strongBrief]);
  const bestCandidate = useMemo(() => generateBestCandidate(richBrief, { seeds: 24 }), [richBrief]);
  const twelveAgentPlan = useMemo(() => planTwelveAgents(richBrief), [richBrief]);
  const transparency = useMemo(
    () => intelligenceTransparency(richBrief, bestCandidate.score),
    [richBrief, bestCandidate],
  );
  const ensemble = ensembleDecision([
    { agent: 'director', choice: 'rap FR mélancolique', confidence: 0.9 },
    { agent: 'producer', choice: 'rap FR mélancolique', confidence: 0.85 },
    { agent: 'critic', choice: 'rap FR mélancolique', confidence: 0.8 },
    { agent: 'drums', choice: 'drill sombre', confidence: 0.55 },
  ]);

  useEffect(() => {
    void detectHardware().then(setHardware).catch(() => undefined);
  }, []);

  useEffect(() => onMidiMessage((message) => {
    setMidiLog((log) => [`Canal ${message.channel} · ${message.kind} ${message.number} = ${message.value}`, ...log].slice(0, 12));
  }), []);

  const updateAutonomous = (next: AutonomousState) => {
    const cleanState = normalizeAutonomousState(next);
    setAutonomous(cleanState);
    persistAutonomous(cleanState);
    // Source unique : kill switch / pause ici arrêtent aussi la crew
    // autonome à l'ouverture (réglage autoCrew), et réciproquement
    // lever le kill ne réactive pas en silence — autoCrew reste tel quel
    // sauf blocage explicite.
    writeAutonomyFlags({ paused: cleanState.paused, killSwitch: cleanState.killSwitch });
    const st = useStore.getState();
    st.setSettings({
      autonomyLevel: cleanState.level,
      ...((cleanState.killSwitch || cleanState.paused) && st.settings.autoCrew ? { autoCrew: false } : {}),
    });
    if (cleanState.killSwitch || cleanState.paused) {
      st.setAutoCrew({ status: 'off', message: cleanState.killSwitch
        ? 'Kill switch actif : toute autonomie est arrêtée, y compris la crew à l’ouverture.'
        : 'Autonomie en pause : les agents attendent ta demande.' });
    }
  };

  const [feedbackNote, setFeedbackNote] = useState('');
  const voteBeat = (liked: boolean) => {
    rateBeat(liked);
    const contributions = userFeedbackContributions(project, autonomous.journal);
    if (!contributions.length) {
      setFeedbackNote('Aucune contribution réelle à attribuer pour ce projet : goût appris, scores agents inchangés.');
      return;
    }
    const outcome = recordAttributedFeedback(autonomous, {
      source: 'user', eventId: userFeedbackEventId(project), liked, contributions,
    });
    if (outcome.counted) updateAutonomous(outcome.state);
    setFeedbackNote(outcome.counted
      ? `Vote réparti : ${contributions.map((c) => `${CREW[c.agent].name} (${c.why})`).join(' · ')}.`
      : outcome.reason);
  };

  const plan = () => {
    const planned = planAutonomousCycle(autonomous, {
      project,
      qualityScore: qc?.score,
      sampleCount: library.length,
      // Seed non appliqué par défaut : sans profil Spotify réel, aucun artiste inventé
      tasteArtists: tasteArtistsForPlan(spotifyProfile),
      signature: signature.descriptors.join(', '),
    });
    setMissions(planned);
    toast(planned.length ? `${planned.length} mission(s) autonome(s) planifiée(s), avec raisons.` : 'Aucune mission : niveau manuel, pause ou kill switch actif.');
  };

  const executeMission = async (mission: AutonomousMission, signal: AbortSignal): Promise<string> => {
    if (signal.aborted) throw new DOMException('Arrêté', 'AbortError');
    if (mission.brief) {
      await generateBeat(mission.brief, false, signal);
      return 'Nouveau beat créé par l’équipe locale, critique et QC à suivre dans le cycle.';
    }
    if (mission.action === 'export-local') {
      await downloadJson(`${safeName(useStore.getState().project.name)}-daw-manifest.json`, dawPackManifest(useStore.getState().project));
      if (signal.aborted) throw new DOMException('Arrêté', 'AbortError');
      return 'Manifest DAW local préparé ; stems exportables depuis cette vue, aucune publication.';
    }
    if (mission.agent === 'mix') { await quickAction('mix', signal); return 'Mix refait par Mixo.'; }
    if (mission.agent === 'master') { await quickAction('master', signal); return 'Master refait par Masta.'; }
    if (mission.agent === 'drums') { await quickAction('drums', signal); return 'Batterie refaite par Kicko.'; }
    if (mission.agent === 'bass') { await quickAction('bass', signal); return 'Basse refaite par Subby.'; }
    if (mission.agent === 'melody') { await quickAction('melody', signal); return 'Mélodie refaite par Mélo.'; }
    if (mission.agent === 'harmony') { await quickAction('harmony', signal); return 'Harmonie refaite par Harmo.'; }
    await askCrew(mission.instruction, signal);
    return `${CREW[mission.agent].name} a exécuté : ${mission.title}`;
  };

  const runCycle = async () => {
    // Sérialisé : jamais deux cycles/boucles en parallèle.
    if (cycleAbort.current) { toast('Un cycle autonome est déjà en cours : arrête-le avant d’en lancer un autre.', 'error'); return; }
    const controller = new AbortController();
    cycleAbort.current = controller;
    beforeCycle.current = useStore.getState().project;
    setBusy(autonomous.level === 4 ? 'Boucle autonome niveau 4 en cours (bornée, arrêt possible)…' : 'Cycle autonome en cours…');
    // État frais à chaque cycle : pause/kill/niveau relus, journal persisté.
    let state = autonomousRef.current;
    const applyResult = (result: AutonomousRunResult): AutonomousState => {
      const next = {
        ...state,
        journal: [...state.journal, ...result.journal].slice(-200),
        goals: state.goals.map((goal, i) => i === 0 && result.completed.some((m) => m.brief)
          ? { ...goal, completedBeats: Math.min(goal.targetBeats, goal.completedBeats + 1), updatedAt: new Date().toISOString() }
          : goal),
        updatedAt: new Date().toISOString(),
      };
      // Terminé ≠ aimé : chaque mission compte comme mission, sans vote.
      let attributed = next;
      for (const event of missionCompletedEvents(result.completed, result.journal)) {
        attributed = recordAttributedFeedback(attributed, {
          source: 'mission-completed', eventId: event.eventId, liked: false,
          contributions: event.contributions,
        }).state;
      }
      // Pause/kill/niveau changés pendant le cycle priment sur le snapshot.
      const live = autonomousRef.current;
      state = { ...attributed, paused: live.paused, killSwitch: live.killSwitch, level: live.level };
      updateAutonomous(state);
      return state;
    };
    try {
      const result = await runAutonomousLoop({
        state,
        signal: controller.signal,
        plan: (cycleState, cycle) => {
          // Premier cycle : plan affiché si présent ; ensuite re-planifié
          // depuis le projet frais (niveau 4).
          const planned = cycle === 0 && missions.length ? missions : planAutonomousCycle(cycleState, {
            project: useStore.getState().project,
            qualityScore: qc?.score,
            sampleCount: library.length,
            // Même discipline que le plan manuel : seed seulement si un
            // profil Spotify réel est chargé, jamais inconditionnel.
            tasteArtists: tasteArtistsForPlan(spotifyProfile),
            signature: signature.descriptors.join(', '),
          });
          setMissions(planned);
          return planned;
        },
        execute: executeMission,
        approve: (mission, signal) => !signal.aborted && confirmAction(
          `Mission protégée : ${mission.title}\n${mission.reason}\n\nApprouver cette action précise ?`,
        ),
        onCycle: applyResult,
      });
      toast(result.cycles
        ? `${result.cycles} cycle(s) : ${result.completed.length} mission(s) terminée(s), ${result.blocked.length} bloquée(s)${result.stoppedReason ? ` — ${result.stoppedReason}` : ''}.`
        : `Cycle bloqué : ${result.stoppedReason ?? 'niveau manuel, pause ou kill switch.'}`,
      result.cycles ? 'info' : 'error');
    } finally {
      cycleAbort.current = null;
      setBusy('');
    }
  };

  const stopCycle = () => {
    cycleAbort.current?.abort(new DOMException('Arrêté par Lorenzo', 'AbortError'));
    setBusy('Arrêt du cycle en cours…');
  };

  const rollbackCycle = () => {
    if (!beforeCycle.current) { toast('Aucun snapshot de cycle à restaurer.', 'error'); return; }
    if (!confirmAction('Restaurer le projet tel qu’il était avant le cycle autonome ?')) return;
    useStore.getState().replaceProject(beforeCycle.current);
    toast('Rollback du cycle autonome appliqué.');
  };

  const runQc = async () => {
    setBusy('Rendu QC audio…');
    try {
      const audio = await renderProject(project, { mode: 'song', loops: 1, sampleRate: 44100, tail: 1 });
      const result = audioQc(audio);
      setQc(result);
      toast(`QC audio : ${result.score}/100, true-peak approx. ${result.truePeakDbApprox.toFixed(2)} dBTP.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy('');
    }
  };

  const applyPreset = (preset: SignaturePresetId) => {
    useStore.getState().replaceProject(applySignaturePreset(project, preset));
    toast(`Preset signature « ${SIGNATURE_MASTER_PRESETS[preset].label} » appliqué au master.`);
  };

  const addBandmate = (role: 'bass' | 'chords' | 'arp') => {
    const track = project.tracks.find((t) => t.id === selectedTrackId) ?? project.tracks.find((t) => t.kind !== 'drum');
    if (!track) { toast('Aucune piste mélodique pour le bandmate.', 'error'); return; }
    const notes = bandmateNotes(project, role, 4);
    useStore.getState().update((draft) => {
      const pattern = draft.patterns.find((p) => p.id === patternId) ?? draft.patterns[0];
      pattern.notes[track.id] = notes;
    });
    toast(`Bandmate ${role} écrit sur « ${track.name} » (${notes.length} notes, annulable).`);
  };

  const spotifyAuth = async () => {
    // Même session partagée que CrewOS TasteBridge (pending persistant,
    // redirect par défaut de la surface, finalisation automatique au retour).
    if (DEMO) { toast('Démo web : OAuth Spotify désactivé (aucun réseau).', 'error'); return; }
    if (!settings.spotifyClientId) {
      toast('Renseigne le Client ID de ton app Spotify ci-dessous.', 'error');
      return;
    }
    try {
      const redirect = await startSpotifyOAuth(settings.spotifyClientId, settings.spotifyRedirectUri);
      toast(`Spotify OAuth PKCE ouvert (scopes minimaux top/récents). Redirect à déclarer : ${redirect}. Au retour, import automatique dans CrewOS → TasteBridge.`);
    } catch (e) {
      toast(`Spotify non démarré : ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const importSpotifyMetadata = () => {
    try {
      const parsed = JSON.parse(spotifyText) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : (parsed as { items?: unknown[] }).items ?? (parsed as { tracks?: unknown[] }).tracks ?? [];
      const tracks = normalizeSpotifyTracks(items);
      if (!tracks.length) throw new Error('Aucun titre Spotify lisible dans ce JSON.');
      setSpotifyProfile(spotifyTasteProfile(tracks));
      toast(`${tracks.length} titre(s) Spotify importés en métadonnées seulement.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const saveMixSnapshot = () => {
    const snapshot = mixerSnapshot(project, `Mix ${new Date().toLocaleTimeString('fr-FR')}`);
    const next = [snapshot, ...mixSnapshots].slice(0, 24);
    setMixSnapshots(next);
    persistLocalJson(MIX_KEY, next, 'les snapshots mixer A/B');
    toast('Snapshot mixer A/B enregistré localement.');
  };

  const storageBudgets = useMemo(() => ({
    deviceCapacityGb: settings.intelligenceDeviceCapacityGb,
    reserveFreeGb: settings.intelligenceReserveFreeGb,
    hotGb: settings.intelligenceHotGb,
    warmGb: settings.intelligenceWarmGb,
    coldGb: settings.intelligenceColdGb,
  }), [settings]);
  const storageEntries = useMemo<IntelligenceStorageEntry[]>(() => [
    {
      id: 'hot-rag-taste', tier: 'hot', kind: 'rag-index', title: 'Index RAG + goût + règles agents',
      bytes: Math.max(1024, ragDocs.length * 8192), hash: 'hot-rag-taste-v1',
      updatedAt: new Date().toISOString(), protected: true, compressible: true, encrypted: true,
    },
    {
      id: 'hot-distilled-cache', tier: 'hot', kind: 'distilled-cache', title: 'Cache distillé cloud gratuit',
      bytes: autonomous.journal.length * 4096, hash: 'hot-distilled-cache-v1',
      updatedAt: autonomous.updatedAt, compressible: true,
    },
    {
      id: `warm-features-${project.id}`, tier: 'warm', kind: 'audio-features', title: `Features/patterns/presets ${project.name}`,
      bytes: Math.max(1024, project.tracks.length * project.patterns.length * 32768), hash: `warm-${project.id}-${project.updatedAt}`,
      updatedAt: new Date(project.updatedAt).toISOString(), compressible: true,
    },
    ...library.map((sample) => ({
      id: sample.id,
      tier: 'cold' as const,
      kind: 'sample',
      title: sample.name,
      bytes: Math.max(1, Math.round(sample.duration * sample.sampleRate * sample.channels * 3)),
      hash: `${sample.name}-${sample.duration}-${sample.sampleRate}`,
      updatedAt: new Date(sample.createdAt).toISOString(),
      compressible: false,
    })),
  ], [ragDocs.length, autonomous.journal.length, autonomous.updatedAt, project, library]);
  const storage = useMemo(() => storageDashboard(storageEntries, storageBudgets), [storageEntries, storageBudgets]);
  const cleanup = useMemo(() => planIntelligentCleanup(storageEntries, storageBudgets), [storageEntries, storageBudgets]);
  const syncPlan = useMemo(() => planSelectiveSync(storageEntries, {
    direction: 'xiaomi-to-pc',
    wifi: true,
    charging: hardware?.charging ?? false,
    includeCold: false,
    targetFreeGb: storage.estimatedFreeGb,
    reserveFreeGb: storage.budgets.reserveFreeGb,
  }), [storageEntries, hardware?.charging, storage]);
  const indexing = useMemo(() => {
    const state = normalizeIndexingState(null, library.length);
    return nextIndexingBatch(library, state, 100);
  }, [library]);

  const brainThought = useMemo(() => thinkWithBrain({
    project,
    library,
    autonomous,
    memory: brainMemory,
    briefText: strongBrief,
    qualityScore: qc?.score ?? null,
    qualityIssues: qc?.issues ?? [],
    tasteArtists: spotifyProfile?.artists.map((a) => a.name),
    batteryLevel: hardware?.batteryLevel ?? null,
    charging: hardware?.charging ?? null,
    storageEntries,
    storageBudgets,
  }), [project, library, autonomous, brainMemory, strongBrief, qc, spotifyProfile, hardware, storageEntries, storageBudgets]);
  const learnBrain = (liked: boolean) => {
    const next = thinkWithBrain({
      project,
      library,
      autonomous,
      memory: brainMemory,
      briefText: strongBrief,
      qualityScore: qc?.score ?? null,
      feedback: { liked },
      storageEntries,
      storageBudgets,
    }).updatedMemory;
    setBrainMemory(next);
    persistLocalJson(BRAIN_KEY, next, 'la mémoire THE Brain');
    toast(liked ? 'THE Brain a appris ce goût contextuel.' : 'THE Brain a corrigé ses préférences contextuelles.');
  };

  const hybridPlan = useMemo(() => planHybridRender(project, { multisampleZones: library.length, cloudAllowed: false, clusterNodes: transportPaired ? 2 : 0 }), [project, library.length, transportPaired]);
  const webCaps = useMemo(() => detectWebCapabilities(), []);
  const runtimeReports: RuntimeAdapterReport[] = useMemo(() => resolveRuntimeAdapters({
    webgpu: webCaps.webgpu,
    wasm: typeof WebAssembly !== 'undefined',
    nativeProbe: runtimeProbe ?? {
      status: 'absent', simulated: false, adapters: [], loadedModels: [],
      reason: 'Sonde du pont natif en cours ou pont absent : aucun modèle natif chargé.',
    },
  }), [webCaps, runtimeProbe]);
  const modelChoice = useMemo(() => chooseModel({
    task: 'language',
    device: {
      // RAM/stockage inconnus = 0 (jamais inventés) ; pont natif seulement si sondé prêt.
      platform: platform.isAndroid ? 'android' : platform.isElectron ? 'windows' : 'web',
      ramMb: hardware?.memoryGb ? Math.round(hardware.memoryGb * 1024) : 0,
      storageFreeGb: 0, cpuCores: webCaps.cpuCores,
      webgpu: webCaps.webgpu, wasmSimd: webCaps.wasmSimd,
      nativeBridge: runtimeProbe?.status === 'ready',
      batteryLevel: hardware?.batteryLevel ?? null, charging: hardware?.charging ?? null, thermal: 'unknown',
    },
    commercialRelease: true,
    installedIds: ['the-brain-symbolic-v3'],
  }), [webCaps, hardware, runtimeProbe]);
  const meshNodes = useMemo(() => defaultMeshNodes(), []);
  const meshTasks = useMemo<MeshTask[]>((): MeshTask[] => [
    { id: 'mesh-candidates', kind: 'candidates', title: 'Candidats THE Brain', payload: { bpm: project.bpm }, ramMb: 256, estimatedSeconds: 45, priority: 4, attempts: 0 },
    { id: 'mesh-embeddings', kind: 'embeddings', title: 'Embeddings bibliothèque', payload: { modelId: 'crew-embeddings-hash-64' }, ramMb: 512, estimatedSeconds: 90, priority: 3, attempts: 0 },
    { id: 'mesh-render', kind: 'render', title: 'Rendu hybride pistes', payload: { projectId: project.id }, ramMb: 1024, estimatedSeconds: 180, priority: 5, attempts: 0 },
    { id: 'mesh-stems', kind: 'stems', title: 'Stems / séparation', payload: { modelId: 'stems-onnx-light' }, ramMb: 2048, estimatedSeconds: 240, priority: 2, attempts: 0 },
  ], [project]);
  const meshAssignments = useMemo(() => scheduleMeshTasks(meshNodes, meshTasks), [meshNodes, meshTasks]);
  const meshPipeline = useMemo(() => splitPipeline(meshTasks[2], meshNodes), [meshTasks, meshNodes]);
  const brainRoute = useMemo(() => routeBrainV3({
    task: 'audio-generation', sensitivity: 'non-sensitive', commercialRelease: true,
    qualityNeed: 88, latencyBudgetMs: 120000,
    batteryLevel: hardware?.batteryLevel ?? null, charging: hardware?.charging ?? null,
    thermal: 'unknown', clusterNodesOnline: transportPaired ? 2 : 0, // simulation exclue : seul un pair signé en ligne compte
    cloudConfigured: false, cloudQuotaRemaining: 0, cloudLicenseConfirmed: false,
    localModelInstalled: isModelLoaded(runtimeReports, 'qwen-small-gguf-q4') || isModelLoaded(runtimeReports, 'llama-small-gguf-q4'), effectsMode: 'assisted', lockedEffectParams: [],
  }), [hardware, transportPaired, runtimeReports]);
  const exportRealisticPreview = async () => {
    const sr = 44100;
    const string = renderPluckedString(57, { sampleRate: sr, seconds: 3, velocity: 0.82, body: 0.55 });
    const membrane = renderMembrane(36, { sampleRate: sr, seconds: 1.2, velocity: 0.7 });
    const mixed = new Float32Array(string.length);
    for (let i = 0; i < string.length; i++) mixed[i] = string[i] * 0.8 + (membrane[i] ?? 0) * 0.35;
    const wet = convolveIr(mixed, syntheticImpulseResponse(sr, 'room'), 0.3);
    const neural = applyNeuralDsp(wet, BUILTIN_NEURAL_DSP[0], 0.35);
    const audio = { sampleRate: sr, channels: [neural, neural] };
    const ab = compareRealismAb({ sampleRate: sr, channels: [mixed] }, audio);
    await saveFile('beatcrew-realistic-preview.wav', encodeWav(audio, 24), 'audio/wav');
    toast(`Aperçu réaliste exporté. ${ab.explanationFr}`);
  };
  const runMeshDemo = () => {
    const results = meshAssignments.map((assignment) => {
      const task = meshTasks.find((t) => t.id === assignment.taskId)!;
      return assignment.nodeId
        ? runLocalMeshWorker(task, assignment.nodeId)
        : { taskId: task.id, nodeId: 'aucun', status: 'failed' as const, resultHash: 'none', summary: assignment.reasons.join(' ') };
    });
    setMeshLog(results.map((r) => `${r.taskId} → ${r.nodeId} · ${r.status} · ${r.summary}`));
    toast('CrewMesh : tâches planifiées et worker local exécuté (transport LAN à valider sur appareils).');
  };

  const connectTransport = () => {
    const verdict = validateLanWebSocketUrl(transportUrl);
    if (!verdict.ok) { toast(verdict.reason ?? 'URL LAN invalide.'); return; }
    meshClientRef.current?.disconnect();
    try {
      const client = new CrewMeshLanClient({
        url: transportUrl,
        credentials: {
          nodeId: transportNodeId.trim(), peerNodeId: transportPeerId.trim(),
          pairingCode: transportCode.trim(), sharedSecret: transportSecret,
        },
        onState: (snapshot) => setTransportSnapshot(snapshot),
        onMessage: (envelope) => setTransportLog((log) => [
          `${envelope.type} signé reçu de ${envelope.fromNodeId} (seq ${envelope.seq})`, ...log,
        ].slice(0, 6)),
        onRejected: (reason) => setTransportLog((log) => [`Message refusé : ${reason}`, ...log].slice(0, 6)),
      });
      meshClientRef.current = client;
      setTransportSecret(''); // le client garde le secret en mémoire, l'UI ne le persiste jamais
      client.connect();
      toast(verdict.warning ?? 'Connexion LAN lancée : appairage seulement après message signé du pair.');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  };
  const disconnectTransport = () => {
    meshClientRef.current?.disconnect();
    meshClientRef.current = null;
  };
  const sendTransportCheckpoint = () => {
    const result = meshClientRef.current?.enqueue('checkpoint', {
      taskId: 'transport-check', stage: 'test appairage', progress: 0.5,
      dataHash: `project-${project.id}`,
    });
    toast(result?.accepted
      ? 'Checkpoint signé mis en file/envoi vers le pair appairé.'
      : `Checkpoint refusé : ${result?.reason ?? 'transport non connecté'}`);
  };

  const career = careerPipeline({ beats: 1, ready: qc && qc.score >= 78 ? 1 : 0, clients: 0, placements: 0, revenueEur: 0 });
  const audience = audienceScore({ saves: 120, shares: 35, comments: 18, completionRate: 0.62 });
  const live = liveSetReadiness([{ id: project.id, title: project.name, bpm: project.bpm, key: `${project.key.root}`, hasBackupStems: false }]);
  const sync = syncLicensingReadiness({
    rightsCleared: false,
    stemsReady: true,
    instrumentalReady: true,
    metadataReady: true,
    originalityScore: originality.score,
  });

  return (
    <div className="view">
      <UxHead eyebrow="Modèles et appareils" title="Studio autonome"
        guide="Autonomie des agents, intelligence locale, stockage Xiaomi, sonorité, cluster PC + téléphones et cloud gratuit consenti. Rien ne part sans ton accord."
        sections={[
          { id: 'os-auto', label: 'Autonomie' },
          { id: 'os-intel', label: 'Intelligence locale' },
          { id: 'os-brain', label: 'Cerveau' },
          { id: 'os-storage', label: 'Stockage' },
          { id: 'os-audio', label: 'Sonorité' },
          { id: 'os-cluster', label: 'Cluster et cloud' },
          { id: 'os-spotify', label: 'Spotify' },
        ]} />
      <div className="grid2">
        <section className="card col" style={{ gap: 12 }} aria-label="Tableau de bord Studio OS">
          <h2 className="h3"><Icon name="bolt" /> Studio OS — autonome, local, musical</h2>
          <p className="small muted">
            Les 12 agents peuvent choisir et enchaîner des missions selon ton goût Spotify, ta signature, le projet et la qualité.
            Publier, vendre, dépenser, contacter, supprimer, partager du sensible ou télécharger une licence ambiguë demandent toujours ton approbation.
          </p>
          <dl className="kv">
            {dashboard.map((item) => <div key={item.label} style={{ display: 'contents' }}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
          </dl>
          <div className="field">
            <label htmlFor="studio-search">Recherche universelle</label>
            <input id="studio-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Piste, pattern, sample, genre…" />
          </div>
          {searchResults.map((item) => (
            <p key={`${item.kind}-${item.id}`} className="small" style={{ margin: 0 }}><b>{item.title}</b> · {item.detail} · score {item.score}</p>
          ))}
          <div className="row wrap">
            {WORKFLOW_TEMPLATES.map((template) => (
              <button key={template.id} className="btn small ghost" onClick={() => {
                useStore.getState().setPendingBrief({ prompt: template.brief, genre: project.genre, mood: project.mood });
                useStore.getState().setView('agents');
              }}>{template.label}</button>
            ))}
          </div>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="Autonomous Studio Mode" id="os-auto">
          <h2 className="h3">Autonomie des agents</h2>
          <div className="field">
            <label htmlFor="autonomy-level">Niveau d’autonomie</label>
            <select
              id="autonomy-level"
              value={autonomous.level}
              onChange={(e) => updateAutonomous({ ...autonomous, level: Number(e.target.value) as AutonomousState['level'] })}
            >
              {AUTONOMY_LEVELS.map((level) => <option key={level.level} value={level.level}>{level.level} · {level.label}</option>)}
            </select>
            <span className="tiny muted">{AUTONOMY_LEVELS[autonomous.level].description}</span>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            Objectifs persistants : {autonomous.goals.map((g) => `${g.title} (${g.completedBeats}/${g.targetBeats})`).join(' · ')}
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            Budgets : {autonomous.budget.maxMissionsPerCycle} missions/cycle · {autonomous.budget.maxIterations} itérations · {autonomous.budget.maxAiCalls} appels IA · {autonomous.budget.maxMinutes} min.
          </p>
          <div className="row wrap">
            <button className="btn small" onClick={plan}>Planifier sans direction</button>
            <button className="btn small primary" disabled={!!busy} onClick={() => void runCycle()}>
              {autonomous.level === 4 ? `Lancer la boucle niveau 4 (max ${autonomous.budget.maxIterations} cycles)` : 'Lancer le cycle autonome'}
            </button>
            {busy && <button className="btn small danger" onClick={stopCycle}>Arrêter le cycle</button>}
            <button className="btn small ghost" onClick={() => updateAutonomous({ ...autonomous, paused: !autonomous.paused })}>
              {autonomous.paused ? 'Reprendre' : 'Pause'}
            </button>
            <button className="btn small ghost" onClick={() => updateAutonomous({ ...autonomous, killSwitch: !autonomous.killSwitch })}>
              {autonomous.killSwitch ? 'Désactiver kill switch' : 'Kill switch'}
            </button>
            <button className="btn small ghost" onClick={rollbackCycle}>Rollback cycle</button>
          </div>
          {busy && <p className="small" role="status"><span className="spinner" /> {busy}</p>}
          {missions.map((mission) => (
            <article key={mission.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{CREW[mission.agent].name} · {mission.title}</b>
                <span className="tiny muted">Priorité {mission.priority}{mission.needsApproval ? ' · approbation requise' : ''}</span>
                <span className="small">{mission.reason}</span>
              </div>
            </article>
          ))}
          {autonomous.journal.slice(-6).reverse().map((entry) => (
            <p key={entry.id} className="tiny muted" style={{ margin: 0 }}>
              {new Date(entry.at).toLocaleString('fr-FR')} · {CREW[entry.agent].name} · {entry.mission} · {entry.outcome} — {entry.detail}
            </p>
          ))}
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => voteBeat(true)}>J’aime : apprendre</button>
            <button className="btn small ghost" onClick={() => voteBeat(false)}>Pas pour moi : corriger</button>
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>
            Ton vote est réparti selon les contributions réelles (notes par rôle, missions terminées au journal),
            une fois par version du projet. Un cycle terminé compte les missions, sans vote : l’équipe ne se note pas elle-même.
            {feedbackNote ? ` ${feedbackNote}` : ''}
          </p>
          <p className="tiny muted" style={{ margin: 0 }}>
            Évaluation agents : {agentEvaluation(autonomous).slice(0, 5).map((a) => `${a.name} ${a.score}/100`).join(' · ')}
          </p>
        </section>
      </div>

      <div className="grid2">
        <section className="card col" style={{ gap: 12 }} aria-label="Local Intelligence Max" id="os-intel">
          <h2 className="h3">Intelligence locale — intégrée et légère</h2>
          <p className="small muted">
            Conçue pour ton PC : aucune application Hugging Face, Ollama ou LM Studio en parallèle, aucun gros modèle requis.
            Le socle vit dans BeatCrew (symbolique, règles expertes, statistiques personnelles, RAG léger, cache/distillation).
            Le cloud gratuit sert seulement de renfort ponctuel pour le raisonnement lourd, puis ses résultats utiles sont distillés localement.
          </p>
          {hardware ? (
            <p className="small">
              Matériel : {hardware.tier} · {hardware.cores} cœurs · RAM exposée {hardware.memoryGb ?? 'inconnue'} Go · WebGPU optionnel {hardware.webGpu ? 'oui' : 'non'} · application externe requise : non.
              <br /><span className="muted">{hardware.notes.join(' ')}</span>
            </p>
          ) : <p className="small muted">Détection matériel…</p>}
          <p className="small"><b>Routage actuel :</b> {route.target} — {route.reason}</p>
          <p className="small"><b>Ensemble 12 agents :</b> décision « {ensemble.choice} », dissidence {ensemble.dissent.join(', ') || 'aucune'}.</p>
          <div className="field">
            <label htmlFor="strong-brief">Compréhension de brief + génération symbolique probabiliste</label>
            <textarea id="strong-brief" value={strongBrief} onChange={(e) => setStrongBrief(e.target.value)} rows={3} />
          </div>
          <p className="small">
            Compris à {Math.round(richBrief.confidence * 100)} % : {richBrief.genre}, {richBrief.mood}, {richBrief.bpm ?? 'BPM inféré'} BPM,
            instruments {richBrief.instruments.join(', ') || 'libres'}, contraintes {richBrief.constraints.join(', ') || 'aucune'}.
          </p>
          <p className="small">
            <b>Meilleur candidat local {bestCandidate.score.total}/100</b> après {bestCandidate.evaluated} graines :
            goût {bestCandidate.score.taste}, signature {bestCandidate.score.signature}, originalité {bestCandidate.score.originality},
            QC proxy {bestCandidate.score.qcProxy}, confiance {Math.round(bestCandidate.score.confidence * 100)} %.
            <br />{bestCandidate.candidate.rationale.join(' ')}
          </p>
          {bestCandidate.score.weaknesses.map((weakness) => <p key={weakness} className="tiny muted" style={{ margin: 0 }}>Limite : {weakness}</p>)}
          <p className="tiny muted">
            Plan 12 agents : {twelveAgentPlan.tasks.map((task) => `${task.agent} (${task.verification})`).join(' → ')}.
          </p>
          <p className="tiny muted">
            Transparence : {transparency.knows.join(' ')} Ne sait pas : {transparency.doesNotKnow.join(' ')}
          </p>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-benchmarks-lorenzo.json', runLorenzoBenchmarks())}>
              Benchmarks tâches Lorenzo
            </button>
            <button className="btn small ghost" onClick={() => {
              useStore.getState().setPendingBrief({ prompt: strongBrief, genre: richBrief.genre, mood: richBrief.mood });
              useStore.getState().setView('agents');
            }}>Envoyer ce brief aux agents</button>
          </div>
          <div>
            <h3 className="h3">Socle embarqué et budgets stricts</h3>
            <p className="small">
              CPU ≤ {EMBEDDED_INTELLIGENCE_BUDGET.maxCpuSliceMs} ms/tranche coopérative · RAM intelligence ≤ {EMBEDDED_INTELLIGENCE_BUDGET.maxRamMb} Mo ·
              modèle embarqué éventuel ≤ {EMBEDDED_INTELLIGENCE_BUDGET.maxEmbeddedModelMb} Mo · RAG ≤ {EMBEDDED_INTELLIGENCE_BUDGET.maxRagDocuments} docs ·
              cache ≤ {EMBEDDED_INTELLIGENCE_BUDGET.maxCacheEntries} entrées · précalcul en idle seulement.
            </p>
            {EMBEDDED_COMPONENTS.map((component) => (
              <p key={component.id} className="small" style={{ margin: '4px 0' }}>
                <b>{component.label}</b> · {component.defaultEnabled ? 'actif par défaut' : 'option mesurée, désactivée par défaut'} · {component.budget}
              </p>
            ))}
          </div>
          <p className="tiny muted">
            Runtimes : {RUNTIME_ADAPTERS.map((r) => `${r.label} (${r.defaultEnabled ? 'défaut' : 'désactivé par défaut'})`).join(' · ')}.
            Ollama/LM Studio/Hugging Face ne sont jamais requis.
          </p>
          <div className="field">
            <label htmlFor="rag-query">RAG goût / projets / samples</label>
            <input id="rag-query" value={ragQuery} onChange={(e) => setRagQuery(e.target.value)} />
          </div>
          {ragResults.map((result) => (
            <p key={result.doc.id} className="small" style={{ margin: 0 }}><b>{result.doc.title}</b> · score {result.score} · {result.why}</p>
          ))}
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-benchmarks.json', {
              tasks: LOCAL_BENCHMARKS,
              comparison: compareBenchmarks([]),
              note: 'Comparer socle intégré léger, cloud gratuit ponctuel distillé et règles sur les mêmes briefs ; mesurer aussi CPU/RAM/batterie.',
            })}>Exporter benchmarks</button>
            <button className="btn small ghost" onClick={() => {
              const examples = autonomous.journal.filter((j) => j.outcome === 'done').map((j) => ({
                brief: j.mission, agent: j.agent, decision: j.detail, outcomeScore: 80, liked: true, contextTags: ['autonomous'],
              }));
              void saveFile('beatcrew-distillation.jsonl', new TextEncoder().encode(distillationJsonl(examples)), 'application/json');
            }}>Dataset distillation</button>
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-lora-preparation.json', loraPreparationManifest([], settings.aiModel || 'modèle local à choisir'))}>Préparation LoRA</button>
          </div>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="THE Brain BeatCrew" id="os-brain">
          <h2 className="h3">Cerveau de la crew — THE Brain</h2>
          <p className="small">{brainThought.explanationFr}</p>
          <p className="small muted">
            Perception : {brainThought.perception.project.title} · {brainThought.perception.project.bpm} BPM · {brainThought.perception.project.tracks} pistes ·
            {brainThought.perception.project.notes} notes · {brainThought.perception.library.samples} samples · QC {brainThought.perception.audio.qualityScore ?? 'non mesuré'}.
          </p>
          <p className="small muted">
            Mémoires : épisodique {brainThought.memorySummary.episodic} · sémantique {brainThought.memorySummary.semantic} ·
            procédurale {brainThought.memorySummary.procedural} · goût {brainThought.memorySummary.taste} ·
            signature {brainThought.memorySummary.signature} · agents {brainThought.memorySummary.agents} ·
            préférences observées {brainThought.memorySummary.preferences}.
          </p>
          <p className="small">
            <b>Modèle du monde :</b> {brainThought.world.studioState}. {brainThought.world.nextBestAction}.
            {brainThought.world.bottlenecks.length ? ` Blocages : ${brainThought.world.bottlenecks.join(' ; ')}.` : ''}
            {brainThought.world.opportunities.length ? ` Opportunités : ${brainThought.world.opportunities.join(' ; ')}.` : ''}
          </p>
          <p className="small">
            <b>Critique :</b> verdict {brainThought.critique.verdict} · QC {brainThought.critique.qc} · originalité {brainThought.critique.originality} ·
            droits {brainThought.critique.rights} · goût {brainThought.critique.taste} · signature {brainThought.critique.signature}.
          </p>
          <p className="tiny muted">
            Plan hiérarchique : {brainThought.actions.map((action) => `${CREW[action.agent].name}: ${action.title}${action.needsApproval ? ' (approbation)' : ''}`).join(' → ')}
          </p>
          <p className="tiny muted">
            Méta-cognition : confiance {Math.round(brainThought.metacognition.confidence * 100)} % ·
            CPU ≤ {brainThought.metacognition.budget.maxCpuSliceMs} ms/tranche · RAM ≤ {brainThought.metacognition.budget.maxRamMb} Mo ·
            stockage {brainThought.metacognition.storage.totalBudgetGb} Go budget, réserve {brainThought.metacognition.storage.budgets.reserveFreeGb} Go.
            Limites : {brainThought.metacognition.doesNotKnow.join(' ')}
          </p>
          <div className="row wrap">
            <button className="btn small" onClick={() => learnBrain(true)}>Apprendre : j’aime</button>
            <button className="btn small ghost" onClick={() => learnBrain(false)}>Apprendre : pas pour moi</button>
            <button className="btn small ghost" onClick={() => updateAutonomous({ ...autonomous, paused: !autonomous.paused })}>
              {autonomous.paused ? 'Reprendre le cerveau' : 'Pause cerveau'}
            </button>
            <button className="btn small ghost" onClick={() => updateAutonomous({ ...autonomous, killSwitch: !autonomous.killSwitch })}>
              {autonomous.killSwitch ? 'Désactiver kill switch' : 'Kill switch cerveau'}
            </button>
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-the-brain.json', {
              thought: {
                perception: brainThought.perception,
                memorySummary: brainThought.memorySummary,
                world: brainThought.world,
                score: brainThought.score,
                critique: brainThought.critique,
                actions: brainThought.actions,
                explanationFr: brainThought.explanationFr,
                metacognition: {
                  confidence: brainThought.metacognition.confidence,
                  knows: brainThought.metacognition.knows,
                  doesNotKnow: brainThought.metacognition.doesNotKnow,
                  budget: brainThought.metacognition.budget,
                  storage: brainThought.metacognition.storage,
                },
              },
              crewLinkEntity: brainCrewLinkEntity(brainThought),
            })}>Exporter état THE Brain</button>
          </div>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="Stockage intelligence Xiaomi 1 To" id="os-storage">
          <h2 className="h3">Stockage intelligence — Xiaomi 15T Pro 1 To</h2>
          <p className="small muted">
            Le 1 To sert la mémoire et la connaissance, pas la puissance de calcul : index, goût, features, patterns,
            samples libres, stems et archives. Aucun gros modèle externe imposé.
          </p>
          <div className="row wrap">
            {([
              ['intelligenceDeviceCapacityGb', 'Capacité appareil (Go)'],
              ['intelligenceReserveFreeGb', 'Réserve libre (Go)'],
              ['intelligenceHotGb', 'Chaud (Go)'],
              ['intelligenceWarmGb', 'Tiède (Go)'],
              ['intelligenceColdGb', 'Froid (Go)'],
            ] as const).map(([key, label]) => (
              <div className="field" key={key} style={{ minWidth: 130 }}>
                <label htmlFor={`storage-${key}`}>{label}</label>
                <input
                  id={`storage-${key}`}
                  type="number"
                  min={0}
                  value={settings[key]}
                  onChange={(e) => useStore.getState().setSettings({ [key]: Number(e.target.value) || 0 })}
                />
              </div>
            ))}
          </div>
          {storage.tiers.map((tier) => (
            <p key={tier.tier} className="small" style={{ margin: 0 }}>
              <b>{TIER_DESCRIPTIONS[tier.tier].label}</b> · {tier.usedGb.toFixed(3)} / {tier.budgetGb} Go ({tier.percent} %) · {tier.entries} entrée(s)
              <br /><span className="muted">{TIER_DESCRIPTIONS[tier.tier].contents}. {TIER_DESCRIPTIONS[tier.tier].sync}.</span>
            </p>
          ))}
          <p className="small">
            Total intelligence {storage.totalUsedGb.toFixed(3)} / {storage.totalBudgetGb} Go · libre estimé {storage.estimatedFreeGb} Go ·
            doublons {storage.duplicateEntries} · nettoyage sûr proposé {(cleanup.reclaimBytes / 1024 ** 3).toFixed(3)} Go
            (projets/droits/protégés jamais supprimés automatiquement).
          </p>
          {storage.alerts.map((alert) => <p key={alert} className="small">⚠ {alert}</p>)}
          <p className="tiny muted">
            Déduplication SHA-256, compression gzip quand elle gagne, chiffrement AES-GCM des archives sensibles avec clé du coffre système.
            Indexation reprenable : prochain lot {indexing.batch.length} sample(s), curseur {indexing.nextState.cursor}/{indexing.nextState.total}.
            Synchro sélective Xiaomi → PC : {syncPlan.send.length} entrée(s) maintenant, {syncPlan.deferred.length} différée(s). {syncPlan.reason}
          </p>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-intelligence-storage.json', {
              dashboard: storage,
              cleanup: { remove: cleanup.remove.map((e) => e.id), reclaimBytes: cleanup.reclaimBytes, reasons: cleanup.reasons },
              sync: { send: syncPlan.send.map((e) => e.id), deferred: syncPlan.deferred.map((e) => e.id), bytes: syncPlan.bytes, reason: syncPlan.reason },
              indexing: indexing.nextState,
            })}>Exporter plan stockage/synchro</button>
          </div>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="Audio Excellence" id="os-audio">
          <h2 className="h3">Sonorité et qualité audio</h2>
          <p className="small muted">
            PolyBLEP, saturation sur-échantillonnée, anti-clics, gain staging, true-peak approximatif, dither 16/24 bits et WAV 32 float sont dans la chaîne.
            La validation finale reste ton écoute A/B sur casque, enceintes, Xiaomi et PC.
          </p>
          <div className="row wrap">
            <button className="btn small primary" disabled={!!busy} onClick={() => void runQc()}>QC audio du morceau</button>
            <button className="btn small" disabled={!!busy} onClick={() => void exportWav(project, 'song', patternId, 32)}>Export WAV 32 float</button>
            <button className="btn small" disabled={!!busy} onClick={() => void exportWav(project, 'song', patternId, 24)}>Export WAV 24 bits</button>
            <button className="btn small ghost" disabled={!!busy} onClick={() => void exportStems(project, 'song', patternId)}>Stems ZIP</button>
          </div>
          {qc && (
            <div className="small">
              <p><b>Score {qc.score}/100</b> · peak {qc.peakDb.toFixed(2)} dBFS · true-peak approx. {qc.truePeakDbApprox.toFixed(2)} dBTP · RMS {qc.rmsDb.toFixed(2)} dB · crest {qc.crestDb.toFixed(2)} dB</p>
              <p>DC {(qc.dcOffset * 100).toFixed(3)} % · clipping {qc.clippedSamples} · corrélation {qc.stereoCorrelation?.toFixed(2) ?? 'mono'} · perte mono {qc.monoLossDb?.toFixed(2) ?? '—'} dB</p>
              {qc.issues.length ? qc.issues.map((issue) => <p key={issue}>⚠ {issue}</p>) : <p>Aucun problème QC bloquant détecté.</p>}
            </div>
          )}
          <div className="row wrap">
            {(Object.keys(SIGNATURE_MASTER_PRESETS) as SignaturePresetId[]).map((preset) => (
              <button key={preset} className="btn small ghost" title={SIGNATURE_MASTER_PRESETS[preset].notes} onClick={() => applyPreset(preset)}>
                {SIGNATURE_MASTER_PRESETS[preset].label}
              </button>
            ))}
          </div>
          <div className="row wrap">
            {Object.entries(LISTENING_WORLDS).map(([id, world]) => (
              <button key={id} className="btn small ghost" title={world.note} onClick={() => {
                useStore.getState().update((draft) => {
                  draft.master.width = world.width;
                  draft.master.eqLow = world.eqLow;
                  draft.master.eqHigh = world.eqHigh;
                });
                toast(`Simulation ${world.label} appliquée au master (approximation, annulable).`);
              }}>{world.label}</button>
            ))}
          </div>
          <div className="row wrap">
            <button className="btn small" onClick={saveMixSnapshot}>Snapshot mixer A/B</button>
            {mixSnapshots.slice(0, 4).map((snapshot) => (
              <button key={snapshot.id} className="btn small ghost" onClick={() => {
                useStore.getState().replaceProject(applyMixerSnapshot(project, snapshot));
                toast(`Snapshot « ${snapshot.label} » appliqué.`);
              }}>{snapshot.label}</button>
            ))}
          </div>
        </section>
        <section className="card col" style={{ gap: 12 }} aria-label="Realistic Audio Engine cloud runtime cluster" id="os-cluster">
          <h2 className="h3">Realistic Audio · Cloud gratuit · CrewModel · CrewMesh · THE Brain v3</h2>
          <p className="small muted">
            Réalisme hybride sans gros modèle obligatoire : cordes/membranes modélisées, multisamples licenciés round-robin,
            convolution IR, neural DSP léger, freeze réversible. Cloud musique seulement via endpoint personnel/import manuel,
            licences et quotas vérifiés, résultat en quarantaine. Aucun scraping Suno/Udio, MusicGen bloqué en monétisé.
          </p>
          <div className="row wrap">
            {Object.entries(REALISTIC_PRESETS).map(([id, preset]) => (
              <button key={id} className="btn small ghost" title={preset.note} onClick={() => toast(`${preset.label} : ${preset.note}`)}>{preset.label}</button>
            ))}
            <button className="btn small primary" onClick={() => void exportRealisticPreview()}>Exporter aperçu réaliste WAV</button>
            <button className="btn small" onClick={() => void downloadJson('beatcrew-hybrid-render-plan.json', {
              plan: hybridPlan,
              freeze: hybridPlan.map((plan) => freezeBounceManifest({ project, plan })),
            })}>Plan rendu hybride + freeze</button>
          </div>
          <ul className="small">
            {hybridPlan.slice(0, 8).map((plan) => (
              <li key={plan.trackId}><b>{plan.trackName}</b> · {plan.engine} · réalisme estimé {plan.realism}/100 · CPU ~{plan.cpuPercent} % — {plan.reason}</li>
            ))}
          </ul>
          <h3 className="h3">Cloud musique gratuit/configurable</h3>
          <ul className="small">
            {CLOUD_MUSIC_PROVIDERS.map((provider) => {
              const decision = cloudMusicDecision({
                providerId: provider.id, hasApiKey: false, monthlyQuotaUnits: 0, usedUnits: 0,
                commercialRelease: true, licenseConfirmed: false,
              });
              return <li key={provider.id}><b>{provider.label}</b> · {provider.freePath} <span className="muted">Route actuelle : {decision.route}. {provider.warning}</span></li>;
            })}
          </ul>
          <h3 className="h3">CrewModel Runtime — modèles dans l’app</h3>
          <p className="small">
            Catalogue {CREW_MODEL_CATALOG.length} modèles GGUF/ONNX/LiteRT/ExecuTorch/symboliques · adaptateurs {MODEL_RUNTIME_ADAPTERS.map((a) => a.label).join(', ')}.
            WebGPU {webCaps.webgpu ? 'détecté' : 'non détecté'} · WASM SIMD {webCaps.wasmSimd ? 'oui' : 'non'} · {webCaps.cpuCores} cœurs logiques.
            {modelChoice ? ` Candidat langage (non chargé tant que le pont ne le déclare pas) : ${modelChoice.model.label} via ${modelChoice.adapter} (score ${modelChoice.score}). ${modelChoice.warnings.join(' ')}` : ' Aucun modèle langage chargeable sans pont natif sondé prêt ou cluster appairé.'}
          </p>
          <div className="row wrap">
            <button className="btn small" onClick={() => setDeviceBenchmark(benchmarkDevice())}>Benchmark cet appareil</button>
            {deviceBenchmark && <span className="small">Tier {deviceBenchmark.tier} · {deviceBenchmark.opsPerSecond.toLocaleString('fr-FR')} ops/s · {deviceBenchmark.recommendation}</span>}
          </div>
          <h4 className="h3">Adaptateurs runtime — état réel</h4>
          <p className="small">{runtimeProbe?.reason ?? 'Sonde du pont natif CrewModelRuntime en cours…'}</p>
          <ul className="small">
            {runtimeReports.map((report) => (
              <li key={report.id}><b>{report.label}</b> · {report.state} · {report.canLoadModel ? 'peut charger un modèle' : 'ne peut pas charger de modèle'} · chargé(s) : {report.loadedModelIds.join(', ') || 'aucun'} — {report.note}</li>
            ))}
          </ul>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void probeCrewModelRuntime().then(setRuntimeProbe)}>Re-sonder le pont runtime natif</button>
          </div>
          <h3 className="h3">CrewMesh — client LAN appairé/signé (transport non branché en packagé sans pont natif)</h3>
          <p className="small">
            <strong>Client prêt/signé, pas un transport branché :</strong> en version packagée, la CSP
            bloque ws:// (LAN comme loopback) et aucun pont natif ne porte encore ce transport — il n’est
            donc pas branché tant que ce pont est absent. Seule la voie wss:// avec certificat valide
            passe la CSP. Socket ouverte ≠ appairé : l’état ne passe à « paired-online » qu’après une
            enveloppe signée HMAC valide du pair (expiration + anti-replay). Aucun serveur CrewMesh
            n’est livré dans l’app : il faut un pair qui parle ce protocole.
          </p>
          <p className="small">
            Découverte mDNS : {mdnsResult ? `${mdnsResult.status} — ${mdnsResult.reason}` : 'sonde du pont natif en cours…'}
            {mdnsResult && mdnsResult.peers.length > 0 && (
              <> Pairs annoncés : {mdnsResult.peers.map((peer) => `${peer.label} (${peer.url})`).join(' · ')}</>
            )}
          </p>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void discoverCrewMeshPeers().then(setMdnsResult)}>Re-sonder la découverte mDNS (pont natif)</button>
            {mdnsResult?.peers.map((peer) => (
              <button key={peer.url} className="btn small ghost" onClick={() => setTransportUrl(peer.url)}>Utiliser {peer.label}</button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="mesh-transport-url">URL WebSocket LAN du pair</label>
            <input id="mesh-transport-url" value={transportUrl} onChange={(e) => setTransportUrl(e.target.value)} placeholder="wss://pair.local:8787 (certificat valide requis en packagé)" autoComplete="off" />
            <p className="tiny muted">{lanTransportPackagedNote(transportUrl || undefined)}</p>
          </div>
          <div className="row wrap">
            <div className="field">
              <label htmlFor="mesh-node-id">Identifiant local</label>
              <input id="mesh-node-id" value={transportNodeId} onChange={(e) => setTransportNodeId(e.target.value)} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="mesh-peer-id">Identifiant du pair</label>
              <input id="mesh-peer-id" value={transportPeerId} onChange={(e) => setTransportPeerId(e.target.value)} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="mesh-pairing-code">Code d’appairage confirmé</label>
              <input id="mesh-pairing-code" value={transportCode} onChange={(e) => setTransportCode(e.target.value)} placeholder="123-456" autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="mesh-pairing-secret">Secret partagé (16+ caractères, jamais persisté)</label>
              <input id="mesh-pairing-secret" type="password" value={transportSecret} onChange={(e) => setTransportSecret(e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="row wrap">
            <button className="btn small primary" onClick={connectTransport}>Connecter le pair LAN</button>
            <button className="btn small ghost" onClick={disconnectTransport} disabled={!transportSnapshot || transportSnapshot.state === 'closed'}>Déconnecter</button>
            <button className="btn small" onClick={sendTransportCheckpoint} disabled={!transportPaired}>Envoyer un checkpoint signé de test</button>
          </div>
          <p className="small" aria-live="polite">
            {transportSnapshot
              ? `État réel : ${transportSnapshot.state} · ${transportSnapshot.url} · ${transportSnapshot.confidentiality === 'tls' ? 'TLS' : 'signé en clair'} · file ${transportSnapshot.queueSize} · en attente d’ack ${transportSnapshot.unackedSize} · checkpoints ${transportSnapshot.checkpointCount} · reconnexions ${transportSnapshot.reconnectAttempts}/${transportSnapshot.maxReconnectAttempts} · messages refusés ${transportSnapshot.rejectedCount}${transportSnapshot.lastPeerSeenAtMs ? ` · pair vu à ${new Date(transportSnapshot.lastPeerSeenAtMs).toLocaleTimeString('fr-FR')}` : ' · pair jamais vu'}${transportSnapshot.lastError ? ` · erreur : ${transportSnapshot.lastError}` : ''}`
              : 'État réel : aucun transport connecté (la simulation ci-dessous ne compte pas comme cluster).'}
          </p>
          {transportLog.map((line) => <p key={line} className="tiny muted">{line}</p>)}
          <h3 className="h3">CrewMesh Cluster — simulation PC + 2 à 3 Android</h3>
          <p className="small"><strong>Simulation :</strong> les nœuds ci-dessous sont fictifs, aucun appareil n'est détecté ni appairé. Code d’appairage exemple : <b>{meshPairingCode(project.id)}</b> · transport LAN/mDNS et arrière-plan Android à valider sur appareils réels.</p>
          <ul className="small">
            {meshNodes.map((node) => (
              <li key={node.id}><b>{node.label}</b> · {node.paired ? 'appairé (simulé)' : 'à appairer'} · {node.online ? 'en ligne (simulé)' : 'hors ligne'} · RAM {node.ramMb} Mo · libre {node.storageFreeGb} Go · batterie {node.batteryLevel === null ? 'secteur' : `${Math.round(node.batteryLevel * 100)} %`} · thermique {node.thermal}</li>
            ))}
          </ul>
          <ul className="small">
            {meshAssignments.map((assignment) => (
              <li key={assignment.taskId}>{assignment.taskId} → <b>{assignment.nodeId ?? 'aucun nœud'}</b> (score {assignment.score}) — {assignment.reasons.join(' ')}</li>
            ))}
            {meshPipeline.map((stage) => <li key={stage.stage}>Pipeline : {stage.stage} → {stage.nodeId ?? 'en attente'} · checkpoint · {stage.note}</li>)}
          </ul>
          <div className="row wrap">
            <button className="btn small" onClick={runMeshDemo}>Exécuter worker local CrewMesh</button>
            <button className="btn small ghost" onClick={() => void downloadJson('crewos-beatcrew-crewmesh-simulation.json', { simulation: true, note: 'Nœuds fictifs, aucun cluster réel détecté.', nodes: meshNodes, assignments: meshAssignments, pipeline: meshPipeline })}>Exporter plan cluster (simulation)</button>
          </div>
          {meshLog.map((line) => <p key={line} className="tiny muted">{line}</p>)}
          <h3 className="h3">THE Brain v3 — routage</h3>
          <p className="small">{brainRoute.explanationFr}</p>
          <p className="small muted">Fallbacks : {brainRoute.fallbackChain.join(' → ') || 'aucun'} · {brainRoute.effectsGuard}</p>
          <h3 className="h3">Audit de complétude, onboarding, offline, aide FR</h3>
          <p className="small">
            Complétude : {completenessSummary().implemente}/{completenessSummary().total} implémentés
            ({completenessSummary().percentImplemented} %), {completenessSummary().partiel} partiels à valider sur appareils/services réels.
            Matrice complète dans docs/COMPLETENESS_AUDIT.md.
          </p>
          <p className="small">{offlineReadiness({ localBrain: true, localDsp: true, projectsLocal: true, samplesLocal: library.length > 0, cloudConfigured: false, clusterOnline: false }).messageFr}</p>
          <p className="small muted">
            Onboarding : {onboarding.done.length}/{ONBOARDING_STEPS.length} étapes ·
            prochaine : {nextOnboardingStep(onboarding)?.label ?? 'terminé'} · autonomie {onboarding.autonomy}.
          </p>
          <div className="row wrap">
            {ONBOARDING_STEPS.map((step) => (
              <button key={step.id} className="btn small ghost" title={step.help} aria-pressed={onboarding.done.includes(step.id)}
                onClick={() => {
                  const done = onboarding.done.includes(step.id)
                    ? onboarding.done.filter((id) => id !== step.id)
                    : [...onboarding.done, step.id];
                  const next = { ...onboarding, done };
                  setOnboarding(next);
                  persistLocalJson('beatcrew.onboarding.v1', next, 'l’onboarding Studio OS');
                }}>
                {onboarding.done.includes(step.id) ? '✓ ' : ''}{step.label}
              </button>
            ))}
          </div>
          <ul className="small">
            {HELP_TOPICS_FR.map((topic) => <li key={topic.id}><b>{topic.title}</b> — {topic.body}</li>)}
          </ul>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-diagnostics.json', completenessDiagnostics({
              project: { id: project.id, bpm: project.bpm, trackCount: project.tracks.length },
              hardware, meshNodes, brainRoute: { route: brainRoute.route, score: brainRoute.score },
              apiKey: 'ne-doit-jamais-sortir',
            }))}>Diagnostics expurgés</button>
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-backup-manifest.json', backupManifest())}>Manifest backup/rollback</button>
          </div>
        </section>
      </div>

      <div className="grid2">
        <section className="card col" style={{ gap: 12 }} aria-label="Phase 6 plateforme">
          <h2 className="h3">Phase 6 · plateforme connectée</h2>
          <p className="small muted">LAN/deep links/temps réel : protocole et validation prêts, appairage et latence à valider sur Xiaomi + PC réels.</p>
          <div className="field">
            <label htmlFor="deep-link">Deep link BeatCrew</label>
            <input id="deep-link" value={deepLink} onChange={(e) => setDeepLink(e.target.value)} />
          </div>
          <div className="row wrap">
            <button className="btn small" onClick={() => {
              const parsed = parseBeatCrewDeepLink(deepLink);
              toast(parsed ? `Deep link valide : ${parsed.action}${parsed.label ? ` · ${parsed.label}` : ''}. Aucune action automatique.` : 'Deep link refusé.', parsed ? 'info' : 'error');
            }}>Valider le deep link</button>
            <button className="btn small ghost" onClick={() => void downloadJson(`${safeName(project.name)}-lan-envelope.json`, makeLanEnvelope({
              deviceId: 'beatcrew-local',
              pairingCode: pairingCodeFromSeed(project.id),
              sentAt: new Date().toISOString(),
              entity: 'project',
              entityId: project.id,
              updatedAt: new Date(project.updatedAt).toISOString(),
              payload: { title: project.name, bpm: project.bpm, genre: project.genre, trackCount: project.tracks.length },
            }))}>Enveloppe LAN appairée</button>
            <button className="btn small ghost" onClick={() => void downloadJson(`${safeName(project.name)}-daw-manifest.json`, dawPackManifest(project))}>Manifest DAW</button>
            <button className="btn small ghost" onClick={() => void saveFile(`${safeName(project.name)}.musicxml`, new TextEncoder().encode(projectToMusicXml(project)), 'application/vnd.recordare.musicxml+xml')}>MusicXML</button>
          </div>
          <div className="row wrap">
            <button className="btn small" onClick={() => void enableMidi().then((state) => toast(state.ok ? `MIDI prêt : ${state.inputs.join(', ') || 'aucun contrôleur'}` : state.reason ?? 'MIDI indisponible.', state.ok ? 'info' : 'error'))}>
              Activer Web MIDI / MIDI Learn
            </button>
            <span className="tiny muted">Notes, note-off et CC sont écoutés ; Android WebView peut ne pas exposer Web MIDI.</span>
          </div>
          {midiLog.map((line, i) => <p key={`${line}-${i}`} className="tiny muted" style={{ margin: 0 }}>{line}</p>)}
          <div className="field">
            <label htmlFor="voice-command">Assistant vocal / commande studio</label>
            <input id="voice-command" value={voiceText} onChange={(e) => setVoiceText(e.target.value)} placeholder="Ex. : lance la lecture, 142 bpm, refais le mix…" />
          </div>
          <button className="btn small ghost" onClick={() => {
            const parsed = parseVoiceCommand(voiceText);
            toast(parsed ? `${parsed.detail}${parsed.needsConfirmation ? ' · confirmation requise' : ''}` : 'Commande non reconnue.', parsed ? 'info' : 'error');
          }}>Interpréter la commande</button>
          <p className="small muted" style={{ margin: 0 }}>
            Automation : {DEFAULT_AUTOMATION_RULES.filter((r) => r.enabled).map((r) => r.label).join(' · ')}
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            Live : {live.ready ? 'prêt' : live.warnings.join(' ')} · Sync licensing : {sync.ready ? 'prêt' : `manque ${sync.missing.join(', ')}`} ({sync.score}/100).
          </p>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="Spotify et ressources gratuites" id="os-spotify">
          <h2 className="h3">Spotify TasteBridge + ressources gratuites</h2>
          <p className="small muted">
            Seed actuel : {SPOTIFY_TASTE_SEED.artists.join(', ')}. Métadonnées autorisées seulement ; aucun audio Spotify, aucune extraction de stems/patterns, aucune ingestion ML du contenu Spotify.
          </p>
          <div className="field">
            <label htmlFor="spotify-client">Client ID Spotify de ton app</label>
            <input id="spotify-client" value={settings.spotifyClientId} onChange={(e) => useStore.getState().setSettings({ spotifyClientId: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="spotify-redirect">Redirect URI Spotify</label>
            <input id="spotify-redirect" value={settings.spotifyRedirectUri} onChange={(e) => useStore.getState().setSettings({ spotifyRedirectUri: e.target.value })} placeholder="Vide = automatique (beatcrew://spotify-callback en app, URL de la page en web)" />
          </div>
          <button className="btn small" disabled={DEMO} title={DEMO ? 'Démo web : OAuth Spotify désactivé (aucun réseau)' : undefined} onClick={() => void spotifyAuth()}>Connecter Spotify en PKCE</button>
          <p className="tiny muted">Scopes minimaux : top titres + écoutes récentes seulement. Même flux que CrewOS TasteBridge : finalise le retour OAuth là-bas.{DEMO ? ' Démo web : connexion Spotify désactivée (aucun réseau).' : ''}</p>
          <div className="field">
            <label htmlFor="spotify-json">Importer des métadonnées Spotify JSON</label>
            <textarea id="spotify-json" value={spotifyText} onChange={(e) => setSpotifyText(e.target.value)} rows={4} placeholder='{"items":[{"track":{"id":"…","name":"…","artists":[{"name":"So La Lune"}]}}]}' />
          </div>
          <button className="btn small ghost" onClick={importSpotifyMetadata}>Construire le profil de goût</button>
          {spotifyProfile && <p className="small">Top artistes importés : {spotifyProfile.artists.map((a) => `${a.name} (${a.count})`).join(' · ')}</p>}
          <div>
            <h3 className="h3">Free Resource Hunter</h3>
            {FREE_RESOURCE_SOURCES.slice(0, 8).map((source) => {
              const decision = resourceDecision({ license: source.license, commercialRelease: true, attributionReady: true });
              return (
                <p key={source.id} className="small" style={{ margin: '4px 0' }}>
                  <b>{source.label}</b> · {source.kinds.join('/')} · {source.license} · {decision.allowed ? 'import possible après provenance' : 'quarantaine'}
                  <br /><span className="muted">{source.notes}</span>
                </p>
              );
            })}
          </div>
        </section>
      </div>

      <div className="grid2">
        <section className="card col" style={{ gap: 12 }} aria-label="Phase 7 signature et carrière">
          <h2 className="h3">Phase 7 · signature, originalité, carrière</h2>
          <p className="small"><b>{signature.label}</b><br />{signature.descriptors.join(' · ')}</p>
          <p className="small muted">À éviter : {signature.avoid.join(' · ')}</p>
          <p className="small"><b>Originality Guard local :</b> {originality.score}/100 — {originality.verdict} <span className="muted">Aide de vigilance, pas un jugement juridique.</span></p>
          <p className="small"><b>Carrière :</b> {career.stage}. {career.nextActions.join(' ')}</p>
          <p className="small"><b>AudienceLab :</b> score exemple {audience.score}/100 — {audience.advice}</p>
          <div className="row wrap">
            <button className="btn small" onClick={() => addBandmate('bass')}>Bandmate basse</button>
            <button className="btn small" onClick={() => addBandmate('chords')}>Bandmate accords</button>
            <button className="btn small" onClick={() => addBandmate('arp')}>Bandmate arpège</button>
            <button className="btn small ghost" onClick={() => void downloadJson(`${safeName(project.name)}-visual-spec.json`, visualSpec(project))}>VisualLab spec</button>
            <button className="btn small ghost" onClick={() => void downloadJson(`${safeName(project.name)}-legacy-vault.json`, legacyArchiveManifest(project, library.map((s) => s.id)))}>Legacy Vault</button>
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-controller-design.json', controllerDesign())}>Custom Controller</button>
            <button className="btn small ghost" onClick={() => void downloadJson(`${safeName(project.name)}-open-crew.json`, openCrewExport({ project }))}>Open Crew expurgé</button>
          </div>
          <p className="tiny muted">
            Xiaomi Control Surface, Distributed Render et temps réel utilisent les protocoles LAN/WebSocket validés ici ; latence et reprise doivent être mesurées sur tes appareils.
          </p>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-label="Confiance et améliorations globales">
          <h2 className="h3">Confiance, continuité, produit</h2>
          {privacyInventory().map((item) => (
            <p key={item.data} className="small" style={{ margin: 0 }}><b>{item.data}</b> — {item.where}. {item.leavesDevice}</p>
          ))}
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => void downloadJson('beatcrew-diagnostics-redacted.json', diagnosticsReport({ project, appVersion: APP_VERSION }))}>
              Diagnostics expurgés
            </button>
            <button className="btn small ghost" onClick={() => useStore.getState().setView('settings')}>Réglages IA / autonomie</button>
            <button className="btn small ghost" onClick={() => useStore.getState().setView('crewos')}>Inbox CrewOS phases 1-7</button>
          </div>
          <p className="small muted">
            Continuité Xiaomi ↔ PC : CrewLink, deep links, LAN appairé, snapshots et rollback. Hors ligne : moteurs locaux, RAG lexical, QC et exports restent disponibles.
            Accessibilité : navigation clavier, libellés, états annoncés et undo global 80 pas.
          </p>
          <p className="tiny muted">
            Goût local appris : {Object.keys(loadTaste().genres).length} style(s) avec feedback. Les votes ci-dessus alimentent agents, signature et distillation.
          </p>
        </section>
      </div>
    </div>
  );
}
