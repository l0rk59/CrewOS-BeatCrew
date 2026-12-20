import { useEffect, useRef, useState } from 'react';
import { clamp, errorFr } from '../../core/util';
import { CLAUDE_MODELS, DEFAULT_MAX_COST_PER_REQUEST_USD, MAX_COST_PER_REQUEST_USD_LIMIT, modelInfo, sanitizeMaxCostPerRequestUsd, type Effort } from '../../agents/claude/models';
import { toast, useStore } from '../../state/store';
import { DEMO, confirmAction, openExternal, platform, secretStoreKind } from '../../platform';
import { keyStorageWarning } from '../../state/secret-storage';
import { Icon } from '../Icon';
import { formatBytesFr } from '../format';
import { UxHead } from '../StudioHero';
import { grooveSummary } from '../../agents/music/groove';
import { tasteCount, tasteRecap } from '../../agents/taste';
import { loadTaste, resetTaste } from '../../state/session';
import { referencesHeard } from '../../agents/music/references';
import { ensureTrainedData } from '../../agents/trained-data';
import { banks } from '../../audio/banks';
import { useBanks } from '../hooks';
import {
  AI_ASK_HONEST_NOTE,
  AI_PROVIDER_PRESETS,
  aiEndpointReachNote,
  aiPreset,
  isLocalAiEndpoint,
  normalizeAiBaseUrl,
  testAiConnection,
  type AiPolicy,
  type AiProviderId,
} from '../../integration/ai-gateway';
import {
  freeProviderEraseNote, freeProviderIdForGateway, shouldClearAiGatewayKey,
} from '../../integration/free-provider-key-events';
import { FreeProviderError, WIRED_FREE_ENDPOINTS, type FreeQuotaLedgerEntry } from '../../integration/free-provider-gateway';
import type { FreeProviderPurpose } from '../../unified/freeProviders';
import { datasetCommercialGate } from '../../unified/datasetProvenance';
import {
  hasSessionFreeProviderKey, loadCandidateConfigs, loadFreeProviderPurpose, loadQuotaLedger,
  providerLabel, runFreeChatFromSettings, saveCandidateConfigs, saveFreeProviderPurpose,
  saveQuotaLedger, storeFreeProviderKey,
  type FreeCandidateConfig,
} from './free-provider-ui';
import { KILL_SWITCH_MESSAGE, readAutonomyFlags, writeAutonomyFlags } from '../../integration/autonomy-source';
import { PacksPanel } from '../../packs/PacksPanel';
import { Btn, Chip, Tgl } from '../Chip';

const EFFORTS: Array<{ id: Effort; label: string }> = [
  { id: 'low', label: 'Rapide' },
  { id: 'medium', label: 'Moyen' },
  { id: 'high', label: 'Élevé' },
  { id: 'xhigh', label: 'Très élevé' },
  { id: 'max', label: 'Maximum' },
];

/** The licences of the libraries in the app, loaded when opened. */
function Notices() {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    const w = window as unknown as { __beatcrewNotices?: string };
    if (w.__beatcrewNotices) {
      setText(w.__beatcrewNotices);
      return;
    }
    const tag = document.createElement('script');
    tag.src = './third-party-notices.js';
    tag.onload = () => setText(w.__beatcrewNotices ?? '');
    tag.onerror = () => { setFailed(true); setText('Les notices ne sont présentes que dans une version construite de l’app (npm run build). Referme et rouvre pour réessayer.'); };
    document.head.appendChild(tag);
  };
  return (
    <details className="small" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && (!text || failed)) load(); }}>
      <summary>Licences des bibliothèques utilisées (React, Capacitor…)</summary>
      <pre className="notices" tabIndex={0}>{text || 'Chargement…'}</pre>
    </details>
  );
}

const fmtSize = (bytes: number): string => formatBytesFr(bytes, 1);

/** The recorded instruments the user adds: SoundFont banks kept on the device. */
function Banks() {
  const list = useBanks();
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.setSettings);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Import universel 1 tap (section packs) : zip SFZ, dossier,
  // SFZ+WAV en vrac, samples seuls, SF2/SF3 — détection automatique
  // du contenu, mapping avec confiance, calibration mesurée.
  const onFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const { importAnything, summarizeImport } = await import('../../packs/download');
      const result = await importAnything(files, () => undefined);
      toast(summarizeImport(result), result.errors.length && !result.installed.length ? 'error' : undefined);
    } catch (e) {
      toast(`Import impossible : ${errorFr(e)}`, 'error');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = async (id: string, name: string) => {
    if (!confirmAction(`Retirer la banque « ${name} » de cet appareil ? Les pistes qui l’utilisent reprendront leur son BeatCrew.`)) return;
    await banks.remove(id).catch(() => toast('Suppression impossible', 'error'));
  };
  const total = list.reduce((a, b) => a + b.size, 0);
  return (
    <div className="card col" style={{ gap: 12 }} id="set-banks">
      <h2 className="h3">Banques de sons enregistrés</h2>
      <p className="small muted">
        BeatCrew calcule lui-même tous ses sons (batteries, instruments, basses) : c’est pour ça que l’app pèse quelques Mo, là où les autres logiciels embarquent des gigaoctets d’instruments enregistrés. Tu peux ajouter les tiens : une banque SoundFont (.sf2 ou .sf3) ou un pack SFZ en .zip (VSCO2, VCSL, Karoryfer…) apporte des pianos, des cordes, des cuivres, des guitares et des kits de batterie enregistrés par de vrais musiciens. Elle reste sur cet appareil, les agents choisissent dedans en priorité. L’import détecte tout seul le contenu (zip, fichiers en vrac, samples seuls), reconnaît les instruments et calibre les niveaux en mesurant les samples : tu n’as rien à régler.
      </p>
      <div className="row wrap">
        <Btn cls="small" disabled={busy} onClick={() => input.current?.click()}>{busy ? <span className="spinner" /> : <Icon name="plus" />} Importer en 1 tap (zip, SFZ+WAV, samples, .sf2/.sf3)</Btn>
        <input ref={input} type="file" multiple accept=".zip,.sfz,.sf2,.sf3,.wav,.flac,.ogg,.mp3,.aif,.aiff" hidden onChange={(e) => void onFiles([...(e.target.files ?? [])])} aria-label="Importer un pack ou des samples" />
        <Chip on={s.useBanks} onClick={() => set({ useBanks: !s.useBanks })} title="Sona choisit alors les instruments acoustiques et les kits acoustiques dans tes banques">Les agents s’en servent</Chip>
      </div>
      {list.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          {list.map((b) => {
            const kits = b.presets.filter((p) => p.bank === 128).length;
            return (
              <div key={b.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <div className="col" style={{ gap: 2, minWidth: 0 }}>
                  <span>{b.name}</span>
                  <span className="small muted">
                    {b.presets.length - kits} instruments{kits ? ` · ${kits} kits de batterie` : ''} · {fmtSize(b.size)}{b.kind === 'sfz' ? ' (SFZ)' : b.compressed ? ' (SF3)' : ''}{banks.temporary(b.id) ? ' · pour cette session' : ''}{b.copyright ? ` · ${b.copyright}` : ''}
                  </span>
                </div>
                <button className="chip" onClick={() => void remove(b.id, b.name)}>Retirer</button>
              </div>
            );
          })}
          <span className="small muted">{fmtSize(total)} de sons enregistrés sur cet appareil. Choisis-les dans l’éditeur d’une piste de synthé ou de batterie.</span>
        </div>
      )}
      <p className="small muted">
        Où en trouver : les packs ci-dessous (MuseScore General MIT en 1 tap), GeneralUser GS (libre pour ta musique, même commerciale, à héberger/importer toi-même), Salamander Grand Piano (CC BY 3.0, attribution Alexander Holm). FluidR3_GM : licence contestée, ne pas redistribuer. Vérifie la licence d’une banque avant de publier un morceau fait avec.
      </p>
    </div>
  );
}


const AI_POLICIES: Array<{ id: AiPolicy; label: string }> = [
  { id: 'hybrid', label: 'Hybride' },
  { id: 'local', label: 'Local uniquement' },
  { id: 'cloud', label: 'Cloud gratuit' },
  { id: 'ask', label: 'Demander' },
];

/**
 * Intelligence intégrée légère par défaut, sans application externe.
 * AI Gateway = renfort cloud gratuit ponctuel (ou runtime externe avancé
 * désactivé par défaut), avec distillation locale des résultats utiles.
 */
function AiGatewaySettings() {
  const s = useStore((st) => st.settings);
  const set = useStore.getState().setSettings;
  const [killSwitch, setKillSwitch] = useState(() => readAutonomyFlags().killSwitch);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const preset = aiPreset(s.aiProvider);
  const local = isLocalAiEndpoint(s.aiBaseUrl);
  const config = {
    enabled: s.aiGatewayEnabled,
    policy: s.aiPolicy,
    provider: s.aiProvider,
    baseUrl: s.aiBaseUrl,
    model: s.aiModel,
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await testAiConnection(config, s.aiApiKey);
      const modelNote = r.modelAvailable === null
        ? 'Choisis ensuite un modèle.'
        : r.modelAvailable
          ? `Le modèle « ${s.aiModel} » est disponible.`
          : `Attention : « ${s.aiModel} » n’apparaît pas dans la liste du fournisseur (${r.models.slice(0, 5).join(', ') || 'aucun modèle listé'}).`;
      toast(`AI Gateway joignable (${r.provenance === 'local' ? 'local' : 'cloud'}) : ${r.models.length} modèle(s). ${modelNote}`);
    } catch (e) {
      toast(errorFr(e), 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="card col" style={{ gap: 12 }} id="set-gateway">
      <h2 className="h3">IA gratuites — mode hybride</h2>
      <p className="small muted">
        Par défaut, l’intelligence est intégrée et légère dans BeatCrew : moteurs symboliques, règles expertes des 12 agents, goût/statistiques, RAG léger, cache et distillation.
        Aucune application Hugging Face, Ollama ou LM Studio en parallèle n’est requise sur ton PC. L’AI Gateway ajoute seulement un renfort cloud gratuit ponctuel
        pour le raisonnement lourd non sensible ou autorisé ; ses résultats utiles sont distillés localement. Ollama/LM Studio restent des options avancées désactivées par défaut.
      </p>
      <div className="row wrap">
        <Chip on={s.aiGatewayEnabled} onClick={() => set({ aiGatewayEnabled: !s.aiGatewayEnabled })}>
          AI Gateway {s.aiGatewayEnabled ? 'activé' : 'désactivé'}
        </Chip>
      </div>
      <div className="field">
        <label>Politique de routage</label>
        <div className="seg" role="group" aria-label="Politique IA" style={{ flexWrap: 'wrap' }}>
          {AI_POLICIES.map((p) => (
            <Tgl key={p.id} on={s.aiPolicy === p.id} onClick={() => set({ aiPolicy: p.id })}>{p.label}</Tgl>
          ))}
        </div>
        <p className="tiny muted">Hybride recommandé : intelligence intégrée pour le personnel/sensible, cloud gratuit ponctuel pour le lourd non sensible, distillation locale ensuite.</p>
        {s.aiPolicy === 'ask' && <p className="tiny" role="status">{AI_ASK_HONEST_NOTE}</p>}
      </div>
      <div className="field">
        <label htmlFor="ai-provider">Fournisseur</label>
        <select
          id="ai-provider"
          value={s.aiProvider}
          onChange={(e) => {
            const provider = e.target.value as AiProviderId;
            const next = aiPreset(provider);
            set({ aiProvider: provider, ...(next.baseUrl ? { aiBaseUrl: next.baseUrl } : {}) });
          }}
        >
          {AI_PROVIDER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <p className="tiny muted">{preset.hint}</p>
      </div>
      <div className="field">
        <label htmlFor="ai-base-url">Adresse de l’endpoint (compatible OpenAI)</label>
        <input
          id="ai-base-url"
          className="input"
          value={s.aiBaseUrl}
          onChange={(e) => set({ aiBaseUrl: e.target.value })}
          onBlur={(e) => {
            const clean = normalizeAiBaseUrl(e.target.value);
            if (clean) set({ aiBaseUrl: clean });
            else toast('Adresse IA refusée : https requis hors réseau local, sans clé dans l’URL.', 'error');
          }}
          autoComplete="off"
          spellCheck={false}
          placeholder="http://localhost:11434/v1"
        />
        <p className="tiny muted">{aiEndpointReachNote(s.aiBaseUrl)}</p>
      </div>
      <div className="field">
        <label htmlFor="ai-model">Modèle</label>
        <input
          id="ai-model"
          className="input"
          value={s.aiModel}
          onChange={(e) => set({ aiModel: e.target.value })}
          autoComplete="off"
          spellCheck={false}
          placeholder={s.aiProvider === 'openrouter' ? '…:free' : 'nom du modèle chez le fournisseur'}
        />
      </div>
      {!local && (
        <div className="field">
          <label htmlFor="ai-key">Clé API du fournisseur gratuit</label>
          <div className="row">
            <input id="ai-key" className="input grow" type={showKey ? 'text' : 'password'} value={s.aiApiKey} onChange={(e) => {
              const next = e.target.value.trim();
              if (s.aiApiKey && !next) {
                // Vidage manuel = effacement : invalider en croix la
                // copie free-provider du même fournisseur (nommé, ou
                // custom épinglé sur l'hôte Groq/OpenRouter), sinon
                // coffre/session/CrewOS la ressuscitent.
                set({ aiApiKey: '', aiClearKeyConsent: false });
                const freeId = freeProviderIdForGateway(s.aiProvider, s.aiBaseUrl);
                if (freeId) {
                  void storeFreeProviderKey(freeId, '', false).then((outcome) => {
                    if (outcome !== 'erased') {
                      toast('⚠ Clé IA retirée des réglages, mais effacement du coffre free-provider non confirmé : réessaie depuis Fournisseurs IA gratuits.', 'error');
                    }
                  });
                }
              } else {
                set({ aiApiKey: next });
              }
            }} autoComplete="off" spellCheck={false} placeholder="ta clé personnelle" />
            <Btn cls="icon small" aria-pressed={showKey} onClick={() => setShowKey(!showKey)} aria-label={showKey ? 'Masquer la clé IA' : 'Afficher la clé IA'}><Icon name="key" /></Btn>
          </div>
          {keyStorageWarning(secretStoreKind(), s.aiApiKey, !!s.aiClearKeyConsent) === 'secure' ? (
            <p className="tiny muted">Elle reste sur cet appareil, chiffrée par le système, et n’est envoyée qu’à ce fournisseur. Jamais dans un bundle CrewLink.</p>
          ) : (
            <div className="col" style={{ gap: 6 }}>
              <p className="small">
                {secretStoreKind() === 'none' ? (
                  <><strong>⚠ Aucun coffre sur cet appareil</strong> (navigateur) : avec ton consentement, cette clé est gardée en clair dans le stockage local ; sans, elle reste en mémoire pour la session seulement. Effacer retire la session et la copie locale en clair — il n’y a pas de coffre à purger ni à vérifier.</>
                ) : (
                  <><strong>⚠ Pas de coffre chiffré sur cet appareil.</strong> Sans ton consentement, cette clé reste en mémoire pour la session seulement.</>
                )}
              </p>
              <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={!!s.aiClearKeyConsent} onChange={(e) => {
                  set({ aiClearKeyConsent: e.target.checked });
                  if (!e.target.checked && secretStoreKind() === 'basic') {
                    // Décocher purge aussi la copie coffre partagée
                    // free-provider du même fournisseur (vérifié), sinon
                    // elle ressuscite ; purge COFFRE SEULE ('vault-only') :
                    // la clé reste en session, comme promis ci-dessus.
                    const freeId = freeProviderIdForGateway(s.aiProvider, s.aiBaseUrl);
                    if (freeId) {
                      void storeFreeProviderKey(freeId, '', false, { scope: 'vault-only' }).then((outcome) => {
                        if (outcome !== 'erased') {
                          toast('⚠ Purge du coffre free-provider non confirmée après décochage : efface la clé depuis Fournisseurs IA gratuits.', 'error');
                        }
                      });
                    }
                  }
                }} style={{ marginTop: 3 }} />
                <span className="small">Je comprends : garder cette clé IA sur cet appareil {secretStoreKind() === 'basic' ? 'sous simple obfuscation' : 'en clair'}.</span>
              </label>
              {s.aiApiKey && (
                <div className="row wrap">
                  <button className="chip" onClick={() => {
                  const freeId = freeProviderIdForGateway(s.aiProvider, s.aiBaseUrl);
                  set({ aiApiKey: '', aiClearKeyConsent: false });
                  if (freeId) {
                    // Même clé partagée : purger aussi coffre free-provider,
                    // session et état CrewOS, avec le vrai résultat.
                    void storeFreeProviderKey(freeId, '', false).then((outcome) => {
                      toast(
                        outcome === 'erased'
                          ? (secretStoreKind() === 'none'
                            ? 'Clé IA effacée : repli AI Gateway, copie locale en clair, session et état CrewOS purgés. Aucun coffre sur cet appareil : rien à vérifier au coffre.'
                            : 'Clé IA effacée : repli AI Gateway, coffre free-provider (vérifié), session et état CrewOS purgés.')
                          : '⚠ Clé IA retirée des réglages, mais effacement du coffre free-provider non confirmé : réessaie depuis Fournisseurs IA gratuits.',
                        outcome === 'erased' ? 'info' : 'error',
                      );
                    });
                  }
                }}>Effacer la clé IA</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div className="row wrap">
        <Btn cls="small" disabled={!s.aiGatewayEnabled || testing || DEMO} onClick={() => void test()}>
          {testing ? <span className="spinner" /> : <Icon name="bolt" />} Tester la connexion IA
        </Btn>
        <Btn cls="small ghost" onClick={() => useStore.getState().setView('crewos')}>Ouvrir l’écran CrewOS</Btn>
        <Btn cls="small ghost" onClick={() => useStore.getState().setView('studio')}>Ouvrir Studio OS</Btn>
      </div>
      <div className="field">
        <p className="small"><strong>🤖 Zéro configuration requise :</strong> tout est déjà réglé par la crew (agents locaux, effets auto, autonomie supervisée, crew autonome à l’ouverture). Les réglages ci-dessous sont optionnels et ne bloquent aucun parcours ; sans compte ni clé, tout fonctionne en local.</p>
        <label htmlFor="autonomy-level-settings">Autonomie des agents</label>
        <select id="autonomy-level-settings" value={s.autonomyLevel} onChange={(e) => set({ autonomyLevel: Number(e.target.value) as 0 | 1 | 2 | 3 | 4 })}>
          <option value={0}>0 · Manuel</option>
          <option value={1}>1 · Suggestions</option>
          <option value={2}>2 · Supervisé</option>
          <option value={3}>3 · Autonome borné</option>
          <option value={4}>4 · Studio autonome borné</option>
        </select>
        <p className="tiny muted">Publier, vendre, dépenser, contacter, supprimer, partager du sensible ou télécharger une licence ambiguë demandent toujours ton approbation.</p>
      </div>
      <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={s.autoCrew} onChange={(e) => set({ autoCrew: e.target.checked })} style={{ marginTop: 3 }} />
        <span className="small">
          <strong>Crew autonome à l’ouverture (activée par défaut)</strong> : à l’ouverture de l’app, les agents créent seuls un morceau complet
          (composition, arrangement, effets auto, mix, mastering), au plus une fois par jour, app ouverte uniquement.
          Si un projet est en cours, c’est une proposition séparée — jamais d’écrasement. Écoute, garde ou jette depuis la bannière de l’accueil.
        </span>
      </label>
      <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={killSwitch} onChange={(e) => {
          const v = e.target.checked;
          setKillSwitch(v);
          writeAutonomyFlags({ killSwitch: v, paused: v ? true : undefined });
          if (v) {
            set({ autoCrew: false });
            useStore.getState().setAutoCrew({ status: 'off', message: KILL_SWITCH_MESSAGE });
          }
        }} style={{ marginTop: 3 }} />
        <span className="small">
          <strong>Coupe-circuit autonomie (kill switch)</strong> : arrête tout travail automatique
          partout — crew à l’ouverture, missions Studio OS, minuteur CrewOS. Le lever ne relance
          rien tout seul : réactive la crew autonome ci-dessus quand tu veux.
        </span>
      </label>
      <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={s.localIntelligenceEnabled} onChange={(e) => set({ localIntelligenceEnabled: e.target.checked })} style={{ marginTop: 3 }} />
        <span className="small">Intelligence intégrée légère active (RAG, goût, cache/distillation, précalcul idle ; budgets CPU/RAM/batterie stricts).</span>
      </label>
      <div className="field">
        <label htmlFor="spotify-client-settings">Spotify TasteBridge — Client ID public</label>
        <input id="spotify-client-settings" className="input" value={s.spotifyClientId} onChange={(e) => set({ spotifyClientId: e.target.value.trim() })} autoComplete="off" spellCheck={false} />
        <p className="tiny muted">Métadonnées seulement. Aucun audio Spotify, aucun token dans CrewLink.</p>
      </div>
      <div className="field">
        <label htmlFor="spotify-redirect-settings">Spotify — Redirect URI</label>
        <input id="spotify-redirect-settings" className="input" value={s.spotifyRedirectUri} onChange={(e) => set({ spotifyRedirectUri: e.target.value.trim() })} autoComplete="off" spellCheck={false} placeholder="beatcrew://spotify-callback" />
      </div>
      {DEMO && <p className="tiny muted">Démo web : aucun appel réseau, l’AI Gateway se configure dans l’app Android ou Windows.</p>}
    </div>
  );
}

/**
 * Fournisseurs IA gratuits branchés (budget strictement 0 €) : candidats
 * Groq / OpenRouter :free / Gemini / Cloudflare, clés au coffre système
 * (keyref://), registre de quotas persisté, erreurs et tentatives
 * affichées telles quelles. Sensible = refus local, rien ne part.
 */
function FreeProvidersSettings() {
  const s = useStore((st) => st.settings);
  const [configs, setConfigs] = useState<FreeCandidateConfig[]>(loadCandidateConfigs);
  const [ledger, setLedger] = useState<FreeQuotaLedgerEntry[]>(loadQuotaLedger);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [keyNotes, setKeyNotes] = useState<Record<string, string>>({});
  const [prompt, setPrompt] = useState('');
  const [sensitivity, setSensitivity] = useState<'public' | 'personal' | 'private-notes' | 'raw-audio'>('public');
  const [purpose, setPurpose] = useState<FreeProviderPurpose>(loadFreeProviderPurpose);
  const [consent, setConsent] = useState(s.freeCloudReinforcement);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{
    text: string; provenance: string; quotaNote: string;
    attempts: Array<{ providerId: string; ok: boolean; detail: string }>;
    distillation?: string;
  } | null>(null);
  const [error, setError] = useState<{ message: string; attempts: Array<{ providerId: string; ok: boolean; detail: string }> } | null>(null);

  const updateConfigs = (next: FreeCandidateConfig[]) => { setConfigs(next); saveCandidateConfigs(next); };
  const patchConfig = (providerId: string, patch: Partial<FreeCandidateConfig>) =>
    updateConfigs(configs.map((c) => (c.providerId === providerId ? { ...c, ...patch } : c)));
  const patchLedger = (providerId: string, patch: Partial<FreeQuotaLedgerEntry>) => {
    const existing = ledger.find((e) => e.providerId === providerId);
    const entry: FreeQuotaLedgerEntry = {
      providerId, left: existing?.left ?? 0,
      resetAt: existing?.resetAt ?? new Date(Date.now() + 86_400_000).toISOString(), ...patch,
    };
    const next = [...ledger.filter((e) => e.providerId !== providerId), entry];
    setLedger(next);
    saveQuotaLedger(next);
  };

  const saveKey = async (providerId: string) => {
    const clearedGateway = !(keyInputs[providerId] ?? '').trim()
      && !!s.aiApiKey && shouldClearAiGatewayKey(providerId, s.aiProvider, s.aiBaseUrl);
    const outcomeKey = await storeFreeProviderKey(providerId, keyInputs[providerId] ?? '', !!s.aiClearKeyConsent);
    setKeyInputs((m) => ({ ...m, [providerId]: '' }));
    setKeyNotes((m) => ({
      ...m,
      [providerId]: outcomeKey === 'vault'
        ? 'Clé rangée dans le coffre système (keyref://' + providerId + '), jamais dans les réglages ni CrewLink.'
        : outcomeKey === 'erased'
          ? freeProviderEraseNote(outcomeKey, clearedGateway, secretStoreKind() !== 'none')
          : outcomeKey === 'vault-failed'
            ? '⚠ Coffre en échec ou non confirmé par relecture : enregistrement/effacement non garanti, réessaie. Jamais de repli en clair.'
            : 'Pas de coffre chiffré : clé gardée en mémoire de session seulement (perdue à la fermeture), jamais en clair.',
    }));
  };

  const send = async () => {
    if (!prompt.trim()) { toast('Écris d’abord ta demande non sensible.', 'error'); return; }
    setBusy(true);
    setOutcome(null);
    setError(null);
    try {
      const result = await runFreeChatFromSettings({
        configs, ledger, prompt: prompt.trim(), sensitivity, consentCloud: consent, purpose,
        existingAiKey: { provider: s.aiProvider, key: s.aiApiKey, baseUrl: s.aiBaseUrl },
        clearConsent: !!s.aiClearKeyConsent,
      });
      setLedger(result.ledger);
      saveQuotaLedger(result.ledger);
      setOutcome({
        text: result.result.text,
        provenance: `${result.result.providerId} · ${result.result.model} · ${result.result.provenance}`,
        quotaNote: result.quotaNote,
        attempts: result.result.attempts,
        distillation: `Distillé localement : ${result.result.distillation.providerName}, licence « ${result.result.distillation.licence} », quota « ${result.result.distillation.quota} », vérifié ${result.result.distillation.verified}.`,
      });
    } catch (e) {
      setError({
        message: errorFr(e),
        attempts: e instanceof FreeProviderError ? e.attempts : [],
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card col" style={{ gap: 12 }} id="set-free">
      <h2 className="h3">Fournisseurs IA gratuits — budget 0 €</h2>
      <p className="small muted">
        <strong>Budget : 0 €, strictement.</strong> Aucun repli payant, aucun multi-compte, aucun contournement de quota.
        Seuls les endpoints vérifiés sont branchés ; les clés vivent dans le coffre système (référence keyref://),
        le sensible reste local, et chaque tentative — réussie ou refusée — est affichée ci-dessous.
        La clé AI Gateway déjà saisie est réutilisée pour Groq/OpenRouter.
      </p>
      {configs.map((config) => {
        const entry = ledger.find((e) => e.providerId === config.providerId);
        const wired = WIRED_FREE_ENDPOINTS[config.providerId];
        return (
          <div key={config.providerId} className="col" style={{ gap: 6, borderTop: '1px solid var(--border, #2b3247)', paddingTop: 8 }}>
            <label className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={config.enabled}
                onChange={(e) => patchConfig(config.providerId, { enabled: e.target.checked })} />
              <span><strong>{providerLabel(config.providerId)}</strong> · hôte {wired?.host} · keyref://{config.providerId}
                {hasSessionFreeProviderKey(config.providerId) ? ' · clé de session présente' : ''}</span>
            </label>
            <div className="row wrap" style={{ gap: 8 }}>
              <div className="field">
                <label htmlFor={`free-model-${config.providerId}`}>Modèle{config.providerId === 'openrouter-free' ? ' (:free obligatoire)' : ''}</label>
                <input id={`free-model-${config.providerId}`} className="input" value={config.model}
                  onChange={(e) => patchConfig(config.providerId, { model: e.target.value })}
                  autoComplete="off" spellCheck={false} placeholder="nom exact chez le fournisseur" />
              </div>
              <div className="field">
                <label htmlFor={`free-base-${config.providerId}`}>Base URL{wired?.requiresUserBaseUrl ? ' (requise : ton compte)' : ' (optionnel)'}</label>
                <input id={`free-base-${config.providerId}`} className="input" value={config.baseUrl}
                  onChange={(e) => patchConfig(config.providerId, { baseUrl: e.target.value })}
                  autoComplete="off" spellCheck={false} placeholder={wired?.defaultBaseUrl || 'https://api.cloudflare.com/client/v4/accounts/…/ai/v1'} />
              </div>
              <div className="field">
                <label htmlFor={`free-quota-${config.providerId}`}>Appels gratuits restants (suivis)</label>
                <input id={`free-quota-${config.providerId}`} className="input" type="number" min={0}
                  value={entry?.left ?? ''} placeholder="non suivi"
                  onChange={(e) => patchLedger(config.providerId, { left: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              </div>
              <div className="field">
                <label htmlFor={`free-reset-${config.providerId}`}>Reset du quota</label>
                <input id={`free-reset-${config.providerId}`} className="input" type="datetime-local"
                  value={entry ? entry.resetAt.slice(0, 16) : ''}
                  onChange={(e) => {
                    const at = new Date(e.target.value);
                    if (!Number.isNaN(at.getTime())) patchLedger(config.providerId, { resetAt: at.toISOString() });
                  }} />
              </div>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <div className="field grow">
                <label htmlFor={`free-key-${config.providerId}`}>Clé API {providerLabel(config.providerId)} (coffre)</label>
                <input id={`free-key-${config.providerId}`} className="input" type="password"
                  value={keyInputs[config.providerId] ?? ''}
                  onChange={(e) => setKeyInputs((m) => ({ ...m, [config.providerId]: e.target.value }))}
                  autoComplete="off" spellCheck={false} placeholder="coller puis ranger au coffre" />
              </div>
              <Btn cls="small" onClick={() => void saveKey(config.providerId)}>Ranger la clé</Btn>
              <Btn cls="small ghost" onClick={() => {
                setKeyInputs((m) => ({ ...m, [config.providerId]: '' }));
                const clearedGateway = !!s.aiApiKey && shouldClearAiGatewayKey(config.providerId, s.aiProvider, s.aiBaseUrl);
                void storeFreeProviderKey(config.providerId, '', false)
                  .then((outcome) => setKeyNotes((m) => ({ ...m, [config.providerId]: freeProviderEraseNote(outcome, clearedGateway, secretStoreKind() !== 'none') })))
                  .catch(() => setKeyNotes((m) => ({ ...m, [config.providerId]: freeProviderEraseNote('vault-failed', false) })));
              }}>Effacer</Btn>
            </div>
            {keyNotes[config.providerId] && <p className="tiny muted">{keyNotes[config.providerId]}</p>}
            {!entry && <p className="tiny muted">Quota non suivi : ce candidat sera refusé tant que restants + reset ne sont pas renseignés (aucun appel deviné).</p>}
          </div>
        );
      })}
      <div className="field">
        <label htmlFor="free-prompt">Demande au cloud gratuit (non sensible)</label>
        <textarea id="free-prompt" className="input" rows={3} value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ex. : trois idées d’arrangement pour un beat drill sombre 142 BPM" />
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="field">
          <label htmlFor="free-sensitivity">Sensibilité</label>
          <select id="free-sensitivity" value={sensitivity} onChange={(e) => setSensitivity(e.target.value as typeof sensitivity)}>
            <option value="public">Publique / non sensible</option>
            <option value="personal">Personnelle (local uniquement)</option>
            <option value="private-notes">Notes privées (local uniquement)</option>
            <option value="raw-audio">Audio brut (local uniquement)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="free-purpose">Usage</label>
          <select id="free-purpose" value={purpose} onChange={(e) => {
            const next = e.target.value as FreeProviderPurpose;
            setPurpose(next);
            saveFreeProviderPurpose(next); // partagé AgentHub/SampleVault/CrewOSView
          }}>
            <option value="prototype">Prototype</option>
            <option value="production">Production</option>
            <option value="commercial">Commercial</option>
          </select>
        </div>
        <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={consent} onChange={(e) => {
            setConsent(e.target.checked);
            useStore.getState().setSettings({ freeCloudReinforcement: e.target.checked });
          }} style={{ marginTop: 3 }} />
          <span className="small">Renfort cloud gratuit (hybride, budget 0 €) — coche pour consentir à l’envoi de briefs non sensibles : quotas documentés amorcés et synchronisés par en-têtes automatiquement, fallback entre fournisseurs distincts, sensible toujours local. Décoche pour tout garder en local.</span>
        </label>
      </div>
      <div className="row wrap">
        <Btn cls="small primary" disabled={busy || DEMO} onClick={() => void send()}>
          {busy ? <span className="spinner" /> : <Icon name="bolt" />} Envoyer (0 €)
        </Btn>
        {DEMO && <span className="tiny muted">Démo web : aucun appel réseau.</span>}
      </div>
      {outcome && (
        <div className="col" style={{ gap: 6 }} role="status">
          <p className="small"><strong>{outcome.provenance}</strong> · {outcome.quotaNote}</p>
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{outcome.text}</p>
          {outcome.distillation && <p className="tiny muted">{outcome.distillation}</p>}
          {outcome.attempts.map((a, i) => (
            <p key={i} className="tiny muted" style={{ margin: 0 }}>{a.ok ? '✓' : '✗'} {a.providerId} — {a.detail}</p>
          ))}
        </div>
      )}
      {error && (
        <div className="col" style={{ gap: 6 }} role="alert">
          <p className="small">⚠ {errorFr(error.message)}</p>
          {error.attempts.map((a, i) => (
            <p key={i} className="tiny muted" style={{ margin: 0 }}>✗ {a.providerId} — {a.detail}</p>
          ))}
          <p className="tiny muted">Aucun repli inventé : corrige la cause ci-dessus, ou reste sur THE Brain local.</p>
        </div>
      )}
    </div>
  );
}

export function SettingsView() {
  const s = useStore((st) => st.settings);
  const set = useStore.getState().setSettings;
  const [show, setShow] = useState(false);
  const [testing, setTesting] = useState(false);
  // Texte en cours de saisie du plafond ; null = on affiche la valeur enregistrée.
  // Vider le champ ne désactive donc jamais le plafond par accident.
  const [costText, setCostText] = useState<string | null>(null);
  // les chiffres des crédits vivent dans les données entraînées, un chunk
  // séparé chargé à l'ouverture de cet écran (voir trained-data.ts)
  const [credits, setCredits] = useState<{ bars: number; heard: number } | null>(null);
  const [creditsFailed, setCreditsFailed] = useState(false);
  // Re-rendu après effacement des goûts (lot fiab3) : sans lui, le
  // compteur et le récap restaient affichés alors que tout était effacé.
  const [, setTasteRev] = useState(0);
  useEffect(() => {
    let alive = true;
    void ensureTrainedData()
      .then(() => {
        if (alive) setCredits({ bars: grooveSummary().reduce((a, f) => a + f.bars, 0), heard: referencesHeard() });
      })
      .catch(() => {
        // Dit franchement plutôt qu'un « … » éternel (lot fiab3).
        setCreditsFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const commitCost = () => {
    if (costText === null) return;
    const value = Number(costText.replace(',', '.'));
    setCostText(null);
    if (costText.trim() === '' || !Number.isFinite(value) || value < 0) return; // saisie invalide : on garde l’ancienne valeur
    set({ maxCostPerRequestUsd: sanitizeMaxCostPerRequestUsd(value) });
  };

  const test = async () => {
    setTesting(true);
    // le client Anthropic interne n'est chargé qu'ici (et au premier usage
    // du mode Claude) : ouvrir les réglages en mode local ne le parse pas
    let describeApiError: ((e: unknown) => string) | null = null;
    try {
      const [{ Anthropic }, crew] = await Promise.all([import('../../agents/claude/client'), import('../../agents/claude/crew')]);
      describeApiError = crew.describeApiError;
      const client = new Anthropic({ apiKey: s.apiKey, dangerouslyAllowBrowser: true, maxRetries: 1 });
      const m = await client.models.retrieve(s.model);
      toast(`Clé valide : ${m.display_name ?? m.id} est disponible.`);
    } catch (e) {
      toast(describeApiError ? describeApiError(e) : errorFr(e), 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="view">
      <UxHead eyebrow="Réglages" title="Réglages de l’app"
        guide="Moteur des agents, IA gratuites, banques de sons et préférences. Sans clé, tout fonctionne en local sur l’appareil."
        sections={[
          { id: 'set-claude', label: 'Agents Claude' },
          { id: 'set-gateway', label: 'IA hybride' },
          { id: 'set-free', label: 'Fournisseurs gratuits' },
          { id: 'set-banks', label: 'Banques de sons' },
          { id: 'set-prefs', label: 'Préférences' },
        ]} />
      <div className="grid2">
        <div className="card col" style={{ gap: 12 }} id="set-claude">
          <h2 className="h3">Agents Claude</h2>
          <p className="small muted">
            Sans clé, l’équipe locale fait tout sur l’appareil. Avec ta clé d’API Anthropic, Maestro et ses spécialistes Claude comprennent n’importe quelle demande, écrivent eux-mêmes les notes et délèguent entre eux. L’utilisation est facturée sur ton compte Anthropic.
          </p>
          {DEMO ? (
            <p className="small muted">
              Le mode Claude n’est pas disponible dans cette démo web, qui ne fait aucun appel réseau : aucune clé ne t’est demandée ici. Installe l’app Android ou Windows pour utiliser Maestro et ses spécialistes avec ta clé.
            </p>
          ) : (
            <>
              <div className="field">
                <label htmlFor="set-key">Clé d’API Anthropic</label>
                <div className="row">
                  <input id="set-key" className="input grow" type={show ? 'text' : 'password'} value={s.apiKey} placeholder="sk-ant-…" onChange={(e) => set({ apiKey: e.target.value.trim() })} autoComplete="off" spellCheck={false} />
                  <Btn cls="icon small" aria-pressed={show} onClick={() => setShow(!show)} aria-label={show ? 'Masquer la clé' : 'Afficher la clé'}><Icon name="key" /></Btn>
                </div>
                {keyStorageWarning(secretStoreKind(), s.apiKey, !!s.clearKeyConsent) === 'secure' ? (
                  <p className="tiny muted">
                    Elle reste sur cet appareil, chiffrée par le système ({platform.isAndroid ? 'Keystore Android' : 'coffre de l’ordinateur'}), et n’est envoyée qu’à l’API d’Anthropic.
                  </p>
                ) : (
                  <div className="col" style={{ gap: 6 }}>
                    <p className="small">
                      <strong>⚠ Pas de coffre chiffré sur cet appareil.</strong>{' '}
                      {secretStoreKind() === 'basic'
                        ? 'Le trousseau Linux est indisponible : le système ne propose qu’une obfuscation (basic_text), pas un vrai chiffrement. Une clé gardée ici serait lisible par quiconque accède à tes fichiers.'
                        : 'Si tu gardes la clé ici, elle sera stockée en clair dans le stockage local de l’app, lisible par quiconque accède à ce profil ou à ces fichiers.'}{' '}
                      Utilise une clé dédiée à BeatCrew, révocable, avec une limite de dépense dans la console Anthropic.
                    </p>
                    <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                      <input
                        type="checkbox"
                        checked={!!s.clearKeyConsent}
                        onChange={(e) => set({ clearKeyConsent: e.target.checked })}
                        style={{ marginTop: 3 }}
                      />
                      <span className="small">
                        Je comprends : garder ma clé sur cet appareil {secretStoreKind() === 'basic' ? 'sous cette simple obfuscation' : 'en clair'}.
                        Sans cette case, la clé reste en mémoire pour cette session seulement et disparaît à la fermeture.
                      </span>
                    </label>
                    {s.apiKey && s.clearKeyConsent && (
                      <div className="row wrap">
                        <span className="tiny muted">Clé gardée {secretStoreKind() === 'basic' ? 'obfusquée' : 'en clair'} sur cet appareil, à ta demande.</span>
                        <button className="chip" onClick={() => set({ apiKey: '', clearKeyConsent: false })}>Effacer la clé</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="row wrap">
                <Btn cls="small" disabled={!s.apiKey || testing} onClick={() => void test()}>{testing ? <span className="spinner" /> : <Icon name="bolt" />} Tester la clé</Btn>
                <Btn cls="small ghost" onClick={() => openExternal('https://console.anthropic.com/settings/keys')}>Créer une clé (console Anthropic)</Btn>
              </div>
            </>
          )}
          <div className="field">
            <label>Mode par défaut</label>
            <div className="seg" role="group" aria-label="Mode par défaut">
              <Tgl on={s.agentMode === 'local'} onClick={() => set({ agentMode: 'local' })}>Intégrés légers</Tgl>
              <Tgl on={s.agentMode === 'gateway'} onClick={() => set({ agentMode: 'gateway' })}>Cloud gratuit + outils</Tgl>
              <Tgl on={s.agentMode === 'claude'} onClick={() => set({ agentMode: 'claude' })}>Claude</Tgl>
            </div>
          </div>
          <div className="field">
            <label htmlFor="set-model">Modèle de Maestro (producteur)</label>
            <select id="set-model" value={s.model} onChange={(e) => set({ model: e.target.value })}>
              {CLAUDE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} — {m.input} $ / {m.output} $ par million de jetons</option>)}
            </select>
            <p className="tiny muted">{modelInfo(s.model).note}</p>
          </div>
          <div className="field">
            <label htmlFor="set-smodel">Modèle des spécialistes</label>
            <select id="set-smodel" value={s.specialistModel} onChange={(e) => set({ specialistModel: e.target.value })}>
              {CLAUDE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div className="row wrap" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="set-effort">Réflexion de Maestro</label>
              <select id="set-effort" value={s.effort} onChange={(e) => set({ effort: e.target.value as Effort })}>
                {EFFORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-seffort">Réflexion des spécialistes</label>
              <select id="set-seffort" value={s.specialistEffort} onChange={(e) => set({ specialistEffort: e.target.value as Effort })}>
                {EFFORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-turns">Tours max</label>
              <input id="set-turns" className="input" type="number" min={5} max={120} value={s.maxTurns} onChange={(e) => set({ maxTurns: clamp(+e.target.value || 40, 5, 120) })} style={{ width: 90 }} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="set-cost-cap">Plafond de coût par demande (USD)</label>
            <input
              id="set-cost-cap"
              className="input"
              type="number"
              min={0}
              max={MAX_COST_PER_REQUEST_USD_LIMIT}
              step={0.5}
              value={costText ?? String(s.maxCostPerRequestUsd)}
              onChange={(e) => setCostText(e.target.value)}
              onBlur={commitCost}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              style={{ width: 110 }}
            />
            <p className="tiny muted">
              Maestro et ses spécialistes s’arrêtent proprement avant tout nouvel appel dès que ce montant estimé est atteint pour une seule demande (le dernier appel, déjà facturé, peut le dépasser). Par défaut : {DEFAULT_MAX_COST_PER_REQUEST_USD} $. Mets 0 pour ne pas avoir de plafond ; vider le champ ne change rien.
            </p>
            {s.maxCostPerRequestUsd === 0 && (
              <p className="tiny">Aucun plafond : une demande qui boucle peut coûter très cher sur ta clé. Pense à surveiller le compteur et le bouton « Arrêter ».</p>
            )}
          </div>
        </div>

        <AiGatewaySettings />

        <FreeProvidersSettings />

        <Banks />
        <PacksPanel />

        <div className="card col" style={{ gap: 12 }} id="set-prefs">
          <h2 className="h3">Préférences</h2>
          <div className="field">
            <label htmlFor="artist-name-settings">Nom d’artiste (métadonnées des exports)</label>
            <input id="artist-name-settings" className="input" value={s.artistName}
              placeholder="BeatCrew (défaut neutre)"
              onChange={(e) => set({ artistName: e.target.value })} autoComplete="off" />
            <p className="tiny muted">
              Écrit comme artiste dans les WAV, MP3, FLAC, l’export un tap, la sortie pro et les promos.
              Vide = « BeatCrew ». Ton nom d’auteur reste ton choix, jamais codé en dur.
            </p>
          </div>
          <div className="row wrap">
            <Chip on={s.metronome} onClick={() => set({ metronome: !s.metronome })}>Métronome</Chip>
            <Chip on={s.frenchNotes} onClick={() => set({ frenchNotes: !s.frenchNotes })}>Notes en Do Ré Mi</Chip>
          </div>
          <div className="sep" />
          <h2 className="h3" id="panneau-gouts" tabIndex={-1}>Tes goûts</h2>
          {(() => {
            // Un seul instantané : compteur, récap et bouton disent le même chiffre.
            const taste = loadTaste();
            const tasteTotal = tasteCount(taste);
            return (
              <>
                <p className="small muted">
                  Chaque verdict apprend aux agents : garder/jeter une proposition de la crew,
                  « J’aime » / « Pas pour moi », retouches demandées, verrous manuels.
                  Tout vit sur cet appareil et part dans la sauvegarde totale chiffrée
                  (SyncBridge) pour changer d’appareil sans rien perdre. {tasteTotal ? `${tasteTotal} avis enregistré${tasteTotal > 1 ? 's' : ''}.` : 'Aucun avis pour l’instant.'}
                </p>
                <ul className="small" aria-label="Ce que les agents ont appris de toi">
                  {tasteRecap(taste).map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}
                </ul>
                <div className="row wrap">
                  {/* Irréversible et sans annulation : confirmation nommée
                      (lot fiab3), désactivé quand il n'y a rien à effacer. */}
                  <button className="chip" disabled={tasteTotal === 0}
                    onClick={() => {
                      if (!confirmAction(`Effacer tes ${tasteTotal} avis de goût ? Les agents repartiront de zéro, sans retour possible (sauf sauvegarde totale exportée avant).`)) return;
                      const erased = resetTaste();
                      setTasteRev((n) => n + 1);
                      toast(erased
                        ? 'Goûts effacés. La mémoire du cerveau (épisodes, profil) est conservée : dis « oublie tout » dans la discussion pour l’effacer aussi.'
                        : 'Stockage plein : les goûts n’ont pas pu être effacés sur l’appareil.');
                    }}>Effacer mes goûts</button>
                </div>
              </>
            );
          })()}
          <div className="sep" />
          <h2 className="h3">À propos</h2>
          <p className="small muted">
            BeatCrew 1.0 · {platform.name()} · moteur audio Web Audio, sons de batterie et disques samplés générés par l’app (libres de droits). Projets enregistrés automatiquement sur l’appareil.
          </p>
          {platform.isAndroid && (
            <p className="small muted">
              Sauvegarde Android (choix explicite) : tes projets, samples, banques importées et ton workspace CrewOS (IndexedDB) sont inclus dans la sauvegarde automatique d’Android (cloud et transfert vers un nouveau téléphone), pour ne pas perdre ton travail en changeant d’appareil. En revanche, ta clé API, tes réglages et ta session (stockage local du navigateur intégré) n’y sont jamais : sur un nouveau téléphone, il faudra ressaisir ta clé et refaire tes réglages. Tu peux couper la sauvegarde de l’app dans les réglages Android si tu ne veux pas de ce transfert.
            </p>
          )}
          <p className="small muted">Raccourcis : espace = lecture, Ctrl+Z / Ctrl+Y = annuler / rétablir, touches 1-4, A-R, Q-F, W-V = pads.</p>
          <div className="sep" />
          <h2 className="h3">Crédits et licences</h2>
          <p className="small muted">
            Groove des batteurs : les modèles de placement, de nuances, de grooves et de fills de Kicko sont appris sur le Groove MIDI Dataset (Magenta, Google LLC), sous licence Creative Commons Attribution 4.0 — J. Gillick, A. Roberts, J. Engel, M. Gorman, P. Bamman, « Learning to Groove with Inverse Sequence Transformations », ICML 2019 ({credits ? credits.bars : creditsFailed ? 'chiffre indisponible' : '…'} mesures de batteurs professionnels). Aucun enregistrement n’est embarqué : seulement des statistiques.
          </p>
          <p className="small muted">
            Références de mix et d’arrangement : Mixo, Masta et Visio visent les mesures (volume, punch, largeur, courbe tonale, mouvement de l’énergie) de {credits ? credits.heard : creditsFailed ? 'chiffre indisponible' : '…'} productions publiées par des netlabels sous licences Creative Commons sur l’Internet Archive, écoutées par l’oreille de l’équipe. Seules des statistiques par style sont embarquées : aucun son ni aucune note. Merci à leurs artistes ; la liste complète est dans le dépôt (training/CORPUS.md).
          </p>
          <div className="small" role="alert">
            <p>
              ⚠ Progressions d’accords : statistiques issues de Chordonomicon (Kantarelis et al., 2024, arXiv:2410.22046), sous licence CC BY-NC 4.0, et références de mix majoritairement CC NC/ND.
              {' '}Gate datasets (release commerciale) : revendication « libre commercial »
              {' '}{datasetCommercialGate(true).commercialClaimAllowed ? 'autorisée' : 'BLOQUÉE'} tant que ces sources
              ne sont pas validées juridiquement ou désactivées — le gate est branché sur
              chaque release commerciale dans ReleaseDeck (CrewOS).
            </p>
            <ul>
              {datasetCommercialGate(true).blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
            <p className="muted">{datasetCommercialGate(true).disclaimer}</p>
          </div>
          <Notices />
          <p className="small muted">
            Contenu généré par IA : les beats sont composés avec l’assistance d’agents d’IA (locaux ou Claude). Chaque WAV exporté l’indique dans ses métadonnées (titre, logiciel, mention « AI-generated content »). Les sons de batterie, les instruments et les disques samplés sont synthétisés par l’app : aucun échantillon tiers à déclarer.
          </p>
        </div>
      </div>
    </div>
  );
}
