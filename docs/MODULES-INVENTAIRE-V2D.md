# Inventaire honnête des modules — vague 2, lot D

État au départ du lot (HEAD `6885ff6`), source unique d'étiquettes :
`src/crewos/core/modules.ts` (`reality` : réel / partiel / aperçu).
59 modules : **13 réels, 32 partiels, 14 aperçus**. Une étiquette ne
monte que si un moteur réel est branché sur le projet/les données,
testé, et utilisable depuis l'écran du module. Sinon elle reste.

## Aperçus au départ (14) et verdict du lot D

| Module | État réel au départ | Lot D |
|---|---|---|
| groovedna | grille 16 pas générique partagée, swing « estimé » | **moteur** : analyse pocket + vraisemblance priors Groove MIDI du projet, application du pocket des batteurs au pattern |
| midiforge | même grille générique, export MIDI de la grille | **moteur** : import .mid réel dans le pattern (rôles assignés), génération de patterns par les agents, export MIDI du pattern |
| transitionlab | bruits WebAudio joués à la volée, fiche | **moteur** : transitions écrites dans le projet (riser/impact/downlifter/reverse + automation filtre) aux frontières de sections |
| patchvault | patch aléatoire auditionné, non appliqué | **moteur** : appliquer un preset réel à une piste, capturer le patch actuel d'une piste, le réappliquer |
| smartsearch | recherche universelle réelle déjà branchée (étiquette en retard) | **moteur prouvé + étendu** : index classé workspace + projet (pistes/patterns), doublons ; étiquette corrigée sur preuve |
| genreatlas | fiche depuis le goût appris | **moteur** : atlas calculé des 15 genres réels (BPM/swing/kit/feel/corpus) + appliquer une direction de genre au projet |
| coverforge | canvas générique 9:16, titre de release | **moteur** : pochette carrée déterministe dérivée du projet (densités réelles, genre, titre), export PNG |
| vinyllab | démo pad + bruit, preset fiche | **moteur partiel** : DSP vinyle hors-ligne réel (crackle, wow, bande passante, saturation, mono grave) sur le rendu, export WAV ; approximation étiquetée |
| listeningworlds | filtre sur un oscillateur de démo | **moteur partiel** : rendu réel du projet filtré par monde d'écoute + mesures avant/après, export WAV ; approximation d'appareil étiquetée |
| aibandmates | contre-chant réel déjà branché (étiquette en retard) | étiquette **partiel** (réponse réelle, pas de jam temps réel) |
| livepad | grille partagée, pads = démos | reste **aperçu** : les pads jouables + enregistrement vivent dans le Studio ; pas de doublon |
| jamroom | réponse mélodique de démo + idée | reste **aperçu** : pas d'improvisation temps réel branchée ici (le contre-chant réel est dans aibandmates/Créer) |
| promocliplab | canvas + capture WebM 3 s | reste **aperçu** : pas de timeline promo branchée sur le morceau |
| visuallab | canvas depuis les sections réelles, PNG | reste **aperçu** : image fixe réelle mais aucun rendu vidéo/visualiseur temps réel exporté |

## Partiels au départ (32) — pourquoi ils le restent sauf mention

Bornés par le matériel, un compte, un transport ou un service externe,
pas par du code manquant local : stemvault (séparation par modèle non
embarquée), collabroom/realtimecollab (relais), beatstore/synclicensing
(paiement/placement), pluginvault (plugins externes non hébergés, choix
produit), lansync/nativehub/xiaomicontrol/controllerlab/midicontrol
(appareils réels), dawbridge (VST3/CLAP spécification), audiomodels/
modellab/agentos (modèles opt-in), tastebridge (OAuth personnel),
livemode (scène), sdk (modules tiers non exécutés, sécurité),
opencrew (aucun envoi automatique), distributedrender (cluster si
appairé), legacyvault (chiffrement via BackupMesh), careeros/
audiencelab (compteurs/imports réels, aucune audience inventée),
signaturelab/originalityguard (calculs locaux réels, pas un avis
juridique ni un profil figé), referencedna (structure déclarée, jamais
copiée), versionbattle (A/B sur aperçus), automationstudio (exécution
bornée locale), voiceassistant (Web Speech si disponible),
metadataforge (métadonnées de release), repairlab (normalisation/gate
réels, pas de restauration pro), texturelab (patchs auditionnés).

**texturelab** passe en moteur dans ce lot : génération d'une texture
(pad/drone/grain) écrite en notes réelles dans le pattern avec patch
appliqué à la piste. Les autres partiels ne sont pas « finis » par
décret : leur borne est nommée dans `realityNote`.

## Corpus libre (lot D, point 8)

- Groove MIDI Dataset (Magenta, CC BY 4.0) : déjà entraîné en
  statistiques (`src/agents/trained/grooves.json`, attribution dans les
  crédits). Ce lot branche les **priors de placement** `p[16]` par
  rôle/famille, jusque-là inutilisés en génération : choix des ghost
  notes, variations de mesure pondérées, sélection des prises.
  Genres programmés (trap/drill/rage/jersey/phonk/afrotrap/amapiano)
  et univers monde (maqâm/raga/flamenco…) : priors à 0, inchangés.
- Index corpus + quarantaine : `src/integration/groove-corpus.ts`
  (provenance/licence/attribution obligatoires, import .mid indexé
  seulement après verdict de quarantaine positif).
- YouTube : rien n'est téléchargé ni entraîné dessus. Seule une vidéo
  CC BY vérifiée au cas par cas, récupérée par voie officielle, peut
  passer la quarantaine — sinon refus dit. Aucun audio protégé.
- Mesure avant/après : harnais `scripts/eval/harness.ts` (121 briefs),
  deltas appariés `--baseline`, rapport dans
  `docs/CORPUS-GROOVE-V2D.md`.
