# Audit « qu'est-ce qu'on a oublié ? » (2026-12-16)

Statuts : ✅ présent/testé · 🟡 partiel/à valider réel · ⏳ reporté avec raison.
Aucun faux fini : ce qui n'est pas prouvé reste 🟡/⏳.

| Domaine | Statut | Notes |
|---|---|---|
| Nom/logo/brand | 🟡 | « CrewOS BeatCrew » nom de travail, tokens/icônes présents ; nom commercial à choisir par Lorenzo |
| Premier morceau 5 min | ✅ | `FIRST_TRACK_5_MIN` + templates testés |
| Templates projets monde | ✅ | 8 templates (rap FR, afrobeat, maqâm, raga, latin, film, podcast, DJ) |
| Import DAW / formats ouverts | 🟡 | MIDI/WAV/stems/.beatcrew/.crewlink ; DAWproject/FLP/ALS natifs ⏳ (formats propriétaires fragiles) |
| Interop FL/Ableton/Reaper/Logic | 🟡 | Via MIDI + stems + tempo/tonalité ; test DAW réels à faire |
| Notation/partitions/tablatures/grilles | 🟡 | Piano roll + grilles d'accords ; export MusicXML/MIDI à valider |
| Accordeur/métronome/pratique/oreille | 🟡 | Métronome/EarLab présents ; accordeur micro réel à valider Xiaomi |
| Film/vidéo/timecode/Foley/jeu/podcast | 🟡 | Template film/podcast ; synchro vidéo réelle ⏳ |
| Audio spatial/binaural | ⏳ | Reporté : risque qualité/batterie, d'abord stéréo excellente |
| DJ/live/setlists | 🟡 | LivePad/template DJ ; contrôleurs réels à valider |
| Interfaces audio/ASIO/latence/Bluetooth-USB MIDI | 🟡 | Web MIDI/Electron ; ASIO natif Windows ⏳ (driver) |
| Santé auditive | 🟡 | HearingGuard ; jamais de diagnostic médical |
| Batterie/thermique | ✅/🟡 | Exclusion cluster testée ; mesures appareils réelles à faire |
| Stockage/déduplication/versioning | 🟡 | Quotas 1 To, hash, snapshots ; test grosse bibliothèque réel |
| Crash recovery/autosave | 🟡 | Autosave/journal ; test kill app réel |
| Mises à jour/rollback | 🟡 | CI/artefacts ; canal update signé ⏳ |
| Compte optionnel/privacy/RGPD/export-suppression | 🟡 | Local-first, pas de compte requis ; export/suppression à tester parcours complet |
| Télémétrie opt-in/diagnostics | 🟡 | Diagnostics expurgés ; aucune télémétrie par défaut |
| Localisation | 🟡 | FR d'abord ; voix/langues monde via TTS licenciées |
| Accessibilité | 🟡 | WCAG shell ; lecteur d'écran réel à valider |
| Support/aide/bêta/feedback | 🟡 | Aide FR intégrée ; canal bêta à choisir |
| Sécurité supply-chain/dépendances | ✅/🟡 | Secret scan, lockfile, notices tierces ; audit npm régulier en CI ⏳ |
| ISRC/UPC/métadonnées/Content ID/clearance/divulgation IA | ✅/🟡 | Validation ISRC/UPC testée, RightsLedger ; enregistrement officiel externe |
| Contrats/splits/factures/taxes | 🟡 | Career OS local ; aucun paiement/conseil fiscal automatisé |
| Éducation/communauté sans marketplace | 🟡 | EarLab/progression ; communauté hébergée ⏳ (modération) |
| Évaluation/biais culturel/explicabilité IA | ✅/🟡 | Blueprints anti-cliché, explications agents ; évaluation continue |
