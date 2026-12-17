import type { ButtonHTMLAttributes } from 'react';

/** Bouton toggle factorisé (budget bundle) : classe `on` + aria-pressed
 *  dérivés de `on`, le reste passe tel quel (title, disabled, style…). */
export function Tgl({ on, cls, className, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { on?: unknown; cls?: string }) {
  return (
    <button
      {...p}
      aria-pressed={p['aria-pressed'] ?? !!on}
      className={`${cls ? `${cls} ` : ''}${on ? 'on' : ''}${className ? ` ${className}` : ''}`}
    />
  );
}

export function Chip(p: ButtonHTMLAttributes<HTMLButtonElement> & { on?: unknown }) {
  return <Tgl cls="chip" {...p} />;
}

