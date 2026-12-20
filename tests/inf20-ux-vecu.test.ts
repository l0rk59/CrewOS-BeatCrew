// Audit vécu inf20 (cap excellent réaliste, automatique partout,
// libre par défaut) : premier lancement + création longue en Chromium
// VM (création > 2 min, digger ~30 s sans événement, mastering
// > 100 s), reload pendant création, 404 console releases au boot.
// Défauts prouvés puis corrigés à la cause :
// 1. Attente muette/mentie : bannière générique + compteur gelé
//    pendant les phases synchrones, aucune phase réelle affichée.
//    → phase dérivée du journal des agents, ligne d'attente honnête
//      (temps réel, étape longue dite, jamais de faux pourcentage),
//      yield qui laisse peindre entre phases.
// 2. Reload pendant création : repartait en silence, autre graine,
//    attente doublée ; morceau atterri juste avant = second morceau
//    le même jour. → marqueur persisté, reprise même graine dite
//    une fois, atterri reconnu, manuelle/anticipation dites sans
//    rejeu, jamais d'écrasement du projet ouvert.
// 3. 404 releases au boot : URL héritée …/releases/latest répond
//    404 sans release et Chromium logue l'erreur console ; en e2e
//    VM, l'interception servait l'API GitHub comme un fichier dist
//    absent (404). → normalisation vers la liste (200 []), stub e2e
//    explicite « aucune release ».
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  creationPhaseLabel, creationWaitLine, decideCreationResume,
  type CreationInProgress,
} from '../src/integration/creation-progress';
import { normalizeUpdateManifestUrl } from '../src/platform/update';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('inf20 phase réelle de création (journal des agents)', () => {
  it('chaque étape longue du pipeline a sa phase, les fins non', () => {
    expect(creationPhaseLabel('director', 'start', 'Direction artistique…'))
      .toBe('Direction artistique…');
    expect(creationPhaseLabel('sound', 'start', 'Je monte la palette : …'))
      .toBe('Palette de sons…');
    expect(creationPhaseLabel('digger', 'info', 'Je presse un disque rêveur…'))
      .toContain('digger');
    expect(creationPhaseLabel('arranger', 'start', 'Je découpe le morceau…'))
      .toBe('Composition des parties…');
    expect(creationPhaseLabel('critic', 'start', 'Tournoi borné des candidats…'))
      .toContain('Tournoi');
    expect(creationPhaseLabel('mix', 'start', 'J’écoute chaque piste…'))
      .toContain('Mix mesuré');
    expect(creationPhaseLabel('master', 'start', 'Mastering…'))
      .toContain('Mastering mesuré');
    // Un « done » ne relance pas une phase fantôme.
    expect(creationPhaseLabel('master', 'done', 'Volume final -14 LUFS.')).toBeNull();
    expect(creationPhaseLabel('producer', 'done', '« X » est prêt')).toBeNull();
  });

  it('le pipeline journalise le tournoi avant de le courir (phase visible)', () => {
    const producer = read('src/agents/producer.ts');
    const logAt = producer.indexOf("log('critic', 'start', 'Tournoi borné");
    const runAt = producer.indexOf('await runTournament');
    expect(logAt).toBeGreaterThan(-1);
    expect(logAt).toBeLessThan(runAt);
  });

  it('phase branchée à la source unique (journal) et effacée au repos', () => {
    const session = read('src/state/session.ts');
    expect(session).toContain('creationPhaseLabel(agent, kind, text)');
    expect(session).toContain('setBusyPhase(phase)');
    const store = read('src/state/store.ts');
    expect(store).toContain("busyPhase: ''");
    // Bannière + mini-présence + barre busy lisent la même phase.
    expect(read('src/ui/views/AutoCrewBanner.tsx')).toContain('creationWaitLine({');
    expect(read('src/unified/CrewMini.tsx')).toContain('busyPhase || busyLabel');
    expect(read('src/ui/App.tsx')).toContain('{busyPhase || busyLabel}');
  });

  it('yield laisse peindre (rAF borné), jamais bloqué onglet masqué', () => {
    const types = read('src/agents/types.ts');
    expect(types).toContain('requestAnimationFrame');
    expect(types).toContain("document.visibilityState === 'visible'");
    expect(types).toContain('setTimeout(finish, 50)');
  });
});

describe('inf20 ligne d’attente honnête', () => {
  it('phase + temps réel, repère seulement quand c’est long', () => {
    const short = creationWaitLine({
      startedAt: 0, now: 12_000, phase: 'Palette de sons…', lastActivityAt: 10_000,
    });
    expect(short).toContain('Étape en cours : Palette de sons…');
    expect(short).toContain('depuis 12 s');
    expect(short).not.toContain('plusieurs minutes');
    expect(short).not.toMatch(/\d+ ?%/);
    const long = creationWaitLine({
      startedAt: 0, now: 150_000, phase: 'Mastering mesuré…', lastActivityAt: 145_000,
    });
    expect(long).toContain('depuis 2 min 30 s');
    expect(long).toContain('plusieurs minutes sont possibles');
    expect(long).toContain('reprise sera dite');
  });

  it('étape sans signe depuis longtemps : dite, pas un compteur muet', () => {
    const silent = creationWaitLine({
      startedAt: 0, now: 200_000, phase: 'Mastering mesuré…', lastActivityAt: 100_000,
    });
    expect(silent).toContain('étape longue');
    expect(silent).toContain('dernier signe il y a 1 min 40 s');
    expect(silent).toContain('Arrêter reste possible');
  });
});

describe('inf20 reprise après reload pendant création', () => {
  const marker: CreationInProgress = {
    startedAt: 1_000, asCurrent: true, label: 'libre — énergique', variant: 2,
  };
  const ctx = {
    hasPendingProposal: false, currentLanded: false,
    untouchedDefault: true, crewAllowed: true,
  };

  it('interrompue au premier lancement : reprise en projet ouvert', () => {
    expect(decideCreationResume(marker, ctx)).toEqual({ action: 'resume', asCurrent: true });
  });

  it('projet ouvert plus le défaut intact : reprise en proposition, zéro écrasement', () => {
    expect(decideCreationResume(marker, { ...ctx, untouchedDefault: false }))
      .toEqual({ action: 'resume', asCurrent: false });
    expect(decideCreationResume({ ...marker, asCurrent: false }, ctx))
      .toEqual({ action: 'resume', asCurrent: false });
  });

  it('morceau atterri avant le reload : reconnu, pas de doublon', () => {
    expect(decideCreationResume(marker, { ...ctx, currentLanded: true }))
      .toEqual({ action: 'landed' });
  });

  it('proposition déjà sauvegardée : rien à reprendre, elle s’affiche', () => {
    expect(decideCreationResume(marker, { ...ctx, hasPendingProposal: true }))
      .toEqual({ action: 'none' });
    expect(decideCreationResume(null, ctx)).toEqual({ action: 'none' });
    expect(decideCreationResume({ ...marker, startedAt: 0 }, ctx)).toEqual({ action: 'none' });
  });

  it('manuelle, anticipation, pause : dites une fois, pas rejouées', () => {
    expect(decideCreationResume({ ...marker, manual: true }, ctx))
      .toEqual({ action: 'tell-only', reason: 'manual' });
    expect(decideCreationResume({ ...marker, anticipation: true }, ctx))
      .toEqual({ action: 'tell-only', reason: 'anticipation' });
    expect(decideCreationResume(marker, { ...ctx, crewAllowed: false }))
      .toEqual({ action: 'tell-only', reason: 'paused' });
  });

  it('marqueur persisté avant, effacé aux fins vécues, même graine à la reprise', () => {
    const session = read('src/state/session.ts');
    // Écrit avant le travail, avec la variante comptée.
    expect(session).toContain('inProgress: {');
    expect(session).toContain('startedAt, asCurrent, label, variant,');
    // Reprise : variante du marqueur, brief au jour du début interrompu.
    expect(session).toContain('const variant = resume ? resume.variant');
    expect(session).toContain('resume ? resume.startedAt : Date.now()');
    expect(session).toContain('Reprise après rechargement : la création interrompue');
    // Succès (2 chemins) et échec/arrêt explicite effacent le marqueur.
    expect(session.match(/inProgress: null/g)?.length).toBeGreaterThanOrEqual(4);
    // Création manuelle : marqueur + finally de session.
    expect(session).toContain('manual: true');
    expect(session).toContain('record.inProgress?.manual && record.inProgress.startedAt === manualStartedAt');
  });
});

describe('inf20 update sans 404 console au boot', () => {
  it('URL héritée releases/latest réécrite vers la liste (200 [] sans release)', () => {
    expect(normalizeUpdateManifestUrl(
      'https://api.github.com/repos/l0rk59/CrewOS-BeatCrew/releases/latest',
    )).toBe('https://api.github.com/repos/l0rk59/CrewOS-BeatCrew/releases?per_page=10');
    expect(normalizeUpdateManifestUrl(
      'https://github.com/l0rk59/CrewOS-BeatCrew/releases/latest/download/latest.json',
    )).toBe('https://api.github.com/repos/l0rk59/CrewOS-BeatCrew/releases?per_page=10');
  });

  it('liste déjà bonne et manifeste personnalisé inchangés', () => {
    const list = 'https://api.github.com/repos/l0rk59/CrewOS-BeatCrew/releases?per_page=10';
    expect(normalizeUpdateManifestUrl(list)).toBe(list);
    const custom = 'https://example.com/latest.json';
    expect(normalizeUpdateManifestUrl(custom)).toBe(custom);
  });

  it('normalisation appliquée au stockage et à chaque vérification', () => {
    const update = read('src/platform/update.ts');
    expect(update).toContain('normalizeUpdateManifestUrl(stored)');
    expect(update).toContain('normalizeUpdateManifestUrl(opts.manifestUrl ?? updateManifestUrl())');
  });

  it('e2e VM : l’API releases est stubée « aucune release », pas servie en 404 dist', () => {
    const lib = read('e2e/lib.mjs');
    expect(lib).toContain("u.hostname === 'api.github.com'");
    expect(lib).toContain('/releases');
    expect(lib).toContain("body: '[]'");
  });
});
