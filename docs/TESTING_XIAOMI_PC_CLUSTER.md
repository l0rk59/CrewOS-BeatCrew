# Guide de test réel — Xiaomi + PC + cluster + DAW/MIDI + Spotify

Aucun APK/AAB/installateur n'est produit par ce guide : il sert au premier run CI
ou build local, puis à la validation sur les appareils de Lorenzo.

## État honnête avant test (2026-12-16)

- **Cluster = simulation étiquetée + client transport réel non validé sur
  appareils.** L'ordonnanceur, l'éligibilité (batterie/thermique/heartbeat)
  et le failover borné à 3 tentatives restent une simulation
  (`simulateCluster()`/`defaultMeshNodes()`, nœuds `simulated`). Depuis la
  vague 3, un **client** WebSocket LAN appairé existe (enveloppes HMAC,
  expiration, anti-replay, heartbeat, file/checkpoints, reconnexion
  bornée), testé en mocks seulement. Il n'y a **ni serveur/pair CrewMesh
  livré, ni découverte mDNS** (pont natif `CrewMeshDiscovery` absent,
  statut affiché), ni appairage effectif validé. Ne pas conclure
  « cluster validé » depuis l'écran.
- **Runtime modèles = catalogue + états honnêtes.** Aucun modèle
  GGUF/ONNX/LiteRT/ExecuTorch n'est téléchargé, chargé ni exécuté sans
  pont natif `CrewModelRuntime` sondé prêt (absent dans cette version) ;
  WASM/WebGPU détectés ne valent pas moteur. Capacités navigateur
  inconnues = inconnues (pas de RAM/stockage inventés).
- **Spotify = OAuth PKCE codé, non validé avec le compte personnel.**
  Aucun audio Spotify, métadonnées seulement ; 401/429 remontent en erreur
  explicite (pas de bibliothèque « vide » silencieuse).
- **Cloud musique = catalogue/quotas déclarés.** Aucun quota gratuit n'est
  garanti ; vérifier plan et licence au moment de l'usage.
- **BackupMesh chiffré = backup complet** (workspace + audio, AES-GCM,
  passphrase 8+ caractères), aligné sur SyncBridge. Les anciens exports
  chiffrés métadonnées-seules sont signalés « sans audio » à la restauration.
  Le snapshot interne, lui, ne contient que l'état.

## 1. Avant push (local/CI)

```bash
npm ci
npm run check:prepush   # secret scan, typecheck, lint, tests, build, budget bundle
```

Vérifier : taille d'entrée mesurée par le build du jour (ne pas recopier un
chiffre ancien), aucun secret, branche séparée, jamais la branche du lien
d'origine, pas de force-push.

## 2. Android (Xiaomi 15T Pro + 2 téléphones)

1. Installer l'APK debug du CI (ou AAB signé pour Play). Noter version Android,
   espace libre réel, batterie de départ.
2. Premier lancement : onboarding, aide, recherche tactile, navigation
   Hub → Studio → Agents → Mix sans crash.
3. Micro : Voice Sample Lab → enregistrer, TTS FR, chop, export pads ;
   refuser la permission micro une fois et vérifier le message d'erreur.
4. Studio : séquenceur, piano roll, pads, sampler, mixer, effets
   auto/assisté/manuel + verrou (le verrou ne doit jamais être écrasé).
5. Musique du monde : briefs maqâm (microtons audibles), raga/tala, clave,
   aksak 7/8, amapiano ; vérifier cycle et provenance affichés.
6. Arrière-plan : quitter/revenir, écran éteint 5 min, appel entrant,
   batterie/thermique notés ; aucune perte de projet.
7. Stockage : quotas 1 To, nettoyage proposé (jamais auto), gros import
   sample puis backup complet chiffré → restauration sur le 2e téléphone,
   audio présent et lisible. Tester aussi une mauvaise passphrase (refus
   propre, état inchangé) et un ancien export métadonnées (avertissement
   « sans audio » avant restauration).

## 3. Windows (PC faible)

1. Installer NSIS ou lancer le portable ; noter l'avertissement SmartScreen
   si non signé.
2. Démarrage à froid chronométré, navigation complète, mémoire utilisée.
3. Export WAV/stems/MIDI, import `.beatcrew`/`.crewlink`, backup complet
   chiffré puis restauration ; vérifier les stems dans un lecteur externe.
4. Hors ligne total (mode avion) : production locale, agents intégrés,
   aucun appel réseau bloquant.

## 4. DAW / MIDI (PC + clavier/contrôleur si disponibles)

1. Export MIDI d'un projet maqâm/aksak : ouvrir dans le DAW, vérifier
   pitch-bend microtonal, longueur de cycle (14 pas aksak, compás 24),
   vélocités et noms de pistes.
2. Stems WAV : alignement au sample près sur la grille du DAW, pas de
   décalage d'intro, ceiling respecté.
3. MIDI Learn / contrôleur : mapping, latence ressentie, déconnexion/
   reconnexion à chaud, conflits de raccourcis notés.
4. Horloge MIDI/sync si le DAW le permet : dérive sur 5 minutes notée.
   Sans matériel, cocher « non testé » — ne pas valider sur la seule
   présence du code.

## 5. Spotify (compte personnel de Lorenzo)

1. Créer l'app Spotify Developer, redirect URI exacte (HTTPS ou scheme app),
   scopes minimaux demandés par l'écran.
2. Connexion PKCE complète, retour callback, profil de goût construit depuis
   top/récents (métadonnées seulement).
3. Révoquer l'accès côté Spotify puis relancer : erreur 401 explicite et
   proposition de reconnexion, pas un profil vide silencieux.
4. Vérifier qu'aucun token n'apparaît dans un export/backup/diagnostic.

## 6. Cluster même réseau — client livré, pair/serveur et mDNS à valider

État code : client WebSocket LAN appairé livré et testé en mocks
(Studio OS → « transport LAN réel »). Manquent : un pair/serveur parlant
le protocole v2 (enveloppes HMAC, voir
`src/integration/cluster-transport.ts`), la découverte mDNS native
(`_crewmesh._tcp` via plugin `CrewMeshDiscovery`, absent → saisie
manuelle de l'URL), l'exécution distante de tâches et l'arrière-plan
Android. Permissions actuelles : `INTERNET`, `ACCESS_NETWORK_STATE`,
`CHANGE_WIFI_MULTICAST_STATE` ; targetSdk 37 exigera
`ACCESS_LOCAL_NETWORK` (runtime) ou le picker système quand le pont
mDNS existera. `ws://` peut être bloqué par Android/WebView
(cleartext/mixed content) : tester aussi `wss://` certificat valide.

1. Même Wi-Fi/LAN pour PC + téléphones, isolation client du routeur désactivée.
2. Démarrer le pair/serveur de test, renseigner URL LAN, identifiants,
   code confirmé et secret partagé (16+ caractères, hors bande) des deux
   côtés ; vérifier `awaiting-peer` puis `paired-online` seulement après
   hello signé. Mauvais secret/code, enveloppe expirée ou rejouée = refus
   journalisé, jamais d'état appairé.
3. Envoyer le checkpoint signé de test, vérifier ack et checkpoint côté
   pair ; couper le Wi-Fi du pair : heartbeat timeout, reconnexion
   bornée, tâche non ackée remise en file puis renvoyée après
   ré-appairage, max 3 tentatives.
4. Batterie < 25 % non branchée ou téléphone chaud : nœud exclu des tâches
   lourdes (ordonnanceur). Horloge d'un téléphone décalée : enveloppe
   future rejetée.
5. Noter latence, chaleur, batterie consommée ; USB tethering en secours.
   Vérifier que le secret n'apparaît ni dans les logs, ni dans un
   export/backup, ni après redémarrage de l'app.

## 7. Runtime modèles et cloud (opt-in)

1. Modèle local : consentement, licence affichée, hash SHA-256 vérifié,
   taille/RAM réelles du Xiaomi ; modèle à licence « selon modèle » jamais
   utilisé pour une release monétisée sans vérification.
2. Cloud : un job instrumental par fournisseur configuré, quota avant/après
   relevé dans la console du fournisseur, provenance RightsLedger remplie.
3. Couper le réseau pendant un job : fallback local proposé, aucun retry
   en boucle.

## 8. Signature (quand Lorenzo décide)

- Android : keystore personnel sauvegardé hors dépôt, secrets CI uniquement.
- Windows : certificat EV/HSM ou Azure Artifact Signing, secrets CI uniquement.
- Ne jamais committer keystore, certificat, clé API ou mot de passe.

## 9. Tableau de résultats à remplir (un par session)

| Date | Appareil/OS | Build | Test | Résultat | Mesures (temps/batterie/latence) | Bug/lien |
|---|---|---|---|---|---|---|
|  | Xiaomi 15T Pro |  |  | ☐ OK ☐ KO ☐ non testé |  |  |
|  | PC Windows |  |  | ☐ OK ☐ KO ☐ non testé |  |  |
|  | Téléphone 2 |  |  | ☐ OK ☐ KO ☐ non testé |  |  |
|  | DAW/MIDI |  |  | ☐ OK ☐ KO ☐ non testé |  |  |
|  | Spotify OAuth |  |  | ☐ OK ☐ KO ☐ non testé |  |  |
|  | Cluster LAN |  | client livré, pair/mDNS natif requis | ☐ non testé |  |  |

Critère go/no-go release : aucun KO sur perte de données (backup/restauration,
arrière-plan), micro, export WAV/stems/MIDI ; le reste peut partir en
« connu, documenté » si Lorenzo l'accepte explicitement.
