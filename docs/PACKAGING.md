# Packaging CrewOS BeatCrew — Android (Xiaomi) et Windows

Application fusionnée CrewOS + BeatCrew, branche
`zephyr/crewos-beatcrew-unified-v1`. Ce document nomme l'identité, les
secrets et les limites, et dit comment obtenir l'APK/AAB et l'installateur
Windows. **Des artefacts non signés ont déjà été produits par la CI**
(runs réels sur `l0rk59/CrewOS-BeatCrew`, APK debug installé et testé sur
le Xiaomi 15T Pro) ; aucune publication signée ni store pour l'instant.

## Identité et versions (déjà en place, vérifiées)

| Élément | Valeur | Où |
| --- | --- | --- |
| appId / applicationId | `fr.lorenzo.crewosbeatcrew` | `capacitor.config.json`, `android/app/build.gradle` (`applicationId`), `scripts/package-desktop.mjs` |
| namespace code Android | `app.beatcrew.studio` (package Java historique, distinct de l'applicationId) | `android/app/build.gradle`, `MainActivity.java` |
| Nom | CrewOS BeatCrew | `capacitor.config.json`, `electron/app/package.json`, `scripts/package-desktop.mjs`, `strings.xml` |
| Version | `package.json` = `electron/app/package.json` (le job release refuse si elles divergent) | les deux `package.json` |
| Android `versionName` | version semver de `package.json` | `android/app/build.gradle` |
| Android `versionCode` | `((majeur×100+mineur)×100+correctif)×10000+build`, `build` = numéro de run CI (`-PbeatcrewBuildNumber`), surcharge `-PbeatcrewVersionCode` | `android/app/build.gradle` |
| Android min / compile / target | 26 (Android 8.0) / 37 / 37 | `android/variables.gradle` |
| Permissions Android | `INTERNET`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` | `android/app/src/main/AndroidManifest.xml` |
| Icône | `build/icon.png`, `public/icon.svg` + `icon-512.png`, mipmaps Android | `build/`, `public/`, `android/app/src/main/res/` |
| Windows | NSIS (par utilisateur, dossier au choix) + portable x64, noms `CrewOS-BeatCrew-Setup-<version>.exe` / `CrewOS-BeatCrew-<version>-portable.exe` | `scripts/package-desktop.mjs` |

Ne pas changer l'appId après diffusion : Android et Windows verraient
une autre application, sans accès aux données de l'ancienne.

## Le chemin recommandé : GitHub Actions

Workflow : `.github/workflows/unified.yml`. Il enchaîne qualité
(typecheck/lint/tests/secret scan/build/budget), E2E core + axe, Android
(APK debug + AAB release non signé sans secrets) et Windows, avec
permissions `contents: read`. Des runs réels ont eu lieu (qualité, E2E
core + axe, Android, Windows verts au run #5 du 2026-12-16 ; artefacts
APK/AAB non signés et Windows produits).

1. Pousser la branche fusionnée sur une branche séparée décidée par Lorenzo, ou
   lancer **Actions → CrewOS BeatCrew Unified → Run workflow**.
2. Télécharger les artefacts du run :
   - artefact `crewos-beatcrew-android-unsigned` : APK debug + AAB release
     non signé (signature release à brancher via secrets avant Play) ;
   - artefact `crewos-beatcrew-windows` :
     `CrewOS-BeatCrew-Setup-<version>.exe` et
     `CrewOS-BeatCrew-<version>-portable.exe`.
3. Publier une release : pas encore de job release dans `unified.yml`.
   Avant toute publication : brancher la signature Android/Windows via
   secrets, vérifier les artefacts d'un run vert, puis ajouter un job
   release séparé qui refuse tout binaire non signé.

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

Secrets GitHub à créer dans le dépôt de destination (noms proposés,
pas encore consommés par `unified.yml`) :

| Secret | Contenu |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | keystore `.jks` encodé en base64 |
| `ANDROID_KEYSTORE_PASSWORD` | mot de passe du keystore |
| `ANDROID_KEY_ALIAS` | alias de la clé |
| `ANDROID_KEY_PASSWORD` | mot de passe de la clé |

À brancher avant publication : décodage du keystore dans le dossier
temporaire du runner et signature via propriétés Gradle injectées
(`android.injected.signing.*`), aucun fichier de signature dans le dépôt.
État actuel du workflow : APK debug + AAB non signé. Perdre le keystore =
ne plus pouvoir mettre à jour l'app publiée sous le même appId.

## Signature Windows

Secrets GitHub optionnels :

| Secret | Contenu |
| --- | --- |
| `WINDOWS_CERT_PFX_BASE64` | certificat `.pfx` encodé en base64 |
| `WINDOWS_CERT_PASSWORD` | mot de passe du `.pfx` |

À brancher avant publication via `WIN_CSC_LINK` /
`WIN_CSC_KEY_PASSWORD` (jamais sur pull request). État actuel : non
signé, SmartScreen avertira, l'app fonctionne.

## CrewLink, associations de fichiers, deep links

État actuel : application unique fusionnée ; échange externe par fichiers
`.crewlink.json` / `.beatcrew` importés/exportés avec validation stricte
(plafonds, rejet des secrets, quarantaine zip-bomb). Deep links déclarés
dans le manifeste Android et le main Electron, à valider sur appareils.
Associations de fichiers Windows/Android : à vérifier au premier build
réel ; ne pas associer un format avant handler + confirmation utilisateur
branchés sur la même validation que l'import manuel.

## Checklist de test réel (Xiaomi + PC Windows)

- [ ] APK du CI installé sur le Xiaomi, projets/samples retrouvés.
- [ ] Micro sampler + permission Android, lecture, export WAV/MP3.
- [ ] Surfaces fusionnées : import `.crewlink.json`, idée → projet,
      sample SampleVault → sampler, Voice Sample Lab, plugins internes.
- [ ] Export `.crewlink.json` + `.beatcrew` depuis Android, réimport
      dans l'app Windows, microtons/cycles/plugins conservés.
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

- Artefacts non signés produits par la CI et APK debug testé sur le
  Xiaomi ; validation complète Xiaomi/PC/cluster/DAW/MIDI/micro/voix
  et A/B sonore restent à faire avec Lorenzo.
- E2E core/axe verts en CI réelle (run #5) ; correctifs a11y suivants
  à revalider au prochain run.
- Code Java Android non compilé hors CI.
- Signature Android/Windows et job release : non branchés dans
  `unified.yml` ; à ajouter avec secrets avant publication.
- Linux AppImage et macOS dmg existent en local, jamais construits ni
  testés par le CI, non notarisés.
