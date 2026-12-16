// État non attaché des plugins internes + routage MIDI CC (P2 cœur) :
// avant, l'état d'édition était clé par pluginId seul — régler le reverb
// sur la piste A puis passer à la piste B montrait (et attachait) les
// réglages de A. Et un CC ne pilotait que l'instance sélectionnée à
// l'écran, pas les instances attachées des autres pistes/master.

import type { Project } from '../core/types';
import { midiLearnValue, type PluginInstance } from '../audio/plugins/internalSuite';

/** Clé d'état d'édition : plugin + piste cible ('master' pour le bus). */
export function pluginStateKey(trackId: string | null | undefined, pluginId: string): string {
  return `${trackId ?? 'master'}:${pluginId}`;
}

export interface MidiCcResult {
  project: Project;
  /** Instances attachées pilotées (pistes + master). */
  driven: Array<{ trackId: string | null; pluginId: string }>;
}

/**
 * Applique un CC à TOUTES les instances attachées qui l'ont appris
 * (toutes pistes + master), pas seulement celle sélectionnée dans l'UI.
 * Renvoie null si aucune instance attachée n'écoute ce CC.
 */
export function applyMidiCcToAttached(project: Project, cc: number, value127: number): MidiCcResult | null {
  const driven: MidiCcResult['driven'] = [];
  const mapList = (list: PluginInstance[] | undefined, trackId: string | null) =>
    list?.map((inst) => {
      if (!Object.values(inst.midiLearn).includes(cc)) return inst;
      driven.push({ trackId, pluginId: inst.pluginId });
      return midiLearnValue(inst, cc, value127);
    });
  const tracks = project.tracks.map((track) => {
    const plugins = mapList(track.plugins, track.id);
    return plugins === track.plugins ? track : { ...track, plugins };
  });
  const masterPlugins = mapList(project.masterPlugins, null);
  if (!driven.length) return null;
  return {
    project: { ...project, tracks, ...(masterPlugins ? { masterPlugins } : {}) },
    driven,
  };
}
