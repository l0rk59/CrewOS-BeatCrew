// Discussion avec la crew : historique local, état des modèles
// visible, routage honnête (voir integration/crew-chat.ts).
// Créer/changer = vraie action agents ; avis/discussion = modèle
// local quand il est là, repli règles locales étiqueté sinon.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import {
  crewChatIntent, fallbackCrewReply, isDegenerateText, projectSummary, sanitizeCrewReply, type CrewChatMessage,
} from '../../integration/crew-chat';
import { autoDownloadState, subscribeAutoDownloads } from '../../packs/auto-state';
import { Icon } from '../Icon';

const HISTORY_KEY = 'crewos-beatcrew:crew-chat-history';
const MAX_HISTORY = 100;

function loadHistory(): CrewChatMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return (Array.isArray(parsed) ? parsed : [])
      .filter((m): m is CrewChatMessage => {
        const msg = m as CrewChatMessage;
        return !!msg && typeof msg === 'object' && typeof msg.text === 'string'
          && (msg.role === 'user' || msg.role === 'crew');
      })
      // Une boucle Qwen déjà stockée (bug 2026-12-17) ne se
      // réaffiche pas et ne rentre plus dans le contexte du modèle.
      .filter((m) => m.source !== 'qwen-local' || !isDegenerateText(m.text))
      .slice(-MAX_HISTORY);
  } catch {
    return [];
  }
}

function saveHistory(messages: CrewChatMessage[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-MAX_HISTORY)));
  } catch { /* historique de session seulement si le stockage refuse */ }
}

const SOURCE_LABEL: Record<NonNullable<CrewChatMessage['source']>, string> = {
  agents: 'agents (action réelle)',
  'qwen-local': 'modèle local, sur ton appareil',
  'regles-locales': 'règles locales — pas le modèle',
};

export function CrewChat() {
  const busy = useStore((s) => s.busy);
  const [messages, setMessages] = useState<CrewChatMessage[]>(loadHistory);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [modelLabel, setModelLabel] = useState('modèles…');
  const listRef = useRef<HTMLDivElement>(null);
  const locked = busy || sending;

  const refreshModelLabel = async () => {
    try {
      const { localTierLabel } = await import('../../localai/runtime');
      const auto = autoDownloadState();
      const autoNote = auto.phase === 'running' && auto.current
        ? ` · en cours : ${auto.current}`
        : auto.phase === 'waiting-network' ? ' · en attente de Wi-Fi' : '';
      setModelLabel(`${await localTierLabel()}${autoNote}`);
    } catch {
      setModelLabel('modèles illisibles ; agents actifs');
    }
  };

  useEffect(() => {
    void refreshModelLabel();
    return subscribeAutoDownloads(() => void refreshModelLabel());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveHistory(messages);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const push = (message: CrewChatMessage) =>
    setMessages((prev) => [...prev, message].slice(-MAX_HISTORY));
  const pushCrew = (source: NonNullable<CrewChatMessage['source']>, text: string) =>
    push({ role: 'crew', source, at: Date.now(), text });

  const send = async (preset?: string) => {
    const text = (preset ?? draft).trim();
    if (!text || sending || busy) return;
    setDraft('');
    setSending(true);
    const userMessage: CrewChatMessage = { role: 'user', text, at: Date.now() };
    push(userMessage);
    const intent = crewChatIntent(text);
    try {
      if (intent === 'create' || intent === 'change') {
        // Vraie action des agents, pas une réponse qui fait semblant.
        const { askCrew } = await import('../../state/session');
        await askCrew(text);
        const summary = projectSummary(useStore.getState().project);
        pushCrew('agents', intent === 'create'
          ? `Fait par les agents : ${summary}. Écoute, garde, retouche ou jette.`
          : `Changement appliqué. Projet : ${summary}.`);
      } else {
        const project = useStore.getState().project;
        try {
          const { localCrewChat } = await import('../../localai/tasks');
          const reply = await localCrewChat(
            [...messages, userMessage].map((m) => ({ role: m.role, text: m.text })),
            projectSummary(project),
          );
          pushCrew('qwen-local', sanitizeCrewReply(reply.text));
        } catch (e) {
          // Modèle absent/en erreur, ou sortie bouclée écartée par la
          // garde : repli factuel étiqueté « règles locales — pas le
          // modèle », jamais la boucle, même partielle.
          const degraded = e instanceof Error && /boucl/.test(e.message);
          await refreshModelLabel();
          pushCrew('regles-locales', fallbackCrewReply(intent, project, modelLabel, degraded));
        }
      }
    } catch (e) {
      pushCrew('regles-locales',
        `Action impossible : ${e instanceof Error ? e.message : 'erreur inconnue'}. Rien modifié en silence ; réessaie autrement.`);
    } finally {
      setSending(false);
      void refreshModelLabel();
    }
  };

  return (
    <section className="field" id="panneau-discussion" tabIndex={-1} aria-label="Discussion crew">
      <label htmlFor="cv-chat">Discuter avec la crew</label>
      <details className="cv-model-state">
        <summary>État des modèles locaux</summary>
        <p className="small muted" role="status">{modelLabel}</p>
      </details>
      {messages.length === 0 && (
        <div>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Aucune discussion.
          </p>
          <div className="row wrap">
            {['Crée un afrobeat joyeux', 'Que penses-tu du morceau ?'].map((example) => (
              <button key={example} className="chip" disabled={locked}
                onClick={() => void send(example)}>
                {example}
              </button>
            ))}
          </div>
        </div>
      )}
      {messages.length > 0 && (
        <div
          ref={listRef}
          className="cv-chat-history"
          role="log"
          aria-live="polite"
          aria-label="Historique crew"
        >
          {messages.map((m, i) => (
            <div key={`${m.at}-${i}`} className={m.role === 'user' ? 'cv-msg cv-msg-user' : 'cv-msg'}>
              <div>{m.role === 'crew' ? sanitizeCrewReply(m.text) : m.text}</div>
              {m.role === 'crew' && m.source && (
                <div className="small muted">{SOURCE_LABEL[m.source]}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="cv-chatbar">
        <textarea
          id="cv-chat"
          placeholder="« Crée un afrobeat joyeux », « plus sombre », « ton avis ? »…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={1}
        />
        <button
          className="btn primary"
          disabled={locked || !draft.trim()}
          onClick={() => void send()}
        >
          <Icon name="send" /> {sending ? 'La crew répond…' : 'Envoyer'}
        </button>
      </div>
      {messages.length > 0 && (
        <div style={{ textAlign: 'right' }}>
          <button className="link" onClick={() => setMessages([])}>
            Effacer l’historique local
          </button>
        </div>
      )}
    </section>
  );
}
