import { useMemo, useRef, useState } from 'react';
import { useStore as useCrewStore } from '../crewos/core/store';
import {
  TTS_PROVIDERS, VOICE_ARCHETYPES, buildVoiceExport, chopBySilence,
  detectSilence, evaluateVoiceRights, normalize, pitchShift, planPhrase,
  timeStretch, trimSilence, voiceEffect,
  type PhraseKind, type VoiceEffect, type VoiceRights, type VoiceSourceKind,
} from './voiceLab';
import './voiceLab.css';
import { CrewMini } from './CrewMini';
import { encodeWav } from '../audio/dsp/wav';
import { putBlob } from '../crewos/core/idb';
import { samples as beatSamples } from '../audio/samples';

/**
 * Voice Sample Lab : import manuel, micro, TTS français, archétypes
 * originaux, DSP voix et export pads/séquenceur/SampleVault.
 * Aucun téléchargement d'extraits protégés ; RightsLedger obligatoire.
 */
/** Bornes mémoire du labo voix (vague 4) : un fichier compressé de 100 Mo
 * peut décoder des heures d'audio, et un micro oublié accumule sans fin. */
export const MAX_VOICE_SECONDS = 600;
export const MAX_RECORD_SECONDS = 300;

export function VoiceSampleLab() {
  const crew = useCrewStore();
  const [phrase, setPhrase] = useState('CrewOS BeatCrew, on arrive');
  const [kind, setKind] = useState<PhraseKind>('tag');
  const [archetypeId, setArchetypeId] = useState(VOICE_ARCHETYPES[6]!.id);
  const [providerId, setProviderId] = useState(TTS_PROVIDERS[0]!.id);
  const [pitch, setPitch] = useState(0);
  const [formant, setFormant] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [emotion, setEmotion] = useState('assuré');
  const [effect, setEffect] = useState<VoiceEffect>('aucun');
  const [rights, setRights] = useState<VoiceRights>({
    source: 'personnelle', provenance: '', licence: 'personnelle',
    consentementVoix: false, usageCommercialDeclare: false, extraitProtege: false,
  });
  const [audio, setAudio] = useState<Float32Array | null>(null);
  const [sampleRate, setSampleRate] = useState(44100);
  const [audioName, setAudioName] = useState('');
  const [msg, setMsg] = useState('');
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const archetype = VOICE_ARCHETYPES.find((a) => a.id === archetypeId) ?? VOICE_ARCHETYPES[0]!;
  const plan = useMemo(() => planPhrase(phrase, kind), [phrase, kind]);
  const decision = useMemo(() => evaluateVoiceRights(rights), [rights]);
  const silences = useMemo(() => (audio ? detectSilence(audio).length : 0), [audio]);
  const chops = useMemo(() => (audio ? chopBySilence(audio).length : 0), [audio]);

  const decode = async (blob: Blob, name: string) => {
    // Plafond avant lecture/décodage (aligné import sample) + erreur dite
    // à l'utilisateur plutôt qu'un rejet de promesse silencieux (vague 2).
    if (blob.size > 100 * 1024 * 1024) {
      setMsg(`« ${name} » est trop lourd : ${(blob.size / 1024 / 1024).toFixed(0)} Mo (maximum 100 Mo). Découpe-le d'abord.`);
      return;
    }
    const ctx = new AudioContext();
    try {
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (buf.duration > MAX_VOICE_SECONDS) {
        setMsg(`« ${name} » dure ${Math.round(buf.duration / 60)} min : maximum ${MAX_VOICE_SECONDS / 60} min pour le labo voix, découpe-le d'abord. Rien n'a été chargé.`);
        return;
      }
      // Mixage mono de tous les canaux (avant : canal gauche seul,
      // une voix à droite disparaissait) + vraie fréquence.
      const mono = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const ch = buf.getChannelData(c);
        for (let i = 0; i < buf.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
      }
      setAudio(mono);
      setSampleRate(buf.sampleRate);
      setAudioName(name);
      setMsg(`Audio chargé : ${name} (${buf.duration.toFixed(2)} s). Analyse silence/chops prête.`);
    } catch {
      setMsg(`« ${name} » : format audio non reconnu ou fichier corrompu.`);
    } finally {
      await ctx.close().catch(() => { /* déjà fermé */ });
    }
  };

  const record = async () => {
    if (recording) { recorderRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => chunksRef.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        void decode(new Blob(chunksRef.current, { type: rec.mimeType }), 'voix-micro.webm');
      };
      recorderRef.current = rec;
      rec.start();
      // Arrêt automatique : un enregistrement oublié ne doit pas remplir
      // la mémoire du téléphone (les chunks s'accumulent en RAM).
      window.setTimeout(() => {
        if (rec.state === 'recording') {
          setMsg(`Enregistrement arrêté automatiquement à ${MAX_RECORD_SECONDS / 60} min (borne mémoire du labo voix).`);
          rec.stop();
        }
      }, MAX_RECORD_SECONDS * 1000);
      setRecording(true);
      setRights((r) => ({ ...r, source: 'personnelle', provenance: r.provenance || 'Enregistrement micro personnel' }));
    } catch {
      setMsg('Micro indisponible ou permission refusée sur cet appareil.');
    }
  };

  const speak = () => {
    if (!plan.ok) { setMsg(plan.reason ?? 'Phrase refusée.'); return; }
    if (providerId !== 'webspeech') {
      setMsg('Fournisseur configurable : branche ta clé personnelle via le coffre (keyref), quotas et licence vérifiés avant génération. Aucun appel cloud automatique ici.');
      return;
    }
    const utter = new SpeechSynthesisUtterance(plan.text);
    utter.lang = 'fr-FR';
    utter.pitch = Math.max(0, Math.min(2, 1 + (pitch + archetype.pitch) / 12));
    utter.rate = Math.max(0.5, Math.min(2, speed * archetype.speed));
    const fr = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('fr'));
    if (fr) utter.voice = fr;
    speechSynthesis.speak(utter);
    setMsg(`TTS français local : archétype ${archetype.label} (l’étiquette émotion « ${emotion} » est un repère, le TTS du système ne la joue pas). Pour exporter en sample, enregistre ta voix ou importe un fichier licencié.`);
  };

  const process = () => {
    if (!audio) { setMsg('Charge ou enregistre d’abord une voix.'); return; }
    let out = trimSilence(audio);
    out = pitchShift(out, pitch + archetype.pitch + formant * 0.3);
    out = timeStretch(out, 1 / Math.max(0.5, speed));
    out = voiceEffect(out, effect);
    out = normalize(out);
    setAudio(out);
    setMsg(`Traitement appliqué : pitch ${pitch + archetype.pitch} demi-tons, formant ${formant}, vitesse ${speed}, effet ${effect}, normalisé.`);
  };

  const exportToVault = async () => {
    if (!audio || audio.length === 0) {
      setMsg('Rien à exporter : enregistre ta voix au micro ou importe un fichier audio d’abord. Le TTS système s’écoute mais ne s’exporte pas en sample.');
      return;
    }
    const payload = buildVoiceExport({
      name: audioName || `Voice ${kind}`, phrase: plan.text, phraseKind: kind,
      archetypeId, targets: ['pads', 'sequenceur', 'samplevault'], rights,
    });
    const now = Date.now();
    const id = `voice-${now}`;
    const wav = encodeWav({ sampleRate, channels: [audio] }, 16, { title: payload.name });
    const blob = new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' });
    try {
      await putBlob(id, blob);
    } catch (e) {
      setMsg(`Export impossible : stockage local indisponible (${e instanceof Error ? e.message : 'erreur inconnue'}). Rien n’a été exporté.`);
      return;
    }
    // Le vrai audio entre aussi dans la bibliothèque BeatCrew :
    // pads et séquenceur le jouent immédiatement.
    beatSamples.add(
      { sampleRate, channels: [audio.slice()] },
      { id, name: payload.name, source: 'import' },
    );
    const peaks: number[] = [];
    const bucket = Math.max(1, Math.floor(audio.length / 96));
    for (let i = 0; i < audio.length; i += bucket) {
      let peak = 0;
      for (let j = i; j < Math.min(audio.length, i + bucket); j++) peak = Math.max(peak, Math.abs(audio[j]));
      peaks.push(Math.min(1, peak));
    }
    crew.dispatch({
      type: 'sample/add',
      sample: {
        id, sourceApp: 'samplevault', createdAt: now, updatedAt: now,
        name: payload.name, kind: 'file', blobKey: id, mime: 'audio/wav',
        sizeBytes: blob.size, durationSec: audio.length / sampleRate, peaks, type: 'voix',
        tags: ['voice-lab', kind, archetypeId, payload.rights.commercialAllowed ? 'commercial-ok' : 'commercial-bloque'],
        favorite: false,
      },
    });
    crew.dispatch({
      type: 'module/add',
      record: {
        id: `rights-voice-${now}`, collection: 'rights', title: `Voice Lab — ${payload.name}`,
        status: payload.rights.commercialAllowed ? 'commercial autorisé' : 'monétisation bloquée',
        notes: JSON.stringify(payload.rights.ledger), tags: ['voice-lab', 'rightsledger'], linkedIds: [id],
        data: { ...payload.rights.ledger }, sourceApp: 'rightsledger', createdAt: now, updatedAt: now,
      } as never,
    });
    setMsg(payload.rights.commercialAllowed
      ? `« ${payload.name} » exportée avec son audio (${(audio.length / sampleRate).toFixed(2)} s) : Samples, pads et séquenceur la jouent, droits au registre.`
      : `« ${payload.name} » exportée en local avec son audio, monétisation bloquée : ${payload.rights.blockers.join(' ')}`);
  };
  // section, pas main : le landmark main est celui de la coquille unifiée
  return (
    <section className="voice-lab" aria-label="Voice Sample Lab">
      <header className="voice-head">
        <div>
          <p className="ux-eyebrow">Bibliothèque · Voice Sample Lab</p>
          <h1>Voix et tags</h1>
          <p>Phrases courtes, tags, intros et dialogues fictifs. Archétypes originaux cinéma/anime/radio, jamais l’imitation d’un acteur ou personnage identifiable. Pas d’atelier d’écriture de paroles.</p>
          <p className="voice-warn">Aucun téléchargement ni scraping d’extraits film/série/anime. Import manuel seulement, avec provenance, licence et consentement dans le registre des droits.</p>
        </div>
        <CrewMini />
      </header>

      <div className="voice-grid">
        <fieldset>
          <legend>Phrase de sample</legend>
          <label>Type
            <select value={kind} onChange={(e) => setKind(e.target.value as PhraseKind)}>
              <option value="tag">Tag</option><option value="intro">Intro</option>
              <option value="phrase">Phrase courte</option><option value="dialogue-fictif">Dialogue fictif</option>
            </select>
          </label>
          <label>Phrase
            <textarea value={phrase} onChange={(e) => setPhrase(e.target.value)} rows={3} />
          </label>
          {!plan.ok && <p role="alert" className="voice-error">{plan.reason}</p>}
          <label>Archétype original
            <select value={archetypeId} onChange={(e) => { setArchetypeId(e.target.value); const a = VOICE_ARCHETYPES.find((x) => x.id === e.target.value); if (a) setEmotion(a.emotion); }}>
              {VOICE_ARCHETYPES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <p>{archetype.note} Pitch {archetype.pitch}, formant {archetype.formant}, vitesse {archetype.speed}.</p>
          <label>TTS français
            <select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              {TTS_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <p>{TTS_PROVIDERS.find((p) => p.id === providerId)?.freeNote} {TTS_PROVIDERS.find((p) => p.id === providerId)?.licenceNote}</p>
          <button type="button" onClick={speak}>Écouter en TTS français</button>
        </fieldset>

        <fieldset>
          <legend>Voix importée / micro</legend>
          <label>Importer un fichier voix (personnel, licencié ou domaine public)
            <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void decode(f, f.name); }} />
          </label>
          <button type="button" onClick={() => void record()}>{recording ? 'Arrêter l’enregistrement' : 'Enregistrer au micro'}</button>
          {audio && <p>{audioName} · {(audio.length / sampleRate).toFixed(2)} s · silences détectés {silences} · chops {chops}</p>}
          <label>Pitch (demi-tons) <input type="range" min={-12} max={12} step={1} value={pitch} onChange={(e) => setPitch(Number(e.target.value))} /> {pitch}</label>
          <label>Formant <input type="range" min={-6} max={6} step={1} value={formant} onChange={(e) => setFormant(Number(e.target.value))} /> {formant}</label>
          <label>Vitesse <input type="range" min={0.5} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /> {speed.toFixed(2)}</label>
          <label>Émotion <input value={emotion} onChange={(e) => setEmotion(e.target.value)} /></label>
          <label>Effet
            <select value={effect} onChange={(e) => setEffect(e.target.value as VoiceEffect)}>
              <option value="aucun">Aucun</option><option value="radio">Radio</option>
              <option value="telephone">Téléphone</option><option value="cinema">Cinéma</option><option value="anime">Anime</option>
            </select>
          </label>
          <button type="button" onClick={process}>Trim silence + pitch/formant + stretch + effet + normaliser</button>
        </fieldset>

        <fieldset>
          <legend>Droits obligatoires · RightsLedger</legend>
          <label>Source
            <select value={rights.source} onChange={(e) => setRights({ ...rights, source: e.target.value as VoiceSourceKind })}>
              <option value="personnelle">Personnelle</option><option value="licenciee">Licenciée</option>
              <option value="domaine-public">Domaine public</option><option value="tts-local">TTS local</option>
              <option value="tts-cloud">TTS cloud</option><option value="synthetique-archetype">Synthétique archétype</option>
              <option value="import-manuel">Import manuel</option><option value="clonee">Clonée</option>
            </select>
          </label>
          <label>Provenance <input value={rights.provenance} onChange={(e) => setRights({ ...rights, provenance: e.target.value })} placeholder="Ex. ma voix, micro maison, 2026-12-16" /></label>
          <label>Licence <input value={rights.licence} onChange={(e) => setRights({ ...rights, licence: e.target.value })} /></label>
          <label className="voice-check"><input type="checkbox" checked={rights.consentementVoix} onChange={(e) => setRights({ ...rights, consentementVoix: e.target.checked })} /> Consentement voix documenté</label>
          <label className="voice-check"><input type="checkbox" checked={rights.usageCommercialDeclare} onChange={(e) => setRights({ ...rights, usageCommercialDeclare: e.target.checked })} /> Usage commercial déclaré</label>
          <label className="voice-check"><input type="checkbox" checked={rights.extraitProtege} onChange={(e) => setRights({ ...rights, extraitProtege: e.target.checked })} /> Extrait film/série/anime protégé</label>
          {decision.blockers.map((b) => <p key={b} role="alert" className="voice-error">{b}</p>)}
          {decision.warnings.map((w) => <p key={w} className="voice-warn">{w}</p>)}
          <p>{decision.commercialAllowed ? 'Release monétisée autorisée selon les droits déclarés.' : 'Release monétisée bloquée tant que les droits ne sont pas complets.'}</p>
          <button type="button" className="voice-primary" onClick={() => void exportToVault()}>Exporter vers pads / séquenceur / Samples + droits</button>
        </fieldset>
      </div>
      {msg && <p role="status" className="voice-msg">{msg}</p>}
    </section>
  );
}
