import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
} from 'electron';
import {
  darioHookBinPath,
  effectiveActiveSkin,
  formatHotkeyLabel,
  loadSettings,
  normalizeSettings,
  resolveHomeDir,
  saveSettings,
} from './models.mjs';
import { QueueManager } from './queue.mjs';
import { ensureSkinsDirWithReadme, listSkins } from './skins.mjs';
import { ensureHookBinaryInstalled, PluginRegistry } from './plugins.mjs';
import { focusTaskSession } from './focus.mjs';
import { startLocalServer } from './server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const focusBinPath = app.isPackaged
  ? path.join(process.resourcesPath, 'bin', 'dario-focus.exe')
  : path.join(projectRoot, 'electron', 'bin', 'dario-focus.exe');

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

// Compact Windows-optimized dimensions
const PET_W = 420;
const PET_H = 320;
const DASH_W = 620;
const DASH_H = 470;

const queue = new QueueManager();
let settings = loadSettings();
let hitRects = [{ x: 65, y: 65, w: 200, h: 200 }];
let petWin = null;
let dashWin = null;
let tray = null;
let httpServer = null;
let isQuitting = false;

// Dragging state
let isDragging = false;
let dragInterval = null;
let dragStartCursor = null;
let dragStartWin = null;

function emitAll(eventName, payload) {
  const channel = `dario:event:${eventName}`;
  for (const win of [petWin, dashWin]) {
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send(channel, payload);
      } catch {}
    }
  }
}

function getDemoAgentPool() {
  const installed = PluginRegistry.load()
    .listStatuses()
    .filter((s) => s.installed && s.id !== 'dsh')
    .map((s) => s.id);
  return installed.length > 0
    ? installed
    : ['antigravity', 'codex', 'gemini-cli', 'opencode'];
}

function syncLoginItem(enabled) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
  try {
    const isPackaged = app.isPackaged;
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: isPackaged ? [] : [projectRoot],
    });
    return Boolean(app.getLoginItemSettings({
      path: process.execPath,
      args: isPackaged ? [] : [projectRoot],
    }).openAtLogin);
  } catch {
    return false;
  }
}

function readLoginItemStatus() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
  try {
    const isPackaged = app.isPackaged;
    return Boolean(app.getLoginItemSettings({
      path: process.execPath,
      args: isPackaged ? [] : [projectRoot],
    }).openAtLogin);
  } catch {
    return false;
  }
}

function updateTrayTooltip(snapshot) {
  if (!tray || tray.isDestroyed()) return;
  const r = snapshot.running.length;
  const c = snapshot.completed.length;
  let suffix = settings.quietMode ? '静默勿扰' : '空闲待命';
  if (r >= settings.watermelonMax) {
    suffix = `🍉 西瓜肚 ${r} 运行中 · ✓ ${c} 待办`;
  } else if (r > 0 || c > 0) {
    suffix = `${r} 运行中 · ✓ ${c} 待办`;
  }
  tray.setToolTip(`DarioPet · ${suffix}`);
}

function emitEnvelope(env) {
  emitAll('pet-queue-event', env);
  if (env?.snapshot) updateTrayTooltip(env.snapshot);
}

function handleHookEvent(payload) {
  const res =
    payload.event === 'end'
      ? queue.handleEnd(payload)
      : queue.handleStart(payload);
  const env = {
    kind: res.kind,
    task: res.task || null,
    focusNote: null,
    snapshot: queue.snapshot(),
  };
  if (res.shouldEmit) {
    emitEnvelope(env);
  }
  return env;
}

async function popAndFocus(taskId, doFocus = true) {
  const popped = queue.popCompleted(taskId || null, settings.popOrder);
  if (!popped) return null;
  const snapshot = queue.snapshot();

  let focusNote = '已弹出任务';
  if (doFocus && process.env.DARIO_SKIP_FOCUS !== '1') {
    try {
      focusNote = await focusTaskSession(popped, { focusBin: focusBinPath, shell });
    } catch (err) {
      focusNote = `已弹出（${err?.message || err}）`;
    }
  }

  const env = {
    kind: 'popped',
    task: popped,
    focusNote,
    snapshot,
  };
  emitEnvelope(env);
  return env;
}

function registerHotkey(hotkey) {
  globalShortcut.unregisterAll();
  const ok = globalShortcut.register(hotkey, () => {
    void popAndFocus(null, true);
  });
  if (!ok) {
    throw new Error(`注册全局快捷键 ${hotkey} 失败（可能已被其他软件占用）`);
  }
}

function clampToDisplays(x, y) {
  const displays = screen.getAllDisplays();
  const matched = displays.find((d) => {
    const wa = d.workArea;
    return x + PET_W * 0.5 >= wa.x && x + PET_W * 0.5 <= wa.x + wa.width &&
           y + PET_H * 0.5 >= wa.y && y + PET_H * 0.5 <= wa.y + wa.height;
  });
  const wa = (matched || screen.getPrimaryDisplay()).workArea;
  return {
    x: Math.max(wa.x - 40, Math.min(wa.x + wa.width - PET_W + 40, Math.round(x))),
    y: Math.max(wa.y - 20, Math.min(wa.y + wa.height - PET_H + 20, Math.round(y))),
  };
}

function positionPetBottomRight(persistClear = false) {
  if (!petWin || petWin.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const x = Math.max(wa.x + 8, Math.round(wa.x + wa.width - PET_W - 10));
  const y = Math.max(wa.y + 12, Math.round(wa.y + wa.height - PET_H - 6));
  petWin.setBounds({ x, y, width: PET_W, height: PET_H });
  if (persistClear && settings.petPos) {
    settings = saveSettings({ ...settings, petPos: null });
  }
  if (settings.clickThrough) {
    petWin.setIgnoreMouseEvents(true, { forward: true });
  }
}

function restoreOrPlacePet() {
  if (!petWin || petWin.isDestroyed()) return;
  if (settings.petPos) {
    const pos = clampToDisplays(settings.petPos.x, settings.petPos.y);
    petWin.setBounds({ x: pos.x, y: pos.y, width: PET_W, height: PET_H });
    if (settings.clickThrough) {
      petWin.setIgnoreMouseEvents(true, { forward: true });
    }
  } else {
    positionPetBottomRight(false);
  }
}

function bringDashboardFront() {
  if (!dashWin || dashWin.isDestroyed()) return;
  if (dashWin.isMinimized()) dashWin.restore();
  dashWin.show();
  dashWin.focus();
}

function togglePetVisibility() {
  if (!petWin || petWin.isDestroyed()) return;
  if (petWin.isVisible()) {
    petWin.hide();
  } else {
    petWin.showInactive();
    petWin.setAlwaysOnTop(true, 'screen-saver');
  }
}

function spawnOverloadDemoTasks(threshold) {
  const target = Math.max(3, Math.min(12, threshold || 6));
  const removedOld = queue.removeBySessionPrefix('boom_');
  const snapAfterClean = queue.snapshot();
  const existingReal = snapAfterClean.running.length;
  if (removedOld > 0) {
    emitEnvelope({ kind: 'removed', task: null, focusNote: null, snapshot: snapAfterClean });
  }

  const batchPrefix = `boom_${Date.now()}_`;
  const need = Math.max(1, target - existingReal);
  const pool = getDemoAgentPool();
  const titles = [
    '并发 1: 深度重构',
    '并发 2: 全量测试',
    '并发 3: 性能优化',
    '并发 4: 接口联调',
    '并发 5: 架构审阅',
    '并发 6: 最后一根稻草',
    '并发 7: 追加需求',
    '并发 8: 紧急热修',
    '并发 9: UI 精修',
    '并发 10: 压测脚本',
    '并发 11: 文档同步',
    '并发 12: 彻底过载',
  ];

  const baseDelay = removedOld > 0 ? 160 : 0;
  for (let idx = 0; idx < need; idx++) {
    const ag = pool[idx % pool.length];
    const title = titles[idx % titles.length];
    setTimeout(() => {
      handleHookEvent({
        agent: ag,
        event: 'start',
        sessionId: `${batchPrefix}${idx}`,
        title,
        cwd: resolveHomeDir(),
        pid: null,
        focusTarget: {},
      });
    }, baseDelay + idx * 240);
  }

  setTimeout(() => {
    const cleaned = queue.removeBySessionPrefix(batchPrefix);
    if (cleaned > 0) {
      emitEnvelope({ kind: 'removed', task: null, focusNote: null, snapshot: queue.snapshot() });
    }
  }, baseDelay + need * 240 + 9400);
}

function spawnDshFeedDemo() {
  const sid = `dsh_demo_${Date.now() % 100000}`;
  handleHookEvent({
    agent: 'dsh',
    event: 'start',
    sessionId: sid,
    title: '大肥鱼跪滑硬塞 · 白饭任务',
    cwd: resolveHomeDir(),
    pid: null,
    focusTarget: {
      appName: 'DeepSeek Harness',
      url: 'http://127.0.0.1:3080/',
    },
  });
}

function buildTrayMenu() {
  const plugins = PluginRegistry.load().listStatuses();
  const activeSkinId = effectiveActiveSkin(settings);
  const allSkins = listSkins(settings.port);
  const curFlow = settings.taskFlowMode;
  const hkPretty = formatHotkeyLabel(settings.hotkey);

  const detectedPlugins = plugins.filter((p) => p.detected || p.installed);
  const otherPlugins = plugins.filter((p) => !p.detected && !p.installed);

  const makeHookItem = (p) => {
    const mark = p.installed ? '✓' : '○';
    const status = p.installed ? '已接入' : '未接入';
    return {
      label: `${mark} ${p.name} (${status})`,
      click: () => {
        const reg = PluginRegistry.load();
        try {
          if (p.installed) {
            reg.uninstall(p.id);
          } else {
            const bin = ensureHookBinaryInstalled(projectRoot);
            reg.install(p.id, bin);
          }
        } catch (err) {
          console.error('[tray] hook toggle failed:', err);
        }
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
      },
    };
  };

  const hookSubmenu = [
    ...detectedPlugins.map(makeHookItem),
    ...(otherPlugins.length > 0
      ? [
          { type: 'separator' },
          { label: '其他未检测到的 Agent', submenu: otherPlugins.map(makeHookItem) },
        ]
      : []),
    { type: 'separator' },
    {
      label: '✨ 一键接入已检测 Agent',
      click: () => {
        const bin = ensureHookBinaryInstalled(projectRoot);
        const reg = PluginRegistry.load();
        for (const st of reg.listStatuses()) {
          if (st.detected && !st.installed) {
            try {
              reg.install(st.id, bin);
            } catch {}
          }
        }
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
      },
    },
    {
      label: '🗑 全部卸载',
      click: () => {
        const reg = PluginRegistry.load();
        for (const st of reg.listStatuses()) {
          if (st.installed) {
            try {
              reg.uninstall(st.id);
            } catch {}
          }
        }
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
      },
    },
  ];

  const skinSubmenu = [
    ...allSkins.map((sk) => ({
      label: `${sk.id === activeSkinId ? '✓ ' : '○ '}${sk.name}${sk.source === 'custom' ? ' [插件]' : ''}`,
      click: () => {
        settings = saveSettings({ ...settings, activeSkin: sk.id });
        refreshTrayMenu();
        emitAll('pet-settings-changed', settings);
        emitAll('pet-skins-changed', null);
      },
    })),
    { type: 'separator' },
    {
      label: '📂 打开皮肤目录',
      click: () => {
        const dir = ensureSkinsDirWithReadme();
        void shell.openPath(dir);
      },
    },
  ];

  const flowDefs = [
    ['normal', '🟠 正常（嘴进 → 屁股出）'],
    ['reverse', '🍑 倒车（屁股进 → 嘴吐出）'],
    ['logo_loop', '🔁 后门（屁股进 → 屁股出）'],
    ['chaos', '🎲 混沌（每次随机挑洞）'],
  ];
  const flowSubmenu = flowDefs.map(([fid, flabel]) => ({
    label: `${curFlow === fid ? '✓ ' : '○ '}${flabel}`,
    click: () => {
      settings = saveSettings({ ...settings, taskFlowMode: fid });
      refreshTrayMenu();
      emitAll('pet-settings-changed', settings);
    },
  }));

  const demoSubmenu = [
    { label: '💬 蹦一句骚话', click: () => emitAll('pet-trigger-quip', 'idle') },
    {
      label: '＋ 模拟喂一个任务',
      click: () => {
        const pool = getDemoAgentPool();
        const ag = pool[Date.now() % pool.length];
        handleHookEvent({
          agent: ag,
          event: 'start',
          sessionId: null,
          title: '试玩模拟任务',
          cwd: resolveHomeDir(),
          pid: null,
          focusTarget: {},
        });
      },
    },
    {
      label: '✓ 完成最早运行任务',
      click: () => {
        const first = queue.running[0];
        if (!first) return;
        handleHookEvent({
          agent: first.agent,
          event: 'end',
          sessionId: first.sessionId,
          title: first.title,
          cwd: first.cwd,
          pid: null,
          focusTarget: first.focusTarget,
        });
      },
    },
    { label: '🐟 召唤大肥鱼女仆硬塞', click: () => spawnDshFeedDemo() },
    { label: `💥 过载炸肛演出 (${settings.overloadThreshold} 并发)`, click: () => spawnOverloadDemoTasks(settings.overloadThreshold) },
    { label: '🎬 互动上手演示', click: () => emitAll('pet-run-tour', null) },
    { type: 'separator' },
    {
      label: '🧹 清空全部队列',
      click: () => {
        queue.clear();
        emitEnvelope({ kind: 'cleared', task: null, focusNote: null, snapshot: queue.snapshot() });
      },
    },
  ];

  const autoLaunchOn = readLoginItemStatus();

  return Menu.buildFromTemplate([
    { label: `⚡ 弹出下一个会话 (${hkPretty})`, click: () => void popAndFocus(null, true) },
    { label: '🎛 打开控制台', click: () => bringDashboardFront() },
    { type: 'separator' },
    { label: '🍑 任务进出模式', submenu: flowSubmenu },
    { label: '👗 皮肤切换', submenu: skinSubmenu },
    { label: '🔌 Agent Hook 管理', submenu: hookSubmenu },
    { label: '🧪 互动试玩与演示', submenu: demoSubmenu },
    { type: 'separator' },
    {
      label: settings.quietMode ? '✓ 🔕 静默勿扰模式（已开启）' : '○ 🔕 静默勿扰模式',
      click: () => {
        settings = saveSettings({ ...settings, quietMode: !settings.quietMode });
        refreshTrayMenu();
        updateTrayTooltip(queue.snapshot());
        emitAll('pet-settings-changed', settings);
      },
    },
    {
      label: autoLaunchOn ? '✓ 🚀 开机自启动（已开启）' : '○ 🚀 开机自启动',
      click: () => {
        const nextVal = syncLoginItem(!autoLaunchOn);
        settings = saveSettings({ ...settings, autoLaunch: nextVal });
        refreshTrayMenu();
        emitAll('pet-settings-changed', settings);
      },
    },
    { label: '📍 重置回主屏右下角', click: () => positionPetBottomRight(true) },
    { label: '👁 显示 / 隐藏达里奥', click: () => togglePetVisibility() },
    { type: 'separator' },
    {
      label: '退出 DarioPet',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(buildTrayMenu());
}

function startDragLoop() {
  if (!petWin || petWin.isDestroyed()) return;
  isDragging = true;
  dragStartCursor = screen.getCursorScreenPoint();
  const b = petWin.getBounds();
  dragStartWin = { x: b.x, y: b.y };
  petWin.setIgnoreMouseEvents(false);

  if (dragInterval) clearInterval(dragInterval);
  dragInterval = setInterval(() => {
    if (!isDragging || !petWin || petWin.isDestroyed()) {
      stopDragLoop();
      return;
    }
    const cur = screen.getCursorScreenPoint();
    const nx = Math.round(dragStartWin.x + (cur.x - dragStartCursor.x));
    const ny = Math.round(dragStartWin.y + (cur.y - dragStartCursor.y));
    petWin.setBounds({ x: nx, y: ny, width: PET_W, height: PET_H });
  }, 16);
}

function stopDragLoop() {
  const wasDragging = isDragging;
  isDragging = false;
  if (dragInterval) {
    clearInterval(dragInterval);
    dragInterval = null;
  }
  if (wasDragging && petWin && !petWin.isDestroyed()) {
    const b = petWin.getBounds();
    settings = saveSettings({ ...settings, petPos: { x: b.x, y: b.y } });
  }
}

function startClickThroughAndGazeWatcher() {
  let lastIgnore = null;
  let lastHovered = null;
  let lastMouse = null;

  setInterval(() => {
    if (!petWin || petWin.isDestroyed() || !petWin.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    const bounds = petWin.getBounds();
    const lx = pt.x - bounds.x;
    const ly = pt.y - bounds.y;

    if (!lastMouse || Math.abs(pt.x - lastMouse.x) > 2 || Math.abs(pt.y - lastMouse.y) > 2) {
      lastMouse = { x: pt.x, y: pt.y };
      const gx = Math.tanh((lx - PET_W * 0.29) / 300.0);
      const gy = Math.tanh((PET_H * 0.34 - ly) / 260.0);
      petWin.webContents.send('dario:event:pet-cursor-gaze', { x: gx, y: gy });
    }

    const inside =
      isDragging ||
      hitRects.some(
        (r) => lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h
      );

    if (lastHovered !== inside) {
      lastHovered = inside;
      petWin.webContents.send('dario:event:pet-hover-changed', inside);
    }

    const shouldIgnore = isDragging ? false : settings.clickThrough ? !inside : false;
    if (lastIgnore !== shouldIgnore) {
      lastIgnore = shouldIgnore;
      petWin.setIgnoreMouseEvents(shouldIgnore, { forward: true });
    }
  }, 33);
}

function registerIpcHandlers() {
  ipcMain.handle('dario:drag-start', () => {
    startDragLoop();
    return true;
  });
  ipcMain.handle('dario:drag-end', () => {
    stopDragLoop();
    return true;
  });

  ipcMain.handle('dario:invoke', async (_ev, cmd, args = {}) => {
    switch (cmd) {
      case 'get_state':
        return queue.snapshot();
      case 'get_settings':
        return { ...settings, autoLaunch: readLoginItemStatus() };
      case 'update_settings': {
        const next = normalizeSettings(args.next);
        if (next.hotkey !== settings.hotkey) {
          registerHotkey(next.hotkey);
        }
        if (typeof args.next?.autoLaunch === 'boolean' && args.next.autoLaunch !== readLoginItemStatus()) {
          next.autoLaunch = syncLoginItem(args.next.autoLaunch);
        } else {
          next.autoLaunch = readLoginItemStatus();
        }
        settings = saveSettings(next);
        refreshTrayMenu();
        updateTrayTooltip(queue.snapshot());
        emitAll('pet-settings-changed', settings);
        emitAll('pet-skins-changed', null);
        return settings;
      }
      case 'get_auto_launch':
        return readLoginItemStatus();
      case 'set_auto_launch': {
        const val = syncLoginItem(Boolean(args.enabled));
        settings = saveSettings({ ...settings, autoLaunch: val });
        refreshTrayMenu();
        emitAll('pet-settings-changed', settings);
        return val;
      }
      case 'get_hook_bin_path':
        return darioHookBinPath();
      case 'list_agent_plugins':
        return PluginRegistry.load().listStatuses();
      case 'install_agent_plugin': {
        const bin = ensureHookBinaryInstalled(projectRoot);
        const msg = PluginRegistry.load().install(args.pluginId, bin);
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return msg;
      }
      case 'uninstall_agent_plugin': {
        const msg = PluginRegistry.load().uninstall(args.pluginId);
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return msg;
      }
      case 'install_all_detected_plugins': {
        const bin = ensureHookBinaryInstalled(projectRoot);
        const reg = PluginRegistry.load();
        const all = Boolean(args.includeUndetected);
        const results = [];
        for (const st of reg.listStatuses()) {
          if (all || st.detected) {
            try {
              results.push(reg.install(st.id, bin));
            } catch {}
          }
        }
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return results;
      }
      case 'uninstall_all_plugins': {
        const reg = PluginRegistry.load();
        const results = [];
        for (const st of reg.listStatuses()) {
          if (st.installed) {
            try {
              results.push(reg.uninstall(st.id));
            } catch {}
          }
        }
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return results;
      }
      case 'read_plugin_config':
        return PluginRegistry.load().readConfigPreview(args.pluginId);
      case 'get_plugin_manual_snippet': {
        const bin = ensureHookBinaryInstalled(projectRoot);
        return PluginRegistry.load().manualSnippet(args.pluginId, bin);
      }
      case 'reveal_plugin_config': {
        const p = PluginRegistry.load().configPathOf(args.pluginId);
        if (fs.existsSync(p)) {
          shell.showItemInFolder(p);
        } else {
          const parent = path.dirname(p);
          fs.mkdirSync(parent, { recursive: true });
          await shell.openPath(parent);
        }
        return null;
      }
      case 'create_custom_plugin': {
        const msg = PluginRegistry.saveCustomManifest(args.manifest);
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return msg;
      }
      case 'delete_custom_plugin': {
        try {
          PluginRegistry.load().uninstall(args.pluginId);
        } catch {}
        const msg = PluginRegistry.deleteCustomManifest(args.pluginId);
        refreshTrayMenu();
        emitAll('pet-plugins-changed', null);
        return msg;
      }
      case 'list_skins':
        return listSkins(settings.port);
      case 'set_active_skin': {
        settings = saveSettings({ ...settings, activeSkin: args.skinId });
        refreshTrayMenu();
        emitAll('pet-settings-changed', settings);
        emitAll('pet-skins-changed', null);
        return settings;
      }
      case 'open_skins_dir': {
        const dir = ensureSkinsDirWithReadme();
        await shell.openPath(dir);
        return dir;
      }
      case 'trigger_overload_test': {
        const th = Math.max(3, Math.min(12, settings.overloadThreshold || 6));
        spawnOverloadDemoTasks(th);
        return th;
      }
      case 'trigger_dsh_feed_test': {
        spawnDshFeedDemo();
        return null;
      }
      case 'trigger_quip':
        emitAll('pet-trigger-quip', args.category || 'idle');
        return null;
      case 'show_pet_guide':
        emitAll('pet-show-guide', null);
        return null;
      case 'run_pet_tour':
        emitAll('pet-run-tour', null);
        return null;
      case 'reset_pet_position':
        positionPetBottomRight(true);
        return null;
      case 'set_cursor_style':
        return null;
      case 'quit_app':
        isQuitting = true;
        app.quit();
        return null;
      case 'check_accessibility_permission':
        return true;
      case 'open_accessibility_settings':
        return null;
      case 'simulate_hook_event': {
        const pool = getDemoAgentPool();
        const ag = args.agent ? String(args.agent) : pool[Date.now() % pool.length];
        const appNameMap = {
          cursor: 'Cursor',
          windsurf: 'Windsurf',
          antigravity: 'Antigravity',
          dsh: 'DeepSeek Harness',
        };
        return handleHookEvent({
          agent: ag,
          event: args.event === 'end' ? 'end' : 'start',
          sessionId: args.sessionId || null,
          title: args.title || null,
          cwd: resolveHomeDir(),
          pid: null,
          focusTarget: { appName: appNameMap[ag] || 'Windows Terminal' },
        });
      }
      case 'pop_completed_task':
        return await popAndFocus(args.taskId || null, true);
      case 'dismiss_completed_task':
      case 'remove_task': {
        const removed = queue.removeTask(args.taskId);
        const env = { kind: 'removed', task: removed, focusNote: null, snapshot: queue.snapshot() };
        emitEnvelope(env);
        return env;
      }
      case 'clear_queues': {
        queue.clear();
        const env = { kind: 'cleared', task: null, focusNote: null, snapshot: queue.snapshot() };
        emitEnvelope(env);
        return env;
      }
      case 'update_hit_rects':
        if (Array.isArray(args.rects)) hitRects = args.rects;
        return null;
      case 'open_dashboard':
        bringDashboardFront();
        return null;
      case 'toggle_pet_visibility':
        togglePetVisibility();
        return null;
      default:
        throw new Error(`未知命令: ${cmd}`);
    }
  });
}

async function createWindowsAndTray(baseUrl) {
  const iconsBase = app.isPackaged
    ? path.join(process.resourcesPath, 'icons')
    : path.join(projectRoot, 'src-tauri', 'icons');
  const appIconPath = path.join(iconsBase, '128x128.png');
  const trayIconPath = path.join(iconsBase, 'tray-icon.png');
  const appIcon = fs.existsSync(appIconPath) ? nativeImage.createFromPath(appIconPath) : undefined;
  const trayIconRaw = fs.existsSync(trayIconPath)
    ? nativeImage.createFromPath(trayIconPath)
    : appIcon;
  const trayIcon = trayIconRaw ? trayIconRaw.resize({ width: 16, height: 16 }) : undefined;

  petWin = new BrowserWindow({
    width: PET_W,
    height: PET_H,
    show: false,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    backgroundColor: '#00000000',
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  petWin.setAlwaysOnTop(true, 'screen-saver');
  petWin.setMenuBarVisibility(false);
  restoreOrPlacePet();

  petWin.webContents.on('console-message', (_e, level, msg, line, src) => {
    if (level >= 2 || process.argv.includes('--debug-log')) {
      console.error(`[pet console:${level}] ${msg} (${src}:${line})`);
    }
  });
  petWin.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[pet did-fail-load] code=${code} desc=${desc} url=${url}`);
  });
  petWin.webContents.on('render-process-gone', (_e, details) => {
    console.error('[pet render-process-gone]', details);
  });

  petWin.once('ready-to-show', () => {
    petWin.showInactive();
    petWin.setAlwaysOnTop(true, 'screen-saver');
    if (settings.clickThrough) {
      petWin.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  dashWin = new BrowserWindow({
    width: DASH_W,
    height: DASH_H,
    minWidth: 540,
    minHeight: 420,
    show: process.argv.includes('--open-dashboard'),
    center: true,
    title: 'DarioPet 控制台',
    icon: appIcon,
    backgroundColor: '#0c1018',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  dashWin.setMenuBarVisibility(false);
  dashWin.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      dashWin.hide();
    }
  });

  await Promise.all([
    petWin.loadURL(`${baseUrl}/index.html`),
    dashWin.loadURL(`${baseUrl}/dashboard.html`),
  ]);

  tray = new Tray(trayIcon);
  tray.setToolTip('DarioPet · 点击管理 / 退出');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => {
    tray.popUpContextMenu();
  });
  tray.on('double-click', () => {
    bringDashboardFront();
  });
}

app.on('second-instance', () => {
  if (petWin && !petWin.isDestroyed()) {
    petWin.showInactive();
    petWin.setAlwaysOnTop(true, 'screen-saver');
  }
  bringDashboardFront();
});

app.whenReady().then(async () => {
  ensureHookBinaryInstalled(projectRoot);
  registerIpcHandlers();

  httpServer = await startLocalServer({
    port: settings.port,
    distDir,
    callbacks: {
      onHook: (payload) => handleHookEvent(payload),
      onPop: (taskId) => popAndFocus(taskId, true),
      getSnapshot: () => queue.snapshot(),
    },
  });

  const baseUrl = `http://127.0.0.1:${settings.port}`;
  await createWindowsAndTray(baseUrl);

  try {
    registerHotkey(settings.hotkey);
  } catch (err) {
    console.warn('[dario-pet] hotkey warning:', err?.message || err);
  }

  startClickThroughAndGazeWatcher();

  // 4-second background zombie PID reaper
  setInterval(() => {
    const reaped = queue.reapDeadPids();
    if (reaped.length > 0) {
      const snap = queue.snapshot();
      for (const dead of reaped) {
        emitEnvelope({ kind: 'reaped', task: dead, focusNote: null, snapshot: snap });
      }
    }
  }, 4000);
});

app.on('will-quit', () => {
  stopDragLoop();
  globalShortcut.unregisterAll();
  if (httpServer) {
    try {
      httpServer.close();
    } catch {}
  }
});

app.on('window-all-closed', (e) => {
  if (!isQuitting) e.preventDefault();
});
