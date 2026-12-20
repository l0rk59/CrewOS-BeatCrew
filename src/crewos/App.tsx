/** CrewOS — coquille commune : navigation entre modules de l'écosystème. */
// Styles scopés .crewos-scope, chargés avec cette surface paresseuse
// (avant : dans le CSS d'entrée, payés dès l'écran Écouter, lot fiab4).
import './styles.css';
import { useStore } from './core/store';
import { APP_LABELS, type AppId } from './core/types';
import Hub from './apps/Hub';
import { AutonomyOptions } from './apps/shared';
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
import { runAutonomousStudio, type AutonomyLevel } from './core/connectivity';
import { isTypingTarget } from '../unified/shortcuts';
import { loadLocalJson, persistLocalJson } from '../state/storage-alerts';
import { useStore as useBeatStore } from '../state/store';
import { crewosLabelFromLevel, levelFromCrewosLabel, readAutonomyFlags, writeAutonomyFlags } from '../integration/autonomy-source';
import { CrewMini } from '../unified/CrewMini';
import { Btn } from '../ui/Chip';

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
      if (mod && e.code === 'KeyZ' && !e.shiftKey && !isTypingTarget(e.target)) { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo]);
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
            <AutonomyOptions/>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={killSwitch} onChange={(e) => setKillSwitch(e.target.checked)} /> Coupe-circuit autonomie{killSwitch ? ' (actif : autonomie coupée)' : ''}</label>
        <p className="muted small">Arrière-plan web : minuteur au premier plan seulement. Android/Windows natifs à valider sur appareils. 'Raccourci CrewOS : Ctrl+Z (annuler). Recherche et sections : Ctrl+K, Alt+1…9/0.'</p>
      </details>
      <Btn cls="small ghost" disabled={!canUndo} onClick={undo}
        title={canUndo ? 'Annuler la dernière action CrewOS (Ctrl+Z)' : 'Rien à annuler'}>↩ Annuler</Btn>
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
        {PHASE_MODULES.some((m) => m.id === route.app) && <Suspense fallback={<div className="page module-loading"><header className="page-head"><h1>{APP_LABELS[route.app]}</h1><p role="status">Chargement du module…</p></header></div>}><PhaseModule appId={route.app} /></Suspense>}
      </>);
  return (
    <div className={`shell${hideSidebar ? ' shell-embedded' : ''}${a11y.large ? ' a11y-large' : ''}${a11y.motion ? ' a11y-reduce-motion' : ''}${a11y.contrast ? ' a11y-contrast' : ''}`}>
      {(
        <div className="embedded-bar" role="region" aria-label="Contrôles CrewOS">
          {unread > 0 && <span className="badge">{unread} non lu{unread > 1 ? 's' : ''}</span>}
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
