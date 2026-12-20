import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore, type View } from '../state/store';
import { stopCrew } from '../state/session';
import { DEMO, onNativeDeepLink } from '../platform';
import { togglePlay } from './Transport';
// Styles Studio/Créer avec cette surface paresseuse (lot fiab5) :
// avant agents-crew.css/studio-b.css comme quand ils vivaient dans
// l’entrée, cascade inchangée, graphe initial allégé.
import './studio.css';
import { AgentsView } from './views/AgentsView';
import './views/studio-b.css';
import { Btn } from './Chip';

// Code-splitting (audit P2) : seule la vue d'accueil (Agents, la vue par
// défaut) est dans le chunk d'entrée. Les autres écrans sont des chunks
// séparés, chargés à leur première ouverture ; ce sont des fichiers locaux
// de dist/, donc chargeables hors ligne sur Android (Capacitor) comme en
// file:// (Electron), avec la même base relative './' que le reste.
// Fabriques recréables (lot inf12, même cause que fiab2 côté coquille) :
// React.lazy met en cache la promesse rejetée — avec des lazy figés au
// niveau module, un chunk d'écran mort restait mort jusqu'au rechargement
// complet, le « Réessayer » de la coquille n'y changeait rien (le module
// App est en cache, ses lazy internes aussi). Réessayer recrée les vues.
function makeViews() {
  return {
    SequencerView: lazy(() => import('./views/SequencerView').then((m) => ({ default: m.SequencerView }))),
    PianoRollView: lazy(() => import('./views/PianoRollView').then((m) => ({ default: m.PianoRollView }))),
    PadsView: lazy(() => import('./views/PadsView').then((m) => ({ default: m.PadsView }))),
    SamplerView: lazy(() => import('./views/SamplerView').then((m) => ({ default: m.SamplerView }))),
    MixerView: lazy(() => import('./views/MixerView').then((m) => ({ default: m.MixerView }))),
    SongView: lazy(() => import('./views/SongView').then((m) => ({ default: m.SongView }))),
    VersionsLiveView: lazy(() => import('./views/VersionsLiveView').then((m) => ({ default: m.VersionsLiveView }))),
    ProjectView: lazy(() => import('./views/ProjectView').then((m) => ({ default: m.ProjectView }))),
    SettingsView: lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))),
    CrewOSView: lazy(() => import('./views/CrewOSView').then((m) => ({ default: m.CrewOSView }))),
    StudioOSView: lazy(() => import('./views/StudioOSView').then((m) => ({ default: m.StudioOSView }))),
  };
}
type Views = ReturnType<typeof makeViews>;

/**
 * Five destinations, as mobile guidelines recommend (Material 3: three to
 * five in a bottom bar), the editors grouped under Studio and the settings
 * under Projet. Every screen keeps its place in its group.
 */
interface Screen {
  id: View;
  /** the screen's title, read first by screen readers */
  title: string;
}
interface Group {
  id: string;
  screens: Screen[];
}
export const GROUPS: Group[] = [
  { id: 'create', screens: [{ id: 'agents', title: 'Créer avec les agents' }] },
  {
    id: 'studio',
    screens: [
      { id: 'sequencer', title: 'Séquenceur' },
      { id: 'pianoroll', title: 'Piano roll' },
      { id: 'pads', title: 'Pads' },
      { id: 'sampler', title: 'Sampler' },
      { id: 'versions', title: 'A/B aveugle, signature, stems, remix et live' },
    ],
  },
  { id: 'song', screens: [{ id: 'song', title: 'Structure du morceau' }] },
  { id: 'mix', screens: [{ id: 'mixer', title: 'Mixage et mastering' }] },
  {
    id: 'project',
    screens: [
      { id: 'project', title: 'Projet, exports et imports' },
      { id: 'crewos', title: 'Pont CrewOS : SampleVault, idées, cerveau et agents' },
      { id: 'studio', title: 'Autonomie, intelligence locale, sonorité, Spotify et plateforme' },
      { id: 'settings', title: 'Réglages' },
    ],
  },
];

const groupOf = (view: View): Group => GROUPS.find((g) => g.screens.some((x) => x.id === view)) ?? GROUPS[0];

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
class ViewErrorBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="view" role="alert">
        <p>Cet écran n’a pas pu se charger. Ton projet est enregistré sur l’appareil.</p>
        <div className="row wrap">
          {/* Sortie sans tout recharger (lot fiab5) : Créer est dans le
              chunk principal, il s’ouvre même si un écran paresseux est mort. */}
          <Btn cls="primary" onClick={() => { this.setState({ failed: false }); this.props.onRetry(); }}>Réessayer cet écran</Btn>
          <Btn onClick={() => useStore.getState().setView('agents')}>Retour à Créer</Btn>
          <Btn onClick={() => window.location.reload()}>Recharger l’app</Btn>
        </div>
      </div>
    );
  }
}

function CurrentView({ view, views }: { view: View; views: Views }) {
  switch (view) {
    case 'agents':
      return <AgentsView />;
    case 'sequencer':
      return <views.SequencerView />;
    case 'pianoroll':
      return <views.PianoRollView />;
    case 'pads':
      return <views.PadsView />;
    case 'sampler':
      return <views.SamplerView />;
    case 'mixer':
      return <views.MixerView />;
    case 'song':
      return <views.SongView />;
    case 'versions':
      return <views.VersionsLiveView />;
    case 'project':
      return <views.ProjectView />;
    case 'crewos':
      return <views.CrewOSView />;
    case 'studio':
      return <views.StudioOSView />;
    case 'settings':
      return <views.SettingsView />;
  }
}

export function App({ embedded = false }: { embedded?: boolean } = {}) {
  const view = useStore((s) => s.view);
  const busy = useStore((s) => s.busy);
  const busyLabel = useStore((s) => s.busyLabel);
  const busyPhase = useStore((s) => s.busyPhase);
  const mainRef = useRef<HTMLElement>(null);
  const [views, setViews] = useState(makeViews);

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

  return (
    <div className={`app${embedded ? ' embedded' : ''}`}>
      {/* Embarqué : le skip link de la coquille (#unified-main) fait
          foi ; celui-ci doublait « Aller au contenu » au clavier sur
          chaque écran BeatCrew (audit inf21, navigation doublée). */}
      {!embedded && <a className="skip" href="#main">Aller au contenu</a>}
      <MainTag className="main" ref={(el: HTMLElement | null) => { mainRef.current = el; }} id="main" tabIndex={-1}>
        <h1 className="sr-only">{screen.title}</h1>
        {/* Embarqué : le rail PC / les chips mobile sont la seule
            navigation (tous ces écrans y sont, Pont CrewOS compris).
            Onglets internes seulement en BeatCrew autonome. */}
        {DEMO && (
          <div className="demo-banner">
            Démo web : les agents locaux, le séquenceur, le piano roll, les pads, le sampler (import de sons, digger) et le mixeur marchent ici. Exports, micro et agents Claude sont dans l’app Android et Windows.
          </div>
        )}
        <ViewErrorBoundary key={view} onRetry={() => setViews(makeViews())}>
          <Suspense fallback={<ViewLoading />}>
            <CurrentView view={view} views={views} />
          </Suspense>
        </ViewErrorBoundary>
      </MainTag>
      {busy && view !== 'agents' && (
        <div className="busy" role="status">
          <span className="spinner" />
          {busyPhase || busyLabel}
          <Btn cls="small" onClick={() => stopCrew()}>Arrêter</Btn>
        </div>
      )}
      {/* Toasts rendus par la coquille unifiée (visibles partout). */}
    </div>
  );
}
