/**
 * Dual-runtime bridge for @tauri-apps/api/{core,event,window}.
 * Uses Electron IPC when window.__DARIO_DESKTOP__ is injected by electron/preload.cjs,
 * and falls back safely if run in a plain browser.
 */

function getBridge() {
  return typeof window !== 'undefined' ? window.__DARIO_DESKTOP__ : null;
}

export async function invoke(cmd, args = {}) {
  const bridge = getBridge();
  if (bridge?.invoke) {
    return bridge.invoke(cmd, args);
  }
  throw new Error(`Desktop bridge unavailable for command: ${cmd}`);
}

export async function listen(eventName, handler) {
  const bridge = getBridge();
  if (bridge?.listen) {
    return bridge.listen(eventName, handler);
  }
  return () => {};
}

export function getCurrentWindow() {
  const bridge = getBridge();
  return {
    async startDragging() {
      if (!bridge?.startDragging) return;
      await bridge.startDragging();
      const finish = () => {
        window.removeEventListener('pointerup', finish, true);
        window.removeEventListener('pointercancel', finish, true);
        window.removeEventListener('blur', finish, true);
        window.removeEventListener('pointermove', onMove, true);
        bridge.endDragging?.().catch(() => {});
      };
      const onMove = (ev) => {
        if ((ev.buttons & 1) === 0) finish();
      };
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('pointercancel', finish, true);
      window.addEventListener('blur', finish, true);
      window.addEventListener('pointermove', onMove, true);
    },
  };
}
