// Lot fiab3 « fiabilité vécue / UX 5 onglets » : verrous sur les
// défauts prouvés par audit code — bannière audition qui promet une
// pause sans pauser, mise à jour « Fermer » qui enterre la version,
// chiffres faux aux frontières d'unités, BPM hors bornes avalé en
// silence par la capture express, lecteur qui vise hors morceau,
// goûts effacés sans confirmation ni re-rendu, actions Projet
// concurrentes, pipeline qui marque toutes les étapes « en cours ».
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatBytesFr } from '../src/ui/format';
import { barsLabel } from '../src/ui/format';
import { parseQuickIdea } from '../src/unified/shortcuts';
import { ALL_SURFACES, TABS } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('chiffres justes aux frontières', () => {
  it('formatBytesFr promeut quand l’arrondi atteint l’unité suivante', () => {
    expect(formatBytesFr(999_999)).toBe('1,0 Mo');
    expect(formatBytesFr(999_500_000)).toBe('1,00 Go');
    expect(formatBytesFr(999_499_999)).toBe('999 Mo');
    expect(formatBytesFr(1_500_000, 1)).toBe('1,5 Mo');
    expect(formatBytesFr(0)).toBe('0 ko');
    expect(formatBytesFr(Number.NaN)).toBe('0 ko');
  });
  it('barsLabel : pas exacts sous une mesure, pas de 0,06 mes. trompeur', () => {
    expect(barsLabel(1)).toBe('1 pas');
    expect(barsLabel(8)).toBe('8 pas');
    expect(barsLabel(16)).toBe('1 mes.');
    expect(barsLabel(24)).toBe('1,5 mes.');
    expect(barsLabel(0)).toBe('0 pas');
  });
  it('capture express : un BPM hors bornes reste visible dans le titre, pas avalé', () => {
    expect(parseQuickIdea('Boucle 999bpm')).toEqual({ title: 'Boucle 999bpm', bpm: undefined, mood: '' });
    expect(parseQuickIdea('Boucle 92bpm #sombre')).toEqual({ title: 'Boucle', bpm: 92, mood: 'sombre' });
    // Deux BPM : le premier gagne, le second reste visible au lieu d’écraser en silence.
    expect(parseQuickIdea('Boucle 92bpm 120bpm')?.bpm).toBe(92);
    expect(parseQuickIdea('Boucle 92bpm 120bpm')?.title).toContain('120bpm');
  });
});

describe('clics jamais mensongers ni morts', () => {
  it('bannière audition : « je fais une pause » met réellement en pause', () => {
    const src = read('src/unified/HearingBanner.tsx');
    expect(src).toContain("import('../ui/Transport')");
    expect(src).toContain('togglePlay()');
    expect(src).toContain('Pause impossible');
  });
  it('mise à jour : Fermer après installation n’enterre pas la version, busy visible', () => {
    const src = read('src/unified/UpdateBanner.tsx');
    // Le dismiss mémorisé ne vaut que pour « Plus tard », pas pour Fermer.
    expect(src).toContain('if (!done) {');
    expect(src).toContain('Mise à jour en cours…');
    expect(src).toContain('.catch(() => {');
  });
  it('lecteur : position bornée au morceau, sauts de section désactivés aux bornes', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).toContain('Math.min(Math.max(0,');
    expect(src).toContain('disabled={curIdx <= 0}');
    expect(src).toContain('disabled={curIdx >= project.sections.length - 1}');
  });
  it('goûts : effacement confirmé, compteur re-rendu, rien à effacer = désactivé', () => {
    const src = read('src/ui/views/SettingsView.tsx');
    expect(src).toContain('confirmAction(`Effacer tes ${tasteTotal} avis');
    expect(src).toContain('setTasteRev((n) => n + 1)');
    expect(src).toContain('disabled={tasteTotal === 0}');
    // Crédits illisibles : dit, pas un « … » éternel.
    expect(src).toContain('chiffre indisponible');
  });
  it('Projet : une seule action à la fois, raison dite, progression bornée, date de conflit gardée', () => {
    const src = read('src/ui/views/ProjectView.tsx');
    expect(src).toContain('busyRef.current');
    expect(src).toContain('Déjà en cours');
    expect(src).toContain('clamp(Math.round(progress * 100), 0, 100)');
    expect(src).toContain("Number.isFinite(p.conflict.savedAt)");
    expect(src).toContain('formatBytesFr(f.bytes)');
  });
  it('pipeline Créer : une seule étape « en cours », la première non faite', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).toContain('const current = busy ? steps.findIndex((s) => !s.done) : -1;');
    expect(src).not.toContain("aria-current={!s.done && busy ? 'step' : undefined}");
  });
  it('boutons toggle : type=button par défaut (jamais submit surprise), Slider factorisé', () => {
    const chip = read('src/ui/Chip.tsx');
    expect(chip).toContain('type={p.type ?? \'button\'}');
    expect(chip).toContain('export function Slider');
    expect(read('src/ui/TrackEditor.tsx')).not.toContain('export function Slider(props');
    expect(read('src/ui/Vague6Panel.tsx')).not.toContain('function Range(props');
  });
  it('crew autonome : bouton désactivé pendant le travail dit pourquoi', () => {
    const src = read('src/ui/views/AutoCrewBanner.tsx');
    expect(src).toContain("busy ? 'La crew travaille…' : 'Demander un morceau'");
    expect(src).toContain("busy ? 'La crew travaille…' : 'Réessayer'");
  });
  it('liste d’onglet vide : effacer le filtre en un tap', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    expect(chrome).toContain('Effacer le filtre');
    expect(chrome).toContain('swing ${Math.round(swing)} %'); // inf13 : seulement si projet non vide
  });
});

describe('zéro fonction perdue, tactile', () => {
  it('5 onglets, 96 surfaces intactes', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    expect(ALL_SURFACES).toHaveLength(96);
  });
  it('options a11y factorisées (une seule source coquille + menu)', () => {
    expect(read('src/unified/navigation.ts')).toContain('A11Y_OPTIONS');
    expect(read('src/unified/MobileChrome.tsx')).toContain('A11Y_OPTIONS.map');
    expect(read('src/unified/UnifiedApp.tsx')).toContain('A11Y_OPTIONS.map');
  });
  it('cibles tactiles : labels a11y ≥ 40px, lien d’évitement ≥ 40px', () => {
    const css = read('src/unified/unified.css');
    expect(css).toContain('.unified-a11y label{display:flex;gap:.5rem;align-items:center;min-height:40px');
    expect(css).not.toContain('.unified-skip:focus{min-height:24px');
    // Règle morte : min-height 40 mobile écrasé par le 44 de base plus bas.
    expect(css).not.toContain('.unified-search input{min-height:40px');
    // Cascade : la règle générique 40px ne doit plus écraser les 44/48px.
    expect(css).toContain(':where(.unified-shell button,');
    expect(css).not.toContain('.unified-shell button{min-height:40px}');
  });
});
