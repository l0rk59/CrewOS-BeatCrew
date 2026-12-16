import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/styles.css';
import { UnifiedApp } from './unified/UnifiedApp';
import { boot } from './state/session';
import { useStore } from './state/store';
import { engine } from './audio/engine/engine';
import { renderProject } from './audio/engine/render';
import { samples } from './audio/samples';
import { generateBeat, askCrew } from './state/session';
import { detectKey, estimateBpm, measureLoudness } from './audio/dsp/analysis';
import { detectWatermark, embedWatermark } from './audio/dsp/watermark';
import { encodeMp3 } from './audio/mp3';
import { BASS_PRESETS, SYNTH_PRESETS } from './core/presets';
import { makeBassTrack, makeSynthTrack, newProject } from './core/project';

// Browsers and the Android WebView only let audio start inside a user
// gesture: the first touch anywhere creates and resumes the audio context,
// so playback started later (after the agents finish) is heard.
const unlock = () => {
  void engine.ensure().then((ctx) => {
    if (ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  });
};
window.addEventListener('pointerdown', unlock, true);
window.addEventListener('keydown', unlock, true);

// Poignée de débogage pour les contrôles automatisés (e2e/) et la console,
// UNIQUEMENT en développement ou dans un build e2e explicite
// (VITE_BEATCREW_E2E=1, posé par le CI avant les contrôles navigateur).
// Elle donne accès au store, au moteur et à askCrew (donc à la clé API) :
// elle ne doit jamais partir dans un build de production (audit S2), ce que
// le CI vérifie par grep sur le dist de production.
if (import.meta.env.DEV || import.meta.env.VITE_BEATCREW_E2E === '1') {
  (window as unknown as Record<string, unknown>).__beatcrew = {
    useStore,
    engine,
    renderProject,
    samples,
    generateBeat,
    askCrew,
    analysis: { detectKey, estimateBpm, measureLoudness },
    watermark: { embedWatermark, detectWatermark },
    encodeMp3,
    sounds: { SYNTH_PRESETS, BASS_PRESETS, makeSynthTrack, makeBassTrack, newProject },
  };
}

void boot().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <UnifiedApp />
    </StrictMode>,
  );
});
