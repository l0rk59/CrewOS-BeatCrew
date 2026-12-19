# Téléchargements arrière-plan profond Android (lot dlfg)

Verdict terrain de Lorenzo, 2026-12-18 : sur Xiaomi, les
téléchargements automatiques « se coupent tout seuls » (VCSL à 2 %,
puis rebascule VCSL Lames à 0 %). Le lot dlfix a corrigé la file JS
(reprise automatique bornée, réveil premier plan/réseau, échecs dits,
progression conservée). Il manquait la pièce Android : sans service
de premier plan, le processus WebView en arrière-plan profond peut
être gelé ou tué par le système ou le gestionnaire de batterie du
constructeur, et le transfert JS s'arrête avec lui.

## Ce qui est livré

- `DownloadForegroundService.java` : service de premier plan natif,
  type `dataSync`, notification de progression (titre, étape réelle
  pcfix, pourcentage, file restante), actions Pause/Annuler, verrou
  d'éveil CPU partiel borné à 15 min et renouvelé par la progression,
  arrêt propre sur timeout système, balayage de l'app, pause,
  attente Wi-Fi et fin de file. Java framework seul : aucune
  dépendance nouvelle, aucun NDK, aucun changement de workflow CI.
- `DownloadForegroundPlugin.java` : pont Capacitor
  (`start`/`update`/`stop`/`getState`, alias de permission
  `notifications`, événements `action` et `state`), enregistré dans
  `MainActivity` comme SecureStore/AppLinks/NativeLlm.
- Manifest : service `exported=false` +
  `android:foregroundServiceType="dataSync"`, permissions
  `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `WAKE_LOCK`
  (normales) et `POST_NOTIFICATIONS` (runtime Android 13+).
- `src/packs/foreground.ts` : contrôleur JS à baux. La file
  automatique tient le service en phases `running`/`retrying` et le
  relâche en pause/attente Wi-Fi/fin/échec ; un téléchargement manuel
  de pack tient un bail séparé, sans actions Pause/Annuler. Progression
  de notification coalescée à 2 s avec trailing, permission
  notification demandée une fois par session au premier vrai
  téléchargement, cooldown anti-martèlement après échec, réconciliation
  de la vérité native au retour au premier plan.
- État honnête affiché dans la bannière et le panneau Packs
  (`state.foreground`) : service actif, actif sans notification
  (refus), optimisation batterie active, ou indisponible avec raison
  (ancien APK, refus système, plafond dataSync, app balayée).

## Ce que le service fait — et ne fait pas

Le transfert reste fait par le JavaScript de la WebView
(fetch → OPFS, reprise par fichier). Le service ne télécharge aucun
octet ; il élève l'importance du processus, tient le CPU éveillé et
affiche la notification obligatoire. C'est le mécanisme Android prévu
pour ce travail : le type `dataSync` couvre explicitement
« data upload or download » et le traitement local de fichiers.

Limites assumées, à valider sur le Xiaomi de Lorenzo :

1. Chromium peut étrangler les minuteurs d'une page masquée ; le
   service protège le processus, il ne force pas la WebView à
   exécuter du JS à pleine vitesse écran éteint.
2. Un gestionnaire de batterie constructeur (MIUI/HyperOS) peut
   encore tuer le processus. L'app le rapporte
   (`ignoringBatteryOptimizations`) mais ne demande pas l'exemption
   en douce : c'est un réglage système, choix de Lorenzo.
3. Android 15+ plafonne `dataSync` à 6 h par 24 h pour les apps
   targetSdk ≥ 35 (la nôtre : 37). `onTimeout` arrête alors
   proprement, l'étiquette le dit, la reprise dlfix repart au retour
   au premier plan/réseau, progression conservée.
4. App balayée des récentes = service arrêté volontairement : la
   file JS est détruite, garder le service mentirait. Reprise à la
   réouverture depuis le cache OPFS. Même logique en pause et en
   attente Wi-Fi : pas de budget dataSync brûlé pour rien.
5. Démarrage uniquement app au premier plan (quand la file démarre) :
   Android 12+ refuse un démarrage de FGS depuis l'arrière-plan hors
   exemptions. Un refus n'est jamais un crash : étiquette dégradée,
   téléchargement continué app ouverte, retentative au premier plan.
6. Notifications refusées : le service tourne, mais sa notification
   n'apparaît que dans le gestionnaire des tâches Android ; la
   progression reste visible dans l'app, et l'étiquette le dit.

Alternative écartée pour l'instant : les jobs UIDT
(user-initiated data transfer, Android 14+) sont pensés pour les
transferts longs **initiés par l'utilisateur** ; nos téléchargements
sont automatiques à l'ouverture. Ils deviendraient pertinents pour un
« télécharger maintenant » manuel de plusieurs heures, avec un
transfert natif — chantier séparé, pas un prérequis ici.

## Sources officielles consultées (2026-12-18)

- Types de FGS et permission par type (Android 14+) :
  https://developer.android.com/about/versions/14/changes/fgs-types-required
- Restrictions de démarrage depuis l'arrière-plan (Android 12+) :
  https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start
- Timeout dataSync 6 h / 24 h (Android 15+, targetSdk 35+) :
  https://developer.android.com/about/versions/15/behavior-changes-15
- Permission runtime POST_NOTIFICATIONS (Android 13+) :
  https://developer.android.com/develop/ui/compose/notifications/notification-permission
- WakeLock (timeout, référence comptée) :
  https://developer.android.com/reference/kotlin/android/os/PowerManager.WakeLock
- Jobs UIDT (alternative écartée ci-dessus) :
  https://developer.android.com/develop/background-work/background-tasks/uidt
- Plugin Capacitor Android (annotation, alias de permissions,
  check/requestPermissions, événements) :
  https://capacitorjs.com/docs/plugins/android

## Validation restante (honnête)

- **CI** : aucun workflow modifié, aucun NDK requis ; le build
  Android existant doit compiler le Java framework seul. Non prouvé
  localement (pas de JDK dans l'environnement de l'agent) : à
  confirmer par le premier run CI / `assembleDebug`.
- **Xiaomi de Lorenzo** : installer l'APK, ouvrir l'app (dialogue
  notifications au premier téléchargement), vérifier la notification
  de progression, éteindre l'écran / passer en arrière-plan profond
  pendant un gros pack (VCSL), revenir après 15–30 min : la
  progression doit avoir avancé sans rebascule à 0 % ; tester Pause
  et Annuler depuis la notification ; balayer l'app et rouvrir
  (reprise depuis le cache) ; noter l'étiquette d'état affichée
  (service actif / optimisation batterie / indisponible + raison).
- Tant que ce test terrain n'est pas fait, ne pas déclarer
  l'arrière-plan profond « au niveau » : le mécanisme est en place,
  la preuve est sur l'appareil.

## Lot inf15 (2026-12-19) : durcissement, pas de nouvelle fonction

Cap « excellent réaliste » : on fiabilise ce qui existe, on ne
rajoute pas de surface.

- **Erreurs en français** : l'étiquette d'état ne montre plus
  l'exception Java brute (« ForegroundServiceStartNotAllowedException :
  ... »). `foregroundErrorFr` (pur, testé) traduit refus
  d'arrière-plan, permission manquante, ancien APK, plafond dataSync ;
  le brut reste dans l'état natif de diagnostic (`getState().lastError`).
- **Retentative automatique** : service tué ou démarrage refusé alors
  que la file tourne et que l'app reste ouverte = redémarrage programmé
  à l'expiration du cooldown (60 s), annulé si le bail tombe
  (pause/fin) ; avant, il fallait un retour au premier plan ou un tap
  Reprendre. Ancien APK : pas de retentative, mise à jour requise.
  Depuis l'arrière-plan profond, Android peut refuser le redémarrage :
  l'étiquette le dit, on réessaie au cooldown suivant, sans marteler.
- **Progression monotone** : même élément, même total, la notification
  ne recule jamais — clamp côté JS (contrôleur) et côté natif
  (`DownloadProgressLogic.clampReceived`), en défense contre la
  « rebascule à 0 % » du verdict terrain. Nouvel élément = vraie valeur.
- **États distincts** : téléchargement (barre + %), décompression —
  copie des fichiers (barre indéterminée + fichier x/y, fini le
  « Installation » vague et le 100 % figé), installation/indexation/
  vérification/calibration (indéterminée + étape). Même règle pour le
  téléchargement manuel de pack ; le modèle manuel dit
  « Téléchargement · x % · fichier ».
- **Watchdog anti-gel natif** : si aucune progression (octets, détail
  d'étape, titre) ne parvient au service pendant 10 min alors qu'il
  vit, la notification dit « Sans progression depuis X min — rouvre
  l'app, reprise automatique, progression conservée » et l'état
  (`stalled`, `lastProgressAtMs`) remonte au JS, qui l'affiche dans la
  bannière. Avant, une notification figée à 2 % prétendait que ça
  avançait. Le watchdog ne tue rien : reprise dlfix/reconcile
  maîtresse. En pause demandée, l'immobilité est voulue : pas d'alerte.
- **Pause notification non annulable** : après Pause/Annuler depuis la
  notification, un update JS tardif ne réveille plus le verrou CPU et
  les actions disparaissent de la notification ; seul un redémarrage
  explicite du JS (reprise) relance tout.
- **Logique pure testable** : `DownloadProgressLogic.java` (pourcentage,
  monotonie, gel, texte FR) sans aucune dépendance Android, tests JVM
  `DownloadProgressLogicTest` (JUnit déjà déclaré dans
  `android/app/build.gradle`, aucune dépendance nouvelle).

### CI : ce qui est déjà couvert, et l'étape optionnelle

Le workflow existant (`.github/workflows/unified.yml`, job `android`)
compile déjà tout le Java du service : `npm run android:apk:debug`
puis `npm run android:aab:release` (release minifiée comprise).
**Aucun changement de workflow n'est requis pour livrer ce lot** :
pousser, lancer **Actions → CrewOS BeatCrew Unified → Run workflow**,
installer l'APK debug de l'artefact.

Seule chose que la CI ne fait pas : lancer les tests unitaires JVM
Java. Étape optionnelle, à ajouter par Lorenzo (ou un canal autorisé
à éditer les workflows — le connecteur des agents ne peut pas les
pousser, 403) dans le job `android`, après `npm ci` et avant
`npm run android:apk:debug` :

```yaml
      - run: node scripts/android-gradle.mjs :app:testDebugUnitTest
```

Sans cette étape, les tests Java existent mais ne tournent qu'en
local (`cd android && ./gradlew :app:testDebugUnitTest`, JDK 21 +
SDK Android requis). La logique qu'ils couvrent est aussi prouvée
côté JS par `src/packs/foreground.test.ts` (contrat natif inclus),
qui tourne dans le job `quality` existant.

### Honnêteté inf15

- Compilation Java **non prouvée localement** (pas de JDK/SDK dans
  l'environnement de l'agent) : le code n'utilise que le framework
  Android déjà employé par le lot dlfg (aucune API nouvelle, aucune
  dépendance), mais seul le premier run CI / `assembleDebug` le
  prouvera. Idem pour `testDebugUnitTest`.
- Watchdog, pause notification et retentative sont prouvés par tests
  unitaires JS + logique Java pure ; leur comportement réel écran
  éteint sur le Xiaomi de Lorenzo (HyperOS, gestionnaire de batterie)
  reste à valider sur l'appareil, comme tout le lot dlfg.

## Lot inf16 (2026-12-19) : fiabilité du service existant, zéro nouvelle surface

Audit du service dlfg/inf15 à la recherche de ce qui peut encore
mentir ou fuiter sur l'appareil. Cinq failles réelles corrigées,
toutes prouvées par tests JS (`src/packs/foreground.test.ts`,
36 tests) et logique Java pure (test JVM ajouté) :

- **Service orphelin** : WebView rechargée, le service natif survit
  sans bail JS. Avant, `reconcile` sans bail ne faisait rien et
  l'arrêt JS n'appelait pas le natif si le contrôleur ne s'était
  pas démarré lui-même : notification figée, verrou CPU renouvelé,
  budget dataSync (6 h / 24 h) brûlé pour rien. Maintenant le
  premier passage sans bail arrête l'orphelin, une seule fois
  (arrêt confirmé mémorisé, pas de martèlement du pont à chaque
  émission d'état).
- **Course au démarrage** : `accepted` signifie seulement demande
  partie. Si la promotion échouait et que son événement arrivait
  avant la résolution du `start`, l'étiquette « actif » écrasait
  l'échec. Le plugin efface l'ancienne erreur avant de dispatcher
  (un `start-failed` dans le résultat est donc frais) et le JS le
  traite comme un refus : étiquette FR + retentative au cooldown.
  En plus, une confirmation unique ~3 s après chaque démarrage
  accepté relit l'état natif : mort silencieuse ou événement perdu
  = étiquette honnête + retentative, jamais un « actif » faux.
  Un seul `getState` borné par démarrage, aucun polling.
- **Action Pause/Annuler perdue** : tapée pendant un rechargement
  de la WebView, l'événement Capacitor n'a aucun écouteur et
  disparaît ; le natif gardait `pauseRequested` sans dire laquelle.
  Le service expose maintenant `pauseAction` (`pause`/`cancel`),
  le JS livre l'action perdue une seule fois à la file au
  `reconcile`/à la confirmation/au premier bail, au lieu de
  repartir « actif » par-dessus une pause demandée.
- **Texte monotone** : les octets étaient clampés mais le détail
  pouvait encore dire « 0 % » sous une barre à 2 %. Le texte suit
  la barre côté JS (`effectivePayload`) et côté natif
  (`DownloadProgressLogic.reconcilePercentText`, défense en
  profondeur) ; normalisé à l'identique, l'update est dédupliqué.
- **Manuel : étapes vraiment distinctes partout** : le panneau
  Packs composait « décompression · 100 % » (pourcentage d'octets
  pendant décompression/installation). Règle unique désormais
  (`manualPackForegroundPatch`, testée) : pourcentage seulement en
  téléchargement ; décompression/installation/indexation/
  vérification/calibration disent leur étape + fichier x/y, barre
  indéterminée. L'import universel manuel et la recalibration,
  longs et jusqu'ici sans bail, tiennent maintenant le service
  comme le téléchargement manuel de pack et de modèle.
- **Erreurs FR élargies** : refus arrière-plan `uid`, service
  absent (ancien APK), `RemoteServiceException` (démarrage tardif)
  traduits ; jamais d'exception Java brute dans l'étiquette.

### CI : l'unique action de Lorenzo, et ce qui n'en est pas une

**Aucun changement de workflow, aucun NDK pour ce lot.** Le job
`android` existant de `.github/workflows/unified.yml` compile déjà
tout le Java du service (`npm run android:apk:debug` puis
`npm run android:aab:release`, JDK 21 déjà installé par le job).

L'unique action, après le push sur `main` :

1. GitHub → dépôt `l0rk59/CrewOS-BeatCrew` → onglet **Actions** ;
2. workflow **CrewOS BeatCrew Unified** → **Run workflow** →
   branche `main` → **Run workflow** ;
3. quand le run est vert, télécharger l'artefact
   `crewos-beatcrew-android-unsigned`, installer l'APK debug sur
   le Xiaomi, ouvrir l'app et laisser un gros pack télécharger
   écran éteint (protocole de validation ci-dessus).

Optionnel, séparé, pas requis pour livrer : faire aussi tourner
les tests unitaires JVM Java en CI. Une seule ligne à ajouter par
Lorenzo (les agents ne peuvent pas pousser de workflow, 403) dans
le job `android`, après `- run: npm ci` et avant
`- run: npm run android:apk:debug` :

```yaml
      - run: node scripts/android-gradle.mjs :app:testDebugUnitTest
```

Le NDK ne concerne **pas** les téléchargements : il ne servirait
qu'au palier GGUF natif (`-PbeatcrewNativeLlm=true`, voir
`docs/MODELES-LOCAUX.md`), décision séparée, non préparée comme
action ici pour ne pas mélanger deux chantiers dans un seul geste.

### Honnêteté inf16

- Réel et prouvé ici : logique JS complète (baux, orphelin,
  confirmation, action perdue, monotonie texte, étapes manuelles,
  erreurs FR) par 36 tests vitest ; reprise sans perte de
  progression et file par les tests dlfix existants (53 tests
  ciblés verts au total) ; typecheck propre.
- Préparé, non prouvé ici : compilation Java (aucun JDK/SDK dans
  l'environnement de l'agent — `java: command not found`), tests
  JVM `DownloadProgressLogicTest` (dont le nouveau
  `reconcilePercentText`), comportement HyperOS/Xiaomi écran
  éteint, notification réelle, plafond dataSync. Le code Java
  n'ajoute aucune API Android nouvelle (champ statique, regex,
  effacement d'état) et aucune dépendance.
- Tant que le run CI et le test Xiaomi ci-dessus ne sont pas
  faits, l'arrière-plan profond n'est pas déclaré « au niveau ».
