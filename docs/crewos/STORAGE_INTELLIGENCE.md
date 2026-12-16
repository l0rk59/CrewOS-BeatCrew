# Stockage intelligence CrewOS — Xiaomi 15T Pro 1 To

Le 1 To sert la mémoire/connaissance de l'intelligence intégrée. Il ne remplace pas la puissance de calcul et n'impose aucun gros modèle externe.

## Niveaux

| Niveau | Budget défaut | Contenu | Synchro |
|---|---:|---|---|
| Chaud | 20 Go | index lexical/vectoriel, goût Spotify/Signature, règles symboliques, cache distillé, mémoire agents | PC ↔ Xiaomi prioritaire |
| Tiède | 180 Go | embeddings/features audio, patterns MIDI, presets/patches, références, waveforms | sélective Wi-Fi, projet actif |
| Froid | 650 Go | samples/ressources libres, stems, snapshots, archives Legacy Vault, exports DAW | à la demande, Wi-Fi + charge |
| Garde libre | 100 Go | sécurité système/apps, imports temporaires | ne pas remplir |
| Non alloué | 50 Go | marge | — |

Budgets configurables via `StorageBudgetConfig`; validation refuse garde libre <20 Go, dépassement total et niveau chaud >50 Go.

## Déduplication, compression, chiffrement

- Hash de contenu pour regrouper doublons ; plan de déduplication seulement, jamais suppression automatique.
- Compression métadonnées/MIDI/JSON/MusicXML ; pas de recompression audio destructrice.
- Archives froides chiffrées AES-GCM via TimeCapsule/BackupMesh/Legacy Vault, surcoût estimé.
- Quotas par catégorie avec alertes 70%, 85%, 95% et alerte garde libre avant saturation.

## Indexation et reprise

Index incrémental par `updatedAt`, batches et checkpoint sérialisable (`crewos-index-checkpoint`). Reprise après fermeture/suspension Android sans repartir de zéro.

## Synchro sélective PC/Xiaomi

Chaud toujours prioritaire, tiède par projet actif, froid seulement Wi-Fi + charge + demande explicite. Conflits par `updatedAt` + journal, jamais écrasement silencieux.

## Tableau de bord

Le Hub affiche budgets, usage estimé par niveau, alertes, nettoyage intelligent et plan de synchro. L'usage réel des blobs IndexedDB/fichiers Android doit être validé sur Xiaomi ; l'estimation CrewOS couvre métadonnées, tailles samples connues et collections modules.
