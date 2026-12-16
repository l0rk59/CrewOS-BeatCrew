# Suite plugins internes — références VST externes, matrice et licences

Décision Lorenzo : développer nos équivalents **internaux originaux** plutôt que
prioriser l'hébergement de plugins externes. Aucun code, preset, sample,
interface ni marque copiés. Les noms ci-dessous sont des références de
capacités à atteindre, pas des affiliations. VST externe = extension future.

## Sources consultées (2026-12-16)
- Guides de départ fournis par Lorenzo : razklinghoffer.com/best-vst-plugins,
  recordingguidebook.com/best-vst-instruments, recordingguidebook.com/best-vst-effects,
  github.com/sudara/awesome-juce, github.com/miskibin/awesome-free-vst.
- Pages/recherches officielles et revues : Xfer Serum 2 (wavetable + sample/
  multisample/granulaire/spectral), Vital (wavetable spectral-warping, source
  GPLv3 mais presets sous licence séparée sans redistribution et nom protégé),
  Spectrasonics Omnisphere 3 (hybride wavetable/granulaire/FM, très grande
  bibliothèque), Native Instruments Kontakt 8 (sampler + bibliothèques tierces,
  scripting, articulations/round-robin/legato), FabFilter Pro-Q 4 (EQ dynamique/
  spectral, phase linéaire/naturelle), Pro-C (styles, lookahead, oversampling,
  sidechain), Pro-L 2 (true-peak, oversampling, dither), Valhalla (reverb/delay
  caractère, Supermassive gratuit fermé), Soundtoys (saturation/modulation
  caractère), iZotope Ozone/Neutron/RX (mastering/mix assistés, réparation),
  Melodyne/Auto-Tune (pitch/timing note à note, correction temps réel),
  Surge XT / Dexed / Cardinal (GPL-3.0), TDR Nova/Kotelnikov (gratuits fermés,
  éditions payantes).

## Règle licences
- Propriétaires (Serum, Omnisphere, Kontakt, FabFilter, Valhalla, Soundtoys,
  iZotope, Melodyne, Auto-Tune) : étude de capacités uniquement, implémentation
  propre, aucune copie d'algorithme propriétaire, de preset, de sample ou d'UI.
- GPL-3.0 (Surge XT, Dexed, Cardinal, Vital source) : **aucun code repris** dans
  cette suite, car l'intégrer imposerait les obligations GPL à la distribution ;
  si un jour Lorenzo choisit une distribution GPL compatible, réévaluer avec
  notices. Les sons produits par ces outils restent libres d'usage musical
  selon leurs FAQ, mais nous ne les redistribuons pas.
- Préférence : implémentation propre/permissive, DSP mesuré chez nous.

## Matrice référence → capacité → notre plugin → preuve / limite
| Référence | Capacité visée | Notre plugin interne | Preuve | Limite honnête |
|---|---|---|---|---|
| Serum / Vital | wavetable, modulation visuelle, macros | Crew Wavetable + Crew Subtractive | registre typé, noyau rendu mesuré (`internalSuite.test.ts`) | pas d'éditeur wavetable graphique ni spectral-warping |
| Serum 2 / Omnisphere | granulaire, spectral, hybride, grande palette | Crew Granular, Crew Additive, Crew FM, presets blueprint | noyaux purs testés, 11 chaînes blueprint | pas de bibliothèque 14k presets, pas de spectral |
| Kontakt | multisample, articulations, round-robin, legato | Crew Sampler Pro, Piano & Cordes, Guitares, Vents, Percussions Monde | zones/articulations déclarées, licence obligatoire | pas de scripting type KSP, bibliothèques tierces non hébergées |
| Surge XT / Dexed / Cardinal | hybride profond, FM 6 opérateurs, modulaire | Crew FM, Crew Subtractive, architecture modulaire typée | paramètres bornés, automation/MIDI Learn/A-B | pas de matrice modulaire graphique type Eurorack |
| FabFilter Pro-Q | EQ dynamique/spectral, M/S, phase | Crew Dynamic EQ | détecteur enveloppe, paramètres typés | pas de phase linéaire ni spectral temps réel |
| FabFilter Pro-C / TDR Kotelnikov | compression styles, lookahead, sidechain | Crew Compressor, Crew Sidechain, Crew Gate | noyau enveloppe mesuré | styles propriétaires non reproduits |
| FabFilter Pro-L / Ozone | true-peak, oversampling, dither, mastering assisté | Crew Mastering/QC | ceiling, QC peak/crest/clipping, traduction | LUFS/true-peak approximatifs non certifiés |
| Valhalla | reverb/delay caractère, espaces | Crew Reverb, Crew Delay | convolution IR synthétique, delay feedback tempo | algorithmes propriétaires non copiés |
| Soundtoys | saturation/modulation caractère | Crew Saturation, Exciter, Chorus/Phaser/Flanger | saturation oversamplée existante | modèles analogiques approximés |
| iZotope Neutron | mix assisté, masquage, channel strip | agents auto/assisté/manuel + verrous, audit masquage/phase/mono | verrous testés, audit bonne musique | pas d'assistant ML propriétaire |
| iZotope RX | restauration bruit/clics | Crew Restoration, De-esser | de-click médian, de-noise doux testés | pas de réparation spectrale avancée |
| Melodyne / Auto-Tune | pitch/timing, formant | Crew Pitch/Formant, Crew Voice | paramètres typés, noyau borné | pas d'édition note-à-note ARA, formant simplifié |

## Preuves locales
- `src/audio/plugins/internalSuite.ts` : 29 plugins (14 instruments, 14 effets,
  1 mastering), paramètres typés bornés, automation, MIDI Learn, A/B, bypass,
  CPU/latence/oversampling estimés, presets des 11 blueprints monde.
- `src/audio/plugins/internalSuite.test.ts` : 4 tests (registre, presets,
  verrous inviolables, noyaux DSP propres et mesurés).
- UI : Bibliothèque → Plugins internes (modes auto/assisté/manuel, verrous,
  snapshots A/B, qualité mesurée proxy).
- Limite : noyaux purs mesurés, pas encore tous branchés au moteur temps réel
  de production ni validés à l'oreille ; CPU/latence estimés sauf rendu local.
