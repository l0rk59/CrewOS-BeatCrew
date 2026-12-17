// Grands modèles musique type Suno : ce qui peut réellement tourner
// sur le matériel de Lorenzo, chiffré et routé honnêtement.
//
// Vérité de base : les poids de Suno/Udio sont propriétaires et non
// publics — aucun découpage, aucune quantification ne peut faire
// tourner un modèle dont on n'a pas les poids. Ce qui existe, ce
// sont des modèles ouverts (ACE-Step 1.5 MIT en tête) conçus pour
// GPU desktop. Le stockage (1 To) n'est jamais le problème : les
// poids tiennent largement. Le mur, c'est la RAM/VRAM de travail et
// le calcul (diffusion = dizaines de passes sur tout le morceau).
//
// Routes réelles, par ordre de promesse sur son matériel :
// 1. Moteur interne par tuiles/sections (agents + DSP) : tourne
//    partout, maintenant, en arrière-plan avec progression.
// 2. ACE-Step 1.5 Turbo 2B via endpoint personnel/HF officiel
//    (cloud-music.ts, runCloudMusicJob) ou cluster PC+phones si un
//    nœud GPU est appairé : qualité « chanson complète ».
// 3. Local direct sur Xiaomi/PC faible : non, et on dit pourquoi
//    chiffres à l'appui plutôt que de simuler un modèle.
//
// Sources vérifiées le 2026-12-17 (voir rapport) : ACE-Step 1.5
// MIT, 2B DiT turbo / 4B XL, <4 Go VRAM annoncés avec offload+INT8
// sans LM, 12 Go XL INT8+offload, 20 Go sans offload ; Stable
// Audio Open 1.21B, licence Community (commercial <1 M$), 47 s
// max, ~6 Go VRAM ; YuE 7B+1B Apache (v1) / YuE2 3B CC BY-NC,
// 24 Go VRAM standard ; DiffRhythm Apache-2.0 (décodeur sous
// licence Stability), 8 Go VRAM chunked ; MusicGen poids
// CC-BY-NC (non commercial).

export interface BigMusicModel {
  id: string;
  name: string;
  paramsB: number;
  licence: string;
  /** poids approximatifs en Go selon précision */
  weightsGb: { bf16: number; int8: number; int4: number };
  /** VRAM minimale publiée (offload/quantification compris) */
  minVramGb: number;
  comfortableVramGb: number;
  maxSeconds: number;
  vocals: boolean;
  /** utilisable commercialement sans condition bloquante */
  commercialOk: boolean;
  note: string;
}

export const BIG_MUSIC_MODELS: BigMusicModel[] = [
  {
    id: 'ace-step-15-turbo', name: 'ACE-Step 1.5 Turbo (2B DiT, sans LM)',
    paramsB: 2, licence: 'MIT (code et poids)',
    weightsGb: { bf16: 4.8, int8: 2.4, int4: 1.2 },
    minVramGb: 4, comfortableVramGb: 8, maxSeconds: 600, vocals: true,
    commercialOk: true,
    note: 'Le plus prometteur : chansons complètes, 8 pas turbo, offload CPU + INT8 annoncés sous 4 Go de VRAM sur GPU desktop. Reste un modèle GPU (CUDA/ROCm/Metal), pas un modèle téléphone.',
  },
  {
    id: 'ace-step-15-xl', name: 'ACE-Step 1.5 XL Turbo (4B DiT)',
    paramsB: 4, licence: 'MIT (code et poids)',
    weightsGb: { bf16: 9.4, int8: 4.7, int4: 2.4 },
    minVramGb: 12, comfortableVramGb: 20, maxSeconds: 600, vocals: true,
    commercialOk: true,
    note: 'Qualité supérieure revendiquée par les auteurs (entre Suno v4.5 et v5 selon eux — non vérifié ici), mais 12 Go VRAM minimum avec INT8 + offload.',
  },
  {
    id: 'stable-audio-open', name: 'Stable Audio Open 1.0',
    paramsB: 1.21, licence: 'Stability Community (commercial < 1 M$ de CA, inscription)',
    weightsGb: { bf16: 2.4, int8: 1.3, int4: 0.7 },
    minVramGb: 6, comfortableVramGb: 12, maxSeconds: 47, vocals: false,
    commercialOk: true,
    note: 'Textures/boucles 47 s max, pas de chanson complète. Poids gated (formulaire), pas téléchargeables automatiquement sans compte.',
  },
  {
    id: 'diffrhythm', name: 'DiffRhythm (base/full)',
    paramsB: 1.1, licence: 'Apache-2.0 (décodeur VAE sous licence Stability Community)',
    weightsGb: { bf16: 2.2, int8: 1.1, int4: 0.6 },
    minVramGb: 8, comfortableVramGb: 16, maxSeconds: 285, vocals: true,
    commercialOk: true,
    note: 'Chansons complètes par diffusion latente, décodage par morceaux dès 8 Go VRAM. Qualité derrière ACE-Step 1.5.',
  },
  {
    id: 'yue', name: 'YuE (7B + 1B) / YuE2 3B',
    paramsB: 8, licence: 'Apache-2.0 (v1) ; YuE2 poids CC BY-NC (non commercial)',
    weightsGb: { bf16: 16, int8: 8, int4: 4 },
    minVramGb: 24, comfortableVramGb: 24, maxSeconds: 300, vocals: true,
    commercialOk: false,
    note: 'Quickstart officiel : Linux + GPU NVIDIA 24 Go VRAM. Hors de portée du matériel actuel, licence YuE2 non commerciale.',
  },
  {
    id: 'musicgen', name: 'MusicGen / AudioCraft (Meta)',
    paramsB: 3.3, licence: 'Code MIT, poids CC-BY-NC 4.0 (non commercial)',
    weightsGb: { bf16: 6.6, int8: 3.3, int4: 1.7 },
    minVramGb: 8, comfortableVramGb: 16, maxSeconds: 30, vocals: false,
    commercialOk: false,
    note: 'Bloqué en commercial par la licence des poids ; déjà écarté dans cloud-music.ts.',
  },
  {
    id: 'suno', name: 'Suno / Udio (propriétaires)',
    paramsB: 0, licence: 'Propriétaire, poids non publics',
    weightsGb: { bf16: 0, int8: 0, int4: 0 },
    minVramGb: Number.POSITIVE_INFINITY, comfortableVramGb: Number.POSITIVE_INFINITY,
    maxSeconds: 0, vocals: true, commercialOk: false,
    note: 'Impossible à faire tourner localement : les poids ne sont pas publics. Seules voies : service officiel/import manuel de ses propres créations, jamais de contournement.',
  },
];

export interface BigModelCaps {
  /** VRAM GPU dédiée en Go si connue (PC), undefined sinon */
  vramGb?: number;
  /** RAM système en Go si connue */
  ramGb?: number;
  webGpu: boolean;
  shaderF16: boolean;
  mobile: boolean;
  /** nœuds cluster appairés en ligne (PC + téléphones) */
  clusterNodes: number;
  /** un endpoint ACE-Step personnel/HF est configuré */
  aceEndpointConfigured: boolean;
  storageFreeGb?: number;
}

export type BigModelRoute =
  | 'local-gpu'        // tient sur le GPU de cet appareil
  | 'cluster'          // délégué à un nœud appairé avec GPU
  | 'endpoint-officiel'// endpoint personnel/HF configuré
  | 'moteur-interne'   // tuiles agents+DSP, toujours disponible
  | 'impossible-ici';  // dit franchement, avec la raison

export interface BigModelVerdict {
  modelId: string;
  route: BigModelRoute;
  reason: string;
  /** estimation grossière en minutes pour ~3 min d'audio, si applicable */
  estMinutes?: [number, number];
}

/**
 * Verdict par modèle pour cet appareil. Aucune capacité inventée :
 * sans VRAM connue, pas de « local-gpu » promis. Le téléphone
 * (WebGPU mobile, RAM partagée) ne fait pas tourner un DiT 2B de
 * diffusion audio dans un navigateur/WebView de façon utilisable :
 * les runtimes publiés sont CUDA/ROCm/Metal desktop, et la mémoire
 * de travail (activations + VAE) dépasse ce qu'Android laisse à une
 * app. On le dit au lieu de le simuler.
 */
export function bigModelVerdicts(caps: BigModelCaps): BigModelVerdict[] {
  return BIG_MUSIC_MODELS.map((model) => {
    if (model.id === 'suno') {
      return { modelId: model.id, route: 'impossible-ici' as const, reason: model.note };
    }
    if (!model.commercialOk) {
      return {
        modelId: model.id, route: 'impossible-ici' as const,
        reason: `Écarté par licence pour un usage commercial : ${model.licence}.`,
      };
    }
    if (caps.vramGb !== undefined && caps.vramGb >= model.minVramGb) {
      const comfortable = caps.vramGb >= model.comfortableVramGb;
      return {
        modelId: model.id, route: 'local-gpu' as const,
        reason: comfortable
          ? `${caps.vramGb} Go de VRAM : dans la zone confortable publiée (${model.comfortableVramGb} Go).`
          : `${caps.vramGb} Go de VRAM : minimum publié ${model.minVramGb} Go avec offload/quantification — lent mais réel.`,
        estMinutes: comfortable ? [0.2, 2] : [2, 15],
      };
    }
    if (model.id.startsWith('ace-step') && caps.aceEndpointConfigured) {
      return {
        modelId: model.id, route: 'endpoint-officiel' as const,
        reason: 'Endpoint ACE-Step personnel configuré : génération par tuiles/sections via le job cloud officiel, provenance conservée.',
        estMinutes: [0.5, 5],
      };
    }
    if (caps.clusterNodes >= 2 && model.minVramGb <= 8) {
      return {
        modelId: model.id, route: 'cluster' as const,
        reason: `${caps.clusterNodes} nœuds appairés : déléguable au nœud GPU du cluster quand il est en ligne ; les téléphones seuls ne suffisent pas (pas de runtime DiT mobile publié).`,
        estMinutes: [2, 20],
      };
    }
    return {
      modelId: model.id, route: 'impossible-ici' as const,
      reason: caps.mobile
        ? `Pas sur ce téléphone : il faut ≥ ${model.minVramGb} Go de VRAM GPU desktop (runtime CUDA/ROCm/Metal) ; le 1 To stocke les poids (${model.weightsGb.int8} Go en INT8) mais ne remplace ni la VRAM ni le calcul de diffusion.`
        : `Pas sur ce PC : VRAM insuffisante ou inconnue (minimum publié ${model.minVramGb} Go). Endpoint personnel ou cluster GPU = voies réelles.`,
    };
  });
}

/** La route toujours disponible, quel que soit l'appareil. */
export function internalEngineVerdict(): BigModelVerdict {
  return {
    modelId: 'moteur-interne', route: 'moteur-interne',
    reason: 'Agents + DSP internes, génération par tuiles/sections en arrière-plan : tourne sur Xiaomi et PC faible, progression et annulation, reprise après coupure. Ce n’est pas un modèle type Suno et ça ne prétend pas l’être.',
    estMinutes: [0.1, 1],
  };
}

// ---------------------------------------------------------------------
// Génération par tuiles : découper un morceau en sections bornées,
// exécuter en arrière-plan, checkpoint après chaque tuile, annulation
// propre, reprise sans refaire ce qui est fait. L'exécuteur est
// injecté : moteur interne aujourd'hui, endpoint ACE-Step ou nœud
// cluster demain — même file, même honnêteté.

export interface TileSpec {
  index: number;
  startSec: number;
  durationSec: number;
  /** recouvrement avec la tuile précédente pour fondre les coutures */
  overlapSec: number;
}

export function tilePlan(totalSec: number, tileSec = 30, overlapSec = 2): TileSpec[] {
  const total = Math.max(1, Math.round(totalSec));
  const tile = Math.max(5, Math.round(tileSec));
  const overlap = Math.min(Math.max(0, overlapSec), Math.floor(tile / 3));
  const tiles: TileSpec[] = [];
  let start = 0;
  while (start < total) {
    const duration = Math.min(tile, total - start);
    tiles.push({ index: tiles.length, startSec: start, durationSec: duration, overlapSec: tiles.length ? overlap : 0 });
    if (start + duration >= total) break;
    start += tile - overlap;
  }
  return tiles;
}

export type TiledJobStatus = 'en-attente' | 'en-cours' | 'pause' | 'annulé' | 'terminé' | 'erreur';

export interface TiledJob {
  id: string;
  label: string;
  route: BigModelRoute;
  tiles: TileSpec[];
  doneTiles: number[];
  status: TiledJobStatus;
  error?: string;
  createdAt: number;
}

export function createTiledJob(label: string, route: BigModelRoute, totalSec: number, tileSec = 30): TiledJob {
  return {
    id: `tuiles-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    label, route, tiles: tilePlan(totalSec, tileSec), doneTiles: [],
    status: 'en-attente', createdAt: Date.now(),
  };
}

export function tiledJobProgress(job: TiledJob): number {
  if (!job.tiles.length) return 1;
  return job.doneTiles.length / job.tiles.length;
}

/** Sérialisation checkpoint (localStorage/OPFS) — reprise sans perte. */
export function serializeTiledJob(job: TiledJob): string {
  return JSON.stringify(job);
}

export function parseTiledJob(raw: string | null): TiledJob | null {
  if (!raw) return null;
  try {
    const job = JSON.parse(raw) as TiledJob;
    if (!job || !Array.isArray(job.tiles) || !Array.isArray(job.doneTiles)) return null;
    // Un job « en-cours » relu après redémarrage repart en pause :
    // jamais de faux « ça tourne » alors que rien ne tourne.
    if (job.status === 'en-cours') job.status = 'pause';
    return job;
  } catch {
    return null;
  }
}

export interface TiledRunHooks {
  onProgress?: (job: TiledJob) => void;
  /** checkpoint appelé après chaque tuile terminée */
  onCheckpoint?: (job: TiledJob) => void;
}

/**
 * Exécute les tuiles restantes séquentiellement (borné, annulable).
 * L'exécuteur fait le vrai travail d'une tuile ; un échec arrête le
 * job en 'erreur' avec le message, les tuiles faites restent faites.
 */
export async function runTiledJob(
  job: TiledJob,
  executeTile: (tile: TileSpec, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  hooks: TiledRunHooks = {},
): Promise<TiledJob> {
  job.status = 'en-cours';
  job.error = undefined;
  hooks.onProgress?.(job);
  for (const tile of job.tiles) {
    if (job.doneTiles.includes(tile.index)) continue;
    if (signal.aborted) {
      job.status = 'annulé';
      hooks.onCheckpoint?.(job);
      hooks.onProgress?.(job);
      return job;
    }
    try {
      await executeTile(tile, signal);
    } catch (err) {
      job.status = signal.aborted ? 'annulé' : 'erreur';
      if (!signal.aborted) job.error = err instanceof Error ? err.message : String(err);
      hooks.onCheckpoint?.(job);
      hooks.onProgress?.(job);
      return job;
    }
    job.doneTiles.push(tile.index);
    hooks.onCheckpoint?.(job);
    hooks.onProgress?.(job);
  }
  job.status = 'terminé';
  hooks.onCheckpoint?.(job);
  hooks.onProgress?.(job);
  return job;
}
