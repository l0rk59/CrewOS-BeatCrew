import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore as useBeatCrewStore } from '../state/store';
import { StoreProvider, useStore as useCrewStore } from '../crewos/core/store';
// AiProvider (réglages/clés AI Gateway, ~22 Ko) en chunk paresseux : ses
// seuls consommateurs useAi vivent dans les apps CrewOS déjà lazy, le shell
// n'en a pas besoin pour peindre. Chargé dès le premier rendu, en parallèle.
const AiProvider = lazy(() => import('../crewos/core/aiStore').then((m) => ({ default: m.AiProvider })));
import { newId } from '../crewos/core/workspace';
import { DESTINATIONS, PRIMARY_MOBILE, unifiedSearch, type SearchHit, type Surface } from './navigation';
import { altDestinationIndex, isTypingTarget, parseQuickIdea } from './shortcuts';
import type { A11yPrefs } from './MobileChrome';
const MiniTransport = lazy(() => import('./MobileChrome').then((m) => ({ default: m.MiniTransport })));
const AutoDownloadBanner = lazy(() => import('./AutoDownloadBanner').then((m) => ({ default: m.AutoDownloadBanner })));
const HearingBanner = lazy(() => import('./HearingBanner').then((m) => ({ default: m.HearingBanner })));
const UpdateBanner = lazy(() => import('./UpdateBanner').then((m) => ({ default: m.UpdateBanner })));
const AutoCrewBanner = lazy(() => import('../ui/views/AutoCrewBanner').then((m) => ({ default: m.AutoCrewBanner })));
const MenuPanel = lazy(() => import('./MobileChrome').then((m) => ({ default: m.MenuPanel })));
const PlusPanel = lazy(() => import('./MobileChrome').then((m) => ({ default: m.PlusPanel })));
const DawHome = lazy(() => import('./MobileChrome').then((m) => ({ default: m.DawHome })));
import { setSettingsSaveErrorHandler } from '../state/settings';
import {
  loadLocalJson, loadLocalText, persistLocal, persistLocalJson, setStorageAlertHandler,
} from '../state/storage-alerts';
import '../crewos/styles.css';
import './unified.css';
import { UNIFIED_NAVIGATE_EVENT, destForBeatView, type UnifiedNavigateDetail } from './navigate-event';
import type { View } from '../state/store';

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
          <div className="unified-state-actions">
            <button type="button" onClick={() => { this.setState({ error: null }); this.props.onRetry(); }}>Réessayer</button>
            <button type="button" className="ghost" onClick={() => window.location.reload()}>Recharger l’app</button>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}

function Loading({ label }: { label: string }) {
  return (
    <div className="unified-state unified-loading" role="status" aria-live="polite">
      <p>Chargement de {label}…</p>
      <div className="unified-skeleton" aria-hidden="true"><i /><i /><i /></div>
    </div>
  );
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
  // Ancre profonde (album, relais, discussion…) : jeton pour annuler
  // une recherche d'élément devenue obsolète par une navigation plus récente.
  const anchorTokenRef = useRef(0);
  const [onboarded, setOnboarded] = useState(() =>
    loadLocalText(ONBOARDING_KEY, '', 'l’onboarding unifié') === 'done');
  const [a11y, setA11y] = useState<A11yPrefs>(loadA11y);
  const searchRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const subnavRef = useRef<HTMLElement>(null);
  const goRef = useRef<(s: Surface, d?: string, hit?: SearchHit) => boolean>(() => false);
  const openCaptureRef = useRef<() => void>(() => {});
  const crew = useCrewStore();
  const project = useBeatCrewStore((s) => s.project);
  const sessionReady = useBeatCrewStore((s) => s.sessionReady);
  const toasts = useBeatCrewStore((s) => s.toasts);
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
    // Ancre profonde : arriver directement sur le panneau demandé
    // (album en bas des Agents, relais en bas de SyncBridge…), pas en
    // haut d'écran à chercher. La surface peut être un chunk paresseux
    // et le panneau lui-même lazy : on réessaie jusqu'à ~3 s, puis on
    // le dit franchement au lieu de laisser Lorenzo chercher.
    const anchor = next.kind === 'unified' ? undefined : next.anchor;
    const token = ++anchorTokenRef.current;
    if (!anchor) {
      mainRef.current?.scrollTo(0, 0);
      document.getElementById('unified-main')?.focus({ preventScroll: true });
    } else {
      let tries = 0;
      const seek = () => {
        if (anchorTokenRef.current !== token) return;
        const el = document.getElementById(anchor);
        if (el) {
          el.scrollIntoView({ block: 'start' });
          el.focus({ preventScroll: true });
        } else if (++tries < 60) window.setTimeout(seek, 50);
        else setNotice('Panneau non retrouvé : tu es au bon écran, fais défiler pour le voir.');
      };
      window.setTimeout(seek, 30);
    }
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

  // Demandes de navigation des panneaux CrewOS (« Écouter dans le
  // Studio »…) : la coquille change réellement de surface, sinon le
  // clic est mort tant qu'on est sur une surface CrewOS.
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<UnifiedNavigateDetail>).detail ?? {};
      if (detail.beatView) {
        goRef.current(
          { kind: 'beatcrew', view: detail.beatView as View },
          detail.destId ?? destForBeatView(detail.beatView),
        );
      } else if (detail.destId) {
        const d = DESTINATIONS.find((x) => x.id === detail.destId);
        const target = d?.surfaces.find((x) => x.surface.kind !== 'unified' && x.surface.anchor === detail.anchor);
        if (d) goRef.current(target?.surface ?? d.surfaces[0]!.surface, d.id);
      }
    };
    window.addEventListener(UNIFIED_NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(UNIFIED_NAVIGATE_EVENT, onNavigate);
  }, []);

  // Navigation interne CrewOS (cartes Modules de la vue d'ensemble, stats,
  // inbox…) : la coquille suit la route réelle au lieu de la ramener de
  // force à la surface demandée — sinon aucun module ne s'ouvre depuis
  // le Hub (verdict terrain Lorenzo, 2026-12-16 23h11). La sous-nav
  // reflète alors le module ouvert, et retaper « Vue d'ensemble » revient.
  const onCrewRouteChange = useCallback((app: string) => {
    setSurface((prev) => {
      if (prev.kind !== 'crewos' || prev.app === app) return prev;
      mainRef.current?.scrollTo(0, 0);
      return { kind: 'crewos', app: app as typeof prev.app };
    });
  }, []);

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
    setNotice(`Idée capturée : « ${parsed.title} »${parsed.bpm ? ` · ${parsed.bpm} BPM` : ''}. Retrouve-la dans Idées → Capturer une idée.`);
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (!searching || hits.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveHit((i) => (i + 1) % hits.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveHit((i) => (i - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter') { e.preventDefault(); const h = hits[activeHit]; if (h) go(h.surface, undefined, h); }
  };

  return (
    <div className={`unified-shell${plusOpen ? ' plus-open' : ''}${a11y.large ? ' a11y-large' : ''}${a11y.motion ? ' a11y-reduce-motion' : ''}${a11y.contrast ? ' a11y-contrast' : ''}`}>
      <a className="unified-skip" href="#unified-main">Aller au contenu</a>
      <div className="unified-top" role="region" aria-label="Barre CrewOS BeatCrew">
        <div className="unified-mobile-brand">
          <span aria-hidden="true">🎛️</span>
          <strong>{plusOpen ? 'Plus' : PRIMARY_MOBILE.find((p) => p.id === dest.id)?.label ?? dest.label}</strong>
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
                <div className="unified-hits unified-empty" role="status">
                  <p>Aucun résultat pour « {query.trim()} ». Les accents sont facultatifs, essaie :</p>
                  <div className="unified-search-suggest">
                    {['album', 'radio', 'relais', 'samples', 'idée'].map((w) => (
                      <button key={w} type="button" onClick={() => { setQuery(w); setActiveHit(0); searchRef.current?.focus(); }}>{w}</button>
                    ))}
                  </div>
                </div>
              )}
              {hits.length > 0 && (
                <p className="unified-search-foot" aria-hidden="true">↑ ↓ choisir · Entrée ouvrir · Échap fermer</p>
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

      {notice && (
        <p className="unified-notice" role="status" aria-live="polite">
          <span>{notice}</span>
          <button type="button" aria-label="Fermer ce message" onClick={() => setNotice('')}>×</button>
        </p>
      )}

      {/* Navigation unique PC : rail latéral hiérarchisé (destinations
          FR + sous-écrans de la destination active, dépliés dans le
          rail). Fini l'empilement nav 10 pills + subnav 5 pills +
          transport interne (retour terrain PC). En mobile le rail est
          masqué : bottom nav + chips de sous-écrans ci-dessous. */}
      <nav className="unified-nav" aria-label="Navigation unifiée CrewOS BeatCrew">
        <div className="unified-rail-brand">
          <span aria-hidden="true">🎛️</span>
          <span className="unified-rail-brand-text">
            <strong>CrewOS BeatCrew</strong>
            <small>Studio + crew, en local</small>
          </span>
        </div>
        {DESTINATIONS.map((d, i) => {
          const blocked = !sessionReady && d.surfaces[0]!.surface.kind === 'beatcrew';
          const active = d.id === destId;
          return (
            <div key={d.id} className="unified-rail-group">
              <button type="button" className={active ? 'on' : ''}
                aria-current={active ? 'page' : undefined}
                aria-expanded={active}
                disabled={blocked}
                title={blocked ? 'Restauration du dernier projet en cours…' : `${d.label} (Alt+${i === 9 ? 0 : i + 1})`}
                onClick={() => go(d.surfaces[0]!.surface, d.id)}>
                <span className="unified-rail-icon" aria-hidden="true">{d.icon}</span>
                <span className="unified-rail-text">
                  <span className="unified-rail-label">{d.label}</span>
                  <small>{d.sub}</small>
                </span>
              </button>
              {active && (
                <div className="unified-subnav unified-subnav-rail" role="group" aria-label={d.label}>
                  {d.surfaces.map((sf) => {
                    const on = JSON.stringify(sf.surface) === JSON.stringify(surface);
                    return (
                      <button key={sf.label} type="button" className={on ? 'on' : ''}
                        aria-current={on ? 'page' : undefined}
                        disabled={!sessionReady && sf.surface.kind === 'beatcrew'}
                        onClick={() => go(sf.surface, d.id)}>
                        <span className="unified-sub-label">{sf.label}</span>
                        <small>{sf.sub}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Mobile : chips de sous-écrans (le rail PC porte les mêmes
          boutons ; un seul des deux est visible selon la largeur). */}
      <nav className="unified-subnav unified-subnav-chips" aria-label={dest.label} ref={subnavRef}>
        {dest.surfaces.map((sf) => {
          const active = JSON.stringify(sf.surface) === JSON.stringify(surface);
          return (
            <button key={sf.label} type="button" className={active ? 'on' : ''}
              aria-label={`${sf.label} — ${sf.sub}`}
              aria-current={active ? 'page' : undefined} disabled={!sessionReady && sf.surface.kind === 'beatcrew'} onClick={() => go(sf.surface, dest.id)}>
              {sf.label}
            </button>
          );
        })}
      </nav>

      {/* Unique landmark main de la page (axe landmark-one-main, CI #16) :
          les surfaces embarquées (BeatCrew/CrewOS/Voice Lab) rendent un
          div/section, jamais un second main imbriqué. */}
      <main id="unified-main" className="unified-main" tabIndex={-1} ref={mainRef}>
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
            Entrée pour enregistrer dans Idées. « 92bpm » et « #sombre » sont reconnus et retirés du titre ; le reste est gardé tel quel.
          </p>
          {captureError && <p className="unified-capture-error" role="alert">{captureError}</p>}
        </form>
      )}

      {showHelp && (
        <section className="unified-help" aria-label="Aide rapide">
          <h2>Aide rapide</h2>
          <ul>
            <li className="unified-help-touch"><strong>Au doigt</strong> : barre du bas pour Accueil, Agents, Studio et Mix ; « Plus » pour Bibliothèque, Idées, Sorties et droits, Spotify, Modèles et appareils et Réglages. Recherche en haut, « ⋯ » pour l’idée express et l’accessibilité, lecture/stop et BPM dans le transport au-dessus de la barre du bas.</li>
            <li className="unified-help-keys"><strong>Ctrl+K</strong> : recherche globale (↑/↓ + Entrée pour ouvrir). <strong>Alt+I</strong> : capture express d’idée. <strong>Alt+1…9, Alt+0</strong> : changer de section. <strong>Échap</strong> : fermer recherche/aide/capture.</li>
            <li className="unified-help-keys"><strong>Dans le Studio</strong> : Espace = lecture/pause, Ctrl+Z / Ctrl+Shift+Z = annuler/rétablir le projet. <strong>Dans CrewOS</strong> : Ctrl+Z = annuler la dernière action du workspace.</li>
            <li><strong>Zéro geste</strong> : ouvre l’app, la crew a déjà créé un morceau complet toute seule (composition, effets, mix, mastering). Écoute-le depuis la bannière 🤖 de l’accueil, garde-le ou jette-le. Pause auto à tout moment, réglage dans Réglages → Autonomie des agents.</li>
            <li><strong>Studio</strong> : composer, séquenceur, piano roll, pads, sampler.</li>
            <li><strong>Agents</strong> : créer avec la crew, missions autonomes, cerveau et modèles (THE Brain).</li>
            <li><strong>Mix et effets</strong> : auto, assisté ou manuel ; tes verrous ne sont jamais écrasés.</li>
            <li><strong>Bibliothèque → Voix et tags</strong> : voix originales, micro, découpe et droits.</li>
            <li><strong>Modèles et appareils</strong> : modèles locaux, PC + téléphones même réseau (cluster), cloud gratuit consenti.</li>
          </ul>
          <h3>Où trouver quoi</h3>
          <ul>
            <li><strong>Un son</strong> : Bibliothèque → Samples. <strong>Une voix</strong> : Bibliothèque → Voix et tags.</li>
            <li><strong>Publier</strong> : Sorties et droits → Préparer une sortie, puis Droits et licences.</li>
            <li><strong>Ton goût</strong> : Spotify et ressources → Ton goût Spotify.</li>
            <li><strong>Sauvegarder</strong> : Réglages → Sauvegardes, ou Accueil → Projet et exports.</li>
            <li><strong>Nouveautés</strong> : album, fusion, radio, discussion, cours, sous-genres (Agents), A/B + série (Studio), relais, scellée, sortie pro, santé, téléchargements auto — Ctrl+K.</li>
          </ul>
          <button type="button" onClick={() => setShowHelp(false)}>Fermer l’aide</button>
        </section>
      )}

      {!onboarded && (
        <section className="unified-onboarding" aria-label="Bienvenue">
          <div>
            <h2>Bienvenue dans ton studio fusionné</h2>
            <p>La crew autonome est activée par défaut : les agents créent seuls, tu gardes toujours la main sur les effets verrouillés, les droits et les publications.</p>
            <ol className="unified-onboarding-steps">
              <li><strong>1 · Ouvre</strong> l’app : la crew crée un morceau complet toute seule (composition, effets, mix, mastering).</li>
              <li><strong>2 · Écoute</strong> depuis la bannière 🤖, puis garde, retouche ou jette.</li>
              <li><strong>3 · Exporte</strong> en WAV/MP3 quand il te plaît — ou décris ton propre morceau dans Agents.</li>
            </ol>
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
      {destId === 'accueil' && <Suspense fallback={null}><AutoCrewBanner /></Suspense>}
      {destId === 'accueil' && surface.kind === 'crewos' && surface.app === 'hub' && (
        <Suspense fallback={<p className="unified-state" role="status">Chargement de l’accueil studio…</p>}>
        <DawHome sessionReady={sessionReady}
          onGo={(s, d) => go(s, d)}
          onCreate={() => go({ kind: 'beatcrew', view: 'agents' }, 'agents')}
          onCapture={openCapture}
          onPickBlueprint={(name, bpm, worldBlueprintId) => { setPendingBrief({ prompt: name, bpm, worldBlueprintId }); go({ kind: 'beatcrew', view: 'agents' }, 'agents'); }}
          onTemplate={(t) => {
            // templates + blueprints hors chunk d'entrée : chargés au
            // clic (déjà en cache via DawHome), pas au premier écran.
            void import('./templates')
              .then(({ templatePendingBrief }) => { setPendingBrief(templatePendingBrief(t)); go({ kind: 'beatcrew', view: 'agents' }, 'agents'); })
              .catch(() => setNotice('Modèle non chargé : réessaie, ton projet actuel est intact.'));
          }}
          onOpenRecent={(id) => {
            void import('../state/session')
              .then((m) => m.openStoredProject(id))
              .then(() => go({ kind: 'beatcrew', view: 'sequencer' }, 'studio'))
              .catch((e: unknown) => setNotice(`Projet non ouvert : ${e instanceof Error ? e.message : 'erreur inconnue'}. Tes autres projets locaux sont intacts.`));
          }} />
        </Suspense>
      )}

        <SurfaceBoundary key={surface.kind === 'crewos' ? 'crewos' : JSON.stringify(surface)} onRetry={() => setSurfaces(makeSurfaces())}>
          <Suspense fallback={<Loading label={dest.label} />}>
            {surface.kind === 'unified'
              ? (surface.id === 'plugin-suite' ? <surfaces.InternalPlugins /> : <surfaces.VoiceSampleLab />)
              : surface.kind === 'beatcrew'
              ? <surfaces.BeatCrewApp embedded />
              : (
                <div className="crewos-scope">
                  <surfaces.CrewOSApp embeddedRoute={surface.app} hideSidebar onRouteChange={onCrewRouteChange} />
                </div>
              )}
          </Suspense>
        </SurfaceBoundary>
      </main>

      {plusOpen && (
        <Suspense fallback={null}>
          <PlusPanel destId={destId} sessionReady={sessionReady} onGo={(surface, id) => go(surface, id)} />
        </Suspense>
      )}

      {/* Toasts dans la coquille : visibles sur TOUTES les surfaces,
          accueil compris — avant, ils ne vivaient que dans la surface
          BeatCrew et chaque échec sur l'accueil était muet. */}
      <div className="toasts" role="region" aria-label="Messages" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>
            <span className="toast-text">{t.text}</span>
            <button type="button" className="toast-close" aria-label="Fermer ce message" onClick={() => useBeatCrewStore.getState().dismissToast(t.id)}>×</button>
          </div>
        ))}
      </div>

      <Suspense fallback={null}><AutoDownloadBanner /></Suspense>
      <Suspense fallback={null}><HearingBanner /></Suspense>
      <Suspense fallback={null}><UpdateBanner /></Suspense>

      <Suspense fallback={null}><MiniTransport onAgents={() => go({ kind: 'beatcrew', view: 'agents' }, 'agents')} /></Suspense>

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
      {/* Boundary indispensable : un chunk AiProvider illisible ne doit pas
          laisser un écran blanc sans message (recharger reste proposé). */}
      <SurfaceBoundary onRetry={() => {}}>
        <Suspense fallback={null}>
          <AiProvider>
            <Shell />
          </AiProvider>
        </Suspense>
      </SurfaceBoundary>
    </StoreProvider>
  );
}
