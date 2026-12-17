/** CrewOS — coquille commune : navigation entre modules de l'écosystème. */
import { useStore } from './core/store';
import type { AppId } from './core/types';
import { APP_LABELS } from './core/types';
import Hub from './apps/Hub';
import SampleVault from './apps/SampleVault';
import IdeaCatcher from './apps/IdeaCatcher';
import MindCrew from './apps/MindCrew';
import AgentHub from './apps/AgentHub';
import ReleaseDeck from './apps/ReleaseDeck';
import EarLab from './apps/EarLab';
import SyncBridge from './apps/SyncBridge';
import AiGateway from './apps/AiGateway';
import { lazy, Suspense } from 'react';
const PhaseModule = lazy(() => import('./apps/PhaseModules'));
import { PHASE_MODULES } from './core/modules';
import { useEffect, useRef, useState } from 'react';
import { INTENTIONS, runAutonomousStudio, type AutonomyLevel } from './core/connectivity';
import { altDestinationIndex, foldSearchText, isTypingTarget } from '../unified/shortcuts';
import { loadLocalJson, persistLocalJson } from '../state/storage-alerts';
import { useStore as useBeatStore } from '../state/store';
import { crewosLabelFromLevel, levelFromCrewosLabel, readAutonomyFlags, writeAutonomyFlags } from '../integration/autonomy-source';
import { CrewMini } from '../unified/CrewMini';

const NAV: { id: AppId; emoji: string }[] = [
  { id: 'hub', emoji: '🎛️' },
  { id: 'samplevault', emoji: '🎚️' },
  { id: 'ideacatcher', emoji: '💡' },
  { id: 'mindcrew', emoji: '🧠' },
  { id: 'agenthub', emoji: '🤖' },
  { id: 'releasedeck', emoji: '🚀' },
  { id: 'earlab', emoji: '👂' },
  { id: 'syncbridge', emoji: '🔗' },
  { id: 'aigateway', emoji: '✨' },
];

export default function App({ embeddedRoute, hideSidebar = false, onRouteChange }: {
  embeddedRoute?: AppId;
  hideSidebar?: boolean;
  /** La coquille unifiée suit la navigation interne (cartes du Hub…) au
   * lieu de la combattre : sans ça, taper un module depuis la vue
   * d'ensemble ramenait aussitôt au Hub (verdict terrain 2026-12-16). */
  onRouteChange?: (app: AppId) => void;
} = {}) {
  const { route, navigate, state, dispatch, undo, canUndo } = useStore();
  // embeddedRoute = destination demandée par la coquille (sous-nav, recherche).
  // On ne l'applique que lorsqu'elle CHANGE : la navigation interne
  // (cartes Modules, stats, inbox…) doit pouvoir quitter la vue d'ensemble
  // et y revenir par la sous-nav, sans être ramenée de force.
  const lastEmbeddedRef = useRef<AppId | undefined>(undefined);
  useEffect(() => {
    if (embeddedRoute && embeddedRoute !== lastEmbeddedRef.current) {
      lastEmbeddedRef.current = embeddedRoute;
      if (route.app !== embeddedRoute) navigate(embeddedRoute);
    }
  }, [embeddedRoute, route.app, navigate]);
  useEffect(() => { onRouteChange?.(route.app); }, [route.app, onRouteChange]);
  const [a11y, setA11y] = useState<{ large?: boolean; motion?: boolean; contrast?: boolean }>(() => {
    const raw = loadLocalJson<unknown>('crewos-a11y', {}, { label: 'les réglages d’accessibilité CrewOS' });
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? raw as { large?: boolean; motion?: boolean; contrast?: boolean } : {};
  });
  // Source unique autonomie (autonomy-source) : niveau = réglages
  // BeatCrew, kill/pause = flags partagés. Le minuteur ci-dessous et la
  // crew à l'ouverture obéissent donc au même coupe-circuit.
  const autonomyLevel = useBeatStore((s) => s.settings.autonomyLevel);
  const autonomy = crewosLabelFromLevel(autonomyLevel) as AutonomyLevel;
  const setAutonomy = (v: AutonomyLevel) => {
    const n = levelFromCrewosLabel(v);
    if (n !== null) useBeatStore.getState().setSettings({ autonomyLevel: n as 0 | 1 | 2 | 3 | 4 });
  };
  const [killSwitch, setKillSwitchState] = useState(() => readAutonomyFlags().killSwitch);
  const [paused] = useState(() => readAutonomyFlags().paused);
  const setKillSwitch = (v: boolean) => {
    setKillSwitchState(v);
    writeAutonomyFlags({ killSwitch: v, paused: v ? true : undefined });
    if (v) {
      useBeatStore.getState().setSettings({ autoCrew: false });
      useBeatStore.getState().setAutoCrew({ status: 'off', message: 'Kill switch actif : toute autonomie est arrêtée, y compris la crew à l’ouverture.' });
    }
  };
  useEffect(() => { persistLocalJson('crewos-a11y', a11y, 'les réglages d’accessibilité CrewOS'); }, [a11y]);
  // Raccourcis CrewOS. En fusionné (hideSidebar), Ctrl+K et Alt+chiffre
  // appartiennent à la coquille unifiée : on ne garde que Ctrl+Z (undo
  // workspace), jamais pendant une saisie (le Ctrl+Z du champ doit
  // annuler le texte, pas tout le workspace), et Ctrl+Shift+Z ne doit
  // pas déclencher un undo (pas de redo workspace).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyZ' && !e.shiftKey && !isTypingTarget(e.target)) { e.preventDefault(); undo(); return; }
      if (hideSidebar) return;
      if (mod && e.code === 'KeyK') { e.preventDefault(); document.getElementById('nav-search')?.focus(); return; }
      if (e.altKey && !mod && !isTypingTarget(e.target)) {
        const idx = altDestinationIndex(e.code);
        if (idx === 0) navigate('hub');
        else if (idx === 1) navigate('samplevault');
        else if (idx === 2) navigate('agentos');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, navigate, hideSidebar]);
  useEffect(() => {
    if (autonomy !== 'autonome créatif' && autonomy !== 'autonome studio') return;
    if (killSwitch || paused) return;
    const timer = window.setInterval(() => {
      if (document.hidden || !navigator.onLine) return;
      const result = runAutonomousStudio(state, { level: autonomy, online: navigator.onLine, killSwitch });
      if (result.ok) dispatch({ type: 'workspace/replace', state: result.state, message: result.reason });
    }, 60000);
    return () => window.clearInterval(timer);
  }, [autonomy, killSwitch, paused, state, dispatch]);
  const [navQuery, setNavQuery] = useState('');
  const unread = state.inbox.filter((m) => !m.read).length;

  // Contrôles CrewOS partagés sidebar / barre embarquée : en fusionné, la
  // sidebar est masquée mais undo, accessibilité, autonomie et kill
  // switch doivent rester accessibles (ils l'étaient seulement ici).
  const controls = (
    <>
      <details className="sidebar-settings">
        <summary>Accessibilité et autonomie</summary>
        <label className="check"><input type="checkbox" checked={Boolean(a11y.large)} onChange={(e) => setA11y({ ...a11y, large: e.target.checked })} /> Texte agrandi</label>
        <label className="check"><input type="checkbox" checked={Boolean(a11y.motion)} onChange={(e) => setA11y({ ...a11y, motion: e.target.checked })} /> Réduire animations</label>
        <label className="check"><input type="checkbox" checked={Boolean(a11y.contrast)} onChange={(e) => setA11y({ ...a11y, contrast: e.target.checked })} /> Contraste renforcé</label>
        <label>Autonomie du studio
          <select value={autonomy} onChange={(e) => setAutonomy(e.target.value as AutonomyLevel)}>
            <option value="manuel">Manuel</option><option value="assisté">Assisté</option>
            <option value="autonome créatif">Autonome créatif</option><option value="autonome studio">Autonome studio</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={killSwitch} onChange={(e) => setKillSwitch(e.target.checked)} /> Coupe-circuit autonomie{killSwitch ? ' (actif : autonomie coupée)' : ''}</label>
        <p className="muted small">Arrière-plan web : minuteur au premier plan seulement. Android/Windows natifs à valider sur appareils. {hideSidebar ? 'Raccourci CrewOS : Ctrl+Z (annuler). Recherche et sections : Ctrl+K, Alt+1…9/0.' : 'Raccourcis Ctrl+K, Ctrl+Z, Alt+1/2/3.'}</p>
      </details>
      <button type="button" className="btn small ghost" disabled={!canUndo} onClick={undo}
        title={canUndo ? 'Annuler la dernière action CrewOS (Ctrl+Z)' : 'Rien à annuler'}>↩ Annuler</button>
    </>
  );

  const crewMain = (<>
        {route.app === 'hub' && <Hub />}
        {route.app === 'samplevault' && <SampleVault />}
        {route.app === 'ideacatcher' && <IdeaCatcher />}
        {route.app === 'mindcrew' && <MindCrew />}
        {route.app === 'agenthub' && <AgentHub />}
        {route.app === 'releasedeck' && <ReleaseDeck />}
        {route.app === 'earlab' && <EarLab />}
        {route.app === 'syncbridge' && <SyncBridge />}
        {route.app === 'aigateway' && <AiGateway />}
        {PHASE_MODULES.some((m) => m.id === route.app) && <Suspense fallback={<p role="status">Chargement du module…</p>}><PhaseModule appId={route.app} /></Suspense>}
      </>);
  return (
    <div className={`shell${hideSidebar ? ' shell-embedded' : ''}${a11y.large ? ' a11y-large' : ''}${a11y.motion ? ' a11y-reduce-motion' : ''}${a11y.contrast ? ' a11y-contrast' : ''}`}>
      {!hideSidebar && (<nav className="sidebar" aria-label="Modules CrewOS">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">🎛️</span>
          <span className="brand-name">CrewOS</span>
          <span className="brand-sub">studio interconnecté</span>
        </div>
        <ul className="nav-list">
          {NAV.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`nav-item${route.app === item.id ? ' active' : ''}`}
                aria-current={route.app === item.id ? 'page' : undefined}
                onClick={() => navigate(item.id)}
              >
                <span aria-hidden="true">{item.emoji}</span>
                <span className="nav-label">{APP_LABELS[item.id]}</span>
                {item.id === 'hub' && unread > 0 && (
                  <span className="badge" aria-label={`${unread} messages non lus`}>{unread}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <div className="intentions" aria-label="Navigation par intention">
          {INTENTIONS.map((intent) => (
            <button key={intent.id} type="button" className="btn small ghost" onClick={() => navigate(intent.apps[0]!)}>
              {intent.label}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="nav-search">Filtrer les modules</label>
        <input id="nav-search" type="search" placeholder="Filtrer les modules…" value={navQuery} onChange={(e) => setNavQuery(e.target.value)} />
        <div className="nav-groups">
          {[...new Set(PHASE_MODULES.map((m) => m.family))].map((family) => (
            <section key={family} aria-label={family}><h2>{family}</h2><ul className="nav-list">
              {PHASE_MODULES.filter((m) => m.family === family && foldSearchText(APP_LABELS[m.id]).includes(foldSearchText(navQuery.trim()))).map((m) => (
                <li key={m.id}><button type="button" className={`nav-item${route.app === m.id ? ' active' : ''}`}
                  aria-current={route.app === m.id ? 'page' : undefined} onClick={() => navigate(m.id)}>
                  <span aria-hidden="true">{m.emoji}</span><span className="nav-label">{APP_LABELS[m.id]}</span>
                </button></li>))}
            </ul></section>))}
        </div>
        {controls}
        <p className="sidebar-foot">
          Local-first · hybride IA
          <br />
          Pont BeatCrew : CrewLink v1
        </p>
      </nav>)}

      {hideSidebar && (
        <div className="embedded-bar" role="region" aria-label="Contrôles CrewOS">
          <strong className="embedded-title">{APP_LABELS[route.app]}</strong>
          {unread > 0 && <span className="badge" aria-label={`${unread} messages non lus`}>{unread} non lu{unread > 1 ? 's' : ''}</span>}
          {killSwitch && <span className="badge" role="status">Coupe-circuit actif</span>}
          <CrewMini onOpen={() => navigate('agenthub')} />
          {controls}
        </div>
      )}
      {/* hideSidebar = embarqué dans la coquille unifiée, qui porte déjà
          l'unique landmark main : div ici, main en CrewOS autonome. */}
      {hideSidebar ? (
        <div className="main">{crewMain}</div>
      ) : (
        <main className="main">{crewMain}</main>
      )}

    </div>
  );
}
