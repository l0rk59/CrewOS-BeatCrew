# Signature et publication (point 8) — ce qui est prêt, ce qui exige Lorenzo

## Prêt dans le code (testé, sans aucune clé)

- **Android** : `android/app/build.gradle` signe le build release dès qu'un
  keystore est fourni (propriétés Gradle injectées par la CI, variables
  d'environnement `ANDROID_KEYSTORE_PATH/PASSWORD/ALIAS/KEY_PASSWORD`, ou
  `android/key.properties` gitignoré — modèle `android/key.properties.example`).
  Signature v2+v3, minify + shrinkResources. Sans keystore : build non signé
  et log explicite, jamais de fausse signature.
- **Windows** : `scripts/package-desktop.mjs` signe l'installateur NSIS
  (par utilisateur, dossier au choix, différentiel activé) dès que
  `WIN_CSC_LINK` (+ `WIN_CSC_KEY_PASSWORD`) pointe vers le certificat.
  Sans certificat : non signé dit franchement, SmartScreen avertit.
- **Mises à jour automatiques dans l'app** : vérification quotidienne de la dernière release GitHub via l'API GitHub
  (CORS ; l'URL de téléchargement de `latest.json` n'en sert pas — CI #18),
  manifeste reconstruit depuis les assets et leur digest SHA-256 officiel, proposition en un
  geste, téléchargement restreint aux hôtes de release GitHub, SHA-256 et
  taille vérifiés contre le manifeste avant tout lancement (Electron :
  processus principal ; Android : vérification puis ouverture de l'APK,
  confirmation par Android). `scripts/release-manifest.mjs` génère le
  manifeste depuis les artefacts construits.
- **Contrôle** : `npm run signing:check` dit ce qui est configuré, sans
  jamais afficher une valeur de secret.

## Actions exactes de Lorenzo (personne d'autre ne peut les faire)

### 1. Créer le keystore Android (une fois, à garder précieusement)

Sur ton PC (JDK installé) :

```bash
keytool -genkeypair -v -keystore crewos-beatcrew.jks -alias crewos-beatcrew \
  -keyalg RSA -keysize 4096 -validity 10000
```

Choisis des mots de passe forts, note-les dans ton gestionnaire de mots de
passe, sauvegarde le fichier `.jks` à deux endroits. **Perdre ce keystore =
ne plus jamais pouvoir mettre à jour l'app publiée sous le même appId.**
Ne l'envoie à personne, ne le mets pas dans le dépôt (gitignoré de toute
façon).

Puis, pour signer en local : copie `android/key.properties.example` en
`android/key.properties` et remplis les 4 lignes.

### 2. Certificat de signature Windows

Sans certificat, l'installateur fonctionne mais SmartScreen affiche
« éditeur inconnu » (Informations complémentaires → Exécuter quand même).
Pour supprimer l'avertissement, il faut un certificat de signature de code
payant auprès d'une autorité (OV : réputation à construire ; EV : confiance
immédiate, plus cher, souvent sur clé USB). C'est un achat à ton nom :
personne ne peut le faire à ta place. Une fois obtenu (`.pfx`) :

```bash
WIN_CSC_LINK=/chemin/certificat.pfx WIN_CSC_KEY_PASSWORD=… npm run dist:win
```

### 3. Secrets GitHub (pour signer dans la CI)

Dans `l0rk59/CrewOS-BeatCrew` → Settings → Secrets and variables → Actions :

| Secret | Contenu |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 crewos-beatcrew.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | mot de passe du keystore |
| `ANDROID_KEY_ALIAS` | `crewos-beatcrew` |
| `ANDROID_KEY_PASSWORD` | mot de passe de la clé |
| `WINDOWS_CERT_PFX_BASE64` | certificat `.pfx` en base64 (si acheté) |
| `WINDOWS_CERT_PASSWORD` | mot de passe du `.pfx` |

⚠️ Le workflow `.github/workflows/unified.yml` ne consomme pas encore ces
secrets : son branchement (décodage en dossier temporaire du runner,
propriétés `android.injected.signing.*`, `WIN_CSC_LINK`) reste à faire —
le connecteur ne peut pas pousser de fichier workflow (403), c'est donc un
changement à valider/pousser avec toi. Tout le reste (Gradle, packaging)
consomme déjà ces variables.

### 4. Première release publiée

1. Monter la version dans `package.json` **et** `electron/app/package.json`
   (identiques, sinon le job release refuse).
2. Construire les binaires signés (CI ou local), vérifier
   `npm run signing:check`.
3. `npm run release:manifest -- --notes "…"` → `latest.json`.
4. Créer la release GitHub `v<version>` avec : installateur Windows, APK
   signé, `latest.json`. Dès lors, l'app proposera la mise à jour toute
   seule aux versions antérieures.
5. Google Play (optionnel) : compte développeur (25 $ une fois), AAB signé
   (`npm run android:release`), fiche store. L'APK signé direct reste
   possible sans Play.

### 5. Transition depuis l'APK debug actuel

Un APK signé release ne peut pas mettre à jour l'APK debug installé sur ton
Xiaomi (signatures différentes) : exporter les projets (bundle de synchro),
désinstaller, installer l'APK signé, réimporter. Une seule fois.

## Limites honnêtes

- Aucune release signée n'existe encore : la mise à jour automatique répond
  « aucune release publiée » tant que l'étape 4 n'est pas faite.
- Android ne s'installe pas silencieusement (confirmation système) : c'est
  la règle Android/Play, pas un manque de l'app.
- iOS/macOS notarisé : non préparé (compte Apple Developer requis).
