// Listens to real productions: releases published under Creative Commons
// licences on the Internet Archive (netlabels and community audio), the most
// downloaded first. One track at a time: download, decode, analyse with the
// crew's ear (src/audio/dsp/listen.ts), keep the measurements and the credits,
// delete the audio. Nothing of the music itself is kept or redistributed:
// only statistics (text and data mining, see docs/JURIDIQUE.md).
//
// Usage: npx jiti training/listen-corpus.ts <work dir> [tracks per style] [worker] [workers]
//        npx jiti training/listen-corpus.ts <work dir> --relisten <earlier dir> [worker] [workers]
// Writes <work dir>/profiles-<worker>.ndjson (one line per track, with its credits).
// --relisten listens again, with the current ear, to the productions of an earlier run.
// Styles are shared between the workers; tracks already in any profiles file
// are not listened to again and count towards their style. Only the first
// 4 MB of each file are fetched (about 3 minutes of music), one track per
// release so that many different artists are heard. Spoken word (audiobooks,
// podcasts) and recordings without a steady beat are left out.

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { listen } from '../src/audio/dsp/listen';
import { RANGES, SPOKEN, trusted, usable } from './corpus-rules';

const dir = process.argv[2] ?? '/tmp/beatcrew-corpus';
const relisten = process.argv[3] === '--relisten';
const earlier = relisten ? process.argv[4] : '';
const perStyle = relisten ? 0 : Number(process.argv[3] ?? 30);
const worker = Number(process.argv[relisten ? 5 : 4] ?? 0);
const workers = Number(process.argv[relisten ? 6 : 5] ?? 1);
mkdirSync(dir, { recursive: true });
const out = join(dir, `profiles-${worker}.ndjson`);

interface Stored {
  track: string;
  item: string;
  title?: string;
  file: string;
  creator: string;
  licence: string;
  licenseurl?: string;
  style: string;
  subjects?: string;
  collection?: string | string[];
  profile: { bpm: number; bpmConfidence: number };
}
const readRows = (from: string): Stored[] =>
  readdirSync(from)
    .filter((f) => /^profiles.*\.ndjson$/.test(f))
    .flatMap((f) => readFileSync(join(from, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Stored));
const stored: Stored[] = readRows(dir);
const done = new Set(stored.map((r) => r.track));
const heardItems = new Set(stored.map((r) => r.item));


/** Searches (Internet Archive subjects) and the style each one feeds. */
const QUERIES: Array<{ q: string; style: string }> = [
  { q: 'subject:("instrumental hip-hop" OR "instrumental hip hop" OR beats OR "boom bap")', style: 'hiphop' },
  { q: 'subject:(hip-hop OR "hip hop" OR hiphop) AND subject:(instrumental)', style: 'hiphop' },
  { q: 'subject:(trap OR "trap beat" OR "trap music")', style: 'trap' },
  { q: 'subject:(lofi OR "lo-fi" OR chillhop OR "chill hop")', style: 'lofi' },
  { q: 'subject:(trip-hop OR "trip hop" OR downtempo)', style: 'lofi' },
  { q: 'subject:("deep house" OR "tech house" OR "house music" OR house) AND collection:(netlabels OR opensource_audio)', style: 'house' },
  { q: 'subject:("drum and bass" OR "drum & bass" OR "drum n bass" OR dnb OR jungle OR "liquid funk")', style: 'dnb' },
  { q: 'subject:(afrobeat OR afrobeats OR afropop OR highlife OR amapiano OR afrohouse OR "afro house" OR kuduro OR azonto OR "african music")', style: 'afro' },
  { q: 'subject:(reggaeton OR dancehall OR dembow OR moombahton OR ragga OR "digital cumbia")', style: 'reggaeton' },
  { q: 'subject:("r&b" OR rnb OR "r\'n\'b" OR "neo soul" OR "neo-soul" OR "contemporary r&b" OR "soul music" OR "future soul")', style: 'rnb' },
  { q: 'subject:("uk garage" OR "2-step" OR "2step" OR "speed garage" OR grime OR "future garage")', style: 'ukg' },
];

function curl(url: string, file?: string, bytes?: number): string {
  const args = ['-sS', '-L', '-m', '180', '--retry', '2', url];
  if (bytes) args.push('-r', `0-${bytes - 1}`);
  if (file) args.push('-o', file);
  return execFileSync('curl', args, { maxBuffer: 1 << 27 }).toString();
}

interface Doc {
  identifier: string;
  title?: string;
  creator?: string | string[];
  licenseurl?: string;
  subject?: string | string[];
  collection?: string | string[];
}

function search(q: string, rows: number): Doc[] {
  // netlabel releases only: curated by the labels that publish them
  const params = new URLSearchParams({ q: `mediatype:audio AND collection:netlabels AND (${q}) AND -subject:(audiobook OR librivox OR podcast)`, rows: String(rows), output: 'json' });
  for (const f of ['identifier', 'title', 'creator', 'licenseurl', 'subject', 'collection']) params.append('fl[]', f);
  params.append('sort[]', 'downloads desc');
  try {
    const d = JSON.parse(curl(`https://archive.org/advancedsearch.php?${params}`)) as { response?: { docs: Doc[] } };
    return d.response?.docs ?? [];
  } catch {
    return [];
  }
}

/** Creative Commons licences only (attribution, share-alike, non-commercial, CC0), noted per track. */
function licence(url?: string): string | null {
  if (!url || !/creativecommons\.org/.test(url)) return null;
  const m = /licenses\/([a-z-]+)\/([\d.]+)/.exec(url);
  if (m) return `CC ${m[1].toUpperCase()} ${m[2]}`;
  if (/zero|publicdomain/.test(url)) return 'CC0';
  return null;
}

interface FileInfo {
  name: string;
  format?: string;
  size?: string;
  length?: string;
}

function tracksOf(id: string): FileInfo[] {
  try {
    const d = JSON.parse(curl(`https://archive.org/metadata/${encodeURIComponent(id)}`)) as { files?: FileInfo[] };
    const seconds = (l?: string) => {
      if (!l) return 0;
      if (l.includes(':')) return l.split(':').reduce((a, x) => a * 60 + Number(x), 0);
      return Number(l);
    };
    return (d.files ?? []).filter((f) => /MP3/.test(f.format ?? '') && !/_vbr\.mp3$|_64kb\.mp3$|_128kb\.mp3$|sample/i.test(f.name) && seconds(f.length) >= 75 && seconds(f.length) <= 480 && Number(f.size ?? 0) < 25e6);
  } catch {
    return [];
  }
}

function decode(file: string): { sampleRate: number; channels: Float32Array[] } {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', '22050', '-t', '420', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = f.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = f[2 * i];
    R[i] = f[2 * i + 1];
  }
  return { sampleRate: 22050, channels: [L, R] };
}


/** Downloads the start of a track, listens to it, stores the profile with the credits; the audio is deleted. */
function hear(row: Omit<Stored, 'profile'>): boolean {
  const tmp = join(dir, `track-${worker}.mp3`);
  try {
    curl(`https://archive.org/download/${encodeURIComponent(row.item)}/${encodeURIComponent(row.file)}`, tmp, 4_000_000);
    const audio = decode(tmp);
    if (audio.channels[0].length < 22050 * 60) return false;
    const p = listen(audio, { range: RANGES[row.style] });
    appendFileSync(out, JSON.stringify({ ...row, profile: p }) + '\n');
    const ok = usable(row.style, p, `${row.item} ${row.subjects ?? ''}`);
    console.log(`[${row.style}] ${row.creator} — ${row.file} · ${p.bpm} BPM (${p.bpmConfidence.toFixed(2)}) · ${p.loudness.lufs} LUFS · ${row.licence}${ok ? '' : ' · not used'}`);
    return ok;
  } catch (e) {
    console.log(`skip ${row.track}: ${(e as Error).message.slice(0, 100)}`);
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

if (relisten) {
  const seen = new Set<string>();
  const rows = readRows(earlier).filter((r) => {
    if (seen.has(r.track) || SPOKEN.test(`${r.item} ${r.subjects ?? ''} ${r.title ?? ''}`)) return false;
    seen.add(r.track);
    return true;
  });
  rows.forEach((r, i) => {
    if (i % workers !== worker || done.has(r.track)) return;
    const { profile: _old, ...credits } = r;
    hear(credits);
  });
  console.log(`relistened: ${rows.length} productions shared by ${workers} workers`);
  process.exit(0);
}

const styles = [...new Set(QUERIES.map((q) => q.style))];
const counts = new Map<string, number>();
for (const r of stored) if (trusted(r.collection) && usable(r.style, r.profile, `${r.item} ${r.subjects ?? ''}`)) counts.set(r.style, (counts.get(r.style) ?? 0) + 1);

for (const style of styles.filter((_, i) => i % workers === worker)) {
  const queries = QUERIES.filter((q) => q.style === style);
  // the searches of a style take turns, so that each brings its share of artists
  const pools = queries.map((q) => search(q.q, perStyle * 8).filter((d) => licence(d.licenseurl) && !SPOKEN.test(`${d.identifier} ${d.title ?? ''} ${[d.subject ?? ''].flat().join(' ')}`)));
  const queue: Doc[] = [];
  for (let i = 0; pools.some((p) => i < p.length); i++) for (const p of pools) if (p[i]) queue.push(p[i]);
  for (const doc of queue) {
    if ((counts.get(style) ?? 0) >= perStyle) break;
    if (heardItems.has(doc.identifier)) continue;
    heardItems.add(doc.identifier);
    const files = tracksOf(doc.identifier);
    if (files.length === 0) continue;
    // a track from the middle of the release: rarely an intro or a skit
    const f = files[Math.floor(files.length / 2)];
    const key = `${doc.identifier}/${f.name}`;
    if (done.has(key)) continue;
    done.add(key);
    const creator = Array.isArray(doc.creator) ? doc.creator.join(', ') : doc.creator ?? '';
    const subjects = Array.isArray(doc.subject) ? doc.subject.join(', ') : doc.subject ?? '';
    if (!trusted(doc.collection)) continue;
    if (hear({ track: key, item: doc.identifier, title: doc.title, file: f.name, creator, licence: licence(doc.licenseurl)!, licenseurl: doc.licenseurl, style, subjects, collection: doc.collection })) counts.set(style, (counts.get(style) ?? 0) + 1);
  }
  console.log(`${style}: ${counts.get(style) ?? 0} productions`);
}
