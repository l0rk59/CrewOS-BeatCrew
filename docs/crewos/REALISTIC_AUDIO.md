# Realistic Audio Engine — CrewOS

Réalisme instrumental hybride, 100 % local par défaut, sans modèle externe
requis et sans voix chantée/paroles (exclusion Lorenzo).

## Moteurs (`src/core/realisticAudio.ts`)
- **Modélisation physique** : corde pincée Karplus-Strong (guitare/basse/piano),
  membrane modale (drums/808), colonne d'air + souffle (bois/cuivres).
- **Multisamples licenciés** : zones note/vélocité, round-robin sans répétition
  immédiate, articulations ; zones non commerciales exclues des releases
  monétisées. Stockage froid 1 To, licence dans RightsLedger.
- **Humanisation** déterministe (timing, vélocité, durée) bornée.
- **Convolution** : réponses impulsionnelles synthétiques d'espaces, mix wet/dry.
- **Neural DSP léger** : MLP tanh intégré (saturation type ampli), variantes
  ONNX opt-in via CrewModel Runtime.
- **Rendu hybride MIDI → meilleur moteur** : `chooseRenderEngine` arbitre
  multisample/physique/synthèse/cluster/cloud selon instrument, licence,
  qualité et disponibilité.
- **QC** : peak, RMS, crest, DC, clipping, zero-crossing ; score de réalisme
  proxy (couches RR/vélocités/articulations/humanisation/convolution/QC).

## Limites honnêtes
Approche du réalisme instrumental, pas un enregistrement humain. Qualité
finale à valider en A/B aveugle par Lorenzo (casque/enceintes/Xiaomi/voiture).
