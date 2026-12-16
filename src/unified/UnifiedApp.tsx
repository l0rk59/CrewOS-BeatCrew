import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { StoreProvider, useStore as useCrewStore } from '../crewos/core/store';
import { AiProvider } from '../crewos/core/aiStore';
import { DESTINATIONS, unifiedSearch, type Surface } from './navigation';
import { HeroVisualizer } from './HeroVisualizer';
import '../crewos/styles.css';
import './unified.css';

// Surfaces lourdes chargées à la demande : l'accueil reste léger sur
// Xiaomi et PC faible. Le studio, CrewOS et le Voice Lab arrivent en
// chunks séparés, mis en cache par la WebView/Electron après 1er usage.
const BeatCrewApp = lazy(() => import('../ui/App').then((m) => ({ default: m.App })));
const CrewOSApp = lazy(() => import('../crewos/App'));
const VoiceSampleLab = lazy(() => import('./VoiceSampleLab').then((m) => ({ default: m.VoiceSampleLab })));
const InternalPlugins = lazy(() => import('./InternalPlugins').then((m) => ({ default: m.InternalPlugins })));

const ONBOARDING_KEY = 'crewos-beatcrew-onboarding-v1';

class SurfaceBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : 'Erreur inconnue' };
  }
  render() {
    if (this.state.error) {
      return (
        <section className="unified-state" role="alert">
          <h2>Ce module n’a pas pu s’ouvrir</h2>
          <p>{this.state.error}</p>
          <p>Tes projets locaux ne sont pas effacés. Recharge le module ou reviens à l’accueil.</p>
          <button type="button" onClick={() => this.setState({ error: null })}>Réessayer</button>
        </section>
      );
    }
    return this.props.children;
  }
}

function Loading({ label }: { label: string }) {
  return <p className="unified-state" role="status" aria-live="polite">Chargement de {label}…</p>;
}

function Shell() {
  const [destId, setDestId] = useState('accueil');
  const [surface, setSurface] = useState<Surface>(DESTINATIONS[0]!.surfaces[0]!.surface);
  const [query, setQuery] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const [onboarded, setOnboarded] = useState(() => {
    try { return localStorage.getItem(ONBOARDING_KEY) === 'done'; } catch { return true; }
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const goRef = useRef<(s: Surface, d?: string) => void>(() => {});
  const crew = useCrewStore();
  const project = useBeatCrewStore((s) => s.project);
  const sessionReady = useBeatCrewStore((s) => s.sessionReady);
  const setBeatView = useBeatCrewStore((s) => s.setView);
  const setPendingBrief = useBeatCrewStore((s) => s.setPendingBrief);
  const dest = DESTINATIONS.find((d) => d.id === destId) ?? DESTINATIONS[0]!;
  const hits = useMemo(() => unifiedSearch(query, crew.state, project), [query, crew.state, project]);
  const searching = query.trim().length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === 'Escape') { setQuery(''); setShowHelp(false); }
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const d = DESTINATIONS[Number(e.key) - 1];
        if (d) { e.preventDefault(); goRef.current(d.surfaces[0]!.surface, d.id); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (next: Surface, nextDest?: string) => {
    if (!sessionReady && next.kind === 'beatcrew') return; // restauration du dernier projet en cours
    if (nextDest) setDestId(nextDest);
    else {
      const owner = DESTINATIONS.find((d) => d.surfaces.some((s) => JSON.stringify(s.surface) === JSON.stringify(next)));
      if (owner) setDestId(owner.id);
    }
    setSurface(next);
    if (next.kind === 'beatcrew') setBeatView(next.view);
    else if (next.kind === 'crewos') crew.navigate(next.app);
    setQuery('');
    document.getElementById('unified-main')?.focus({ preventScroll: true });
  };

  useEffect(() => { goRef.current = go; });
  const dismissOnboarding = () => {
    setOnboarded(true);
    try { localStorage.setItem(ONBOARDING_KEY, 'done'); } catch { /* stockage indisponible */ }
  };

  return (
    <div className="unified-shell">
      <a className="unified-skip" href="#unified-main">Aller au contenu</a>
      <div className="unified-top" role="region" aria-label="Barre CrewOS BeatCrew">
        <div className="unified-brand">
          <span aria-hidden="true">🎛️</span>
          <strong>CrewOS BeatCrew</strong>
          <span>une seule app · studio + cerveau</span>
        </div>
        <div className="unified-search">
          <label className="unified-sr" htmlFor="unified-search">Recherche globale</label>
          <input ref={searchRef} id="unified-search" type="search" autoComplete="off"
            aria-controls={query ? "unified-search-results" : undefined}
            placeholder="Rechercher sample, idée, piste, module… (Ctrl+K)"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {searching && (
            <div id="unified-search-results" className="unified-hits-wrap">
              {hits.length > 0 ? (
                <ul className="unified-hits" aria-label="Résultats de recherche">
                  {hits.map((h, i) => (
                    <li key={`${h.label}-${i}`}>
                      <button type="button" onClick={() => go(h.surface)}>{h.label}<small>{h.detail}</small></button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="unified-hits unified-empty" role="status">
                  Aucun résultat pour « {query.trim()} ». Essaie un nom de sample, de piste ou de module.
                </p>
              )}
            </div>
          )}
        </div>
        <span className="unified-offline" title="Local-first : fonctionne hors ligne, cloud seulement en renfort consenti">Local-first</span>
        <button type="button" className="unified-help-btn" aria-expanded={showHelp}
          onClick={() => setShowHelp((v) => !v)}>Aide</button>
      </div>

      {showHelp && (
        <section className="unified-help" aria-label="Aide rapide">
          <h2>Aide rapide</h2>
          <ul>
            <li><strong>Ctrl+K</strong> : recherche globale. <strong>Alt+1…9</strong> : changer de section. <strong>Échap</strong> : fermer recherche/aide.</li>
            <li><strong>Studio BeatCrew</strong> : composer, séquenceur, piano roll, pads, sampler.</li>
            <li><strong>Agents / THE Brain</strong> : missions autonomes, explications et garde-fous.</li>
            <li><strong>Mix / Effets</strong> : auto, assisté ou manuel ; tes verrous ne sont jamais écrasés.</li>
            <li><strong>Bibliothèque → Voice Sample Lab</strong> : voix TTS originales, micro, chop et droits.</li>
            <li><strong>Runtime / Cluster / Cloud</strong> : modèles locaux, PC + téléphones même réseau, cloud gratuit consenti.</li>
          </ul>
          <button type="button" onClick={() => setShowHelp(false)}>Fermer l’aide</button>
        </section>
      )}

      {!onboarded && (
        <section className="unified-onboarding" aria-label="Bienvenue">
          <div>
            <h2>Bienvenue dans ton studio fusionné</h2>
            <p>Commence par le Hub, crée ou ouvre un projet dans Studio BeatCrew, puis laisse les agents proposer. Tu gardes toujours la main sur les effets verrouillés, les droits et les publications.</p>
          </div>
          <div className="unified-onboarding-actions">
            <button type="button" onClick={() => { dismissOnboarding(); setPendingBrief({ prompt: 'Premier morceau en 5 minutes : template musique du monde, motif mémorable, groove, effets auto verrouillables, QC et droits' }); go({ kind: 'beatcrew', view: 'agents' }, 'agents'); }}>Créer mon premier morceau</button>
            <button type="button" onClick={() => { dismissOnboarding(); go({ kind: 'beatcrew', view: 'sequencer' }, 'studio'); }}>Ouvrir le studio</button>
            <button type="button" onClick={dismissOnboarding}>J’ai compris</button>
          </div>
        </section>
      )}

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
              aria-current={active ? 'page' : undefined} disabled={!sessionReady && s.surface.kind === 'beatcrew'} onClick={() => go(s.surface, dest.id)}>
              {s.label}
            </button>
          );
        })}
      </nav>

      {!sessionReady && <p className="unified-state" role="status" aria-live="polite">Restauration de ton dernier projet… les surfaces Studio s’ouvrent dès qu’il est prêt.</p>}
      {destId === 'accueil' && <HeroVisualizer bpm={project.bpm} onPick={(name, bpm) => { setPendingBrief({ prompt: `${name} — premier morceau, intention claire, motif mémorable, effets auto avec verrous manuels`, bpm }); go({ kind: 'beatcrew', view: 'agents' }, 'agents'); }} />}
      <div id="unified-main" className="unified-main" tabIndex={-1}>
        <SurfaceBoundary key={JSON.stringify(surface)}>
          <Suspense fallback={<Loading label={dest.label} />}>
            {surface.kind === 'unified'
              ? (surface.id === 'plugin-suite' ? <InternalPlugins /> : <VoiceSampleLab />)
              : surface.kind === 'beatcrew'
              ? <BeatCrewApp embedded />
              : (
                <div className="crewos-scope">
                  <CrewOSApp embeddedRoute={surface.app} hideSidebar />
                </div>
              )}
          </Suspense>
        </SurfaceBoundary>
      </div>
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
