import { useEffect, useMemo, useState } from 'react';
import { errorFr } from '../../core/util';
import { UxHead } from '../StudioHero';
import { samples, SampleStore } from '../../audio/samples';
import { encodeWav } from '../../audio/dsp/wav';
import {
  agentTaskToBriefText,
  applyArrangementToProject,
  applyModuleNotesToProject,
  applyPatchToProject,
  applyTransitionToProject,
  arrangementSections,
  bytesToBase64,
  createCrewLinkBundle,
  CREW_MODULE_COLLECTIONS,
  CREW_MODULE_INFO,
  CREWLINK_LIMITS,
  decodeCrewSampleAudio,
  grooveProjectPatch,
  grooveToBriefText,
  grooveToProject,
  ideaToBriefText,
  ideaToProject,
  missionToBriefText,
  missionView,
  mixCheckToBriefText,
  moduleDataSummary,
  moduleMetadataTitle,
  moduleNotes,
  moduleProjectPatch,
  moduleToBriefText,
  noteToBriefText,
  parseCrewKey,
  parseCrewLink,
  parseCrewLinkText,
  rightsAlerts,
  rightsAlertText,
  safeCrewSampleId,
  serializeCrewLink,
  snapshotFromProject,
  snapshotToText,
  summarizeCrewLink,
  type CrewGroove,
  type CrewIdea,
  type CrewLinkBundle,
  type CrewModuleCollection,
  type CrewModuleEntity,
  type ModuleApplyResult,
  type CrewSnapshot,
} from '../../integration/crewos';
import {
  AI_ASK_HONEST_NOTE,
  aiChat,
  isLocalAiEndpoint,
  routeAiTask,
  type AiSensitivity,
} from '../../integration/ai-gateway';
import { APP_VERSION, confirmAction, DEMO, pickFile, saveFile } from '../../platform';
import { exportProjectFile, safeName } from '../../state/files';
import { applyCrewTaste, loadTaste, openProject, saveNow } from '../../state/session';
import { useStore } from '../../state/store';
import { loadLocalJson, loadLocalText, persistLocal, removeLocal, reportStorageFailure } from '../../state/storage-alerts';
import { quarantineRaw } from '../../state/quarantine';
import { Icon } from '../Icon';

const INBOX_KEY = 'beatcrew.crewos.inbox.v1';
const APPLIED_KEY = 'beatcrew.crewos.applied-taste.v1';

function bundleIdentity(bundle: CrewLinkBundle): string {
  const s = summarizeCrewLink(bundle);
  return [bundle.source.app, bundle.exportedAt, s.projects, s.samples, s.ideas, s.notes, s.agentTasks, s.feedback, s.mixChecks, s.grooves, s.rights, s.snapshots, s.moduleTotal, s.agentMissions].join('|');
}

function stripAudio(bundle: CrewLinkBundle): CrewLinkBundle {
  return parseCrewLink({
    ...bundle,
    entities: {
      ...bundle.entities,
      samples: bundle.entities.samples.map(({ audio: _audio, ...sample }) => sample),
    },
  });
}

function loadInbox(): CrewLinkBundle | null {
  const raw = loadLocalJson<unknown>(INBOX_KEY, null, { label: 'l’inbox CrewOS CrewLink' });
  if (!raw) return null;
  try {
    return parseCrewLink(raw);
  } catch {
    // JSON lisible mais bundle invalide : quarantaine + alerte, pas de perte muette.
    const kept = quarantineRaw(INBOX_KEY, JSON.stringify(raw), 'Bundle CrewLink inbox invalide à la relecture.');
    reportStorageFailure('l’inbox CrewOS CrewLink',
      kept ? 'Bundle invalide mis en quarantaine.' : 'Bundle invalide, quarantaine impossible (quota).');
    return null;
  }
}

function persistInbox(bundle: CrewLinkBundle | null): void {
  // Échec quota = alerte visible ; l'inbox reste en mémoire pour la session.
  if (bundle) persistLocal(INBOX_KEY, serializeCrewLink(stripAudio(bundle)), 'l’inbox CrewOS CrewLink');
  else removeLocal(INBOX_KEY, 'l’inbox CrewOS CrewLink');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const FLOWS: Array<[string, string]> = [
  ['SampleVault', 'Samples, BPM, tonalités et tags entrent dans la bibliothèque du sampler.'],
  ['IdeaCatcher', 'Une idée devient un nouveau projet ou un brief prérempli pour les agents.'],
  ['MindCrew', 'Notes et liens du second cerveau deviennent du contexte de brief.'],
  ['AgentHub', 'Tâches et résultats arrivent en inbox, réutilisables par l’équipe BeatCrew.'],
  ['ReleaseDeck', 'Sorties et statuts sont visibles ici ; le projet repart avec son état.'],
  ['EarLab', 'Le feedback d’écoute et le goût partagé nourrissent les prochaines directions.'],
  ['MixCheck', 'Mesures et checklist d’écoute deviennent un brief de correction pour les agents.'],
  ['GrooveDNA', 'Un groove reçu s’applique au projet (tempo, swing) ou démarre un nouveau projet.'],
  ['RightsLedger', 'Droits non cleared : alerte visible avant tout export ou release.'],
  ['TimeCapsule', 'Snapshot de métadonnées du projet, visible et exportable, sans audio.'],
  ['Stems · Collab · Listings', 'Stems, collaborations (mapping LivePad affiché, jamais piloté à distance), listings et enregistrements de terrain reçus en métadonnées.'],
  ['Phase 3 · DrumLab, ChordForge, MIDIForge, PatchVault…', 'Kits, progressions, chops, patterns MIDI, clips promo, battles, patches, références, sessions d’écoute, plugins et jams : brief agents, tempo/notes applicables avec confirmation, métadonnées copiables.'],
  ['Phase 4 · BassLab, ArrangementMap, MelodyLab…', 'Basses, arrangements, transitions, recherches, modèles, backups (métadonnées), mélodies, textures, vinyle, réparations, pochettes, métadonnées et atlas de genres.'],
  ['Phase 5 · AgentOS', 'Missions agents avec plan, débat, audit et budget : brief BeatCrew prérempli, et retour feedback + métriques du projet dans l’export CrewLink.'],
  ['Phase 6 · Plateforme', 'LAN/deep links, DAW Bridge, MIDI Learn, automation, temps réel, sync licensing, voix, live, SDK, Spotify TasteBridge et ressources gratuites en collections CrewLink validées.'],
  ['Phase 7 · Signature', 'Signature Sound, Originality Guard, Xiaomi Control, carrière, audience, visuels, rendu distribué, bandmates, Listening Worlds, Legacy Vault, contrôleurs et Open Crew.'],
  ['Autonomous + Local Intelligence', 'Les 12 agents peuvent enchaîner des missions bornées selon goût/projet/qualité, avec outils permissionnés, critique, budgets, journal et rollback ; modèle local ouvert + RAG + outils déterministes.'],
];

export function CrewOSView() {
  const project = useStore((s) => s.project);
  const settings = useStore((s) => s.settings);
  useStore((s) => s.sampleRev);
  const toast = useStore.getState().toast;
  const [bundle, setBundle] = useState<CrewLinkBundle | null>(() => loadInbox());
  const [report, setReport] = useState('');
  const [busy, setBusy] = useState('');
  const [includeAudio, setIncludeAudio] = useState(false);
  const [appliedTaste, setAppliedTaste] = useState<string>(() =>
    loadLocalText(APPLIED_KEY, '', 'le marqueur de goût CrewOS appliqué'));
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiSensitivity, setAiSensitivity] = useState<AiSensitivity>('personal');
  const [aiHeavy, setAiHeavy] = useState(false);
  const [aiResult, setAiResult] = useState<{ text: string; provenance: string } | null>(null);
  const [aiAsk, setAiAsk] = useState('');
  // Modèle embarqué opt-in (Qwen2.5 0.5B, runtime ONNX dans l'app) :
  // sondé réel, compte comme local pour le routage, usages bornés.
  const [embeddedQwen, setEmbeddedQwen] = useState(false);
  useEffect(() => {
    let alive = true;
    void import('../../localai/tasks')
      .then((m) => m.embeddedQwenReady())
      .then((ready) => { if (alive) setEmbeddedQwen(ready); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const library = samples.list();
  const summary = useMemo(() => (bundle ? summarizeCrewLink(bundle) : null), [bundle]);
  const tasteApplied = !!bundle && appliedTaste === bundleIdentity(bundle);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(errorFr(e), 'error');
    } finally {
      setBusy('');
    }
  };

  const alerts = bundle ? rightsAlerts(bundle, project.id) : [];
  const confirmRights = (action: string): boolean => {
    if (!alerts.length) return true;
    return confirmAction(`${rightsAlertText(alerts)}\n\n${action} quand même ?`);
  };

  const exportCrewLink = () => {
    if (!confirmRights('Exporter vers CrewOS')) return;
    void run('Export CrewLink…', async () => {
      const entries = samples.entries();
      const text = serializeCrewLink(createCrewLinkBundle({
        project,
        samples: entries.map((e) => ({
          ...e.meta,
          ...(includeAudio ? { audioBase64: bytesToBase64(encodeWav(e.data, 16)) } : {}),
        })),
        taste: loadTaste(),
        version: APP_VERSION,
        activity: [{ type: 'project-export', text: `Projet « ${project.name} » exporté vers CrewOS`, createdAt: new Date().toISOString() }],
        // Le ledger et les métadonnées phase 2 reçus repartent vers CrewOS,
        // revalidés à la sérialisation ; snapshot/groove/MixCheck du projet
        // courant sont générés par createCrewLinkBundle.
        phase2: bundle ? {
          mixChecks: bundle.entities.mixChecks,
          grooves: bundle.entities.grooves,
          fieldRecordings: bundle.entities.fieldRecordings,
          rights: bundle.entities.rights,
          stems: bundle.entities.stems,
          collab: bundle.entities.collab,
          listings: bundle.entities.listings,
          snapshots: bundle.entities.snapshots,
        } : undefined,
        // Collections phases 3 à 7 reçues : renvoyées revalidées ; les
        // missions déclenchent le retour rapport + feedback/métriques.
        modules: bundle
          ? Object.fromEntries(CREW_MODULE_COLLECTIONS.map((c) => [c, bundle.entities[c]]))
          : undefined,
      }));
      const where = await saveFile(`${safeName(project.name)}.crewlink.json`, new TextEncoder().encode(text), 'application/json');
      if (where) toast(`Bundle CrewLink ${where} : projet, snapshot, groove, arrangement, métadonnées, kit, ${entries.length} sample(s)${includeAudio ? ' avec audio' : ' en métadonnées'}, goût partagé${bundle && summary && summary.agentMissions ? ', retour de mission avec métriques' : ''}. Aucun secret.`);
    });
  };

  const importBundle = () => run('Import CrewLink…', async () => {
    const files = await pickFile('.crewlink.json,.json,application/json');
    const file = files[0];
    if (!file) return;
    if (file.size > CREWLINK_LIMITS.fileBytes) {
      throw new Error(`« ${file.name} » est trop lourd pour un bundle CrewLink (maximum ${Math.round(CREWLINK_LIMITS.fileBytes / 1024 / 1024)} Mo).`);
    }
    const parsed = parseCrewLinkText(await file.text());
    const s = summarizeCrewLink(parsed);
    setBundle(parsed);
    persistInbox(parsed);
    const receivedAlerts = rightsAlerts(parsed);
    setReport(
      `Reçu de ${parsed.source.app} : ${s.ideas} idée(s), ${s.samples} sample(s) (${s.samplesWithAudio} avec audio, ${s.sampleReferences} référence(s) à transférer), ` +
      `${s.notes} note(s), ${s.agentTasks} tâche(s) agent, ${s.releases} release(s), ${s.feedback} feedback(s), ` +
      `${s.mixChecks} MixCheck(s), ${s.grooves} groove(s), ${s.fieldRecordings} enregistrement(s) de terrain, ${s.rights} droit(s), ` +
      `${s.stems} stem(s), ${s.collab} collaboration(s), ${s.listings} listing(s), ${s.snapshots} snapshot(s), ` +
      `${s.moduleTotal} entité(s) phases 3 à 7 (dont ${s.agentMissions} mission(s) AgentOS)${s.hasTaste ? ', profil de goût inclus' : ''}. ` +
      `Rien n’a été appliqué automatiquement.${receivedAlerts.length ? ` ${rightsAlertText(receivedAlerts)}` : ''}`,
    );
    toast('Bundle CrewOS reçu dans l’inbox.');
  });

  const importSamples = () => {
    if (!bundle) return;
    void run('Import des samples…', async () => {
      let imported = 0;
      let skipped = 0;
      const refused: string[] = [];
      for (const sample of bundle.entities.samples) {
        if (!sample.audio) { skipped++; continue; }
        try {
          const data = decodeCrewSampleAudio(sample);
          if (!data) { skipped++; continue; }
          const wantedId = safeCrewSampleId(sample.id);
          if (wantedId && samples.has(wantedId)) { skipped++; continue; }
          samples.add(data, {
            ...(wantedId ? { id: wantedId } : {}),
            name: sample.name,
            source: 'import',
            bpm: sample.bpm,
            key: sample.key,
          });
          imported++;
        } catch (e) {
          refused.push(errorFr(e));
        }
      }
      setReport(
        `${imported} sample(s) ajouté(s) à la bibliothèque BeatCrew, ${skipped} déjà présent(s) ou sans audio (références SampleVault à transférer).` +
        (refused.length ? ` Refusés : ${refused.join(' ')}` : ''),
      );
      if (imported) toast(`${imported} sample(s) CrewOS dans le sampler.`);
    });
  };

  const applyTaste = () => {
    if (!bundle || tasteApplied) return;
    const applied = applyCrewTaste(bundle.taste, bundle.entities.feedback);
    if (applied < 0) {
      // Non marqué comme appliqué : réessayable après libération d'espace.
      toast('Stockage plein : goût CrewOS non sauvegardé, bundle non marqué comme appliqué — réessaie après avoir libéré de l’espace.');
      return;
    }
    const identity = bundleIdentity(bundle);
    setAppliedTaste(identity);
    persistLocal(APPLIED_KEY, identity, 'le marqueur de goût CrewOS appliqué');
    toast(applied ? 'Goût et feedback CrewOS fusionnés avec ceux de BeatCrew.' : 'Aucun goût exploitable dans ce bundle.');
  };

  const briefToAgents = (prompt: string, idea?: Pick<CrewIdea, 'genre' | 'mood' | 'bpm' | 'key'>) => {
    useStore.getState().setPendingBrief({
      prompt,
      genre: idea?.genre,
      mood: idea?.mood,
      bpm: idea?.bpm ? Math.round(idea.bpm) : undefined,
      key: parseCrewKey(idea?.key) ?? undefined,
    });
    useStore.getState().setView('agents');
  };

  const applyIdea = (idea: CrewIdea) => {
    if (!confirmAction(`Créer un nouveau projet BeatCrew à partir de « ${idea.title} » ? Le projet actuel sera d’abord enregistré.`)) return;
    void run('Création du projet…', async () => {
      await saveNow();
      const staged = new SampleStore();
      for (const id of idea.sampleIds) {
        const current = samples.get(id);
        if (current) {
          staged.add(current.data, { ...current.meta });
          continue;
        }
        const incoming = bundle?.entities.samples.find((s) => s.id === id);
        if (incoming?.audio) {
          const data = decodeCrewSampleAudio(incoming);
          if (data) {
            const safeId = safeCrewSampleId(incoming.id);
            staged.add(data, {
              ...(safeId ? { id: safeId } : {}),
              name: incoming.name,
              source: 'import',
              bpm: incoming.bpm,
              key: incoming.key,
            });
          }
        }
      }
      const next = ideaToProject(idea);
      next.library = staged.list().map((m) => m.id);
      await openProject(next, { staged });
      briefToAgents(ideaToBriefText(idea), idea);
      toast(`Projet « ${next.name} » créé depuis IdeaCatcher, brief prérempli pour les agents.`);
    });
  };

  const applyGroove = (groove: CrewGroove) => {
    const patch = grooveProjectPatch(groove);
    if (!patch.bpm && patch.swing === undefined) { toast('Ce groove ne porte ni tempo ni swing applicables.', 'error'); return; }
    if (!confirmAction(`Appliquer le groove « ${groove.name} » au projet actuel (${[patch.bpm ? `${patch.bpm} BPM` : '', patch.swing !== undefined ? `swing ${patch.swing}` : ''].filter(Boolean).join(', ')}) ? Annulable avec l’historique.`)) return;
    useStore.getState().update((p) => {
      if (patch.bpm) p.bpm = patch.bpm;
      if (patch.swing !== undefined) p.swing = patch.swing;
      if (patch.swingUnit) p.swingUnit = patch.swingUnit;
    });
    toast(`Groove « ${groove.name} » appliqué au projet.`);
  };

  const grooveNewProject = (groove: CrewGroove) => {
    if (!confirmAction(`Créer un nouveau projet BeatCrew à partir du groove « ${groove.name} » ? Le projet actuel sera d’abord enregistré.`)) return;
    void run('Création du projet…', async () => {
      await saveNow();
      const next = grooveToProject(groove);
      await openProject(next);
      briefToAgents(grooveToBriefText(groove));
      toast(`Projet « ${next.name} » créé depuis GrooveDNA, brief prérempli pour les agents.`);
    });
  };

  const copyModule = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    void copyText(moduleToBriefText(collection, entity))
      .then((ok) => toast(ok ? 'Métadonnées copiées.' : 'Copie impossible sur cet appareil.', ok ? 'info' : 'error'));
  };

  const exportModule = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    void run('Export des métadonnées…', async () => {
      const where = await saveFile(
        `${safeName(entity.title)}.${collection}.json`,
        new TextEncoder().encode(JSON.stringify({ collection, ...entity }, null, 2)),
        'application/json',
      );
      if (where) toast(`Métadonnées ${CREW_MODULE_INFO[collection].label} ${where}.`);
    });
  };

  const applyModuleTempo = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    const patch = moduleProjectPatch(collection, entity);
    const parts = [
      patch.bpm ? `${patch.bpm} BPM` : '',
      patch.swing !== undefined ? `swing ${patch.swing}` : '',
      patch.key ? 'tonalité' : '',
      patch.genre ? `genre ${patch.genre}` : '',
    ].filter(Boolean);
    if (!parts.length) { toast('Cette entité ne porte ni tempo, ni swing, ni tonalité applicables.', 'error'); return; }
    if (!confirmAction(`Appliquer ${parts.join(', ')} de « ${entity.title} » (${CREW_MODULE_INFO[collection].label}) au projet actuel ? Annulable avec l’historique.`)) return;
    useStore.getState().update((p) => {
      if (patch.bpm) p.bpm = patch.bpm;
      if (patch.swing !== undefined) p.swing = patch.swing;
      if (patch.key) p.key = patch.key;
      if (patch.genre) p.genre = patch.genre;
    });
    toast(`Réglages de « ${entity.title} » appliqués au projet.`);
  };

  const applyModuleNotes = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    const count = moduleNotes(collection, entity).length;
    if (!count) { toast('Aucune note extractible dans cette entité.', 'error'); return; }
    if (!confirmAction(`Ajouter les ${count} note(s) de « ${entity.title} » comme nouveau pattern + section en fin de structure ? Rien d’existant n’est remplacé, annulable avec l’historique.`)) return;
    let result: ReturnType<typeof applyModuleNotesToProject> = null;
    useStore.getState().update((p) => {
      result = applyModuleNotesToProject(p, collection, entity);
    });
    if (result) {
      const r = result as ModuleApplyResult;
      toast(`${r.noteCount} note(s) ajoutée(s) sur « ${r.trackName} » (pattern « ${r.patternName} », ${r.bars} mesure(s)).`);
    } else {
      toast('Application impossible : piste cible absente ou projet au plafond de patterns.', 'error');
    }
  };

  const applyModuleArrangement = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    const sections = arrangementSections(entity);
    if (!sections.length) { toast('Aucune section extractible dans cette entité.', 'error'); return; }
    if (!confirmAction(`Remplacer la structure du projet par les ${sections.length} section(s) de « ${entity.title} » (${sections.map((s) => s.name).join(' → ')}) ? Les patterns existants sont réutilisés, annulable avec l’historique.`)) return;
    let result: ReturnType<typeof applyArrangementToProject> = null;
    useStore.getState().update((p) => {
      result = applyArrangementToProject(p, entity);
    });
    toast(result ? `Structure de « ${entity.title} » appliquée (${sections.length} sections).` : 'Application impossible : aucun pattern dans le projet.', result ? 'info' : 'error');
    void collection;
  };

  const applyModuleSound = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    if (!confirmAction(`Appliquer le patch « ${entity.title} » (${CREW_MODULE_INFO[collection].label}) à la piste visée du projet ? Annulable avec l’historique.`)) return;
    let result: ReturnType<typeof applyPatchToProject> = null;
    useStore.getState().update((p) => {
      result = applyPatchToProject(p, collection, entity);
    });
    toast(result ? `Patch « ${entity.title} » appliqué à « ${(result as { trackName: string }).trackName} ».` : 'Aucune piste compatible dans le projet.', result ? 'info' : 'error');
  };

  const applyModuleTransition = (entity: CrewModuleEntity) => {
    if (!confirmAction(`Appliquer la transition « ${entity.title} » comme effet de la dernière section du projet ? Annulable avec l’historique.`)) return;
    let result: ReturnType<typeof applyTransitionToProject> = null;
    useStore.getState().update((p) => {
      result = applyTransitionToProject(p, entity);
    });
    toast(result ? `Transition appliquée à la section « ${(result as { sectionName: string }).sectionName} ».` : 'Transition non reconnue ou aucune section dans le projet.', result ? 'info' : 'error');
  };

  const applyModuleTitle = (entity: CrewModuleEntity) => {
    const title = moduleMetadataTitle(entity);
    if (!title || title === project.name) { toast('Aucun nouveau titre à appliquer.', 'error'); return; }
    if (!confirmAction(`Renommer le projet actuel en « ${title} » (MetadataForge) ? Annulable avec l’historique.`)) return;
    useStore.getState().update((p) => { p.name = title; });
    toast(`Projet renommé en « ${title} ».`);
  };

  const exportSnapshot = (snapshot: CrewSnapshot) => {
    void run('Export du snapshot…', async () => {
      const where = await saveFile(
        `${safeName(snapshot.title)}.snapshot.json`,
        new TextEncoder().encode(JSON.stringify(snapshot, null, 2)),
        'application/json',
      );
      if (where) toast(`Métadonnées du snapshot ${where}.`);
    });
  };

  const aiConfig = {
    enabled: settings.aiGatewayEnabled,
    policy: settings.aiPolicy,
    provider: settings.aiProvider,
    baseUrl: settings.aiBaseUrl,
    model: settings.aiModel,
  };
  const aiIsLocal = isLocalAiEndpoint(settings.aiBaseUrl);
  const localAvailable = !DEMO && settings.aiGatewayEnabled && aiIsLocal && !!settings.aiModel.trim();
  const cloudAvailable = !DEMO && settings.aiGatewayEnabled && !aiIsLocal && !!settings.aiModel.trim() && (!!settings.aiApiKey || settings.aiProvider === 'custom');
  const route = routeAiTask({
    policy: settings.aiPolicy,
    sensitivity: aiSensitivity,
    heavy: aiHeavy,
    localAvailable,
    embeddedLocalAvailable: !DEMO && embeddedQwen,
    cloudAvailable,
  });

  const runAi = (approved = false) => {
    const prompt = aiPrompt.trim();
    if (!prompt) { toast('Écris d’abord ce que l’assistant doit préparer.', 'error'); return; }
    const decision = routeAiTask({
      policy: settings.aiPolicy,
      sensitivity: aiSensitivity,
      heavy: aiHeavy,
      localAvailable,
      embeddedLocalAvailable: !DEMO && embeddedQwen,
      cloudAvailable,
      userApprovedCloud: approved,
    });
    if (decision.target === 'ask') {
      setAiAsk(decision.reason);
      return;
    }
    setAiAsk('');
    void run('Assistant CrewOS…', async () => {
      const briefFallback = (note: string, tail = '') =>
        `Brief structuré (règles locales${note}) :\n\nObjectif : ${prompt}\nProjet : ${project.name} · ${Math.round(project.bpm)} BPM${project.genre ? ` · ${project.genre}` : ''}${tail}`;
      if (decision.target === 'rules') {
        setAiResult({
          text: briefFallback(', aucune IA appelée', '\nÀ préciser : style, ambiance, références, samples à utiliser, structure visée.'),
          provenance: `Règles locales — ${decision.reason}`,
        });
        return;
      }
      const projectAsk = `Projet actuel : ${project.name}, ${Math.round(project.bpm)} BPM${project.genre ? `, style ${project.genre}` : ''}`;
      const messages = [
        { role: 'system' as const, content: 'Assistant de brief BeatCrew/CrewOS. Français, concret, musical : direction, tempo, tonalité, sons, structure, prochaines actions agents. Ne prétends pas avoir modifié le projet.' },
        { role: 'user' as const, content: `${projectAsk}.\n\nDemande : ${prompt}` },
      ];
      // Exécution locale embarquée : routage « local » sans endpoint
      // local configuré, mais Qwen opt-in prêt sur l'appareil. Usage
      // borné brief→JSON validé, provenance locale, aucun envoi.
      if (decision.target === 'local' && !localAvailable && embeddedQwen) {
        try {
          const { localBriefToJson } = await import('../../localai/tasks');
          const structured = await localBriefToJson(`${projectAsk}. Demande : ${prompt}`);
          setAiResult({
            text: `Brief structuré par le modèle embarqué (JSON validé) :\n${Object.entries(structured.brief).map(([k, v]) => `- ${k} : ${v}`).join('\n')}`,
            provenance: `IA locale embarquée · ${structured.model} — ${decision.reason}`,
          });
        } catch (e) {
          // Repli propre : règles locales, erreur dite, rien n'est parti.
          setAiResult({
            text: briefFallback(''),
            provenance: `Règles locales — modèle embarqué en échec : ${errorFr(e)}`,
          });
        }
        return;
      }
      // Chemin unique cloud gratuit : Groq/OpenRouter non sensibles passent
      // par free-provider-gateway + registre de quotas partagé + purpose
      // partagé (mêmes règles que Réglages/AgentHub/SampleVault). Le
      // sensible consenti et le fournisseur custom restent en aiChat
      // direct, étiquetés honnêtement (jamais « gratuit vérifié »).
      const freeId = decision.target === 'cloud' && aiSensitivity === 'public'
        ? ({ groq: 'groq', openrouter: 'openrouter-free' } as Record<string, string>)[settings.aiProvider]
        : undefined;
      if (freeId) {
        const [{ runFreeProviderChat }, ledgerModule] = await Promise.all([
          import('../../integration/free-provider-gateway'),
          import('../../integration/free-quota-ledger'),
        ]);
        if (!settings.freeCloudReinforcement) {
          throw new Error('Renfort cloud gratuit désactivé dans Réglages : traitement local uniquement.');
        }
        const quota = ledgerModule.ensureDocumentedQuota(freeId);
        if (!quota.allowed) throw new Error(quota.reason);
        const purpose = ledgerModule.loadFreeProviderPurpose();
        // Quota réservé dès la tentative (sérialisé) : deux appels
        // parallèles avec un seul appel restant ne partent pas tous les deux.
        let quotaNote = '';
        const result = await runFreeProviderChat({
          candidates: [{
            providerId: freeId, model: settings.aiModel,
            keyRef: `keyref://${freeId}`, baseUrl: settings.aiBaseUrl || undefined,
            quotaLeft: quota.left,
          }],
          messages, sensitivity: 'public', consentCloud: true, budgetEur: 0, purpose,
          resolveKeyRef: () => settings.aiApiKey || null,
          reserveQuota: async (providerId) => {
            const reservation = await ledgerModule.reserveSharedFreeQuota(providerId);
            quotaNote = reservation.reason;
            return reservation.allowed;
          },
          onRateLimit: (providerId, info) => {
            quotaNote = `${quotaNote} · ${ledgerModule.syncSharedQuotaFromHeaders(providerId, info)}`;
          },
        });
        setAiResult({
          text: result.text,
          provenance: `Cloud gratuit vérifié (budget 0 €, hôte épinglé, usage ${purpose}, ${quotaNote}) · ${result.providerId} · ${result.model} — ${decision.reason}`,
        });
        return;
      }
      const result = await aiChat(aiConfig, settings.aiApiKey, messages);
      setAiResult({
        text: result.text,
        provenance: `${result.provenance === 'local'
          ? 'IA locale'
          : 'Cloud (fournisseur personnalisé ou sensible consenti : quota/licence non vérifiés par le registre gratuit)'} · ${result.model} — ${decision.reason}`,
      });
    });
  };

  const PRIMARY_MODULES: CrewModuleCollection[] = [
    'kits', 'progressions', 'midiPatterns', 'patches', 'basses',
    'arrangements', 'melodies', 'transitions', 'agentMissions',
  ];

  const moduleCard = (collection: CrewModuleCollection, entity: CrewModuleEntity) => {
    const info = CREW_MODULE_INFO[collection];
    const summaryText = moduleDataSummary(collection, entity);
    const patch = moduleProjectPatch(collection, entity);
    const hasTempo = !!(patch.bpm || patch.swing !== undefined || patch.key || patch.genre);
    const noteCount = moduleNotes(collection, entity).length;
    const mission = collection === 'agentMissions' ? missionView(entity) : null;
    return (
      <div key={`${collection}-${entity.id}`} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
        <div className="meta">
          <b>{entity.title}</b>
          <span className="tiny muted">
            {info.label} · phase {info.phase}{entity.status ? ` · ${entity.status}` : ''}
            {entity.tags.length ? ` · ${entity.tags.join(', ')}` : ''}
          </span>
          {summaryText && <span className="small">{summaryText}</span>}
          {entity.notes && <span className="small muted">{entity.notes.slice(0, 280)}{entity.notes.length > 280 ? '…' : ''}</span>}
          {mission && (
            <>
              {(mission.budgetTokens || mission.budgetMinutes || mission.maxIterations) && (
                <span className="small">
                  Budget : {mission.budgetTokens ?? '?'} tokens · {mission.budgetMinutes ?? '?'} min
                  {mission.maxIterations ? ` · ${mission.maxIterations} itération(s) max` : ''}
                  {mission.iterations !== undefined ? ` · ${mission.iterations} faite(s)` : ''}
                </span>
              )}
              {mission.steps.map((step, i) => (
                <span key={`${step.agentId}-${i}`} className="small">
                  {i + 1}. [{step.agentId}{step.tool ? ` · ${step.tool}` : ''}] {step.title} ({step.status})
                  {step.result ? ` — ${step.result}` : ''}
                </span>
              ))}
              {mission.debate && mission.debate.proposals.length > 0 && (
                <span className="small">
                  Débat : {mission.debate.proposals.map((p) => `${p.agentId} : ${p.proposal}${p.votes !== undefined ? ` (${p.votes} voix)` : ''}`).join(' · ')}
                  {mission.debate.decision ? ` — Décision : ${mission.debate.decision}` : ''}
                  {mission.debate.objections.length ? ` — Objections : ${mission.debate.objections.join(' · ')}` : ''}
                </span>
              )}
              {mission.audit.length > 0 && (
                <span className="small muted">Audit : {mission.audit.slice(0, 8).join(' · ')}{mission.audit.length > 8 ? ` · +${mission.audit.length - 8}` : ''}</span>
              )}
              <span className="tiny muted">Le retour feedback + métriques partira dans le prochain export CrewLink.</span>
            </>
          )}
        </div>
        <button className="btn small" onClick={() => briefToAgents(
          collection === 'agentMissions' ? missionToBriefText(entity) : moduleToBriefText(collection, entity),
          { bpm: patch.bpm, genre: patch.genre },
        )}>
          {collection === 'agentMissions' ? 'Brief mission BeatCrew' : 'Brief agents'}
        </button>
        {hasTempo && collection !== 'agentMissions' && (
          <button className="btn small ghost" onClick={() => applyModuleTempo(collection, entity)}>Appliquer tempo/tonalité</button>
        )}
        {noteCount > 0 && (
          <button className="btn small ghost" onClick={() => applyModuleNotes(collection, entity)}>Ajouter les notes ({noteCount})</button>
        )}
        {(collection === 'arrangements' || collection === 'references') && arrangementSections(entity).length > 0 && (
          <button className="btn small ghost" onClick={() => applyModuleArrangement(collection, entity)}>Appliquer la structure</button>
        )}
        {(collection === 'patches' || collection === 'basses' || collection === 'textures') && (
          <button className="btn small ghost" onClick={() => applyModuleSound(collection, entity)}>Appliquer le patch</button>
        )}
        {collection === 'transitions' && (
          <button className="btn small ghost" onClick={() => applyModuleTransition(entity)}>Appliquer la transition</button>
        )}
        {collection === 'metadata' && (
          <button className="btn small ghost" onClick={() => applyModuleTitle(entity)}>Appliquer le titre</button>
        )}
        <button className="btn small ghost" onClick={() => copyModule(collection, entity)}>Copier</button>
        <button className="btn small ghost" onClick={() => exportModule(collection, entity)}>Exporter les métadonnées</button>
      </div>
    );
  };

  return (
    <div className="view">
      <UxHead eyebrow="Accueil" title="Pont CrewOS"
        guide="Échanges entre le studio BeatCrew et les modules CrewOS par fichier validé : projet, samples, idées, droits et goût. Aucune clé ni secret ne transite."
        sections={[
          { id: 'pont-main', label: 'Exporter / importer' },
          { id: 'pont-flux', label: 'Flux connectés' },
          { id: 'pont-assistant', label: 'Assistant IA' },
        ]} />
      <div className="grid2">
        <div className="card col" style={{ gap: 12 }} id="pont-main">
          <h2 className="h3">BeatCrew, studio central de CrewOS</h2>
          <p className="small muted">
            Le pont échange un fichier <b>.crewlink.json</b> (format 1, entités optionnelles phases 2 à 7) : projet, samples, idées, notes, tâches agents,
            releases, goût, feedback, MixChecks, grooves, droits, snapshots, kits, progressions, patterns MIDI, patches, basses, arrangements,
            mélodies, transitions, métadonnées, missions AgentOS, plateforme phase 6, signature phase 7, Spotify/goût et ressources gratuites.
            Aucune clé API ni aucun secret ne transite. Le protocole LAN/deep links est prêt côté code ; la validation Xiaomi ↔ PC reste à faire sur appareils réels.
          </p>
          <dl className="kv">
            <dt>Projet</dt><dd>{project.name} · {Math.round(project.bpm)} BPM{project.genre ? ` · ${project.genre}` : ''}</dd>
            <dt>Bibliothèque</dt><dd>{library.length} sample(s) sur cet appareil</dd>
            <dt>Inbox</dt><dd>{bundle ? `bundle de ${bundle.source.app} du ${new Date(bundle.exportedAt).toLocaleString('fr-FR')}` : 'aucun bundle reçu'}</dd>
            <dt>IA hybride</dt><dd>{settings.aiGatewayEnabled ? `${settings.aiPolicy} · ${settings.aiProvider}${settings.aiModel ? ` · ${settings.aiModel}` : ' · modèle à choisir'}` : 'désactivée'}</dd>
          </dl>
          <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={includeAudio} onChange={(e) => setIncludeAudio(e.target.checked)} style={{ marginTop: 3 }} />
            <span className="small">Embarquer l’audio WAV des samples dans le bundle (plus lourd, plafonné). Sans la case, seules les métadonnées partent vers SampleVault.</span>
          </label>
          <div className="row wrap">
            <button className="btn small primary" disabled={!!busy} onClick={exportCrewLink}><Icon name="send" /> Exporter vers CrewOS (.crewlink.json)</button>
            <button className="btn small" disabled={!!busy} onClick={() => {
              if (!confirmRights('Exporter le fichier projet')) return;
              void run('Export projet…', async () => {
                const where = await exportProjectFile(project);
                if (where) toast(`Fichier projet ${where}.`);
              });
            }}><Icon name="folder" /> Exporter le .beatcrew</button>
            <button className="btn small ghost" disabled={!!busy} onClick={() => exportSnapshot(snapshotFromProject(project))}>
              <Icon name="download" /> Snapshot TimeCapsule du projet
            </button>
            <button className="btn small" disabled={!!busy} onClick={importBundle}><Icon name="upload" /> Importer un bundle CrewOS</button>
            {bundle && (
              <button className="btn small ghost" disabled={!!busy} onClick={() => { setBundle(null); persistInbox(null); setReport(''); }}>Vider l’inbox</button>
            )}
          </div>
          {busy && <div className="row small" role="status"><span className="spinner" /> {busy}</div>}
          {report && <p className="small" role="status">{report}</p>}
        </div>

        <div className="card col" style={{ gap: 10 }} id="pont-flux">
          <h2 className="h3">Flux connectés</h2>
          {FLOWS.map(([name, text]) => (
            <div key={name} className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
              <Icon name="layers" size={18} />
              <p className="small" style={{ margin: 0 }}><b>{name}</b> — {text}</p>
            </div>
          ))}
          <p className="tiny muted">EarLab et ReleaseDeck partagent pour l’instant feedback, goût et statuts via CrewLink ; leurs écrans restent dans CrewOS.</p>
        </div>
      </div>

      {bundle && summary && (
        <div className="card col" style={{ gap: 12 }}>
          <div className="row wrap">
            <h2 className="h3 grow">Inbox CrewOS</h2>
            <span className="small muted">{summary.ideas} idées · {summary.samples} samples · {summary.notes} notes · {summary.agentTasks} tâches · {summary.releases} releases · {summary.feedback} feedbacks · {summary.mixChecks} MixChecks · {summary.grooves} grooves · {summary.rights} droits · {summary.snapshots} snapshots · {summary.moduleTotal} entités phases 3-7 · {summary.agentMissions} missions</span>
          </div>
          {alerts.length > 0 && (
            <p className="small" role="alert" style={{ border: '1px solid currentColor', borderRadius: 8, padding: '8px 10px' }}>
              ⚠ {rightsAlertText(alerts)}
            </p>
          )}
          <div className="row wrap">
            <button className="btn small" disabled={!!busy || summary.samplesWithAudio === 0} onClick={importSamples}>
              <Icon name="wave" /> Importer les samples avec audio ({summary.samplesWithAudio})
            </button>
            <button className="btn small" disabled={tasteApplied || (!summary.hasTaste && summary.feedback === 0)} onClick={applyTaste}>
              <Icon name="agents" /> {tasteApplied ? 'Goût déjà appliqué' : 'Appliquer goût + feedback'}
            </button>
          </div>
          {summary.sampleReferences > 0 && (
            <p className="small muted">{summary.sampleReferences} sample(s) sans audio : références SampleVault à transférer, aucun faux sample silencieux n’a été créé.</p>
          )}

          {bundle.entities.ideas.map((idea) => (
            <div key={idea.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{idea.title}</b>
                <span className="tiny muted">
                  IdeaCatcher{idea.bpm ? ` · ${Math.round(idea.bpm)} BPM` : ''}{idea.key ? ` · ${idea.key}` : ''}{idea.mood ? ` · ${idea.mood}` : ''}{idea.sampleIds.length ? ` · ${idea.sampleIds.length} sample(s) lié(s)` : ''}
                </span>
                {idea.description && <span className="small">{idea.description}</span>}
              </div>
              <button className="btn small" onClick={() => applyIdea(idea)}>Nouveau projet</button>
              <button className="btn small ghost" onClick={() => briefToAgents(ideaToBriefText(idea), idea)}>Brief agents</button>
            </div>
          ))}

          {bundle.entities.notes.map((note) => (
            <div key={note.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{note.title}</b>
                <span className="tiny muted">MindCrew{note.tags.length ? ` · ${note.tags.join(', ')}` : ''}</span>
                {note.body && <span className="small">{note.body.slice(0, 280)}{note.body.length > 280 ? '…' : ''}</span>}
              </div>
              <button className="btn small ghost" onClick={() => briefToAgents(noteToBriefText(note))}>Brief agents</button>
              <button className="btn small ghost" onClick={() => void copyText(noteToBriefText(note)).then((ok) => toast(ok ? 'Note copiée.' : 'Copie impossible sur cet appareil.', ok ? 'info' : 'error'))}>Copier</button>
            </div>
          ))}

          {bundle.entities.agentTasks.map((task) => (
            <div key={task.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{task.title}</b>
                <span className="tiny muted">AgentHub · {task.agentId} · {task.status}</span>
                {(task.result || task.prompt) && <span className="small">{(task.result || task.prompt).slice(0, 280)}</span>}
              </div>
              <button className="btn small ghost" onClick={() => briefToAgents(agentTaskToBriefText(task))}>Brief agents</button>
            </div>
          ))}

          {bundle.entities.releases.length > 0 && (
            <p className="small muted">
              ReleaseDeck : {bundle.entities.releases.map((r) => `${r.title} (${r.status}${r.releaseDate ? `, ${r.releaseDate}` : ''})`).join(' · ')}
            </p>
          )}
          {bundle.entities.samples.length > 0 && (
            <p className="small muted">
              SampleVault : {bundle.entities.samples.slice(0, 12).map((s) => `${s.name}${s.audio ? '' : ' (référence)'}`).join(' · ')}
              {bundle.entities.samples.length > 12 ? ` · +${bundle.entities.samples.length - 12}` : ''}
            </p>
          )}

          {bundle.entities.mixChecks.map((check) => (
            <div key={check.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{check.title}</b>
                <span className="tiny muted">
                  MixCheck{check.status ? ` · ${check.status}` : ''}{check.score !== undefined ? ` · ${Math.round(check.score)}/100` : ''}
                  {check.loudnessLufs !== undefined ? ` · ${check.loudnessLufs} LUFS` : ''}{check.truePeakDb !== undefined ? ` · ${check.truePeakDb} dBTP` : ''}
                </span>
                {check.issues.length > 0
                  ? check.issues.map((issue) => <span key={issue} className="small">☐ {issue}</span>)
                  : <span className="small">Aucun point bloquant signalé.</span>}
                {check.notes && <span className="small muted">{check.notes}</span>}
              </div>
              <button className="btn small" onClick={() => briefToAgents(mixCheckToBriefText(check))}>Brief agents + checklist</button>
              <button className="btn small ghost" onClick={() => void copyText(mixCheckToBriefText(check)).then((ok) => toast(ok ? 'Checklist copiée.' : 'Copie impossible sur cet appareil.', ok ? 'info' : 'error'))}>Copier</button>
            </div>
          ))}

          {bundle.entities.grooves.map((groove) => (
            <div key={groove.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{groove.name}</b>
                <span className="tiny muted">
                  GrooveDNA{groove.bpm ? ` · ${Math.round(groove.bpm)} BPM` : ''}{groove.swing !== undefined ? ` · swing ${Math.round(groove.swing)}` : ''}
                  {groove.family ? ` · ${groove.family}` : ''}{groove.tags.length ? ` · ${groove.tags.join(', ')}` : ''}
                </span>
                {groove.pattern && <span className="small">{groove.pattern}</span>}
                {groove.notes && <span className="small muted">{groove.notes}</span>}
              </div>
              <button className="btn small" onClick={() => applyGroove(groove)}>Appliquer au projet</button>
              <button className="btn small ghost" onClick={() => grooveNewProject(groove)}>Nouveau projet</button>
              <button className="btn small ghost" onClick={() => briefToAgents(grooveToBriefText(groove), { bpm: groove.bpm })}>Brief agents</button>
            </div>
          ))}

          {bundle.entities.rights.map((right) => (
            <div key={right.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{right.title}</b>
                <span className="tiny muted">
                  RightsLedger{right.kind ? ` · ${right.kind}` : ''} · statut : {right.status}
                  {right.rightsHolder ? ` · ${right.rightsHolder}` : ''}{right.license ? ` · ${right.license}` : ''}
                  {right.expiresAt ? ` · expire ${right.expiresAt}` : ''}
                </span>
                {right.status !== 'cleared' && <span className="small">⚠ Non cleared : à régler avant export ou release.</span>}
                {right.notes && <span className="small muted">{right.notes}</span>}
              </div>
            </div>
          ))}

          {bundle.entities.snapshots.map((snapshot) => (
            <div key={snapshot.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{snapshot.title}</b>
                <span className="tiny muted">
                  TimeCapsule{snapshot.label ? ` · ${snapshot.label}` : ''}{snapshot.bpm ? ` · ${Math.round(snapshot.bpm)} BPM` : ''}
                  {snapshot.key ? ` · ${snapshot.key}` : ''}{snapshot.genre ? ` · ${snapshot.genre}` : ''}
                  {snapshot.trackCount !== undefined ? ` · ${snapshot.trackCount} piste(s)` : ''}
                </span>
                {snapshot.notes && <span className="small muted">{snapshot.notes}</span>}
              </div>
              <button className="btn small ghost" onClick={() => exportSnapshot(snapshot)}>Exporter les métadonnées</button>
              <button className="btn small ghost" onClick={() => void copyText(snapshotToText(snapshot)).then((ok) => toast(ok ? 'Snapshot copié.' : 'Copie impossible sur cet appareil.', ok ? 'info' : 'error'))}>Copier</button>
            </div>
          ))}

          {bundle.entities.fieldRecordings.length > 0 && (
            <p className="small muted">
              Enregistrements de terrain (métadonnées, audio via SampleVault) : {bundle.entities.fieldRecordings.slice(0, 12).map((r) => `${r.name}${r.location ? ` (${r.location})` : ''}`).join(' · ')}
              {bundle.entities.fieldRecordings.length > 12 ? ` · +${bundle.entities.fieldRecordings.length - 12}` : ''}
            </p>
          )}
          {bundle.entities.stems.length > 0 && (
            <p className="small muted">
              Stems reçus (métadonnées) : {bundle.entities.stems.slice(0, 12).map((s) => `${s.name}${s.role ? ` (${s.role})` : ''}${s.format ? ` · ${s.format}` : ''}`).join(' · ')}
              {bundle.entities.stems.length > 12 ? ` · +${bundle.entities.stems.length - 12}` : ''}
            </p>
          )}
          {bundle.entities.collab.map((collab) => (
            <div key={collab.id} className="lib-item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <div className="meta">
                <b>{collab.title}</b>
                <span className="tiny muted">
                  Collab{collab.status ? ` · ${collab.status}` : ''}{collab.participants.length ? ` · ${collab.participants.join(', ')}` : ''}
                </span>
                {collab.padMapping.length > 0 && (
                  <span className="small">
                    Mapping LivePad reçu (affiché seulement, aucun contrôle distant) : {collab.padMapping.map((m) => `${m.pad} → ${m.label}`).join(' · ')}
                  </span>
                )}
                {collab.notes && <span className="small muted">{collab.notes}</span>}
              </div>
            </div>
          ))}
          {bundle.entities.listings.length > 0 && (
            <p className="small muted">
              Listings : {bundle.entities.listings.slice(0, 12).map((l) => `${l.title}${l.platform ? ` (${l.platform})` : ''}${l.status ? ` · ${l.status}` : ''}${l.priceAmount !== undefined ? ` · ${l.priceAmount} ${l.currency ?? ''}` : ''}`).join(' · ')}
              {bundle.entities.listings.length > 12 ? ` · +${bundle.entities.listings.length - 12}` : ''}
            </p>
          )}

          {summary.moduleTotal > 0 && (
            <p className="small muted">
              Phases 3 à 7 : {summary.moduleTotal} entité(s) — {CREW_MODULE_COLLECTIONS
                .filter((c) => summary.modules[c] > 0)
                .map((c) => `${CREW_MODULE_INFO[c].label} ${summary.modules[c]}`)
                .join(' · ')}. Rien n’est appliqué sans confirmation.
            </p>
          )}
          {PRIMARY_MODULES.flatMap((collection) =>
            bundle.entities[collection].slice(0, 20).map((entity) => moduleCard(collection, entity)),
          )}
          {CREW_MODULE_COLLECTIONS
            .filter((c) => !PRIMARY_MODULES.includes(c))
            .flatMap((collection) =>
              bundle.entities[collection].slice(0, 20).map((entity) => moduleCard(collection, entity)),
            )}
          {CREW_MODULE_COLLECTIONS.some((c) => bundle.entities[c].length > 20) && (
            <p className="tiny muted">Affichage limité à 20 entités par collection ; l’export retour renvoie tout, revalidé.</p>
          )}
        </div>
      )}

      <div className="card col" style={{ gap: 12 }} id="pont-assistant">
        <h2 className="h3">Assistant IA hybride (usage limité et étiqueté)</h2>
        <p className="small muted">
          Cet assistant prépare des briefs via l’AI Gateway. L’écran Studio OS branche en plus la boucle d’outils permissionnée aux 12 agents, avec approbations, audit et undo unique ; si le modèle gratuit ne gère pas les outils, l’équipe locale déterministe prend le relais.
          Le sensible reste local ; le cloud gratuit ne sert qu’au lourd/non sensible ou après ton autorisation.
        </p>
        <div className="field">
          <label htmlFor="crewos-ai-prompt">Demande de brief</label>
          <textarea id="crewos-ai-prompt" value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} rows={3} placeholder="Ex. : transforme cette idée en direction de beat, avec structure et sons à tester…" />
        </div>
        <div className="row wrap" style={{ gap: 14 }}>
          <div className="field">
            <label htmlFor="crewos-ai-sensitivity">Sensibilité du contenu</label>
            <select id="crewos-ai-sensitivity" value={aiSensitivity} onChange={(e) => setAiSensitivity(e.target.value as AiSensitivity)}>
              <option value="public">Non sensible</option>
              <option value="personal">Personnel</option>
              <option value="private-notes">Notes privées</option>
              <option value="raw-audio">Audio brut (jamais envoyé ici)</option>
            </select>
          </div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={aiHeavy} onChange={(e) => setAiHeavy(e.target.checked)} />
            <span className="small">Tâche lourde</span>
          </label>
          <button className="btn small ghost" onClick={() => useStore.getState().setView('settings')}>Réglages IA</button>
        </div>
        <p className="tiny muted" role="status">
          {DEMO ? 'Démo web : aucun appel réseau, règles locales seulement. ' : ''}Routage prévu : {route.target === 'local' ? 'IA locale gratuite' : route.target === 'cloud' ? 'cloud gratuit' : route.target === 'ask' ? 'demander avant cloud' : 'règles locales'} — {route.reason}
        </p>
        <div className="row wrap">
          <button className="btn small primary" disabled={!!busy} onClick={() => runAi(false)}><Icon name="bolt" /> Préparer le brief</button>
          {aiAsk && <button className="btn small" disabled={!!busy} onClick={() => runAi(true)}>Autoriser le cloud gratuit pour cette demande</button>}
        </div>
        {aiAsk && <p className="small">{aiAsk} {AI_ASK_HONEST_NOTE}</p>}
        {aiResult && (
          <div className="col" style={{ gap: 8 }}>
            <p className="tiny muted">Provenance : {aiResult.provenance}</p>
            <textarea readOnly value={aiResult.text} rows={8} aria-label="Brief préparé par l’assistant" />
            <div className="row wrap">
              <button className="btn small" onClick={() => briefToAgents(aiResult.text)}>Préremplir le brief des agents</button>
              <button className="btn small ghost" onClick={() => void copyText(aiResult.text).then((ok) => toast(ok ? 'Brief copié.' : 'Copie impossible sur cet appareil.', ok ? 'info' : 'error'))}>Copier</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
