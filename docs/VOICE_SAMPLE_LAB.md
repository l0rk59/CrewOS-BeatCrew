# Voice Sample Lab

Emplacement : Bibliothèque → Voice Sample Lab (`src/unified/VoiceSampleLab.tsx`,
cœur pur testé `src/unified/voiceLab.ts`).

## Fonctions

- Import voix personnelles/licenciées/domaine public (fichier audio),
  enregistrement micro (MediaRecorder, permission appareil).
- TTS français : voix système locale (Web Speech, fr-FR), Piper/Kokoro via
  CrewModel Runtime local, cloud configurable ElevenLabs / Azure / Google
  par clé personnelle en coffre (`keyref://`), quotas et licences affichés,
  aucun appel cloud automatique.
- Voix synthétiques **originales** inspirées d'archétypes cinéma/anime/
  radio/robot/conteur/tag. Aucune imitation d'acteur ou de personnage
  identifiable : les demandes d'imitation sont refusées avec redirection
  vers l'archétype de genre.
- Génération de phrases courtes, tags, intros, dialogues fictifs
  (limites de mots par type). **Pas d'atelier d'écriture de paroles.**
- Pitch, formant, vitesse, émotion ; chop sur silences, time-stretch par
  grains, détection/trim de silence, normalisation ; effets radio,
  téléphone, cinéma, anime.
- Export pads / séquenceur / SampleVault + entrée RightsLedger.

## Droits (obligatoires)

Chaque export écrit provenance, licence, consentement voix, extrait
protégé oui/non et décision commerciale dans le RightsLedger.

- Extrait film/série/anime protégé → **release monétisée bloquée** sans
  licence écrite. Import manuel seulement, avertissement affiché,
  **aucun téléchargement ni scraping d'extraits protégés**.
- Voix clonée sans consentement documenté → **bloquée en monétisé**.
- Licence non commerciale → bloquée en monétisé.
- Usage commercial non déclaré → traité non commercial par défaut.
- La création locale reste possible ; c'est la monétisation qui est gardée.

## Limites

- Le TTS système se joue mais ne s'enregistre pas directement en sample
  dans le navigateur : enregistrer au micro ou importer un fichier licencié
  pour l'export audio ; Piper/Kokoro local via runtime à valider sur
  Xiaomi/PC réels.
- Pitch/formant/time-stretch qualité sample, pas restauration studio.
- Validation micro, voix françaises installées et quotas cloud réels sur
  appareils/comptes de Lorenzo requise.
