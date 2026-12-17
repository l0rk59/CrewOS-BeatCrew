// Radio personnelle (point 5) : une humeur, un tap, la crew enchaîne.
// Garder au passage / passer / arrêter sans quitter l'écoute.
import { MOODS } from '../../agents/genres';
import { useStore } from '../../state/store';
import { keepRadioTrack, setRadioMood, skipRadioTrack, startRadio, stopRadio } from '../../state/session';

export function RadioPanel() {
  const radio = useStore((s) => s.radio);
  const busy = useStore((s) => s.busy);
  const active = radio.status === 'playing' || radio.status === 'generating';
  return (
    <section className="card" id="panneau-radio" tabIndex={-1} aria-label="Radio personnelle" style={{ marginBottom: 12 }}>
      <div className="row wrap" style={{ alignItems: 'baseline', gap: 8 }}>
        <h2 className="h3" style={{ margin: 0 }}>📻 Radio personnelle</h2>
        <span className="small muted">
          Flux continu selon ton humeur : la crew compose, joue et prépare le suivant toute seule.
        </span>
      </div>
      <div className="row wrap" role="group" aria-label="Humeur de la radio" style={{ marginTop: 8 }}>
        {MOODS.map((m) => (
          <button
            key={m.id}
            className={`chip ${radio.mood === m.id ? 'on' : ''}`}
            aria-pressed={radio.mood === m.id}
            onClick={() => setRadioMood(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="small" role="status" style={{ margin: '8px 0' }}>
        {radio.message}
        {radio.playedCount > 0 && ` (${radio.playedCount} morceau(x) joué(s), ${radio.keptCount} gardé(s))`}
      </p>
      <div className="row wrap">
        {!active ? (
          <button className="btn primary" disabled={busy} onClick={() => void startRadio(radio.mood)}>
            ▶ Lancer la radio
          </button>
        ) : (
          <>
            <button className="btn primary" disabled={radio.status !== 'playing'}
              title={radio.status !== 'playing' ? 'Disponible dès que le morceau joue' : undefined}
              onClick={() => void keepRadioTrack()}>
              💾 Garder ce morceau
            </button>
            <button className="btn" disabled={radio.status !== 'playing'}
              title={radio.status !== 'playing' ? 'Disponible dès que le morceau joue' : undefined}
              onClick={() => void skipRadioTrack()}>
              ⏭ Passer
            </button>
            <button className="btn ghost" onClick={stopRadio}>
              ⏹ Arrêter la radio
            </button>
          </>
        )}
      </div>
      <p className="tiny muted" style={{ marginBottom: 0 }}>
        Chaque morceau est un vrai projet sauvegardé dans Mes projets. Garder apprend ton goût
        à la crew ; passer ne compte pas comme un « pas pour moi ». La radio ne redémarre pas
        toute seule au rechargement de l’app.
      </p>
    </section>
  );
}
