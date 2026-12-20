import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { KeySignature, Project } from '../core/types';
import { newProject } from '../core/project';
import type { PlayMode } from '../core/timeline';
import type { AgentEvent } from '../agents/types';
import { emptyUsage, type Usage } from '../agents/claude/models';
import { loadSettings, normalizeSettings, saveSettings, type Settings } from './settings';
import { onFreeProviderKeyErased, shouldClearAiGatewayKey } from '../integration/free-provider-key-events';
import { AUTO_CREW_IDLE, type AutoCrewState } from '../integration/auto-crew-state';
import { RADIO_OFF, type RadioState } from '../integration/radio-state';
import { errorFr } from '../core/util';

export type View = 'agents' | 'sequencer' | 'pianoroll' | 'pads' | 'sampler' | 'mixer' | 'song' | 'versions' | 'project' | 'crewos' | 'studio' | 'settings';

/** Brief prérempli depuis CrewOS (idée, note MindCrew, tâche AgentHub). */
export interface PendingBrief {
  prompt: string;
  genre?: string;
  mood?: string;
  bpm?: number;
  key?: KeySignature;
  /** Brief complet (templates) : énergie/complexité/structure/sampling déjà décidés. */
  energy?: number;
  complexity?: number;
  structure?: 'song' | 'loop';
  sampling?: 'auto' | 'on' | 'off';
  /** Blueprint musique du monde profond explicite (héros/templates accueil). */
  worldBlueprintId?: string;
  /** Sous-genre réglable (templates déclinés, héros rap…) + intensité. */
  subgenre?: string;
  subgenreIntensity?: number;
  /** Libre par défaut : aucun genre imposé, mélange des agents. */
  free?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

export interface AppState {
  project: Project;
  past: Project[];
  future: Project[];
  lastCoalesce: { key: string; time: number } | null;
  view: View;
  selectedTrackId: string | null;
  patternId: string;
  playMode: PlayMode;
  playing: boolean;
  /** pause réelle (contexte gelé) : playing reste vrai, paused distingue */
  paused: boolean;
  /** warm-up de lecture en cours (contexte/banques) : pas encore audible */
  starting: boolean;
  /** point de départ posé à l'arrêt par le scrub, -1 = aucun */
  cueStep: number;
  cueMode: PlayMode | null;
  page: number;
  log: AgentEvent[];
  busy: boolean;
  busyLabel: string;
  /** étape réelle en cours (journal des agents), '' hors travail */
  busyPhase: string;
  usage: Usage;
  settings: Settings;
  toasts: Toast[];
  sampleRev: number;
  recording: boolean;
  selectedSampleId: string | null;
  pendingBrief: PendingBrief | null;
  /** false tant que le dernier projet n'est pas restauré (fenêtre de boot). */
  sessionReady: boolean;
  /** Crew autonome à l'ouverture : état visible (bannière accueil/Agents). */
  autoCrew: AutoCrewState;
  /** Radio personnelle (point 5) : flux continu selon humeur. */
  radio: RadioState;

  setView(v: View): void;
  selectTrack(id: string | null): void;
  selectPattern(id: string): void;
  setPlayMode(m: PlayMode): void;
  setPage(p: number): void;
  setTransport(playing: boolean, paused: boolean, cueStep: number, cueMode: PlayMode | null, starting?: boolean): void;
  /** replaces the project; history: push the old one on the undo stack */
  replaceProject(p: Project, opts?: { history?: boolean }): void;
  update(recipe: (draft: Draft<Project>) => void, opts?: { coalesce?: string }): void;
  undo(): void;
  redo(): void;
  setSettings(patch: Partial<Settings>): void;
  pushLog(e: Omit<AgentEvent, 'id' | 'time'>): void;
  clearLog(): void;
  setBusy(busy: boolean, label?: string): void;
  setBusyPhase(phase: string): void;
  setUsage(u: Usage): void;
  toast(text: string, kind?: 'info' | 'error'): void;
  dismissToast(id: number): void;
  bumpSamples(): void;
  setRecording(r: boolean): void;
  selectSample(id: string | null): void;
  setPendingBrief(b: PendingBrief | null): void;
  setSessionReady(ready: boolean): void;
  setAutoCrew(state: AutoCrewState): void;
  setRadio(state: RadioState): void;
}

let logId = 0;
let toastId = 0;

export const useStore = create<AppState>()((set, get) => {
  const settings = loadSettings();
  const project = newProject();
  return {
    project,
    past: [],
    future: [],
    lastCoalesce: null,
    view: 'agents',
    selectedTrackId: project.tracks[0]?.id ?? null,
    patternId: project.patterns[0].id,
    playMode: 'pattern',
    playing: false,
    paused: false,
    starting: false,
    cueStep: -1,
    cueMode: null,
    page: 0,
    log: [],
    busy: false,
    busyLabel: '',
    busyPhase: '',
    usage: emptyUsage(),
    settings,
    toasts: [],
    sampleRev: 0,
    recording: false,
    selectedSampleId: null,
    pendingBrief: null,
    sessionReady: !settings.lastProjectId,
    autoCrew: settings.autoCrew ? AUTO_CREW_IDLE : { status: 'off', message: 'Crew autonome en pause : les agents attendent ta demande.' },
    radio: RADIO_OFF,

    setView: (view) => set({ view }),
    selectTrack: (selectedTrackId) => set({ selectedTrackId }),
    selectPattern: (patternId) => set({ patternId, page: 0 }),
    setPlayMode: (playMode) => set({ playMode }),
    setPage: (page) => set({ page }),
    setTransport: (playing, paused, cueStep, cueMode, starting = false) => set({ playing, paused, cueStep, cueMode, starting }),

    replaceProject: (p, opts) =>
      set((s) => {
        const patternId = p.patterns.some((x) => x.id === s.patternId) ? s.patternId : p.patterns[0]?.id ?? '';
        const selectedTrackId = p.tracks.some((t) => t.id === s.selectedTrackId) ? s.selectedTrackId : p.tracks[0]?.id ?? null;
        return {
          project: p,
          past: opts?.history === false ? s.past : [...s.past.slice(-79), s.project],
          future: opts?.history === false ? s.future : [],
          lastCoalesce: null,
          patternId,
          selectedTrackId,
        };
      }),

    update: (recipe, opts) =>
      set((s) => {
        const next = produce(s.project, recipe);
        if (next === s.project) return {};
        const now = Date.now();
        const coalesce = !!opts?.coalesce && s.lastCoalesce?.key === opts.coalesce && now - s.lastCoalesce.time < 1500;
        return {
          project: { ...next, updatedAt: now },
          past: coalesce ? s.past : [...s.past.slice(-79), s.project],
          future: [],
          lastCoalesce: opts?.coalesce ? { key: opts.coalesce, time: now } : null,
        };
      }),

    undo: () =>
      set((s) => {
        if (!s.past.length) return {};
        const prev = s.past[s.past.length - 1];
        return {
          project: prev,
          past: s.past.slice(0, -1),
          future: [s.project, ...s.future].slice(0, 80),
          lastCoalesce: null,
          patternId: prev.patterns.some((x) => x.id === s.patternId) ? s.patternId : prev.patterns[0].id,
        };
      }),

    redo: () =>
      set((s) => {
        if (!s.future.length) return {};
        const next = s.future[0];
        return {
          project: next,
          past: [...s.past, s.project],
          future: s.future.slice(1),
          lastCoalesce: null,
          patternId: next.patterns.some((x) => x.id === s.patternId) ? s.patternId : next.patterns[0].id,
        };
      }),

    setSettings: (patch) => {
      // validés comme à la relecture (audit R12) : l'état en mémoire ne
      // peut pas contenir ce que le stockage refuserait
      const settings = normalizeSettings({ ...get().settings, ...patch });
      saveSettings(settings);
      set({ settings });
    },

    pushLog: (e) => set((s) => ({ log: [...s.log.slice(-400), { ...e, id: ++logId, time: Date.now() }] })),
    clearLog: () => set({ log: [] }),
    // Nouvelle tâche = phase repartie de zéro ; fin de tâche = phase
    // effacée, jamais une étape fantôme affichée au repos (inf20).
    setBusy: (busy, label = '') => set({ busy, busyLabel: label, busyPhase: '' }),
    setBusyPhase: (busyPhase) => { if (get().busy) set({ busyPhase }); },
    setUsage: (usage) => set({ usage: { ...usage } }),
    toast: (text, kind = 'info') => {
      const id = ++toastId;
      // Erreurs dites en FR à la source unique : aucun toast ne montre
      // plus un « Failed to fetch… » brut du navigateur (lot fiab4).
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text: kind === 'error' ? errorFr(text) : text, kind }] }));
      // Erreur persistante jusqu'à fermeture (lot inf12) : 7 s ne
      // suffisaient pas à lire un message long, l'échec devenait muet.
      // Le bouton fermer (40 px) est toujours là ; max 4 toasts gardés.
      if (kind !== 'error') setTimeout(() => get().dismissToast(id), 3500);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    bumpSamples: () => set((s) => ({ sampleRev: s.sampleRev + 1 })),
    setRecording: (recording) => set({ recording }),
    selectSample: (selectedSampleId) => set({ selectedSampleId }),
    setPendingBrief: (pendingBrief) => set({ pendingBrief }),
    setSessionReady: (sessionReady) => set({ sessionReady }),
    setAutoCrew: (autoCrew) => set({ autoCrew }),
    setRadio: (radio) => set({ radio }),
  };
});

/**
 * Toast hors composant, source unique (lot inf12, factorisation) :
 * remplace les copies `useStore.getState().toast(...)` et le helper
 * local de SettingsView. Même comportement, erreurs en FR comprises.
 */
export const toast = (text: string, kind?: 'info' | 'error'): void =>
  useStore.getState().toast(text, kind);

export function currentPattern(s: AppState) {
  return s.project.patterns.find((p) => p.id === s.patternId) ?? s.project.patterns[0];
}

// Invalidation croisée (vague 5A) : effacer une clé free-provider
// (Réglages ou CrewOS) efface aussi le repli « clé AI Gateway » du même
// fournisseur, sinon makeResolveKeyRef la ressuscite. setSettings
// purge en plus la copie coffre de cette clé (saveSettings).
onFreeProviderKeyErased((event) => {
  // Purge coffre seule (décochage consentement basic) : la clé AI
  // Gateway reste en session, comme promis — ne pas la vider.
  if (event.scope === 'vault-only') return;
  const { settings, setSettings } = useStore.getState();
  if (settings.aiApiKey && shouldClearAiGatewayKey(event.providerId, settings.aiProvider, settings.aiBaseUrl)) {
    setSettings({ aiApiKey: '', aiClearKeyConsent: false });
  }
});
