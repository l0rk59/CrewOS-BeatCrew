/** Alerte HearingGuard (point 7) : pause/dose, affichée sans geste, fermable. */
import { useEffect, useState } from 'react';
import { HEARING_EVENT } from '../audio/hearing-runtime';
import { requestUnifiedNavigate } from './navigate-event';
import { useStore } from '../state/store';
import { Btn } from '../ui/Chip';
import { Icon } from '../ui/Icon';

export function HearingBanner() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string; message?: string }>).detail;
      if (detail?.type === 'alert' && detail.message) setMessage(detail.message);
    };
    window.addEventListener(HEARING_EVENT, onEvent);
    return () => window.removeEventListener(HEARING_EVENT, onEvent);
  }, []);
  if (!message) return null;
  return (
    <div className="unified-hearing-banner" role="region" aria-label="Alerte audition" style={{
      display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '10px 14px',
      background: 'var(--panel, #171a21)', borderBottom: '1px solid var(--line, #2a2f3a)',
    }}>
      <Icon name="speaker" size={18} />
      {/* inf23 : alerte annoncée une fois, boutons hors région live. */}
      <span role="alert" style={{ flex: '1 1 220px', minWidth: 0 }}>{message}</span>
      <Btn cls="small" style={{ minHeight: 40 }} onClick={() => {
        setMessage('');
        requestUnifiedNavigate({ destId: 'studio', anchor: 'panneau-sante' });
      }}>Voir ma dose</Btn>
      <Btn cls="small" style={{ minHeight: 40 }} onClick={() => {
        // « Je fais une pause » doit pauser pour de vrai (lot fiab3) :
        // avant, le bouton fermait seulement la bannière et le son
        // continuait au même niveau.
        void import('../ui/Transport').then((m) => {
          // togglePlay reprend/démarre hors lecture : ne l'appeler que
          // si ça joue vraiment, sinon ce bouton relancerait le son.
          const s = useStore.getState();
          if (s.playing && !s.paused) m.togglePlay();
          setMessage('');
        }).catch(() => setMessage('Pause impossible pour l’instant : mets la lecture en pause depuis le lecteur.'));
      }}>OK, je fais une pause</Btn>
      <Btn cls="small ghost" style={{ minHeight: 40, minWidth: 40 }}
        aria-label="Fermer cette alerte audition" title="Fermer"
        onClick={() => {
          setMessage('');
          requestAnimationFrame(() => {
            if (!document.activeElement || document.activeElement === document.body) {
              document.getElementById('unified-main')?.focus({ preventScroll: true });
            }
          });
        }}><Icon name="close" size={16} /></Btn>
    </div>
  );
}
