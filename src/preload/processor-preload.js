'use strict';
// The sandboxed document processor can receive a job and answer it. Nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('processor', {
  onJob: (fn) => ipcRenderer.on('job', (_e, job) => fn(job)),
  ready: () => ipcRenderer.send('proc:ready'),
  progress: (id, p) => ipcRenderer.send('proc:progress', id, p),
  done: (id, result) => ipcRenderer.send('proc:done', id, result),
  failed: (id, error) => ipcRenderer.send('proc:failed', id, error),
});
