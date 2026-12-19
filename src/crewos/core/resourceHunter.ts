/**
 * ResourceHunter réel (vague 5) : recherche de sons libres SANS clé API
 * sur Openverse et Wikimedia Commons, licences CC0 / CC-BY uniquement
 * (jamais NC, ND ou SA : usage commercial et dérivés sans contrainte
 * de partage), puis quarantaine locale avant approbation 1 tap vers
 * SampleVault.
 *
 * Avant : un registre de sources et un « exemple kick.wav CC0 » fictif.
 * Ici : requêtes réelles bornées (timeout, taille, nombre), provenance
 * complète par item (source, page, créateur, licence, attribution),
 * échecs réseau dits clairement, aucun contournement de rate limit —
 * un 429 se traduit par « réessaie plus tard », pas par un retry.
 */
import { licenceAllowed, quarantineCheck } from './spotify';
import { clamp } from '../../core/util'; // clamp unique (lot inf12)

export interface HuntedResource {
  /** id stable source:item */
  id: string;
  name: string;
  source: 'Openverse' | 'Wikimedia Commons';
  /** fournisseur amont Openverse (freesound, jamendo…) si connu */
  provider?: string;
  licence: string;
  licenceUrl?: string;
  creator?: string;
  attribution: string;
  /** page de l'item (provenance) */
  landingUrl: string;
  /** URL directe du fichier audio */
  downloadUrl: string;
  sizeBytes?: number;
  durationSec?: number;
  mime?: string;
  fileType?: string;
}

export class ResourceHuntError extends Error {
  readonly kind: 'network' | 'rate-limit' | 'http' | 'parse' | 'empty-query';
  constructor(kind: ResourceHuntError['kind'], message: string) {
    super(message);
    this.name = 'ResourceHuntError';
    this.kind = kind;
  }
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const AUDIO_EXT = new Set(['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a']);
export const MAX_HUNT_DOWNLOAD_BYTES = 64 * 1024 * 1024;

/**
 * Licence acceptée : CC0 ou CC-BY exactement (versions 1.0–4.0),
 * domaine public. NC/ND/SA et tout le reste sont écartés AVANT
 * affichage : Lorenzo ne doit jamais approuver une licence piégeuse.
 */
export function huntLicenceAllowed(licence: string): boolean {
  const l = ` ${licence.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  if (l.includes(' cc0 ') || l.includes(' public domain ') || l.includes(' domaine public ')) return true;
  const has = (t: string) => l.includes(` ${t} `);
  if (has('nc') || has('nd') || has('sa')) return false;
  return has('cc') && has('by');
}

function cleanName(raw: string, fileType?: string): string {
  const base = raw.replace(/^File:/i, '').trim().slice(0, 160) || 'ressource-libre';
  const ext = base.split('.').pop()?.toLowerCase() ?? '';
  if (AUDIO_EXT.has(ext)) return base;
  const ft = (fileType ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return AUDIO_EXT.has(ft) ? `${base}.${ft}` : `${base}.mp3`;
}

function httpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Parse une réponse Openverse /v1/audio/ (fonction pure, testable). */
export function parseOpenverseAudio(payload: unknown): HuntedResource[] {
  const results = (payload as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out: HuntedResource[] = [];
  for (const item of results.slice(0, 50)) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    const licenceRaw = typeof r.license === 'string' ? r.license : '';
    const licence = licenceRaw === 'cc0'
      ? 'CC0'
      : `CC ${licenceRaw.toUpperCase()}${typeof r.license_version === 'string' ? ` ${r.license_version}` : ''}`;
    if (!huntLicenceAllowed(licence)) continue;
    const downloadUrl = httpsUrl(r.url);
    const landingUrl = httpsUrl(r.foreign_landing_url) ?? downloadUrl;
    if (!downloadUrl || !landingUrl) continue;
    const fileType = typeof r.filetype === 'string' ? r.filetype : undefined;
    const name = cleanName(typeof r.title === 'string' ? r.title : 'ressource Openverse', fileType);
    if (!AUDIO_EXT.has(name.split('.').pop()?.toLowerCase() ?? '')) continue;
    out.push({
      id: `openverse:${typeof r.id === 'string' ? r.id : downloadUrl}`,
      name,
      source: 'Openverse',
      provider: typeof r.provider === 'string' ? r.provider : undefined,
      licence,
      licenceUrl: httpsUrl(r.license_url) ?? undefined,
      creator: typeof r.creator === 'string' ? r.creator : undefined,
      attribution: typeof r.attribution === 'string' && r.attribution.trim()
        ? r.attribution.trim().slice(0, 500)
        : `"${name}"${typeof r.creator === 'string' ? ` par ${r.creator}` : ''}, ${licence}, via Openverse`,
      landingUrl,
      downloadUrl,
      sizeBytes: typeof r.filesize === 'number' && r.filesize > 0 ? r.filesize : undefined,
      durationSec: typeof r.duration === 'number' && r.duration > 0 ? Math.round(r.duration / 100) / 10 : undefined,
      fileType,
    });
  }
  return out;
}

const stripHtml = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** Parse une réponse Wikimedia Commons (generator=search + imageinfo). */
export function parseWikimediaAudio(payload: unknown): HuntedResource[] {
  const pages = (payload as { query?: { pages?: unknown } })?.query?.pages;
  if (typeof pages !== 'object' || pages === null) return [];
  const out: HuntedResource[] = [];
  for (const page of Object.values(pages as Record<string, unknown>).slice(0, 50)) {
    if (typeof page !== 'object' || page === null) continue;
    const p = page as Record<string, unknown>;
    const info = Array.isArray(p.imageinfo) ? p.imageinfo[0] as Record<string, unknown> | undefined : undefined;
    if (!info) continue;
    const meta = (typeof info.extmetadata === 'object' && info.extmetadata !== null
      ? info.extmetadata : {}) as Record<string, { value?: unknown }>;
    const licence = typeof meta.LicenseShortName?.value === 'string' ? meta.LicenseShortName.value : '';
    if (!huntLicenceAllowed(licence)) continue;
    const mime = typeof info.mime === 'string' ? info.mime : '';
    if (!mime.startsWith('audio/')) continue;
    const downloadUrl = httpsUrl(info.url);
    const landingUrl = httpsUrl(info.descriptionurl) ?? downloadUrl;
    if (!downloadUrl || !landingUrl) continue;
    const name = cleanName(typeof p.title === 'string' ? p.title : 'ressource Wikimedia');
    if (!AUDIO_EXT.has(name.split('.').pop()?.toLowerCase() ?? '')) continue;
    const artist = typeof meta.Artist?.value === 'string' ? stripHtml(meta.Artist.value).slice(0, 200) : undefined;
    out.push({
      id: `wikimedia:${typeof p.pageid === 'number' ? p.pageid : downloadUrl}`,
      name,
      source: 'Wikimedia Commons',
      licence,
      licenceUrl: httpsUrl(meta.LicenseUrl?.value) ?? undefined,
      creator: artist,
      attribution: `"${name}"${artist ? ` par ${artist}` : ''}, ${licence}, via Wikimedia Commons`,
      landingUrl,
      downloadUrl,
      sizeBytes: typeof info.size === 'number' && info.size > 0 ? info.size : undefined,
      mime,
    });
  }
  return out;
}

async function fetchJson(url: string, fetchFn: FetchFn, source: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchFn(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
  } catch (e) {
    throw new ResourceHuntError('network',
      `Réseau injoignable pour ${source} (${e instanceof Error ? e.message : String(e)}) : vérifie ta connexion, rien n’a été téléchargé.`);
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 429) {
    throw new ResourceHuntError('rate-limit',
      `${source} limite les requêtes anonymes (429) : réessaie dans quelques minutes, aucun contournement.`);
  }
  if (!response.ok) {
    throw new ResourceHuntError('http', `${source} a répondu ${response.status} : recherche impossible pour le moment.`);
  }
  try {
    return await response.json();
  } catch {
    throw new ResourceHuntError('parse', `Réponse ${source} illisible : recherche abandonnée, rien d’importé.`);
  }
}

export interface HuntOutcome {
  resources: HuntedResource[];
  /** erreurs par source, affichées telles quelles (l'autre source peut réussir) */
  errors: string[];
}

/**
 * Recherche parallèle Openverse + Wikimedia, CC0/CC-BY seulement.
 * Une source en échec n'empêche pas l'autre ; les deux en échec =
 * erreur claire, jamais une liste vide déguisée en « aucun résultat ».
 */
export async function searchFreeResources(
  query: string,
  opts: { fetchFn?: FetchFn; limit?: number; timeoutMs?: number } = {},
): Promise<HuntOutcome> {
  const q = query.trim().slice(0, 120);
  if (!q) throw new ResourceHuntError('empty-query', 'Recherche vide : décris le son cherché (ex. « drum loop », « piano »).');
  const fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const limit = clamp(opts.limit ?? 12, 1, 24);
  const timeoutMs = opts.timeoutMs ?? 15000;
  const openverseUrl = 'https://api.openverse.org/v1/audio/?'
    + new URLSearchParams({
      q, license: 'cc0,by', page_size: String(limit),
      fields: 'id,title,foreign_landing_url,url,creator,license,license_version,license_url,provider,duration,filesize,filetype,attribution',
    }).toString();
  const wikimediaUrl = 'https://commons.wikimedia.org/w/api.php?'
    + new URLSearchParams({
      action: 'query', generator: 'search',
      gsrsearch: `filetype:audio ${q}`, gsrnamespace: '6', gsrlimit: String(limit),
      prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata',
      format: 'json', origin: '*',
    }).toString();
  const settled = await Promise.allSettled([
    fetchJson(openverseUrl, fetchFn, 'Openverse', timeoutMs).then(parseOpenverseAudio),
    fetchJson(wikimediaUrl, fetchFn, 'Wikimedia Commons', timeoutMs).then(parseWikimediaAudio),
  ]);
  const resources: HuntedResource[] = [];
  const errors: string[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled') resources.push(...result.value);
    else errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
  }
  if (!resources.length && errors.length === 2) {
    throw new ResourceHuntError('network', errors.join(' '));
  }
  // Dédoublonnage par URL de téléchargement, CC0 d'abord.
  const seen = new Set<string>();
  const deduped = resources
    .filter((r) => (seen.has(r.downloadUrl) ? false : (seen.add(r.downloadUrl), true)))
    .sort((a, b) => Number(b.licence === 'CC0') - Number(a.licence === 'CC0'));
  return { resources: deduped.slice(0, limit * 2), errors };
}

/**
 * Télécharge un item en quarantaine : https seulement, taille bornée
 * en streaming (un en-tête menteur ne suffit pas), licence revérifiée,
 * hash SHA-256 calculé. Le blob n'entre dans SampleVault qu'après
 * approbation 1 tap de Lorenzo.
 */
export async function downloadToQuarantine(
  resource: HuntedResource,
  opts: { fetchFn?: FetchFn; timeoutMs?: number } = {},
): Promise<{ blob: Blob; sha256: string; quarantine: ReturnType<typeof quarantineCheck> }> {
  if (!huntLicenceAllowed(resource.licence) || !licenceAllowed(resource.licence, true).ok) {
    throw new ResourceHuntError('parse', `Licence « ${resource.licence} » refusée avant téléchargement : CC0/CC-BY seulement.`);
  }
  const url = httpsUrl(resource.downloadUrl);
  if (!url) throw new ResourceHuntError('parse', 'URL de téléchargement non-https refusée.');
  if (resource.sizeBytes && resource.sizeBytes > MAX_HUNT_DOWNLOAD_BYTES) {
    throw new ResourceHuntError('parse',
      `Fichier annoncé à ${Math.round(resource.sizeBytes / 1048576)} Mo : au-delà de la borne quarantaine (64 Mo), téléchargement refusé.`);
  }
  const fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60000);
  let response: Response;
  try {
    response = await fetchFn(url, { signal: controller.signal });
  } catch (e) {
    throw new ResourceHuntError('network',
      `Téléchargement impossible (${e instanceof Error ? e.message : String(e)}) : rien n’a été importé.`);
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 429) {
    throw new ResourceHuntError('rate-limit', 'Source limitée (429) : réessaie plus tard, aucun contournement.');
  }
  if (!response.ok) {
    throw new ResourceHuntError('http', `Téléchargement refusé par la source (${response.status}).`);
  }
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MAX_HUNT_DOWNLOAD_BYTES) {
    throw new ResourceHuntError('parse', 'Fichier trop volumineux (> 64 Mo) : quarantaine refusée.');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_HUNT_DOWNLOAD_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new ResourceHuntError('parse', 'Fichier trop volumineux (> 64 Mo en cours de lecture) : quarantaine refusée.');
        }
        chunks.push(value);
      }
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer());
    total = buffer.byteLength;
    if (total > MAX_HUNT_DOWNLOAD_BYTES) {
      throw new ResourceHuntError('parse', 'Fichier trop volumineux (> 64 Mo) : quarantaine refusée.');
    }
    chunks.push(buffer);
  }
  if (total === 0) throw new ResourceHuntError('parse', 'Fichier vide reçu : quarantaine refusée.');
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const quarantine = quarantineCheck({
    name: resource.name, sizeBytes: total, licence: resource.licence, source: resource.source, sha256,
  });
  if (!quarantine.ok) {
    throw new ResourceHuntError('parse', `Quarantaine refusée : ${quarantine.licence.reason}`);
  }
  return {
    blob: new Blob([bytes as BlobPart], { type: resource.mime ?? 'audio/mpeg' }),
    sha256,
    quarantine,
  };
}
