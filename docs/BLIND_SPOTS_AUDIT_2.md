# Angles morts — vague 2 (2026-12-16)

✅ présent/testé · 🟡 partiel/design · ⏳ reporté avec raison. Aucun faux fini.

| Angle | Statut | Décision |
|---|---|---|
| Personas / jobs-to-be-done / tests utilisateurs | 🟡 | Lorenzo producteur mobile+PC d'abord ; tests utilisateurs réels à recruter, pas simulés |
| Modèle économique / licence open-source | ⏳ | Décision Lorenzo ; ne pas choisir de licence à sa place, dépendances GPL isolées (Piper) |
| SDK plugins VST3/CLAP/AU sandbox + latence | ⏳ | Hébergement natif risqué ; d'abord DAW bridge MIDI/stems, PluginVault inventaire |
| MIDI 2.0 / OSC / Ableton Link / MTC-SMPTE / Dante-AES67 | 🟡 | Design seulement ; Link/OSC LAN plausible, Dante = licence/matériel |
| MusicXML | 🟡 | Export notation à valider contre MuseScore/Finale |
| Comping/takes/ARA/spectral/phase alignment | 🟡 | Takes/comping studio ; ARA/spectral natif ⏳ |
| Mastering streaming/vinyl/cassette/DDP/cue | 🟡 | Cibles streaming QC approx. ; DDP/vinyl = export spécialisé ⏳ |
| OBS/live/clips verticaux/miniatures/traduction | 🟡 | PromoClipLab ; capture OBS externe, pas de streaming intégré promis |
| UI multilingue/RTL/devises | 🟡 | FR d'abord, structure i18n/RTL à prévoir avant traduction |
| Haptique/voix/gestes caméra/wearables/TV/voiture | ⏳ | Haptique mobile plausible ; caméra/wearable/TV/auto après cœur stable |
| Accessibilité motrice/visuelle/cognitive | 🟡 | Cibles/focus/reduced-motion ; alternatives drag et mode simplifié à tester |
| Sécurité mineurs / modération collab | 🟡 | Pas de communauté publique ; collab privée avec rôles, signalement à concevoir |
| Chiffrement E2E / récupération clés / téléphone perdu / rôles / audit | 🟡 | Local-first + coffre ; E2E collab et récupération = design avant code |
| Imports malveillants / prompt injection métadonnées | ✅ | `trustGuards.ts` testé : métadonnées = données, injection masquée |
| Provenance C2PA / watermark / consentement voix / model-data cards | ✅/🟡 | Consentement/provenance testés, watermark existant ; C2PA signé ⏳ |
| Énergie/carbone cluster | 🟡 | Batterie/thermique exclus ; estimation carbone indicative seulement |
| Archivage 20 ans / formats ouverts | 🟡 | WAV/MIDI/JSON/stems + hash ; éviter formats propriétaires seuls |
| Cultures : notation orale, prononciation, restrictions sacrées | ✅/🟡 | Blueprints anti-cliché ; validation par praticiens des cultures concernées |
| Éducation / curriculum | 🟡 | EarLab + parcours 5 min ; curriculum complet ⏳ |
| Posture/focus/bien-être | 🟡 | Pauses/santé auditive rappels ; aucun diagnostic |
| Incidents/status/support | 🟡 | Diagnostics expurgés ; page status seulement si service hébergé |
