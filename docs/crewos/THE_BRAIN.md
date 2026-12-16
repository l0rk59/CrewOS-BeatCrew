# THE Brain CrewOS — cerveau complet intégré

## Réponse honnête

L'intelligence locale v1 était utile mais modeste : TF-IDF, hash embeddings 64d, Naive Bayes, statistiques de goût et conseils symboliques assez templatisés.

THE Brain v2 est nettement plus capable **dans le domaine musical de Lorenzo** : compréhension de brief, génération probabiliste scorée, préférences contextuelles, RAG graphe/synonymes, planificateur valeur/coût/risque, critique, distillation structurée, effets auto/manuels et benchmarks exécutés.

Ce n'est toujours pas un LLM généraliste, pas une conscience, pas un modèle audio génératif et pas une oreille humaine. Le cloud gratuit reste un renfort ponctuel pour raisonnement lourd non sensible.

## Contraintes Lorenzo

- Aucun modèle externe requis : pas d'application Hugging Face, Ollama ou LM Studio en parallèle.
- PC faible respecté : calcul symbolique/statistique borné, candidats limités, budgets CPU/RAM/batterie.
- Xiaomi 15T Pro 1 To exploité comme mémoire/connaissance par niveaux, pas comme puissance de calcul magique.
- Exclusions : paroles/LyricLab, AcousticRoom, ChallengeRoom, Marketplace.

## Les 10 couches

### 1. Perception
Texte/brief, transcription voix fournie par la plateforme si activée, features audio approximatives, notes MIDI, projets, goût Spotify en métadonnées autorisées, ressources/licences, heure, batterie, thermique, réseau.

### 2. Mémoires
- Épisodique : activité, missions, décisions.
- Sémantique/graphe : documents workspace, relations, synonymes FR musique, TF-IDF, hash embeddings 64d, features audio/patterns.
- Procédurale : workflows, automations, missions, patterns rejouables.
- Goût/signature : préférences contextuelles, incertitude, preuves.
- Agents : tâches, missions, battles.
- Erreurs/succès : feedback, corrections.
- Consolidation, provenance, oubli contrôlé avec approbation et snapshot; aucune suppression autonome.

### 3. Modèle du monde studio
Projets, samples, droits, clients/carrière, releases, objectifs, contraintes, risques, état modules, stockage 1 To.

### 4. Raisonnement
Parsing genres/sous-genres, mood, énergie, BPM/tonalité, instruments, négations, références artistes en traits abstraits sans copie, objectifs release/store/sync/live/promo. Inférence de contraintes, planification hiérarchique, valeur/coût/risque, simulation de conséquences, incertitude et ambiguïtés.

### 5. Créativité
Grammaires/probabilités déterministes : progressions, voicings MIDI, mélodies, basses/808, drums/grooves, arrangements/transitions, mutations et croisements contrôlés. Scoring cohérence, nouveauté, goût, signature, originalité locale.

### 6. Critique
QC proxy, originalité locale, droits/licences, cohérence, goût, faisabilité, effets, débat agents et vérificateur à seuils explicites. Pas de jugement juridique, pas de LUFS certifié, pas d'écoute subjective.

### 7. Apprentissage
Préférences contextuelles genre/mood/tempo, votes VersionBattle, feedback, corrections tags/BPM/tonalité/effets, distillation cloud gratuit en règles/exemples/contraintes récupérables, curriculum autonome, évaluation agents, question A/B à forte information.

### 8. Action
Outils cross-app permissionnés via AgentOS/Autonomous Studio, missions bornées, automation, snapshot/rollback, cooldown, kill switch, reprise. Publier, vendre, dépenser, contacter, supprimer, partager sensible ou télécharger licence ambiguë exigent toujours l'approbation de Lorenzo.

### 9. Langage
Dialogue FR par composition de templates + récupération mémoire : compréhension, direction, pourquoi, sources, confiance, limites, question active. Cloud gratuit seulement si raisonnement lourd non sensible ou ambiguïté forte.

### 10. Méta-cognition
Auto-évaluation, détection des limites, choix local/cloud, budgets CPU/RAM/batterie/stockage, benchmarks intégrés exécutés, boucle d'amélioration par échecs et distillation.

## Effets auto + manuel

Reverb, delay, chorus, saturation, compression, EQ, filtre et largeur stéréo sont proposés automatiquement par intention selon genre/mood/énergie/BPM/objectif.

Modes par effet/piste/projet : **Auto**, **Assisté**, **Manuel**. Tout paramètre manuel verrouillé est prioritaire et ne doit jamais être écrasé par les agents. UI ModelLab/THE Brain : sliders reverb/delay/saturation/largeur, verrous, A/B auto vs manuel, sauvegarde preset MixCheck/PatchVault/Signature, apprentissage depuis corrections, payload CrewLink `effect-plan` vers BeatCrew.

## Budgets

- RAM cible moteur intégré : 150 Mo.
- Tâche interactive : 50 ms visées.
- Tâche arrière-plan : 250 ms visées.
- Candidats génération : 32 max.
- Embeddings : 64 dimensions.
- Cache distillé : 500 réponses.
- Batterie <20% sans charge ou thermique chaud : éco strict/report.
- Stockage : chaud 20 Go, tiède 180 Go, froid 650 Go, garde libre 100 Go, marge 50 Go sur 1 To.

## Benchmarks

`runIntegratedBenchmarks()` exécute réellement : brief rap FR, génération drill, génération cloud, choix kit/accords/basse, recherche sample, droits, mission autonome, effets auto/manuel, distillation. Métriques : qualité proxy par assertions/scores, latence mesurée, RAM estimée, batterie estimée, échecs explicites.

Ces benchmarks prouvent le comportement du code sur tâches Lorenzo; ils ne prouvent pas une supériorité générale sur les IA en ligne ni la qualité subjective finale.

## Limites restantes

- Validation Xiaomi/PC/DAW/MIDI/LAN/arrière-plan Android.
- OAuth Spotify personnel et redirect URIs à tester.
- Benchmarks à compléter avec les vrais projets, samples et votes de Lorenzo.
- Qualité sonore et effets à valider en A/B aveugle à l'oreille.
- Collaboration temps réel : protocole/client, pas service déployé.
- BeatCrew doit appliquer les payloads CrewLink côté séquenceur/mixer/effets natifs.

## THE Brain v3 — organes
Audio réaliste hybride, CrewModel Runtime, CrewMesh Cluster et cloud musique
licencié comme organes orchestrés (routage licence/confidentialité/coût/
latence, apprentissage A/B réalisme, mémoire modèles/quotas).
Voir REALISTIC_AUDIO.md, CLOUD_MUSIC_MODELS.md, CREW_MODEL_RUNTIME.md,
CREW_MESH_CLUSTER.md et COMPLETENESS_AUDIT.md.
