# Packaging BeatCrew — Android (Xiaomi) et Windows

BeatCrew avait déjà l'essentiel du packaging avant le pont CrewOS ; ce
document le rassemble, nomme les secrets et les limites, et dit comment
obtenir concrètement l'APK/AAB et l'installateur Windows depuis la
branche `zephyr/crewos-bridge`. **Aucun binaire n'est produit par ce
document** : les fichiers naissent du CI après un push, ou en local.

## Identité et versions (déjà en place, vérifiées)

| Élément | Valeur | Où |
| --- | --- | --- |
| appId | `app.beatcrew.studio` | `capacitor.config.json`, `android/app/build.gradle` (`namespace` + `applicationId`), `scripts/package-desktop.mjs` |
| Nom | BeatCrew | `capacitor.config.json`, `electron/app/package.json` |
| Version | `package.json` = `electron/app/package.json` (le job release refuse si elles divergent) | les deux `package.json` |
| Android `versionName` | version semver de `package.json` | `android/app/build.gradle` |
| Android `versionCode` | `((majeur×100+mineur)×100+correctif)×10000+build`, `build` = numéro de run CI (`-PbeatcrewBuildNumber`), surcharge `-PbeatcrewVersionCode` | `android/app/build.gradle` |
| Android min / compile / target | 26 (Android 8.0) / 37 / 37 | `android/variables.gradle` |
| Permissions Android | `INTERNET`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` | `android/app/src/main/AndroidManifest.xml` |
| Icône | `build/icon.png`, `public/icon.svg` + `icon-512.png`, mipmaps Android | `build/`, `public/`, `android/app/src/main/res/` |
| Windows | NSIS (par utilisateur, dossier au choix) + portable x64, noms `BeatCrew-Setup-<version>.exe` / `BeatCrew-<version>-portable.exe` | `scripts/package-desktop.mjs` |

Ne pas changer l'appId après diffusion : Android et Windows verraient
une autre application, sans accès aux données de l'ancienne.

## Le chemin recommandé : GitHub Actions

Workflow : `.github/workflows/beatcrew.yml` (à la racine du dépôt, pas
dans `beatcrew/`). Il enchaîne tests/audit/e2e, puis Android et Windows,
avec permissions en lecture seule sauf le job de release sur tag, des
actions épinglées par SHA, et aucun secret exposé aux pull requests.

1. Pousser la branche (ou ouvrir une PR touchant `beatcrew/**`), ou
   lancer **Actions → BeatCrew → Run workflow**.
2. Télécharger les artefacts du run :
   - `BeatCrew-<version>-test-debug-key.apk` (sans clé release) ou
     `BeatCrew-<version>.apk` (signé release) ;
   - `BeatCrew-<version>.aab` (signé) ou
     `BeatCrew-<version>-unsigned.aab` (sans clé) pour Google Play ;
   - `BeatCrew-Setup-<version>.exe` et
     `BeatCrew-<version>-portable.exe`.
3. Publier une release : bumper la version dans les **deux**
   `package.json`, tagger `beatcrew-v<version>`, pousser le tag. Le job
   release attache APK + AAB + installateur + portable à la release
   GitHub, et refuse si l'APK n'est pas signé avec la clé release.

### Installer sur le Xiaomi 15T Pro

Transférer l'APK sur le téléphone, l'ouvrir, autoriser l'installation
depuis cette source (« applications inconnues »). Android 8.0 minimum,
le Xiaomi est très au-dessus. Un APK debug-key ne peut pas être mis à
jour par un APK signé release (signatures différentes) : désinstaller
d'abord — exporter les projets `.beatcrew` avant, les données
IndexedDB partent avec la désinstallation.

### Installer sous Windows

Installateur NSIS (pas d'admin, raccourcis) ou portable sans
installation. Sans certificat de signature, SmartScreen avertit
« éditeur inconnu » : **Informations complémentaires → Exécuter quand
même**.

## En local

Node 24 requis (`engines` de `package.json`, CLI Capacitor 9). Pour
Android : Android Studio + SDK, JDK 21.

```bash
cd beatcrew
npm install
npm run build

# Android
npm run android:sync        # build web + cap sync android
npm run android:apk:debug   # APK debug → android/app/build/outputs/apk/debug/
npm run android:aab:release # AAB release (non signé sans keystore)
# ou ouvrir android/ dans Android Studio et signer depuis l'IDE

# Windows (sur un PC Windows ; le NSIS exige Windows ou Wine)
npm run dist:win            # installateur + portable → release/
```

En local, le `versionCode` vaut la formule avec `build = 0` : suffisant
pour tester, mais un APK local ne doit pas être publié sur Play après
un build CI de même version (code inférieur). Le CI reste la source
des binaires publiés.

## Signature Android

Secrets GitHub du dépôt (mêmes noms que PrivateLM, voir
`../../docs/publier.md` à la racine) :

| Secret | Contenu |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | keystore `.jks` encodé en base64 |
| `ANDROID_KEYSTORE_PASSWORD` | mot de passe du keystore |
| `ANDROID_KEY_ALIAS` | alias de la clé |
| `ANDROID_KEY_PASSWORD` | mot de passe de la clé |

Le workflow décode le keystore dans le dossier temporaire du runner et
signe via les propriétés Gradle injectées
(`android.injected.signing.*`) : aucun fichier de signature dans le
dépôt, rien à committer. Sans ces secrets : APK debug + AAB non signé,
jamais publiés en release. Perdre le keystore = ne plus pouvoir mettre
à jour l'app publiée sous le même appId.

## Signature Windows

Secrets GitHub optionnels :

| Secret | Contenu |
| --- | --- |
| `WINDOWS_CERT_PFX_BASE64` | certificat `.pfx` encodé en base64 |
| `WINDOWS_CERT_PASSWORD` | mot de passe du `.pfx` |

Le workflow les passe à `scripts/package-desktop.mjs` via
`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` (jamais sur pull request).
Sans certificat : SmartScreen avertit, l'app fonctionne.

## CrewLink, associations de fichiers, deep links

État actuel : l'échange CrewOS ↔ BeatCrew se fait par fichiers
`.crewlink.json` / `.beatcrew` importés et exportés depuis l'écran
**Projet → CrewOS** (voir [CREWOS_BRIDGE.md](CREWOS_BRIDGE.md)).
Il n'y a **pas encore** :

- d'association de fichiers Windows (double-clic sur `.beatcrew` ou
  `.crewlink.json`) : `scripts/package-desktop.mjs` ne déclare pas de
  `fileAssociations`, et le main Electron ne traite ni `open-file` ni
  les arguments de lancement ;
- d'intent-filters Android pour ces fichiers, ni de deep links
  `beatcrew://` / `crewos://` (le `custom_url_scheme` du template
  Capacitor existe dans `strings.xml`, mais aucun handler ne le lit).

C'est volontaire pour ce MVP : associer avant le handler donnerait un
double-clic qui lance l'app sans rien importer. Étape suivante, dans
cet ordre : handler d'ouverture (argv/second-instance côté Electron,
intent côté Android) branché sur la **même validation** que l'import
manuel (plafonds et rejet des secrets de `src/integration/crewos.ts`),
confirmation utilisateur avant application, puis déclaration des
associations dans `package-desktop.mjs` et le manifeste Android.

## Checklist de test réel (Xiaomi + PC Windows)

- [ ] APK du CI installé sur le Xiaomi, projets/samples retrouvés.
- [ ] Micro sampler + permission Android, lecture, export WAV/MP3.
- [ ] Écran CrewOS : import d'un `.crewlink.json` venu de CrewOS
      Android, idée → nouveau projet, sample SampleVault → sampler.
- [ ] Export `.crewlink.json` + `.beatcrew` depuis Android, réimport
      dans CrewOS Windows.
- [ ] AI Gateway : Ollama local du PC depuis le téléphone (même Wi-Fi),
      Groq/OpenRouter avec clé personnelle, politique hybride respectée
      (sensible jamais en cloud).
- [ ] Clés API toujours dans le coffre (Keystore Android / DPAPI
      Windows) après mise à jour de l'app.
- [ ] Windows : installateur, raccourcis, portable, désinstallation,
      MIDI, micro, exports.
- [ ] Mise à jour par-dessus une version précédente (même signature) :
      données et réglages conservés.

## Limites connues

- Binaires non produits ni testés sur appareil dans la passe qui a
  écrit ce document ; le CI et le test réel restent à faire après push.
- L'e2e accessibilité de la vue CrewOS est dans le harnais mais n'a pas
  tourné hors CI (Chromium Playwright absent de l'environnement).
- Le changement Java Android du pont CrewOS n'a pas été compilé hors CI.
- Signature : les secrets vivent dans le même job que le build
  (reste documenté dans le workflow, audit S5) ; un job de signature
  séparé est le correctif complet, à tester sur un tag.
- Linux AppImage et macOS dmg existent en local, jamais construits ni
  testés par le CI, non notarisés.
