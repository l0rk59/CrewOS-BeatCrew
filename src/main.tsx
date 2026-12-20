import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/styles.css';
import { UnifiedApp } from './unified/UnifiedApp';

// Démarrage léger (Xiaomi / PC faible) : le shell unifié s'affiche tout de
// suite, le moteur audio + la session BeatCrew arrivent en chunk paresseux.
// Les navigateurs/WebView n'autorisent l'audio que dans un geste utilisateur :
// le premier toucher charge et déverrouille le moteur.
let enginePromise: Promise<typeof import('./audio/engine/engine')> | null = null;
const unlock = () => {
  enginePromise ??= import('./audio/engine/engine');
  // HearingGuard (point 7) : dose mesurée pendant la lecture, zéro geste.
  void import('./audio/hearing-runtime').then((m) => m.startHearingGuard(enginePromise!)).catch(() => {});
  void enginePromise.then(({ engine }) => engine.ensure()).then((ctx) => {
    if (ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  }).catch(() => { /* l'audio réessaiera au prochain geste */ });
};
window.addEventListener('pointerdown', unlock, true);
window.addEventListener('keydown', unlock, true);

// Poignée de débogage e2e/dev uniquement, chargée dynamiquement pour ne
// jamais alourdir ni exposer le build de production (audit S2).
if (import.meta.env.DEV || import.meta.env.VITE_BEATCREW_E2E === '1') {
  void (async () => {
    const [{ useStore }, { engine }, { renderProject }, { samples }, session, analysis, watermark, { encodeMp3 }, presets, project, autoState] =
      await Promise.all([
        import('./state/store'), import('./audio/engine/engine'), import('./audio/engine/render'),
        import('./audio/samples'), import('./state/session'), import('./audio/dsp/analysis'),
        import('./audio/dsp/watermark'), import('./audio/mp3'), import('./core/presets'), import('./core/project'),
        // inf23 a11y : simuler les phases de la bannière téléchargement
        // au harnais (running/waiting/error jamais mesurées : aucun
        // pack ne se télécharge en CI). E2E/dev seulement, comme le reste.
        import('./packs/auto-state'),
      ]);
    (window as unknown as Record<string, unknown>).__beatcrew = {
      useStore, engine, renderProject, samples,
      setAutoDownloadState: autoState.setAutoDownloadState,
      generateBeat: session.generateBeat, askCrew: session.askCrew,
      analysis: { detectKey: analysis.detectKey, estimateBpm: analysis.estimateBpm, measureLoudness: analysis.measureLoudness },
      watermark: { embedWatermark: watermark.embedWatermark, detectWatermark: watermark.detectWatermark },
      encodeMp3,
      sounds: {
        SYNTH_PRESETS: presets.SYNTH_PRESETS, BASS_PRESETS: presets.BASS_PRESETS,
        makeSynthTrack: project.makeSynthTrack, makeBassTrack: project.makeBassTrack, newProject: project.newProject,
      },
    };
  })();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UnifiedApp />
  </StrictMode>,
);

// Boot session (projet, coffre de clés, autosave) après le premier rendu.
void import('./state/session').then(({ boot }) => boot()).catch(async (e) => {
  console.warn('Démarrage session BeatCrew différé :', e);
  // Jamais de restauration éternelle muette (audit inf13) : si le
  // chunk session ou boot() échoue avant setSessionReady, les
  // surfaces Studio restaient désactivées pour toujours avec
  // « Restauration… » et aucun message. On débloque et on le dit.
  try {
    const { useStore } = await import('./state/store');
    useStore.getState().setSessionReady(true);
    useStore.getState().toast(
      'La restauration de ta session a échoué : l’app reste utilisable, tes projets locaux ne sont pas effacés (Écouter → Projet et exports). Réessaie en rouvrant l’app.',
      'error',
    );
  } catch { /* store illisible aussi : rien de plus à afficher ici */ }
});
