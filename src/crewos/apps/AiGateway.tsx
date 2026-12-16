/** Intelligence (AI Gateway) — fournisseurs IA gratuits, politique hybride,
 *  consentements, budget, apprentissage local. Aucune clé codée en dur. */
import { useState } from 'react';
import {
  CAPABILITY_LABELS, FREE_PROVIDER_PURPOSE_LABELS, PRIVACY_LABELS, PROVIDERS,
  buildDataset, providerById, testConnection,
  type Capability, type FreeProviderPurpose, type PrivacyMode, type ProviderSlot,
} from '../core/ai';
import { useAi } from '../core/aiStore';
import { useStore } from '../core/store';
import { downloadFile } from './shared';
import { isLocalAiEndpoint, normalizeAiBaseUrl } from '../../integration/ai-gateway';

const CAPABILITIES = Object.keys(CAPABILITY_LABELS) as Capability[];

export default function AiGateway() {
  const ai = useAi();
  const { state } = useStore();
  const [testMsg, setTestMsg] = useState<Record<string, string>>({});
  const settings = ai.settings;

  const updateSlot = (cap: Capability, which: 'local' | 'cloud', patch: Partial<ProviderSlot>) => {
    ai.setSettings({
      ...settings,
      capabilities: {
        ...settings.capabilities,
        [cap]: {
          ...settings.capabilities[cap],
          [which]: { ...settings.capabilities[cap][which], ...patch },
        },
      },
    });
  };

  const pickProvider = (cap: Capability, which: 'local' | 'cloud', providerId: string) => {
    const preset = providerById(providerId);
    updateSlot(cap, which, {
      providerId,
      baseUrl: preset?.defaultBaseUrl ?? '',
      model: preset?.suggestedModels[cap] ?? preset?.suggestedModels.texte ?? '',
    });
  };

  const runTest = async (cap: Capability, which: 'local' | 'cloud') => {
    const slot = settings.capabilities[cap][which];
    const preset = providerById(slot.providerId);
    const key = `${cap}-${which}`;
    if (!preset || !slot.baseUrl || !slot.model) {
      setTestMsg((m) => ({ ...m, [key]: 'Choisis un fournisseur, une URL et un modèle d’abord.' }));
      return;
    }
    setTestMsg((m) => ({ ...m, [key]: 'Test en cours…' }));
    try {
      const result = await testConnection(
        { provider: preset, baseUrl: slot.baseUrl.replace(/\/+$/, ''), model: slot.model, mode: isLocalAiEndpoint(slot.baseUrl) ? 'local' : 'cloud' },
        ai.getKey(preset.id),
      );
      setTestMsg((m) => ({ ...m, [key]: `✅ ${result}` }));
    } catch (err) {
      setTestMsg((m) => ({ ...m, [key]: `❌ ${err instanceof Error ? err.message : 'Erreur inconnue.'}` }));
    }
  };

  const tasteEntries = Object.entries(state.learning.taste)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);
  const cloudProvidersUsed = [...new Set(
    CAPABILITIES.flatMap((cap) => [
      settings.capabilities[cap].local.providerId,
      settings.capabilities[cap].cloud.providerId,
    ]).filter(Boolean),
  )].map(providerById).filter((p) => p?.needsKey);

  return (
    <div className="page">
      <header className="page-head">
        <h1>🧠 Intelligence — AI Gateway</h1>
        <p className="subtitle">
          Connecte des IA gratuites : modèles locaux (Ollama, LM Studio) et/ou cloud
          gratuit avec ta propre clé (Groq, OpenRouter :free, Cloudflare). Sans
          configuration, tout fonctionne avec les règles locales. Aucun appel externe
          sans ton réglage explicite.
        </p>
      </header>

      <section className="panel crew-proposal" aria-label="Réglages choisis par la crew">
        <h2>🤖 Déjà réglé par la crew — zéro configuration requise</h2>
        <p>
          Politique hybride par défaut : local d’abord pour le personnel/sensible, cloud gratuit
          seulement si tu connectes un fournisseur. <strong>Sans compte ni clé, tout le parcours
          complet fonctionne en local</strong> (agents intégrés, règles, goût appris). Les réglages
          ci-dessous sont optionnels : ils ne bloquent rien.
        </p>
      </section>

      <section className="panel" aria-label="Politique de routage">
        <h2>Politique de routage</h2>
        <label>Mode
          <select
            value={settings.privacyMode}
            onChange={(e) => ai.setSettings({ ...settings, privacyMode: e.target.value as PrivacyMode })}
          >
            {(Object.keys(PRIVACY_LABELS) as PrivacyMode[]).map((mode) => (
              <option key={mode} value={mode}>{PRIVACY_LABELS[mode]}</option>
            ))}
          </select>
        </label>
        <p className="muted">
          <strong>Hybride (recommandé, défaut)</strong> : local d’abord pour le sensible
          (notes MindCrew privées, idées non publiées), les embeddings et l’audio
          brut. Cloud gratuit en escalade pour les tâches lourdes ou non sensibles, ou si
          le local est absent/insuffisant. Chaîne de repli : local → cloud gratuit →
          règles, sans boucle ni envoi surprise. Chaque résultat affiche fournisseur,
          modèle, mode et raison du routage.
        </p>
        <div className="form-row">
          <label className="check">
            <input
              type="checkbox" checked={settings.consents.sensitiveCloud}
              onChange={(e) => ai.setSettings({
                ...settings, consents: { ...settings.consents, sensitiveCloud: e.target.checked },
              })}
            />
            J’autorise l’envoi de données sensibles (notes/idées) vers le cloud
          </label>
          <label className="check">
            <input
              type="checkbox" checked={settings.consents.audioCloud}
              onChange={(e) => ai.setSettings({
                ...settings, consents: { ...settings.consents, audioCloud: e.target.checked },
              })}
            />
            J’autorise l’envoi d’audio brut vers le cloud (transcription)
          </label>
          <label>Usage des fournisseurs gratuits
            <select
              value={settings.freeProviderPurpose}
              onChange={(e) => ai.setSettings({
                ...settings, freeProviderPurpose: e.target.value as FreeProviderPurpose,
              })}
            >
              {(Object.keys(FREE_PROVIDER_PURPOSE_LABELS) as FreeProviderPurpose[]).map((purpose) => (
                <option key={purpose} value={purpose}>{FREE_PROVIDER_PURPOSE_LABELS[purpose]}</option>
              ))}
            </select>
          </label>
          <label>Budget cloud quotidien (appels, 0 = illimité)
            <input
              type="number" min={0} max={100000} value={settings.dailyCloudBudget}
              onChange={(e) => {
                // Champ vidé ≠ illimité : on garde le budget précédent,
                // 0 illimité reste un choix explicite tapé.
                if (e.target.value === '') return;
                ai.setSettings({
                  ...settings,
                  dailyCloudBudget: Math.max(0, Math.min(100000, Math.floor(Number(e.target.value) || 0))),
                });
              }}
            />
          </label>
        </div>
        {settings.freeProviderPurpose !== 'prototype' && (
          <p className="warning" role="alert">
            ⚠ Usage {settings.freeProviderPurpose} déclaré : les paliers gratuits réservés
            au prototypage (NVIDIA NIM, Cohere Trial, Jina, OpenRouter :free, HF ZeroGPU,
            Gemini free tier) sont refusés par le gate free-provider ; l’appel retombe
            alors sur le local ou les règles. Revérifie les conditions de chaque
            fournisseur avant un usage production/commercial — ce réglage n’est pas un
            avis juridique.
          </p>
        )}
        <p className="muted" role="status">
          Appels cloud aujourd’hui : {ai.cloudCallsToday}
          {settings.dailyCloudBudget > 0 ? ` / ${settings.dailyCloudBudget}` : ' (budget illimité)'}.
          Les réponses sont mises en cache 6 h pour épargner les quotas gratuits.
        </p>
      </section>

      {CAPABILITIES.map((cap) => (
        <section key={cap} className="panel" aria-label={`Fournisseurs pour ${CAPABILITY_LABELS[cap]}`}>
          <h2>{CAPABILITY_LABELS[cap]}</h2>
          {(['local', 'cloud'] as const).map((which) => {
            const slot = settings.capabilities[cap][which];
            const preset = providerById(slot.providerId);
            const key = `${cap}-${which}`;
            return (
              <div key={which} className="slot-box">
                <h3>{which === 'local' ? '🖥️ Emplacement local' : '☁️ Emplacement cloud gratuit'}</h3>
                <div className="form-row">
                  <label>Fournisseur
                    <select
                      value={slot.providerId}
                      onChange={(e) => pickProvider(cap, which, e.target.value)}
                    >
                      <option value="">— non configuré —</option>
                      {PROVIDERS.filter((p) => p.kind === which).map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>URL de base (OpenAI-compatible)
                    <input
                      value={slot.baseUrl} placeholder="http://localhost:11434/v1"
                      onChange={(e) => updateSlot(cap, which, { baseUrl: e.target.value })}
                    />
                  </label>
                  <label>Modèle
                    <input
                      value={slot.model} placeholder="llama3.1:8b"
                      onChange={(e) => updateSlot(cap, which, { model: e.target.value })}
                    />
                  </label>
                  <span className="slot-test">
                    <button type="button" className="btn small" onClick={() => void runTest(cap, which)}>
                      Tester la connexion
                    </button>
                  </span>
                </div>
                {preset && <p className="muted small">{preset.note}</p>}
                {slot.baseUrl && normalizeAiBaseUrl(slot.baseUrl) && !isLocalAiEndpoint(slot.baseUrl) && which === 'local' && (
                  <p className="warning" role="alert">⚠ URL externe dans l’emplacement local : reclassée <strong>cloud</strong>. Les données sensibles n’y partiront pas sans ton consentement explicite, et le budget/« demander » s’appliquent.</p>
                )}
                {slot.baseUrl && normalizeAiBaseUrl(slot.baseUrl) && isLocalAiEndpoint(slot.baseUrl)
                  && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(slot.baseUrl.trim()) && (
                  <p className="warning" role="alert">⚠ Endpoint LAN en http : <strong>non branché en version packagée</strong> (la CSP n’autorise que http loopback, pas le http global). Utilise Ollama/LM Studio sur la même machine (localhost) ou un endpoint https.</p>
                )}
                {slot.baseUrl && !normalizeAiBaseUrl(slot.baseUrl) && (
                  <p className="warning" role="alert">⚠ URL refusée : https requis hors réseau local, sans identifiants ni query. Ce slot est inutilisable.</p>
                )}
                {preset?.warning && <p className="warning" role="alert">⚠ {preset.warning}</p>}
                {testMsg[key] && <p className="notice" role="status">{testMsg[key]}</p>}
              </div>
            );
          })}
        </section>
      ))}

      <section className="panel" aria-label="Clés API">
        <h2>🔑 Tes clés API (bring-your-own-key)</h2>
        <p className="muted">
          Aucune clé n’est codée en dur ni partagée, jamais dans le bundle SyncBridge
          ni dans les logs. {ai.keyStoreKind === 'secure'
            ? <>Elles vivent dans le <strong>coffre système unifié</strong> (chiffré par l’OS, même coffre que les réglages BeatCrew) ; enregistrement et effacement sont vérifiés par relecture.</>
            : ai.keyStoreKind === 'basic'
              ? <>Coffre Linux <strong>basic_text</strong> (simple obfuscation) : les clés n’y vont qu’avec ton consentement ci-dessous, sinon session navigateur.</>
              : <>Pas de coffre chiffré ici (navigateur) : <strong>session</strong> par défaut, localStorage seulement avec ton consentement ci-dessous.</>}
          {' '}Chaque clé ne part que vers l’hôte officiel de son fournisseur (host pinning).
        </p>
        {ai.keyVaultError && <p className="warning" role="alert">⚠ {ai.keyVaultError}</p>}
        {cloudProvidersUsed.length === 0 && (
          <p className="muted">Choisis un fournisseur cloud ci-dessus pour saisir sa clé.</p>
        )}
        {cloudProvidersUsed.map((preset) => preset && (
          <div key={preset.id} className="form-row">
            <label>Clé {preset.label}
              <input
                type="password" autoComplete="off"
                placeholder={ai.hasKey(preset.id) ? '•••••••• (clé enregistrée)' : 'Colle ta clé ici'}
                onChange={(e) => ai.setKey(preset.id, e.target.value)}
              />
            </label>
            {ai.hasKey(preset.id) && (
              <button type="button" className="btn small" onClick={() => ai.setKey(preset.id, '')}>
                Effacer la clé (vérifié)
              </button>
            )}
          </div>
        ))}
        <label className="check">
          <input
            type="checkbox" checked={ai.rememberKeys}
            onChange={(e) => ai.setRememberKeys(e.target.checked)}
          />
          Mémoriser les clés sur cet appareil sans coffre chiffré (localStorage en clair
          ou obfuscation basic_text — ne coche que sur ton PC/téléphone personnel).
          Décocher purge le coffre basic_text partagé (vérifié par relecture) ;
          les clés restent alors en session seulement.
        </label>
      </section>

      <section className="panel" aria-label="Apprentissage local">
        <h2>📈 Apprentissage local (honnête)</h2>
        <p className="muted">
          Connecter un modèle gratuit, c’est de l’<strong>inférence</strong>, pas de
          l’entraînement : on ne fine-tune pas les modèles cloud gratuits. L’apprentissage
          de CrewOS est local : tes feedbacks 👍/👎, tes corrections de tags/BPM/tonalité,
          ton profil de goût, l’historique des décisions agents et tes erreurs EarLab.
          Tout cela forme un dataset exportable pour un futur entraînement local.
        </p>
        <div className="stats-row">
          <div className="stat static"><strong>{state.learning.feedback.length}</strong><span>Feedbacks</span></div>
          <div className="stat static"><strong>{state.learning.corrections.length}</strong><span>Corrections</span></div>
          <div className="stat static"><strong>{state.tasks.length}</strong><span>Décisions agents</span></div>
        </div>
        {tasteEntries.length > 0 && (
          <p>
            <strong>Profil de goût appris :</strong>{' '}
            {tasteEntries.map(([tag, w]) => `#${tag} (${w > 0 ? '+' : ''}${w})`).join(' · ')}
          </p>
        )}
        <div className="card-actions">
          <button
            type="button" className="btn"
            onClick={() => {
              const records = buildDataset(state);
              downloadFile(
                'crewos-dataset-apprentissage.jsonl',
                records.map((r) => JSON.stringify(r)).join('\n'),
                'application/x-ndjson',
              );
            }}
          >
            ⬇ Exporter le dataset d’apprentissage (JSONL, sans secrets)
          </button>
        </div>
      </section>
    </div>
  );
}
