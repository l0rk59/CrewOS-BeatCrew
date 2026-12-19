import type { ButtonHTMLAttributes } from 'react';
import { clamp, frNum } from '../core/util';

/** Bouton toggle factorisé (budget bundle) : classe `on` + aria-pressed
 *  dérivés de `on`, le reste passe tel quel (title, disabled, style…).
 *  type=button par défaut (lot fiab3) : dans un formulaire, un toggle
 *  sans type soumettait le formulaire au lieu de basculer. */
export function Tgl({ on, cls, className, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { on?: unknown; cls?: string }) {
  return (
    <button
      {...p}
      type={p.type ?? 'button'}
      aria-pressed={p['aria-pressed'] ?? !!on}
      className={`${cls ? `${cls} ` : ''}${on ? 'on' : ''}${className ? ` ${className}` : ''}`}
    />
  );
}

/**
 * Bouton .btn factorisé (lot inf12, budget bundle) : ~275 copies de
 * className="btn small ghost…" dans ui/unified, une seule définition.
 * type=button par défaut comme Tgl (aucun .btn ne soumet de formulaire :
 * le seul formulaire, capture express, n'utilise pas .btn).
 */
export function Btn({ cls, className, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { cls?: string }) {
  return (
    <button
      {...p}
      type={p.type ?? 'button'}
      className={`btn${cls ? ` ${cls}` : ''}${className ? ` ${className}` : ''}`}
    />
  );
}

export function Chip(p: ButtonHTMLAttributes<HTMLButtonElement> & { on?: unknown }) {
  return <Tgl cls="chip" {...p} />;
}

/** dB en décimale FR partagé des curseurs (lot fiab3). */
export const dbLabel = (v: number): string => `${frNum(v, 1)} dB`;
export const signedDbLabel = (v: number): string => `${v > 0 ? '+' : ''}${dbLabel(v)}`;

/** Pourcentage FR partagé des curseurs (13 copies avant, lot fiab3). */
export const pctLabel = (v: number): string => `${Number.isFinite(v) ? Math.round(v * 100) : 0} %`;

/**
 * Curseur étiqueté factorisé (lot fiab3, budget bundle) : remplace les
 * copies Slider (TrackEditor) et Range (Vague6Panel). Valeur affichée
 * en décimale FR, jamais NaN (un projet restauré corrompu affichait
 * « NaN » et le range partait en vrille), aria-label toujours posé.
 */
export function Slider(props: {
  label: string; value: number; min: number; max: number; step?: number;
  fmt?: (v: number) => string; onChange: (v: number) => void;
}) {
  const { label, min, max, step = 0.01, fmt, onChange } = props;
  // Borné à [min, max] : une valeur restaurée hors bornes affichait
  // « 99900 % » pendant que le pouce restait collé au bout (lot fiab4).
  const value = Number.isFinite(props.value) ? clamp(props.value, min, max) : min;
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
        aria-label={label}
        onChange={(e) => onChange(+e.target.value)} />
      <span className="val">{fmt ? fmt(value) : Number.isInteger(step) ? value : frNum(value, 2)}</span>
    </label>
  );
}
