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
  onDeepLink: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('beatcrew-deep-link', listener);
    return () => ipcRenderer.removeListener('beatcrew-deep-link', listener);
  },
});
