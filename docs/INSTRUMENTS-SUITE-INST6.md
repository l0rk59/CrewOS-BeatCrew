# Lot inst6 — reprise directe, SHA du cache, tailles mesurées, ombak gestué

Base `5ced69e`, branche `zephyr/inst6`, 2026-12-18.
Aucun instrument déclaré au niveau sans l'oreille de Lorenzo ;
rien de ce lot n'est prouvé sur Xiaomi/PC (téléchargements réels,
OPFS, thermique à valider en réel). Aucun binaire audio commité.

## Vérification des packs épinglés (requêtes légères, 2026-12-18)

- Les 21 commits épinglés (catalogue + kits Karoryfer) existent
  toujours sur GitHub (HEAD page commit, 200 × 21).
- MuseScore General SF3 : HEAD sur le miroir officiel
  ftp.osuosl.org — Content-Length 39 900 972 = taille épinglée,
  `Accept-Ranges: bytes` (la reprise ci-dessous est donc réelle).
- Tailles d'arbre GitHub mesurées (fichiers gardés par le filtre
  du téléchargeur) : Spanish Classical Guitar 5 373 338 o
  (annoncé ~5,4 Mo), Swirly Drums 1 821 419 720 o et Frankensnare
  359 077 429 o (annoncés 0 = non mesurés jusqu'ici : la bannière
  n'avait aucun total et l'avertissement quota ne pouvait pas
  partir). Licences CC0 1.0 relues dans le fichier `license` des
  deux dépôts Karoryfer et `LICENSE` de FreePats, au commit épinglé.
- Black and Blue Basses reste non mesuré : le quota API GitHub
  anonyme (60/h/IP partagée) s'est épuisé pendant l'audit — c'est
  exactement le cas que le message de quota ci-dessous rend
  lisible. Forfait prudent 1 Go conservé, dit comme forfait.
  `karoryfer-kits` = 2,18 Go mesurés + 1 Go de forfait ;
  palier Complet inchangé à ~14,6 Go.

## Fiabilité des téléchargements

- **Direct SF2/SF3 reprenable** (`fetchDirectBank`) : avant, le
  SF3 MuseScore (~40 Mo, premier enregistré de l'Essentiel) était
  un fetch unique en RAM, sans reprise ni vérification de taille —
  coupure à 90 % = repart de zéro, flux tronqué proprement =
  échec de parseur sans cause dite. Maintenant : partiel OPFS
  `dl-<packId>/`, reprise Range prouvée par Content-Range
  (416/206 mensonger = repart de zéro), 3 tentatives, pause
  coopérative entre morceaux, taille finale vérifiée à l'octet
  près quand épinglée, cache nettoyé après succès. Sans OPFS :
  repli RAM avec tentatives + même vérification, pas de reprise
  (dit honnêtement).
- **SHA du cache GitHub déjà complet** : un fichier en cache à la
  bonne taille — ou un `.part` arrivé à la taille officielle —
  était cru sur parole. Cache corrompu à taille égale (crash,
  éviction partielle) = sample faux installé en silence ou échec
  d'installation sans réparation possible. Maintenant vérifié en
  flux contre le SHA du blob Git quand il est connu ; corrompu =
  jeté et retéléchargé. Sans SHA/lecture en flux : non vérifié,
  pas prétendu.
- **Quota API GitHub** : le message dit quand ça rouvre
  (`Retry-After` / `x-ratelimit-reset`) au lieu d'un échec sec.
- Attente entre tentatives GitHub rendue annulable (avant : la
  pause/annulation attendait la fin du sleep).

Inchangés : quota navigateur jamais bloquant à tort (persist +
avertissement), bascule `.part` sans perte, verrous manuels,
enregistré 100 % quand un pack couvre la famille, étiquettes
source (enregistré + confiance / synthèse / repli dit).

## Modélisation (familles sans pack enregistré chromatique libre)

Diagnostic avant (MIDI 60, couche 0,66, 8 prises) : gender 0,63,
ngoni 0,60, sitar 0,52, saron 0,50, tanpura 0,47, oud 0,35 de
corrélation moyenne entre prises.

- **Ombak gestué** (gender/saron/gong) : le jeu désaccordé reçoit
  son propre geste seedé (fente ±35 %, balance 0,42-0,68,
  polarisations des deux jeux) au lieu d'être identique à chaque
  prise. Après : gender 0,38, saron 0,26, gong 0,18. Cible RMS
  gender abaissée de 1,2 dB : le fort butait sur le plafond crête
  et la dynamique doux→fort tombait à ~2,0-2,6 dB ; revenue à
  ~3,2 dB mesurés.
- **Cordes du monde** (oud/qanun/sitar/tanpura/kora/ngoni/
  guzheng) : caisse jitterée par prise (fréquences ±3,5 %, gains),
  buzz/jawari seedés (drive, seuil, part du fondamental),
  excitation plus large (point de pincement ±0,045, brillance
  ×0,7-1,35), bruit de jeu structuré (raclement de corde + toc de
  caisse, ∝ vélocité). Après : oud 0,31, qanun 0,16, kora 0,21,
  guzheng 0,23, tanpura 0,46, sitar 0,51, ngoni 0,60 (recul
  assumé : le buzz verrouille la forme d'onde ; une 2e
  polarisation KS essayée remontait la corrélation, retirée).
  Pool ngoni élargi à 8 prises (court, cycle de répétition plus
  long). Ratios RMS entre prises ≤ 1,10, dynamiques 2,8-4,7 dB.

## Coût rendu / thermique

Aucun balayage pleine longueur ajouté (bruits bornés à l'attaque,
boucles existantes inchangées). Rendu mesuré machine partagée :
saron ~18 ms/note, ngoni ~27, oud ~32, gender ~44, sitar ~55 —
ordres de grandeur, pas transposables au Xiaomi. Warm budgété et
prises 0 d'abord inchangés ; pool gender long reste à 4.

## Démos

`~/workspace/your_files/beat-instruments5-2026-12-18/` :
avant/après gender, saron, ngoni, sitar, tanpura, oud — mêmes
partitions/graines/gain (8 répétitions MIDI 60 + phrase doux/fort),
README honnête. Aucun binaire audio dans le dépôt.

## Reste à valider en réel (Xiaomi/PC)

Téléchargement SF3 réel avec coupure/reprise, OPFS partiel et
bascule, quota WebView vs 1 To, packs GitHub réels (dont Swirly
1,82 Go), thermique du warm, verdict d'oreille sur les démos et
sur l'enregistré installé. Black and Blue Basses à mesurer quand
le quota API GitHub le permettra.
