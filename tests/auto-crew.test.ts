// Crew autonome par défaut + effets auto du pipeline (demande Lorenzo :
// « les agents devraient créer seuls », « tout automatique une fois
// lancé », « les effets/mix devraient se régler seuls »).
import { describe, expect, it } from 'vitest';
import { chooseAutoBrief, decideAutoCrew, favouriteGenre, AUTO_CREW_MIN_INTERVAL_MS } from '../src/integration/auto-crew';
import { applyAutoEffectsRack, defaultEffectsRackState } from '../src/integration/effects-rack';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/state/settings';
import { emptyTaste } from '../src/agents/taste';
import { newProject } from '../src/core/project';

const base = {
  enabled: true,
  autonomyLevel: 2,
  demo: false,
  hasPendingProposal: false,
  lastRunAt: 0,
  now: 1_800_000_000_000,
  untouchedDefault: false,
};

describe('crew autonome : activée par défaut, décision honnête', () => {
  it('réglage autoCrew vrai par défaut, y compris anciens réglages sans le champ', () => {
    expect(DEFAULT_SETTINGS.autoCrew).toBe(true);
    expect(normalizeSettings({}).autoCrew).toBe(true);
    expect(normalizeSettings({ autoCrew: false }).autoCrew).toBe(false);
    expect(DEFAULT_SETTINGS.autonomyLevel).toBeGreaterThanOrEqual(2);
  });

  it('premier lancement : crée le morceau courant sans geste', () => {
    expect(decideAutoCrew({ ...base, untouchedDefault: true }).action).toBe('create-current');
  });

  it('projet en cours : proposition séparée, jamais d’écrasement', () => {
    expect(decideAutoCrew(base).action).toBe('create-proposal');
  });

  it('proposition en attente : on la montre, on ne recrée pas', () => {
    expect(decideAutoCrew({ ...base, hasPendingProposal: true }).action).toBe('show-pending');
  });

  it('au plus une création par jour ; demande explicite toujours honorée', () => {
    const recent = { ...base, lastRunAt: base.now - AUTO_CREW_MIN_INTERVAL_MS + 1000 };
    expect(decideAutoCrew(recent).action).toBe('skip');
    expect(decideAutoCrew({ ...recent, manualRequest: true }).action).toBe('create-proposal');
  });

  it('pause, niveau manuel et démo : rien ne se lance tout seul', () => {
    expect(decideAutoCrew({ ...base, enabled: false }).action).toBe('skip');
    expect(decideAutoCrew({ ...base, autonomyLevel: 0 }).action).toBe('skip');
    expect(decideAutoCrew({ ...base, autonomyLevel: 1 }).action).toBe('skip');
    expect(decideAutoCrew({ ...base, demo: true }).action).toBe('skip');
  });

  it('brief zéro-geste : morceau complet, rotation musique du monde, goût respecté', () => {
    const { brief } = chooseAutoBrief(emptyTaste(), base.now);
    expect(brief.structure).toBe('song');
    expect(brief.sampling).toBe('auto');
    expect(brief.genre).toBeTruthy();
    const taste = emptyTaste();
    taste.genres.drill = { likes: 4, dislikes: 0, lanes: {}, presets: {}, bpm: 145 };
    expect(favouriteGenre(taste)).toBe('drill');
    // jour pair : retour au style préféré
    const evenDay = Math.floor(base.now / 86400000) % 2 === 0 ? base.now : base.now + 86400000;
    expect(chooseAutoBrief(taste, evenDay).brief.genre).toBe('drill');
  });
});

describe('effets/mix auto du pipeline', () => {
  it('mode auto (défaut) : reverb/delay/EQ réglés sans geste, journal clair, master intact', () => {
    const project = newProject();
    const melody = project.tracks.find((t) => t.role === 'melody')!;
    melody.mixer.reverb = 0;
    melody.mixer.delay = 0;
    const masterBefore = { ...project.master };
    const result = applyAutoEffectsRack(project, defaultEffectsRackState());
    expect(result.mode).toBe('auto');
    expect(result.applied).toBeGreaterThan(0);
    const after = result.project.tracks.find((t) => t.role === 'melody')!;
    expect(after.mixer.reverb).toBeGreaterThan(0.2);
    expect(after.mixer.delay).toBeGreaterThan(0.15);
    expect(result.project.master).toEqual(masterBefore);
    expect(result.explanations.join(' ')).toMatch(/Reverb|Delay/);
  });

  it('verrou manuel jamais écrasé par l’auto', () => {
    const project = newProject();
    const melody = project.tracks.find((t) => t.role === 'melody')!;
    melody.mixer.reverb = 0.37;
    const rack = defaultEffectsRackState();
    rack.lockedParams[melody.id] = ['reverb'];
    const result = applyAutoEffectsRack(project, rack);
    const after = result.project.tracks.find((t) => t.id === melody.id)!;
    expect(after.mixer.reverb).toBe(0.37);
    expect(after.mixer.delay).toBeGreaterThan(0); // les autres paramètres bougent
  });

  it('mode manuel : rien ne bouge ; assisté : suggestions journalisées non appliquées', () => {
    const project = newProject();
    const manual = { ...defaultEffectsRackState(), projectMode: 'manual' as const };
    const rManual = applyAutoEffectsRack(project, manual);
    expect(rManual.applied).toBe(0);
    expect(rManual.project).toBe(project);

    const assisted = { ...defaultEffectsRackState(), projectMode: 'assisted' as const };
    const rAssisted = applyAutoEffectsRack(project, assisted);
    expect(rAssisted.applied).toBe(0);
    expect(rAssisted.project).toBe(project);
    expect(rAssisted.explanations[0]).toMatch(/assisté/);
  });
});
