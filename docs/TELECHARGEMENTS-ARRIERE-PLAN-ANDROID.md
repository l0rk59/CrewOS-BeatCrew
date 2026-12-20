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

## Lot inf17 (2026-12-19) : audit adversaire pause/annuler/reprise/orphelin

Audit du chemin réel (notification ↔ file ↔ service) à la recherche
de ce qui peut encore mentir, fuiter ou perdre un geste. Failles
prouvées par tests rouges avant correction (11 tests JS neufs,
2 tests JVM neufs), corrigées sans nouvelle surface :

- **Pause pendant décompression/installation** : ces étapes ne
  consultent pas la pause, elles vont au bout — mais le bail tombait
  et le service s'arrêtait, donc l'installation avançait écran
  éteint sans protection pendant que l'UI disait « en pause ».
  Maintenant le service reste pendant la fin d'étape, notification
  « Pause demandée — fin de l'étape en cours · Décompression… »,
  bannière « En pause après l'étape en cours ». Pause pendant le
  transfert : service arrêté comme avant (budget dataSync).
- **Pause pendant l'attente Wi-Fi** : la boucle réseau écrasait
  « paused » puis le téléchargement partait au retour du réseau
  malgré la pause, sans service. Boucle pause+réseau
  (`waitPauseThenNetwork`, testée) ; la reprise après pause redit
  l'attente réelle (Wi-Fi/backoff) au lieu d'un « running »
  mensonger qui rallumait le service en attente réseau.
- **Manuel restant après Pause/Annuler notification** : un simple
  update laissait `pauseRequested` natif (verrou CPU libéré,
  actions masquées) pendant tout le téléchargement manuel restant.
  START frais pour lever la pause quand un bail protégé reste
  (manuel, fin d'étape, reprise rapide), gardé par un epoch de tap
  (`pauseRequestedAtMs`) pour ne jamais voler une pause non encore
  appliquée par la file ni redélivrer le même tap.
- **Pause perdue au timeout/balayage** : `onTimeout`/`onDestroy`
  effaçaient l'action en attente avant traitement JS. Elle est
  conservée jusqu'au START de reprise ou au stop explicite du
  plugin, et livrée même service déjà mort au prochain bail.
- **Service orphelin, courses démarrage/arrêt** : arrêt pendant le
  `getState`/dialogue permission ou pendant le dispatch du start
  ne crée plus de service que personne n'arrête ; progression reçue
  pendant le démarrage envoyée à la fin du start ; stop JS pendant
  un démarrage dispatché (`startPending`) laisse `startForeground`
  se faire puis arrête proprement (pas d'exception système) ;
  un update tardif après mort du service ne ressuscite plus un
  foreground service orphelin (seul un START explicite promeut) ;
  un update en vol après Pause n'écrase plus le détail ni ne
  réveille le CPU.
- **Cooldown hérité** : pause→reprise (ou deux manuels) dans la
  minute suivant un démarrage réussi attendait le minuteur sans
  service. Le cooldown ne vaut plus qu'après échec/mort.
- **Progression/étapes honnêtes** : total estimé plafonné à 99 %
  dans la notification comme dans la bannière (fini le « 100 %
  (total estimé) ») ; liste officielle GitHub = étape
  « Préparation », plus « Installation — indexation » avant le
  premier octet ; octets bruts (`rawReceived`) transmis au watchdog
  natif pour qu'une reprise sous le plancher monotone ne paraisse
  pas gelée ; watchdog/wake-lock non repoussés par les updates
  répétés ; notification throttlée livrée en trailing au lieu
  d'être perdue (flush avant arrière-plan) ; deux jobs manuels de
  même id ne se coupent plus le service.

### CI / action Lorenzo : inchangées

Aucun fichier workflow touché, aucun NDK. Après push sur `main` :
**Actions → CrewOS BeatCrew Unified → Run workflow** (branche
`main`), artefact `crewos-beatcrew-android-unsigned`, APK debug sur
le Xiaomi, gros pack écran éteint. À tester en plus sur l'appareil :
Pause pendant une décompression (notification « fin de l'étape »),
Pause puis reprise immédiate, Pause notification pendant un
téléchargement manuel simultané. L'étape JVM optionnelle
(`testDebugUnitTest`, voir lot inf15) reste optionnelle et séparée.

### Honnêteté inf17

- Prouvé ici : 47 tests `foreground.test.ts` + 8
  `dlfix-queue.test.ts` (dont pause/réseau), 94 tests ciblés
  packs/auto verts, typecheck et eslint propres. Logique Java pure
  étendue (`isProgressChange`, `notifyDelayMs`) avec tests JVM
  écrits mais **non lancés** (aucun JDK/SDK dans l'environnement de
  l'agent, `java: command not found`).
- Non prouvé : compilation Java du service/plugin modifiés (aucune
  API Android nouvelle : champs statiques, handlers, extras),
  comportement HyperOS/Xiaomi écran éteint, notification réelle,
  plafond dataSync. Tant que le run CI et le test Xiaomi ne sont
  pas faits, l'arrière-plan profond n'est pas déclaré « au niveau ».

## Lot inf18 (2026-12-19) : audit adversaire suite inf17

Failles prouvées par tests rouges avant correction (16 tests JS
neufs, 1 assertion JVM neuve), corrigées sans nouvelle surface :

- **Wi-Fi perdu en plein transfert** : le verdict réseau n'était
  vérifié qu'au départ de l'élément — bascule Wi-Fi → données
  mobiles en plein pack = la suite partait en mobile sans feu
  vert. Chaque chunk/fichier repasse maintenant par
  `waitPauseAndNetworkDuringTransfer` (chemin rapide si tout va
  bien) ; attente partagée entre workers, écouteurs retirés,
  garde anti-pendaison en pause pendant l'attente, feu vert
  mobile consommé au retour naturel du Wi-Fi. Limite honnête :
  la détection se fait au chunk suivant, les octets déjà en vol
  dans la pile réseau ne sont pas rattrapables.
- **Reprise Wi-Fi écran éteint** : le service s'arrêtait en
  attente Wi-Fi, mais Android 12+ refuse de redémarrer un FGS
  depuis l'arrière-plan au retour du réseau. Le service reste
  donc en attente (mode natif `waitingNetwork` : verrou CPU
  relâché, watchdog en pause, notification « en attente » avec
  Pause/Annuler) ; la reprise n'a qu'à réveiller le verrou par
  un update. Le budget dataSync 6 h / 24 h reste le plafond,
  dit par `onTimeout`. Si la WebView gelée ne reçoit pas
  l'événement réseau, la reprise attend le réveil/ouverture —
  dit, pas promis.
- **Manuel masqué par une attente auto** : auto en attente
  Wi-Fi/backoff + manuel qui avance = la notification figée sur
  l'attente déclenchait un watchdog mensonger. Le manuel prime
  pendant l'attente ; l'auto actif prime comme avant. Le compte
  à rebours de reprise (« dans ~300 s ») ne va plus dans la
  notification figée.
- **Pause périmée bloquante** : un tap Pause traité après
  l'arrêt JS (ou orphelin d'un rechargement, sans file auto)
  bloquait le téléchargement suivant sans service ni étiquette.
  Il est maintenant appliqué/écarté proprement, reprise
  immédiate sans cooldown hérité, blocage éventuel dit en
  français avec retentative bornée, gestionnaire posé tard
  relit la vérité native.
- **Orphelins** : auto désactivé au boot n'installait pas les
  écouteurs, un service survivant n'était jamais arrêté ;
  décocher l'auto en cours ne changeait rien avant réouverture
  (effet immédiat maintenant, dans les deux sens) ; Reprendre
  tapé pendant la fin d'une annulation était perdu (rejoué
  après) ; pause/reprise après annulation ne mentent plus.
- **Progression monotone par élément** : un seul titre mémorisé
  réautorisait la rebascule quand un autre élément s'affichait
  entre-temps ; total estimé → exact plus petit sautait à
  100 %. Plancher en pourcentage par titre (borné, 32 titres),
  jamais au-dessus du total. Total estimé/exact dit partout :
  préparation GitHub = estimé, arbre/Content-Length = exact,
  manuel plafonné à 99 % (total estimé) comme la file auto.
- **Courses** : confirmation d'un ancien démarrage déclarant
  mort le nouveau (génération JS), événement de mort natif
  périmé livré après redémarrage (époque `startEpoch`), update
  perdu dédupliqué à vie, étiquette gelée après résolution du
  gel, écouteur plugin ancien effaçant celui du nouveau
  (Pause écran éteint perdue), canal de notification coupé
  dit dans l'étiquette.
- **Panneau Packs** : glisser-déposer pendant un job manuel
  lançait un second job (Annuler du premier mort, progression
  détournée par la ref partagée). Garde de concurrence réelle,
  report propre à chaque job, Pause possible en attente Wi-Fi.

### CI / action Lorenzo : inchangées

Aucun fichier workflow touché, aucun NDK, aucune permission
nouvelle. Après push sur `main` : **Actions → CrewOS BeatCrew
Unified → Run workflow** (branche `main`), artefact
`crewos-beatcrew-android-unsigned`, APK debug sur le Xiaomi.
À tester en plus sur l'appareil : couper le Wi-Fi en plein gros
pack écran éteint (notification « en attente », pas de départ
en données mobiles), rallumer le Wi-Fi écran toujours éteint
(reprise sans ouvrir l'app si la WebView reçoit l'événement),
Pause depuis la notification en attente Wi-Fi, décocher
l'auto en cours de téléchargement. L'étape JVM optionnelle
(`testDebugUnitTest`, voir lot inf15) reste optionnelle.

### Honnêteté inf18

- Prouvé ici : 62 tests `foreground.test.ts` + 10
  `dlfix-queue.test.ts`, 127 tests src/packs verts,
  typecheck et eslint propres. Logique Java pure étendue
  (`isStalled` attente Wi-Fi) avec test JVM écrit mais **non
  lancé** (aucun JDK/SDK dans l'environnement de l'agent,
  `java: command not found`).
- Non prouvé : compilation Java du service/plugin modifiés
  (aucune API Android nouvelle : extras, champs statiques,
  `getNotificationChannel` déjà utilisé), comportement
  HyperOS/Xiaomi écran éteint, événement réseau WebView en
  arrière-plan profond, notification réelle, plafond dataSync.
  Tant que le run CI et le test Xiaomi ne sont pas faits,
  l'arrière-plan profond n'est pas déclaré « au niveau ».

## Lot inf20 (2026-12-20) : audit adversaire reprise/concurrence

Failles réelles corrigées à la cause, tests
`src/packs/inf20-dl.test.ts` (19) + tests JVM `startDecision`/
`parseContentRange` :

- **Concurrence même contenu** : file automatique et tap manuel
  sur le même pack/modèle écrivaient en concurrence dans le même
  cache de reprise OPFS (mêmes `.part`, bascules en course) ;
  import manuel pendant l'installation auto du même pack =
  manifestes en course ; retrait/suppression pendant le travail
  = contenu ressuscité après coup. Exclusivité par pack/modèle/
  installation (`src/packs/inflight.ts`), second refusé en
  français, la file retente et trouve le manifeste déjà installé
  (court-circuit sans réseau : une tentative zombie qui a
  commise après un gel détecté ne fait plus retélécharger).
- **Annulation d'installation commise quand même** : annuler
  pendant indexation/calibration d'un pack à un seul `.sfz`
  laissait le manifeste se commettre (« Contenu à jour » malgré
  l'annulation) ; le catch de mesure avalait l'AbortError.
  Contrôles par chunk, entre zones mesurées, et avant le point
  de commit (installation et recalibration).
- **Progression par phase** : préparation de reprise réémettait
  un total estimé qui faisait reculer le pourcentage ; retour en
  téléchargement après installation échouée affichait
  « Téléchargement 100 % » hérité ; Range ignoré faisait reculer
  le compteur manuel/modèle. Fusion par phase pure et testée.
- **Reload WebView** : le plancher monotone JS repartait vide et
  le total estimé différent du total exact natif réautorisait la
  rebascule 2 % → 0 % dans la notification. Le plancher est semé
  depuis l'état du service vivant. Stop intervenu pendant
  l'adoption du service survivant : START frais au lieu d'un
  update adopté tué par le stop en vol ; confirmation après
  adoption ; update refusé par Android dit, plus faux « actif ».
- **Java double START** : deux START dispatchés puis un stop ne
  consommaient le drapeau d'arrêt qu'une fois, le second
  ressuscitait un orphelin. Époques de START annulées par le
  stop (`DownloadProgressLogic.startDecision`, logique pure
  testée JVM) : promouvoir puis arrêter proprement.
- **Fenêtre 206 sans total** (banque directe, taille catalogue
  approximative) : un serveur servant une fenêtre partielle
  faisait basculer un fichier tronqué comme complet. Jamais
  basculé sans total prouvé ; la reprise suivante prouve la fin
  par 416. Corps sans flux et JSON d'arbre GitHub : garde
  anti-gel aussi (attente infinie avant, manuel sans filet).
- **Pause en préparation** : scan du cache et vérification SHA
  ignoraient la pause des minutes, bail et verrou CPU gardés
  pendant l'attente. Pause consultée entre lots ; la Préparation
  n'est plus une étape « non interruptible ».
- **Modèle natif GGUF** : le transfert natif de 3 Go ignorait
  pause et passage en données mobiles (annulation à la prochaine
  progression, attente, reprise Range), deux appels concurrents
  partageaient le drapeau d'annulation, un 206 était appendu sans
  preuve Content-Range (corruption jusqu'au sha256 qui jetait
  3 Go), annuler pendant la vérification sha256 commettait quand
  même le modèle.
- **Palier inerte** : changer Essentiel → Complet dans le
  panneau ne faisait rien avant la prochaine ouverture. Effet
  immédiat (enchaîné après le plan courant si file en cours) ;
  une annulation explicite efface une reprise en file ; une
  tentative interrompue pour gel ne parle plus dans l'état de
  l'élément suivant.

### Honnêteté inf20

- Prouvé ici : tests TS inf20 + régressions packs/foreground,
  typecheck, eslint (2 warnings préexistants). Logique Java
  pure étendue avec test JVM écrit mais **non lancé** (aucun
  JDK dans l'environnement de l'agent) ; compilation Java à
  prouver par le run CI, comme inf19 (run #24 vert pour la
  version précédente).
- Non prouvé, à valider sur le Xiaomi réel : écran éteint
  5-10 min en plein gros pack (notification avance, pas de
  rebascule), Wi-Fi coupé puis rallumé écran éteint (reprise
  sans ouvrir l'app), Pause/Annuler depuis la notification,
  app balayée des récentes puis rouverte (reprise au
  pourcentage conservé), optimisation batterie HyperOS
  (autostart, restrictions arrière-plan), plafond dataSync
  6 h/24 h, quota OPFS réel sur les gros packs. Tant que ce
  test terrain n'est pas fait, l'arrière-plan profond n'est
  pas déclaré « au niveau ».

## Lot inf21 (2026-12-20) : audit adversaire suite inf20

Failles réelles corrigées à la cause, tests
`src/packs/inf21-dl.test.ts` (15, rouges avant correction) +
tests JVM `isMeaningfulProgress`/`parseContentRange` :

- **Sur-envoi 206** : un corps plus long que la fenêtre prouvée
  (banque directe), la taille officielle (pack GitHub), la taille
  épinglée (modèle ONNX et GGUF natif) empoisonnait le partiel —
  la reprise suivante recevait 416 et commettait l'excédent comme
  fichier complet, ou retéléchargeait tout. L'excédent est
  tronqué partout, taille/SHA/parse font foi ensuite. Fenêtre
  Content-Range incohérente (fin ≥ total) refusée.
- **Gros fichier unique d'installation** : seul le fichier terminé
  émettait un progrès — copier un sample de plusieurs centaines
  de Mo restait muet, la garde anti-gel (4 min) tuait
  l'installation et la reprise rebouclait sans finir. Progrès
  intra-fichier throttlé (4 Mio / 1 s) ; l'extraction GitHub dit
  les octets réellement copiés, plus le total figé à 100 %.
- **Préparation de reprise** : après reload, la liste officielle
  GitHub réémettait 0 reçu pendant des minutes possibles (quota
  API) alors que le cache gardait des centaines de Mo. Les octets
  en cache sont annoncés dès la préparation ; idem modèle natif
  GGUF (octets sur l'appareil émis dès le départ).
- **Goutte-à-goutte** : 1 octet toutes les 59 s réarmait la garde
  anti-gel JS et le watchdog natif des heures sans avancer.
  Progrès significatif exigé des deux côtés (≥ 64 Kio depuis la
  base, ou étape qui change) ; en sens inverse, la notification
  envoie maintenant la progression lente sous 1 % (palier
  d'octets dans la clé de déduplication) et le modèle natif émet
  un progrès toutes les 10 s au plus tard — plus de faux gel sur
  transfert lent mais réel.
- **Installation** : doublons de chemins (casse comprise,
  collision NTFS) refusés au lieu d'écraser en silence ; échec de
  source zip = files fermées et chaîne d'écriture attendue avant
  le ménage (plus d'écriture orpheline qui ressuscite des
  fichiers) ; manifeste corrompu pointant vers un dossier
  étranger ignoré au lieu d'être cru (retrait/chargement) ;
  pourcentage panneau seulement là où les octets mesurent
  l'avancement (plus « calibration… 100 % »).
- **Partiel tronqué** : prolonger un `.part` au-delà des octets
  réellement présents (éviction/crash entre mesure et écriture)
  créait un trou de zéros silencieux, taille juste et contenu
  faux. Refus dit, reprise recalculée (OPFS et store mémoire).
  Vérification SHA du cache GitHub : pause/annulation consultées
  entre chunks (hacher des Go ignorait la pause).
- **Java** : balayage de l'app et timeout dataSync annulent les
  START encore en file (orphelin ressuscité sans file JS, verrou
  CPU renouvelé) ; `stopSelf(startId)` borné pour ne pas tuer un
  START plus récent ; modèle natif : fenêtre 206 partielle
  poursuivie dans le même appel (3 Go en fenêtres n'aboutissaient
  jamais), fsync avant renommage (fichier de bonne taille au
  contenu non commise marqué prêt sinon).

### Honnêteté inf21

- Prouvé ici : 15 tests inf21 + régressions packs/modèles,
  typecheck, eslint. Java : aucun JDK dans l'environnement de
  l'agent (`java: command not found`, vérifié) — syntaxe
  contrôlée par lexing/équilibre des délimiteurs sur les 5
  fichiers Java touchés et contrats source dans les tests, ce
  qui ne vaut pas compilation. Tests JVM écrits, non lancés.
  Compilation à prouver par le run CI existant (aucun workflow
  touché, aucune API Android nouvelle : champs statiques,
  `stopSelf(int)` et `FileDescriptor.sync()` du framework).
- Non prouvé, à valider sur le Xiaomi réel (HyperOS) : écran
  éteint en plein gros pack (notification avance sans rebascule,
  pas de faux gel sur liaison lente), Wi-Fi coupé puis rallumé
  écran éteint, Pause/Annuler notification, app balayée puis
  rouverte (reprise au pourcentage conservé, pas d'orphelin),
  optimisation batterie/autostart HyperOS, plafond dataSync
  6 h/24 h, quota OPFS réel. Tant que ce test terrain n'est pas
  fait, l'arrière-plan profond n'est pas déclaré « au niveau ».

## Lot inf22 (2026-12-20) : audit adversaire suite inf21

Failles réelles corrigées à la cause, tests
`src/packs/inf22-dl.test.ts` (12, rouges avant correction) +
test JVM `isDownloadEpochCancelled` :

- **Annuler pendant l'installation** : seule la pause « fin
  d'étape » levait `pauseRequested` natif par un START frais ;
  l'annulation laissait un simple update, ignoré côté natif —
  verrou CPU relâché et notification figée pendant toute la fin
  de décompression/installation écran éteint. Les deux détails
  « fin de l'étape » sont reconnus (`isFinEtapeDetail`).
- **Action Pause/Annuler perdue révélée par un update** :
  l'état rendu par `update()` portait `pauseRequested` mais
  n'était qu'absorbé, jamais livré à la file — téléchargement
  continué sans verrou CPU jusqu'à l'arrêt borné natif de
  2 min. Même traitement que confirmation/reconcile. Au passage,
  la clé de déduplication porte `rawReceived` par palier 64 Kio
  (avant : un update toutes les 2 s pendant toute reprise sous
  le plancher affiché).
- **Pause pendant la préparation** : la liste officielle GitHub
  (jusqu'à 2000 sous-arbres sur dépôt tronqué) ignorait la
  pause, requêtes réseau écran éteint sans service (bail tombé
  en Préparation). `waitIfPaused` consulté avant chaque requête
  de liste. Une erreur survenue après le tap Pause ne réémet
  plus « retrying » par-dessus « paused » (bail rallumé,
  Reprendre masqué), et la préparation du plan ne réécrit plus
  « running » par-dessus une pause.
- **Installation** : dossier staging unique (timestamp +
  séquence + aléatoire) — une réinstallation à la même
  milliseconde réutilisait le dossier commise et son échec
  supprimait les données du pack installé ; la chaîne zip
  n'écrit plus les entrées suivantes après un échec (drain
  quand même, backpressure préservée) ; après le point de
  commit, un échec tardif (`onProgress` qui lève) ne supprime
  plus les données commises ; verrou manuel de niveau sous la
  même exclusivité que installation/recalibration (avant :
  manifeste en course, verrou écrasé en silence).
- **Annulation d'import** : `sniffZip`/`extractZipEntry`
  consultent le signal entre chunks (sniffer un zip de
  plusieurs Go ignorait Annuler) ; `banks.import` SF2/SF3 est
  encadré (`importBankHonoringCancel`) : signal vérifié avant,
  banque retirée si l'annulation arrive pendant l'import —
  avant, la banque s'installait malgré Annuler puis le toast
  disait « rien installé ».
- **Modèle natif GGUF (Java)** : annulation par époque
  (`isDownloadEpochCancelled`, logique pure testée JVM) — le
  booléen remis à false par le `download()` suivant
  dé-annulait la tâche encore en file sur l'exécuteur partagé
  (derrière une inférence) : 3 Go malgré Annuler ; contrôle dès
  le départ de la tâche en file, avant toute connexion. 416
  avec partiel plus petit que la taille épinglée : partiel
  invalide jeté, reprise propre bornée (avant : même HTTP 416
  à chaque tentative, bloqué pour toujours). `bytesOnDevice`
  plafonné à la taille épinglée.

### Reculs / limites assumées inf22

- Téléchargement manuel (pack/modèle) : pas de garde Wi-Fi ni
  de pause propre — geste explicite de Lorenzo, Annuler +
  reprise par fichier/partiel font office de pause. Une bascule
  Wi-Fi → données mobiles en plein manuel écran éteint continue
  donc en mobile ; ajouter une garde demanderait une surface
  « continuer quand même » dans le panneau, hors gel des
  nouvelles fonctions du cap excellent réaliste. Dit, pas caché.
- Pause pendant extraction/indexation/calibration GitHub :
  l'étape va au bout (service gardé, notification « fin de
  l'étape »), la pause prend effet à l'élément suivant.
- Goutte-à-goutte manuel : la garde anti-gel significative
  (4 min) protège la file automatique ; un manuel en
  goutte-à-goutte reste annulable à la main, watchdog natif
  dit le gel après 10 min sans progrès significatif.

### Honnêteté inf22

- Prouvé ici : 12 tests inf22 + 189 tests `src/packs` verts,
  32 tests ciblés adjacents (SFZ/inst-suite/modèles),
  typecheck et eslint des fichiers touchés propres. Java :
  aucun JDK dans l'environnement de l'agent (`java: command
  not found`, vérifié) — diff relu, aucune API Android
  nouvelle (`AtomicLong`, constante 416 locale), test JVM
  écrit non lancé. Compilation à prouver par le run CI
  existant (aucun workflow touché).
- Non prouvé, à valider sur le Xiaomi réel (HyperOS) : écran
  éteint en plein gros pack (notification avance sans
  rebascule), Annuler depuis la notification pendant une
  décompression (fin d'étape protégée, verrou CPU tenu),
  Pause pendant la préparation/liste GitHub, Wi-Fi coupé puis
  rallumé écran éteint, app balayée puis rouverte (reprise au
  pourcentage conservé, pas d'orphelin), optimisation
  batterie/autostart HyperOS, plafond dataSync 6 h/24 h,
  quota OPFS réel. Tant que ce test terrain n'est pas fait,
  l'arrière-plan profond n'est pas déclaré « au niveau ».

## Lot inf23 (2026-12-20) : audit adversaire suite inf22

Failles réelles corrigées à la cause, tests
`src/packs/inf23-dl.test.ts` (13, rouges avant correction) :

- **206 prouvé partout** : un 206 non sollicité (aucun Range
  demandé, offset 0) n'était validé ni par la banque directe
  SF3, ni par GitHub, ni par le modèle ONNX — une fenêtre
  décalée de la bonne longueur était commise/marquée prête
  alors que son début manquait. Et le plafond d'écriture était
  la taille totale, pas la fin de la fenêtre 206 prouvée : un
  corps plus long que sa fenêtre remplissait le fichier
  d'octets non prouvés jusqu'à la taille exacte. Même plafond
  de fenêtre côté GGUF natif (`windowLimit`, avant le sha256
  jetait tout le fichier).
- **Cache GitHub orphelin après reload** : manifeste commise
  puis app fermée pendant le nettoyage post-installation, le
  retour « déjà installé » ne nettoyait jamais le cache dl-
  (des Go perdus à vie). Nettoyage suivi non bloquant aussi
  sur ce chemin.
- **SF2 honnête** : réimporter le même pack créait une banque
  doublon en IndexedDB à chaque fois (id aléatoire) ; les
  anciennes même packId sont retirées après succès prouvé
  seulement. Annulation d'import universel après un premier
  élément installé : le résultat partiel est rendu et dit,
  avant l'écran prétendait « rien n'a été installé ».
- **Pause GGUF sans progression** : le verdict pause/réseau
  n'était consulté qu'aux événements natifs (après un chunk) ;
  liaison figée/goutte-à-goutte = Pause invisible des minutes,
  transfert natif sans service. Surveillance bornée 2 s,
  réarmée à la reprise, annulation + reprise Range comme avant.
- **Interrupteur auto respecté** : décocher hors file laissait
  un réveil (timer ~15 min, premier plan, réseau) relancer
  des Go malgré le choix explicite. Garde `shouldWakeAutoRestart`,
  timer annulé et deps désactivées à la coupure.
- **Installation** : retrait de pack sous exclusivité réelle
  (clés pack+install tenues pendant tout le retrait, avant un
  simple contrôle puis une attente sans verrou) ; un
  `onProgress` qui lève pendant extraction/indexation ne tue
  plus l'installation ; la mesure FLAC vérifie la taille
  avant de charger le fichier en RAM.
- **Service Java** : `stopCleanly` borné au startId (START
  annulé, stop pendant dispatch, timeout, échecs de
  promotion) — `stopSelf()` sans borne tuait un START plus
  récent déjà en file et son obligation startForeground ;
  pause non appliquée annule les époques en file.

### Reculs / limites assumées inf23

- Multi-onglets PC : les verrous d'exclusivité restent par
  onglet (pas de Web Locks) ; deux onglets ouverts sur l'app
  peuvent encore se disputer le même cache OPFS. Android
  (WebView unique) non concerné.
- Banque SF2/SF3 toujours chargée entière en RAM à l'import
  (plafond 1,5 Go existant) : le parseur l'exige.
- Téléchargement manuel : toujours pas de garde Wi-Fi/pause
  propre (assumé inf22, inchangé).

### Honnêteté inf23

- Prouvé ici : 13 tests inf23 + suite `src/packs` complète,
  typecheck et eslint des fichiers touchés. Java : aucun JDK
  dans l'environnement de l'agent — diff relu, aucune API
  Android nouvelle (`stopSelf(int)` existant), compilation à
  prouver par le run CI existant (aucun workflow touché).
- Non prouvé, à valider sur le Xiaomi réel (HyperOS) : écran
  éteint en plein gros pack (notification avance sans
  rebascule), Pause notification pendant un transfert GGUF
  figé, reprise rapide après stop du service, app balayée
  puis rouverte (cache nettoyé, reprise au pourcentage
  conservé), optimisation batterie/autostart HyperOS, plafond
  dataSync 6 h/24 h, quota OPFS réel. Tant que ce test terrain
  n'est pas fait, l'arrière-plan profond n'est pas déclaré
  « au niveau ».
