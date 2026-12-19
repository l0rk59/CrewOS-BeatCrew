// Audit vécu inf12, point 5 : erreur brute « fetch is not defined »
// affichée en UI (src/packs/auto.ts). Tous les chemins packs disent
// l'échec en français, sans exception brute ; les messages FR métier
// et le code HTTP survivent (diagnostic + reprise automatique).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorFr } from '../src/core/util';
import { quotaText } from '../src/packs/store';
import { isRetryableDownloadError } from '../src/packs/auto';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('errorFr ne montre jamais l’exception brute', () => {
  it('fetch is not defined et famille moteur : message FR générique', () => {
    for (const raw of [
      'fetch is not defined',
      'TypeError: Cannot read properties of undefined (reading \'x\')',
      'ReferenceError: navigator is not defined',
      'x is not a function',
    ]) {
      const fr = errorFr(new Error(raw));
      expect(fr).not.toContain('is not defined');
      expect(fr).not.toContain('TypeError');
      expect(fr).toContain('erreur technique');
      expect(fr).toContain('tes projets sont intacts');
    }
  });

  it('inconnu non français : générique FR, pas le brut', () => {
    expect(errorFr(new Error('boom'))).not.toContain('boom');
    expect(errorFr(new Error('Unexpected end of JSON input'))).not.toContain('Unexpected');
  });

  it('français métier et code HTTP préservés', () => {
    expect(errorFr(new Error('Stockage accordé à l’app plein pendant X : quota dépassé')))
      .toContain('stockage local plein');
    expect(errorFr(new Error('connexion figée : aucun octet reçu depuis 60 s')))
      .toContain('connexion figée');
    expect(errorFr(new Error('HTTP 404'))).toContain('HTTP 404');
    expect(errorFr(new Error('HTTP 404'))).toContain('réessaie');
    expect(errorFr(new Error('Failed to fetch'))).toContain('réseau');
  });

  it('quotaText traduit aussi', () => {
    expect(quotaText(new Error('fetch is not defined'), 'pack')).not.toContain('fetch');
    expect(quotaText(new Error('connexion figée : aucun octet reçu'), 'pack'))
      .toContain('connexion figée');
  });

  it('la classification de reprise voit toujours les motifs FR', () => {
    expect(isRetryableDownloadError(new Error('quota API GitHub'))).toBe(true);
    expect(isRetryableDownloadError(new Error('quota dépassé'))).toBe(false);
    expect(isRetryableDownloadError(new Error('fetch is not defined'))).toBe(true);
  });
});

describe('chemins packs branchés sur errorFr', () => {
  it('auto/download/github/store/install ne composent plus le brut', () => {
    for (const f of [
      'src/packs/auto.ts', 'src/packs/download.ts', 'src/packs/github.ts',
      'src/packs/store.ts', 'src/packs/install.ts',
    ]) {
      const src = read(f);
      expect(src, f).toContain('errorFr');
      // plus aucun message affiché composé avec e.message brut
      expect(src, f).not.toMatch(/message:.*instanceof Error \? e\.message/);
      expect(src, f).not.toMatch(/\$\{lastError instanceof Error \? lastError\.message/);
      expect(src, f).not.toMatch(/: \$\{e instanceof Error \? e\.message/);
    }
    expect(read('src/packs/auto.ts')).toContain('const message = errorFr(e);');
    expect(read('src/packs/install.ts')).toContain('throw failureFr(failure);');
  });
});
