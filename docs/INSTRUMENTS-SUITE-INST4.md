# Lot inst4 — familles restantes, packs lames 2 + nylon, coût

Base `4f489be`, branche `zephyr/inst4`, 2026-12-18.
Aucun instrument déclaré au niveau sans l'oreille de Lorenzo ;
rien de ce lot n'est prouvé sur Xiaomi/PC (téléchargements réels,
OPFS, thermique à valider en réel).

## Diagnostic mesuré avant (base 4f489be)

35 modèles, MIDI 48/60/72, couche 0,66, 8 prises seedées :
corrélations moyennes entre prises, ratio RMS max/min entre
prises, dynamique doux→fort et centroïde d'attaque (puissance,
5-165 ms) doux→fort.

Plus clones : musicbox 0,89, saron 0,86, steelpan 0,83, wurli
0,81, mbira/gender 0,79, epiano/celesta 0,78, glockenspiel 0,76,
tubular 0,70, bell/handpan 0,69, vibraphone 0,62. (Lames du lot
précédent : 0,37-0,58, inchangées en moyenne.)
Niveau round-robin : cordes pincées/monde ×1,5-1,7 entre prises
(kora/guzheng 1,71-1,72, harpsichord/guitar 1,69) — crête
normalisée, énergie libre : le niveau sautait d'une répétition à
l'autre. Epiano ×1,43, steelpan ×1,34.

## Synthèse

- Geste d'exécution seedé (point de frappe, polarisations
  fendues dominante sur f0, contact, dureté, corps jitteré,
  bruit de jeu structuré) étendu de marimba/kalimba/xylophone/
  balafon à toutes les lames/lamelles/modalités : bell, celesta,
  musicbox, vibraphone (moteur vitesse/phase/profondeur seedés),
  steelpan, mbira (raclement + capsules seedées), saron/gender
  (geste sur le jeu ombak principal), gong, handpan,
  glockenspiel, tubular.
- Epiano/wurli : fente tine/tonebar et part seedées, dureté de
  marteau, dispersion des modes supérieurs (wurli n'avait aucun
  jitter de modes), bruit de mécanique structuré.
- Cordes pincées/monde : polarisation 2 fente/part/point
  seedés, chœurs désaccordés/balancés par prise, sympathiques
  seedées, corps jitteré.
- Normalisation RMS cible par famille (34/35 modèles, piano
  exclu : Salamander enregistré prioritaire) : niveau moyen,
  dynamique de couche (homogénéisée +2,8..+5,5 dB) et registre
  mesurés avant conservés ; seule la dispersion entre prises
  est supprimée. Cibles abaissées là où le plafond crête 0,92
  empêchait de les atteindre (bell/glockenspiel/musicbox/
  tubular/koto… : niveau moyen -1 à -2 dB contre stabilité).
- Pool round-robin 8 prises : + musicbox, mbira, saron,
  glockenspiel, celesta, steelpan (courtes/bon marché ; longues
  gender/handpan/tubular/vibraphone restent à 4, mémoire).

## Mesures après (même protocole)

Corrélations moyennes : musicbox 0,89→0,30, saron 0,86→0,43,
steelpan 0,83→0,41, wurli 0,81→0,30, mbira 0,79→0,25,
gender 0,79→0,52, epiano 0,78→0,09, celesta 0,78→0,21,
glockenspiel 0,76→0,13, tubular 0,70→0,31, bell 0,69→0,14,
handpan 0,69→0,26, vibraphone 0,62→0,24 (lames lot précédent
aussi améliorées : marimba 0,58→0,42, kalimba 0,45→0,30,
balafon 0,37→0,20, xylophone 0,49→0,33). Recul assumé : la
paire la plus proche sur 84 paires reste 0,91-0,99 selon famille
(deux gestes peuvent se ressembler), piano inchangé 0,65.
Ratio RMS entre prises : ≤1,28 partout, epiano/koto 1,30-1,32
(avant jusqu'à 1,72). Dynamique de couche : +2,8..+5,5 dB toutes
familles (test). Centroïde d'attaque fort/doux : 1,12-1,60
lames/modalités, 1,75-4,22 cordes.

## Packs enregistrés (licences relues à la source le 2026-12-18)

- **FreePats Spanish Classical Guitar** (nylon, CC0, ~5,4 Mo,
  48 notes 1 couche) en Essentiel, juste après le SF3 : LICENSE
  CC0 1.0 et README relus dans le dépôt
  `freepats/spanish-classical-guitar`, commit épinglé
  `6f4eb1b` (tête 2022-07-23). Conditions d'enregistrement
  « far from ideal » dites par l'auteur, affichées telles quelles.
- **VCSL Lames 2** (CC0, ~266 Mo) en Essentiel après vcsl-lames :
  mbiras Mavembe/dzaVadzimu + nyunga nyunga (~83 Mo),
  glockenspiel (~17 Mo), vibraphone maillets doux/dur + archet
  (~100 Mo), tubular bells 1 (~66 Mo). Même dépôt/commit épinglé
  `dfcf4a4` que VCSL, chemins et tailles de dossiers vérifiés à
  l'arbre ce jour. Pack séparé de vcsl-lames : un id déjà
  installé élargi ne se retéléchargerait jamais.
- Ordre auto Essentiel : SF3 → nylon → e-pianos → steelpan →
  lames → lames 2 → (Monde) Salamander… Zéro geste, reprise par
  fichier, quota non bloquant : mécanismes existants inchangés.
- Finder/mapping : mbira/saron/gender/gong/handpan/tanpura/
  kora/ngoni entrent dans l'enregistré-prioritaire (avant :
  synthèse forcée même pack installé) avec garde stricte de nom
  pour les programmes GM approchés — un banjo SF3 ne sert plus
  une piste oud, une kalimba ne sert plus une kora, un steelpan
  ne sert plus un handpan : mieux vaut la synthèse de la bonne
  famille que l'enregistré de la mauvaise. Rivaux finder étendus,
  mapping GM nyunga=108, saron/gender=112, gong=14, kora=108,
  qanun/ngoni/guzheng=107, tanpura=104 alignés agent↔preset.
  Étiquette source par piste existante inchangée (nom du preset
  + banque, confiance si <90 %).
- Rejets documentés : Hang FreePats CC0 (9 hauteurs ré mineur,
  autres touches silencieuses dans le SFZ : inutilisable en
  chromatique agent) ; Osiris Piano CC0 ~460 Mo (2 couches
  contre 16 Salamander, et le finder programme 0 risquerait de
  le servir par défaut à la place du meilleur piano) ; pas de
  kora/oud/sitar chromatique sous licence ouverte trouvé
  (recherche 2026-12-18) : la synthèse monde reste, dite comme
  telle. Rien n'est présenté comme installé avant téléchargement
  réel.

## Coût rendu / pool / thermique

Optimisations sans perte audible mesurée : boucles bornées au
dernier échantillon audible (finish, corps biquad, buzz monde,
trémolo vibraphone), corde KS arrêtée sous -94 dBFS, copie
source du corps bornée, chemin rapide modes sans composante
lente. Mesure entrelacée ancien/nouveau, min de 7 rondes,
35 modèles MIDI 60 : total à parité (~0 %, machine partagée très
bruitée : les valeurs absolues ne sont pas transposables au
Xiaomi). Le geste ajouté est compensé par les boucles bornées.
Pool : warm budgété inchangé, prises 0 d'abord.

## Sources (consultées 2026-12-18, aucun code/preset copié)

- VCSL CC0 et contenu (mbira/glockenspiel/vibraphone/tubular) :
  dépôt `sgossner/VCSL` à l'arbre épinglé ; https://versilian-studios.com/vcsl-keys/
- FreePats CC0, Spanish guitar et Hang : dépôt
  `freepats/spanish-classical-guitar` (LICENSE/README relus) ;
  https://freepats.zenvoid.org/licenses.html
- Karoryfer CC0 ≥2022-11-04, Osiris Piano CC0 2 couches/3 micros :
  https://www.audiartist.com/osiris-piano-free-karoryfer-sforzando-2026/
- Polarisation des cordes pincées, double décroissance,
  couplage corps : Karjalainen & Paatero,
  https://www.ee.bilkent.edu.tr/~signal/defevent/papers/cr1530.pdf ;
  Debut & Antunes 2014, https://www2.conforg.fr/cfa2014/cdrom/data/articles/000303.pdf

## Démos

`~/workspace/your_files/beat-instruments4-2026-12-18/` :
avant/après 14 familles, partitions/graines/gain identiques
(8 répétitions MIDI 60 couche 0,66 prises 0-7, phrase
60/64/67/72 doux puis fort), README honnête. Aucun binaire audio
dans le dépôt.
