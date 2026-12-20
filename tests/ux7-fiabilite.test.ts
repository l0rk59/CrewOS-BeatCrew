// Lot fiab5 « fiabilité vécue / UX 5 onglets / bundle » : verrous sur
// les défauts prouvés par audit code — écran blanc muet au boot
// (AiProvider), export lecteur sans libellé d'attente, actions projet
// concurrentes (supprimer pendant un export), liste « aucun projet »
// quand le stockage est indisponible, nom de projet vide, panneau
// genre avancé qui se rouvre tout seul, BPM résumé à 0 pendant la
// saisie, discussion muette pendant que la crew travaille, verdict
// garder/jeter en double tap concurrent, tap tempo périmé, pattern
// affiché faux dans le transport, BPM sample négatif, erreurs
// navigateur anglaises dans les messages d'écran (hors toast central),
// et CSS Studio payé dès l'écran Écouter.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorFr } from '../src/core/util';
import { ALL_SURFACES, TABS } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('boot et écrans : jamais blanc ni muet', () => {
  it('AiProvider en chargement dit ce qui se passe (pas fallback null)', () => {
    const src = read('src/unified/UnifiedApp.tsx');
    expect(src).not.toContain('<Suspense fallback={null}>');
    // inf14 : squelette Loading, texte rendu « Chargement de ton studio… »
    expect(src).toContain('Chargement de {label}');
    expect(src).toContain('<Loading label="ton studio" heading />');
  });
  it('écran paresseux mort : retour Créer sans recharger toute l’app', () => {
    const src = read('src/ui/App.tsx');
    expect(src).toContain("setView('agents')");
    expect(src).toContain('Retour à Créer');
  });
});

describe('lecteur premier : exports honnêtes', () => {
  it('le libellé d’attente export est visible, erreur non-Error dite en FR', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).toContain("busyKind === 'wav' ? busy");
    expect(src).toContain("busyKind === 'mp3' ? busy");
    expect(src).not.toContain('(e as Error).message');
    expect(src).toContain('errorFr(e)');
  });
});

describe('projets : pas d’action concurrente, pas de faux vide', () => {
  it('import/ouvrir/supprimer/récupérer désactivés pendant une action', () => {
    const src = read('src/ui/views/ProjectView.tsx');
    // Les 3 imports + filigrane + ouvrir + récupérer + supprimer :
    // avant, seul l’export était gardé, supprimer contournait run().
    expect(src.match(/disabled=\{!!busy\}/g)?.length ?? 0).toBeGreaterThanOrEqual(8);
    expect(src).not.toContain('(e as Error).message');
  });
  it('stockage indisponible ≠ aucun projet ; nom vide restauré', () => {
    const src = read('src/ui/views/ProjectView.tsx');
    expect(src).toContain('Stockage local indisponible');
    expect(src).toContain('Morceau sans titre');
  });
});

describe('Créer : panneau avancé et chiffres justes', () => {
  it('genre avancé : ouverture contrôlée par l’utilisateur, pas par sub', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).not.toContain('open={!!sub || styleLocked}');
    expect(src).toContain('advOpen');
  });
  it('BPM manuel résumé borné pendant la saisie (jamais 0 / NaN)', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).toContain('bpmShown');
    expect(src).not.toContain("`${bpm} BPM`");
  });
  it('discussion : envoi pendant busy dit pourquoi, anticipation gardée', () => {
    const src = read('src/ui/views/CrewChat.tsx');
    expect(src).toContain('La crew travaille : ton message partira');
    expect(src).toContain('errorFr(e)');
    expect(src).toContain('Rien retenu pour l’instant');
  });
});

describe('garder / jeter : un seul verdict, pas de course', () => {
  it('bannière crew : actions désactivées pendant l’action en vol', () => {
    const src = read('src/ui/views/AutoCrewBanner.tsx');
    expect(src).toContain('pending');
    expect(src.match(/disabled=\{pending\}/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(src).toContain('errorFr(e)');
  });
});

describe('transport : chiffres vrais', () => {
  it('tap tempo périmé effacé, pattern hors liste dit vrai', () => {
    const src = read('src/unified/MobileChrome.tsx');
    expect(src).toContain('setTapCount(0)');
    expect(src).toContain('patterns.some((pt) => pt.id === patternId)');
  });
  it('BPM sample borné 30–300, jamais négatif dans l’étirement', () => {
    const src = read('src/ui/views/SamplerView.tsx');
    expect(src).toContain('clamp(Math.round(sampleBpm), 30, 300)'); // lot inf12 : clamp unique, même borne
  });
});

describe('erreurs d’écran en français (hors toast central)', () => {
  it('plus aucun e.message brut affiché dans les surfaces', () => {
    const files = [
      'src/crewos/apps/AiGateway.tsx', 'src/crewos/apps/CollabPanel.tsx',
      'src/crewos/apps/ExecutorPanels.tsx', 'src/crewos/apps/LiveModulePanels.tsx',
      'src/crewos/apps/PhaseModules.tsx', 'src/crewos/apps/SampleVault.tsx',
      'src/crewos/apps/SealedBackupPanel.tsx', 'src/crewos/apps/SyncBridge.tsx',
      'src/crewos/apps/shared.tsx', 'src/localai/LocalAiPanel.tsx',
      'src/packs/PacksPanel.tsx', 'src/ui/Pts2Panel.tsx',
      'src/ui/views/CrewOSView.tsx', 'src/ui/views/LessonsPanel.tsx',
      'src/ui/views/MixerView.tsx', 'src/ui/views/SettingsView.tsx',
      'src/ui/views/StudioOSView.tsx', 'src/ui/views/VersionsLiveView.tsx',
      'src/unified/AutoDownloadBanner.tsx', 'src/unified/UpdateBanner.tsx',
      'src/unified/VoiceSampleLab.tsx',
    ];
    for (const f of files) {
      const src = read(f);
      expect(src, f).not.toMatch(/instanceof Error \? (e|err)\.message/);
      expect(src, f).not.toMatch(/instanceof Error\?(e|err)\.message/);
    }
  });
  it('errorFr garde le français métier, traduit le navigateur', () => {
    expect(errorFr(new Error('Failed to fetch'))).toContain('réseau');
    expect(errorFr(new Error('Sauvegarde refusée : quota dépassé'))).toContain('Sauvegarde refusée');
  });
});

describe('bundle : CSS Studio hors graphe initial, zéro fonction perdue', () => {
  it('styles studio-only chargés avec BeatCrewApp, pas dans l’entrée', () => {
    expect(existsSync(join(process.cwd(), 'src/ui/studio.css'))).toBe(true);
    const entry = read('src/ui/styles.css');
    expect(entry).not.toContain('.step {');
    expect(entry).not.toContain('.pad {');
    expect(entry).not.toContain('.strip {');
    // Le premier écran garde boutons, seg du lecteur et toasts.
    expect(entry).toContain('.btn {');
    expect(entry).toContain('.seg button');
    expect(entry).toContain('.toasts {');
    const studio = read('src/ui/studio.css');
    expect(studio).toContain('.step {');
    expect(studio).toContain('.pad {');
    expect(read('src/ui/App.tsx')).toContain("import './studio.css'");
  });
  it('5 onglets, 96 surfaces intactes', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    expect(ALL_SURFACES).toHaveLength(96);
  });
});
