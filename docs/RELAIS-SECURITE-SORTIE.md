# Relais, sécurité, sortie pro — vague infinité, lot C

## État honnête

**Aucun serveur n'est déployé, aucun compte n'existe, rien ne part vers
internet.** Le transport réel d'aujourd'hui reste le bundle fichier
(`docs/COLLABORATION.md`). Ce lot prépare tout ce qui peut l'être sans
hébergement : protocole v2 complet, client, noyau serveur, chiffrement,
file offline, conflits — testés en local client ↔ noyau. Le jour où
Lorenzo héberge le noyau (recette ci-dessous) et colle l'URL https dans
l'app, la synchro collab devient automatique zéro geste. Ces modules ne
sont pas encore branchés à l'UI (choix du lot : ne pas toucher aux
écrans pendant que d'autres lots y travaillent) ; ils sont importables
tels quels par SyncBridge.

## Relais v2 (`src/collab/relay.ts` + `src/collab/relay-core.ts`)

### Chiffrement de bout en bout

- Chaque version DAG voyage dans une enveloppe AES-256-GCM sous une clé
  de projet (256 bits aléatoires) que le relais ne voit jamais.
- Le relais ne connaît que : `projectId`, `versionId` (hash), `scope`
  (`project`|`collab`, lié par l'AAD — mentir dessus casse le GCM),
  taille, ordre d'arrivée. Contenu, noms, commentaires, samples :
  illisibles pour lui. Un relais compromis peut retenir des enveloppes,
  pas les lire ni les altérer sans détection (GCM + SHA-256 du DAG).
- Clé partageable : emballée (HKDF + AES-GCM) sous le jeton
  d'invitation pour l'invité ; empreinte courte vérifiable de vive voix.
  Variante passphrase (PBKDF2 600 000) pour les appareils de Lorenzo —
  plus faible si la passphrase est devinable, l'UI devra le dire.

### Protocole

| Route | Auth | Rôle minimal | Corps / réponse |
| --- | --- | --- | --- |
| `GET /v2/capabilities` | — | — | `{protocol:2, e2ee:true, presence, maxEnvelopeBytes, maxBatch}` |
| `POST /v2/projects/:id/envelopes` | Bearer | commentateur (scope collab) / éditeur | `{envelopes}` → `{accepted[], duplicates[]}` idempotent |
| `GET /v2/projects/:id/envelopes?cursor=&limit=` | Bearer | lecteur | `{envelopes, nextCursor, hasMore}` curseur seq reprenable |
| `POST /v2/projects/:id/presence` | Bearer | lecteur | heartbeat TTL 45 s, rôle pris du jeton |

- Jetons stockés en SHA-256 uniquement, rôle + expiration, révocables.
  Aucune route d'inscription : les salons se créent côté hébergeur.
- Limites : enveloppe ≤ 16 Mo, lot ≤ 100, quota par projet, débit par
  jeton. Les gros samples passent par bundle fichier (dit dans l'erreur).

### File offline et conflits (automatique)

- `RelayOutbox` persistante : déduplication, accusés mémorisés, backoff
  exponentiel + jitter déterministe, lettre morte après 12 échecs
  (relançable), sérialisation validée à la relecture.
- `relaySyncE2EE` : pull paginé déchiffré + vérifié + fusionné ; fil de
  commentaires concurrent fusionné tout seul (union, rien perdu) et
  remis en file ; conflit de projet conservé (deux têtes, tête affichée
  déterministe nommée dans le rapport, la prochaine retouche fusionne).

### Recette d'hébergement (quand Lorenzo le décidera)

1. Petit hébergeur HTTPS au choix (VPS, Fly.io, Cloudflare Workers…).
   Aucun compte n'a été créé par ce lot.
2. Servir `RelayCore.handle()` derrière un adaptateur HTTP d'une
   vingtaine de lignes (traduire méthode/chemin/en-têtes/corps JSON),
   TLS obligatoire (le client refuse http hors localhost).
3. Persister `core.serialize()` après chaque écriture (fichier ou KV),
   recharger au démarrage avec `RelayCore.restore()`.
4. Créer le salon : `core.createRoom(projectId, jetonPropriétaire)`,
   puis `core.addToken(...)` par invité — jetons transmis en privé,
   jamais par le relais lui-même.
5. Coller l'URL dans l'app ; vérifier l'empreinte de clé de vive voix.

## Sécurité / sauvegarde (`src/sync/sealed-backup.ts`)

- **Enveloppe scellée à double ouverture** : clé de données aléatoire
  emballée sous la passphrase (PBKDF2 600 000) ET sous un code de
  secours généré (160 bits, alphabet Crockford groupé + checksum,
  confusions O/0 et I/1 tolérées). Passphrase oubliée ≠ tout perdu si le
  code est gardé ailleurs. Les deux perdus = irrécupérable, dit
  franchement. Changement de passphrase = ré-emballage (le code de
  secours est alors à régénérer, dit dans l'étiquette).
- **Force de passphrase** estimée (entropie + motifs faibles) avant export.
- **Chaîne de snapshots** chaînée par hash : altération ou trou détecté
  et localisé. **Rétention** grand-père/père/fils automatique (7 jours /
  4 semaines / 6 mois) qui ne supprime jamais la plus récente ni la
  dernière vérifiée — plan rendu, rien effacé sans l'appelant.
- **Restauration à blanc** : nouveautés, doublons, rejets, conflits et
  poids calculés avant toute écriture.
- **Santé de sauvegarde** : verdict automatique (à jour / à refaire /
  critique / jamais) pour relancer sans que Lorenzo y pense.

## Sortie pro, côté données (`src/release/distributor.ts`)

- Validation UPC-A / EAN-13 par clé de contrôle (jamais de code fabriqué).
- Profils de livraison génériques (streaming standard/express, vente
  directe, archive) — repères du marché, **pas** les conditions
  contractuelles d'un distributeur nommé ; aucun prix promis.
- Verdicts loudness par plateforme depuis la mesure réelle : gain de
  normalisation estimé, hausse plafonnée par le true-peak, risque
  d'encodage nommé.
- Rétroplanning automatique (master figé → dépôt → pitch → pré-save →
  promo → sortie → bilan J+7) ; échéance passée dite, pas maquillée.
- Paquet de métadonnées structuré à recopier (inspiré DDEX, pas un
  fichier DDEX officiel — dit dans le paquet). Instrumental : langue
  `zxx`, aucune parole, mention IA déclarée.

## Radio / cours / signature, côté données (`src/integration/session-data.ts`)

- Radio : bilan de session depuis l'historique réel (taux gardé,
  diversité de genres par entropie, série de gardés), arc d'énergie de
  session déterministe (ouverture → montée → pic → respiration → final).
- Cours : maîtrise par métier depuis les interactions réelles avec les
  leçons, répétition espacée 1/3/7/21 jours, prochain focus conseillé.
- Signature : 6 presets de départ dosables, distance, mélange, détection
  de dérive entre le profil (verrouillé ou non) et les morceaux gardés —
  signalée, jamais corrigée seule contre un verrou.

## Reste à valider en réel (avec Lorenzo)

- Hébergement effectif du relais (compte, URL, TLS) puis synchro
  Xiaomi ↔ PC par le relais sur le vrai réseau.
- Branchement UI (SyncBridge) : URL du relais, empreinte de clé, état de
  la file, code de secours affiché une fois à l'export scellé.
- Conditions réelles du distributeur choisi vs profils génériques.

## Branchement UI + extensions (vague infinité, lot B relais)

**Toujours aucun serveur déployé, aucun compte, rien ne part vers
internet sans URL+jeton+clé collés par Lorenzo.** Ce lot branche les
écrans sur les modules du lot C, préparés au maximum sans hébergement :

- **Relais E2EE** (`src/crewos/apps/RelayPanel.tsx`, dans SyncBridge) :
  état honnête en tête (« non configuré — aucun serveur déployé »,
  « à tester », « en ligne » seulement après vraie réponse capacités,
  injoignable, file en attente, lettres mortes), URL https + jeton,
  clé de projet aléatoire ou dérivée de passphrase avec empreinte
  vérifiable de vive voix, appairage/invitation par code
  `crewos-relais-…` (rôle, expiration 14 jours, clé emballée sous le
  jeton, empreinte contrôlée à l'acceptation — refus si discordance),
  file d'attente visible (en attente, prochain réessai, lettres mortes
  relançables), présence éphémère, erreurs traduites en français
  actionnable. Logique pure testée : `src/collab/relay-ui.ts` ;
  pont données : `src/state/relay-bridge.ts` (versions DAG IndexedDB,
  application par le chemin d'import bundle éprouvé, synchro
  automatique zéro geste toutes les 90 s quand configuré, aucun appel
  réseau sinon). Secrets : coffre système si présent, sinon mémoire de
  session dite à l'écran — jamais en clair dans localStorage ; la file
  persistée ne contient que des enveloppes chiffrées.
- **Sauvegarde scellée** (`SealedBackupPanel.tsx`) : export double
  ouverture avec force de passphrase et code de secours affiché une
  fois, inventaire d'enveloppe sans secret, restauration à blanc
  (dry-run) avant écriture, copies 3-2-1, rotation conseillée
  (`src/sync/sealed-extensions.ts`).
- **Sortie pro** (`ProOutputPanel.tsx`, dans ReleaseDeck) : profils de
  livraison, contrôle calculé, verdicts plateformes depuis la mesure,
  rétroplanning + choix de date (vendredi tenable), fiche pitch sans
  paroles, paquet métadonnées zxx. Extensions album entier :
  préflight multi-titres, paquet album (`src/release/pro-extensions.ts`).
- **Album** (`src/agents/album-extensions.ts`) : critique
  d'enchaînement (tempo/tonique/énergie), échange conseillé hors
  ouverture/clôture/interludes, plan de transitions crossfade/gapless
  (dit dans le bilan d'export ZIP), reprise de clôture, édition
  prolongée bonus — plans exécutables par les agents.
- **A/B multi-rounds** (`src/agents/blind-ab-extensions.ts`) : série
  serrée → prolongation +2 bornée à 9 proposée en fin de série,
  apprentissage par axe de challenger, prochain axe jamais répété,
  garde-fou fatigue 12 rounds/session.

### Reste à valider en réel (avec Lorenzo)

- Hébergement du relais puis appairage Xiaomi ↔ PC et synchro auto sur
  le vrai réseau ; jetons créés côté hébergeur (l'app ne peut pas les
  créer à la place du serveur, dit dans l'écran).
- Rendu mobile/PC des trois panneaux sur ses appareils (captures).
- Export scellé puis restauration à blanc sur un fichier réel.
