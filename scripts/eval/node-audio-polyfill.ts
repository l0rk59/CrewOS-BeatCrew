// Polyfill harnais Node (v14, 2026-12-18) — cause tranchée du harnais
// de rendu cassé sur rap/amapiano/maqâm/libre.
//
// Cause prouvée en minimal sur node-web-audio-api 1.0.9 (et 0.21.5,
// même casse à la base v12) : `AudioParam.setTargetAtTime(target, t,
// tau)` extrapole l'exponentielle AVANT t au lieu de tenir la valeur
// précédente. DC 1 -> setTargetAtTime(0, 0.5, 0.005) donne 3,4e38 à
// t=0,49 s (exp((0,5-t)/tau)), là où la spec WebAudio dit : avant
// startTime, la valeur est celle de la timeline précédente. Le même
// graphe rendu par un moteur conforme (web-audio-api pur JS) est sain :
// flûte rap solo -46,1 LUFS contre -0,6 dans le moteur Node, fader
// -27,6. L'app navigateur/Xiaomi (Chromium, setTarget conforme) n'est
// donc pas touchée ; seul le harnais Node l'était. Les univers
// « sains » (afro/raga/flamenco) n'avaient simplement pas de
// setTarget à grand rapport écart/tau audible (choke mono tau 5 ms
// après une note longue = explosion écrêtée au plafond master, mesure
// hook énorme, drive poussé au plancher, morceau quasi silencieux).
//
// Correctif à la cause, côté harnais : ancrer chaque setTargetAtTime
// par un setValueAtTime(v0, t) où v0 est la valeur spec de la timeline
// à t, suivie par ce module (événements interceptés par paramètre).
// Avec l'ancre au même instant, le moteur Node rend la décroissance
// correcte (vérifié en minimal : pic 0,35, décroissance exponentielle
// conforme). Aucun changement de sémantique pour un moteur conforme :
// l'ancre y est un no-op (même valeur, même instant).
//
// Second écart moteur : `WaveShaperNode.curve = null` loggé « not
// supported yet » et ignoré (ancienne courbe conservée, assignation
// unique). Ici on saute l'assignation null en silence : identité si
// aucune courbe, ancienne courbe sinon — divergence bornée et dite :
// les seuls null restants sont drive/saturation à 0, chemins alors
// hors chaîne (strip recâblé) ou à blend nul (master). Le cas 808
// (curve=null en pleine chaîne) est corrigé dans l'app (voices.ts :
// le shaper série n'est plus créé pour 808/808par).

export type ParamEventType =
  | 'setValue' | 'linearRamp' | 'exponentialRamp' | 'setTarget' | 'setValueCurve';

export interface ParamEvent {
  type: ParamEventType;
  time: number;
  value: number;
  tau?: number;
  curve?: Float32Array;
  duration?: number;
  seq: number;
}

function sorted(events: ParamEvent[]): ParamEvent[] {
  return [...events].sort((a, b) => a.time - b.time || a.seq - b.seq);
}

/**
 * Valeur spec d'une timeline AudioParam à t (partie intrinsic seule,
 * sans les entrées connectées type LFO qui s'ajoutent par-dessus).
 */
export function paramValueAt(events: ParamEvent[], intrinsic: number, t: number): number {
  const evs = sorted(events);
  // dernier événement commencé à t ou avant
  let idx = -1;
  for (let i = 0; i < evs.length; i++) {
    if (evs[i].time <= t) idx = i;
    else break;
  }
  if (idx < 0) {
    const first = evs[0];
    if (first && (first.type === 'linearRamp' || first.type === 'exponentialRamp') && first.time > 0) {
      // rampe sans ancre : segment depuis (0, intrinsic), comme les navigateurs
      const k = Math.max(0, Math.min(1, t / first.time));
      if (first.type === 'linearRamp') return intrinsic + (first.value - intrinsic) * k;
      if (intrinsic > 0 && first.value > 0) return intrinsic * Math.pow(first.value / intrinsic, k);
    }
    return intrinsic;
  }
  const e = evs[idx];
  let value: number;
  let anchorTime = e.time;
  let anchorValue: number;
  switch (e.type) {
    case 'setValue':
    case 'linearRamp':
    case 'exponentialRamp':
      value = e.value;
      anchorValue = e.value;
      break;
    case 'setTarget': {
      const v0 = paramValueAt(evs.slice(0, idx), intrinsic, e.time);
      const tau = Math.max(1e-6, e.tau ?? 0.01);
      value = e.value + (v0 - e.value) * Math.exp(-(t - e.time) / tau);
      anchorValue = v0;
      break;
    }
    case 'setValueCurve': {
      const curve = e.curve!;
      const dur = Math.max(1e-9, e.duration ?? 0);
      const pos = Math.max(0, Math.min(1, (t - e.time) / dur)) * (curve.length - 1);
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      value = curve[i0] * (1 - frac) + curve[Math.min(curve.length - 1, i0 + 1)] * frac;
      anchorTime = e.time + dur;
      anchorValue = curve[curve.length - 1];
      if (t < anchorTime) return value;
      break;
    }
  }
  // rampe suivante : le segment court de l'ancre à son extrémité
  const next = evs[idx + 1];
  if (next && next.time > t && (next.type === 'linearRamp' || next.type === 'exponentialRamp')
    && e.type !== 'setTarget' && e.type !== 'setValueCurve') {
    const span = next.time - anchorTime;
    if (span > 0) {
      const k = Math.max(0, Math.min(1, (t - anchorTime) / span));
      if (next.type === 'linearRamp') return anchorValue + (next.value - anchorValue) * k;
      if (anchorValue > 0 && next.value > 0) return anchorValue * Math.pow(next.value / anchorValue, k);
      return anchorValue + (next.value - anchorValue) * k;
    }
  }
  return value;
}

interface Tracked {
  intrinsic: number;
  events: ParamEvent[];
  seq: number;
}

type AnyParam = {
  value: number;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
  exponentialRampToValueAtTime(v: number, t: number): unknown;
  setTargetAtTime(v: number, t: number, tau: number): unknown;
  setValueCurveAtTime(c: Float32Array, t: number, d: number): unknown;
  cancelScheduledValues(t: number): unknown;
  cancelAndHoldAtTime?(t: number): unknown;
};

/**
 * Installe le polyfill sur les prototypes du moteur Node chargé.
 * Idempotent par prototype. Retourne le nombre d'ancres posées via
 * le compteur partagé (preuve d'activation dans les rapports).
 */
export const polyfillStats = { anchors: 0, curveNullSkipped: 0 };
const installed = new WeakSet<object>();

export function installNodeAudioPolyfill(wa: Record<string, unknown>): void {
  const AudioParamCtor = wa.AudioParam as { prototype: AnyParam } | undefined;
  if (!AudioParamCtor || installed.has(AudioParamCtor.prototype)) return;
  installed.add(AudioParamCtor.prototype);
  const proto = AudioParamCtor.prototype;
  const tracked = new WeakMap<object, Tracked>();
  const track = (p: AnyParam): Tracked => {
    let tr = tracked.get(p);
    if (!tr) {
      tr = { intrinsic: p.value, events: [], seq: 0 };
      tracked.set(p, tr);
    }
    return tr;
  };
  const push = (p: AnyParam, e: Omit<ParamEvent, 'seq'>) => {
    const tr = track(p);
    tr.events.push({ ...e, seq: tr.seq++ });
  };

  const orig = {
    setValueAtTime: proto.setValueAtTime,
    linearRampToValueAtTime: proto.linearRampToValueAtTime,
    exponentialRampToValueAtTime: proto.exponentialRampToValueAtTime,
    setTargetAtTime: proto.setTargetAtTime,
    setValueCurveAtTime: proto.setValueCurveAtTime,
    cancelScheduledValues: proto.cancelScheduledValues,
    cancelAndHoldAtTime: proto.cancelAndHoldAtTime,
  };

  proto.setValueAtTime = function (this: AnyParam, v: number, t: number) {
    push(this, { type: 'setValue', time: t, value: v });
    return orig.setValueAtTime.call(this, v, t);
  };
  proto.linearRampToValueAtTime = function (this: AnyParam, v: number, t: number) {
    push(this, { type: 'linearRamp', time: t, value: v });
    return orig.linearRampToValueAtTime.call(this, v, t);
  };
  proto.exponentialRampToValueAtTime = function (this: AnyParam, v: number, t: number) {
    push(this, { type: 'exponentialRamp', time: t, value: v });
    return orig.exponentialRampToValueAtTime.call(this, v, t);
  };
  proto.setValueCurveAtTime = function (this: AnyParam, c: Float32Array, t: number, d: number) {
    push(this, { type: 'setValueCurve', time: t, value: c[c.length - 1] ?? 0, curve: new Float32Array(c), duration: d });
    return orig.setValueCurveAtTime.call(this, c, t, d);
  };
  proto.setTargetAtTime = function (this: AnyParam, target: number, t: number, tau: number) {
    const tr = track(this);
    const v0 = paramValueAt(tr.events, tr.intrinsic, t);
    // ancre spec : même valeur au même instant, no-op en moteur conforme,
    // elle borne l'extrapolation arrière du moteur Node.
    push(this, { type: 'setValue', time: t, value: v0 });
    orig.setValueAtTime.call(this, v0, t);
    polyfillStats.anchors++;
    push(this, { type: 'setTarget', time: t, value: target, tau });
    return orig.setTargetAtTime.call(this, target, t, tau);
  };
  proto.cancelScheduledValues = function (this: AnyParam, t: number) {
    const tr = track(this);
    const v = paramValueAt(tr.events, tr.intrinsic, t);
    tr.events = tr.events.filter((e) => e.time < t);
    tr.events.push({ type: 'setValue', time: t, value: v, seq: tr.seq++ });
    return orig.cancelScheduledValues.call(this, t);
  };
  if (orig.cancelAndHoldAtTime) {
    proto.cancelAndHoldAtTime = function (this: AnyParam, t: number) {
      const tr = track(this);
      const v = paramValueAt(tr.events, tr.intrinsic, t);
      tr.events = tr.events.filter((e) => e.time < t);
      tr.events.push({ type: 'setValue', time: t, value: v, seq: tr.seq++ });
      return orig.cancelAndHoldAtTime!.call(this, t);
    };
  }
  const valueDesc = Object.getOwnPropertyDescriptor(proto, 'value');
  if (valueDesc?.set && valueDesc.configurable) {
    const origSet = valueDesc.set;
    Object.defineProperty(proto, 'value', {
      ...valueDesc,
      set(this: AnyParam, v: number) {
        track(this).intrinsic = v;
        origSet.call(this, v);
      },
    });
  }

  const WaveShaperCtor = wa.WaveShaperNode as { prototype: object } | undefined;
  const curveDesc = WaveShaperCtor
    ? Object.getOwnPropertyDescriptor(WaveShaperCtor.prototype, 'curve')
    : undefined;
  if (WaveShaperCtor && curveDesc?.set && curveDesc.configurable) {
    const origSet = curveDesc.set;
    Object.defineProperty(WaveShaperCtor.prototype, 'curve', {
      ...curveDesc,
      set(this: object, curve: Float32Array | null) {
        if (curve === null) {
          // moteur Node : null non supporté (log + ancienne courbe gardée).
          // On saute en silence, même résultat audio, sans le spam.
          polyfillStats.curveNullSkipped++;
          return;
        }
        origSet.call(this, curve);
      },
    });
  }
}

/** Charge le moteur Node (V7_WEB_AUDIO), installe globals + polyfill. */
export async function loadNodeWebAudio(): Promise<typeof import('../../src/audio/engine/render')> {
  const modPath = process.env.V7_WEB_AUDIO;
  if (!modPath) { console.error('V7_WEB_AUDIO requis'); process.exit(2); }
  const wa = await import(modPath) as Record<string, unknown>;
  for (const k of Object.keys(wa)) {
    if (/^[A-Z]/.test(k)) (globalThis as Record<string, unknown>)[k] = wa[k];
  }
  installNodeAudioPolyfill(wa);
  return import('../../src/audio/engine/render');
}
