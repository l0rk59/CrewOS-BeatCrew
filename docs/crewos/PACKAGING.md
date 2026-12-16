# Packaging CrewOS — Android (Xiaomi) et Windows

État au moment de l'écriture : la configuration est prête et les workflows
CI sont écrits, mais **aucun APK ni installateur n'a encore été produit**
(environnement de préparation sans SDK Android ni chaîne Windows, et aucun
push n'a été fait). Ce document dit exactement comment obtenir les fichiers,
en CI après un push ou en local.

Identité stable (à ne plus changer une fois l'app installée/publiée, sinon
Android/Windows la voient comme une autre application) :

| | Valeur |
| --- | --- |
| Nom | CrewOS |
| appId Android / Electron | `fr.lorenzo.crewos` |
| Version | `package.json` → `version` (source unique, ex. `0.1.0`) |
| Icône | `build/icon.svg` (source) + `build/icon.png` 1024×1024 ; `resources/icon.png` + `resources/splash.png` pour Capacitor |

## Le chemin le plus simple : GitHub Actions

Après avoir poussé ce dépôt sur GitHub (dépôt privé ou public, au choix) :

1. **Android** : onglet **Actions → CrewOS Android → Run workflow**.
   À la fin, télécharger l'artefact `CrewOS-Android-<run>` : il contient
   `CrewOS-<version>-debug.apk` (installable tout de suite),
   l'AAB release (signé si les secrets existent, sinon
   `...-release-unsigned.aab`) et `SHA256SUMS.txt`.
2. **Windows** : **Actions → CrewOS Windows → Run workflow**, artefact
   `CrewOS-Windows-<run>` : `CrewOS-Setup-<version>-x64.exe` (installateur)
   et `CrewOS-<version>-portable-x64.exe` (sans installation).
3. Un tag `v0.1.0` (puis `v0.2.0`…) déclenche les deux workflows.

Les workflows tournent avec `permissions: contents: read`, des actions
épinglées par SHA, Node 22, JDK 21 (Android), et ne publient rien tout
seuls : les fichiers restent des artefacts du run (30 jours).

### Installer l'APK debug sur le Xiaomi 15T Pro

1. Transférer `CrewOS-<version>-debug.apk` sur le téléphone (USB, lien
   local, etc.) et l'ouvrir depuis le gestionnaire de fichiers.
2. Android demandera d'autoriser l'installation depuis cette source
   (« applications inconnues ») : c'est normal pour un APK hors Play Store.
3. L'APK debug est signé avec une clé de debug : parfait pour tester,
   mais une future version signée « release » ne pourra pas le mettre à
   jour par-dessus (désinstaller d'abord, données IndexedDB perdues —
   exporter le workspace depuis SyncBridge avant).
4. Au premier enregistrement micro (IdeaCatcher), Android demandera la
   permission micro : `RECORD_AUDIO` est déclarée par
   `scripts/prepare-android.mjs`.

### Installer sous Windows

- `CrewOS-Setup-<version>-x64.exe` : installation par utilisateur (pas
  d'admin requis), choix du dossier, raccourcis bureau/menu Démarrer.
  Les données (localStorage/IndexedDB) survivent à la désinstallation
  (`deleteAppDataOnUninstall: false`).
- Portable : double-clic, rien à installer ; les données vivent quand
  même dans le profil utilisateur Electron.
- Sans certificat de signature, **SmartScreen** affichera « Windows a
  protégé votre ordinateur / éditeur inconnu » :
  **Informations complémentaires → Exécuter quand même**. C'est attendu
  tant qu'aucun certificat n'est configuré (voir plus bas).

## En local

Prérequis : Node ≥ 20.19 (22 recommandé), npm. Pour Android :
Android Studio + SDK (platform 35, build-tools 35) et JDK 21.

```bash
npm install
npm run typecheck && npm test && npm run build
```

### Windows (sur un PC Windows)

```bash
npm run pack:win        # build + NSIS + portable → release/
npm run pack:win:dir    # variante dossier non packagé (debug rapide)
npm run electron:start  # lancer l'app Electron sur le build courant
```

Configuration : `electron-builder.yml` (appId, cibles NSIS/portable x64,
icône, noms d'artefacts versionnés). Le build NSIS exige Windows (ou
Wine) : sous Linux, utiliser le workflow CI Windows.

### Android (Android Studio ou ligne de commande)

Le projet natif `android/` n'est **pas versionné** (voir `.gitignore`) :
il est régénéré par Capacitor, puis préparé par un script maison.

```bash
npm run android:add     # une fois : build + cap add android + préparation
npm run android:sync    # après chaque changement web : build + cap sync + préparation
npm run android:open    # ouvrir dans Android Studio
npm run android:apk:debug   # APK debug → android/app/build/outputs/apk/debug/
npm run android:aab:release # AAB release (non signé sans keystore configuré)
```

`scripts/prepare-android.mjs` (idempotent, texte seulement) :

- `versionName` = version de `package.json` ;
- `versionCode` = `((majeur×100+mineur)×100+correctif)×10000+build`, où
  `build` = `CREWOS_BUILD_NUMBER` (numéro de run CI, 0 en local) —
  monotone, comme l'exige Google Play. `CREWOS_VERSION_CODE` force un
  code précis si un workflow recréé repartait de zéro ;
- permissions du manifeste : `INTERNET` (AI Gateway cloud gratuit),
  `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` (micro IdeaCatcher). Aucune
  permission de stockage large : imports par le sélecteur système,
  données en IndexedDB (les 1 To du Xiaomi ne seront pas le problème).

Icône Android : le template Capacitor génère une icône par défaut.
Pour appliquer l'icône CrewOS, le plus propre est de versionner le
projet `android/` puis d'utiliser Android Studio (Image Asset) ou
`@capacitor/assets` avec `resources/icon.png`/`resources/splash.png`.
Tant que `android/` est régénéré, l'icône de l'APK CI reste celle par
défaut de Capacitor — limite connue, à corriger avant diffusion.

## Signature Android release (pour Google Play ou diffusion durable)

Créer un keystore **une fois** et le garder précieusement (perdu =
impossible de mettre à jour l'app publiée) :

```bash
keytool -genkeypair -v -keystore crewos-release.jks -alias crewos \
  -keyalg RSA -keysize 2048 -validity 10000
```

Ne jamais committer le `.jks` ni les mots de passe (`.gitignore` les
exclut). Pour le CI, créer ces secrets dans GitHub
(**Settings → Secrets and variables → Actions**) :

| Secret | Contenu |
| --- | --- |
| `CREWOS_ANDROID_KEYSTORE_BASE64` | `base64 -w0 crewos-release.jks` |
| `CREWOS_ANDROID_KEYSTORE_PASSWORD` | mot de passe du keystore |
| `CREWOS_ANDROID_KEY_ALIAS` | alias (ex. `crewos`) |
| `CREWOS_ANDROID_KEY_PASSWORD` | mot de passe de la clé |

Avec ces secrets, le workflow produit aussi un APK release signé et un
AAB signé prêt pour Play Console (compte développeur Google requis,
25 $ une fois, non inclus ici). Sans eux : APK debug + AAB non signé.

## Signature Windows (SmartScreen)

Un certificat de signature de code (OV/EV, payant, auprès d'une autorité
de certification) supprime progressivement l'avertissement SmartScreen.
Pour le CI, secrets GitHub :

| Secret | Contenu |
| --- | --- |
| `CREWOS_WINDOWS_CERT_PFX_BASE64` | certificat `.pfx` encodé en base64 |
| `CREWOS_WINDOWS_CERT_PASSWORD` | mot de passe du `.pfx` |

Le workflow les expose à electron-builder via `CSC_LINK` /
`CSC_KEY_PASSWORD`. En local, définir ces deux variables avant
`npm run pack:win`. Sans certificat, tout fonctionne, avec
l'avertissement SmartScreen décrit plus haut.

## Versioning

1. Bumper `version` dans `package.json` (semver, parties ≤ 99).
2. Tagger `v<version>` et pousser le tag : les deux workflows produisent
   les artefacts de cette version.
3. Android : le `versionCode` suit automatiquement (formule ci-dessus,
   numéro de run CI en suffixe). Ne jamais publier un code inférieur au
   précédent sur Play.

## Associations de fichiers et deep links : pas encore

`.crewlink.json` et `.beatcrew` ne sont **pas** associés à CrewOS pour
l'instant, volontairement : le renderer ne sait pas encore ouvrir un
fichier passé en argument (Windows), via intent (Android) ou deep link
`crewos://`. Associer avant ce handler donnerait un double-clic qui
lance l'app sans rien importer. Étape suivante : handler d'ouverture
validé comme l'import manuel actuel (mêmes plafonds CrewLink), puis
`fileAssociations` dans `electron-builder.yml` et intent-filters
Android. En attendant, l'import se fait depuis SyncBridge.

## Checklist de test réel (Xiaomi + PC Windows)

- [ ] APK debug installé sur le Xiaomi 15T Pro, icône/nom corrects.
- [ ] SampleVault : import d'un vrai sample, lecture, waveform, tags.
- [ ] IdeaCatcher : permission micro accordée, enregistrement relu.
- [ ] Export `.crewlink.json` depuis Android (téléchargement/partage
      WebView à vérifier : pas de plugin Filesystem/Share pour
      l'instant, repli navigateur) puis import dans BeatCrew Windows.
- [ ] Import d'un `.beatcrew` réel dans CrewOS Android.
- [ ] AI Gateway : Ollama sur le PC joignable depuis le téléphone
      (même Wi-Fi, adresse LAN), Groq avec clé personnelle, mode hybride.
- [ ] Données retrouvées après fermeture/redémarrage de l'app.
- [ ] Windows : installateur NSIS, raccourcis, désinstallation sans
      perte de données, portable lancé depuis une clé USB.
- [ ] Windows : micro IdeaCatcher, lecture audio, exports fichiers.
- [ ] Aller-retour complet CrewOS ↔ BeatCrew sur les deux appareils.

## Limites actuelles

- Aucun binaire produit ni testé sur appareil réel à ce stade.
- Icône Android par défaut Capacitor tant que `android/` n'est pas
  versionné ou que `@capacitor/assets` n'est pas branché au CI.
- Exports fichiers Android via le mécanisme web (anchor download) :
  à valider sur le Xiaomi ; sinon ajouter `@capacitor/filesystem` +
  `@capacitor/share`.
- Clés IA : stockage session/localStorage avec avertissement ; coffre
  natif (safeStorage Electron / Keystore Android) à brancher comme
  dans BeatCrew avant diffusion.
- Pas de synchro LAN, pas de deep links, pas d'associations de
  fichiers (voir ci-dessus).
