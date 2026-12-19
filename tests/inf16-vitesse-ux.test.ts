// Inf16 vitesse + audit vécu (cap excellent réaliste).
// Vitesse, sans changer le son : pondération K en ligne dans
// measureLoudness (même arithmétique que Biquad.process),
// bandShares sans centroïde mort,
// crête bus / TP sonde frontière sans K ni blocs, TP fenêtres
// 22,05 kHz mort retiré, short-term/TP/largeur hook différés à la
// mesure finale, énergie par trame morte de tonalBalance.
// Audit : erreurs brutes restantes du journal crew (digger, veto,
// retouche) et des capteurs passées par errorFr.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bandShares, measureLoudness, peakDbOf, spectralBalance, truePeakDbOf,
} from '../src/audio/dsp/analysis';
import { tonalBalance } from '../src/audio/dsp/listen';
import { autoCrewCompactSub } from '../src/integration/auto-crew-state';
import type { AudioData } from '../src/core/types';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

function denseAudio(sr = 44100, sec = 4): AudioData {
  const n = Math.floor(sr * sec);
  const mk = (ph: number) => {
    const c = new Float32Array(n);
    let s = 987654321 + ph * 7919;
    for (let i = 0; i < n; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      c[i] = 0.42 * Math.sin(2 * Math.PI * 55 * i / sr + ph)
        + 0.3 * Math.sin(2 * Math.PI * 1234 * i / sr)
        + 0.34 * (s / 4294967296 * 2 - 1);
    }
    return c;
  };
  return { sampleRate: sr, channels: [mk(0), mk(2)] };
}

describe('inf16 analyses : valeurs de référence inf15 inchangées', () => {
  it('bandShares/spectralBalance/tonalBalance : mêmes chiffres', () => {
    const audio = denseAudio(44100, 9);
    const shares = bandShares(audio);
    expect(shares.sub).toBeCloseTo(0.29113647419529143, 9);
    expect(shares.mid).toBeCloseTo(0.5261540875905992, 9);
    expect(shares.air).toBeCloseTo(0.138353865522, 9);
    const balance = spectralBalance(audio, 80);
    expect(balance.sub).toBeCloseTo(0.13513601686832247, 9);
    expect(balance.centroid).toBeCloseTo(3005.433211210106, 6);
    expect(tonalBalance(audio).db[0]).toBeCloseTo(-11.233389051161009, 9);
  });

  it('measureLoudness K en ligne : LUFS/blocs/TP stables, peakDbOf/truePeakDbOf identiques', () => {
    const audio = denseAudio(44100, 4);
    const loud = measureLoudness(audio);
    expect(Number.isFinite(loud.lufs)).toBe(true);
    expect(peakDbOf(audio)).toBe(loud.peakDb);
    expect(truePeakDbOf(audio)).toBe(loud.truePeakDb);
    // Silence et non-finis : mêmes planchers que measureLoudness.
    const silent: AudioData = { sampleRate: 22050, channels: [new Float32Array(1000), new Float32Array(1000)] };
    expect(peakDbOf(silent)).toBe(measureLoudness(silent).peakDb);
    expect(truePeakDbOf(silent)).toBe(measureLoudness(silent).truePeakDb);
    const dirty = denseAudio(22050, 1);
    dirty.channels[0][10] = Number.NaN;
    dirty.channels[1][20] = Number.POSITIVE_INFINITY;
    expect(peakDbOf(dirty)).toBe(measureLoudness(dirty).peakDb);
    expect(truePeakDbOf(dirty)).toBe(measureLoudness(dirty).truePeakDb);
    // LUFS déterministe entre deux appels (état K reparti de zéro).
    expect(measureLoudness(audio).lufs).toBe(loud.lufs);
    expect(measureLoudness(audio).blocks).toEqual(loud.blocks);
  });

  it('analyses mortes retirées du mastering (code)', () => {
    const mixing = read('src/agents/music/mixing.ts');
    expect(mixing).toContain('const peak = peakDbOf(bus);');
    expect(mixing).toContain('truePeak: rate === 44100');
    expect(mixing).toContain('tp = Math.max(tp, truePeakDbOf(audio));');
    expect(mixing).toContain("measureLoudness(audio, { shortTerm: false, truePeak: false }), audio");
    expect(mixing).toContain('m = finalizeHook(m);');
    const analysis = read('src/audio/dsp/analysis.ts');
    expect(analysis).toContain('bandEnergies(mono, size, hop, sr, SHARE_BANDS, false)');
    expect(read('src/audio/dsp/listen.ts')).toContain('if (withChroma) e += p;');
  });
});

describe('inf16 audit vécu : journal crew et capteurs en français', () => {
  it('plus aucune erreur brute (e as Error).message affichée', () => {
    for (const file of ['src/agents/producer.ts', 'src/audio/sensors.ts']) {
      expect(read(file), file).not.toContain('(e as Error).message');
      expect(read(file), file).toContain('errorFr(e)');
    }
    const producer = read('src/agents/producer.ts');
    expect(producer).toContain('Le disque n’a pas pu être pressé (${errorFr(e)})');
    expect(producer).toContain('Relance veto impossible (${errorFr(e)})');
    expect(producer).toContain('Relance impossible (${errorFr(e)})');
  });

  it('bannière crew compacte : titre non répété (capture premier lancement)', () => {
    expect(autoCrewCompactSub('working',
      'La crew crée un morceau toute seule (libre — énergique, vif) : composition, arrangement, effets, mix et mastering automatiques…'))
      .toBe('(libre — énergique, vif) : composition, arrangement, effets, mix et mastering automatiques…');
    expect(autoCrewCompactSub('idle',
      'Crew autonome active : à l’ouverture, les agents créent.'))
      .toBe('à l’ouverture, les agents créent.');
    expect(autoCrewCompactSub('error', 'Création autonome arrêtée ou en échec.'))
      .toBe('Création autonome arrêtée ou en échec.');
    expect(read('src/ui/views/AutoCrewBanner.tsx'))
      .toContain('autoCrewCompactSub(status, message)');
  });
});
