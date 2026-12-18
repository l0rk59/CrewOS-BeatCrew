// Clés localStorage du pont goût — module LÉGER (vague 4 bundle) :
// le store CrewOS d'entrée écrit le miroir, la logique de mapping
// (genres, blueprints, seed Spotify) vit dans taste-bridge.ts paresseux.
/** Miroir localStorage de learning.taste écrit par le store CrewOS. */
export const LEARNING_TASTE_KEY = 'crewos.learning-taste.v1';
/** Drapeau « seed de premier lancement déjà appliqué ». */
export const TASTE_SEED_KEY = 'beatcrew.taste-seed.v1';
/** Goût BeatCrew (verdicts garder/jeter, retouches, A/B, signature). */
export const TASTE_KEY = 'beatcrew.taste';
/** Historique d'axes des séries A/B aveugles (apprentissage par axe). */
export const BLIND_AXIS_HISTORY_KEY = 'beatcrew.blind-axis-history';
/** Rack d'effets (verrous de Lorenzo + corrections manuelles apprises).
 * Clé dupliquée ici en module léger pour la sauvegarde totale sans
 * tirer effects-rack.ts (genres/sous-genres) dans le chunk backup ;
 * effects-rack.ts reste la source du comportement. */
export const EFFECTS_RACK_KEY = 'beatcrew.effects-rack.v1';
/** Mémoire THE Brain Studio OS (épisodique/sémantique/goût contextuel). */
export const THE_BRAIN_KEY = 'beatcrew.the-brain.v1';
