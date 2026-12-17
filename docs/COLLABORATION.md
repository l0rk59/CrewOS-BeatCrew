# Collaboration CrewOS + BeatCrew (point 5)

## Ce qui marche aujourd'hui (réel, testé)

- **Partage ciblé d'un projet** : bundle fichier contenant uniquement les
  versions DAG du projet, son fil de commentaires et ses samples référencés
  (`src/collab/collab.ts`, `db.exportCollabBundle`). Même format et checksum
  SHA-256 que la synchro vague 2 ; l'import fusionne sans écraser, conflits
  conservés, rien perdu.
- **Invitations** : lien `beatcrew://invite/…` avec rôle (éditeur /
  commentateur / lecteur), jeton aléatoire, expiration (14 jours par défaut)
  et checksum d'intégrité. Seul le propriétaire peut inviter. Honnêteté : le
  checksum prouve que le code n'a pas été altéré, pas l'identité de
  l'émetteur ; le lien ne contient pas le projet, il voyage avec le bundle.
- **Commentaires timeline** : ancrage par pas du morceau (suit le tempo) et/ou
  secondes, piste optionnelle, réponses, résolution. Le fil est une entité
  DAG (`collab:<projectId>`) ; deux fils concurrents fusionnent par union
  (commentaires et réponses), aucun retour perdu.
- **Rôles appliqués dans l'app** : lecteur = lecture seule (commentaire
  refusé), commentateur = commentaires, éditeur = projet + commentaires.
  Limite honnête : sans serveur, un rôle est une règle d'app locale, pas une
  barrière cryptographique contre quelqu'un qui modifierait les fichiers.

UI : SyncBridge → « Collaboration ». Automatique : la fusion, les conflits
et la résolution de tête ne demandent aucun geste ; seuls l'envoi du bundle
et du lien sont des gestes (canal au choix de Lorenzo).

## Ce qui est préparé mais PAS déployé : le relais

Aucun serveur de collaboration n'est hébergé à ce jour. Le client
(`HttpRelayTransport`, `relaySyncRound`) est écrit et testé contre un faux
relais ; il ne s'active qu'avec une URL https configurée. Protocole attendu
du relais (à héberger par Lorenzo, ex. petit VPS ou service gratuit) :

| Route | Corps | Réponse |
| --- | --- | --- |
| `POST /v1/projects/:id/versions/pull` | `{ knownIds: string[] }`, `Authorization: Bearer <jeton d'invitation>` | `{ versions: SyncVersion[] }` (celles inconnues du client) |
| `POST /v1/projects/:id/versions` | `{ versions: SyncVersion[] }`, même auth | `{ accepted: number }` |

Le relais n'a qu'à stocker des versions immuables adressées par contenu et
vérifier le jeton/rôle : toute l'intégrité (SHA-256) et la fusion restent
côté client, donc un relais compromis ne peut pas altérer un projet sans
que les versions soient rejetées. Temps réel (curseurs, présence) : non
préparé, à ouvrir comme extension quand le relais existera.

## Extensions ouvertes par cette livraison

1. Relais hébergé → synchro collab automatique zéro geste (client prêt).
2. Présence/curseurs temps réel par-dessus le relais (WebSocket).
3. Commentaires ancrés sur une note/clip précis (l'ancrage piste existe).
4. Agents relisant les commentaires ouverts et proposant la correction
   (entraînement : le fil devient un signal de goût par projet).
5. Droits/splits (point 6) alimentés par les membres du fil.

## Relais v2 chiffré (vague infinité, lot C)

Protocole v2 de bout en bout (enveloppes AES-256-GCM, file offline,
conflits automatiques), noyau serveur prêt à héberger et recette :
`docs/RELAIS-SECURITE-SORTIE.md`. Toujours aucun serveur déployé.
