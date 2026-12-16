# Banque de sons + plugins vérité — vague 4

Inventaire mesuré avant/après (tests `tests/vague4-banque-plugins.test.ts`,
empreinte spectrale anti-doublon incluse). Aucun fichier audio embarqué :
tout est synthèse/modélisation locale, import SF2/SF3 toujours possible
en plus. **Modélisation ≠ instrument enregistré** : les mécanismes sont
distincts et mesurés, le jugement final reste l'oreille de Lorenzo sur
Xiaomi/PC réels.

## Inventaire

| Banque | Avant | Après |
| --- | ---: | ---: |
| Presets mélodiques | 42 | **63** |
| Modèles physiques | 18 | **34** |
| Timbres spectraux | 16 | **18** |
| Presets de basse | 13 | **17** |
| Types de drums | 22 | **40** |
| Fichiers audio embarqués | 0 | 0 |

Nouveaux modèles (mécanisme propre, pas des renommages) : oud
(double-cordes), qanun (triples), sitar et tanpura (chevalet jawari +
cordes sympathiques), kora, ngoni (buzz), guzheng, balafon (mirliton),
mbira, saron/gender/gong (paires ombak), handpan (modes 1:2:3),
xylophone, glockenspiel, tubular. Presets en plus : `organfull`
(timbre `organ-full` enfin branché), `choirmorph` (morphing de voyelle
ah→ou/ee), `stringmachine`, `supersawcurve`, `fmkeys`.

Percussions articulées : darbuka dum/tek/ka, tabla dayan/bayan
(modes harmoniques chargés / grave modulé), djembé bass/tone/slap,
cajón bass/slap + palmas, timbale, agogô, güiro (raclement), shekere
(graines), riq (peau + cymbalettes), conga slap/muted. Les blueprints
monde répartissent leurs couches perc/shaker sur ces frappes réelles.

Basses : `pickbass` (médiator), `mutedbass` (paume), `logfm` (log drum
FM inharmonique), `808par` (saturation parallèle, sub propre intact).

## Branchements agents

- Harpe et harmonica entrent dans les palettes de direction, avec les
  nouveaux presets monde selon les lanes.
- Choix d'instrument **scoré** (registre, masquage spectral/registre,
  diversité de famille, goût, ambiance), journalisé dans la direction.
- Blueprints monde : chaque instrument a son modèle (oud→oud,
  sitar→sitar, saron/gender/gong distincts…), doublure de sommet par
  tradition, basses idiomatiques (pick/mutée/log FM).
- **Ornements rendus** : meend/gamaka/slide/glissando en courbe de
  cents, mordent/rolls/cuts/crans/trilles/appoggiature/kan en notes de
  grâce, rasgueado étalé par rang de hauteur, tremolo AM, vibrato
  tardif — scheduler commun, donc live = export.
- **Macros famille** Brillance/Corps/Attaque/Buzz-Espace posées par les
  agents, verrouillables une à une dans l'éditeur de piste ; un
  verrou manuel n'est jamais retouché par les agents.

## Plugins vérité

- **Aucun paramètre muet** : retours reverb/delay partagés pilotés par
  les plugins attachés (decay, pré-delay, damping, ducking, division,
  feedback, low-cut, sorties ; priorité manuelle/verrouillée sinon
  première attachée, journalisée), dynamic-EQ réel (bande parallèle
  compressée réinjectée signée, seuil branché, piste et master),
  spatial monoBelow/rotation, mastering loudness (gain pré-limiteur,
  approx. étiquetée), sampler round-robin déterministe + decay/sustain,
  exciter mix, modulation feedback.
- **Matrice piste/master explicite** : choix dans l'UI quand les deux
  sont possibles, refus expliqué sinon ; placements impossibles des
  anciens projets ignorés et journalisés par le graphe.
- **Conflits de nœuds** : gains de sortie dédiés par plugin, priorité
  explicite « premier attaché gagne » par AudioParam avec journal,
  transient vs compresseur et glue mastering vs compresseur arbitrés.
  Un plugin attaché prime sur le réglage mixer/master du même nœud
  jusqu'à son détachement, qui restaure les réglages du projet.
- **Chaînes agents** : effets/mastering attachés automatiquement par
  rôle et style (blueprint > genre) dans le pipeline auto, sans doublon
  ni écrasement d'un plugin manuel/bypassé. Les instruments plugins ne
  sont pas imposés (ils remplaceraient la voix de la direction).
- L'UI étiquette et désactive tout paramètre non branché (il n'en reste
  aucun dans la suite actuelle).

## Bundle

Plafonds inchangés, repassés en dessous : entrée 388 Ko (gzip 124),
graphe initial 465 Ko (gzip 138), total 2 775 Ko (gzip 881) pour des
plafonds de 420/140, 490/155 et 2 950/910 Ko. Leviers : constantes
légères pour casser les imports statiques de l'entrée, données
entraînées encodées sans perte (bitstreams), et remplacement de zod
(~90 Ko embarqués pour 18 schémas d'outils Claude) par un mini-schéma
interne à surface identique (JSON Schemas des outils inchangés, hors
maximum implicite des entiers).

## Limites honnêtes

- Modélisation physique ≠ instrument enregistré : jawari, ombak,
  mirliton et articulations sont des mécanismes approchés, à valider à
  l'oreille (A/B) par Lorenzo.
- Le round-robin sampler varie la lecture d'un même sample (micro-
  désaccord/niveau/départ), ce n'est pas un multisample enregistré.
- La cible loudness du mastering est un gain pré-limiteur approximatif,
  pas une mesure LUFS certifiée.
- Validations réelles restantes : Xiaomi 15T Pro, PC, cluster,
  DAW/MIDI/micro/voix, OAuth Spotify personnel, quotas cloud, signature.
