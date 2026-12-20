// Discussion avec la crew : historique local, état des modèles
// visible, routage honnête (voir integration/crew-chat.ts).
// Créer/changer = vraie action agents ; avis/discussion = modèle
// local quand il est là, repli règles locales étiqueté sinon.
import { useEffect, useRef, useState } from 'react';
import { toast, useStore } from '../../state/store';
import { isEmptyProject } from '../../core/project';
import {
  crewChatIntent, fallbackCrewReply, isDegenerateText, projectSummary, replyContradictsFacts, sanitizeCrewReply, splitTrailingAction, splitVerbalVerdict, verbalBlindChoice, type CrewChatMessage,
} from '../../integration/crew-chat';
import { autoDownloadState, subscribeAutoDownloads } from '../../packs/auto-state';
import { Icon } from '../Icon';
import { errorFr } from '../../core/util';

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
  const emptyProject = useStore((s) => isEmptyProject(s.project));
  const [messages, setMessages] = useState<CrewChatMessage[]>(loadHistory);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [modelLabel, setModelLabel] = useState('modèles…');
  const [brainLines, setBrainLines] = useState<string[]>([]);
  const [anticipation, setAnticipation] = useState('');
  // Contenu des deux <details> monté seulement ouvert (audit inf14 :
  // boutons « Annuler l'anticipation » / « Oublier » dans le DOM froid).
  const [modelOpen, setModelOpen] = useState(false);
  const [brainOpen, setBrainOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const locked = busy || sending;

  const refreshModelLabel = async () => {
    try {
      const { localTierLabel } = await import('../../localai/runtime');
      const auto = autoDownloadState();
      const autoNote = auto.phase === 'running' && auto.current
        ? ` · en cours : ${auto.current}`
        : auto.phase === 'waiting-network' ? ' · en attente de Wi-Fi'
        : auto.phase === 'retrying' ? ' · coupure, reprise automatique en attente'
        : auto.phase === 'error' ? ' · téléchargement en échec, reprise automatique prévue' : '';
      setModelLabel(`${await localTierLabel()}${autoNote}`);
    } catch {
      setModelLabel('modèles illisibles ; agents actifs');
    }
  };

  const refreshBrain = async () => {
    try {
      const session = await import('../../state/session');
      setBrainLines(session.brainRecap());
      setAnticipation(session.anticipationStatus().message);
    } catch { /* récap indisponible : la discussion reste utilisable */ }
  };

  useEffect(() => {
    void refreshModelLabel();
    void refreshBrain();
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
      // Commande mémoire (« je préfère… », « plus jamais de… »,
      // « oublie… ») : action réelle sur le profil, avant tout routage
      // créer/changer — « plus jamais de cloches » n'est pas un mix.
      const session = await import('../../state/session');
      // Choix A/B dit en phrase pendant un duel actif : il tranche le
      // duel (goût + cerveau), avant la lecture « je préfère… » profil.
      const blindChoice = verbalBlindChoice(text);
      if (blindChoice !== null) {
        if (session.blindBattleState().active) {
          pushCrew('agents', session.chooseBlindSide(blindChoice).join(' '));
          await refreshBrain();
          return;
        }
        const series = await import('../../state/blind-series');
        if (series.blindSeriesState().active) {
          pushCrew('agents', (await series.chooseSeriesSide(blindChoice)).join(' '));
          await refreshBrain();
          return;
        }
      }
      // Verdict dit en phrase : garder/jeter appris comme au bouton.
      // Phrase composée (inf17) : « je le garde mais plus sombre »
      // applique le verdict PUIS la retouche — avant, le verdict
      // tombait dans la retouche et n'apprenait rien.
      const verbal = splitVerbalVerdict(text);
      if (verbal) {
        const verdictLine = await session.applyVerbalVerdict(verbal.liked);
        if (verbal.action) {
          await session.askCrew(verbal.action);
          pushCrew('agents', `${verdictLine} Retouche appliquée : ${projectSummary(useStore.getState().project)}.`);
        } else {
          pushCrew('agents', verdictLine);
        }
        await refreshBrain();
        return;
      }
      // Commande mémoire + action composée (« plus jamais de
      // cloches, refais le mix ») : les deux moitiés, dans l'ordre.
      const composed = splitTrailingAction(text);
      const memoryLine = session.applyBrainMemoryCommand(composed?.head ?? text);
      if (memoryLine) {
        if (composed) {
          await session.askCrew(composed.action);
          pushCrew('agents', `${memoryLine} Action appliquée : ${projectSummary(useStore.getState().project)}.`);
        } else {
          pushCrew('agents', memoryLine);
        }
        await refreshBrain();
        return;
      }
      if (intent === 'create' || intent === 'change') {
        // Vraie action des agents, pas une réponse qui fait semblant.
        await session.askCrew(text);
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
            {},
            session.brainChatContext(project),
          );
          const clean = sanitizeCrewReply(reply.text);
          // BPM inventé ≠ faits fournis : repli factuel étiqueté.
          if (replyContradictsFacts(clean, `${projectSummary(project)} ${session.brainChatContext(project)}`)) {
            pushCrew('regles-locales', fallbackCrewReply(
              intent, project, modelLabel, true, session.brainChatContext(project),
            ));
          } else {
            pushCrew('qwen-local', clean);
          }
        } catch (e) {
          // Modèle absent/en erreur, ou sortie bouclée écartée par la
          // garde : repli factuel étiqueté « règles locales — pas le
          // modèle », jamais la boucle, même partielle.
          const degraded = e instanceof Error && /boucl/.test(e.message);
          await refreshModelLabel();
          pushCrew('regles-locales', fallbackCrewReply(
            intent, project, modelLabel, degraded, session.brainChatContext(project),
          ));
        }
      }
    } catch (e) {
      pushCrew('regles-locales',
        `Action impossible : ${errorFr(e)}. Rien modifié en silence ; réessaie autrement.`);
    } finally {
      setSending(false);
      void refreshModelLabel();
      void refreshBrain();
    }
  };

  return (
    <section className="field" id="panneau-discussion" tabIndex={-1} aria-label="Discussion crew">
      <label htmlFor="cv-chat">Discuter avec la crew</label>
      <details className="cv-model-state" open={modelOpen}
        onToggle={(e) => setModelOpen(e.currentTarget.open)}>
        <summary>État des modèles locaux</summary>
        {modelOpen && <p className="small muted" role="status">{modelLabel}</p>}
      </details>
      <details className="cv-model-state" open={brainOpen}
        onToggle={(e) => setBrainOpen(e.currentTarget.open)}>
        <summary>Ce que le cerveau retient de toi</summary>
        {brainOpen && (<>
        {brainLines.length === 0 && !anticipation && (
          <p className="small muted" style={{ margin: '4px 0' }}>Rien retenu pour l’instant : garde ou jette un morceau, ou dis « je préfère… », et le cerveau retiendra.</p>
        )}
        {brainLines.map((line) => (
          <p key={line} className="small muted" style={{ margin: '4px 0' }}>{line}</p>
        ))}
        {anticipation && (
          <p className="small muted" role="status" style={{ margin: '4px 0' }}>{anticipation}</p>
        )}
        <div className="row wrap">
          <button className="chip" onClick={() => {
            void import('../../state/session').then((session) => {
              session.cancelAnticipation();
              void refreshBrain();
            }).catch((e: unknown) => {
              toast(`Anticipation non annulée : ${errorFr(e)}`, 'error');
            });
          }}>
            Annuler l’anticipation
          </button>
          <button className="chip" disabled={locked}
            onClick={() => void send('oublie le dernier')}>
            Oublier le dernier épisode
          </button>
        </div>
        </>)}
      </details>
      {messages.length === 0 && (
        <div>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Aucune discussion.
          </p>
          <div className="row wrap">
            {/* Audit inf19 : « Que penses-tu du morceau ? » avant tout
                morceau. Sans morceau, la suggestion parle création. */}
            {['Crée un afrobeat joyeux', emptyProject ? 'Surprends-moi, crée en libre' : 'Que penses-tu du morceau ?'].map((example) => (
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
          tabIndex={0}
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
      {locked && (
        <p className="small muted" role="status" style={{ margin: '0 0 6px' }}>
          {sending ? 'La crew répond…' : 'La crew travaille : ton message partira dès qu’elle a fini, écris-le en attendant.'}
        </p>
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
