// What counts as a usable production of the corpus, shared by the listener
// (training/listen-corpus.ts) and the trainer (training/train-references.ts).

/** Plausible tempo range of each corpus style: picks between half and double time. */
export const RANGES: Record<string, [number, number]> = {
  hiphop: [70, 160], trap: [120, 170], lofi: [65, 100], house: [115, 130], dnb: [160, 180], afro: [90, 125], reggaeton: [85, 110], rnb: [60, 140], ukg: [125, 142],
};

/** Spoken word slips into subject searches ("house" finds audiobooks): never music for us. */
export const SPOKEN = /librivox|audiobook|audio book|podcast|spoken|lecture|sermon|radio show|interview|poetry|reading/i;
/** A production with a steady beat in the plausible tempo range of its style. */
export function usable(style: string, p: { bpm: number; bpmConfidence: number }, text = ''): boolean {
  const [lo, hi] = RANGES[style] ?? [50, 210];
  return !SPOKEN.test(text) && p.bpmConfidence >= 0.1 && p.bpm >= lo * 0.92 && p.bpm <= hi * 1.08;
}

/**
 * Only releases curated by netlabels are trusted. Anyone can upload to the
 * Internet Archive's community collections and tag a commercial song as
 * Creative Commons: such uploads are not a lawful source, so they are left out.
 */
export function trusted(collections?: string | string[]): boolean {
  return [collections ?? []].flat().includes('netlabels');
}
