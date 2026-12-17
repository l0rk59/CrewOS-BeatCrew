import type { ReactNode } from 'react';
import type { BankRef, DrumModel, DrumType, SamplerMode, Track } from '../core/types';
import { BASS_PRESETS, DEFAULT_MACROS, DRUM_LABELS, MACRO_IDS, MACRO_LABELS, SYNTH_PRESETS, applyMacros, bassPreset, drumSound, synthPreset } from '../core/presets';
import { DRUM_MODEL_LABELS } from '../audio/dsp/drums';
import { midiToName } from '../core/theory';
import { engine } from '../audio/engine/engine';
import { useStore } from '../state/store';
import { useBanks, useSamples } from './hooks';
import { banks, type BankInfo } from '../audio/banks';
import { GM_DRUMS, GM_DRUM_NAMES } from '../audio/midi';
import { confirmAction } from '../platform';
import { Icon } from './Icon';
import { AutomationEditor } from './AutomationEditor';
import { Chip, Tgl } from './Chip';

export function Slider(props: { label: string; value: number; min: number; max: number; step?: number; fmt?: (v: number) => string; onChange: (v: number) => void }) {
  const { label, value, min, max, step = 0.01, fmt, onChange } = props;
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <span className="val">{fmt ? fmt(value) : Number.isInteger(step) ? value : value.toFixed(2)}</span>
    </label>
  );
}

function edit(trackId: string, key: string, fn: (t: Track) => void): void {
  useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === trackId);
    if (t) fn(t as Track);
  }, { coalesce: `${trackId}:${key}` });
}

export function previewTrack(t: Track): void {
  const pitch = t.kind === 'drum' ? 60 : t.kind === 'bass' ? 36 : t.kind === 'sampler' && t.sampler?.mode === 'slices' ? 60 : t.kind === 'sampler' ? t.sampler?.rootNote ?? 60 : 60;
  void engine.preview(t, pitch, 0.9, t.kind === 'bass' ? 0.8 : 0.5);
}

/**
 * Clé d'un preset pour les selects : "id|bank|program" (SF2/SF3) ou
 * "id|bank|program|chemin.sfz" (SFZ, plusieurs presets par programme).
 */
function refKey(r?: { id: string; bank: number; program: number; preset?: string }): string {
  return r ? `${r.id}|${r.bank}|${r.program}${r.preset ? `|${r.preset}` : ''}` : '';
}

function presetKey(bankId: string, p: { bank: number; program: number; preset?: string }): string {
  return `${bankId}|${p.bank}|${p.program}${p.preset ? `|${p.preset}` : ''}`;
}

function refOf(list: BankInfo[], key: string): BankRef | undefined {
  const [bid, bank, program, ...rest] = key.split('|');
  const preset = rest.join('|') || undefined;
  const b = list.find((x) => x.id === bid);
  const p = preset
    ? b?.presets.find((x) => x.preset === preset)
    : b?.presets.find((x) => x.bank === +bank && x.program === +program);
  return b && p
    ? { id: b.id, bank: p.bank, program: p.program, name: `${p.name} (${b.name})`, ...(p.preset ? { preset: p.preset } : {}) }
    : undefined;
}

function banksHave(list: BankInfo[], id: string): boolean {
  return list.some((b) => b.id === id);
}

function previewLater(id: string): void {
  setTimeout(() => {
    const t = useStore.getState().project.tracks.find((x) => x.id === id);
    if (t) previewTrack(t);
  }, 30);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="label">{title}</span>
      {children}
    </div>
  );
}

export function TrackEditor({ track }: { track: Track }) {
  const list = useSamples();
  const bankList = useBanks();
  const project = useStore((s) => s.project);
  // étiquette honnête de la source sonore (enregistré / synthèse /
  // repli si la banque est absente de cet appareil), discrète sous
  // le nom de la piste — zéro nouvel onglet ni menu
  const source = banks.soundSource(project, track.id);
  const id = track.id;
  const m = track.mixer;
  const pct = (v: number) => `${Math.round(v * 100)} %`;

  const remove = () => {
    if (!confirmAction(`Supprimer la piste « ${track.name} » ?`)) return;
    useStore.getState().update((p) => {
      p.tracks = p.tracks.filter((t) => t.id !== id);
      for (const pt of p.patterns) delete pt.notes[id];
      for (const s of p.sections) s.muted = s.muted.filter((x) => x !== id);
    });
    useStore.getState().selectTrack(null);
  };

  const duplicate = () => {
    const nid = `trk_${Math.random().toString(36).slice(2, 10)}`;
    useStore.getState().update((p) => {
      const src = p.tracks.find((t) => t.id === id);
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src)) as Track;
      copy.id = nid;
      copy.name = `${src.name} 2`;
      p.tracks.push(copy);
      for (const pt of p.patterns) {
        pt.notes[nid] = JSON.parse(JSON.stringify(pt.notes[id] ?? []));
        if (pt.automation?.[id]) pt.automation[nid] = JSON.parse(JSON.stringify(pt.automation[id]));
      }
    });
    useStore.getState().selectTrack(nid);
  };

  return (
    <div className="card col" style={{ gap: 12 }}>
      <div className="row">
        <span className="dot" style={{ background: track.color }} />
        <input className="input grow" value={track.name} onChange={(e) => edit(id, 'name', (t) => { t.name = e.target.value; })} aria-label="Nom de la piste" />
        <button className="btn icon small" onClick={() => previewTrack(track)} title="Écouter" aria-label={`Écouter la piste ${track.name}`}><Icon name="speaker" /></button>
        <button className="btn icon small" onClick={duplicate} title="Dupliquer" aria-label={`Dupliquer la piste ${track.name}`}><Icon name="copy" /></button>
        <button className="btn icon small danger" onClick={remove} title="Supprimer" aria-label={`Supprimer la piste ${track.name}`}><Icon name="trash" /></button>
      </div>
      <p className="muted small" aria-label="Source du son de la piste">
        Source du son : {source.label}
      </p>

      <div className="grid2">
        {track.kind === 'drum' && track.drum && (
          <Section title={track.drum.bank ? 'Son de batterie (kit enregistré)' : 'Son de batterie (synthétisé)'}>
            <div className="row wrap">
              <select style={{ minWidth: 130 }} value={track.drum.type} onChange={(e) => edit(id, 'dtype', (t) => {
                const type = e.target.value as DrumType;
                const kit = t.drum?.bank;
                t.drum = drumSound(type, { seed: t.drum?.seed, model: t.drum?.model });
                // a recorded kit stays: the drum moves to its key in the kit
                if (kit) t.drum.bank = { ...kit, note: GM_DRUMS[type] };
              })} className="grow" aria-label="Type">
                {Object.entries(DRUM_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <select value={track.drum.model ?? 'classic'} onChange={(e) => { edit(id, 'dmodel', (t) => { if (t.drum) t.drum.model = e.target.value as DrumModel; }); setTimeout(() => previewTrack(useStore.getState().project.tracks.find((x) => x.id === id)!), 30); }} aria-label="Machine" title="La machine qui fabrique ce son">
                {Object.entries(DRUM_MODEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button className="btn small" onClick={() => { edit(id, 'seed', (t) => { if (t.drum) t.drum.seed = Math.floor(Math.random() * 9999); }); setTimeout(() => previewTrack(useStore.getState().project.tracks.find((x) => x.id === id)!), 30); }}>
                <Icon name="dice" /> Variation
              </button>
            </div>
            {bankList.length > 0 && (
              <div className="row">
                <span className="small muted">Kit enregistré :</span>
                <select value={refKey(track.drum.bank)} onChange={(e) => {
                  const ref = refOf(bankList, e.target.value);
                  edit(id, 'dbank', (t) => {
                    if (!t.drum) return;
                    if (ref) t.drum.bank = { ...ref, note: t.drum.bank?.note ?? GM_DRUMS[t.drum.type] };
                    else delete t.drum.bank;
                  });
                  previewLater(id);
                }} className="grow" aria-label="Kit enregistré">
                  <option value="">— son synthétisé —</option>
                  {bankList.map((b) => {
                    const kits = b.presets.filter((p) => p.bank === 128);
                    return (
                      <optgroup key={b.id} label={b.name}>
                        {(kits.length ? kits : b.presets).map((p) => <option key={presetKey(b.id, p)} value={presetKey(b.id, p)}>{p.name}</option>)}
                      </optgroup>
                    );
                  })}
                </select>
                {track.drum.bank && (
                  <select value={track.drum.bank.note} onChange={(e) => { edit(id, 'dnote', (t) => { if (t.drum?.bank) t.drum.bank.note = +e.target.value; }); previewLater(id); }} aria-label="Son du kit" title="La touche du kit (carte General MIDI)">
                    {Array.from({ length: 61 }, (_, i) => i + 27).map((n) => <option key={n} value={n}>{GM_DRUM_NAMES[n] ?? midiToName(n)}</option>)}
                  </select>
                )}
              </div>
            )}
            {track.drum.bank && !banksHave(bankList, track.drum.bank.id) && <p className="muted small">La banque « {track.drum.bank.name} » n’est pas sur cet appareil : le son synthétisé joue à sa place.</p>}
            <Slider label="Accord" value={track.drum.tune} min={-12} max={12} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dt`} onChange={(v) => edit(id, 'tune', (t) => { t.drum!.tune = v; })} />
            <Slider label="Longueur" value={track.drum.decay} min={0.2} max={3} onChange={(v) => edit(id, 'decay', (t) => { t.drum!.decay = v; })} />
            <Slider label="Brillance" value={track.drum.tone} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'tone', (t) => { t.drum!.tone = v; })} />
            {!track.drum.bank && <Slider label="Attaque" value={track.drum.punch} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'punch', (t) => { t.drum!.punch = v; })} />}
            {!track.drum.bank && <Slider label="Saturation" value={track.drum.drive} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'drive', (t) => { t.drum!.drive = v; })} />}
            {!track.drum.bank && <Slider label="Bruit" value={track.drum.noise} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'noise', (t) => { t.drum!.noise = v; })} />}
            <div className="row">
              <span className="small muted">Ou un sample :</span>
              <select value={track.sampleId ?? ''} onChange={(e) => edit(id, 'smp', (t) => { t.sampleId = e.target.value || undefined; })} className="grow" aria-label="Sample">
                <option value="">— son synthétisé —</option>
                {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </Section>
        )}

        {track.kind === 'synth' && track.synth && (
          <Section title={track.synth.bank ? 'Instrument enregistré' : track.synth.model ? 'Instrument modélisé' : 'Synthé'}>
            <select value={track.synth.preset} onChange={(e) => edit(id, 'preset', (t) => { t.synth = synthPreset(e.target.value); })} aria-label="Preset">
              {Object.entries(SYNTH_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}{v.patch.model ? ' (modélisé)' : ''}</option>)}
            </select>
            {bankList.length > 0 && (
              <select value={refKey(track.synth.bank)} onChange={(e) => {
                const ref = refOf(bankList, e.target.value);
                edit(id, 'sbank', (t) => {
                  if (!t.synth) return;
                  if (ref) {
                    // the recording brings its own envelope: the track's starts neutral
                    if (!t.synth.bank) {
                      t.synth.attack = 0;
                      t.synth.release = Math.min(t.synth.release, 0.4);
                      t.synth.cutoff = Math.max(t.synth.cutoff, 17000);
                    }
                    t.synth.bank = ref;
                  } else delete t.synth.bank;
                });
                previewLater(id);
              }} aria-label="Instrument enregistré">
                <option value="">— son BeatCrew ({SYNTH_PRESETS[track.synth.preset]?.label ?? track.synth.preset}) —</option>
                {bankList.map((b) => (
                  <optgroup key={b.id} label={b.name}>
                    {b.presets.filter((p) => p.bank !== 128).map((p) => <option key={presetKey(b.id, p)} value={presetKey(b.id, p)}>{p.name}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
            {track.synth.bank && !banksHave(bankList, track.synth.bank.id) && <p className="muted small">La banque de « {track.synth.bank.name} » n’est pas sur cet appareil : le son BeatCrew joue à sa place.</p>}
            {track.synth.bank && <p className="muted small">Chaque note joue l’enregistrement de l’instrument (avec ses nuances). Le filtre, l’attaque, la relâche et le volume restent réglables.</p>}
            {!track.synth.bank && track.synth.model && <p className="muted small">Chaque note est calculée à partir de la physique de l’instrument (cordes, marteau, lames…), en deux nuances. Le filtre, l’attaque, la relâche et le volume restent réglables.</p>}
            <Slider label="Filtre" value={Math.log2(track.synth.cutoff)} min={Math.log2(60)} max={Math.log2(18000)} fmt={(v) => `${Math.round(2 ** v)} Hz`} onChange={(v) => edit(id, 'cut', (t) => { t.synth!.cutoff = Math.round(2 ** v); })} />
            <Slider label="Résonance" value={track.synth.reso} min={0.1} max={12} step={0.1} onChange={(v) => edit(id, 'reso', (t) => { t.synth!.reso = v; })} />
            <Slider label="Attaque" value={track.synth.attack} min={0} max={2} onChange={(v) => edit(id, 'att', (t) => { t.synth!.attack = v; })} />
            {!track.synth.model && !track.synth.bank && <Slider label="Décroissance" value={track.synth.decay} min={0.02} max={4} onChange={(v) => edit(id, 'dec', (t) => { t.synth!.decay = v; })} />}
            {!track.synth.model && !track.synth.bank && <Slider label="Maintien" value={track.synth.sustain} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'sus', (t) => { t.synth!.sustain = v; })} />}
            <Slider label="Relâche" value={track.synth.release} min={0.01} max={4} onChange={(v) => edit(id, 'rel', (t) => { t.synth!.release = v; })} />
            {!track.synth.model && !track.synth.bank && <Slider label="Voix (unisson)" value={track.synth.unison} min={1} max={7} step={1} onChange={(v) => edit(id, 'uni', (t) => { t.synth!.unison = v; })} />}
            <Slider label="Volume" value={track.synth.gain} min={-30} max={6} step={0.5} fmt={(v) => `${v} dB`} onChange={(v) => edit(id, 'sgain', (t) => { t.synth!.gain = v; })} />
            {!track.synth.model && !track.synth.bank && (
              <div className="row">
                <Chip on={track.synth.mono} onClick={() => edit(id, 'mono', (t) => { t.synth!.mono = !t.synth!.mono; })}>Mono</Chip>
                {track.synth.mono && <Slider label="Glide" value={track.synth.glide} min={0} max={0.5} onChange={(v) => edit(id, 'glide', (t) => { t.synth!.glide = v; })} />}
              </div>
            )}
          </Section>
        )}

        {track.kind === 'bass' && track.bass && (
          <Section title="Basse / 808">
            <select value={track.bass.preset} onChange={(e) => edit(id, 'bpreset', (t) => { const bank = t.bass?.bank; t.bass = bassPreset(e.target.value); if (bank) t.bass.bank = bank; })} aria-label="Preset de basse">
              {Object.entries(BASS_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            {bankList.length > 0 && (
              <select
                value={refKey(track.bass.bank)} aria-label="Basse enregistrée"
                onChange={(e) => {
                  const ref = refOf(bankList, e.target.value);
                  edit(id, 'bbank', (t) => {
                    if (!t.bass) return;
                    if (ref) t.bass.bank = ref;
                    else delete t.bass.bank;
                  });
                  previewLater(id);
                }}
              >
                <option value="">— basse BeatCrew —</option>
                {bankList.map((b) => (
                  <optgroup key={b.id} label={b.name}>
                    {b.presets.filter((p) => p.bank !== 128).map((p) => <option key={presetKey(b.id, p)} value={presetKey(b.id, p)}>{p.name}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
            {track.bass.bank && !banksHave(bankList, track.bass.bank.id) && <p className="muted small">La banque de « {track.bass.bank.name} » n’est pas sur cet appareil : la basse BeatCrew joue à sa place.</p>}
            <Slider label="Longueur" value={track.bass.decay} min={0} max={4} onChange={(v) => edit(id, 'bdecay', (t) => { t.bass!.decay = v; })} />
            <Slider label="Punch" value={track.bass.punch} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'bpunch', (t) => { t.bass!.punch = v; })} />
            <Slider label="Saturation" value={track.bass.drive} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'bdrive', (t) => { t.bass!.drive = v; })} />
            <Slider label="Glissé" value={track.bass.glide} min={0.01} max={0.4} fmt={(v) => `${Math.round(v * 1000)} ms`} onChange={(v) => edit(id, 'bglide', (t) => { t.bass!.glide = v; })} />
            <Slider label="Brillance" value={track.bass.tone} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'btone', (t) => { t.bass!.tone = v; })} />
          </Section>
        )}

        {track.kind === 'sampler' && track.sampler && (
          <Section title="Sampler">
            <select value={track.sampleId ?? ''} onChange={(e) => edit(id, 'ssmp', (t) => { t.sampleId = e.target.value; })} aria-label="Sample">
              {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="seg" role="group" aria-label="Mode du sampler">
              {(['oneshot', 'chromatic', 'slices'] as SamplerMode[]).map((mode) => (
                <Tgl key={mode} on={track.sampler!.mode === mode} onClick={() => edit(id, 'mode', (t) => { t.sampler!.mode = mode; })}>
                  {mode === 'oneshot' ? 'One-shot' : mode === 'chromatic' ? 'Chromatique' : `Chops (${track.sampler!.slices.length})`}
                </Tgl>
              ))}
            </div>
            <Slider label="Transposer" value={track.sampler.pitch} min={-24} max={24} step={1} fmt={(v) => `${v > 0 ? '+' : ''}${v} dt`} onChange={(v) => edit(id, 'pitch', (t) => { t.sampler!.pitch = v; })} />
            <Slider label="Volume" value={track.sampler.gain} min={-30} max={12} step={0.5} fmt={(v) => `${v} dB`} onChange={(v) => edit(id, 'gain', (t) => { t.sampler!.gain = v; })} />
            <Slider label="Attaque" value={track.sampler.attack} min={0} max={1} onChange={(v) => edit(id, 'satt', (t) => { t.sampler!.attack = v; })} />
            <Slider label="Relâche" value={track.sampler.release} min={0.005} max={2} onChange={(v) => edit(id, 'srel', (t) => { t.sampler!.release = v; })} />
            {track.sampler.mode === 'chromatic' && (
              <Slider label="Note racine" value={track.sampler.rootNote} min={24} max={96} step={1} fmt={(v) => midiToName(v)} onChange={(v) => edit(id, 'root', (t) => { t.sampler!.rootNote = v; })} />
            )}
            <div className="row wrap">
              <Chip on={track.sampler.reverse} onClick={() => edit(id, 'rev', (t) => { t.sampler!.reverse = !t.sampler!.reverse; })}>À l’envers</Chip>
              <Chip on={track.sampler.choke} onClick={() => edit(id, 'choke', (t) => { t.sampler!.choke = !t.sampler!.choke; })}>Mono (choke)</Chip>
              <Chip on={track.sampler.loop} onClick={() => edit(id, 'loop', (t) => { t.sampler!.loop = !t.sampler!.loop; })}>Boucle</Chip>
            </div>
          </Section>
        )}

        <Section title="Macros famille (agents + manuel)">
          <p className="hint">
            Posées par les agents selon le rôle et le style. Touche un curseur :
            il se verrouille et les agents ne le retoucheront plus.
          </p>
          {MACRO_IDS.map((macroId) => {
            const macros = track.macros ?? DEFAULT_MACROS;
            const locked = (track.macroLocks ?? []).includes(macroId);
            return (
              <div className="row" key={macroId} style={{ alignItems: 'center', gap: 6 }}>
                <div className="grow">
                  <Slider
                    label={MACRO_LABELS[macroId]}
                    value={macros[macroId]}
                    min={0} max={1} fmt={pct}
                    onChange={(v) => {
                      edit(id, `macro-${macroId}`, (t) => { applyMacros(t, { [macroId]: v }, 'manuel'); });
                      previewLater(id);
                    }}
                  />
                </div>
                <Chip
                  on={locked}
                  aria-label={`${locked ? 'Déverrouiller' : 'Verrouiller'} la macro ${MACRO_LABELS[macroId]} de ${track.name}`}
                  title={locked ? 'Verrouillée : les agents ne la touchent plus' : 'Automatique : les agents peuvent la régler'}
                  onClick={() => edit(id, `macrolock-${macroId}`, (t) => {
                    const locks = new Set(t.macroLocks ?? []);
                    if (locks.has(macroId)) locks.delete(macroId); else locks.add(macroId);
                    t.macroLocks = [...locks];
                    if (!t.macros) t.macros = { ...DEFAULT_MACROS };
                  })}
                >
                  {locked ? 'Verrouillé' : 'Auto'}
                </Chip>
              </div>
            );
          })}
        </Section>

        <Section title="Mixage">
          <Slider label="Volume" value={m.volume} min={-40} max={6} step={0.5} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`} onChange={(v) => edit(id, 'vol', (t) => { t.mixer.volume = v; })} />
          <Slider label="Panoramique" value={m.pan} min={-1} max={1} fmt={(v) => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `G${Math.round(-v * 100)}` : `D${Math.round(v * 100)}`)} onChange={(v) => edit(id, 'pan', (t) => { t.mixer.pan = v; })} />
          <Slider label="Largeur" value={m.width ?? 0} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'wid', (t) => { t.mixer.width = v; })} />
          <Slider label="Reverb" value={m.reverb} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'rvb', (t) => { t.mixer.reverb = v; })} />
          <Slider label="Delay" value={m.delay} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'dly', (t) => { t.mixer.delay = v; })} />
          <Slider label="Coupe-bas" value={Math.log2(m.lowCut)} min={Math.log2(20)} max={Math.log2(1500)} fmt={(v) => `${Math.round(2 ** v)} Hz`} onChange={(v) => edit(id, 'lc', (t) => { t.mixer.lowCut = Math.round(2 ** v); })} />
          <Slider label="Saturation" value={m.drive} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'mdrive', (t) => { t.mixer.drive = v; })} />
          <Slider label="Phaser" value={m.phaser ?? 0} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'phaser', (t) => { t.mixer.phaser = v; })} />
          <Slider label="Bitcrusher" value={m.crush ?? 0} min={0} max={1} fmt={(v) => (v < 0.01 ? 'off' : `${Math.round(16 - v * 12)} bits`)} onChange={(v) => edit(id, 'crush', (t) => { t.mixer.crush = v; })} />
          <Slider label="Sidechain" value={m.sidechain} min={0} max={1} fmt={pct} onChange={(v) => edit(id, 'sc', (t) => { t.mixer.sidechain = v; })} />
        </Section>
      </div>

      <Section title="Automation">
        <AutomationEditor track={track} />
      </Section>
    </div>
  );
}
