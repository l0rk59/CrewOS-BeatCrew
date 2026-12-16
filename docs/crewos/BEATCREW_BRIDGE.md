# Pont BeatCrew — protocole CrewLink v1

CrewOS et **BeatCrew** forment un seul écosystème. Le chantier BeatCrew met
l'appli à jour de son côté ; CrewOS implémente le même protocole d'échange.

## MVP : transfert par fichier `.crewlink.json`

```jsonc
{
  "app": "CrewOS" | "BeatCrew",
  "kind": "crewlink",
  "format": 1,
  "exportedAt": "ISO-8601",
  "source": { "app": "CrewOS", "version": "0.1.0" },
  "entities": {
    "projects":   [{ "id", "title", "bpm?", "key?", "genre?", "status?", "notes?", "updatedAt" }],
    "samples":    [{ "id", "name", "bpm?", "key?", "type?", "tags[]", "duration?", "sourceApp?", "updatedAt",
                     "audio?": { "mime": "audio/wav", "base64": "…" } }],
    "ideas":      [{ "id", "title", "description?", "chords?", "bpm?", "key?", "mood?", "status?", "sampleIds[]", "updatedAt" }],
    "notes":      [{ "id", "title", "body", "tags[]", "links[]", "updatedAt" }],
    "agentTasks": [{ "id", "agentId", "title", "prompt", "status", "result?", "contextRefs[]", "updatedAt" }],
    "releases":   [{ "id", "title", "status", "releaseDate?", "platforms[]", "updatedAt" }],
    "feedback":   [{ "id", "targetType", "targetId", "liked?", "corrections?", "createdAt" }]
  },
  "taste": { "tag": 3 },
  "activity": [{ "message", "createdAt" }]
}
```

### Règles

- **Aucun secret** : rejet si un champ ressemble à une clé API/token.
- **Validation stricte** : schéma, plafonds (12 Mo, 5 000 entités par liste).
- **Audio base64** seulement si explicitement demandé et ≤ ~2 Mo par sample.
  Par défaut, seules les métadonnées voyagent.
- **Fusion sans écrasement silencieux** : par `id`, la version au `updatedAt`
  le plus récent gagne ; rapport d'import (ajoutés / mis à jour / ignorés).
- **Goût partagé** : les poids de tags s'additionnent ; le feedback est
  dédupliqué par `id`.

### Flux

| De | Vers | Contenu |
|---|---|---|
| SampleVault | sampler BeatCrew | samples tagués BPM/tonalité (+ audio si explicite) |
| IdeaCatcher | nouveau projet / brief BeatCrew | accords, BPM, mood, samples rattachés |
| MindCrew | contexte des agents BeatCrew | notes, références, liens |
| AgentHub | ↔ 12 agents BeatCrew | tâches, prompts, résultats, contexte |
| projets BeatCrew | ReleaseDeck | chaque projet devient une release à piloter |
| feedback/goût | ↔ | apprentissage partagé des deux côtés |
| AI Gateway hybride | commun | même politique local/cloud dans les deux applis |

Dans CrewOS : SyncBridge → panneau **BeatCrew Bridge** (export/import complet)
et bouton **« Envoyer à BeatCrew »** sur chaque fiche (export ciblé, avec
dépendances directes : une idée emmène ses samples).

## Import `.beatcrew` existant

Un fichier `.beatcrew` (zip : `project.json` + `samples/*.wav`) s'importe
dans SyncBridge : CrewOS crée une **release**, une **note projet** (BPM,
tonalité, genre, pistes) et importe les **samples audio** dans SampleVault
avec analyse waveform/niveau. Les patterns/effets BeatCrew ne sont pas
recréés dans CrewOS — c'est le rôle de BeatCrew ; CrewOS reçoit le projet,
ses métadonnées et ses sons.

## Limites du MVP et suite

- Transfert **manuel par fichier** (téléchargement → import). Pas encore de
  synchro automatique.
- Phase suivante : **synchro LAN chiffrée** PC ↔ Android ↔ BeatCrew
  (appairage QR, canal local chiffré, fusion CrewLink en continu),
  **deep links** (`crewos://`, `beatcrew://`) pour ouvrir un objet dans
  l'autre appli, et audio à la demande plutôt qu'en base64.

## Extension phases 2–5
CrewLink format 1 rétrocompatible avec entités optionnelles génériques pour tous les modules phases 2–5 (`mixChecks` … `agentMissions`). Validation stricte, quotas, secrets exclus. Les anciens champs de paroles ne sont plus exportés ni affichés ; un import historique les conserve hors UI dans l’idée pour éviter une perte silencieuse.
