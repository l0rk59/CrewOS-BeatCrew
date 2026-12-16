import { Suspense, lazy, useMemo, useState } from 'react';
import { App as BeatCrewApp } from '../ui/App';
import { useStore as useBeatCrewStore } from '../state/store';
import { StoreProvider, useStore as useCrewStore } from '../crewos/core/store';
import { AiProvider } from '../crewos/core/aiStore';
import { DESTINATIONS, unifiedSearch, type Surface } from './bridge';
import { VoiceSampleLab } from './VoiceSampleLab';
import '../crewos/styles.css';
import './unified.css';

const CrewOSApp = lazy(() => import('../crewos/App'));

function Shell() {
  const [destId, setDestId] = useState('accueil');
  const [surface, setSurface] = useState<Surface>(DESTINATIONS[0]!.surfaces[0]!.surface);
  const [query, setQuery] = useState('');
  const crew = useCrewStore();
  const project = useBeatCrewStore((s) => s.project);
  const setBeatView = useBeatCrewStore((s) => s.setView);
  const dest = DESTINATIONS.find((d) => d.id === destId) ?? DESTINATIONS[0]!;
  const hits = useMemo(() => unifiedSearch(query, crew.state, project), [query, crew.state, project]);

  const go = (next: Surface, nextDest?: string) => {
    if (nextDest) setDestId(nextDest);
    setSurface(next);
    if (next.kind === 'beatcrew') setBeatView(next.view);
    else if (next.kind === 'crewos') crew.navigate(next.app);
    setQuery('');
  };

  return (
    <div className="unified-shell">
      <a className="unified-skip" href="#unified-main">Aller au contenu</a>
      <header className="unified-top">
        <div className="unified-brand" aria-label="CrewOS BeatCrew, application fusionnée">
          <span aria-hidden="true">🎛️</span>
          <strong>CrewOS BeatCrew</strong>
          <span>une seule app · studio + cerveau</span>
        </div>
        <div className="unified-search">
          <label className="unified-sr" htmlFor="unified-search">Recherche globale</label>
          <input id="unified-search" type="search" placeholder="Rechercher sample, idée, piste, module… (Ctrl+K)"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {hits.length > 0 && (
            <ul className="unified-hits" aria-label="Résultats de recherche">
              {hits.map((h, i) => (
                <li key={`${h.label}-${i}`}>
                  <button type="button" onClick={() => go(h.surface)}>{h.label}<small>{h.detail}</small></button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <span className="unified-offline" title="Local-first : fonctionne hors ligne, cloud seulement en renfort consenti">Local-first</span>
      </header>

      <nav className="unified-nav" aria-label="Navigation unifiée CrewOS BeatCrew">
        {DESTINATIONS.map((d) => (
          <button key={d.id} type="button" className={d.id === destId ? 'on' : ''}
            aria-current={d.id === destId ? 'page' : undefined}
            onClick={() => go(d.surfaces[0]!.surface, d.id)}>
            <span aria-hidden="true">{d.icon}</span>{d.label}
          </button>
        ))}
      </nav>

      <nav className="unified-subnav" aria-label={dest.label}>
        {dest.surfaces.map((s) => {
          const active = JSON.stringify(s.surface) === JSON.stringify(surface);
          return (
            <button key={s.label} type="button" className={active ? 'on' : ''}
              aria-current={active ? 'page' : undefined} onClick={() => go(s.surface, dest.id)}>
              {s.label}
            </button>
          );
        })}
      </nav>

      <main id="unified-main" className="unified-main" tabIndex={-1}>
        {surface.kind === 'unified'
          ? <VoiceSampleLab />
          : surface.kind === 'beatcrew'
          ? <BeatCrewApp embedded />
          : (
            <div className="crewos-scope">
              <Suspense fallback={<p role="status">Chargement du module…</p>}>
                <CrewOSApp embeddedRoute={surface.app} hideSidebar />
              </Suspense>
            </div>
          )}
      </main>
    </div>
  );
}

export function UnifiedApp() {
  return (
    <StoreProvider>
      <AiProvider>
        <Shell />
      </AiProvider>
    </StoreProvider>
  );
}
