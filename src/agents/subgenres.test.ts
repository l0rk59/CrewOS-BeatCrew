// Sous-genres réglables (demande Lorenzo 2026-12-17) : le rap de base
// est neutre, les couleurs sont des sous-domaines à grammaire propre,
// réglés en 1 tap, dosables et verrouillables — et les agents les
// respectent vraiment (propagation brief → direction → composition →
// mix, journalisée), sans casser l'automatique par défaut.

import { describe, expect, it } from 'vitest';
import { applySubgenre, FAMILIES, SUBGENRES, subgenreById, subgenresOf } from './subgenres';
import { SUBGENRE_IDS, isSubgenreId } from './subgenre-ids';
import { genreById } from './genres';
import { interpretPrompt, produceBeat } from './producer';
import { SampleStore } from '../audio/samples';
import type { Brief } from './types';
import { emptyTaste, favouriteSubgenre, recordFeedback } from './taste';
import { chooseAutoBrief } from '../integration/auto-crew';
import { PROJECT_TEMPLATES, templatePendingBrief } from '../unified/templates';
import { normalizeSettings } from '../state/settings';

const brief = (over: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: '', structure: 'loop', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed: 4242, tournament: false, ...over,
});
const run = async (b: Brief) => {
  const logs: string[] = [];
  const project = await produceBeat(b, {
    log: (_a, _k, t, d) => logs.push(d ? `${t}\n${d}` : t),
    samples: new SampleStore(),
  });
  return { project, logs: logs.join('\n') };
};

describe('catalogue des sous-genres', () => {
  it('le rap de base est neutre, jamais mélancolique figé', () => {
    const rap = FAMILIES.find((f) => f.id === 'rap')!;
    expect(rap.defaultSubgenre).toBe('rap-neutre');
    expect(subgenreById('rap-neutre')?.mood).toBe('neutre');
    for (const f of FAMILIES) {
      expect(subgenreById(f.defaultSubgenre)?.mood).toBe('neutre');
    }
  });

  it('décline les sous-domaines demandés + afro/club/latin', () => {
    const rap = subgenresOf('rap').map((s) => s.id);
    for (const id of ['rap-neutre', 'rap-melancolique', 'rap-sombre', 'rap-drill', 'rap-cloud', 'rap-boombap', 'rap-festif']) {
      expect(rap).toContain(id);
    }
    expect(subgenresOf('afro').length).toBeGreaterThanOrEqual(4);
    expect(subgenresOf('club').length).toBeGreaterThanOrEqual(4);
    expect(subgenresOf('latin').length).toBeGreaterThanOrEqual(3);
    // chaque sous-genre a une vraie grammaire, pas qu'une humeur
    for (const s of SUBGENRES) {
      const applied = applySubgenre(genreById(s.genre), s, 0.85);
      expect(applied.summary.length, s.id).toBeGreaterThanOrEqual(2);
    }
  });

  it("l'intensité dose la grammaire (0 = base presque nue, 1 = pleine)", () => {
    const cloud = subgenreById('rap-cloud')!;
    const base = genreById('trap');
    const soft = applySubgenre(base, cloud, 0.1).profile;
    const full = applySubgenre(base, cloud, 1).profile;
    expect(full.mix.reverbSize).toBeGreaterThan(soft.mix.reverbSize);
    expect(full.mix.reverbSize).toBeGreaterThan(base.mix.reverbSize + 1);
    expect(full.hatRolls).toBeLessThan(base.hatRolls);
    expect(applySubgenre(base, cloud, 5).intensity).toBe(1);
    expect(applySubgenre(base, cloud, Number.NaN).intensity).toBe(0.7);
  });
});

describe('prompt : « juste rap » = neutre', () => {
  it('rap seul → rap-neutre ; les couleurs nommées → leur sous-genre', () => {
    expect(interpretPrompt('un beat rap').subgenre).toBe('rap-neutre');
    expect(interpretPrompt('rap mélancolique piano').subgenre).toBe('rap-melancolique');
    expect(interpretPrompt('cloud rap planant').subgenre).toBe('rap-cloud');
    expect(interpretPrompt('rap festif bounce').subgenre).toBe('rap-festif');
    expect(interpretPrompt('boom bap old school').subgenre).toBe('rap-boombap');
    expect(interpretPrompt('drill sombre').subgenre).toBe('rap-drill');
    expect(interpretPrompt('afro joyeux guitare').subgenre).toBeUndefined();
  });
});

describe('propagation brief → direction → composition → mix', () => {
  it('rap neutre même graine : ni mélancolique, lane et grammaire journalisées', async () => {
    const { project, logs } = await run(brief({ subgenre: 'rap-neutre', subgenreIntensity: 0.85 }));
    expect(project.mood).toBe('neutre');
    expect(project.crew?.vision?.lane).toBe('Rap neutre');
    expect(project.crew?.subgenre).toMatchObject({ id: 'rap-neutre', family: 'rap', locked: false });
    expect(project.crew?.subgenre?.grammar.length).toBeGreaterThan(2);
    expect(logs).toContain('Rap neutre');
    expect(logs).toContain('Grammaire du sous-genre');
  });

  it('même graine, sous-genres contrastés = mesures différenciantes', async () => {
    const neutre = (await run(brief({ subgenre: 'rap-neutre', subgenreIntensity: 0.85 }))).project;
    const mel = (await run(brief({ subgenre: 'rap-melancolique', subgenreIntensity: 0.85 }))).project;
    const festif = (await run(brief({ subgenre: 'rap-festif', subgenreIntensity: 0.85 }))).project;
    const cloud = (await run(brief({ subgenre: 'rap-cloud', subgenreIntensity: 0.85 }))).project;
    // tempo : festif > neutre > mélancolique/cloud
    expect(festif.bpm).toBeGreaterThan(neutre.bpm);
    expect(mel.bpm).toBeLessThan(neutre.bpm);
    expect(cloud.bpm).toBeLessThan(neutre.bpm);
    // harmonie : festif majeur, mélancolique mineur, neutre pas forcé sombre
    expect(['major', 'mixolydian']).toContain(festif.key.scale);
    expect(['minor', 'harmonicMinor', 'dorian', 'phrygian']).toContain(mel.key.scale);
    expect(mel.mood).toBe('mélancolique');
    expect(neutre.mood).toBe('neutre');
    // oreille : valence mélancolique < neutre < festif
    expect(mel.crew?.ear?.valence ?? 0).toBeLessThan(neutre.crew?.ear?.valence ?? 0);
    expect(festif.crew?.ear?.valence ?? 0).toBeGreaterThan(mel.crew?.ear?.valence ?? 0);
    // mix : reverb cloud/mélancolique >> festif, dans le projet livré
    expect(cloud.fx.reverbSize).toBeGreaterThan(festif.fx.reverbSize + 1);
    expect(mel.fx.reverbSize).toBeGreaterThan(neutre.fx.reverbSize);
    // lanes distinctes
    const lanes = new Set([neutre, mel, festif, cloud].map((p) => p.crew?.vision?.lane));
    expect(lanes.size).toBe(4);
  });

  it('verrouillé : le prompt ne peut pas écraser le sous-genre fixé', async () => {
    const { project } = await run(brief({
      subgenre: 'rap-festif', subgenreIntensity: 0.85, styleLocked: true,
      mood: 'énergique', prompt: 'drill sombre mélancolique',
    }));
    expect(project.genre).toBe('trap');
    expect(project.mood).toBe('énergique');
    expect(project.crew?.subgenre).toMatchObject({ id: 'rap-festif', locked: true });
  });

  it('sans sous-genre : comportement historique inchangé (automatique)', async () => {
    const { project } = await run(brief({ mood: 'mélancolique' }));
    expect(project.mood).toBe('mélancolique');
    expect(project.crew?.subgenre).toBeUndefined();
  });

  it('un genre nommé dans le prompt remplace un sous-genre non verrouillé', async () => {
    const { project } = await run(brief({
      subgenre: 'rap-neutre', prompt: 'house énergique',
    }));
    expect(project.genre).toBe('house');
    expect(project.crew?.subgenre).toBeUndefined();
  });
});

describe('goût appris par sous-genre', () => {
  it('les verdicts scorent le sous-domaine, changement d’avis compris', async () => {
    const { project } = await run(brief({ subgenre: 'rap-cloud' }));
    let taste = recordFeedback(emptyTaste(), project, true);
    taste = recordFeedback(taste, { ...project, id: 'autre', updatedAt: 2 }, true);
    expect(favouriteSubgenre(taste, 'rap')).toEqual({ id: 'rap-cloud', score: 2 });
    // changer d'avis sur la première version défait son point
    taste = recordFeedback(taste, project, false);
    expect(favouriteSubgenre(taste, 'rap')).toBeNull();
  });
});

describe('auto-crew et verrou persistant', () => {
  it('verrou : le brief autonome est le sous-genre de Lorenzo, tous les jours', () => {
    for (const now of [0, 86400000 * 3, 86400000 * 40]) {
      const { brief: b, label } = chooseAutoBrief(emptyTaste(), now, { subgenre: 'rap-boombap', intensity: 0.9 });
      expect(b.subgenre).toBe('rap-boombap');
      expect(b.styleLocked).toBe(true);
      expect(b.genre).toBe('boombap');
      expect(b.mood).toBe('neutre');
      expect(label).toContain('verrou');
    }
  });

  it('sans verrou : libre par défaut, aucun genre ni sous-genre imposé', () => {
    const { brief: b, label } = chooseAutoBrief(emptyTaste(), 86400000 * 5);
    expect(b.styleLocked).toBeUndefined();
    expect(b.free).toBe(true);
    expect(b.genre).toBe('');
    expect(b.subgenre).toBeUndefined();
    expect(label.startsWith('libre — ')).toBe(true);
  });

  it('ids légers (chunk d’entrée) = ids du catalogue, sans dérive', () => {
    expect([...SUBGENRE_IDS].sort()).toEqual(SUBGENRES.map((s) => s.id).sort());
    expect(SUBGENRES.every((s) => isSubgenreId(s.id))).toBe(true);
    expect(isSubgenreId('nimporte-quoi')).toBe(false);
  });

  it('settings : verrou validé à la relecture, invalide abandonné', () => {
    expect(normalizeSettings({ styleLock: { subgenre: 'rap-cloud', intensity: 2 } }).styleLock)
      .toEqual({ subgenre: 'rap-cloud', intensity: 1 });
    expect(normalizeSettings({ styleLock: { subgenre: 'nimporte-quoi', intensity: 0.5 } }).styleLock)
      .toBeUndefined();
    expect(normalizeSettings({}).styleLock).toBeUndefined();
  });
});

describe('templates déclinés', () => {
  it('rap neutre en tête, couleurs ensuite, brief complet transmis', () => {
    expect(PROJECT_TEMPLATES[0]?.subgenre).toBe('rap-neutre');
    const subs = PROJECT_TEMPLATES.map((t) => t.subgenre).filter(Boolean);
    for (const id of ['rap-neutre', 'rap-melancolique', 'rap-sombre', 'rap-boombap', 'rap-festif', 'rap-drill', 'rap-cloud']) {
      expect(subs).toContain(id);
    }
    for (const t of PROJECT_TEMPLATES) {
      if (!t.subgenre) continue;
      const sub = subgenreById(t.subgenre);
      expect(sub, t.id).toBeDefined();
      expect(t.genre).toBe(sub?.genre);
      expect(templatePendingBrief(t).subgenre).toBe(t.subgenre);
    }
  });
});
