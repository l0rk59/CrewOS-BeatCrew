/** Hub — vue d'ensemble de l'écosystème, inbox, activité. La recherche
 * globale vit dans la coquille unifiée (pas de doublon ici, lot C). */
import { useState } from 'react';
import { useStore } from '../core/store';
import { proactiveSuggestions } from '../core/agentos';
import type { AppId } from '../core/types';
import { APP_LABELS } from '../core/types';
import { EmptyState, downloadFile, formatDate } from './shared';
import { redactDiagnostics } from '../core/platform';
import { PHASE_MODULES } from '../core/modules';
import {
  WORKFLOW_TEMPLATES, activeLearningQuestion, agentEvaluation, auditConnectivity,
  backupPlan, buildWorkflowState, dashboardInsights, musicXmlForNotes,
  openFormatsManifest, privacyInventory, rightsCsv,
} from '../core/connectivity';
import { DEFAULT_STORAGE_BUDGET, cleanupSuggestions, selectiveSyncPlan, storageDashboard } from '../core/storageIntel';

export const APP_REGISTRY: { id: AppId; emoji: string; tagline: string }[] = [
  { id: 'samplevault', emoji: '🎚️', tagline: 'Ta banque de sons intelligente' },
  { id: 'ideacatcher', emoji: '💡', tagline: 'Capture tes idées avant qu’elles fuient' },
  { id: 'mindcrew', emoji: '🧠', tagline: 'Second cerveau musical lié' },
  { id: 'agenthub', emoji: '🤖', tagline: '12 agents spécialisés à consulter' },
  { id: 'releasedeck', emoji: '🚀', tagline: 'Pilote tes sorties' },
  { id: 'earlab', emoji: '👂', tagline: 'Entraîne ton oreille' },
  { id: 'syncbridge', emoji: '🔗', tagline: 'Fichiers partagés, pont BeatCrew' },
  { id: 'aigateway', emoji: '🧠', tagline: 'IA gratuites, mode hybride local/cloud' },
  ...PHASE_MODULES.map((m) => ({ id: m.id, emoji: m.emoji, tagline: m.tagline })),
];

const CORE_IDS = new Set(['samplevault', 'ideacatcher', 'mindcrew', 'agenthub', 'releasedeck', 'earlab', 'syncbridge', 'aigateway']);
const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function Hub() {
  const { state, dispatch, navigate } = useStore();
  const [filter, setFilter] = useState('');
  const unread = state.inbox.filter((m) => !m.read).length;
  const insights = dashboardInsights(state);
  const audit = auditConnectivity(state);
  const backup = backupPlan(state);
  const privacy = privacyInventory(state);
  const evaluations = agentEvaluation(state).slice(0, 5);
  const learningQuestion = activeLearningQuestion(state);
  const storage = storageDashboard(state, DEFAULT_STORAGE_BUDGET);
  const cleanup = cleanupSuggestions(state);
  const syncPlan = selectiveSyncPlan(state, { wifi: navigator.onLine, charging: false, includeCold: false });

  const stats: { label: string; value: number; app: AppId }[] = [
    { label: 'Samples', value: state.samples.length, app: 'samplevault' },
    { label: 'Idées', value: state.ideas.length, app: 'ideacatcher' },
    { label: 'Notes', value: state.notes.length, app: 'mindcrew' },
    { label: 'Tâches agent', value: state.tasks.length, app: 'agenthub' },
    { label: 'Releases', value: state.releases.length, app: 'releasedeck' },
    { label: 'Fichiers partagés', value: state.files.length, app: 'syncbridge' },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <h1>Vue d’ensemble</h1>
        <p className="subtitle">
          Ton écosystème musical interconnecté — samples, idées, notes et agents
          partagent le même espace de travail, en local d’abord. Hub CrewOS.
        </p>
      </header>

      <section className="panel crew-proposal" aria-label="Ce que la crew propose">
        <h2>🤖 La crew s’en occupe — toi, tu valides</h2>
        <p>Les agents créent, paramètrent et proposent dans chaque module. Ici, l’essentiel en un coup d’œil : ce qui attend ton écoute ou ta validation, rien à remplir.</p>
        <ul>
          {proactiveSuggestions(state, 'actif').map((s) => <li key={s}>{s}</li>)}
          {state.inbox.filter((m) => !m.read).slice(0, 3).map((m) => <li key={m.id}>{m.title} — {m.body}</li>)}
          {proactiveSuggestions(state, 'actif').length === 0 && state.inbox.every((m) => m.read) && (
            <li>Rien en attente : la crew continue de créer à l’ouverture de l’app, tu n’as qu’à écouter.</li>
          )}
        </ul>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => navigate('agentos')}>Voir les missions autonomes</button>
          <button type="button" className="btn" onClick={() => navigate('ideacatcher')}>Idée proposée par la crew</button>
        </div>
      </section>

      <section aria-label="Chiffres de l’espace de travail" className="stats-row">
        {stats.map((s) => (
          <button key={s.label} type="button" className="stat" onClick={() => navigate(s.app)}>
            <strong>{s.value}</strong>
            <span>{s.label}</span>
          </button>
        ))}
      </section>

      <section aria-label="Modules de l’écosystème">
        <div className="panel-head">
          <h2>Modules</h2>
          <label className="hub-filter">
            <span className="sr-only">Filtrer les modules</span>
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrer (samples, droits, mix…)" />
          </label>
        </div>
        {(() => {
          const q = fold(filter.trim());
          const visible = APP_REGISTRY.filter((app) =>
            !q || fold(`${APP_LABELS[app.id]} ${app.tagline}`).includes(q));
          if (visible.length === 0) {
            return <EmptyState>Aucun module pour « {filter.trim()} ». Essaie « samples », « droits » ou « mix ».</EmptyState>;
          }
          const families = [...new Set(visible.map((app) =>
            CORE_IDS.has(app.id) ? 'Essentiels' : PHASE_MODULES.find((m) => m.id === app.id)?.family ?? 'Autres'))];
          return families.map((family) => (
            <div key={family} className="hub-family">
              <h3>{family}</h3>
              <div className="app-grid">
                {visible
                  .filter((app) => (CORE_IDS.has(app.id) ? 'Essentiels' : PHASE_MODULES.find((m) => m.id === app.id)?.family ?? 'Autres') === family)
                  .map((app) => (
                    <button key={app.id} type="button" className="app-card" onClick={() => navigate(app.id)}>
                      <span className="app-emoji" aria-hidden="true">{app.emoji}</span>
                      <strong>{APP_LABELS[app.id]}</strong>
                      <span>{app.tagline}</span>
                    </button>
                  ))}
              </div>
            </div>
          ));
        })()}
      </section>

      <div className="two-col">
        <section className="panel" aria-label="Boîte de réception cross-app">
          <div className="panel-head">
            <h2>Boîte de réception {unread > 0 && <span className="badge">{unread}</span>}</h2>
            {unread > 0 && (
              <button type="button" className="btn small ghost" onClick={() => dispatch({ type: 'inbox/markAllRead' })}>
                Tout marquer lu
              </button>
            )}
          </div>
          {state.inbox.length === 0 && <EmptyState>Aucun message entre modules pour l’instant.</EmptyState>}
          <ul className="feed">
            {state.inbox.slice(0, 12).map((m) => (
              <li key={m.id} className={m.read ? '' : 'unread'}>
                <button
                  type="button"
                  className="feed-item"
                  onClick={() => {
                    dispatch({ type: 'inbox/markRead', id: m.id });
                    if (m.ref) navigate(m.toApp, m.ref.id);
                  }}
                >
                  <strong>{m.title}</strong>
                  <span>{m.body}</span>
                  <small>{APP_LABELS[m.fromApp]} → {APP_LABELS[m.toApp]} · {formatDate(m.createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-label="Activité partagée">
          <div className="panel-head"><h2>🕘 Activité partagée</h2></div>
          {state.activity.length === 0 && <EmptyState>Rien pour l’instant.</EmptyState>}
          <ul className="feed">
            {state.activity.slice(0, 15).map((a) => (
              <li key={a.id}>
                <div className="feed-item static">
                  <span>{a.message}</span>
                  <small>{APP_LABELS[a.appId]} · {formatDate(a.createdAt)}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <details className="hub-diagnostics">
        <summary>Diagnostics, studio vivant et aide</summary>
      <section className="panel" aria-label="Démarrage et diagnostics">
        <h2>Bien démarrer</h2>
        <p>Zéro geste : ouvre l’app, la crew crée et propose ; écoute, garde, retouche ou jette. Tout le reste (import, personnalisation) est optionnel. Annuler restaure l’état précédent.</p>
        <button type="button" className="btn small" onClick={() => downloadFile('crewos-diagnostics.json', JSON.stringify(redactDiagnostics({ exportedAt: new Date().toISOString(), counts: { samples: state.samples.length, ideas: state.ideas.length, notes: state.notes.length, activity: state.activity.slice(0, 20) } }), null, 2))}>
          Exporter diagnostics expurgés
        </button>
      </section>
      <section className="panel" aria-label="Tableau de bord vivant">
        <h2>Studio vivant</h2>
        <p>Connectivité : {audit.ok ? 'aucune référence cassée' : `${insights.connectivity.errors} erreur(s)`} · {insights.connectivity.alerts} alerte(s) · {audit.linkedModuleRecords}/{audit.moduleRecords} fiches modules reliées.</p>
        <p>Idées chaudes : {insights.hotIdeas.map((i) => i.title).join(', ') || 'aucune'} · Releases en cours : {insights.releasesInProgress.length} · Backup : {insights.backupAgeDays === null ? 'aucun snapshot' : `${insights.backupAgeDays} jour(s)`}.</p>
        {insights.nextActions.length > 0 && <ul>{insights.nextActions.map((a) => <li key={a}>{a}</li>)}</ul>}
        <h3>Templates workflows</h3>
        <div className="card-actions">
          {WORKFLOW_TEMPLATES.map((t) => (
            <button key={t.id} type="button" className="btn small" title={t.description}
              onClick={() => dispatch({ type: 'workspace/replace', state: buildWorkflowState(state, t.id), message: `Workflow ${t.title} créé et relié.` })}>
              {t.title}
            </button>
          ))}
        </div>
        <h3>Apprentissage actif</h3>
        <p>{learningQuestion.question}</p>
        <div className="card-actions">
          {learningQuestion.options.map((option) => (
            <button key={option} type="button" className="btn small"
              onClick={() => dispatch({ type: 'learning/tasteSeed', weights: { [option]: 1 }, source: 'question A/B Hub' })}>
              {option}
            </button>
          ))}
        </div>
        <h3>Agents évalués</h3>
        <ul>{evaluations.map((e) => <li key={e.agentId}>{e.name} : {e.tasks} tâche(s), score {e.score === null ? 'à évaluer' : `${e.score}%`}, moteur {e.lastEngine}</li>)}</ul>
        <h3>Confidentialité et sauvegarde</h3>
        <ul>{privacy.map((row) => <li key={row.category}>{row.category} : {row.count} · {row.destination} · contrôle : {row.control}</li>)}</ul>
        <p>{backup.rule} — {backup.copies.map((c) => `${c.label}: ${c.ok ? 'OK' : 'manquant'}`).join(' · ')}. {backup.restoreTest}.</p>
        <div className="card-actions">
          <button type="button" className="btn small" onClick={() => downloadFile('crewos-open-formats.json', JSON.stringify(openFormatsManifest(state), null, 2))}>Formats ouverts</button>
          <button type="button" className="btn small" onClick={() => downloadFile('crewos-droits.csv', rightsCsv(state), 'text/csv')}>Droits CSV</button>
          <button type="button" className="btn small" onClick={() => downloadFile('crewos-melodie.musicxml', musicXmlForNotes('CrewOS'), 'application/vnd.recordare.musicxml+xml')}>MusicXML</button>
          <button type="button" className="btn small" onClick={() => navigate('agentos')}>Studio autonome</button>
          <button type="button" className="btn small" onClick={() => navigate('modellab')}>Intelligence locale</button>
        </div>
        <h3>Stockage intelligence Xiaomi 1 To</h3>
        <p>Budgets configurables par défaut : chaud {DEFAULT_STORAGE_BUDGET.hotGb} Go, tiède {DEFAULT_STORAGE_BUDGET.warmGb} Go, froid {DEFAULT_STORAGE_BUDGET.coldGb} Go, garde libre {DEFAULT_STORAGE_BUDGET.safetyFreeGb} Go. Volumes ci-dessous estimés depuis les fiches locales (pas une mesure disque de l’appareil). {storage.note}</p>
        <ul>{storage.tiers.map((tier) => <li key={tier.tier}>{tier.tier} : {tier.usedGb.toFixed(3)} / {tier.budgetGb} Go ({tier.percent.toFixed(1)}%, {tier.alert}) — {tier.categories.join(', ')} — synchro : {tier.sync}</li>)}</ul>
        <p>{storage.safetyAlert}. Nettoyage : {cleanup.suggestions.join(' · ')}</p>
        <p>Synchro sélective PC ↔ Xiaomi : {syncPlan.tiers.join(', ')} · estimation {syncPlan.estimatedGb.toFixed(3)} Go · froid seulement Wi-Fi + charge + demande explicite.</p>
        <details><summary>Aide, onboarding, bêta</summary>
          <p>Premier beat : template workflow → mission AgentOS → MixCheck → droits → release. Bêta locale : changelog dans le dépôt, undo global Ctrl+Z, snapshot avant mission/autonomie, diagnostics expurgés ci-dessus.</p>
        </details>
      </section>
      </details>
    </div>
  );
}
