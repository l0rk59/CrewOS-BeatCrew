import { describe, expect, it } from 'vitest';
import {
  VOICE_ARCHETYPES, buildVoiceExport, checkImitationRequest, chopBySilence,
  detectSilence, evaluateVoiceRights, normalize, pitchShift, planPhrase,
  timeStretch, trimSilence, voiceEffect,
} from './voiceLab';

const tone = (n: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => Math.sin(i / 10) * amp);

describe('Voice Sample Lab — droits', () => {
  it('bloque extrait protégé et voix clonée sans consentement en monétisé', () => {
    const film = evaluateVoiceRights({ source: 'import-manuel', provenance: 'extrait film', licence: 'inconnue', consentementVoix: false, usageCommercialDeclare: true, extraitProtege: true });
    expect(film.commercialAllowed).toBe(false);
    expect(film.blockers.join(' ')).toMatch(/protégé/);
    const clone = evaluateVoiceRights({ source: 'clonee', provenance: 'modèle voix', licence: 'personnelle', consentementVoix: false, usageCommercialDeclare: true, extraitProtege: false });
    expect(clone.commercialAllowed).toBe(false);
    const ok = evaluateVoiceRights({ source: 'personnelle', provenance: 'ma voix, micro maison', licence: 'personnelle', consentementVoix: true, usageCommercialDeclare: true, extraitProtege: false });
    expect(ok.commercialAllowed).toBe(true);
    expect(ok.ledger.source).toBe('personnelle');
  });

  it('refuse imitation identifiable et écriture de paroles, accepte tag court', () => {
    expect(checkImitationRequest('fais la voix de cet acteur').ok).toBe(false);
    expect(planPhrase('écris les paroles du refrain', 'phrase').ok).toBe(false);
    expect(planPhrase('BeatCrew, on arrive', 'tag').ok).toBe(true);
    expect(VOICE_ARCHETYPES.every((a) => /original/.test(a.label + a.note))).toBe(true);
  });
});

describe('Voice Sample Lab — DSP', () => {
  it('silence, trim, normalisation, chop', () => {
    const s = new Float32Array([...new Float32Array(3000), ...tone(4000), ...new Float32Array(3000), ...tone(4000), ...new Float32Array(1000)]);
    expect(detectSilence(s).length).toBeGreaterThanOrEqual(2);
    expect(trimSilence(s).length).toBeLessThan(s.length);
    const n = normalize(tone(1000, 0.1));
    expect(Math.max(...Array.from(n, Math.abs))).toBeGreaterThan(0.85);
    expect(chopBySilence(s).length).toBe(2);
  });

  it('pitch, time-stretch et effets bornés', () => {
    const s = tone(44100);
    expect(pitchShift(s, 12).length).toBeLessThan(s.length);
    expect(timeStretch(s, 1.5).length).toBeGreaterThan(s.length);
    for (const fx of ['radio', 'telephone', 'cinema', 'anime'] as const) {
      const out = voiceEffect(s, fx);
      expect(out.length).toBeGreaterThan(0);
      expect(Math.max(...Array.from(out, Math.abs))).toBeLessThanOrEqual(1);
    }
  });

  it('export pads/séquenceur/SampleVault avec ledger', () => {
    const payload = buildVoiceExport({
      name: 'Tag intro', phrase: 'CrewOS BeatCrew', phraseKind: 'tag', archetypeId: 'tag-producteur',
      targets: ['pads', 'sequenceur', 'samplevault'],
      rights: { source: 'synthetique-archetype', provenance: 'TTS local archétype original', licence: 'personnelle', consentementVoix: true, usageCommercialDeclare: true, extraitProtege: false },
    });
    expect(payload.targets).toHaveLength(3);
    expect(payload.rights.commercialAllowed).toBe(true);
  });
});
