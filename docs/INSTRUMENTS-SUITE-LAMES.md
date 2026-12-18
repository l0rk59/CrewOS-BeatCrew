# Lot inst-suite — lames/lamelles : clones cassés, enregistré tôt

Base `078c164`, branche `zephyr/inst-suite`, 2026-12-18.
Recul inst3 traité : répétitions marimba/kalimba/xylophone/balafon
corrélées > 0,91. Aucun instrument déclaré au niveau sans l'oreille
de Lorenzo ; rien de ce lot n'est prouvé sur Xiaomi/PC.

## Mesures avant (base 078c164)

Corrélations entre 4 prises seedées (graines 42–45), MIDI 48/60/72,
couches 0 / 0,66 / 1 : moyennes **0,84–0,96**, paires max jusqu'à
**0,999** (doux). Le fondamental sinus dominait ; la balance des
modes seedée (inst3) ne suffisait pas.

## Ce qui change

Synthèse (`src/audio/dsp/instruments.ts`, familles ciblées only,
les autres rendus inchangés) — geste d'exécution seedé par prise,
déterministe à graine égale :

- point de frappe le long de la lame (forme de mode en
  cos(π·√ratio·x), normalisée sur le fondamental, plancher selon
  vélocité pour que le fort réveille toujours les modes supérieurs) ;
- deux polarisations du fondamental fendues de 2,5–12 cents, part
  et phase relatives seedées : le battement et l'enveloppe changent
  à chaque coup, fréquence moyenne = f0 ;
- durée de contact maillet/lame seedée (rampe d'attaque des modes,
  bruit de contact avant la lame), phase du fondamental, décroissance
  rapide (prompt) ×0,5–1,6, part lente de double décroissance ;
- dureté de contact ×0,55–1,7, décroissances des modes supérieurs
  plus dispersées, pente de brillance vélocité renforcée ;
- corps/tube/calebasse jitterés par prise (fréquences ±4 %, tube
  ±1,5 %, gains ×0,6–1,45) ;
- bruit de jeu structuré : thump grave, tok de lame en bande
  2–3×f0, kalimba = raclement d'onglet + grésillement chevalet,
  balafon = mirliton variable (bande 1,7–3,5 kHz, gain ×0,45–1,55,
  délai d'amorçage 0–12 ms, exposant d'enveloppe 1,5–2,7) ;
- normalisation RMS cible pour ces familles : la crête seule
  faisait varier le niveau perçu jusqu'à ×1,9 entre prises ;
- pool round-robin porté à **8 prises** pour ces 4 familles
  (bon marché à rendre, warm priorisé inchangé).

Enregistré (`src/packs/*`, `src/audio/banks.ts`) :

- nouveau pack **VCSL Lames** (CC0, ~120 Mo estimés d'après les
  tailles d'arbre GitHub au commit épinglé
  `dfcf4a4918771eee884b96ad4493de82ef84daf6`, même commit/licence
  que VCSL complet, LICENSE CC0 1.0 relue inst3) : marimba,
  xylophone et balafon (3 maillets), kalimbas Kenya/Tanzania,
  téléchargé automatiquement en **Essentiel**, avant le piano,
  via filtre de préfixes de chemins dans l'arbre GitHub
  (`autoGithub.pathPrefixes`, licence toujours gardée). Avant :
  ces familles n'arrivaient qu'avec les ~6 Go de VCSL, en dernier.
  VCSL complet reste planifié en Complet et retéléchargera ces
  fichiers dans son lot (~120 Mo sur ~5,9 Go).
- finder : préférence de nom + pénalité rival — marimba/balafon
  partagent le programme GM 12, kalimba/mbira le 108 ; le pack
  lames pouvait servir un balafon à une piste marimba.
- verrous manuels : un verrou posé sur le sous-ensemble survit à
  l'installation du pack complet (même chemin de preset), en plus
  de la survie réinstallation/recalibration existante.

Rejets licence (recherche 2026-12-18) : Terkelsen Marimba (aucune
licence dans le dépôt), marimba University of Iowa (pas de texte de
licence, « freely available » seulement) — non retenus.

## Mesures après

- Corrélations 8 prises (graines round-robin), MIDI 48/60/72,
  couche 0,66 : moyennes **0,39–0,66**, adjacentes **0,40–0,70**,
  adjacente max 0,85–0,95. Paire la plus proche sur 28 paires :
  0,93–0,99 (recul assumé, deux gestes peuvent se ressembler).
- Niveau des prises : RMS max/min < 1,12 (avant jusqu'à ×1,9 en
  cours de lot, avant normalisation RMS).
- Dynamique doux→fort : +4,2 dB RMS (cible commune inst3
  +2,5…+6), centroïde fort/doux ×1,10–2,7 selon prise (avant
  ×1,02–1,14 sur les graines sombres).
- Coût rendu (min de 15, machine partagée donc bruité) : après
  3,2–8,8 ms/note pour les 4 familles, toujours les moins chères
  des 35 modèles ; total 35 modèles avant/après ≈ +1 % mesuré.
  Pool 8 prises : warm budgété, prises 0 d'abord.

## Démos

`~/workspace/your_files/beat-instruments2-2026-12-18/` :
avant/après répétitions 8 prises + phrase doux/fort, partitions,
graines et gain identiques, README avec mesures et reculs.

## Limites / à valider en réel

- Téléchargement réel du pack lames (taille exacte à l'arbre,
  OPFS, CORS) non prouvé : préparé au maximum, à valider sur
  Xiaomi/PC. Taille annoncée ~120 Mo = estimation d'arbre, le
  téléchargement affiche la taille exacte dès la liste reçue.
- Qualité sonore subjective : A/B à l'oreille de Lorenzo, aucun
  instrument déclaré au niveau.
- Mbira reste hors sous-ensemble (même famille de geste que
  kalimba, corrélations non ciblées par ce lot) ; elle arrive
  avec VCSL complet.
