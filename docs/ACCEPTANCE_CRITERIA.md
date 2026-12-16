# Critères d'acceptation — cœur produit d'abord

Extensions seulement si stabilité, ergonomie et performance du cœur restent intactes.

## Cœur (doit être impeccable avant push)
1. Créer musique du monde : templates/blueprints monde + rap FR, studio complet.
2. Bibliothèque : samples/voix/presets, recherche globale Ctrl+K, droits/provenance.
3. THE Brain/agents : missions, explications, garde-fous, verrous effets prioritaires.
4. Finir : mix auto/assisté/manuel, QC honnête, export WAV/stems, ISRC/UPC, RightsLedger.
5. Xiaomi-PC offline : shell léger, chunks paresseux, local-first, sync/cluster même réseau.
6. Runtime/cloud : local intégré d'abord, cloud gratuit consenti seulement, licences vérifiées.

## Portes qualité (toutes requises)
- `npm run check:prepush` vert : secret scan, typecheck, lint 0 erreur, tests, build, budget.
- Entrée ≤ 650 Ko et gzip ≤ 230 Ko (mesuré ~367/~120 Ko).
- Aucune exclusion réintroduite : paroles/LyricLab, AcousticRoom, ChallengeRoom, Marketplace
  (test de régression navigation).
- Aucun secret, aucun push sans Lorenzo, branche séparée de l'origine.
- Limites écrites : implémenté / partiel / simulation (QUALITY_REVIEW, FORGOTTEN_AUDIT,
  BLIND_SPOTS_AUDIT_2).

## Validation réelle restante (Lorenzo, appareils)
Xiaomi 15T Pro + PC + 2 téléphones : installation, démarrage chronométré, micro/TTS,
exports, LAN/mDNS cluster, arrière-plan/Doze, batterie/thermique, DAW/MIDI,
lecteur d'écran, A/B sonore. Guide : TESTING_XIAOMI_PC_CLUSTER.md.

## Note honnêteté tests
Un run complet a montré 1 échec intermittent (481/482), rerun immédiat 482/482.
À surveiller en CI : si le même test rééchoue, l'isoler avant push plutôt que l'ignorer.
