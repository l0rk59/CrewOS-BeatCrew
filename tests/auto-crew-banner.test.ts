// Bannière crew autonome : pleine seulement si décision attendue,
// compacte sinon, fermable avec mémoire jour + état (bug terrain
// Lorenzo 2026-12-17 : encadré qui ne s'enlève jamais).
import { describe, expect, it } from 'vitest';
import {
  autoCrewBannerMode, autoCrewDismissKey, localDayKey, type AutoCrewState,
} from '../src/integration/auto-crew-state';

describe('visibilité bannière crew', () => {
  it('pleine quand un verdict attend, compacte sinon (erreur incluse, audit vécu)', () => {
    for (const s of ['ready', 'preview', 'current'] as const) {
      expect(autoCrewBannerMode(s)).toBe('full');
    }
    // Erreur compacte : au premier lancement, l'encadré plein
    // s'empilait sur onboarding + téléchargement + lecteur.
    for (const s of ['idle', 'working', 'off', 'error'] as const) {
      expect(autoCrewBannerMode(s)).toBe('compact');
    }
  });

  it('fermeture mémorisée pour la journée et l’état concerné', () => {
    const idle: AutoCrewState = { status: 'idle', message: 'La crew a déjà créé un morceau aujourd’hui.' };
    const key = autoCrewDismissKey(idle, '2026-12-17');
    // même état, même jour : reste fermée
    expect(autoCrewDismissKey({ ...idle }, '2026-12-17')).toBe(key);
    // lendemain : réapparaît
    expect(autoCrewDismissKey(idle, '2026-12-18')).not.toBe(key);
    // nouvelle proposition : réapparaît malgré la fermeture du jour
    const ready: AutoCrewState = {
      status: 'ready', message: 'Prêt', proposalName: 'Orage', at: 123,
    };
    expect(autoCrewDismissKey(ready, '2026-12-17')).not.toBe(key);
    // proposition suivante (autre instance) : nouvelle clé
    expect(autoCrewDismissKey({ ...ready, at: 456, proposalName: 'Autre' }, '2026-12-17'))
      .not.toBe(autoCrewDismissKey(ready, '2026-12-17'));
  });

  it('clé de jour locale stable', () => {
    expect(localDayKey(new Date(2026, 11, 17, 23, 59))).toBe('2026-12-17');
    expect(localDayKey(new Date(2027, 0, 2, 0, 1))).toBe('2027-01-02');
  });
});
