import { Component, Suspense, lazy, useEffect, useRef, type ReactNode } from 'react';
import { useStore, type View } from '../state/store';
import { stopCrew } from '../state/session';
import { Icon, Logo } from './Icon';
import { DEMO, onNativeDeepLink } from '../platform';
import { Transport, togglePlay } from './Transport';
import { AgentsView } from './views/AgentsView';
import './views/studio-b.css';

// Code-splitting (audit P2) : seule la vue d'accueil (Agents, la vue par
// défaut) est dans le chunk d'entrée. Les autres écrans sont des chunks
// séparés, chargés à leur première ouverture ; ce sont des fichiers locaux
// de dist/, donc chargeables hors ligne sur Android (Capacitor) comme en
// file:// (Electron), avec la même base relative './' que le reste.
const SequencerView = lazy(() => import('./views/SequencerView').then((m) => ({ default: m.SequencerView })));
const PianoRollView = lazy(() => import('./views/PianoRollView').then((m) => ({ default: m.PianoRollView })));
const PadsView = lazy(() => import('./views/PadsView').then((m) => ({ default: m.PadsView })));
const SamplerView = lazy(() => import('./views/SamplerView').then((m) => ({ default: m.SamplerView })));
const MixerView = lazy(() => import('./views/MixerView').then((m) => ({ default: m.MixerView })));
const SongView = lazy(() => import('./views/SongView').then((m) => ({ default: m.SongView })));
const VersionsLiveView = lazy(() => import('./views/VersionsLiveView').then((m) => ({ default: m.VersionsLiveView })));
const ProjectView = lazy(() => import('./views/ProjectView').then((m) => ({ default: m.ProjectView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));
const CrewOSView = lazy(() => import('./views/CrewOSView').then((m) => ({ default: m.CrewOSView })));
const StudioOSView = lazy(() => import('./views/StudioOSView').then((m) => ({ default: m.StudioOSView })));

/**
 * Five destinations, as mobile guidelines recommend (Material 3: three to
 * five in a bottom bar), the editors grouped under Studio and the settings
 * under Projet. Every screen keeps its place in its group.
 */
interface Screen {
  id: View;
  label: string;
  icon: string;
  /** the screen's title, read first by screen readers */
  title: string;
}
interface Group {
  id: string;
  label: string;
  icon: string;
  screens: Screen[];
}
export const GROUPS: Group[] = [
  { id: 'create', label: 'Créer', icon: 'agents', screens: [{ id: 'agents', label: 'Agents', icon: 'agents', title: 'Créer avec les agents' }] },
  {
    id: 'studio',
    label: 'Studio',
    icon: 'grid',
    screens: [
      { id: 'sequencer', label: 'Séquenceur', icon: 'grid', title: 'Séquenceur' },
      { id: 'pianoroll', label: 'Piano roll', icon: 'piano', title: 'Piano roll' },
      { id: 'pads', label: 'Pads', icon: 'pads', title: 'Pads' },
      { id: 'sampler', label: 'Sampler', icon: 'wave', title: 'Sampler' },
      { id: 'versions', label: 'Versions & Live', icon: 'vinyl', title: 'A/B aveugle, signature, stems, remix et live' },
    ],
  },
  { id: 'song', label: 'Morceau', icon: 'timeline', screens: [{ id: 'song', label: 'Morceau', icon: 'timeline', title: 'Structure du morceau' }] },
  { id: 'mix', label: 'Mix', icon: 'sliders', screens: [{ id: 'mixer', label: 'Mixeur', icon: 'sliders', title: 'Mixage et mastering' }] },
  {
    id: 'project',
    label: 'Projet',
    icon: 'folder',
    screens: [
      { id: 'project', label: 'Projet', icon: 'folder', title: 'Projet, exports et imports' },
      { id: 'crewos', label: 'CrewOS', icon: 'layers', title: 'Pont CrewOS : SampleVault, idées, cerveau et agents' },
      { id: 'studio', label: 'Studio OS', icon: 'bolt', title: 'Autonomie, intelligence locale, sonorité, Spotify et plateforme' },
      { id: 'settings', label: 'Réglages', icon: 'settings', title: 'Réglages' },
    ],
  },
];

/** Navigation interne Studio (direction B) : les écrans de création,
 *  Morceau et Mix inclus, actif toujours visible. Les groupes de la
 *  barre principale (Alt+1..5, mémoire du dernier écran) ne changent pas. */
const STUDIO_TABS: Screen[] = [
  { id: 'sequencer', label: 'Séquenceur', icon: 'grid', title: 'Séquenceur' },
  { id: 'pads', label: 'Pads', icon: 'pads', title: 'Pads' },
  { id: 'pianoroll', label: 'Piano', icon: 'piano', title: 'Piano roll' },
  { id: 'sampler', label: 'Sampler', icon: 'wave', title: 'Sampler' },
  { id: 'song', label: 'Morceau', icon: 'timeline', title: 'Structure du morceau' },
  { id: 'mixer', label: 'Mix', icon: 'sliders', title: 'Mixage et mastering' },
  { id: 'versions', label: 'Versions & Live', icon: 'vinyl', title: 'A/B aveugle, signature, stems, remix et live' },
];

const groupOf = (view: View): Group => GROUPS.find((g) => g.screens.some((x) => x.id === view)) ?? GROUPS[0];
/** the last screen seen in each group, to come back to it */
const lastScreen = new Map<string, View>();

function goGroup(g: Group): void {
  useStore.getState().setView(lastScreen.get(g.id) ?? g.screens[0].id);
}

/** Pendant le chargement d'un écran paresseux : même spinner que l'indicateur d'activité. */
function ViewLoading() {
  return (
    <div className="view" role="status" aria-live="polite">
      <div className="row">
        <span className="spinner" aria-hidden="true" />
        Chargement de l’écran…
      </div>
    </div>
  );
}

/**
 * Filet pour un chunk d'écran qui ne se charge pas (installation abîmée,
 * fichier manquant) : un message clair et un rechargement, plutôt qu'un
 * écran blanc. Le projet ouvert est autosauvegardé, rien n'est perdu.
 */
class ViewErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="view" role="alert">
        <p>Cet écran n’a pas pu se charger. Ton projet est enregistré sur l’appareil.</p>
        <div className="row">
          <button className="btn" onClick={() => window.location.reload()}>Recharger l’app</button>
        </div>
      </div>
    );
  }
}

function CurrentView({ view }: { view: View }) {
  switch (view) {
    case 'agents':
      return <AgentsView />;
    case 'sequencer':
      return <SequencerView />;
    case 'pianoroll':
      return <PianoRollView />;
    case 'pads':
      return <PadsView />;
    case 'sampler':
      return <SamplerView />;
    case 'mixer':
      return <MixerView />;
    case 'song':
      return <SongView />;
    case 'versions':
      return <VersionsLiveView />;
    case 'project':
      return <ProjectView />;
    case 'crewos':
      return <CrewOSView />;
    case 'studio':
      return <StudioOSView />;
    case 'settings':
      return <SettingsView />;
  }
}

export function App({ embedded = false }: { embedded?: boolean } = {}) {
  const view = useStore((s) => s.view);
  const busy = useStore((s) => s.busy);
  const busyLabel = useStore((s) => s.busyLabel);
  const mainRef = useRef<HTMLElement>(null);

  // every screen opens at its top (the scroll area is shared)
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [view]);

  // Deep links CrewOS/Xiaomi/Spotify : navigation ou brief prérempli seulement.
  // Aucune mutation, publication, lecture ou suppression automatique.
  useEffect(() => onNativeDeepLink((url) => {
    void import('../integration/studio-os').then(({ parseBeatCrewDeepLink }) => {
      const link = parseBeatCrewDeepLink(url);
      const st = useStore.getState();
      if (!link) {
        // Callback Spotify : préserver code+state pour l'échange PKCE
        // explicite dans TasteBridge (aucun échange automatique).
        if (url.startsWith('beatcrew://spotify-callback')) {
          try { localStorage.setItem('spotify-callback-url', url.slice(0, 4096)); } catch { /* stockage indisponible */ }
          st.setView('crewos');
          st.toast('Retour Spotify reçu : import automatique dans CrewOS → TasteBridge.');
        }
        return;
      }
      if (link.action === 'open-crewos') st.setView('crewos');
      else if (link.action === 'open-project') st.setView('project');
      else if (link.action === 'brief') {
        st.setPendingBrief({ prompt: link.label ?? 'Brief reçu via CrewOS' });
        st.setView('agents');
      } else st.setView('studio');
      st.toast(link.label ? `Lien BeatCrew reçu : ${link.label}` : 'Lien BeatCrew reçu, aucune action automatique.');
    });
  }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // un composant a déjà pris la touche (piano roll…)
      const target = e.target as HTMLElement;
      const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable;
      // Espace active le bouton/lien focalisé : le raccourci lecture ne doit
      // pas le lui voler (audit X1), il ne vaut que hors élément interactif
      const interactive = target.closest('button, a, summary, [role="button"]') !== null;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyZ' && !e.shiftKey && !typing) {
        e.preventDefault();
        useStore.getState().undo();
      } else if (mod && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) && !typing) {
        e.preventDefault();
        useStore.getState().redo();
      } else if (e.code === 'Space' && !typing && !interactive && useStore.getState().view !== 'pads') {
        e.preventDefault();
        void togglePlay();
      } else if (!embedded && e.altKey && !mod && !typing && /^Digit[1-5]$/.test(e.code)) {
        // Alt+1..5: the five destinations — standalone only. Embedded in
        // the unified shell, Alt+digit belongs to the unified navigation
        // (both shells navigating at once was the conflict).
        e.preventDefault();
        goGroup(GROUPS[Number(e.code.slice(5)) - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [embedded]);

  // Embarqué dans la coquille unifiée, le landmark main est celui de la
  // coquille (#unified-main) : ici un simple div, sinon deux mains
  // imbriqués (axe landmark-one-main/no-duplicate, CI #16).
  const MainTag = embedded ? 'div' : 'main';
  const group = groupOf(view);
  const screen = group.screens.find((x) => x.id === view) ?? group.screens[0];
  lastScreen.set(group.id, view);

  return (
    <div className={`app${embedded ? ' embedded' : ''}`}>
      <a className="skip" href="#main">Aller au contenu</a>
      {!embedded && <div className="logo"><Logo /></div>}
      {/* Embarqué dans la coquille unifiée : UN seul transport, celui du
          bas de la coquille (pattern, Tap, position, métronome y vivent).
          La topbar interne ne sert qu'en BeatCrew autonome. */}
      {!embedded && (
        <header className="topbar">
          <Transport />
        </header>
      )}
      {!embedded && (<nav className="nav" aria-label="Navigation principale">
        {GROUPS.map((g, i) => (
          <button key={g.id} className={group.id === g.id ? 'on' : ''} onClick={() => goGroup(g)} aria-current={group.id === g.id ? 'page' : undefined} title={`${g.label} (Alt+${i + 1})`}>
            <Icon name={g.icon} />
            {g.label}
          </button>
        ))}
      </nav>)}
      <MainTag className="main" ref={(el: HTMLElement | null) => { mainRef.current = el; }} id="main" tabIndex={-1}>
        <h1 className="sr-only">{screen.title}</h1>
        {/* Embarqué : le rail PC / les chips mobile sont la seule
            navigation (tous ces écrans y sont, Pont CrewOS compris).
            Onglets internes seulement en BeatCrew autonome. */}
        {!embedded && (STUDIO_TABS.some((x) => x.id === view) ? (
          <nav className="sb-tabs" aria-label="Studio">
            {STUDIO_TABS.map((x) => (
              <button key={x.id} className="sb-tab" aria-current={x.id === view ? 'page' : undefined} onClick={() => useStore.getState().setView(x.id)}>
                <Icon name={x.icon} />
                {x.label}
              </button>
            ))}
          </nav>
        ) : group.screens.length > 1 && (
          <nav className="subnav" aria-label={group.label}>
            {group.screens.map((x) => (
              <button key={x.id} aria-current={x.id === view ? 'page' : undefined} onClick={() => useStore.getState().setView(x.id)}>
                <Icon name={x.icon} />
                {x.label}
              </button>
            ))}
          </nav>
        ))}
        {DEMO && (
          <div className="demo-banner">
            Démo web : les agents locaux, le séquenceur, le piano roll, les pads, le sampler (import de sons, digger) et le mixeur marchent ici. Exports, micro et agents Claude sont dans l’app Android et Windows.
          </div>
        )}
        <ViewErrorBoundary key={view}>
          <Suspense fallback={<ViewLoading />}>
            <CurrentView view={view} />
          </Suspense>
        </ViewErrorBoundary>
      </MainTag>
      {busy && view !== 'agents' && (
        <div className="busy" role="status">
          <span className="spinner" />
          {busyLabel}
          <button className="btn small" onClick={() => stopCrew()}>Arrêter</button>
        </div>
      )}
      {/* Toasts rendus par la coquille unifiée (visibles partout). */}
    </div>
  );
}
