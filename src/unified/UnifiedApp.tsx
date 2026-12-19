import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { toast, useStore as useBeatCrewStore } from '../state/store';
import { StoreProvider, useStore as useCrewStore } from '../crewos/core/store';
// AiProvider (réglages/clés AI Gateway, ~22 Ko) en chunk paresseux : ses
// seuls consommateurs useAi vivent dans les apps CrewOS déjà lazy, le shell
// n'en a pas besoin pour peindre. Chargé dès le premier rendu, en parallèle.
//
// Fiabilité vécue (lot fiab2) : React.lazy met en cache la promesse
// rejetée — « Réessayer » sur le même composant lazy rejoue le même
// échec sans jamais recharger le chunk. Tous les lazy de la coquille
// passent donc par des fabriques recréables : le retry remplace le
// composant lazy, et chaque zone a sa frontière locale pour qu'un
// chunk mort (transport, bannières, accueil) ne tue pas toute l'app
// navigation comprise. Avant : AiProvider onRetry noop et chrome
// sans frontière = bouton mort / écran d'erreur global.
function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  const factory = () => load().then((m) => ({ default: m[name] }));
  return lazy(factory as never) as unknown as (M[K] extends ComponentType<infer P> ? LazyExoticComponent<ComponentType<P>> : never);
}
const chromeLazy = <K extends keyof typeof import('./MobileChrome')>(name: K) =>
  lazyNamed(() => import('./MobileChrome'), name);
function makeChrome() {
  return {
    MiniTransport: chromeLazy('MiniTransport'),
    ShellBanners: chromeLazy('ShellBanners'),
    HearingBanner: chromeLazy('HearingBanner'),
    AutoCrewBanner: chromeLazy('AutoCrewBanner'),
    MenuPanel: chromeLazy('MenuPanel'),
    TabList: chromeLazy('TabList'),
    DawHome: chromeLazy('DawHome'),
    HelpPanel: chromeLazy('HelpPanel'),
    OnboardingPanel: chromeLazy('OnboardingPanel'),
    CaptureForm: chromeLazy('CaptureForm'),
  };
}
const makeAiProvider = () => lazyNamed(() => import('../crewos/core/aiStore'), 'AiProvider');
import { newId } from '../crewos/core/workspace';
import { A11Y_OPTIONS, TABS, locateSurface, resolveTabId, tabSurfaces, unifiedSearch, type SearchHit, type Surface } from './navigation';
import { altDestinationIndex, isTypingTarget, parseQuickIdea } from './shortcuts';
import type { A11yPrefs } from './MobileChrome';
import { setSettingsSaveErrorHandler } from '../state/settings';
import {
  loadLocalJson, loadLocalText, persistLocal, persistLocalJson, setStorageAlertHandler,
} from '../state/storage-alerts';
// CSS CrewOS chargé avec sa surface paresseuse (crewos/App) : le
// premier écran Écouter ne paie plus ~14 Ko de styles de modules
// qu'il n'affiche pas (lot fiab4, graphe initial).
import './unified.css';
import { UNIFIED_NAVIGATE_EVENT, destForBeatView, type UnifiedNavigateDetail } from './navigate-event';
import type { View } from '../state/store';
import { clamp, errorFr } from '../core/util';

// Surfaces lourdes chargées à la demande : l'accueil reste léger sur
// Xiaomi et PC faible. Le studio, CrewOS et le Voice Lab arrivent en
// chunks séparés, mis en cache par la WebView/Electron après 1er usage.
function makeSurfaces() {
  return {
    BeatCrewApp: lazyNamed(() => import('../ui/App'), 'App'),
    CrewOSApp: lazy(() => import('../crewos/App')),
    VoiceSampleLab: lazyNamed(() => import('./VoiceSampleLab'), 'VoiceSampleLab'),
    InternalPlugins: lazyNamed(() => import('./InternalPlugins'), 'InternalPlugins'),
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
    return { error: errorFr(e) };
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

/**
 * Squelette de chargement (audit inf14) : la forme de l'écran qui
 * arrive (titre, lecteur, lignes) plutôt qu'une phrase seule sur fond
 * vide — sur Xiaomi/PC faible le chunk peut prendre un moment, l'œil
 * voit où il va atterrir. Texte FR annoncé, formes aria-hidden,
 * aucun faux bouton cliquable pendant l'attente.
 */
function Loading({ label }: { label: string }) {
  return (
    <div className="unified-state unified-loading" role="status" aria-live="polite" aria-busy="true">
      <p>Chargement de {label}…</p>
      <div className="unified-skeleton" aria-hidden="true">
        <span className="unified-skeleton-title" />
        <span className="unified-skeleton-player" />
        <span className="unified-skeleton-line" />
        <span className="unified-skeleton-line short" />
      </div>
    </div>
  );
}

/**
 * Largeur réelle, suivie en direct (audit inf14, navigation doublée) :
 * rail PC et bottom nav mobile vivaient tous deux dans le DOM, l'un
 * masqué en CSS — avec, sur mobile, les 5 onglets + la sous-nav de
 * l'onglet actif en boutons invisibles. On ne rend que la navigation
 * de la largeur courante ; les mêmes media queries que unified.css
 * font foi, redimensionner bascule sans recharger.
 */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches : false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Frontière locale + Suspense factorisés (lot fiab4, marge entrée) :
 *  même retry recréant les lazy, même fallback, une seule copie. */
function Zone({ onRetry, fallback = null, children }: {
  onRetry: () => void; fallback?: ReactNode; children: ReactNode;
}) {
  return (
    <SurfaceBoundary onRetry={onRetry}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </SurfaceBoundary>
  );
}

const focusId = (id: string) => document.getElementById(id)?.focus();

function Shell() {
  const [tabId, setTabId] = useState('ecouter');
  const [surface, setSurface] = useState<Surface>({ kind: 'unified', id: 'ecoute' });
  const [listOpen, setListOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeHit, setActiveHit] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureText, setCaptureText] = useState('');
  const [captureError, setCaptureError] = useState('');
  const [notice, setNotice] = useState('');
  const [surfaces, setSurfaces] = useState(makeSurfaces);
  const [chrome, setChrome] = useState(makeChrome);
  const { MiniTransport, ShellBanners, HearingBanner, AutoCrewBanner, MenuPanel, TabList, DawHome, HelpPanel, OnboardingPanel, CaptureForm } = chrome;
  const regenChrome = () => setChrome(makeChrome());
  const scrollTop = () => mainRef.current?.scrollTo(0, 0);
  const pendingGoRef = useRef<{ surface: Surface; destId?: string } | null>(null);
  // Ancre profonde (album, relais, discussion…) : jeton pour annuler
  // une recherche d'élément devenue obsolète par une navigation plus récente.
  const anchorTokenRef = useRef(0);
  const [onboarded, setOnboarded] = useState(() =>
    loadLocalText(ONBOARDING_KEY, '', 'l’onboarding unifié') === 'done');
  const [a11y, setA11y] = useState<A11yPrefs>(loadA11y);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const goRef = useRef<(s: Surface, d?: string, hit?: SearchHit) => boolean>(() => false);
  const openTabRef = useRef<(id: string) => void>(() => {});
  const openCaptureRef = useRef<() => void>(() => {});
  const mobile = useMediaQuery('(max-width: 820px)');
  const wide = useMediaQuery('(min-width: 1024px)');
  const crew = useCrewStore();
  const project = useBeatCrewStore((s) => s.project);
  const sessionReady = useBeatCrewStore((s) => s.sessionReady);
  const toasts = useBeatCrewStore((s) => s.toasts);
  const setBeatView = useBeatCrewStore((s) => s.setView);
  const selectTrack = useBeatCrewStore((s) => s.selectTrack);
  const tab = TABS.find((t) => t.id === tabId) ?? TABS[0]!;
  const located = locateSurface(surface);
  const screenLabel = listOpen ? tab.label : located.entry?.label ?? tab.label;
  const playing = useBeatCrewStore((s) => s.playing);
  const paused = useBeatCrewStore((s) => s.paused);
  // Transport mobile : seulement quand il sert (lecture en cours ou
  // écran d'édition) ; sur Écouter le lecteur plein fait foi, sur les
  // listes il ne mange plus l'écran. PC : toujours présent (CSS).
  const showTransport = playing || paused || (surface.kind === 'beatcrew' && !listOpen);
  const hits = useMemo(() => unifiedSearch(query, crew.state, project), [query, crew.state, project]);
  const searching = query.trim().length > 0;
  // La liste peut rétrécir sous le curseur (projet qui change pendant
  // la recherche) : curseur borné en dérivé, sinon Entrée/aria visent
  // le vide.
  const hitCursor = clamp(activeHit, 0, Math.max(0, hits.length - 1));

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
        // Le plus intérieur d'abord : Échap dans la recherche ferme la
        // recherche, pas la liste d'onglet derrière elle.
        if (inSearch && query) { setQuery(''); searchRef.current?.focus(); }
        else if (menuOpen) { setMenuOpen(false); focusId('unified-menu-btn'); }
        // Boutons desktop absents du DOM en mobile (inf14) : le focus
        // revient au bouton menu qui les héberge, pas dans le vide.
        else if (captureOpen) { setCaptureOpen(false); setCaptureError(''); focusId(document.getElementById('unified-capture-btn') ? 'unified-capture-btn' : 'unified-menu-btn'); }
        else if (showHelp) { setShowHelp(false); focusId(document.getElementById('unified-help-btn') ? 'unified-help-btn' : 'unified-menu-btn'); }
        else if (listOpen && tab.home) { setListOpen(false); }
        return;
      }
      if (e.altKey && !mod && !isTypingTarget(e.target)) {
        const idx = altDestinationIndex(e.code);
        const t = idx === null ? undefined : TABS[idx];
        if (t) { e.preventDefault(); openTabRef.current(t.id); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [captureOpen, showHelp, query, menuOpen, listOpen, tab]);

  const dismissOnboarding = () => {
    setOnboarded(true);
    persistLocal(ONBOARDING_KEY, 'done', 'l’onboarding unifié');
  };

  const go = (next: Surface, nextDest?: string, hit?: SearchHit): boolean => {
    if (!sessionReady && next.kind === 'beatcrew') {
      // Mémoriser la destination : elle s'ouvrira dès la restauration
      // terminée, au lieu d'être perdue (onboarding consommé pour rien).
      pendingGoRef.current = { surface: next, destId: nextDest };
      setMenuOpen(false);
      setNotice('Restauration de ton dernier projet en cours : le Studio s’ouvre dès qu’il est prêt.');
      return false;
    }
    setTabId(nextDest ? resolveTabId(nextDest) : locateSurface(next).tab.id);
    setListOpen(false);
    setSurface(next);
    if (next.kind === 'beatcrew') {
      setBeatView(next.view);
      if (hit?.trackId) selectTrack(hit.trackId);
    } else if (next.kind === 'crewos') crew.navigate(next.app, hit?.focusId);
    setQuery('');
    setNotice('');
    setMenuOpen(false);
    // Ancre profonde : arriver directement sur le panneau demandé
    // (album en bas des Agents, relais en bas de SyncBridge…), pas en
    // haut d'écran à chercher. La surface peut être un chunk paresseux
    // et le panneau lui-même lazy : on réessaie jusqu'à ~3 s, puis on
    // le dit franchement au lieu de laisser Lorenzo chercher.
    const anchor = next.kind === 'unified' ? undefined : next.anchor;
    const token = ++anchorTokenRef.current;
    if (!anchor) {
      scrollTop();
      document.getElementById('unified-main')?.focus({ preventScroll: true });
    } else {
      let tries = 0;
      const seek = () => {
        if (anchorTokenRef.current !== token) return;
        const el = document.getElementById(anchor);
        if (el) {
          // Ancre sur un <details> replié (sous-genres avancés) : ouvrir,
          // sinon on arrive sur un panneau fermé au contenu invisible.
          if (el instanceof HTMLDetailsElement) el.open = true;
          el.scrollIntoView({ block: 'start' });
          el.focus({ preventScroll: true });
        } else if (++tries < 60) window.setTimeout(seek, 50);
        else setNotice('Panneau non retrouvé : tu es au bon écran, fais défiler pour le voir.');
      };
      window.setTimeout(seek, 30);
    }
    return true;
  };

  // Onglet : Écouter/Créer ouvrent leur écran, Studio/Bibliothèque/
  // Plus ouvrent leur liste groupée. Re-taper l'onglet actif ouvre sa
  // liste (tous les écrans du groupe, profondeur 2, zéro chip).
  const openTab = (id: string) => {
    const t = TABS.find((x) => x.id === id) ?? TABS[0]!;
    setMenuOpen(false);
    // Panneaux transitoires fermés à la navigation (lot inf12) : les
    // résultats de recherche (overlay fixe mobile), l'aide et la capture
    // restaient affichés par-dessus l'écran suivant. Le texte de capture
    // est conservé, rouvrir le formulaire le retrouve.
    setQuery('');
    setShowHelp(false);
    setCaptureOpen(false);
    if (t.id === tabId && !listOpen && t.home) { setListOpen(true); scrollTop(); return; }
    if (t.home) { go(t.home, t.id); return; }
    setTabId(t.id);
    setListOpen(true);
    scrollTop();
  };
  useEffect(() => { openTabRef.current = openTab; });

  // Tap/clic hors de la recherche : fermer les résultats (lot inf12).
  // En mobile l'overlay est fixe et recouvrait le contenu sans moyen
  // de le refermer au doigt (Échap n'existe pas au tactile).
  useEffect(() => {
    if (!searching) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.unified-search')) setQuery('');
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, [searching]);

  // Destination demandée pendant la restauration : l'ouvrir dès que prêt.
  useEffect(() => {
    if (sessionReady && pendingGoRef.current) {
      const pending = pendingGoRef.current;
      pendingGoRef.current = null;
      if (goRef.current(pending.surface, pending.destId)) dismissOnboarding();
    }
  }, [sessionReady]);

  useEffect(() => { goRef.current = go; });
  // Raccourci surfaces BeatCrew (lot fiab4, factorisation entrée).
  const goView = (view: View, dest: string) => go({ kind: 'beatcrew', view }, dest);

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
      } else if (detail.destId || detail.anchor) {
        // Ancre d'abord (elle désigne l'écran exact, quel que soit
        // l'onglet A qui l'héberge), sinon l'onglet remappé.
        const byAnchor = detail.anchor
          ? TABS.flatMap(tabSurfaces).find((x) => x.surface.kind !== 'unified' && x.surface.anchor === detail.anchor)
          : undefined;
        if (byAnchor) goRef.current(byAnchor.surface);
        else openTabRef.current(resolveTabId(detail.destId));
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
      scrollTop();
      const next = { kind: 'crewos', app } as Surface;
      setTabId(locateSurface(next).tab.id);
      setListOpen(false);
      return next;
    });
  }, []);

  // Échecs de sauvegarde jamais muets : réglages (quota) et stockage
  // local des vues -> toast BeatCrew + notice de la coquille (visible
  // même hors surface Studio).
  useEffect(() => {
    setSettingsSaveErrorHandler(() => {
      const message = 'Réglages non sauvegardés : stockage local plein ou indisponible. Ils restent actifs pour cette session ; libère de l’espace puis retouche un réglage.';
      setNotice(message);
      toast(message, 'error');
    });
    setStorageAlertHandler((message) => {
      setNotice(message);
      toast(message, 'error');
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
    scrollTop();
    requestAnimationFrame(() => focusId('unified-capture-input'));
  };
  const toggleHelp = () => {
    setMenuOpen(false);
    if (!showHelp) scrollTop();
    setShowHelp((v) => !v);
  };
  useEffect(() => { openCaptureRef.current = openCapture; });

  const saveCapture = () => {
    const parsed = parseQuickIdea(captureText);
    if (!parsed) {
      setCaptureError('Écris au moins un titre, par exemple « Boucle nocturne 92bpm #sombre ».');
      focusId('unified-capture-input');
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
    setNotice(`Idée capturée : « ${parsed.title} »${parsed.bpm ? ` · ${parsed.bpm} BPM` : ''}. Retrouve-la dans Créer → Capturer une idée.`);
  };

  const openHit = (h: SearchHit) => {
    if (h.destId) {
      setQuery('');
      // Déjà sur l'écran de cet onglet : ne pas basculer en liste
      // (re-tap), juste refermer la recherche.
      if (h.destId === tabId && !listOpen) { scrollTop(); return; }
      openTab(h.destId);
      return;
    }
    go(h.surface, undefined, h);
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (!searching || hits.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveHit((i) => (i + 1) % hits.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveHit((i) => (i - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter') { e.preventDefault(); const h = hits[hitCursor]; if (h) openHit(h); }
  };

  return (
    <div className={`unified-shell${showTransport ? ' transport-on' : ''}${a11y.large ? ' a11y-large' : ''}${a11y.motion ? ' a11y-reduce-motion' : ''}${a11y.contrast ? ' a11y-contrast' : ''}`}>
      <a className="unified-skip" href="#unified-main">Aller au contenu</a>
      <div className="unified-top" role="region" aria-label="Barre CrewOS BeatCrew">
        <div className="unified-mobile-brand">
          {!listOpen && !wide && (
            <button type="button" className="unified-list-btn" aria-label={`Tous les écrans : ${tab.label}`}
              onClick={() => { setListOpen(true); scrollTop(); }}>
              <span aria-hidden="true">☰</span>
            </button>
          )}
          <span className="unified-brand-text">
            <strong>{screenLabel}</strong>
            <small>{screenLabel === tab.label ? tab.sub : tab.label}</small>
          </span>
        </div>
        <div className="unified-search">
          <label className="unified-sr" htmlFor="unified-search">Recherche globale</label>
          <input ref={searchRef} id="unified-search" type="search" autoComplete="off" role="combobox"
            aria-expanded={searching} aria-controls={searching ? 'unified-search-results' : undefined}
            aria-activedescendant={searching && hits.length > 0 ? `unified-hit-${hitCursor}` : undefined}
            placeholder="Rechercher un écran, un sample…"
            value={query} onChange={(e) => { setQuery(e.target.value); setActiveHit(0); }} onKeyDown={onSearchKey} />
          <span className="unified-sr" role="status" aria-live="polite">
            {searching ? `${hits.length} résultat${hits.length > 1 ? 's' : ''}` : ''}
          </span>
          {searching && (
            <div id="unified-search-results" className="unified-hits-wrap">
              {hits.length > 0 ? (
                <ul className="unified-hits" role="listbox" aria-label="Résultats de recherche">
                  {hits.map((h, i) => (
                    <li key={`${h.label}-${i}`} id={`unified-hit-${i}`} role="option" aria-selected={i === hitCursor}>
                      <button type="button" tabIndex={-1} className={i === hitCursor ? 'active' : ''}
                        onMouseEnter={() => setActiveHit(i)}
                        onClick={() => openHit(h)}>{h.label}<small>{h.detail}</small></button>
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
        {!mobile && (<>
        <button type="button" id="unified-capture-btn" className="unified-help-btn unified-desktop-only" aria-expanded={captureOpen}
          title="Capture express d’idée (Alt+I)" onClick={() => (captureOpen ? setCaptureOpen(false) : openCapture())}>
          + Idée express
        </button>
        <span className="unified-offline unified-desktop-only" title="Local-first : fonctionne hors ligne, cloud seulement en renfort consenti">Local-first</span>
        <details className="unified-a11y unified-desktop-only">
          <summary>Accessibilité</summary>
          <span className="unified-a11y-panel">
          {A11Y_OPTIONS.map(([key, label]) => (
            <label key={key}><input type="checkbox" checked={Boolean(a11y[key])}
              onChange={(e) => updateA11y({ ...a11y, [key]: e.target.checked })} /> {label}</label>
          ))}
          </span>
        </details>
        <button type="button" id="unified-help-btn" className="unified-help-btn unified-desktop-only" aria-expanded={showHelp}
          onClick={toggleHelp}>Aide</button>
        </>)}
        {mobile && (
        <button type="button" id="unified-menu-btn" className="unified-menu-btn" aria-label="Menu"
          aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
          <span aria-hidden="true">⋯</span>
        </button>
        )}
      </div>

      {menuOpen && (
        <Zone onRetry={regenChrome}>
          <MenuPanel captureOpen={captureOpen}
            onCapture={() => (captureOpen ? setCaptureOpen(false) : openCapture())}
            a11y={a11y} onA11y={updateA11y} showHelp={showHelp} onHelp={toggleHelp}
            onSettings={() => goView('settings', 'plus')} />
        </Zone>
      )}

      {notice && (
        <p className="unified-notice" role="status" aria-live="polite">
          <span>{notice}</span>
          <button type="button" aria-label="Fermer ce message" onClick={() => setNotice('')}>×</button>
        </p>
      )}

      {/* Rail PC : mêmes 5 onglets que le mobile, groupes dépliés sous
          l'actif. Mobile : bottom nav 5 onglets + listes groupées.
          Zéro chip de navigation, une seule hiérarchie. */}
      {!mobile && (
      <nav className="unified-nav" aria-label="Navigation principale">
        <div className="unified-rail-brand">
          <span aria-hidden="true">🎛️</span>
          <span className="unified-rail-brand-text">
            <strong>CrewOS BeatCrew</strong>
            <small>Écouter, créer, en local</small>
          </span>
        </div>
        {TABS.map((t, i) => {
          const active = t.id === tabId;
          return (
            <div key={t.id} className="unified-rail-group">
              <button type="button" className={active ? 'on' : ''}
                aria-current={active ? 'page' : undefined}
                aria-expanded={active}
                title={`${t.label} (Alt+${i + 1})`}
                onClick={() => openTab(t.id)}>
                <span className="unified-rail-icon" aria-hidden="true">{t.icon}</span>
                <span className="unified-rail-text">
                  <span className="unified-rail-label">{t.label}</span>
                  <small>{t.sub}</small>
                </span>
              </button>
              {active && wide && t.groups.map((g) => (
                <div key={g.label} className="unified-subnav-rail" role="group" aria-label={`${t.label} : ${g.label}`}>
                  <p className="unified-rail-group-label">{g.label}</p>
                  {g.surfaces.map((sf) => {
                    const on = !listOpen && JSON.stringify(sf.surface) === JSON.stringify(surface);
                    return (
                      <button key={sf.label} type="button" className={on ? 'on' : ''}
                        aria-current={on ? 'page' : undefined}
                        disabled={!sessionReady && sf.surface.kind === 'beatcrew'}
                        title={!sessionReady && sf.surface.kind === 'beatcrew' ? 'Restauration du dernier projet en cours…' : undefined}
                        onClick={() => go(sf.surface, t.id)}>
                        <span className="unified-sub-label">{sf.label}</span>
                        <small>{!sessionReady && sf.surface.kind === 'beatcrew'
                          ? 'Restauration du dernier projet en cours…' : sf.sub}</small>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
      </nav>
      )}

      {/* Unique landmark main de la page (axe landmark-one-main, CI #16) :
          les surfaces embarquées (BeatCrew/CrewOS/Voice Lab) rendent un
          div/section, jamais un second main imbriqué. */}
      <main id="unified-main" className="unified-main" tabIndex={-1} ref={mainRef}>
      {captureOpen && (
        <Zone onRetry={regenChrome}>
          <CaptureForm text={captureText} error={captureError}
            onText={(v) => { setCaptureText(v); setCaptureError(''); }}
            onSubmit={saveCapture} onCancel={() => setCaptureOpen(false)} />
        </Zone>
      )}

      {showHelp && (
        <Zone onRetry={regenChrome} fallback={<Loading label="l’aide" />}>
          <HelpPanel onClose={() => setShowHelp(false)} />
        </Zone>
      )}

      {/* Restauration dite une seule fois (audit inf14) : sur l'accueil
          Écouter, DawHome la porte sous le titre ; ce bandeau ne sert
          que sur les autres écrans/listes, où rien ne la dit. */}
      {!sessionReady && (listOpen || surface.kind !== 'unified' || surface.id !== 'ecoute') && <p className="unified-state" role="status" aria-live="polite">Restauration de ton dernier projet… les surfaces Studio s’ouvrent dès qu’il est prêt.</p>}
      {/* Seule l'alerte auditive (sécurité, fermable) est globale.
          Onboarding, téléchargement et mise à jour vivent sur
          l'accueil Écouter, après le lecteur (audit vécu : empilement
          au premier lancement, bannières sur tous les onglets). */}
      <Zone onRetry={regenChrome}><HearingBanner /></Zone>
      {listOpen ? (
        <Zone onRetry={regenChrome} fallback={<Loading label={tab.label} />}>
          {/* key par onglet : le filtre d'un onglet ne doit pas vider la liste du suivant */}
          <TabList key={tab.id} tab={tab} current={surface} sessionReady={sessionReady} onGo={(s, id) => go(s, id)} />
        </Zone>
      ) : surface.kind === 'unified' && surface.id === 'ecoute' ? (
        <>
          <Zone onRetry={regenChrome}><AutoCrewBanner /></Zone>
          <Zone onRetry={regenChrome} fallback={<Loading label="ton lecteur" />}>
            <DawHome sessionReady={sessionReady}
              onGo={(s, d) => go(s, d)}
              onCreate={() => goView('agents', 'creer')}
              onCapture={openCapture}
              onOpenRecent={(id) => {
                void import('../state/session')
                  .then((m) => m.openStoredProject(id))
                  .then(() => goView('song', 'studio'))
                  .catch((e: unknown) => setNotice(`Projet non ouvert : ${errorFr(e)}. Tes autres projets locaux sont intacts.`));
              }} />
          </Zone>
          {/* Après le lecteur, pas avant : ouvrir → écouter d'abord.
              Téléchargement/mise à jour et onboarding ne vivent que
              sur cet accueil, jamais sur les autres onglets. */}
          <Zone onRetry={regenChrome}><ShellBanners /></Zone>
          {!onboarded && (
            <Zone onRetry={regenChrome}>
              <OnboardingPanel
                onCreate={() => { if (goView('agents', 'creer')) dismissOnboarding(); }}
                onCapture={() => { dismissOnboarding(); openCapture(); }}
                onStudio={() => { if (goView('sequencer', 'studio')) dismissOnboarding(); }}
                onDismiss={dismissOnboarding} />
            </Zone>
          )}
        </>
      ) : (
        <SurfaceBoundary key={surface.kind === 'crewos' ? 'crewos' : JSON.stringify(surface)} onRetry={() => setSurfaces(makeSurfaces())}>
          <Suspense fallback={<Loading label={tab.label} />}>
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
      )}
      </main>

      <div className="toasts" role="region" aria-label="Messages" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>
            <span className="toast-text">{t.text}</span>
            <button type="button" className="toast-close" aria-label="Fermer ce message" onClick={() => useBeatCrewStore.getState().dismissToast(t.id)}>×</button>
          </div>
        ))}
      </div>

      <Zone onRetry={regenChrome}><MiniTransport onAgents={() => goView('agents', 'creer')} /></Zone>

      {mobile && (
      <nav className="unified-bottom-nav" aria-label="Navigation principale">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tabId === t.id ? 'on' : ''}
            aria-current={tabId === t.id ? 'page' : undefined}
            onClick={() => openTab(t.id)}>
            <span aria-hidden="true">{t.icon}</span>{t.label}
          </button>
        ))}
      </nav>
      )}
    </div>
  );
}

export function UnifiedApp() {
  const [AiProvider, setAiProvider] = useState(makeAiProvider);
  return (
    <StoreProvider>
      {/* Boundary indispensable : un chunk AiProvider illisible ne doit pas
          laisser un écran blanc sans message. Réessayer RECRÉE le lazy
          (la promesse rejetée est en cache sur l'ancien, lot fiab2). */}
      <SurfaceBoundary onRetry={() => setAiProvider(makeAiProvider())}>
        {/* Pas d’écran blanc muet au boot (lot fiab5) : sur Xiaomi le
            chunk AiProvider peut prendre un moment, on le dit. */}
        <Suspense fallback={<Loading label="ton studio" />}>
          <AiProvider>
            <Shell />
          </AiProvider>
        </Suspense>
      </SurfaceBoundary>
    </StoreProvider>
  );
}
