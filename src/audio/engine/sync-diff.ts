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
  fx: { settings: FxReturns; bpm: number; reverbUsed: boolean; delayUsed: boolean } | null;
}

export interface SyncPlan {
  /** pistes dont le strip doit recevoir `apply` */
  applyTracks: Set<string>;
  applyMaster: boolean;
  applyFx: boolean;
  /** une piste entendue envoie dans la reverb (décide de son impulsion) */
  reverbUsed: boolean;
  /** une piste entendue envoie dans le delay (inf21 : retour débranché hors ligne sinon) */
  delayUsed: boolean;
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
  let delayUsed = false;
  // inf21 : un plugin reverb/delay non bypassé pilote l'envoi du strip
  // (mix automatisable) même si le mixer est à 0 — le retour doit vivre.
  const sendUsed = (mixer: ChannelSettings, plugins: InternalPluginInstance[] | undefined, id: string, level: number) =>
    !mixer.fxBypass && (level > 0.001 || (plugins ?? []).some((inst) => !inst.bypass && inst.pluginId === id));
  for (const track of project.tracks) {
    const audible = heard.has(track.id);
    if (options.onlyAudible && !audible) {
      const kept = previous?.strips.get(track.id);
      if (kept) strips.set(track.id, kept);
      continue;
    }
    if (audible && sendUsed(track.mixer, track.plugins, 'reverb', track.mixer.reverb)) reverbUsed = true;
    if (audible && sendUsed(track.mixer, track.plugins, 'delay', track.mixer.delay)) delayUsed = true;
    const applied = previous?.strips.get(track.id);
    if (options.immediate || !applied || applied.mixer !== track.mixer || applied.audible !== audible || applied.plugins !== track.plugins) {
      applyTracks.add(track.id);
    }
    strips.set(track.id, { mixer: track.mixer, audible, plugins: track.plugins });
  }
  for (const bus of project.buses ?? []) {
    // inf22 : en rendu hors ligne, un bus non alimenté dans la
    // fenêtre (absent de `heard`, voir renderAudibleSet) ne
    // maintient plus les retours partagés en vie. En live
    // (onlyAudible absent), tous les bus comptent comme avant.
    if (options.onlyAudible && !heard.has(bus.id)) continue;
    if (sendUsed(bus.mixer, bus.plugins, 'reverb', bus.mixer.reverb)) reverbUsed = true;
    if (sendUsed(bus.mixer, bus.plugins, 'delay', bus.mixer.delay)) delayUsed = true;
  }
  const neutral = !!options.neutralMaster;
  const applyMaster =
    !!options.immediate || !previous?.master || previous.master.settings !== project.master || previous.master.neutral !== neutral || previous.master.plugins !== project.masterPlugins;
  const applyFx =
    !!options.immediate ||
    !previous?.fx ||
    previous.fx.settings !== project.fx ||
    previous.fx.bpm !== project.bpm ||
    previous.fx.reverbUsed !== reverbUsed ||
    previous.fx.delayUsed !== delayUsed;
  return {
    applyTracks,
    applyMaster,
    applyFx,
    reverbUsed,
    delayUsed,
    snapshot: {
      strips,
      master: { settings: project.master, neutral, plugins: project.masterPlugins },
      fx: { settings: project.fx, bpm: project.bpm, reverbUsed, delayUsed },
    },
  };
}
