const { contextBridge, ipcRenderer } = require('electron');

// Mark native desktop environment so upstream petApp.js enables full desktop features
contextBridge.exposeInMainWorld('__TAURI_INTERNALS__', {
  isElectronBridge: true,
  platform: process.platform,
});

contextBridge.exposeInMainWorld('__DARIO_DESKTOP__', {
  platform: process.platform,
  invoke(cmd, args) {
    return ipcRenderer.invoke('dario:invoke', cmd, args || {});
  },
  listen(eventName, handler) {
    const channel = `dario:event:${eventName}`;
    const wrapped = (_ev, payload) => {
      try {
        handler({ event: eventName, payload });
      } catch (err) {
        console.error(`[dario-bridge] listener error on ${eventName}:`, err);
      }
    };
    ipcRenderer.on(channel, wrapped);
    return Promise.resolve(() => {
      ipcRenderer.removeListener(channel, wrapped);
    });
  },
  startDragging() {
    return ipcRenderer.invoke('dario:drag-start');
  },
  endDragging() {
    return ipcRenderer.invoke('dario:drag-end');
  },
});
