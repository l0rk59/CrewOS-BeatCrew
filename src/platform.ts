// What differs between Android (Capacitor), Windows / Linux (Electron) and
// a plain browser: mostly how files are saved.

import { Capacitor, registerPlugin } from '@capacitor/core';
import { createSerializedWriter, type SecretStoreKind, type SerializedWriter } from './state/secret-storage';

export type { SecretStoreKind };

/** The Android Keystore (SecureStorePlugin.java): secrets encrypted by a key that never leaves the phone. */
interface SecureStorePlugin {
  available(): Promise<{ value: boolean }>;
  get(o: { name: string }): Promise<{ value: string | null }>;
  set(o: { name: string; value: string }): Promise<{ value: boolean }>;
}
const AndroidSecureStore = registerPlugin<SecureStorePlugin>('SecureStore');

/** Deep links beatcrew:// + navigateur système (AppLinksPlugin.java). */
interface AppLinksPlugin {
  openExternal(o: { url: string }): Promise<void>;
  addListener(event: 'deepLink', cb: (data: { url: string }) => void): Promise<{ remove(): Promise<void> }>;
}
const AndroidAppLinks = registerPlugin<AppLinksPlugin>('AppLinks');
const onAndroid = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

interface NativeBridge {
  saveFile(name: string, data: Uint8Array): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  /**
   * Le coffre de secrets du système (Electron safeStorage) : 'secure'
   * (chiffré), 'basic' (Linux basic_text, simple obfuscation) ou 'none'.
   * secretAvailable est l'ancien booléen, gardé en repli si la coquille
   * desktop est plus ancienne que la page.
   */
  secretStore?(): Promise<string>;
  secretAvailable?(): Promise<boolean>;
  secretGet?(name: string): Promise<string | null>;
  secretSet?(name: string, value: string): Promise<boolean>;
  onDeepLink?(callback: (url: string) => void): () => void;
  downloadAndInstallUpdate?(url: string, sha256: string, size: number, fileName: string):
    Promise<{ ok: boolean; message?: string; error?: string }>;
  platform: string;
}

declare global {
  interface Window {
    beatcrewNative?: NativeBridge;
  }
}

/** Web demo build (published as a Claude artifact): no downloads, no network, no microphone. */
export const DEMO = import.meta.env.VITE_DEMO === '1';

/**
 * Where reports of AI-generated text go (the publisher's address, set when
 * building a release: VITE_REPORT_EMAIL). Without it, a report is copied for
 * the user to send.
 */
export const REPORT_EMAIL = (import.meta.env.VITE_REPORT_EMAIL as string | undefined) ?? '';

/** The app's version (package.json), for reports and the credits. */
export const APP_VERSION = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? 'dev';

/** Opens a mail to the publisher, or copies the text. Returns what happened. */
export async function sendReport(subject: string, body: string): Promise<'mail' | 'copied' | 'failed'> {
  if (REPORT_EMAIL) {
    window.open(`mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_blank');
    return 'mail';
  }
  try {
    await navigator.clipboard.writeText(`${subject}\n\n${body}`);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/**
 * Approbation explicite, fail-closed : en démo (confirm() refusé dans les
 * frames sandboxées) et en cas d'exception, la réponse est NON. Une action
 * destructive/cloud ne doit jamais être approuvée par défaut parce que la
 * boîte de confirmation n'a pas pu s'afficher.
 */
export function confirmAction(message: string): boolean {
  if (DEMO) return false;
  try {
    return window.confirm(message) === true;
  } catch {
    return false;
  }
}

export const platform = {
  isElectron: typeof window !== 'undefined' && !!window.beatcrewNative,
  isAndroid: Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android',
  isNative: Capacitor.isNativePlatform(),
  name(): string {
    if (window.beatcrewNative) return window.beatcrewNative.platform === 'win32' ? 'Windows' : window.beatcrewNative.platform;
    if (Capacitor.isNativePlatform()) return Capacitor.getPlatform();
    return 'web';
  },
};

function toBase64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

/**
 * Saves a file where the user can find it. Returns a short description of
 * where it went (or null if cancelled).
 */
export async function saveFile(name: string, data: Uint8Array, mime: string): Promise<string | null> {
  if (DEMO) throw new Error('Les exports se font dans l’app Android ou Windows : cette démo web ne peut pas télécharger de fichiers.');
  if (window.beatcrewNative) {
    return window.beatcrewNative.saveFile(name, data);
  }
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    // Dossier d'export dédié : file_paths.xml n'expose que cache/exports/
    // au FileProvider, pas tout le cache ni le stockage externe (audit S5).
    const written = await Filesystem.writeFile({ path: `exports/${name.split('/').pop()}`, data: toBase64(data), directory: Directory.Cache, recursive: true });
    try {
      await Share.share({ title: name, files: [written.uri], dialogTitle: 'Enregistrer ou envoyer' });
      return 'partagé';
    } catch {
      // Partage annulé ou échoué : ne jamais rapporter un succès.
      // Le fichier reste dans le cache de l’app, l’UI le dit.
      return 'dans le cache de l’app (partage annulé ou échoué — réexporte pour l’enregistrer)';
    }
  }
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'téléchargé';
}

/**
 * Ouvre le sélecteur de fichier. Se résout avec les fichiers choisis, ou
 * avec une liste vide si l'utilisateur annule (événement `cancel`, audit
 * R11) : avant, la promesse restait pendante pour toujours et l'input
 * traînait dans le DOM. L'input est retiré dans les deux cas, une seule fois.
 */
export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let done = false;
    const finish = (files: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.onchange = () => finish(input.files ? [...input.files] : []);
    input.oncancel = () => finish([]);
    document.body.appendChild(input);
    input.click();
  });
}

/** Deep links natifs validés par la coquille ; le renderer revalide avant navigation. */
export function onNativeDeepLink(callback: (url: string) => void): () => void {
  if (window.beatcrewNative?.onDeepLink) return window.beatcrewNative.onDeepLink(callback);
  if (onAndroid()) {
    // Android : AppLinksPlugin relaie beatcrew:// (dont retour OAuth
    // Spotify), y compris à froid (événement retenu jusqu'à l'abonnement).
    let removed = false;
    let handle: { remove(): Promise<void> } | undefined;
    void AndroidAppLinks.addListener('deepLink', (data) => {
      if (typeof data?.url === 'string' && data.url.length <= 4096) callback(data.url);
    }).then((h) => { handle = h; if (removed) void h.remove(); }).catch(() => undefined);
    return () => { removed = true; void handle?.remove().catch(() => undefined); };
  }
  return () => undefined;
}

export function openExternal(url: string): void {
  if (window.beatcrewNative) void window.beatcrewNative.openExternal(url);
  else if (onAndroid()) {
    // Navigateur système obligatoire pour OAuth : window.open dans la
    // WebView naviguerait l'app elle-même. Repli honnête si le plugin
    // natif est absent (ancien APK) : nouvel onglet.
    void AndroidAppLinks.openExternal({ url }).catch(() => {
      window.open(url, '_blank', 'noopener');
    });
  } else window.open(url, '_blank', 'noopener');
}

let storeKind: SecretStoreKind = 'none';

/**
 * Demande à la coquille quel coffre le système offre pour les secrets
 * (Keystore Android, safeStorage desktop, basic_text Linux sans trousseau,
 * ou rien dans un navigateur). À appeler au démarrage, avant tout
 * enregistrement de réglages.
 */
export async function initSecureStore(): Promise<SecretStoreKind> {
  try {
    if (onAndroid()) {
      storeKind = (await AndroidSecureStore.available()).value === true ? 'secure' : 'none';
    } else if (typeof window !== 'undefined' && window.beatcrewNative?.secretStore) {
      const kind = await window.beatcrewNative.secretStore();
      storeKind = kind === 'secure' || kind === 'basic' ? kind : 'none';
    } else if (typeof window !== 'undefined' && window.beatcrewNative?.secretAvailable) {
      storeKind = (await window.beatcrewNative.secretAvailable()) ? 'secure' : 'none';
    } else {
      storeKind = 'none';
    }
  } catch {
    storeKind = 'none';
  }
  return storeKind;
}

/** Le coffre disponible sur cet appareil, tel que sondé au démarrage. */
export function secretStoreKind(): SecretStoreKind {
  return storeKind;
}

/** True seulement si les secrets sont chiffrés par le système (pas basic_text). */
export function hasSecureStore(): boolean {
  return storeKind === 'secure';
}

export async function secretGet(name: string): Promise<string | null> {
  try {
    await writers.get(name)?.flush();
    if (onAndroid()) return (await AndroidSecureStore.get({ name })).value ?? null;
    return (await window.beatcrewNative?.secretGet?.(name)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Écritures de secret sérialisées et regroupées (audit S4) : le champ clé
 * sauvegarde à chaque frappe, et des écritures read-modify-write concurrentes
 * pouvaient se recouvrir jusqu'à ressusciter une clé effacée. Une file par
 * nom, debounce de 400 ms, effacement immédiat.
 */
const writers = new Map<string, SerializedWriter<string>>();

function writerFor(name: string): SerializedWriter<string> {
  let w = writers.get(name);
  if (!w) {
    w = createSerializedWriter<string>(async (value) => {
      try {
        if (onAndroid()) return (await AndroidSecureStore.set({ name, value })).value === true;
        return (await window.beatcrewNative?.secretSet?.(name, value)) ?? false;
      } catch {
        return false;
      }
    });
    writers.set(name, w);
  }
  return w;
}

export function secretSet(name: string, value: string): Promise<boolean> {
  return writerFor(name).write(value, { immediate: value === '' });
}
