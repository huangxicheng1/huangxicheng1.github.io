'use strict';
/* 只暴露极小的 IPC 表面：渲染层拿不到 require、fs，也拿不到令牌明文。 */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const handler = (_event, payload) => {
    try { cb(payload); } catch (e) { /* 渲染层回调异常不影响主进程 */ }
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('todoDesktop', {
  isDesktop: true,
  boot: (db) => ipcRenderer.invoke('td:boot', db),
  changed: (db) => ipcRenderer.invoke('td:changed', db),
  push: () => ipcRenderer.invoke('td:push'),
  setToken: (value) => ipcRenderer.invoke('td:set-token', value),
  getStatus: () => ipcRenderer.invoke('td:get-status'),
  onStatus: (cb) => subscribe('td:status', cb),
  onReplace: (cb) => subscribe('td:replace', cb),
  onFocusAdd: (cb) => subscribe('td:focus-add', cb),
});
