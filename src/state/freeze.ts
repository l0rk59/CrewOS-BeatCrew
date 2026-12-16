// Gel / bounce réversible d'une piste : rendu hors ligne de la piste
// seule (routage et effets de piste inclus, master neutre), figé comme
// sample ; la piste joue le gel à la place des notes/clips. Dégeler
// restaure l'original intact — rien n'est détruit.
import { songSteps } from '../core/project';
import { renderProject } from '../audio/engine/render';
import { samples } from '../audio/samples';
import { useStore } from './store';

export async function freezeTrack(trackId: string): Promise<string> {
  const st = useStore.getState();
  const track = st.project.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error('Piste introuvable pour le gel.');
  if (track.frozen) return track.frozen.sampleId;
  const lenSteps = Math.max(16, songSteps(st.project));
  const audio = await renderProject(st.project, {
    mode: 'song', tracks: new Set([trackId]), neutralMaster: true, tail: 0.05,
  });
  const meta = samples.add(audio, { name: `${track.name} (gel)`, source: 'render' });
  useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === trackId);
    if (t) t.frozen = { sampleId: meta.id, startStep: 0, lenSteps, at: Date.now() };
  });
  return meta.id;
}

export function unfreezeTrack(trackId: string): void {
  useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === trackId);
    if (t) delete t.frozen;
  });
}
