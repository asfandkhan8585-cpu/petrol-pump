const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setDataPath: (p) => ipcRenderer.invoke('config:setPath', p),
  getDB: () => ipcRenderer.invoke('db:get'),
  saveDB: (db) => ipcRenderer.invoke('db:save', db),
  inspectFolder: (folder) => ipcRenderer.invoke('data:inspect', folder),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  backupCreate: (folder) => ipcRenderer.invoke('backup:create', folder),
  backupPickFile: () => ipcRenderer.invoke('backup:pickFile'),
  backupRestore: (file) => ipcRenderer.invoke('backup:restore', file),
  resetData: () => ipcRenderer.invoke('data:reset'),
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  print: () => ipcRenderer.invoke('app:print'),
  savePDF: (payload) => ipcRenderer.invoke('pdf:save', payload),

  // ----- Year-end archives (old closed years kept beside db.json) -----
  listArchives: () => ipcRenderer.invoke('archive:list'),
  loadArchive: (year) => ipcRenderer.invoke('archive:load', year),
  writeArchive: (year, data) => ipcRenderer.invoke('archive:write', { year, data }),

  // ----- Database Sync (Google Drive folder) -----
  getSync: () => ipcRenderer.invoke('sync:get'),
  setSync: (patch) => ipcRenderer.invoke('sync:set', patch),
  syncNow: () => ipcRenderer.invoke('sync:now'),
  inspectSync: (folder) => ipcRenderer.invoke('sync:inspect', folder),
  // live updates pushed from the main process
  onSyncState: (cb) => ipcRenderer.on('sync:state', (e, d) => cb(d)),
  onSyncDbUpdated: (cb) => ipcRenderer.on('sync:db-updated', (e, d) => cb(d))
});
