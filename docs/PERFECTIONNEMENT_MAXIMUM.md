# Perfectionnement maximum — CrewOS BeatCrew (local, aucun push)

Base : `9ae4773` (507 tests). Mandat Lorenzo : continuer sans relancer des
rounds, boucle audit → priorisation → équipes → intégration → tests → ré-audit,
jusqu'aux limites appareils/comptes/oreille/CI réelle/décision produit.

## Journal

- Vague 1 intégrée (5 commits `beb804c`→`2dba68a`, **579/579 tests**,
  typecheck strict, lint 0 erreur/23 warnings, build + budget OK entrée
  391 Ko/gzip 126 Ko, secret scan OK) : raccourcis uniques AZERTY +
  contrôles CrewOS exposés + recherche classée sans accents + capture
  express ; workspace IndexedDB + quarantaine + backup complet avec audio ;
  autonomie bornée + feedback attribué + fournisseurs gratuits branchés
  budget 0 € (Groq/OpenRouter :free/Gemini/Cloudflare, autres refusés
  honnêtement) ; gate/de-esser/restauration/pitch-formant AudioWorklet +
  instruments jouables + automation rampée + verrous gelés ; identité
  packaging unifiée `fr.lorenzo.crewosbeatcrew`, simulation cluster
  étiquetée, CI durcie.
- Vague 2 intégrée (4 commits `db62e5b`→`4c91009`, **624/624 tests**,
  typecheck strict, lint 0 erreur/4 warnings, build + budget OK entrée
  378 Ko/gzip 122 Ko, secret scan OK, E2E core desktop/mobile + axe
  51 écrans verts en sandbox) : feedback attribué UI, fournisseurs gratuits
  dans les réglages avec quotas persistés, instruments attachables + statut
  worklet, alertes stockage/quarantaine, a11y unifiée ; gateway CrewOS
  unifié, défauts monde neutres, scores calibrés/évidence, veto critique
  dans `produceBeat` (+ bug transposition monde +9 demi-tons corrigé) ;
  16 blueprints profonds, 18 templates, provenance datasets NC/ND avec gate
  commerciale, backup chiffré complet audio, garde-fous Spotify/cloud/
  runtime/cluster ; persistance lazy, budget ratchet 420 Ko, imports bornés,
  secret-scan élargi, warnings 23→4.
- Vague 3 lancée : 2 revues indépendantes read-only (cœur, sécurité/données),
  fermeture évidence/purpose/veto/gate datasets, transport cluster client +
  contrats runtime honnêtes.

## Matrice implémenté / partiel / simulation

À mettre à jour à chaque checkpoint intégré.

## Limites restantes

Validation Xiaomi 15T Pro / PC / cluster / DAW / MIDI / micro réels, OAuth
Spotify personnel, quotas cloud réels, premier run CI, signature, écoute A/B
aveugle par Lorenzo. Aucun APK/AAB/installateur produit, aucun push.
Exclusions : paroles/LyricLab, AcousticRoom, ChallengeRoom, Marketplace.
