# Guide de test — Xiaomi + PC + cluster (avant/après premier build)

Aucun APK/AAB/installateur n'est produit par ce guide : il sert au premier run CI
ou build local, puis à la validation sur les appareils de Lorenzo.

## 1. Avant push (local/CI)
```bash
npm ci
npm run check:prepush   # secret scan, typecheck, lint, tests, build, budget bundle
```
Vérifier : entrée ~359 Ko (gzip ~116 Ko) ou mieux, aucun secret, branche séparée,
jamais la branche du lien d'origine, pas de force-push.

## 2. Android (Xiaomi 15T Pro + 2 téléphones)
1. Installer l'APK debug du CI (ou AAB signé pour Play).
2. Premier lancement : onboarding, aide, recherche Ctrl+K (clavier) / tactile.
3. Micro : Voice Sample Lab → enregistrer, TTS FR, chop, export pads.
4. Studio : séquenceur, piano roll, pads, sampler, mixer, effets auto/manuel + verrou.
5. Arrière-plan : quitter/revenir, écran éteint 5 min, batterie/thermique notés.
6. Stockage : vérifier l'espace libre, quotas 1 To, nettoyage proposé (jamais auto).

## 3. Windows (PC faible)
1. Installer NSIS ou lancer le portable ; noter l'avertissement SmartScreen si non signé.
2. Démarrage à froid chronométré, navigation Hub→Studio→Agents→Mix.
3. Export WAV/stems, import `.beatcrew`/`.crewlink`, backup puis restauration.
4. MIDI/DAW si disponibles : notes, CC, MIDI Learn, latence ressentie.

## 4. Cluster même réseau
1. Même Wi-Fi/LAN pour PC + téléphones, isolation client du routeur désactivée.
2. Ouvrir Runtime/Cluster sur chaque appareil, activer le mode worker.
3. Détection `_crewmesh._tcp`, appairage QR/code sous 5 min, confirmation des deux côtés.
4. Lancer candidats/stems/QC en parallèle ; couper un téléphone (Wi-Fi off) :
   la tâche doit reprendre sur un nœud éligible ou échouer proprement avec journal.
5. Batterie < 25 % non branchée ou téléphone chaud : le nœud doit être exclu.
6. Noter latence, chaleur, batterie consommée ; USB tethering en secours si Wi-Fi faible.

## 5. Signature (quand Lorenzo décide)
- Android : keystore personnel sauvegardé hors dépôt, secrets CI uniquement.
- Windows : certificat EV/HSM ou Azure Artifact Signing, secrets CI uniquement.
- Ne jamais committer keystore, certificat, clé API ou mot de passe.
