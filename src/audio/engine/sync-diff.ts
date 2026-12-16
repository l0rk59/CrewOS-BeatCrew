// Diff de synchronisation du graphe de mixage (audit P5) : à chaque édition,
// `MixGraph.sync` réappliquait une vingtaine de paramètres par piste
// (cancelScheduledValues + setTargetAtTime), même inchangés — pendant un drag
// de slider, c'est le chemin chaud de l'interface.
//
// Le projet est traité comme immuable par tout le code qui l'écrit : le store
// passe par Immer (un objet mixer modifié est un nouvel objet), les outils
// Claude construisent un nouveau mixer, les agents produisent un nouveau
// projet. On peut donc décider par référence : si l'objet `mixer` d'une piste
// et son audibilité (mute/solo, qui dépend des autres pistes) sont ceux déjà
// appliqués au strip, réappliquer ne changerait rien. Même raisonnement pour
// le master (référence + mode neutre des stems) et les retours d'effets
// (référence + BPM, dont dépend le temps de delay, + reverb réellement
// utilisée, qui décide du chargement de l'impulsion).
//
// Garde-fou : une synchronisation `immediate` (démarrage de lecture,
// création du contexte, rendu hors ligne) réapplique toujours tout. Si un
// futur code mutait un mixer en place, le prochain Play resynchroniserait le
// graphe en entier ; seule l'édition en cours de lecture pourrait attendre.

import type { ChannelSettings, FxReturns, InternalPluginInstance, MasterSettings, Project } from '../../core/types';

export interface AppliedStrip {
  mixer: ChannelSettings;
  audible: boolean;
  plugins?: InternalPluginInstance[];
}

/** Ce que le graphe a déjà appliqué, pour comparer à la prochaine sync. */
export interface SyncSnapshot {
  strips: Map<string, AppliedStrip>;
  master: { settings: MasterSettings; neutral: boolean; plugins?: InternalPluginInstance[] } | null;
  fx: { settings: FxReturns; bpm: number; reverbUsed: boolean } | null;
}

export interface SyncPlan {
  /** pistes dont le strip doit recevoir `apply` */
  applyTracks: Set<string>;
  applyMaster: boolean;
  applyFx: boolean;
  /** une piste entendue envoie dans la reverb (décide de son impulsion) */
  reverbUsed: boolean;
  /** instantané à conserver pour la prochaine comparaison */
  snapshot: SyncSnapshot;
}

export interface SyncOptions {
  immediate?: boolean;
  neutralMaster?: boolean;
  /** rendu hors ligne : les strips des pistes silencieuses ne sont pas créés */
  onlyAudible?: boolean;
}

/**
 * Calcule ce qu'une synchronisation doit réellement réappliquer.
 * `heard` est l'ensemble des pistes audibles (mute/solo, ou le sous-ensemble
 * des stems) ; les pistes hors projet sont oubliées de l'instantané, donc
 * une piste supprimée puis rajoutée est réappliquée sur son nouveau strip.
 * Une piste écartée par `onlyAudible` garde son ancien instantané : si son
 * mixer change pendant ce temps, la prochaine sync complète le verra.
 */
export function planSync(previous: SyncSnapshot | null, project: Project, heard: Set<string>, options: SyncOptions = {}): SyncPlan {
  const applyTracks = new Set<string>();
  const strips = new Map<string, AppliedStrip>();
  let reverbUsed = false;
  for (const track of project.tracks) {
    const audible = heard.has(track.id);
    if (options.onlyAudible && !audible) {
      const kept = previous?.strips.get(track.id);
      if (kept) strips.set(track.id, kept);
      continue;
    }
    if (audible && track.mixer.reverb > 0.001) reverbUsed = true;
    const applied = previous?.strips.get(track.id);
    if (options.immediate || !applied || applied.mixer !== track.mixer || applied.audible !== audible || applied.plugins !== track.plugins) {
      applyTracks.add(track.id);
    }
    strips.set(track.id, { mixer: track.mixer, audible, plugins: track.plugins });
  }
  const neutral = !!options.neutralMaster;
  const applyMaster =
    !!options.immediate || !previous?.master || previous.master.settings !== project.master || previous.master.neutral !== neutral || previous.master.plugins !== project.masterPlugins;
  const applyFx =
    !!options.immediate ||
    !previous?.fx ||
    previous.fx.settings !== project.fx ||
    previous.fx.bpm !== project.bpm ||
    previous.fx.reverbUsed !== reverbUsed;
  return {
    applyTracks,
    applyMaster,
    applyFx,
    reverbUsed,
    snapshot: {
      strips,
      master: { settings: project.master, neutral, plugins: project.masterPlugins },
      fx: { settings: project.fx, bpm: project.bpm, reverbUsed },
    },
  };
}
