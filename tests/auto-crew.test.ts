// Crew autonome par défaut + effets auto du pipeline (demande Lorenzo :
// « les agents devraient créer seuls », « tout automatique une fois
// lancé », « les effets/mix devraient se régler seuls »).
import { describe, expect, it } from 'vitest';
import { autoCrewRotation, chooseAutoBrief, decideAutoCrew, favouriteGenre, tasteChoiceGenre, AUTO_CREW_MIN_INTERVAL_MS } from '../src/integration/auto-crew';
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

  it('brief zéro-geste : morceau complet, rotation 15 genres + 16 blueprints', () => {
    const { brief } = chooseAutoBrief(emptyTaste(), base.now);
    expect(brief.structure).toBe('song');
    expect(brief.sampling).toBe('auto');
    expect(brief.genre).toBeTruthy();
    const rotation = autoCrewRotation();
    expect(rotation).toHaveLength(31);
    expect(new Set(rotation.filter((x) => x.kind === 'genre').map((x) => x.genre)).size).toBe(15);
    expect(new Set(rotation.filter((x) => x.kind === 'blueprint').map((x) => x.worldBlueprintId)).size).toBe(16);
    // Sur 31 jours sans goût : chaque genre et chaque blueprint passe.
    const day0 = Math.floor(base.now / 86400000) * 86400000;
    const briefs = Array.from({ length: 31 }, (_, i) => chooseAutoBrief(emptyTaste(), day0 + i * 86400000).brief);
    expect(new Set(briefs.filter((b) => !b.worldBlueprintId).map((b) => b.genre)).size).toBe(15);
    expect(new Set(briefs.map((b) => b.worldBlueprintId).filter(Boolean)).size).toBe(16);
    // Énergie/complexité tournantes, pas figées.
    expect(new Set(briefs.map((b) => b.energy)).size).toBeGreaterThan(3);
    expect(new Set(briefs.map((b) => b.complexity)).size).toBeGreaterThan(3);
    // Ambiances variées, jamais que mélancolique.
    expect(new Set(briefs.map((b) => b.mood)).size).toBeGreaterThan(3);
  });

  it('goût : emplacement dédié, ambiance apprise pas imposée mélancolique', () => {
    const taste = emptyTaste();
    taste.genres.drill = { likes: 4, dislikes: 0, lanes: {}, presets: {}, bpm: 145, moods: { joyeux: 3 } };
    expect(favouriteGenre(taste)).toBe('drill');
    expect(tasteChoiceGenre(taste)?.genre).toBe('drill');
    const day0 = Math.floor(base.now / 86400000) * 86400000;
    const briefs = Array.from({ length: 32 }, (_, i) => chooseAutoBrief(taste, day0 + i * 86400000));
    const tasteDays = briefs.filter((b) => b.label.includes('style préféré'));
    expect(tasteDays).toHaveLength(1);
    expect(tasteDays[0].brief.genre).toBe('drill');
    // Ambiance apprise des beats aimés (joyeux), pas mélancolique imposée.
    expect(tasteDays[0].brief.mood).toBe('joyeux');
    // La rotation monde reste complète malgré l'emplacement goût.
    expect(new Set(briefs.map((b) => b.brief.worldBlueprintId).filter(Boolean)).size).toBe(16);
  });

  it('pont goût : affinité Spotify/CrewOS choisit le style sans verdict fabriqué', () => {
    const taste = emptyTaste();
    taste.affinities = { trap: 7.8, drill: 6.2, rnb: 4 };
    taste.moodAffinities = { 'mélancolique': 8 };
    taste.affinitySource = 'seed Spotify de premier lancement';
    expect(tasteChoiceGenre(taste)?.genre).toBe('trap');
    const day0 = Math.floor(base.now / 86400000) * 86400000;
    const briefs = Array.from({ length: 32 }, (_, i) => chooseAutoBrief(taste, day0 + i * 86400000));
    const tasteDays = briefs.filter((b) => b.label.includes('goût Spotify'));
    expect(tasteDays).toHaveLength(1);
    expect(tasteDays[0].brief.genre).toBe('trap');
    expect(tasteDays[0].brief.mood).toBe('mélancolique'); // affinité d'ambiance du pont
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
