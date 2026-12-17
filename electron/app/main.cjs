// BeatCrew desktop (Windows, Linux, macOS): the web app in an Electron window.
const { app, BrowserWindow, ipcMain, dialog, shell, session, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { isAppUrl, allowedExternalUrl, isAllowedSecretName, isAllowedSecretValue, allowedDeepLink, allowedUpdateUrl } = require('./guards.cjs');
const nodeCrypto = require('node:crypto');
const { spawn } = require('node:child_process');

// least privilege: the microphone (sampler), MIDI notes (no SysEx) and writing to the clipboard
const ALLOWED = new Set(['media', 'midi', 'clipboard-sanitized-write']);

// les seuls fichiers que la fenêtre peut charger : ceux de l'app (audit S5)
const DIST_DIR = path.join(__dirname, 'dist');

let mainWindow = null;
const pendingDeepLinks = [];

function deliverDeepLink(rawUrl) {
  const url = allowedDeepLink(rawUrl);
  if (!url) return;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('beatcrew-deep-link', url);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    pendingDeepLinks.push(url);
  }
}

function deepLinkFromArgv(argv) {
  return argv.find((arg) => allowedDeepLink(arg));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: '#0b0d12',
    title: 'BeatCrew',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // the audio scheduler must keep running when the window is behind others
      backgroundThrottling: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  win.webContents.once('did-finish-load', () => {
    while (pendingDeepLinks.length) win.webContents.send('beatcrew-deep-link', pendingDeepLinks.shift());
  });
  win.loadFile(path.join(DIST_DIR, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    // web links and mail links (reports of AI-generated text) open outside
    // the app, but only the allowlisted ones (guards.cjs, audit S5)
    const allowed = allowedExternalUrl(url);
    if (allowed) void shell.openExternal(allowed);
    return { action: 'deny' };
  });
  const guardNavigation = (e, url) => {
    if (isAppUrl(url, DIST_DIR)) return;
    e.preventDefault();
    const allowed = allowedExternalUrl(url);
    if (allowed) void shell.openExternal(allowed);
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
}

/**
 * Chaque IPC vérifie son émetteur : seule une page de l'app (fichier de
 * dist/, chargée avec le preload) peut appeler ces handlers (audit S5).
 */
const fromApp = (e) => isAppUrl(e.senderFrame?.url ?? '', DIST_DIR);

/**
 * Le coffre de secrets du système : 'secure' (DPAPI / Keychain / libsecret),
 * 'basic' (Linux sans trousseau : backend basic_text, simple obfuscation —
 * isEncryptionAvailable() seul le masquait, audit S4), ou 'none'.
 */
function secretStoreKind() {
  if (!safeStorage.isEncryptionAvailable()) return 'none';
  if (
    process.platform === 'linux' &&
    typeof safeStorage.getSelectedStorageBackend === 'function' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  ) {
    return 'basic';
  }
  return 'secure';
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const url = deepLinkFromArgv(argv);
    if (url) deliverDeepLink(url);
    else if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverDeepLink(url);
  });
  // En développement, Electron a besoin du chemin du script ; en production,
  // l'exécutable BeatCrew est le client du protocole.
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('beatcrew', process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient('beatcrew');
  }
  const initialDeepLink = deepLinkFromArgv(process.argv);
  if (initialDeepLink) pendingDeepLinks.push(allowedDeepLink(initialDeepLink));
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));

  ipcMain.handle('save-file', async (e, name, data) => {
    if (!fromApp(e)) return null;
    const win = BrowserWindow.fromWebContents(e.sender);
    const ext = path.extname(String(name)).slice(1) || 'bin';
    let base;
    try {
      base = app.getPath('music');
    } catch {
      base = app.getPath('documents');
    }
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(base, path.basename(String(name))),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.writeFile(r.filePath, Buffer.from(data));
    return `enregistré : ${r.filePath}`;
  });

  // secrets (the Claude API key) are encrypted by the operating system (DPAPI on Windows,
  // Keychain on macOS, libsecret on Linux) and never written in clear
  const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json');
  const readSecrets = async () => {
    try {
      const parsed = JSON.parse(await fs.readFile(secretsFile(), 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  // Écritures sérialisées et atomiques (audit S4) : une file, un fichier
  // temporaire dans le même dossier renommé par-dessus l'ancien. Des
  // écritures concurrentes ne peuvent plus se recouvrir ni laisser un
  // secrets.json tronqué.
  let secretQueue = Promise.resolve();
  ipcMain.handle('secret-store', (e) => (fromApp(e) ? secretStoreKind() : 'none'));
  // ancien booléen, pour une page plus ancienne que la coquille : ne jamais
  // prétendre « chiffré » quand le backend n'est que basic_text
  ipcMain.handle('secret-available', (e) => fromApp(e) && secretStoreKind() === 'secure');
  ipcMain.handle('secret-get', async (e, name) => {
    if (!fromApp(e) || !isAllowedSecretName(name) || secretStoreKind() === 'none') return null;
    const all = await readSecrets();
    if (typeof all[name] !== 'string') return null;
    try {
      return safeStorage.decryptString(Buffer.from(all[name], 'base64'));
    } catch {
      return null;
    }
  });
  ipcMain.handle('secret-set', async (e, name, value) => {
    if (!fromApp(e) || !isAllowedSecretName(name) || !isAllowedSecretValue(value) || secretStoreKind() === 'none') return false;
    // read-modify-write dans la file : l'état relu est toujours le dernier écrit
    let ok = true;
    const run = async () => {
      const all = await readSecrets();
      if (value) all[name] = safeStorage.encryptString(value).toString('base64');
      else delete all[name];
      const file = secretsFile();
      const tmp = `${file}.tmp-${process.pid}`;
      await fs.writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
      await fs.rename(tmp, file);
    };
    secretQueue = secretQueue.then(run, run).catch(() => {
      ok = false;
    });
    await secretQueue;
    return ok;
  });

  // Mise à jour automatique (point 8) : téléchargement depuis les hôtes
  // de release GitHub seulement (guards.cjs), SHA-256 + taille vérifiés
  // contre le manifeste AVANT lancement, installateur lancé détaché puis
  // l'app se ferme pour laisser l'installation se faire. Tout échec est
  // dit, rien n'est lancé si la vérification ne passe pas.
  ipcMain.handle('update-download-install', async (e, url, sha256, size, fileName) => {
    if (!fromApp(e)) return { ok: false, error: 'émetteur refusé' };
    const allowed = allowedUpdateUrl(url);
    if (!allowed) return { ok: false, error: 'URL de mise à jour refusée (hôte non autorisé)' };
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)
      || typeof size !== 'number' || size <= 0 || size > 2 * 1024 * 1024 * 1024) {
      return { ok: false, error: 'manifeste de mise à jour invalide' };
    }
    const safeName = path.basename(String(fileName || 'CrewOS-BeatCrew-Setup.exe'))
      .replace(/[^\w. -]+/g, '_');
    if (!/\.(exe|AppImage|dmg)$/i.test(safeName)) {
      return { ok: false, error: 'type d’artefact de mise à jour refusé' };
    }
    try {
      const res = await fetch(allowed, { redirect: 'follow' });
      if (!res.ok) return { ok: false, error: `téléchargement refusé (HTTP ${res.status})` };
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length !== size) {
        return { ok: false, error: `taille téléchargée ${bytes.length} ≠ ${size} annoncée : rien n’est installé` };
      }
      const digest = nodeCrypto.createHash('sha256').update(bytes).digest('hex');
      if (digest !== sha256) {
        return { ok: false, error: 'SHA-256 différent du manifeste : fichier altéré, rien n’est installé' };
      }
      const target = path.join(app.getPath('temp'), safeName);
      await fs.writeFile(target, bytes, { mode: 0o755 });
      const child = spawn(target, [], { detached: true, stdio: 'ignore' });
      child.unref();
      setTimeout(() => app.quit(), 800);
      return { ok: true, message: `Installateur ${safeName} vérifié (SHA-256) et lancé ; l’app se ferme pour la mise à jour.` };
    } catch (err) {
      return { ok: false, error: `mise à jour impossible : ${err && err.message ? err.message : String(err)}` };
    }
  });

  ipcMain.handle('open-external', (e, url) => {
    if (!fromApp(e)) return undefined;
    const allowed = allowedExternalUrl(url);
    if (allowed) return shell.openExternal(allowed);
    return undefined;
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
