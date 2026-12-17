// CI #17 windows : la config electron-builder doit être valide avec et
// sans certificat. publisherName/certificate* vivent dans
// win.signtoolOptions, pas à plat dans win (schéma EB 26).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error module .mjs sans types
import { buildDesktopConfig } from '../scripts/desktop-config.mjs';

const scheme = JSON.parse(readFileSync('node_modules/app-builder-lib/scheme.json', 'utf8'));
const winKeys = Object.keys(scheme.definitions.WindowsConfiguration.properties);
const signKeys = Object.keys(scheme.definitions.WindowsSigntoolConfiguration.properties);
const base = { root: '/r', app: '/r/electron/app', electronVersion: '45.0.0', platform: 'win32' };

describe('config desktop electron-builder', () => {
  it('sans certificat : clés win valides, aucun champ certificat', () => {
    const c = buildDesktopConfig({ ...base, env: {} });
    for (const k of Object.keys(c.win)) expect(winKeys).toContain(k);
    for (const k of Object.keys(c.win.signtoolOptions)) expect(signKeys).toContain(k);
    expect(c.win.signtoolOptions.certificateFile).toBeUndefined();
    expect(c.win.publisherName).toBeUndefined();
  });
  it('avec certificat : certificateFile/Password dans signtoolOptions', () => {
    const c = buildDesktopConfig({ ...base, env: { WIN_CSC_LINK: 'cert.pfx', WIN_CSC_KEY_PASSWORD: 'x' } });
    for (const k of Object.keys(c.win)) expect(winKeys).toContain(k);
    expect(c.win.signtoolOptions).toMatchObject({ publisherName: 'Lorenzo', certificateFile: 'cert.pfx', certificatePassword: 'x' });
    expect(c.win.signAndEditExecutable).toBe(true);
  });
});
