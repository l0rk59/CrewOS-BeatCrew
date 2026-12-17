# Intelligence intégrée légère et stockage Xiaomi 1 To

## Contrainte produit

Le PC de Lorenzo n'a pas à faire tourner une application Hugging Face,
Ollama, LM Studio ou un gros modèle en parallèle. L'intelligence locale
par défaut est donc **intégrée directement dans BeatCrew** et légère.

Le Xiaomi 15T Pro de Lorenzo a **1 To de stockage** : cette capacité sert
la mémoire et la connaissance, pas la puissance de calcul.

## Socle intégré par défaut

- Moteurs symboliques de composition, arrangement, harmonie, mélodie,
  batterie, basse, mix et master.
- Règles expertes des 12 agents, critique et vérificateur.
- Apprentissage personnel statistique : goût, feedback, complétions,
  refus, scores agents.
- Mémoire/RAG lexical léger sur goût, projets, samples, notes et missions.
- Embedding lexical minuscule par hashing, sans modèle ni téléchargement.
- Cache et distillation des réponses cloud gratuites utiles.
- Précalcul incrémental uniquement en idle, par tranches bornées.
- WebAssembly/WebGPU seulement optionnels, avec fallback CPU obligatoire.
- Runtime ONNX embarqué dans l'app (Transformers.js + WASM local
  ~27 Mo dans le bundle, ligne explicite du budget bundle), modèles
  opt-in téléchargés seulement sur activation explicite vers OPFS
  (`src/localai` : e5-small q8 135 Mo MIT en WASM, Qwen2.5 0.5B
  q4f16 490 Mo Apache-2.0 en WebGPU shader-f16), fallback
  lexical/règles obligatoire. Aucun poids livré dans l'APK.

Le cloud gratuit est un renfort ponctuel pour le raisonnement lourd non
sensible ou autorisé. Ses résultats utiles sont distillés dans le cache
local. Ollama, LM Studio, llama.cpp et Hugging Face sont des options
avancées désactivées par défaut, jamais requises.

## Budgets performance stricts

| Budget | Plafond par défaut |
|---|---:|
| CPU coopératif | 8 ms par tranche |
| RAM intelligence | 64 Mo |
| Poids de modèle livrés dans le bundle | 25 Mo max (actuel : 0) |
| Runtime ONNX WASM embarqué | ~27 Mo, ligne budget bundle |
| Modèles opt-in téléchargés (OPFS) | hors bundle, consentement explicite |
| Documents RAG indexés | 2 000 |
| Entrées de cache distillé | 512 |
| Précalcul | idle seulement |
| Batterie | suspension du précalcul sous 25 % non branché |

Ces budgets sont testés par `evaluateEmbeddedBudget`,
`planIncrementalPrecompute` et les tests Studio OS.

## Stockage par niveaux

Budgets par défaut pour le Xiaomi 1 To, configurables dans Studio OS :

| Niveau | Budget | Contenu | Synchro |
|---|---:|---|---|
| Chaud | 4 Go | Index RAG, goût, règles agents, cache distillé | Prioritaire PC ↔ Xiaomi |
| Tiède | 64 Go | Features audio, patterns, presets, références | Wi-Fi, lots reprenables |
| Froid | 384 Go | Samples/ressources libres, stems, snapshots, archives | Sélectif, à la demande |
| Réserve libre | 128 Go | Espace toujours préservé sur l'appareil | Jamais consommée par les quotas |

Total intelligence par défaut : 452 Go, avec réserve libre de 128 Go sur
un appareil de 1 024 Go. Les budgets sont normalisés pour ne jamais
dépasser capacité moins réserve.

## Mécanismes

- Déduplication exacte par hash SHA-256.
- Compression gzip seulement si elle réduit réellement la taille.
- Chiffrement AES-GCM des archives sensibles ; clé dans le coffre système
  (Keystore Android / safeStorage desktop), jamais dans CrewLink.
- Quotas par niveau et alertes dashboard.
- Nettoyage intelligent proposé, jamais destructif automatique :
  doublons, cache expiré, éléments froids les moins récemment utilisés
  quand un quota est dépassé. Projets, droits critiques et entrées
  protégées ne sont jamais proposés à la suppression.
- Indexation reprenable par lots, avec curseur et identifiants indexés.
- Synchro sélective PC ↔ Xiaomi : chaud d'abord, tiède en Wi-Fi, froid
  seulement sélectionné, en Wi-Fi et branché, réserve libre respectée.

## Honnêteté

Ce socle ne prétend pas battre un modèle cloud frontière en général.
L'objectif mesurable est d'être meilleur pour Lorenzo sur ses tâches
musicales personnelles : goût rap FR, signature, projets, samples,
outils déterministes, critique, mémoire et apprentissage.

Benchmarks à remplir sur les mêmes briefs : socle intégré, cloud gratuit
distillé, règles seules ; qualité, checks, latence, CPU/RAM et batterie.

## Validation restante

- Mesures réelles Xiaomi 15T Pro et PC : CPU, RAM, batterie, thermique.
- Espace libre réel Android et comportement des quotas.
- Synchro LAN PC ↔ Xiaomi sur réseau réel.
- OAuth Spotify personnel et quotas cloud gratuits réels.

## Renforcement intelligence musicale

Le socle ne se limite pas à TF-IDF/hash/Naive Bayes/statistiques :

- compréhension de brief riche en français : genre, mood, BPM, tonalité,
  énergie, densité, instruments, interdits, références-goût, structure,
  contraintes, confiance et ambiguïtés ;
- grammaires probabilistes seedées pour drums, basse/808, harmonie,
  mélodie motif/répétition/variation et arrangement ;
- évaluation de plusieurs graines et scoring goût, signature,
  originalité, QC proxy, forces, faiblesses et confiance ;
- apprentissage de préférences contextuel genre/mood/BPM/instruments ;
- planificateur 12 agents avec dépendances, vérifications, critique et
  budgets CPU/RAM/batterie ;
- distillation cloud gratuit en règles/exemples locaux, secrets et
  champs interdits rejetés ;
- benchmarks sur tâches Lorenzo : rap FR mélancolique, drill, trap
  cloud, boom-bap, beat prêt à placer ;
- transparence : ce que le système sait, ne sait pas, confiance et
  limites.

Honnêteté : ce n'est toujours pas un LLM généraliste. C'est un système
musical spécialisé, connecté au goût, aux projets, aux samples et aux
outils de BeatCrew. C'est là qu'il peut être plus utile qu'un modèle
généraliste externe ; pour le raisonnement ouvert, le cloud gratuit
reste un renfort ponctuel distillé localement.
