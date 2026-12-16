/** EarLab — quiz d'intervalles WebAudio, adaptatif selon tes erreurs. */
import { useCallback, useMemo, useState } from 'react';
import { playMidi } from '../core/audio';
import { useStore } from '../core/store';

interface IntervalDef { id: string; name: string; semitones: number; hint: string }

export const INTERVALS: IntervalDef[] = [
  { id: 'seconde-mineure', name: 'Seconde mineure', semitones: 1, hint: 'Tension maximale, effet « Jaws ».' },
  { id: 'seconde-majeure', name: 'Seconde majeure', semitones: 2, hint: 'Début de « Frère Jacques ».' },
  { id: 'tierce-mineure', name: 'Tierce mineure', semitones: 3, hint: 'Couleur mineure, mélancolique.' },
  { id: 'tierce-majeure', name: 'Tierce majeure', semitones: 4, hint: 'Couleur majeure, lumineuse.' },
  { id: 'quarte', name: 'Quarte juste', semitones: 5, hint: 'Début de « La Marseillaise » (Allons…).' },
  { id: 'triton', name: 'Triton', semitones: 6, hint: 'Diabolus in musica, très instable.' },
  { id: 'quinte', name: 'Quinte juste', semitones: 7, hint: 'Début de « Star Wars » (thème).' },
  { id: 'sixte-mineure', name: 'Sixte mineure', semitones: 8, hint: 'Ample et sombre.' },
  { id: 'sixte-majeure', name: 'Sixte majeure', semitones: 9, hint: 'Ample et douce.' },
  { id: 'octave', name: 'Octave', semitones: 12, hint: 'Même note, plus aiguë.' },
];

interface Question {
  interval: IntervalDef;
  rootMidi: number;
  choices: IntervalDef[];
}

/** Tirage adaptatif : les intervalles souvent ratés reviennent plus souvent. */
export function pickInterval(
  errors: Record<string, number>,
  attempts: Record<string, number>,
  rand: () => number = Math.random,
): IntervalDef {
  const weights = INTERVALS.map((iv) => {
    const att = attempts[iv.id] ?? 0;
    const err = errors[iv.id] ?? 0;
    const errorRate = att > 0 ? err / att : 0.3;
    return 1 + errorRate * 3; // jusqu'à ×4 pour les points faibles
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < INTERVALS.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return INTERVALS[i]!;
  }
  return INTERVALS[INTERVALS.length - 1]!;
}

function makeQuestion(errors: Record<string, number>, attempts: Record<string, number>): Question {
  const interval = pickInterval(errors, attempts);
  const rootMidi = 57 + Math.floor(Math.random() * 13); // La3..La4
  const others = INTERVALS.filter((i) => i.id !== interval.id)
    .sort(() => Math.random() - 0.5)
    .slice(0, 3);
  const choices = [...others, interval].sort(() => Math.random() - 0.5);
  return { interval, rootMidi, choices };
}

export default function EarLab() {
  const { state, dispatch } = useStore();
  const [question, setQuestion] = useState<Question | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const [session, setSession] = useState({ total: 0, correct: 0 });

  const play = useCallback((q: Question) => {
    playMidi(q.rootMidi, 0);
    playMidi(q.rootMidi + q.interval.semitones, 0.85);
  }, []);

  const next = useCallback(() => {
    const q = makeQuestion(state.learning.earErrors, state.learning.earAttempts);
    setQuestion(q);
    setAnswered(null);
    play(q);
  }, [state.learning, play]);

  const answer = (choice: IntervalDef) => {
    if (!question || answered) return;
    const correct = choice.id === question.interval.id;
    setAnswered(choice.id);
    setSession((s) => ({ total: s.total + 1, correct: s.correct + (correct ? 1 : 0) }));
    dispatch({ type: 'ear/record', correct, intervalId: question.interval.id });
  };

  const weakSpots = useMemo(() => INTERVALS
    .map((iv) => ({
      iv,
      attempts: state.learning.earAttempts[iv.id] ?? 0,
      errors: state.learning.earErrors[iv.id] ?? 0,
    }))
    .filter((w) => w.attempts > 0)
    .sort((a, b) => b.errors / b.attempts - a.errors / a.attempts),
  [state.learning]);

  const accuracy = state.ear.total ? Math.round((state.ear.correct / state.ear.total) * 100) : null;

  return (
    <div className="page">
      <header className="page-head">
        <h1>👂 EarLab</h1>
        <p className="subtitle">
          Reconnais l’intervalle joué. Le quiz est adaptatif : tes points faibles
          reviennent plus souvent, grâce à l’historique d’erreurs local.
        </p>
      </header>

      <section className="stats-row" aria-label="Progression EarLab">
        <div className="stat static"><strong>{state.ear.total}</strong><span>Réponses totales</span></div>
        <div className="stat static"><strong>{accuracy !== null ? `${accuracy} %` : '—'}</strong><span>Précision</span></div>
        <div className="stat static"><strong>{state.ear.streak}</strong><span>Série en cours</span></div>
        <div className="stat static"><strong>{state.ear.bestStreak}</strong><span>Meilleure série</span></div>
        <div className="stat static"><strong>{session.correct}/{session.total}</strong><span>Cette session</span></div>
      </section>

      <section className="panel ear-panel" aria-label="Quiz d’intervalles">
        {!question ? (
          <>
            <p>Deux notes vont être jouées. À toi d’identifier l’intervalle.</p>
            <button type="button" className="btn primary big" onClick={next}>▶ Commencer</button>
          </>
        ) : (
          <>
            <div className="card-actions">
              <button type="button" className="btn" onClick={() => play(question)}>🔁 Réécouter</button>
              {answered && (
                <button type="button" className="btn primary" onClick={next}>Question suivante →</button>
              )}
            </div>
            <div className="choice-grid" role="group" aria-label="Choix d’intervalle">
              {question.choices.map((choice) => {
                const isAnswer = choice.id === question.interval.id;
                const isPicked = answered === choice.id;
                const cls = answered
                  ? isAnswer ? 'choice correct' : isPicked ? 'choice wrong' : 'choice'
                  : 'choice';
                return (
                  <button
                    key={choice.id} type="button" className={cls}
                    disabled={Boolean(answered)}
                    onClick={() => answer(choice)}
                  >
                    {choice.name}
                    <small>{choice.semitones} demi-ton{choice.semitones > 1 ? 's' : ''}</small>
                  </button>
                );
              })}
            </div>
            {answered && (
              <p className="notice" role="status">
                {answered === question.interval.id
                  ? `✅ Bravo, c’était bien une ${question.interval.name.toLowerCase()}.`
                  : `❌ C’était une ${question.interval.name.toLowerCase()}.`}{' '}
                {question.interval.hint}
              </p>
            )}
          </>
        )}
      </section>

      {weakSpots.length > 0 && (
        <section className="panel" aria-label="Points faibles">
          <h2>🎯 Tes points faibles (le quiz s’y adapte)</h2>
          <ul className="feed">
            {weakSpots.slice(0, 5).map(({ iv, attempts, errors }) => (
              <li key={iv.id}>
                <div className="feed-item static">
                  <span>{iv.name} — {errors} erreur(s) sur {attempts} essai(s)</span>
                  <small>{iv.hint}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
