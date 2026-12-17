// The few native features the page may use: saving files, opening links, encrypted secrets.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('beatcrewNative', {
  platform: process.platform,
  saveFile: (name, data) => ipcRenderer.invoke('save-file', name, data),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  secretStore: () => ipcRenderer.invoke('secret-store'),
  secretAvailable: () => ipcRenderer.invoke('secret-available'),
  secretGet: (name) => ipcRenderer.invoke('secret-get', name),
  secretSet: (name, value) => ipcRenderer.invoke('secret-set', name, value),
  // Mise à jour (point 8) : le processus principal télécharge, vérifie le
  // SHA-256 contre le manifeste, puis lance l'installateur. La page ne
  // peut ni choisir un hôte arbitraire ni contourner la vérification.
  downloadAndInstallUpdate: (url, sha256, size, fileName) =>
    ipcRenderer.invoke('update-download-install', url, sha256, size, fileName),
  onDeepLink: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('beatcrew-deep-link', listener);
    return () => ipcRenderer.removeListener('beatcrew-deep-link', listener);
  },
});
