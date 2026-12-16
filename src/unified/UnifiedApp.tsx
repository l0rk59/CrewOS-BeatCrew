import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { StoreProvider, useStore as useCrewStore } from '../crewos/core/store';
import { AiProvider } from '../crewos/core/aiStore';
import { newId } from '../crewos/core/workspace';
import { DESTINATIONS, PRIMARY_MOBILE, unifiedSearch, type SearchHit, type Surface } from './navigation';
import { altDestinationIndex, isTypingTarget, parseQuickIdea } from './shortcuts';
import { HeroVisualizer } from './HeroVisualizer';
import type { A11yPrefs } from './MobileChrome';
const MiniTransport = lazy(() => import('./MobileChrome').then((m) => ({ default: m.MiniTransport })));
const MenuPanel = lazy(() => import('./MobileChrome').then((m) => ({ default: m.MenuPanel })));
const PlusPanel = lazy(() => import('./MobileChrome').then((m) => ({ default: m.PlusPanel })));
import { FIRST_TRACK_5_MIN, PROJECT_TEMPLATES, templatePendingBrief } from './templates';
import { setSettingsSaveErrorHandler } from '../state/settings';
import {
  loadLocalJson, loadLocalText, persistLocal, persistLocalJson, setStorageAlertHandler,
} from '../state/storage-alerts';
import '../crewos/styles.css';
import './unified.css';

// Surfaces lourdes chargées à la demande : l'accueil reste léger sur
// Xiaomi et PC faible. Le studio, CrewOS et le Voice Lab arrivent en
// chunks séparés, mis en cache par la WebView/Electron après 1er usage.
function makeSurfaces() {
  return {
    BeatCrewApp: lazy(() => import('../ui/App').then((m) => ({ default: m.App }))),
    CrewOSApp: lazy(() => import('../crewos/App')),
    VoiceSampleLab: lazy(() => import('./VoiceSampleLab').then((m) => ({ default: m.VoiceSampleLab }))),
    InternalPlugins: lazy(() => import('./InternalPlugins').then((m) => ({ default: m.InternalPlugins }))),
  };
}

const MOBILE_TITLE: Record<string, string> = {
  accueil: 'Accueil', agents: 'Agents', studio: 'Studio', mix: 'Mix',
};

const ONBOARDING_KEY = 'crewos-beatcrew-onboarding-v1';
/** Même clé que CrewOS : les réglages a11y suivent dans toute la coquille. */
const A11Y_KEY = 'crewos-a11y';
function loadA11y(): A11yPrefs {
  const raw = loadLocalJson<unknown>(A11Y_KEY, {}, { label: 'les réglages d’accessibilité' });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  return { large: r.large === true, motion: r.motion === true, contrast: r.contrast === true };
}

class SurfaceBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { error: string | null }
> {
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
          <p>Tes projets locaux ne sont pas effacés. Réessaie, recharge l’app, ou reviens à l’accueil.</p>
          {/* Réessayer recrée les composants lazy : un import() rejeté est
              mis en cache par React.lazy, réafficher le même échouerait
              indéfiniment sans jamais retenter le chargement du chunk. */}
          <button type="button" onClick={() => { this.setState({ error: null }); this.props.onRetry(); }}>Réessayer</button>{' '}
          <button type="button" onClick={() => window.location.reload()}>Recharger l’app</button>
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
  const [activeHit, setActiveHit] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureText, setCaptureText] = useState('');
  const [captureError, setCaptureError] = useState('');
  const [notice, setNotice] = useState('');
  const [surfaces, setSurfaces] = useState(makeSurfaces);
  const pendingGoRef = useRef<{ surface: Surface; destId?: string } | null>(null);
  const [onboarded, setOnboarded] = useState(() =>
    loadLocalText(ONBOARDING_KEY, '', 'l’onboarding unifié') === 'done');
  const [a11y, setA11y] = useState<A11yPrefs>(loadA11y);
  const searchRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const subnavRef = useRef<HTMLElement>(null);
  const goRef = useRef<(s: Surface, d?: string, hit?: SearchHit) => boolean>(() => false);
  const openCaptureRef = useRef<() => void>(() => {});
  const crew = useCrewStore();
  const project = useBeatCrewStore((s) => s.project);
  const sessionReady = useBeatCrewStore((s) => s.sessionReady);
  const setBeatView = useBeatCrewStore((s) => s.setView);
  const setPendingBrief = useBeatCrewStore((s) => s.setPendingBrief);
  const selectTrack = useBeatCrewStore((s) => s.selectTrack);
  const dest = DESTINATIONS.find((d) => d.id === destId) ?? DESTINATIONS[0]!;
  const hits = useMemo(() => unifiedSearch(query, crew.state, project), [query, crew.state, project]);
  const searching = query.trim().length > 0;

  // Raccourcis de la coquille unifiée (propriété unique, voir shortcuts.ts) :
  // Ctrl+K recherche, Alt+I capture express, Alt+1…9/0 destinations,
  // Échap ferme ce qui est ouvert ET focalisé — il ne doit plus voler
  // l'Échap du piano roll ou d'un éditeur en effaçant la recherche au loin.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyK') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.altKey && !mod && e.code === 'KeyI' && !isTypingTarget(e.target)) {
        e.preventDefault();
        openCaptureRef.current();
        return;
      }
      if (e.key === 'Escape') {
        const inSearch = searchRef.current?.contains(e.target as Node) || (e.target as HTMLElement)?.closest?.('#unified-search-results');
        if (plusOpen) { setPlusOpen(false); document.getElementById('unified-plus-btn')?.focus(); }
        else if (menuOpen) { setMenuOpen(false); document.getElementById('unified-menu-btn')?.focus(); }
        else if (captureOpen) { setCaptureOpen(false); setCaptureError(''); document.getElementById('unified-capture-btn')?.focus(); }
        else if (showHelp) { setShowHelp(false); document.getElementById('unified-help-btn')?.focus(); }
        else if (inSearch && query) { setQuery(''); searchRef.current?.focus(); }
        return;
      }
      if (e.altKey && !mod && !isTypingTarget(e.target)) {
        const idx = altDestinationIndex(e.code);
        const d = idx === null ? undefined : DESTINATIONS[idx];
        if (d) { e.preventDefault(); goRef.current(d.surfaces[0]!.surface, d.id); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [captureOpen, showHelp, query, menuOpen, plusOpen]);

  const dismissOnboarding = () => {
    setOnboarded(true);
    persistLocal(ONBOARDING_KEY, 'done', 'l’onboarding unifié');
  };

  const go = (next: Surface, nextDest?: string, hit?: SearchHit): boolean => {
    if (!sessionReady && next.kind === 'beatcrew') {
      // Mémoriser la destination : elle s'ouvrira dès la restauration
      // terminée, au lieu d'être perdue (onboarding consommé pour rien).
      pendingGoRef.current = { surface: next, destId: nextDest };
      setNotice('Restauration de ton dernier projet en cours : le Studio s’ouvre dès qu’il est prêt.');
      return false;
    }
    if (nextDest) setDestId(nextDest);
    else {
      const owner = DESTINATIONS.find((d) => d.surfaces.some((s) => JSON.stringify(s.surface) === JSON.stringify(next)));
      if (owner) setDestId(owner.id);
    }
    setSurface(next);
    if (next.kind === 'beatcrew') {
      setBeatView(next.view);
      if (hit?.trackId) selectTrack(hit.trackId);
    } else if (next.kind === 'crewos') crew.navigate(next.app, hit?.focusId);
    setQuery('');
    setNotice('');
    setMenuOpen(false);
    setPlusOpen(false);
    // Un seul scroller de contenu : chaque écran s'ouvre en haut.
    mainRef.current?.scrollTo(0, 0);
    document.getElementById('unified-main')?.focus({ preventScroll: true });
    return true;
  };

  // Chip de sous-navigation active toujours visible (mobile surtout) :
  // ajustement du scroll horizontal du conteneur, sans faire défiler
  // le contenu vertical ni la page.
  useEffect(() => {
    const nav = subnavRef.current;
    const active = nav?.querySelector<HTMLElement>('button.on');
    if (!nav || !active) return;
    const left = active.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < nav.scrollLeft + 8) nav.scrollLeft = Math.max(0, left - 8);
    else if (right > nav.scrollLeft + nav.clientWidth - 8) nav.scrollLeft = right - nav.clientWidth + 8;
  }, [destId, surface]);

  // Destination demandée pendant la restauration : l'ouvrir dès que prêt.
  useEffect(() => {
    if (sessionReady && pendingGoRef.current) {
      const pending = pendingGoRef.current;
      pendingGoRef.current = null;
      if (goRef.current(pending.surface, pending.destId)) dismissOnboarding();
    }
  }, [sessionReady]);

  useEffect(() => { goRef.current = go; });

  // Échecs de sauvegarde jamais muets : réglages (quota) et stockage
  // local des vues -> toast BeatCrew + notice de la coquille (visible
  // même hors surface Studio).
  useEffect(() => {
    setSettingsSaveErrorHandler(() => {
      const message = 'Réglages non sauvegardés : stockage local plein ou indisponible. Ils restent actifs pour cette session ; libère de l’espace puis retouche un réglage.';
      setNotice(message);
      useBeatCrewStore.getState().toast(message, 'error');
    });
    setStorageAlertHandler((message) => {
      setNotice(message);
      useBeatCrewStore.getState().toast(message, 'error');
    });
    return () => {
      setSettingsSaveErrorHandler(null);
      setStorageAlertHandler(null);
    };
  }, []);

  const updateA11y = (next: A11yPrefs) => {
    setA11y(next);
    persistLocalJson(A11Y_KEY, next, 'les réglages d’accessibilité');
  };

  const openCapture = () => {
    setCaptureOpen(true);
    setCaptureError('');
    setMenuOpen(false);
    mainRef.current?.scrollTo(0, 0);
    requestAnimationFrame(() => captureRef.current?.focus());
  };
  const toggleHelp = () => {
    setMenuOpen(false);
    if (!showHelp) mainRef.current?.scrollTo(0, 0);
    setShowHelp((v) => !v);
  };
  useEffect(() => { openCaptureRef.current = openCapture; });

  const saveCapture = () => {
    const parsed = parseQuickIdea(captureText);
    if (!parsed) {
      setCaptureError('Écris au moins un titre, par exemple « Boucle nocturne 92bpm #sombre ».');
      captureRef.current?.focus();
      return;
    }
    const now = Date.now();
    crew.dispatch({
      type: 'idea/add',
      idea: {
        id: newId('idea'), title: parsed.title, description: '', chords: '',
        bpm: parsed.bpm, musicalKey: '', mood: parsed.mood, status: 'brute',
        sampleIds: [], sourceApp: 'ideacatcher', createdAt: now, updatedAt: now,
      },
    });
    setCaptureText('');
    setCaptureOpen(false);
    setNotice(`Idée capturée : « ${parsed.title} »${parsed.bpm ? ` · ${parsed.bpm} BPM` : ''}. Retrouve-la dans Idées → IdeaCatcher.`);
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (!searching || hits.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveHit((i) => (i + 1) % hits.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveHit((i) => (i - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter') { e.preventDefault(); const h = hits[activeHit]; if (h) go(h.surface, undefined, h); }
  };

  return (
    <div className={`unified-shell${a11y.large ? ' a11y-large' : ''}${a11y.motion ? ' a11y-reduce-motion' : ''}${a11y.contrast ? ' a11y-contrast' : ''}`}>
      <a className="unified-skip" href="#unified-main">Aller au contenu</a>
      <div className="unified-top" role="region" aria-label="Barre CrewOS BeatCrew">
        <div className="unified-brand unified-desktop-only">
          <span aria-hidden="true">🎛️</span>
          <strong>CrewOS BeatCrew</strong>
          <span>une seule app · studio + cerveau</span>
        </div>
        <div className="unified-mobile-brand">
          <span aria-hidden="true">🎛️</span>
          <strong>{MOBILE_TITLE[dest.id] ?? dest.label}</strong>
        </div>
        <div className="unified-search">
          <label className="unified-sr" htmlFor="unified-search">Recherche globale</label>
          <input ref={searchRef} id="unified-search" type="search" autoComplete="off" role="combobox"
            aria-expanded={searching} aria-controls={searching ? 'unified-search-results' : undefined}
            aria-activedescendant={searching && hits.length > 0 ? `unified-hit-${activeHit}` : undefined}
            placeholder="Rechercher sample, idée, piste…"
            value={query} onChange={(e) => { setQuery(e.target.value); setActiveHit(0); }} onKeyDown={onSearchKey} />
          <span className="unified-sr" role="status" aria-live="polite">
            {searching ? `${hits.length} résultat${hits.length > 1 ? 's' : ''}` : ''}
          </span>
          {searching && (
            <div id="unified-search-results" className="unified-hits-wrap">
              {hits.length > 0 ? (
                <ul className="unified-hits" role="listbox" aria-label="Résultats de recherche">
                  {hits.map((h, i) => (
                    <li key={`${h.label}-${i}`} id={`unified-hit-${i}`} role="option" aria-selected={i === activeHit}>
                      <button type="button" tabIndex={-1} className={i === activeHit ? 'active' : ''}
                        onMouseEnter={() => setActiveHit(i)}
                        onClick={() => go(h.surface, undefined, h)}>{h.label}<small>{h.detail}</small></button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="unified-hits unified-empty" role="status">
                  Aucun résultat pour « {query.trim()} ». Essaie un nom de sample, de piste ou de module — les accents sont facultatifs.
                </p>
              )}
            </div>
          )}
        </div>
        <button type="button" id="unified-capture-btn" className="unified-help-btn unified-desktop-only" aria-expanded={captureOpen}
          title="Capture express d’idée (Alt+I)" onClick={() => (captureOpen ? setCaptureOpen(false) : openCapture())}>
          + Idée express
        </button>
        <span className="unified-offline unified-desktop-only" title="Local-first : fonctionne hors ligne, cloud seulement en renfort consenti">Local-first</span>
        <details className="unified-a11y unified-desktop-only">
          <summary>Accessibilité</summary>
          <label><input type="checkbox" checked={Boolean(a11y.large)}
            onChange={(e) => updateA11y({ ...a11y, large: e.target.checked })} /> Texte agrandi</label>
          <label><input type="checkbox" checked={Boolean(a11y.motion)}
            onChange={(e) => updateA11y({ ...a11y, motion: e.target.checked })} /> Réduire animations</label>
          <label><input type="checkbox" checked={Boolean(a11y.contrast)}
            onChange={(e) => updateA11y({ ...a11y, contrast: e.target.checked })} /> Contraste renforcé</label>
        </details>
        <button type="button" id="unified-help-btn" className="unified-help-btn unified-desktop-only" aria-expanded={showHelp}
          onClick={toggleHelp}>Aide</button>
        <button type="button" id="unified-menu-btn" className="unified-menu-btn" aria-label="Menu"
          aria-expanded={menuOpen} onClick={() => { setPlusOpen(false); setMenuOpen((v) => !v); }}>
          <span aria-hidden="true">⋯</span>
        </button>
      </div>

      {menuOpen && (
        <Suspense fallback={null}>
          <MenuPanel captureOpen={captureOpen}
            onCapture={() => (captureOpen ? setCaptureOpen(false) : openCapture())}
            a11y={a11y} onA11y={updateA11y} showHelp={showHelp} onHelp={toggleHelp} />
        </Suspense>
      )}

      {notice && <p className="unified-notice" role="status" aria-live="polite">{notice}</p>}

      <nav className="unified-nav" aria-label="Navigation unifiée CrewOS BeatCrew">
        {DESTINATIONS.map((d, i) => {
          const blocked = !sessionReady && d.surfaces[0]!.surface.kind === 'beatcrew';
          return (
            <button key={d.id} type="button" className={d.id === destId ? 'on' : ''}
              aria-current={d.id === destId ? 'page' : undefined}
              disabled={blocked}
              title={blocked ? 'Restauration du dernier projet en cours…' : `${d.label} (Alt+${i === 9 ? 0 : i + 1})`}
              onClick={() => go(d.surfaces[0]!.surface, d.id)}>
              <span aria-hidden="true">{d.icon}</span>{d.label}
            </button>
          );
        })}
      </nav>

      <nav className="unified-subnav" aria-label={dest.label} ref={subnavRef}>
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

      <div id="unified-main" className="unified-main" tabIndex={-1} ref={mainRef}>
      {captureOpen && (
        <form className="unified-capture" aria-label="Capture express d’idée"
          onSubmit={(e) => { e.preventDefault(); saveCapture(); }}>
          <label htmlFor="unified-capture-input">Ton idée, en une ligne</label>
          <input ref={captureRef} id="unified-capture-input" type="text" autoComplete="off"
            placeholder="Boucle nocturne 92bpm #sombre"
            value={captureText} onChange={(e) => { setCaptureText(e.target.value); setCaptureError(''); }}
            aria-invalid={captureError ? true : undefined}
            aria-describedby="unified-capture-hint" />
          <button type="submit">Capturer</button>
          <button type="button" className="ghost" onClick={() => setCaptureOpen(false)}>Annuler</button>
          <p id="unified-capture-hint" className="unified-capture-hint">
            Entrée pour enregistrer dans IdeaCatcher. « 92bpm » et « #sombre » sont reconnus et retirés du titre ; le reste est gardé tel quel.
          </p>
          {captureError && <p className="unified-capture-error" role="alert">{captureError}</p>}
        </form>
      )}

      {showHelp && (
        <section className="unified-help" aria-label="Aide rapide">
          <h2>Aide rapide</h2>
          <ul>
            <li className="unified-help-touch"><strong>Au doigt</strong> : barre du bas pour Accueil, Agents, Studio et Mix ; « Plus » pour Bibliothèque, Idées, Release / Droits, Spotify, Runtime et Réglages. Recherche en haut, « ⋯ » pour l’idée express et l’accessibilité, lecture/stop et BPM dans le transport au-dessus de la barre du bas.</li>
            <li className="unified-help-keys"><strong>Ctrl+K</strong> : recherche globale (↑/↓ + Entrée pour ouvrir). <strong>Alt+I</strong> : capture express d’idée. <strong>Alt+1…9, Alt+0</strong> : changer de section. <strong>Échap</strong> : fermer recherche/aide/capture.</li>
            <li className="unified-help-keys"><strong>Dans le Studio</strong> : Espace = lecture/pause, Ctrl+Z / Ctrl+Shift+Z = annuler/rétablir le projet. <strong>Dans CrewOS</strong> : Ctrl+Z = annuler la dernière action du workspace.</li>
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
            <p>Rien n’est prérempli à ta place : décris ton morceau en une phrase (ou laisse le champ vide et laisse les agents proposer), capture une idée brute, ou explore le studio. Tu gardes toujours la main sur les effets verrouillés, les droits et les publications.</p>
          </div>
          <div className="unified-onboarding-actions">
            <button type="button" onClick={() => { if (go({ kind: 'beatcrew', view: 'agents' }, 'agents')) dismissOnboarding(); }}>Créer mon premier morceau</button>
            <button type="button" onClick={() => { dismissOnboarding(); openCapture(); }}>Capturer une idée</button>
            <button type="button" onClick={() => { if (go({ kind: 'beatcrew', view: 'sequencer' }, 'studio')) dismissOnboarding(); }}>Ouvrir le studio</button>
            <button type="button" onClick={dismissOnboarding}>J’ai compris</button>
          </div>
        </section>
      )}

      {!sessionReady && <p className="unified-state" role="status" aria-live="polite">Restauration de ton dernier projet… les surfaces Studio s’ouvrent dès qu’il est prêt.</p>}
      {destId === 'accueil' && <HeroVisualizer bpm={project.bpm} onCreate={() => go({ kind: 'beatcrew', view: 'agents' }, 'agents')} onPick={(name, bpm, worldBlueprintId) => { setPendingBrief({ prompt: name, bpm, worldBlueprintId }); go({ kind: 'beatcrew', view: 'agents' }, 'agents'); }} />}
      {destId === 'accueil' && (
        <section className="unified-templates" aria-label="Templates de projets musique du monde">
          <h2>Templates monde — premier morceau en 5 minutes</h2>
          <p>Chaque template branche son blueprint profond et son BPM dans le brief des agents (modifiable avant lancement).</p>
          <ul className="unified-hero-tags">
            {PROJECT_TEMPLATES.map((t) => (
              <li key={t.id}>
                <button type="button" title={`${t.world} · ${t.keyHint} · pistes : ${t.tracks.join(', ')}`}
                  onClick={() => {
                    setPendingBrief(templatePendingBrief(t));
                    go({ kind: 'beatcrew', view: 'agents' }, 'agents');
                  }}>
                  {t.name} · {t.world}{t.bpm > 0 ? ` · ${t.bpm} BPM` : ''}
                </button>
              </li>
            ))}
          </ul>
          <details>
            <summary>Parcours premier morceau en 5 minutes</summary>
            <ol>{FIRST_TRACK_5_MIN.map((step) => <li key={step}>{step}</li>)}</ol>
          </details>
        </section>
      )}

        <SurfaceBoundary key={JSON.stringify(surface)} onRetry={() => setSurfaces(makeSurfaces())}>
          <Suspense fallback={<Loading label={dest.label} />}>
            {surface.kind === 'unified'
              ? (surface.id === 'plugin-suite' ? <surfaces.InternalPlugins /> : <surfaces.VoiceSampleLab />)
              : surface.kind === 'beatcrew'
              ? <surfaces.BeatCrewApp embedded />
              : (
                <div className="crewos-scope">
                  <surfaces.CrewOSApp embeddedRoute={surface.app} hideSidebar />
                </div>
              )}
          </Suspense>
        </SurfaceBoundary>
      </div>

      {plusOpen && (
        <Suspense fallback={null}>
          <PlusPanel destId={destId} sessionReady={sessionReady} onGo={(surface, id) => go(surface, id)} />
        </Suspense>
      )}

      <Suspense fallback={null}><MiniTransport /></Suspense>

      <nav className="unified-bottom-nav" aria-label="Navigation principale">
        {PRIMARY_MOBILE.map((p) => {
          const d = DESTINATIONS.find((x) => x.id === p.id)!;
          const blocked = !sessionReady && d.surfaces[0]!.surface.kind === 'beatcrew';
          return (
            <button key={p.id} type="button" className={destId === p.id && !plusOpen ? 'on' : ''}
              aria-current={destId === p.id ? 'page' : undefined} disabled={blocked}
              title={blocked ? 'Restauration du dernier projet en cours…' : undefined}
              onClick={() => go(d.surfaces[0]!.surface, d.id)}>
              <span aria-hidden="true">{d.icon}</span>{p.label}
            </button>
          );
        })}
        <button type="button" id="unified-plus-btn"
          className={!PRIMARY_MOBILE.some((p) => p.id === destId) || plusOpen ? 'on' : ''}
          aria-current={!PRIMARY_MOBILE.some((p) => p.id === destId) ? 'page' : undefined}
          aria-expanded={plusOpen}
          onClick={() => { setMenuOpen(false); setPlusOpen((v) => !v); }}>
          <span aria-hidden="true">⋯</span>Plus
        </button>
      </nav>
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
