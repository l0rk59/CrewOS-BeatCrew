# Penser comme une major : la chaîne de valeur et le business de BeatCrew

Une major (Universal, Sony, Warner) ne vend pas seulement des disques : elle trouve, développe, enregistre, protège, distribue, promeut et exploite de la musique. Ce document applique cette chaîne de valeur à deux sujets : **les beats que les utilisateurs font avec BeatCrew**, et **BeatCrew lui-même en tant que produit**.

## Partie 1 : la chaîne de valeur, appliquée aux beats

| Étape d'une major | Ce qu'elle fait | Ce que BeatCrew fait aujourd'hui | Ce qui reste à faire |
|---|---|---|---|
| A&R | Repère un talent, choisit les titres, fixe une direction | Visio écrit la direction et rend un verdict d'A&R à chaque beat ; Critik note harmonie, basse, arrangement, groove | Comparer un beat à une référence importée par l'utilisateur (tempo, tonalité, densité, loudness) |
| Production | Producteur, arrangeur, musiciens, studio | L'équipe d'agents, de la grille au mastering ; tout reste modifiable | Enregistrement de voix avec placement, autotune, comping |
| Ingénierie du son | Mix, mastering, formats | Mix à l'écoute, mastering à la loudness du style, export WAV 24 bits, stems, MIDI | Préréglage « streaming » (-14 LUFS intégrés, -1 dBTP) à côté du préréglage « beat » |
| Édition (publishing) | Déclare et collecte les droits d'auteur de la composition | Les projets gardent la trace des choix humains | Feuille de déclaration (titre, auteurs, parts) prête pour la Sacem ou un éditeur |
| Droits voisins (master) | Possède l'enregistrement, gère les ISRC | Les exports portent titre, logiciel, date et mention IA | Saisie de l'ISRC et du nom d'artiste à l'export |
| Distribution | Envoie aux plateformes avec les métadonnées | Exports compatibles avec tous les distributeurs | Fiche de métadonnées : BPM, tonalité, ambiance, crédits, mention IA (standard DDEX) |
| Marketing | Visuels, extraits, playlists, réseaux | Noms de beats générés, captures d'écran | Extraits de 15 et 30 secondes pour TikTok et Reels, pochette, vidéo de visualisation |
| Licences (sync, beats) | Vend des droits d'utilisation | — | Modèles de contrats de licence de beat (voir plus bas) |
| Données | Écoutes, tendances, retours | Les notes de Critik | Apprendre les goûts de l'utilisateur (« j'aime » / « j'aime pas ») |

### Les droits sur un beat, en bref

- **Deux droits distincts.** La composition (mélodie, harmonie, paroles) relève du droit d'auteur, géré en France par la Sacem. L'enregistrement (le master) relève des droits voisins du producteur phonographique, gérés par la SCPP ou la SPPF.
- **Le beat vendu à un rappeur.** Le beatmaker reste coauteur de la musique. Le contrat précise la part d'édition (souvent 50 % musique / 50 % paroles) et les droits sur le master.
- **Les licences de beats** suivent un usage établi :
  - **lease** (non exclusive, WAV ou MP3 + stems), plafonnée en ventes et en streams, sans revente du beat ;
  - **exclusive** : le beat est retiré de la vente et le producteur garde ses droits d'auteur ;
  - **gratuit avec tag** : une voix « prod by » sur le beat, pour la promotion.
- **IA et droits** : une œuvre faite *avec* l'assistance d'une IA peut être protégée si la part créative essentielle est humaine ; un contenu généré à 100 % ne l'est pas. BeatCrew pousse donc l'utilisateur à diriger, choisir et retoucher, et garde la trace de ces étapes. Détails : `docs/JURIDIQUE.md`.

### La check-list de sortie d'un beat

1. **Son** : loudness du style (beat) ou -14 LUFS intégrés et -1 dBTP (streaming) ; pas d'écrêtage ; écoute en mono (les basses doivent tenir).
2. **Fichiers** : WAV 24 bits, stems nommés, MIDI, projet `.beatcrew` (preuve des étapes de création).
3. **Métadonnées** : titre, BPM, tonalité, auteurs, mention « assisté par IA ».
4. **Droits** : aucun sample tiers (les disques du digger sont synthétisés), contrat écrit pour chaque licence.
5. **Plateformes** : déclarer l'assistance IA au distributeur ; ne pas publier en masse des variantes quasi identiques (filtres anti-spam de Spotify).
6. **Promotion** : extrait accrocheur (le refrain), visuel, tags (style, ambiance, tempo).

## Partie 2 : BeatCrew en tant que produit

### Positionnement

Les grands logiciels (FL Studio, Ableton, Logic) sont complets mais demandent des années d'apprentissage ; leurs assistants IA répondent à des questions ou créent des pistes à la demande. Suno et Udio génèrent des morceaux finis, mais en audio figé, avec des droits limités.

BeatCrew se place entre les deux : **une équipe d'agents qui compose comme des professionnels, en parties éditables** (notes, sons, mix), sur téléphone et sur PC, hors ligne et gratuitement pour les agents locaux. L'utilisateur reste l'auteur : il dirige, choisit et retouche.

| | BeatCrew | Suno / Udio | FL Studio, Ableton, Logic |
|---|---|---|---|
| Résultat | Projet multipiste éditable (MIDI, sons, mix) | Audio figé | Projet éditable, fait à la main |
| Contrôle créatif | Brief, puis toutes les parties | Prompt, variations | Total, mais tout est manuel |
| Hors ligne | Oui (agents locaux) | Non | Oui |
| Mobile | Android | Web, apps | FL Mobile, iPad (Logic) |
| Droits | À l'utilisateur, dans la mesure permise par la loi | Selon le forfait | À l'utilisateur |

### Modèle économique proposé

| Offre | Contenu | Prix indicatif |
|---|---|---|
| **Gratuit** | Agents locaux, 15 styles, export WAV et MIDI, projets illimités | 0 € |
| **Pro** (achat unique ou abonnement) | Stems, export 24 bits, packs de lanes (sous-styles) supplémentaires, instruments modélisés supplémentaires, préréglages de master, modèles de contrats de beat | 49 € une fois, ou 4,99 €/mois |
| **Équipe Claude** | L'utilisateur apporte sa clé API (aucune marge, aucun stockage côté éditeur) ; plus tard, un forfait de crédits géré | Coût réel de l'API |
| **Éducation** | Licences pour écoles de musique (la fiche DA et les verdicts de Critik expliquent les choix musicaux) | Par établissement |

Points d'attention :

- Le coût du mode Claude dépend du modèle et de la longueur des échanges ; l'app affiche déjà l'usage en tokens et une estimation du coût. Avec une clé fournie par l'utilisateur, l'éditeur n'a ni coût variable ni donnée à protéger.
- Les packs de sons payants n'ont de sens que s'ils sont synthétisés ou sous licence claire.
- Pas de dark patterns : pas de compte obligatoire, pas de crédits qui expirent.

### Mise sur le marché

1. **Démo web** (déjà en ligne en privé) : la porte d'entrée sans installation.
2. **Google Play** en accès anticipé, puis production (App Bundle signé, fiche « Sécurité des données »).
3. **Windows** : installeur signé, puis Microsoft Store ou winget.
4. **Communauté** : défis « fais un beat en 60 secondes », partage d'extraits, retours intégrés dans l'app.
5. **Contenu** : tutoriels qui s'appuient sur la fiche DA (« pourquoi ce beat sonne drill »).

### Indicateurs à suivre (opt-in, anonymes)

- Beats générés par utilisateur actif, part de beats retouchés à la main, part de beats exportés.
- Notes moyennes de Critik par style (régression = bug musical).
- Temps de génération par appareil, crashs.
- Rétention à J1, J7, J30.

### Risques

| Risque | Parade |
|---|---|
| Beats perçus comme génériques | Lanes, apprentissage des goûts, contrôle total de l'utilisateur, évaluation continue (`docs/EVALUATION.md`) |
| Évolution du droit de l'IA | Marquage dès la v1, veille juridique, aucun contenu tiers |
| Dépendance à une API d'IA | Agents locaux complets ; Claude en option |
| Concurrence des DAW qui ajoutent de l'IA | Mobile, hors ligne, pédagogie, prix |
| Plateformes qui filtrent les contenus IA | Mention IA honnête, outils pour retravailler les beats, pas de publication en masse |
