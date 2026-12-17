import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import type { AudioData } from '../core/types';
import { buildPromoGif, buildPromoGifFormat, verifyGif } from './promo';
import { emptyCollabDoc, joinDoc } from '../collab/collab';
import { buildProBundle, contributorsFromCollab, releaseReadiness, rightsSheet, validateIsrc } from './pro';

function toneAudio(seconds = 2, sampleRate = 22050): AudioData {
  const n = Math.round(seconds * sampleRate);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ch[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)
      * (0.6 + 0.4 * Math.sin((2 * Math.PI * 2 * i) / sampleRate));
  }
  return { sampleRate, channels: [ch, ch.slice()] };
}

describe('sortie pro : ISRC et checklist', () => {
  it('valide le format ISRC, normalise, rejette le reste', () => {
    expect(validateIsrc('frxxx2600001')).toEqual({ ok: true, normalized: 'FR-XXX-26-00001' });
    expect(validateIsrc('FR-XXX-26-00001').ok).toBe(true);
    expect(validateIsrc('pas-un-isrc').ok).toBe(false);
  });

  it('bloqueurs et avertissements calculés, ISRC absent jamais inventé', () => {
    const ready = releaseReadiness(
      { title: 'Nuit', artist: 'Lorenzo', copyright: '© 2026 Lorenzo', composer: 'Lorenzo', releaseDate: '2027-01-15' },
      [{ name: 'Lorenzo', role: 'auteur', percent: 100 }],
      { durationSec: 180, coverSize: 3000 },
    );
    expect(ready.ready).toBe(true);
    expect(ready.checks.find((c) => c.label === 'ISRC')?.status).toBe('warning');

    const blocked = releaseReadiness(
      { title: '', artist: 'Lorenzo', isrc: 'faux' },
      [{ name: 'A', role: 'x', percent: 70 }],
      { durationSec: 10, coverSize: 1024 },
    );
    expect(blocked.ready).toBe(false);
    expect(blocked.checks.filter((c) => c.status === 'blocker').map((c) => c.label))
      .toEqual(expect.arrayContaining(['Titre', 'ISRC', 'Droits / splits']));
  });

  it('fiche droits exacte', () => {
    const sheet = rightsSheet(
      { title: 'Nuit', artist: 'Lorenzo', samplesToClear: ['boucle vinyle'] },
      [{ name: 'Lorenzo', role: 'auteur-compositeur', percent: 70 }, { name: 'Amina', role: 'prod', percent: 30 }],
    );
    expect(sheet.text).toContain('Lorenzo (auteur-compositeur) : 70 %');
    expect(sheet.text).toContain('Samples à clearer : boucle vinyle');
    expect(sheet.json.splitsOk).toBe(true);
    expect(sheet.json.lyrics).toBeNull();
  });
});

describe('sortie pro : vidéo promo GIF réelle', () => {
  it('GIF animé vérifié, déterministe, frames comptées', () => {
    const audio = toneAudio(1);
    const gif = buildPromoGif(audio, { title: 'Nuit', artist: 'Lorenzo', bpm: 120 }, { size: 128, fps: 5, durationSec: 2 });
    const check = verifyGif(gif);
    expect(check).toMatchObject({ ok: true, frames: 10, width: 128, height: 128 });
    const again = buildPromoGif(audio, { title: 'Nuit', artist: 'Lorenzo', bpm: 120 }, { size: 128, fps: 5, durationSec: 2 });
    expect(Buffer.from(again).equals(Buffer.from(gif))).toBe(true);
  });
});

describe('sortie pro : bundle complet', () => {
  it('contient un tap + pochette 3000 + promo + droits + checklist, métadonnées embarquées', async () => {
    const bundle = await buildProBundle(toneAudio(2), {
      title: 'Nuit', artist: 'Lorenzo', genre: 'trap', bpm: 140,
      composer: 'Lorenzo', producer: 'Lorenzo', isrc: 'FR-XXX-26-00001',
    }, [{ name: 'Lorenzo', role: 'auteur-compositeur / producteur', percent: 100 }], 'spotify');
    const names = Object.keys(unzipSync(bundle.zip));
    expect(names).toEqual(expect.arrayContaining([
      'pochette-3000x3000.png', 'promo.gif', 'droits.txt', 'droits.json',
      'metadonnees.json', 'checklist-publication.txt', 'manifeste.json',
    ]));
    expect(names.some((n) => n.endsWith('.wav'))).toBe(true);
    expect(names.some((n) => n.endsWith('.mp3'))).toBe(true);
    expect(names.some((n) => n.endsWith('.flac'))).toBe(true);
    const files = unzipSync(bundle.zip);
    const meta = JSON.parse(new TextDecoder().decode(files['metadonnees.json'])) as { isrc: string; lyrics: null };
    expect(meta.isrc).toBe('FR-XXX-26-00001');
    expect(meta.lyrics).toBeNull();
    // ISRC embarqué dans le MP3 (TSRC) et le FLAC (commentaire Vorbis)
    const mp3 = files[names.find((n) => n.endsWith('.mp3'))!]!;
    expect(new TextDecoder('latin1').decode(mp3.slice(0, 4096))).toContain('TSRC');
    const flac = files[names.find((n) => n.endsWith('.flac'))!]!;
    expect(new TextDecoder('latin1').decode(flac.slice(0, 8192))).toContain('ISRC=FR-XXX-26-00001');
    expect(bundle.readiness.ready).toBe(true);
  }, 60_000);

  it('ISRC invalide : export interrompu franchement', async () => {
    await expect(buildProBundle(toneAudio(1), {
      title: 'Nuit', artist: 'Lorenzo', isrc: 'faux',
    }, [{ name: 'Lorenzo', role: 'auteur', percent: 100 }])).rejects.toThrow(/ISRC/);
  });
});

describe('extensions récursives point 6', () => {
  it('promo verticale 9:16 et horizontale 16:9 vérifiées', () => {
    const audio = toneAudio(1);
    const vertical = verifyGif(buildPromoGifFormat(audio, { title: 'Nuit', artist: 'Lorenzo' }, 'vertical', { size: 90, fps: 5, durationSec: 1 }));
    expect(vertical).toMatchObject({ ok: true, width: 90, height: 160, frames: 5 });
    const wide = verifyGif(buildPromoGifFormat(audio, { title: 'Nuit', artist: 'Lorenzo' }, 'wide', { size: 90, fps: 5, durationSec: 1 }));
    expect(wide).toMatchObject({ ok: true, width: 160, height: 90, frames: 5 });
  });

  it('membres collab → splits suggérés (éditeurs seulement, total 100)', () => {
    let doc = emptyCollabDoc('p1', 'Nuit', 'Lorenzo');
    doc = joinDoc(doc, 'Amina', 'editor');
    doc = joinDoc(doc, 'Karim', 'commenter');
    const splits = contributorsFromCollab(doc);
    expect(splits.map((c) => c.name)).toEqual(['Lorenzo', 'Amina']);
    expect(splits.reduce((n, c) => n + c.percent, 0)).toBe(100);
  });
});
