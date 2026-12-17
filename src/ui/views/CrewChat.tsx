// Discussion avec la crew : historique local, état des modèles
// visible, routage honnête (voir integration/crew-chat.ts).
// Créer/changer = vraie action agents ; avis/discussion = Qwen
// local quand il est là, repli règles locales étiqueté sinon.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import {
  crewChatIntent, fallbackCrewReply, projectSummary, type CrewChatMessage,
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
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m): m is CrewChatMessage =>
        !!m && typeof m === 'object'
        && ((m as CrewChatMessage).role === 'user' || (m as CrewChatMessage).role === 'crew')
        && typeof (m as CrewChatMessage).text === 'string')
      .slice(-MAX_HISTORY);
  } catch {
    return [];
  }
}

function saveHistory(messages: CrewChatMessage[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-MAX_HISTORY)));
  } catch {
    /* historique de session seulement si le stockage refuse */
  }
}

const SOURCE_LABEL: Record<NonNullable<CrewChatMessage['source']>, string> = {
  agents: 'agents (action réelle)',
  'qwen-local': 'Qwen local, sur ton appareil',
  'regles-locales': 'règles locales — pas le modèle',
};

export function CrewChat() {
  const busy = useStore((s) => s.busy);
  const [messages, setMessages] = useState<CrewChatMessage[]>(loadHistory);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [modelLabel, setModelLabel] = useState('état des modèles : vérification…');
  const listRef = useRef<HTMLDivElement>(null);

  const refreshModelLabel = async () => {
    try {
      const { probeAllModelStates } = await import('../../localai/runtime');
      const states = await probeAllModelStates();
      const label = (id: string, name: string) => {
        const st = states.find((x) => x.modelId === id);
        if (!st) return `${name} : inconnu`;
        if (st.status === 'ready') return `${name} ✅ sur l’appareil, actif`;
        if (st.status === 'downloading') return `${name} ⬇️ téléchargement en cours`;
        if (st.status === 'error') return `${name} ⚠️ ${st.reason}`;
        return `${name} ⏳ pas encore là (téléchargement automatique à l’ouverture, Wi-Fi)`;
      };
      const auto = autoDownloadState();
      const autoNote = auto.phase === 'running' && auto.current
        ? ` · en cours : ${auto.current}`
        : auto.phase === 'waiting-network'
          ? ' · en attente de Wi-Fi (données mobiles détectées)'
          : '';
      setModelLabel(`${label('e5-small', 'e5 (compréhension)') } · ${label('qwen25-05b', 'Qwen (discussion)')}${autoNote}`);
    } catch {
      setModelLabel('état des modèles illisible ici ; les agents déterministes restent actifs');
    }
  };

  useEffect(() => {
    void refreshModelLabel();
    const unsub = subscribeAutoDownloads(() => void refreshModelLabel());
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveHistory(messages);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const push = (message: CrewChatMessage) =>
    setMessages((prev) => [...prev, message].slice(-MAX_HISTORY));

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
        const project = useStore.getState().project;
        push({
          role: 'crew',
          source: 'agents',
          at: Date.now(),
          text: intent === 'create'
            ? `C’est fait par les agents : ${projectSummary(project)}. Écoute depuis le lecteur, garde, retouche ou jette.`
            : `Changement appliqué par les agents. Projet : ${projectSummary(project)}.`,
        });
      } else {
        const project = useStore.getState().project;
        try {
          const { localCrewChat } = await import('../../localai/tasks');
          const reply = await localCrewChat(
            [...messages, userMessage].map((m) => ({ role: m.role, text: m.text })),
            projectSummary(project),
          );
          push({ role: 'crew', source: 'qwen-local', at: Date.now(), text: reply.text });
        } catch {
          // Modèle absent/en erreur : repli factuel étiqueté, jamais simulé.
          await refreshModelLabel();
          push({
            role: 'crew',
            source: 'regles-locales',
            at: Date.now(),
            text: fallbackCrewReply(intent, project, modelLabel),
          });
        }
      }
    } catch (e) {
      push({
        role: 'crew',
        source: 'regles-locales',
        at: Date.now(),
        text: `Action impossible cette fois : ${e instanceof Error ? e.message : 'erreur inconnue'}. Rien n’a été modifié en silence ; réessaie ou demande autrement.`,
      });
    } finally {
      setSending(false);
      void refreshModelLabel();
    }
  };

  return (
    <section className="field" id="panneau-discussion" tabIndex={-1} aria-label="Discussion avec la crew">
      <label htmlFor="cv-chat">Discuter avec la crew</label>
      <p className="small muted" role="status">{modelLabel}</p>
      {messages.length === 0 && (
        <div>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Aucune discussion pour l’instant.
          </p>
          <div className="row wrap">
            {['Crée un afrobeat joyeux', 'Que penses-tu du morceau ?'].map((example) => (
              <button key={example} type="button" className="chip" disabled={busy || sending}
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
          aria-label="Historique de discussion avec la crew"
          style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}
        >
          {messages.map((m, i) => (
            <div
              key={`${m.at}-${i}`}
              style={{
                alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '88%', padding: '8px 10px', borderRadius: 12,
                background: m.role === 'user' ? 'var(--accent, #2dd4bf)' : 'var(--surface, #171a21)',
                color: m.role === 'user' ? '#06251f' : 'inherit',
                border: '1px solid var(--border, #2c313c)',
              }}
            >
              <div>{m.text}</div>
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
          placeholder="« Crée un afrobeat joyeux », « plus sombre », « que penses-tu du morceau ? »…"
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
          type="button"
          className="btn primary"
          disabled={busy || sending || !draft.trim()}
          onClick={() => void send()}
        >
          <Icon name="send" /> {sending ? 'La crew répond…' : 'Envoyer'}
        </button>
      </div>
      {messages.length > 0 && (
        <button
          type="button"
          className="btn small ghost"
          onClick={() => setMessages([])}
        >
          Effacer l’historique local
        </button>
      )}
    </section>
  );
}
