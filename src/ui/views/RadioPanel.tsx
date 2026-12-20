// Radio personnelle (point 5) : une humeur, un tap, la crew enchaîne.
// Garder au passage / passer / arrêter sans quitter l'écoute.
//
// Audit inf14 : repliée tant qu'elle ne joue pas. Elle doublait les
// 10 humeurs du brief juste en dessous (20 boutons d'humeur sur
// l'écran Créer froid) ; le résumé porte l'état, un tap ouvre, et
// dès qu'elle joue/génère elle reste dépliée — garder/passer/arrêter
// ne doivent jamais passer derrière un accordéon. L'ancre
// panneau-radio ouvre le <details> (seek de la coquille).
import { useState } from 'react';
import { MOODS } from '../../agents/genres';
import { useStore } from '../../state/store';
import { keepRadioTrack, setRadioMood, skipRadioTrack, startRadio, stopRadio } from '../../state/session';
import { Btn, Chip } from '../Chip';

export function RadioPanel() {
  const radio = useStore((s) => s.radio);
  const busy = useStore((s) => s.busy);
  const active = radio.status === 'playing' || radio.status === 'generating';
  // null = automatique (dépliée seulement active) ; un tap de Lorenzo
  // tranche ensuite, dans les deux sens.
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  // Nouvelle écoute = retour en automatique dépliée : un repli ancien
  // ne doit pas cacher Garder/Passer/Arrêter de la radio qui démarre.
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (active) setUserOpen(null);
  }
  const open = userOpen ?? active;
  const moodLabel = MOODS.find((m) => m.id === radio.mood)?.label;
  return (
    <details className="card cv-fold" id="panneau-radio" tabIndex={-1} aria-label="Radio personnelle"
      style={{ marginBottom: 12 }} open={open}
      onToggle={(e) => setUserOpen(e.currentTarget.open)}>
      <summary>
        <span>📻 Radio personnelle</span>
        <span className="cv-fold-value">
          {active
            ? `${radio.status === 'playing' ? 'En écoute' : 'La crew prépare le morceau'}${moodLabel ? ` · ${moodLabel}` : ''}`
            : `Flux continu selon ton humeur${moodLabel ? ` · ${moodLabel}` : ''}`}
        </span>
      </summary>
      {open && (
        <>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            La crew compose, joue et prépare le suivant toute seule.
          </p>
          <div className="row wrap" role="group" aria-label="Humeur de la radio" style={{ marginTop: 8 }}>
            {MOODS.map((m) => (
              <Chip
                key={m.id}
                on={radio.mood === m.id}
                onClick={() => setRadioMood(m.id)}
              >
                {m.label}
              </Chip>
            ))}
          </div>
          <p className="small" role="status" style={{ margin: '8px 0' }}>
            {radio.message}
            {radio.playedCount > 0 && ` (${radio.playedCount} morceau${radio.playedCount > 1 ? 'x' : ''} joué${radio.playedCount > 1 ? 's' : ''}, ${radio.keptCount} gardé${radio.keptCount > 1 ? 's' : ''})`}
          </p>
          <div className="row wrap">
            {!active ? (
              <Btn cls="primary" disabled={busy} onClick={() => void startRadio(radio.mood)}>
                ▶ Lancer la radio
              </Btn>
            ) : (
              <>
                <Btn cls="primary" disabled={radio.status !== 'playing'}
                  title={radio.status !== 'playing' ? 'Disponible dès que le morceau joue' : undefined}
                  onClick={() => void keepRadioTrack()}>
                  💾 Garder ce morceau
                </Btn>
                <Btn disabled={radio.status !== 'playing'}
                  title={radio.status !== 'playing' ? 'Disponible dès que le morceau joue' : undefined}
                  onClick={() => void skipRadioTrack()}>
                  ⏭ Passer
                </Btn>
                <Btn cls="ghost" onClick={stopRadio}>
                  ⏹ Arrêter la radio
                </Btn>
              </>
            )}
          </div>
          <p className="tiny muted" style={{ marginBottom: 0 }}>
            Chaque morceau est un vrai projet sauvegardé dans Mes projets. Garder apprend ton goût
            à la crew ; passer ne compte pas comme un « pas pour moi ». La radio ne redémarre pas
            toute seule au rechargement de l’app.
          </p>
        </>
      )}
    </details>
  );
}
