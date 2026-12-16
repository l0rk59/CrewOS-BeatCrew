# Vision produit, design et musique du monde

## Vision
Une seule application local-first pour composer, se souvenir, apprendre et publier :
BeatCrew (studio), CrewOS (second cerveau), THE Brain (agents). Le goût Spotify de
Lorenzo (rap FR mélancolique) est un profil parmi d'autres, jamais le centre obligatoire.

## Musique du monde, respectueusement
GenreAtlas, THE Brain, agents, presets et instruments couvrent : Afrique
(afrobeat/amapiano), Maghreb/Moyen-Orient (maqâm, microtonalité), Inde (raga/tala),
Asie de l'Est, Amérique latine/Caraïbes (clave, montuno, dancehall), flamenco,
celtique, balkan (mesures asymétriques), jazz, classique, électronique, rock, pop,
R&B et hip-hop mondial. Règles : contexte et provenance affichés, ressources
licenciées, aucun cliché, aucune appropriation sacrée, tempéraments et
micro-intervalles respectés quand la tradition l'exige (pas de 12-TET forcé).
Blueprints de départ : `src/unified/musicBlueprints.ts`.

## Design system (shell unifié)
- Couleurs : fond nuit `#0b0e16`, surface `#12151f`, bordure `#2b3247`,
  texte `#eef1f6`, secondaire `#c7cedd`, accent violet `#5b4bdb`,
  turquoise `#2dd4bf`, or `#f5c542`. Contrastes vérifiés pour le texte principal.
- Formes : cartes 16-20 px, boutons pilule, cibles tactiles 44 px.
- Motion : micro-interactions 160 ms, visualiseur canvas léger (pas de WebGL par
  défaut : batterie/PC faible), coupé si `prefers-reduced-motion` ou onglet masqué.
- Ergonomie : tactile Xiaomi, clavier PC (Ctrl+K, Alt+1…9, Échap), aide FR,
  onboarding, états chargement/vide/erreur annoncés.
- 3D/WebGPU : seulement en option budgétée avec fallback canvas/2D, jamais requise
  pour composer (voir `docs/RESEARCH_NOTES.md`).

## Rôles couverts dans ce perfectionnement
Produit, UX/ergonomie, UI/motion, front/mobile/desktop, architecture local-first,
audio/DSP, IA/agents, données/sécurité, QA/CI, accessibilité, licences, docs/support.
Limites honnêtes : validation appareils réels, lecteur d'écran, A/B sonore et
premier run CI restent à faire par Lorenzo sur Xiaomi/PC/cluster.
