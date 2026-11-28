const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  listCursorProjects: () => ipcRenderer.invoke('cursorProjects:list'),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  loadSessionMessages: (dir, sessionId, full) => ipcRenderer.invoke('sessions:messages', { dir, sessionId, full: !!full }),
  listAllSessions: () => ipcRenderer.invoke('sessions:listAll'),
  startSearch: (payload) => ipcRenderer.send('search:start', payload),
  cancelSearch: () => ipcRenderer.send('search:cancel'),
  onSearchEvent: (cb) => ipcRenderer.on('search:event', (_e, ev) => cb(ev)),
  focusUnity: (projectPath) => ipcRenderer.invoke('unity:focus', projectPath),
  getUsage: () => ipcRenderer.invoke('usage:get'),
  listCommands: (cwd) => ipcRenderer.invoke('commands:list', cwd),
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.send('state:save', state),
  send: (payload) => ipcRenderer.send('chat:send', payload),
  abort: (tabId) => ipcRenderer.send('chat:abort', tabId),
  respondPermission: (payload) => ipcRenderer.send('chat:permissionResponse', payload),
  onEvent: (cb) => ipcRenderer.on('chat:event', (_e, ev) => cb(ev)),
  notify: (payload) => ipcRenderer.send('notify', payload),
  setBadge: (count) => ipcRenderer.send('badge:set', count),
  onFocusTab: (cb) => ipcRenderer.on('app:focusTab', (_e, tabId) => cb(tabId)),
});
