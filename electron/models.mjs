import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PORT = 47821;
export const DEFAULT_HOTKEY = 'CommandOrControl+Shift+J';
export const CURRENT_UI_SCHEMA = 2;

export function resolveHomeDir() {
  const override = process.env.DARIO_HOME_OVERRIDE;
  if (override && override.trim()) return override.trim();
  return os.homedir();
}

export function darioDataDir() {
  return path.join(resolveHomeDir(), '.dario-pet');
}

export function darioHookBinPath() {
  const name = process.platform === 'win32' ? 'dario-hook.exe' : 'dario-hook';
  return path.join(darioDataDir(), 'bin', name);
}

export function darioCustomPluginsDir() {
  return path.join(darioDataDir(), 'plugins');
}

export function agentVisualMeta(agentId) {
  const low = String(agentId || '').toLowerCase();
  switch (low) {
    case 'claude-code':
    case 'claude':
      return { id: 'claude-code', name: 'Claude Code', short: 'Claude', code: 'CC', emoji: '🟠', hex: '#f97316' };
    case 'cursor':
      return { id: 'cursor', name: 'Cursor', short: 'Cursor', code: 'CU', emoji: '🔵', hex: '#0ea5e9' };
    case 'codex':
      return { id: 'codex', name: 'Codex', short: 'Codex', code: 'CX', emoji: '🟢', hex: '#10b981' };
    case 'gemini-cli':
    case 'gemini':
      return { id: 'gemini-cli', name: 'Gemini CLI', short: 'Gemini', code: 'GM', emoji: '🟣', hex: '#8b5cf6' };
    case 'windsurf':
      return { id: 'windsurf', name: 'Windsurf', short: 'Windsurf', code: 'WS', emoji: '🩵', hex: '#14b8a6' };
    case 'opencode':
      return { id: 'opencode', name: 'OpenCode', short: 'OpenCode', code: 'OC', emoji: '🟡', hex: '#eab308' };
    case 'antigravity':
      return { id: 'antigravity', name: 'Antigravity', short: 'AGY', code: 'AG', emoji: '🟣', hex: '#a855f7' };
    case 'dsh':
    case 'deepseek-harness':
    case 'deepseek':
      return { id: 'dsh', name: 'DeepSeek Harness', short: 'DSH', code: 'DS', emoji: '🐟', hex: '#2563eb' };
    default: {
      const clean = low || 'agent';
      const code = clean.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'AG';
      return { id: clean, name: clean, short: clean, code, emoji: '⚪', hex: '#64748b' };
    }
  }
}

export function defaultSettings() {
  return {
    uiSchemaVersion: CURRENT_UI_SCHEMA,
    hotkey: DEFAULT_HOTKEY,
    popOrder: 'fifo',
    petScale: 0.68,
    petPos: null,
    sfxEnabled: true,
    clickThrough: true,
    quipsEnabled: true,
    quietMode: false,
    autoLaunch: false,
    christmasDress: true,
    activeSkin: 'christmas',
    watermelonMax: 5,
    overloadBlowout: true,
    overloadThreshold: 6,
    overloadCooldownSec: 14,
    bandaidEnabled: true,
    taskFlowMode: 'normal',
    port: DEFAULT_PORT,
  };
}

export function effectiveActiveSkin(settings) {
  if (settings?.activeSkin && String(settings.activeSkin).trim()) {
    return String(settings.activeSkin).trim();
  }
  return settings?.christmasDress === false ? 'default' : 'christmas';
}

export function normalizeSettings(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const s = { ...defaultSettings(), ...raw };

  // Migrate old v1 full-size default (0.92 in 540x420) to compact v2 default (0.68 in 420x320)
  if ((Number(raw.uiSchemaVersion) || 1) < CURRENT_UI_SCHEMA) {
    if (raw.petScale === undefined || Math.abs(Number(raw.petScale) - 0.92) < 0.02) {
      s.petScale = 0.68;
    }
    s.petPos = null;
    s.uiSchemaVersion = CURRENT_UI_SCHEMA;
  } else {
    s.uiSchemaVersion = CURRENT_UI_SCHEMA;
  }

  s.hotkey = String(s.hotkey || DEFAULT_HOTKEY).trim() || DEFAULT_HOTKEY;
  s.popOrder = s.popOrder === 'lifo' ? 'lifo' : 'fifo';
  s.petScale = Number(Math.max(0.35, Math.min(1.25, Number(s.petScale) || 0.68)).toFixed(2));
  if (
    s.petPos &&
    typeof s.petPos === 'object' &&
    Number.isFinite(Number(s.petPos.x)) &&
    Number.isFinite(Number(s.petPos.y))
  ) {
    s.petPos = { x: Math.round(Number(s.petPos.x)), y: Math.round(Number(s.petPos.y)) };
  } else {
    s.petPos = null;
  }

  s.sfxEnabled = Boolean(s.sfxEnabled);
  s.clickThrough = Boolean(s.clickThrough);
  s.quipsEnabled = s.quipsEnabled !== false;
  s.quietMode = Boolean(s.quietMode);
  s.autoLaunch = Boolean(s.autoLaunch);
  s.watermelonMax = Math.max(2, Math.min(8, Math.round(Number(s.watermelonMax) || 5)));
  s.overloadBlowout = s.overloadBlowout !== false;
  s.overloadThreshold = Math.max(3, Math.min(12, Math.round(Number(s.overloadThreshold) || 6)));
  if (s.overloadThreshold < s.watermelonMax) {
    s.overloadThreshold = s.watermelonMax;
  }
  s.overloadCooldownSec = Math.max(3, Math.min(60, Math.round(Number(s.overloadCooldownSec) || 14)));
  s.bandaidEnabled = s.bandaidEnabled !== false;

  const skin = effectiveActiveSkin(s);
  s.activeSkin = skin;
  s.christmasDress = skin === 'christmas';

  if (!['normal', 'reverse', 'logo_loop', 'chaos'].includes(s.taskFlowMode)) {
    s.taskFlowMode = 'normal';
  }
  const envPort = Number(process.env.DARIO_PET_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) {
    s.port = envPort;
  } else {
    s.port = Number.isInteger(Number(s.port)) && Number(s.port) > 0 ? Number(s.port) : DEFAULT_PORT;
  }
  return s;
}

export function settingsPath() {
  return path.join(darioDataDir(), 'settings.json');
}

export function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    const norm = normalizeSettings(parsed);
    if ((Number(parsed?.uiSchemaVersion) || 1) < CURRENT_UI_SCHEMA) {
      saveSettings(norm);
    }
    return norm;
  } catch {
    return normalizeSettings(defaultSettings());
  }
}

export function saveSettings(settings) {
  const norm = normalizeSettings(settings);
  const p = settingsPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(norm, null, 2) + '\n', 'utf8');
  return norm;
}

export function formatHotkeyLabel(hotkey) {
  const hk = hotkey || DEFAULT_HOTKEY;
  if (process.platform === 'darwin') {
    return hk
      .replace('CommandOrControl', '⌘')
      .replace('Shift', '⇧')
      .replace('Alt', '⌥')
      .replace(/\+/g, '');
  }
  return hk
    .replace('CommandOrControl', 'Ctrl')
    .replace('Command', 'Ctrl');
}
