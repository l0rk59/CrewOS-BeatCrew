// Crew autonome par défaut + effets auto du pipeline (demande Lorenzo :
// « les agents devraient créer seuls », « tout automatique une fois
// lancé », « les effets/mix devraient se régler seuls »).
import { describe, expect, it } from 'vitest';
import { chooseAutoBrief, decideAutoCrew, AUTO_CREW_MIN_INTERVAL_MS } from '../src/integration/auto-crew';
import { planFree } from '../src/agents/music/free';
import { GENRES } from '../src/agents/genres';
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

  it('brief zéro-geste LIBRE : aucun genre imposé, mélange du jour déterministe', () => {
    const { brief, label } = chooseAutoBrief(emptyTaste(), base.now);
    expect(brief.structure).toBe('song');
    expect(brief.sampling).toBe('auto');
    expect(brief.free).toBe(true);
    expect(brief.genre).toBe('');
    expect(brief.subgenre).toBeUndefined();
    expect(brief.worldBlueprintId).toBeUndefined();
    expect(label.startsWith('libre — ')).toBe(true);
    for (const g of GENRES) expect(label).not.toContain(g.name);
    // Même jour = même proposition ; le label est celui du plan exact.
    expect(chooseAutoBrief(emptyTaste(), base.now)).toEqual({ brief, label });
    expect(label).toBe(planFree(brief.seed!, {
      energy: brief.energy, complexity: brief.complexity,
    }).label);
    // Sur 31 jours : diversité réelle des mélanges, énergie/humeur variées.
    const day0 = Math.floor(base.now / 86400000) * 86400000;
    const days = Array.from({ length: 31 }, (_, i) => chooseAutoBrief(emptyTaste(), day0 + i * 86400000));
    const plans = days.map((d) => planFree(d.brief.seed!, {
      energy: d.brief.energy, complexity: d.brief.complexity,
    }));
    expect(new Set(plans.map((x) => x.anchorGenre)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(plans.map((x) => x.sources.map((y) => y.id).join('+'))).size)
      .toBeGreaterThanOrEqual(20);
    expect(new Set(days.map((d) => d.brief.energy)).size).toBeGreaterThan(3);
    expect(new Set(plans.map((x) => x.mood)).size).toBeGreaterThan(3);
  });

  it('goût : caractéristiques gardées/jetées dans le brief, pas d’étiquette imposée', () => {
    const taste = emptyTaste();
    taste.genres.drill = { likes: 4, dislikes: 0, lanes: {}, presets: {}, bpm: 145, moods: { joyeux: 3 } };
    taste.verdicts = {
      'a@1': {
        genre: 'drill', mood: 'joyeux', presets: [], bpm: 145, liked: true,
        features: { energy: 0.8, complexity: 0.6, bpm: 145, swing: 52, density: 40, structure: 'song' },
        freeSources: ['drill', 'rap-drill'],
      },
    };
    const { brief, label } = chooseAutoBrief(taste, base.now);
    expect(brief.free).toBe(true);
    expect(brief.genre).toBe('');
    expect(brief.taste?.free?.liked).toBeTruthy();
    expect(brief.taste?.free?.recent).toContain('rap-drill');
    expect(brief.taste?.free?.avoid ?? []).not.toContain('rap-drill');
    expect(label).not.toContain('Drill');
  });

  it('pont goût Spotify : prior faible dans le signal libre, jamais un genre forcé', () => {
    const taste = emptyTaste();
    taste.affinities = { trap: 7.8, drill: 6.2, rnb: 4 };
    taste.moodAffinities = { 'mélancolique': 8 };
    taste.affinitySource = 'seed Spotify de premier lancement';
    const { brief } = chooseAutoBrief(taste, base.now);
    expect(brief.free).toBe(true);
    expect(brief.genre).toBe('');
    expect(brief.taste?.free?.affinities?.trap).toBe(7.8);
    expect(brief.taste?.free?.moods?.['mélancolique']).toBeGreaterThan(0);
  });

  it('verrou de style : prime sur le libre, tous les jours', () => {
    const { brief, label } = chooseAutoBrief(emptyTaste(), base.now,
      { subgenre: 'rap-cloud', intensity: 0.8 });
    expect(brief.free).toBeUndefined();
    expect(brief.subgenre).toBe('rap-cloud');
    expect(brief.styleLocked).toBe(true);
    expect(label).toContain('verrou');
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
    expect(after.mixer.reverb).toBeGreaterThan(0.12); // v6 : envoi différencié, mélodie devant
    expect(after.mixer.delay).toBeGreaterThan(0.1);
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
