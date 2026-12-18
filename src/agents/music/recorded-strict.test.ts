// Lot inst4 : enregistré 100 % quand le pack couvre la famille,
// jamais un instrument rival au programme GM approché.
import { describe, expect, it } from 'vitest';
import { recordedInstrument, type InstrumentTrack } from './sounds';
import type { BankFinder } from '../types';

function inst(): InstrumentTrack {
  return {
    track: { kind: 'synth', synth: {} },
  } as unknown as InstrumentTrack;
}
function finder(name: string): BankFinder {
  return {
    program: () => ({ id: 'b', bank: 1, program: 108, name }),
    kit: () => null,
    find: () => null,
    list: () => [],
  } as unknown as BankFinder;
}

describe('recordedInstrument strict (lot inst4)', () => {
  it('mbira enregistrée prise, kalimba refusée pour une piste mbira', () => {
    expect(recordedInstrument(inst(), 'mbira', finder('Mbira dzaVadzimu (VCSL Lames 2)')))
      .toContain('Mbira');
    expect(recordedInstrument(inst(), 'mbira', finder('Kalimba, Kenya (VCSL Lames)')))
      .toBeNull();
  });
  it('kora : une kalimba SF3 ne remplace pas la synthèse kora', () => {
    expect(recordedInstrument(inst(), 'kora', finder('Kalimba (MuseScore General)')))
      .toBeNull();
    expect(recordedInstrument(inst(), 'kora', finder('Kora (pack monde)')))
      .toContain('Kora');
  });
  it('handpan : un steelpan refusé, un hang accepté', () => {
    expect(recordedInstrument(inst(), 'handpan', finder('Steelpan (jSteelDrum)')))
      .toBeNull();
    expect(recordedInstrument(inst(), 'handpan', finder('Hang D minor (FreePats)')))
      .toContain('Hang');
  });
});
