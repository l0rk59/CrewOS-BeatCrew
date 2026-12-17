/** Relais E2EE — écran de branchement (vague infinité, lot B).
 * Aucun serveur n'est déployé : l'écran le dit, prépare tout (URL, jeton,
 * clé de projet, appairage/invitation, file d'attente, synchro auto) et
 * ne prétend « en ligne » qu'après une vraie réponse du serveur. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollabRole } from '../../collab/collab';
import {
  deriveProjectKeyFromPassphrase, generateProjectKey, projectKeyFingerprint,
  unwrapProjectKeyFromInvite, wrapProjectKeyForInvite,
  type PresenceEntry, type RelayCapabilities,
} from '../../collab/relay';
import {
  PAIRING_TTL_MS, encodePairingInvite, fingerprintMatches, outboxView,
  pairingInviteSummary, parsePairingInvite, presenceView, relayErrorFr,
  relayStatus, validateRelayUrl,
} from '../../collab/relay-ui';
import {
  getProjectKey, getRelayToken, loadOutbox, loadRelayConfig, loadRelayMeta,
  relaySecretStorageNote, runRelaySync, saveOutbox, saveRelayConfig,
  setProjectKey, setRelayToken, startRelayAutoSync, testRelayConnection,
} from '../../state/relay-bridge';
import type { ProjectInfo } from '../../state/db';
import './relay-panel.css';

const NAME_KEY = 'crewos-collab-name';

export default function RelayPanel({ projects, onSynced }: {
  projects: ProjectInfo[];
  onSynced: () => void | Promise<void>;
}) {
  const [config, setConfig] = useState(loadRelayConfig);
  const [token, setToken] = useState('');
  const [projectId, setProjectId] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [capabilities, setCapabilities] = useState<RelayCapabilities | null>(null);
  const [presence, setPresence] = useState<PresenceEntry[]>([]);
  const [meta, setMeta] = useState(loadRelayMeta);
  const [queueLines, setQueueLines] = useState<string[]>(() => outboxView(loadOutbox().list()).lines);
  const [queueCounts, setQueueCounts] = useState(() => {
    const box = loadOutbox();
    return { pending: box.pendingCount, dead: box.deadCount };
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<CollabRole, 'owner'>>('editor');
  const [inviteToken, setInviteToken] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [pairingInput, setPairingInput] = useState('');
  const [pairingPreview, setPairingPreview] = useState('');
  const projectsRef = useRef(projects);
  useEffect(() => { projectsRef.current = projects; }, [projects]);

  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const name = localStorage.getItem(NAME_KEY) ?? 'Lorenzo';

  const refreshQueue = useCallback(() => {
    const box = loadOutbox();
    setQueueLines(outboxView(box.list()).lines);
    setQueueCounts({ pending: box.pendingCount, dead: box.deadCount });
    setMeta(loadRelayMeta());
  }, []);

  const refreshFingerprint = useCallback(async (id: string) => {
    const key = await getProjectKey(id);
    setFingerprint(key ? projectKeyFingerprint(key) : '');
  }, []);

  useEffect(() => {
    void getRelayToken().then(setToken);
  }, []);

  // Empreinte lue dans le coffre (système externe) à chaque projet.
  const projectIdForKey = project?.id;
  useEffect(() => {
    if (!projectIdForKey) return;
    let alive = true;
    void getProjectKey(projectIdForKey).then((key) => {
      if (alive) setFingerprint(key ? projectKeyFingerprint(key) : '');
    });
    return () => { alive = false; };
  }, [projectIdForKey]);

  // Synchro automatique zéro geste : ne fait aucun appel sans URL+jeton+clé.
  useEffect(() => startRelayAutoSync({
    projectIds: () => projectsRef.current.map((p) => p.id),
    displayName: () => localStorage.getItem(NAME_KEY) ?? 'Lorenzo',
    onDone: (_id, result) => {
      setCapabilities(result.capabilities);
      setPresence(result.presence);
      refreshQueue();
      void onSynced();
    },
    onError: () => refreshQueue(),
  }), [onSynced, refreshQueue]);

  const status = relayStatus({
    config, capabilities, lastError: meta.lastError, lastSyncAt: meta.lastSyncAt,
    pending: queueCounts.pending, dead: queueCounts.dead,
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
  });

  const updateConfig = (next: typeof config) => {
    setConfig(next);
    saveRelayConfig(next);
    setCapabilities(null); // nouvelle URL = à re-vérifier, jamais « en ligne » sur parole
  };

  const testConnection = async () => {
    setBusy(true);
    try {
      saveRelayConfig(config);
      await setRelayToken(token);
      const caps = await testRelayConnection();
      setCapabilities(caps);
      setMsg(`Relais joignable : protocole v${caps.protocol} chiffré de bout en bout, enveloppes ≤ ${Math.round(caps.maxEnvelopeBytes / 1024 / 1024)} Mo, lots de ${caps.maxBatch}. Il reste la clé de projet ci-dessous, puis la synchro part toute seule.`);
    } catch (e) {
      setCapabilities(null);
      setMsg(relayErrorFr(e));
    } finally { setBusy(false); refreshQueue(); }
  };

  const makeKey = async () => {
    if (!project) return;
    const key = generateProjectKey();
    await setProjectKey(project.id, key);
    await refreshFingerprint(project.id);
    setMsg(`Clé de projet créée pour « ${project.name} ». Empreinte à comparer de vive voix avec l’autre appareil : ${projectKeyFingerprint(key)}. La clé ne part jamais vers le relais.`);
  };

  const deriveKey = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const key = await deriveProjectKeyFromPassphrase(passphrase, project.id);
      await setProjectKey(project.id, key);
      setPassphrase('');
      await refreshFingerprint(project.id);
      setMsg(`Clé dérivée de ta passphrase pour « ${project.name} » (empreinte ${projectKeyFingerprint(key)}). Même passphrase sur le Xiaomi et le PC = même clé, rien à transmettre. Attention : si la passphrase est devinable, cette clé l’est aussi — la clé aléatoire + appairage est plus forte.`);
    } catch (e) { setMsg(relayErrorFr(e)); }
    finally { setBusy(false); }
  };

  const makePairing = async () => {
    if (!project) return;
    const verdict = validateRelayUrl(config.url);
    if (!verdict.ok) { setMsg(verdict.error); return; }
    if (!inviteToken.trim()) {
      setMsg('Jeton d’invitation manquant : il se crée côté hébergeur (RelayCore.addToken) avec le rôle choisi, puis se colle ici. L’app ne peut pas le créer à la place du serveur.');
      return;
    }
    const key = await getProjectKey(project.id);
    if (!key) { setMsg('Pas encore de clé de projet : crée-la ou dérive-la ci-dessus avant d’appairer.'); return; }
    setBusy(true);
    try {
      const wrappedKey = await wrapProjectKeyForInvite(key, inviteToken.trim(), project.id);
      setPairingCode(encodePairingInvite({
        version: 2, url: verdict.normalized, projectId: project.id,
        projectName: project.name, role: inviteRole, token: inviteToken.trim(),
        wrappedKey, fingerprint: projectKeyFingerprint(key),
        inviterName: name, expiresAt: Date.now() + PAIRING_TTL_MS,
      }));
      setMsg('Code d’appairage créé (14 jours). Envoie-le en privé : il contient le jeton d’accès au salon. Vérifie ensuite l’empreinte de vive voix avec l’invité.');
    } catch (e) { setMsg(relayErrorFr(e)); }
    finally { setBusy(false); }
  };

  const previewPairing = () => {
    const parsed = parsePairingInvite(pairingInput);
    setPairingPreview(parsed.ok ? pairingInviteSummary(parsed.invite) : parsed.error);
  };

  const acceptPairing = async () => {
    const parsed = parsePairingInvite(pairingInput);
    if (!parsed.ok) { setMsg(parsed.error); return; }
    const { invite } = parsed;
    setBusy(true);
    try {
      const key = await unwrapProjectKeyFromInvite(invite.wrappedKey, invite.token, invite.projectId);
      if (!fingerprintMatches(key, invite.fingerprint)) {
        setMsg('Appairage refusé : l’empreinte de la clé déballée ne correspond pas à celle annoncée. Code altéré ou faux expéditeur — rien n’a été enregistré.');
        return;
      }
      const nextConfig = { url: invite.url, autoSync: true };
      setConfig(nextConfig);
      saveRelayConfig(nextConfig);
      setToken(invite.token);
      await setRelayToken(invite.token);
      await setProjectKey(invite.projectId, key);
      setProjectId(invite.projectId);
      await refreshFingerprint(invite.projectId);
      setPairingInput('');
      setPairingPreview('');
      setMsg(`Appairage accepté : « ${invite.projectName} » en ${invite.role}, empreinte ${invite.fingerprint} vérifiée. La synchro automatique démarre dès que le relais répond ; sinon tout attend en file, rien n’est perdu.`);
    } catch (e) {
      setMsg(`Appairage refusé : ${relayErrorFr(e)} Rien n’a été enregistré.`);
    } finally { setBusy(false); refreshQueue(); }
  };

  const syncNow = async () => {
    if (!project) return;
    setBusy(true);
    try {
      saveRelayConfig(config);
      await setRelayToken(token);
      const result = await runRelaySync(project.id, name);
      setCapabilities(result.capabilities);
      setPresence(result.presence);
      setMsg(result.report.message
        + (result.appliedProjects.length ? ` Projet(s) mis à jour : ${result.appliedProjects.length}.` : ''));
      await onSynced();
    } catch (e) { setMsg(relayErrorFr(e)); }
    finally { setBusy(false); refreshQueue(); }
  };

  const reviveDead = () => {
    const box = loadOutbox();
    const n = box.reviveDead();
    saveOutbox(box);
    refreshQueue();
    setMsg(n ? `${n} lettre(s) morte(s) relancée(s) : elles repartiront au prochain tour automatique.` : 'Aucune lettre morte à relancer.');
  };

  return (
    <section className="panel" id="panneau-relais" tabIndex={-1} aria-label="Relais chiffré de bout en bout">
      <h2>🔐 Relais E2EE — synchro automatique Xiaomi ↔ PC</h2>
      <div className="relay-status" data-tone={status.tone} role="status">
        <strong>{status.titre}</strong>
        <span>{status.detail}</span>
      </div>
      <p className="muted">
        Le relais est aveugle : chaque version voyage dans une enveloppe AES-256-GCM sous ta clé de
        projet, qu’il ne voit jamais. {relaySecretStorageNote()}
      </p>

      <div className="relay-grid">
        <div>
          <h3>1 · Serveur (à héberger par toi)</h3>
          <div className="form-row">
            <label>URL https du relais
              <input value={config.url} inputMode="url" autoComplete="off"
                placeholder="https://relais.ton-domaine.fr"
                onChange={(e) => updateConfig({ ...config, url: e.target.value })} />
            </label>
            <label>Jeton d’accès (créé côté hébergeur)
              <input value={token} type="password" autoComplete="off"
                placeholder="jeton du salon"
                onChange={(e) => setToken(e.target.value)} />
            </label>
          </div>
          <div className="relay-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => void testConnection()}>
              Tester la connexion
            </button>
            <label className="check">
              <input type="checkbox" checked={config.autoSync}
                onChange={(e) => updateConfig({ ...config, autoSync: e.target.checked })} />
              Synchro automatique (zéro geste)
            </label>
          </div>
        </div>

        <div>
          <h3>2 · Clé de projet</h3>
          <div className="form-row">
            <label>Projet
              <select value={project?.id ?? ''} onChange={(e) => setProjectId(e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          </div>
          {fingerprint
            ? <p>Empreinte de la clé : <span className="relay-fingerprint">{fingerprint}</span><br />
              <span className="muted">Même empreinte sur l’autre appareil = même clé. À comparer de vive voix.</span></p>
            : <p className="muted">Pas encore de clé pour ce projet sur cet appareil.</p>}
          <div className="relay-actions">
            <button type="button" className="btn" disabled={busy || !project} onClick={() => void makeKey()}>
              Créer une clé aléatoire
            </button>
          </div>
          <div className="form-row">
            <label>…ou passphrase (même sur tes appareils)
              <input value={passphrase} type="password" autoComplete="new-password"
                placeholder="10 caractères minimum"
                onChange={(e) => setPassphrase(e.target.value)} />
            </label>
            <button type="button" className="btn" disabled={busy || !project || passphrase.length < 10}
              onClick={() => void deriveKey()}>
              Dériver la clé
            </button>
          </div>
        </div>

        <div>
          <h3>3 · Appairer un appareil / inviter</h3>
          <div className="form-row">
            <label>Rôle de l’invité
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Exclude<CollabRole, 'owner'>)}>
                <option value="editor">Éditeur</option>
                <option value="commenter">Commentateur</option>
                <option value="viewer">Lecteur</option>
              </select>
            </label>
            <label>Jeton d’invitation (créé côté hébergeur)
              <input value={inviteToken} type="password" autoComplete="off"
                placeholder="jeton du rôle choisi"
                onChange={(e) => setInviteToken(e.target.value)} />
            </label>
          </div>
          <div className="relay-actions">
            <button type="button" className="btn" disabled={busy || !project} onClick={() => void makePairing()}>
              Créer le code d’appairage
            </button>
          </div>
          {pairingCode && (
            <div className="form-row">
              <label>Code à envoyer en privé (contient le jeton, expire dans 14 jours)
                <textarea className="relay-code" readOnly rows={3} value={pairingCode}
                  onFocus={(e) => e.target.select()} />
              </label>
            </div>
          )}
        </div>

        <div>
          <h3>Recevoir un appairage</h3>
          <div className="form-row">
            <label>Coller le code reçu
              <textarea className="relay-code" rows={3} value={pairingInput}
                placeholder="crewos-relais-…"
                onChange={(e) => setPairingInput(e.target.value)} />
            </label>
          </div>
          <div className="relay-actions">
            <button type="button" className="btn" disabled={!pairingInput.trim()} onClick={previewPairing}>
              Vérifier le code
            </button>
            <button type="button" className="btn primary" disabled={busy || !pairingInput.trim()}
              onClick={() => void acceptPairing()}>
              Accepter l’appairage
            </button>
          </div>
          {pairingPreview && <p role="status">{pairingPreview}</p>}
        </div>

        <div className="relay-wide">
          <h3>4 · File d’attente et synchro</h3>
          <ul className="relay-lines">
            {queueLines.map((line) => <li key={line}>{line}</li>)}
            {meta.lastReport && <li>Dernier tour : {meta.lastReport}</li>}
            {presence.length > 0 && presenceView(presence).map((line) => <li key={line}>Présence : {line}</li>)}
          </ul>
          <div className="relay-actions">
            <button type="button" className="btn primary" disabled={busy || !project} onClick={() => void syncNow()}>
              Synchroniser maintenant
            </button>
            <button type="button" className="btn" disabled={busy || queueCounts.dead === 0} onClick={reviveDead}>
              Relancer les lettres mortes ({queueCounts.dead})
            </button>
          </div>
          <p className="muted">
            Hors ligne ou serveur éteint : tout attend en file chiffrée sur l’appareil, réessais
            automatiques à délai croissant, lettre morte après 12 échecs (relançable). Conflits :
            fil de commentaires fusionné tout seul, conflit de projet conservé et dit — rien écrasé.
          </p>
        </div>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
