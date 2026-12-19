// Téléphone comme instrument (points 1-4, 2026-12-17) : capteurs de
// mouvement → gestes musicaux. Code préparé et testé ici en logique pure
// (détection de secousse, inclinaison → filtre/pan/hauteur) ; la
// validation sur le Xiaomi 15T Pro de Lorenzo reste à faire avec lui :
// disponibilité de DeviceMotion dans la WebView Capacitor, seuils réels,
// latence. Rien n'est présenté comme validé sur son matériel.
//
// Gestes :
// - secousse franche = frappe (vélocité selon la force), anti-rebond ;
// - inclinaison avant/arrière (beta) = ouverture du filtre master live ;
// - inclinaison gauche/droite (gamma) = panoramique live + degré de
//   gamme pour la frappe mélodique (toujours dans la tonalité du projet).

import { errorFr } from '../core/util';
import type { KeySignature } from '../core/types';
import { degreePitch } from '../core/theory';

export interface SensorFrame {
  /** ms (performance.now ou horodatage d'événement) */
  t: number;
  /** accélération avec gravité, m/s² (null si le capteur ne la donne pas) */
  ax: number | null;
  ay: number | null;
  az: number | null;
  /** orientation degrés : beta avant/arrière, gamma gauche/droite */
  beta: number | null;
  gamma: number | null;
}

export interface ShakeHit {
  t: number;
  /** 0..1 */
  velocity: number;
  /** écart d'accélération mesuré, m/s² */
  strength: number;
}

const G = 9.81;

/**
 * Détecteur de secousse : écart de la norme d'accélération à la gravité,
 * seuil + période réfractaire. Pur et déterministe : testé sur trames
 * synthétiques, seuils à recalibrer sur le Xiaomi réel.
 */
export class ShakeDetector {
  private lastHitAt = -Infinity;
  private smoothed = G;
  constructor(
    private threshold = 7,
    private refractoryMs = 180,
  ) {}

  feed(frame: SensorFrame): ShakeHit | null {
    if (frame.ax === null || frame.ay === null || frame.az === null) return null;
    const mag = Math.hypot(frame.ax, frame.ay, frame.az);
    // Lissage léger : la marche/le transport ne doit pas jouer de la batterie.
    this.smoothed = this.smoothed * 0.55 + mag * 0.45;
    const strength = Math.abs(mag - G) + Math.abs(mag - this.smoothed) * 0.6;
    if (strength < this.threshold) return null;
    if (frame.t - this.lastHitAt < this.refractoryMs) return null;
    this.lastHitAt = frame.t;
    return {
      t: frame.t,
      strength: Math.round(strength * 10) / 10,
      velocity: Math.max(0.25, Math.min(1, 0.35 + (strength - this.threshold) / 22)),
    };
  }

  reset(): void {
    this.lastHitAt = -Infinity;
    this.smoothed = G;
  }
}

export interface TiltParams {
  /** 0 fermé .. 1 ouvert */
  filter01: number;
  /** -1 gauche .. 1 droite */
  pan: number;
  /** degré dans la gamme, 0..6 (pour la frappe mélodique) */
  degree: number;
}

/**
 * Inclinaison → paramètres. Zone morte centrale (le téléphone tenu
 * normalement ne doit rien bouger), courses bornées et douces.
 * beta ~45° = tenu en main ; pencher en avant ouvre, en arrière ferme.
 */
export function tiltToParams(beta: number | null, gamma: number | null): TiltParams {
  const b = beta ?? 45;
  const g = gamma ?? 0;
  const dead = (v: number, zone: number) => (Math.abs(v) <= zone ? 0 : v - Math.sign(v) * zone);
  const filter01 = Math.max(0, Math.min(1, 0.72 + dead(b - 45, 6) / 55));
  const pan = Math.max(-1, Math.min(1, dead(g, 5) / 38));
  const degree = Math.max(0, Math.min(6, Math.round(((pan + 1) / 2) * 6)));
  return { filter01, pan, degree };
}

/** Hauteur mélodique du geste : degré de gamme autour de la tonique. */
export function tiltPitch(key: KeySignature, degree: number, baseOctave = 4): number {
  return degreePitch(key, Math.max(0, Math.min(6, degree)) - 3, baseOctave);
}

export type SensorAvailability =
  | { status: 'ready'; needsPermission: boolean }
  | { status: 'unavailable'; reason: string };

/** Ce que l'appareil/navigateur expose réellement, sans rien promettre. */
export function sensorAvailability(win: Window = window): SensorAvailability {
  const w = win as unknown as {
    DeviceMotionEvent?: { requestPermission?: () => Promise<string> };
    DeviceOrientationEvent?: unknown;
    isSecureContext?: boolean;
  };
  if (typeof w.DeviceMotionEvent === 'undefined' && typeof w.DeviceOrientationEvent === 'undefined') {
    return {
      status: 'unavailable',
      reason: 'Aucun capteur de mouvement exposé ici (PC sans accéléromètre, ou WebView qui ne les remonte pas). Sur le Xiaomi, à valider dans l’app installée ; en attendant, la simulation ci-dessous teste les gestes.',
    };
  }
  if (w.isSecureContext === false) {
    return {
      status: 'unavailable',
      reason: 'Contexte non sécurisé : les capteurs exigent HTTPS ou l’app installée.',
    };
  }
  return { status: 'ready', needsPermission: typeof w.DeviceMotionEvent?.requestPermission === 'function' };
}

export interface SensorCallbacks {
  onShake: (hit: ShakeHit) => void;
  onTilt: (params: TiltParams, frame: SensorFrame) => void;
  onError?: (message: string) => void;
}

/**
 * Adaptateur navigateur : écoute devicemotion/deviceorientation,
 * demande la permission quand la plateforme l'exige (iOS ; Android
 * Chrome/Capacitor ne la demandent en général pas), se désabonne proprement.
 */
export class SensorInstrument {
  private detector = new ShakeDetector();
  private listening = false;
  private lastTiltAt = 0;
  private beta: number | null = null;
  private gamma: number | null = null;

  constructor(private cb: SensorCallbacks) {}

  get active(): boolean {
    return this.listening;
  }

  private onMotion = (e: DeviceMotionEvent): void => {
    const a = e.accelerationIncludingGravity;
    const hit = this.detector.feed({
      t: performance.now(),
      ax: a?.x ?? null, ay: a?.y ?? null, az: a?.z ?? null,
      beta: this.beta, gamma: this.gamma,
    });
    if (hit) this.cb.onShake(hit);
  };

  private onOrientation = (e: DeviceOrientationEvent): void => {
    this.beta = e.beta;
    this.gamma = e.gamma;
    const now = performance.now();
    if (now - this.lastTiltAt < 50) return; // 20 Hz suffisent pour un filtre
    this.lastTiltAt = now;
    this.cb.onTilt(tiltToParams(e.beta, e.gamma), {
      t: now, ax: null, ay: null, az: null, beta: e.beta, gamma: e.gamma,
    });
  };

  async start(): Promise<boolean> {
    if (this.listening) return true;
    const avail = sensorAvailability();
    if (avail.status === 'unavailable') {
      this.cb.onError?.(avail.reason);
      return false;
    }
    try {
      const DME = (window as unknown as {
        DeviceMotionEvent?: { requestPermission?: () => Promise<string> };
      }).DeviceMotionEvent;
      if (typeof DME?.requestPermission === 'function') {
        const answer = await DME.requestPermission();
        if (answer !== 'granted') {
          this.cb.onError?.('Permission capteurs refusée : active-la dans les réglages du navigateur/de l’app, puis réessaie.');
          return false;
        }
      }
    } catch (e) {
      this.cb.onError?.(`Permission capteurs impossible (${errorFr(e)}).`);
      return false;
    }
    window.addEventListener('devicemotion', this.onMotion);
    window.addEventListener('deviceorientation', this.onOrientation);
    this.listening = true;
    return true;
  }

  stop(): void {
    if (!this.listening) return;
    window.removeEventListener('devicemotion', this.onMotion);
    window.removeEventListener('deviceorientation', this.onOrientation);
    this.listening = false;
    this.detector.reset();
  }

  /** Simulation honnête (PC/test) : mêmes chemins de code, gestes fabriqués. */
  simulateShake(velocity = 0.8): void {
    this.cb.onShake({ t: performance.now(), velocity, strength: 14 });
  }

  simulateTilt(beta: number, gamma: number): void {
    this.cb.onTilt(tiltToParams(beta, gamma), {
      t: performance.now(), ax: null, ay: null, az: null, beta, gamma,
    });
  }
}
