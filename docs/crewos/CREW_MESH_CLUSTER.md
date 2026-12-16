# CrewMesh Cluster — PC + 2-3 Android

## Livré (`src/core/crewMesh.ts`, simulation testée)
- Appairage QR/code 6 chiffres à usage unique, découverte LAN/mDNS
  `_crewmesh._tcp` (design), confirmation des deux côtés, USB en secours.
- Rôles coordinator/worker, heartbeat 30 s, capacités RAM/CPU/GPU/NPU/
  batterie/thermique/stockage/modèles installés.
- File de tâches priorisée : candidats musique, stems, embeddings, index,
  mix QC, inférence modèle ; parallélisme et équilibrage de charge.
- Garde-fous : batterie Android <25 % non branchée exclue, thermique chaud
  exclu, modèle requis vérifié.
- Checkpoints, reprise idempotente, failover vers survivants, max 3 tentatives
  puis fallback intégré.
- Split pipeline/layer LLM expérimental pondéré par RAM, avec avertissement
  latence LAN.
- UI ModelLab : état cluster simulé, affectations, limites.

## À valider sur appareils réels
Transport LAN/mDNS + chiffrement (TLS/WSS), arrière-plan Android (service,
batterie, Doze), latence Wi-Fi/USB, thermique soutenue, appairage QR caméra.
Un cluster de téléphones parallélise bien candidats/stems/embeddings ; il ne
remplace pas un gros GPU pour ACE-Step complet.
