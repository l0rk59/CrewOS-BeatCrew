import { describe, expect, it } from 'vitest';
import { altDestinationIndex, foldSearchText, isTypingTarget, parseQuickIdea } from './shortcuts';

describe('raccourcis des 3 coquilles', () => {
  it('Alt+chiffre lu via code (AZERTY : key vaudrait « & »), Alt+0 = 10e destination', () => {
    expect(altDestinationIndex('Digit1')).toBe(0);
    expect(altDestinationIndex('Digit9')).toBe(8);
    expect(altDestinationIndex('Digit0')).toBe(9);
    expect(altDestinationIndex('Numpad3')).toBe(2);
    expect(altDestinationIndex('KeyA')).toBeNull();
    expect(altDestinationIndex('Digit')).toBeNull();
  });
  it('détecte les cibles de saisie (Ctrl+Z du champ ne doit pas vider le workspace)', () => {
    expect(isTypingTarget({ tagName: 'INPUT' } as never)).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' } as never)).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT' } as never)).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true } as never)).toBe(true);
    expect(isTypingTarget({ tagName: 'BUTTON' } as never)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
  it('plie accents et ligatures pour la recherche FR', () => {
    expect(foldSearchText('Idée Séquenceur Œuvre Ça')).toBe('idee sequenceur oeuvre ca');
  });
});

describe('capture express d’idée', () => {
  it('extrait BPM et mood, garde le titre tel quel', () => {
    expect(parseQuickIdea('Boucle nocturne 92bpm #sombre')).toEqual({ title: 'Boucle nocturne', bpm: 92, mood: 'sombre' });
    expect(parseQuickIdea('#lumineux arpège 128 BPM doux')).toEqual({ title: 'arpège doux', bpm: 128, mood: 'lumineux' });
    expect(parseQuickIdea('Juste un titre')).toEqual({ title: 'Juste un titre', bpm: undefined, mood: '' });
  });
  it('refuse une capture sans titre ; un BPM aberrant reste visible dans le titre (lot fiab3)', () => {
    expect(parseQuickIdea('   ')).toBeNull();
    expect(parseQuickIdea('#sombre 92bpm')).toBeNull();
    expect(parseQuickIdea('Test 999bpm')).toEqual({ title: 'Test 999bpm', bpm: undefined, mood: '' });
  });
});
