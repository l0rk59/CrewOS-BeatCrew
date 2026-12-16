import { useState } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { DESTINATIONS, PRIMARY_MOBILE, type Surface } from './navigation';

/**
 * Chrome mobile chargé en chunk paresseux (budget entrée) : transport
 * mini, menu ⋯ et panneau « Plus ». La bottom nav elle-même reste dans
 * la coquille pour être visible dès le premier rendu.
 */
const PLUS_SUBTITLES: Record<string, string> = {
  bibliotheque: 'Samples, voix et plugins internes',
  idees: 'Capturer et faire mûrir tes idées',
  release: 'Sorties, boutique et droits',
  spotify: 'Goûts, ressources gratuites et genres',
  runtime: 'Modèles locaux, cluster et cloud consenti',
  reglages: 'Audio, sauvegarde et diagnostics',
};

export interface A11yPrefs { large?: boolean; motion?: boolean; contrast?: boolean }

/**
 * Transport mini mobile, toujours visible au-dessus de la bottom nav :
 * lecture/stop, projet, BPM éditable, Pattern/Morceau. Le moteur audio
 * (../ui/Transport) n'est importé qu'au premier appui.
 */
export function MiniTransport() {
  const playing = useBeatCrewStore((s) => s.playing);
  const playMode = useBeatCrewStore((s) => s.playMode);
  const name = useBeatCrewStore((s) => s.project.name);
  const bpm = useBeatCrewStore((s) => s.project.bpm);
  const [bpmText, setBpmText] = useState(String(bpm));
  const [prevBpm, setPrevBpm] = useState(bpm);
  if (bpm !== prevBpm) { setPrevBpm(bpm); setBpmText(String(bpm)); }
  const commitBpm = () => {
    const v = parseFloat(bpmText.replace(',', '.'));
    if (!Number.isFinite(v)) { setBpmText(String(bpm)); return; }
    const b = Math.max(40, Math.min(240, Math.round(v * 10) / 10));
    useBeatCrewStore.getState().update((p) => { p.bpm = b; }, { coalesce: 'bpm' });
    setBpmText(String(b));
  };
  return (
    <div className="unified-transport-mini" role="region" aria-label="Transport">
      <button type="button" className={`unified-play${playing ? ' on' : ''}`}
        aria-label={playing ? 'Stop' : 'Lecture'}
        onPointerDown={() => { void import('../ui/Transport'); }}
        onClick={() => { void import('../ui/Transport').then((m) => m.togglePlay()); }}>
        <span aria-hidden="true">{playing ? '■' : '▶'}</span>
      </button>
      <span className="unified-transport-title" title={name}>{name}</span>
      <span className="unified-transport-bpm">
        <input value={bpmText} inputMode="decimal" aria-label="BPM"
          onChange={(e) => setBpmText(e.target.value)} onBlur={commitBpm}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span aria-hidden="true">BPM</span>
      </span>
      <span className="unified-transport-seg" role="group" aria-label="Mode de lecture">
        <button type="button" className={playMode === 'pattern' ? 'on' : ''} aria-pressed={playMode === 'pattern'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('pattern')); }}>Pattern</button>
        <button type="button" className={playMode === 'song' ? 'on' : ''} aria-pressed={playMode === 'song'}
          onClick={() => { void import('../ui/Transport').then((m) => m.switchPlayMode('song')); }}>Morceau</button>
      </span>
    </div>
  );
}

export function MenuPanel({ captureOpen, onCapture, a11y, onA11y, showHelp, onHelp }: {
  captureOpen: boolean;
  onCapture: () => void;
  a11y: A11yPrefs;
  onA11y: (next: A11yPrefs) => void;
  showHelp: boolean;
  onHelp: () => void;
}) {
  return (
    <div className="unified-menu-panel" role="region" aria-label="Menu">
      <button type="button" aria-expanded={captureOpen} onClick={onCapture}>+ Idée express</button>
      <fieldset className="unified-menu-a11y">
        <legend>Accessibilité</legend>
        <label><input type="checkbox" checked={Boolean(a11y.large)}
          onChange={(e) => onA11y({ ...a11y, large: e.target.checked })} /> Texte agrandi</label>
        <label><input type="checkbox" checked={Boolean(a11y.motion)}
          onChange={(e) => onA11y({ ...a11y, motion: e.target.checked })} /> Réduire animations</label>
        <label><input type="checkbox" checked={Boolean(a11y.contrast)}
          onChange={(e) => onA11y({ ...a11y, contrast: e.target.checked })} /> Contraste renforcé</label>
      </fieldset>
      <button type="button" aria-expanded={showHelp} onClick={onHelp}>Aide</button>
      <p className="unified-menu-local">Local-first : fonctionne hors ligne, cloud seulement en renfort consenti.</p>
    </div>
  );
}

export function PlusPanel({ destId, sessionReady, onGo }: {
  destId: string;
  sessionReady: boolean;
  onGo: (surface: Surface, destId: string) => void;
}) {
  return (
    <div className="unified-plus-panel" role="region" aria-label="Plus de sections">
      <div className="unified-plus-grid">
        {DESTINATIONS.filter((d) => !PRIMARY_MOBILE.some((p) => p.id === d.id)).map((d) => (
          <button key={d.id} type="button" className={d.id === destId ? 'on' : ''}
            aria-current={d.id === destId ? 'page' : undefined}
            disabled={!sessionReady && d.surfaces[0]!.surface.kind === 'beatcrew'}
            onClick={() => onGo(d.surfaces[0]!.surface, d.id)}>
            <span aria-hidden="true">{d.icon}</span>
            <span className="unified-plus-label">{d.label}</span>
            <small>{PLUS_SUBTITLES[d.id] ?? ''}</small>
          </button>
        ))}
        <button type="button" disabled={!sessionReady}
          onClick={() => onGo({ kind: 'beatcrew', view: 'project' }, 'accueil')}>
          <span aria-hidden="true">▣</span>
          <span className="unified-plus-label">Projet / Export</span>
          <small>Exporter WAV/MIDI, importer, sauvegarder</small>
        </button>
        <button type="button" disabled={!sessionReady}
          onClick={() => onGo({ kind: 'beatcrew', view: 'crewos' }, 'accueil')}>
          <span aria-hidden="true">⇄</span>
          <span className="unified-plus-label">Pont CrewOS</span>
          <small>Vue pont BeatCrew ↔ CrewOS</small>
        </button>
      </div>
    </div>
  );
}
