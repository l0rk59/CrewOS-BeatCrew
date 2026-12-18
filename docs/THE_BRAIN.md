# THE Brain BeatCrew

Pendant BeatCrew du cerveau CrewOS, intégré et léger. Aucun modèle
externe requis, PC faible respecté, Xiaomi 15T Pro 1 To utilisé comme
mémoire par niveaux.

## Couches

1. **Perception** : projet, notes, drums, sections, QC audio, MIDI,
   bibliothèque samples, goût Spotify seed/import, autonomie, batterie.
2. **Mémoires** :
   - épisodique : réflexions, missions, résultats ;
   - sémantique : concepts rap FR, signature, faits musicaux ;
   - procédurale : règles QC, droits, quarantaine, exports ;
   - goût : artistes Spotify comme références, genres, moods, tags ;
   - signature : descriptors et interdits Lorenzo ;
   - agents : victoires, pertes, missions, spécialités des 12 agents ;
   - préférences contextuelles genre/mood/BPM/instruments.
3. **Modèle du monde studio** : état sketch/arrangé/mixage/prêt/bloqué,
   blocages, opportunités, risques, prochaine meilleure action.
4. **Raisonnement hiérarchique** : direction → production → spécialistes
   → arrangement → mix → master → critique, dépendances et vérifications.
5. **Créativité probabiliste** : grammaires seedées drums, basse/808,
   harmonie, mélodie motif/répétition/variation, arrangement ; plusieurs
   graines évaluées.
6. **Critique** : QC, originalité locale, droits, goût, signature,
   objections et verdict itérer/prêt pack local/bloqué/écoute requise.
7. **Apprentissage** : feedback contextuel, scores agents, distillation
   cloud gratuit en règles/exemples locaux.
8. **Action** : outils permissionnés des 12 agents, missions autonomes
   bornées, automation, snapshot/rollback, approbations protégées.
9. **Langage FR explicable** : perception, décision, score, critique,
   objections et limites en français.
10. **Méta-cognition** : confiance, sait/ne sait pas, budgets
    CPU/RAM/batterie, stockage, benchmarks tâches Lorenzo.

## Budgets

- CPU coopératif : 8 ms par tranche.
- RAM intelligence : 64 Mo.
- Poids livrés dans le bundle : 25 Mo maximum (actuel : 0). Runtime ONNX WASM ~27 Mo embarqué ; modèles e5/Qwen opt-in téléchargés en OPFS sur activation explicite, fallback lexical/règles.
- RAG : 2 000 documents indexés.
- Cache distillé : 512 entrées.
- Précalcul : idle seulement, suspendu batterie faible non branchée.
- Stockage Xiaomi par défaut : chaud 4 Go, tiède 64 Go, froid 384 Go,
  réserve libre 128 Go sur 1 024 Go.

## CrewLink

THE Brain synchronise mémoire résumée, goût, objectifs, missions et
feedback via les collections CrewLink existantes, notamment `models`,
`signatures`, `agentMissions`, `spotifyImports` et `resourceHunts`.
Aucun secret, token, clé API ou champ paroles ne voyage.

## Capacités réelles

- Comprendre un brief musical riche et ses ambiguïtés.
- Générer et scorer des candidats symboliques probabilistes.
- Planifier les 12 agents avec critique/vérification.
- Apprendre des préférences contextuelles de Lorenzo.
- Expliquer ses décisions et ses limites.
- Fonctionner hors ligne pour le socle intégré.

## Limites honnêtes

- Ce n'est pas un LLM généraliste et il ne bat pas un modèle cloud
  frontière en raisonnement ouvert ou connaissances du monde.
- Le cloud gratuit reste un renfort ponctuel pour raisonnement lourd,
  distillé localement.
- L'originalité est une aide locale, pas un avis juridique.
- Le QC proxy ne remplace ni le rendu QC réel ni l'écoute de Lorenzo.
- LAN, DAW, MIDI physique, OAuth Spotify personnel, quotas cloud et
  mesures Xiaomi/PC réels restent à valider sur appareils/services.

Exclusions respectées : aucune fonction paroles/LyricLab, pas
d'AcousticRoom, pas de ChallengeRoom, pas de Marketplace CrewOS.

## THE Brain v3 — routage local/cluster/cloud
THE Brain v3 choisit entre local intégré, modèle local CrewModel Runtime, CrewMesh PC+Android, cloud gratuit configuré et import manuel selon qualité, coût, latence, licence, confidentialité, batterie et thermique. Les données personnelles ne partent pas au cloud. Les effets en mode auto/assisté/manuel gardent leurs verrous : aucun routage ni agent ne peut écraser un paramètre verrouillé par Lorenzo. Voir `docs/REALISTIC_CLOUD_RUNTIME_CLUSTER.md` et `docs/COMPLETENESS_AUDIT.md`.

## Lot cerveau 2026-12-17 — délibération, mémoire épisodique, anticipation

Délibération multi-hypothèses + débat des rôles avant chaque production,
mémoire épisodique décision → verdict avec calibration Brier/ECE, profil
explicite corrigeable, anticipation idle bornée et harnais « QI musical »
honnête (avant/après mêmes graines, mutants, erreurs plantées) :
voir `docs/CERVEAU-QI-MUSICAL.md`. Aucun QI humain revendiqué.
