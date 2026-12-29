import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

const isMac =
  (typeof window !== 'undefined' && window.__DARIO_DESKTOP__?.platform === 'darwin') ||
  /Mac|iPhone|iPad/i.test(navigator.platform || '');

const hdrStat = document.getElementById('hdr-stat');
const hdrQuiet = document.getElementById('hdr-quiet');
const lblHotkey = document.getElementById('lbl-hotkey');
const lblPort = document.getElementById('lbl-port');
const lblHookBin = document.getElementById('lbl-hook-bin');
const cliSnippet = document.getElementById('cli-snippet');
const dashToast = document.getElementById('dash-toast');

const tabQCounts = document.getElementById('tab-q-counts');
const tabPluginCount = document.getElementById('tab-plugin-count');
const tabSkinCount = document.getElementById('tab-skin-count');

const qRunCount = document.getElementById('q-run-count');
const qDoneCount = document.getElementById('q-done-count');
const qBellyState = document.getElementById('q-belly-state');
const qRunList = document.getElementById('q-run-list');
const qDoneList = document.getElementById('q-done-list');

const pluginList = document.getElementById('plugin-list');
const undetectedSection = document.getElementById('undetected-section');
const undetectedList = document.getElementById('undetected-list');
const newPluginCard = document.getElementById('new-plugin-card');
const cliBoxCard = document.getElementById('cli-box-card');
const skinGrid = document.getElementById('skin-grid');

const rngScale = document.getElementById('rng-scale');
const lblScale = document.getElementById('lbl-scale');
const inpHotkey = document.getElementById('inp-hotkey');
const chkAutoLaunch = document.getElementById('chk-auto-launch');
const chkQuietMode = document.getElementById('chk-quiet-mode');
const chkClickThrough = document.getElementById('chk-click-through');
const chkSfx = document.getElementById('chk-sfx');
const chkQuips = document.getElementById('chk-quips');
const selPopOrder = document.getElementById('sel-pop-order');
const rngWatermelonMax = document.getElementById('rng-watermelon-max');
const lblWatermelonMax = document.getElementById('lbl-watermelon-max');
const rngOverloadThreshold = document.getElementById('rng-overload-threshold');
const lblOverloadThreshold = document.getElementById('lbl-overload-threshold');
const rngOverloadCooldown = document.getElementById('rng-overload-cooldown');
const lblOverloadCooldown = document.getElementById('lbl-overload-cooldown');
const chkOverloadBlowout = document.getElementById('chk-overload-blowout');
const chkBandaidEnabled = document.getElementById('chk-bandaid-enabled');

let currentSettings = null;
let currentSkins = [];
let currentPlugins = [];
let currentSnapshot = { running: [], completed: [] };
let showUndetected = false;
let toastTimer = null;
let saveDebounce = null;
let simSeq = 1;

function prettyHotkey(hk) {
  const raw = hk || 'CommandOrControl+Shift+J';
  if (isMac) {
    return raw
      .replace('CommandOrControl', '⌘')
      .replace('Shift', '⇧')
      .replace('Alt', '⌥')
      .replace(/\+/g, '');
  }
  return raw.replace('CommandOrControl', 'Ctrl').replace('Command', 'Ctrl');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showStatus(msg, isError = false) {
  dashToast.textContent = msg;
  dashToast.classList.toggle('error', isError);
  dashToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dashToast.classList.add('hidden'), 2600);
}

// Popover 统一管理（点击任意空白自动关闭）
function closeAllMenus() {
  document.querySelectorAll('.popover-menu').forEach((m) => m.classList.add('hidden'));
}

function bindPopover(btnId, menuId) {
  const btn = document.getElementById(btnId);
  const menu = document.getElementById(menuId);
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasHidden = menu.classList.contains('hidden');
    closeAllMenus();
    if (wasHidden) menu.classList.remove('hidden');
  });
  menu.addEventListener('click', (e) => {
    if (e.target.closest('.menu-item')) {
      closeAllMenus();
    }
  });
}

document.addEventListener('click', () => closeAllMenus());
bindPopover('btn-header-more', 'menu-header-more');
bindPopover('btn-demo-menu', 'menu-demo');
bindPopover('btn-plugin-more', 'menu-plugin-more');

// Tabs
document.querySelectorAll('.dtab').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeAllMenus();
    document.querySelectorAll('.dtab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`panel-${btn.dataset.tab}`)?.classList.add('active');
  });
});

async function patchSettings(partial, toastText = null) {
  if (!currentSettings) return;
  const next = { ...currentSettings, ...partial };
  try {
    const saved = await invoke('update_settings', { next });
    syncSettingsUI(saved);
    if (toastText) showStatus(toastText);
  } catch (err) {
    showStatus(`设置失败：${err}`, true);
    syncSettingsUI(currentSettings);
  }
}

function schedulePatchSettings(partial) {
  clearTimeout(saveDebounce);
  saveDebounce = setTimeout(() => {
    void patchSettings(partial);
  }, 160);
}

// ============================================================================
// 1. 实时队列渲染
// ============================================================================
function renderQueues(snapshot) {
  currentSnapshot = snapshot;
  const r = snapshot.running.length;
  const c = snapshot.completed.length;
  const wmMax = currentSettings?.watermelonMax || 5;

  tabQCounts.textContent = `${r}/${c}`;
  hdrStat.textContent = `${r} 运行 · ${c} 待办`;
  qRunCount.textContent = String(r);
  qDoneCount.textContent = String(c);
  qBellyState.textContent =
    r === 0
      ? `空腹待命 (0/${wmMax})`
      : r >= wmMax
        ? `🍉 西瓜肚满载 (${r}/${wmMax})`
        : `消化中 (${r}/${wmMax})`;

  if (r === 0) {
    qRunList.innerHTML = '<div class="empty">暂无运行中任务</div>';
  } else {
    qRunList.innerHTML = '';
    for (const t of snapshot.running) {
      const row = document.createElement('div');
      row.className = 'q-row';
      row.style.setProperty('--c', t.visual.hex);
      row.innerHTML = `
        <div class="q-row-info">
          <div class="q-row-title">${t.visual.emoji} ${escapeHtml(t.title)}</div>
          <div class="q-row-sub">${escapeHtml(t.visual.short)} · #${escapeHtml(t.sessionId)}</div>
        </div>
        <div class="q-row-actions">
          <button class="btn btn-xs btn-pop" data-finish="${escapeHtml(t.id)}" title="标记完成">✓</button>
          <button class="btn btn-xs btn-ghost-danger" data-del="${escapeHtml(t.id)}" title="移除">×</button>
        </div>
      `;
      row.querySelector('[data-finish]').addEventListener('click', () => {
        invoke('simulate_hook_event', {
          agent: t.agent,
          event: 'end',
          title: t.title,
          sessionId: t.sessionId,
        });
      });
      row.querySelector('[data-del]').addEventListener('click', () => {
        invoke('remove_task', { taskId: t.id });
      });
      qRunList.appendChild(row);
    }
  }

  if (c === 0) {
    qDoneList.innerHTML = '<div class="empty">暂无待办胶囊</div>';
  } else {
    qDoneList.innerHTML = '';
    snapshot.completed.forEach((t, idx) => {
      const row = document.createElement('div');
      row.className = 'q-row';
      row.style.setProperty('--c', '#10b981');
      row.innerHTML = `
        <div class="q-row-info">
          <div class="q-row-title">${t.visual.emoji} ${escapeHtml(t.title)}</div>
          <div class="q-row-sub">${idx === 0 ? '队首 · ' : ''}${escapeHtml(t.visual.short)}</div>
        </div>
        <div class="q-row-actions">
          <button class="btn btn-xs btn-pop" data-pop="${escapeHtml(t.id)}" title="弹出并直达会话">⚡</button>
          <button class="btn btn-xs" data-dismiss="${escapeHtml(t.id)}" title="直接忽略不跳转">×</button>
        </div>
      `;
      row.querySelector('[data-pop]').addEventListener('click', () => {
        invoke('pop_completed_task', { taskId: t.id });
      });
      row.querySelector('[data-dismiss]').addEventListener('click', () => {
        invoke('dismiss_completed_task', { taskId: t.id });
      });
      qDoneList.appendChild(row);
    });
  }
}

// ============================================================================
// 2. Agent 接入管理（默认仅展示已检测到的本地 Agent，更多功能收在「⋯」）
// ============================================================================
function buildPluginRow(p) {
  const item = document.createElement('div');
  item.className = `plugin-item ${p.installed ? 'installed' : ''}`;
  const tagHtml = p.installed
    ? '<span class="tag ok">已接入</span>'
    : p.detected
      ? '<span class="tag detected">已检测</span>'
      : '<span class="tag muted">未检测</span>';

  item.innerHTML = `
    <div class="plugin-row">
      <div class="plugin-left">
        <span class="plugin-emoji">${p.visual.emoji}</span>
        <div class="plugin-meta">
          <div class="plugin-name-line">
            <span class="plugin-name">${escapeHtml(p.name)}</span>
            ${tagHtml}
            ${p.source === 'custom' ? '<span class="tag detected">自定义</span>' : ''}
          </div>
          <div class="plugin-sub" title="${escapeHtml(p.configPath)}">${escapeHtml(p.configPath)}</div>
        </div>
      </div>
      <div class="plugin-right">
        <input type="checkbox" class="switch" data-toggle-hook="${escapeHtml(p.id)}" ${p.installed ? 'checked' : ''} title="${p.installed ? '点击卸载 Hook' : '点击接入 Hook'}" />
        <div class="menu-wrap">
          <button class="btn btn-icon btn-xs" data-row-more="${escapeHtml(p.id)}" title="更多选项">⋯</button>
          <div class="popover-menu hidden" data-row-menu="${escapeHtml(p.id)}">
            <button class="menu-item" data-inspect="${escapeHtml(p.id)}">📋 查看配置与片段</button>
            <button class="menu-item" data-reveal="${escapeHtml(p.id)}">📂 打开配置文件位置</button>
            <button class="menu-item" data-test="${escapeHtml(p.id)}">⚡ 模拟测试一轮</button>
            ${p.source === 'custom' ? `<div class="menu-sep"></div><button class="menu-item danger" data-del-custom="${escapeHtml(p.id)}">🗑 删除自定义插件</button>` : ''}
          </div>
        </div>
      </div>
    </div>
    <div class="plugin-drawer hidden" data-drawer="${escapeHtml(p.id)}"></div>
  `;

  const toggle = item.querySelector('[data-toggle-hook]');
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    try {
      if (toggle.checked) {
        const msg = await invoke('install_agent_plugin', { pluginId: p.id });
        showStatus(`✓ ${msg}`);
      } else {
        const msg = await invoke('uninstall_agent_plugin', { pluginId: p.id });
        showStatus(`✓ ${msg}`);
      }
      await refreshPlugins();
    } catch (err) {
      showStatus(`操作失败：${err}`, true);
      toggle.checked = !toggle.checked;
      toggle.disabled = false;
    }
  });

  const moreBtn = item.querySelector('[data-row-more]');
  const moreMenu = item.querySelector('[data-row-menu]');
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasHidden = moreMenu.classList.contains('hidden');
    closeAllMenus();
    if (wasHidden) moreMenu.classList.remove('hidden');
  });

  item.querySelector('[data-reveal]').addEventListener('click', () => {
    closeAllMenus();
    invoke('reveal_plugin_config', { pluginId: p.id }).catch((e) => showStatus(String(e), true));
  });

  item.querySelector('[data-inspect]').addEventListener('click', async () => {
    closeAllMenus();
    const drawer = item.querySelector(`[data-drawer="${p.id}"]`);
    if (!drawer.classList.contains('hidden')) {
      drawer.classList.add('hidden');
      return;
    }
    try {
      const [liveCfg, snippet] = await Promise.all([
        invoke('read_plugin_config', { pluginId: p.id }),
        invoke('get_plugin_manual_snippet', { pluginId: p.id }),
      ]);
      drawer.innerHTML = `
        <div class="drawer-head">
          <span class="muted">手动配置片段</span>
          <div class="row">
            <button class="btn btn-xs" data-copy-snippet>复制片段</button>
            <button class="btn btn-xs" data-close-drawer>收起</button>
          </div>
        </div>
        <pre class="code-snippet"></pre>
        <div class="drawer-head"><span class="muted">当前配置文件内容</span></div>
        <pre class="code-snippet"></pre>
      `;
      const pres = drawer.querySelectorAll('pre');
      pres[0].textContent = snippet;
      pres[1].textContent = liveCfg;
      drawer.querySelector('[data-copy-snippet]').addEventListener('click', async () => {
        await navigator.clipboard.writeText(snippet);
        showStatus(`✓ 已复制 ${p.name} 配置片段`);
      });
      drawer.querySelector('[data-close-drawer]').addEventListener('click', () => {
        drawer.classList.add('hidden');
      });
      drawer.classList.remove('hidden');
    } catch (err) {
      showStatus(`读取配置失败：${err}`, true);
    }
  });

  item.querySelector('[data-test]').addEventListener('click', async () => {
    closeAllMenus();
    const sid = `test_${Math.random().toString(36).slice(2, 6)}`;
    showStatus(`⚡ 已模拟 ${p.name} 开始，1.6 秒后自动完成`);
    await invoke('simulate_hook_event', {
      agent: p.id,
      event: 'start',
      title: `${p.name} 联调测试`,
      sessionId: sid,
    });
    setTimeout(() => {
      invoke('simulate_hook_event', {
        agent: p.id,
        event: 'end',
        title: `${p.name} 联调测试`,
        sessionId: sid,
      }).catch(() => {});
    }, 1600);
  });

  item.querySelector('[data-del-custom]')?.addEventListener('click', async () => {
    closeAllMenus();
    try {
      const msg = await invoke('delete_custom_plugin', { pluginId: p.id });
      showStatus(`✓ ${msg}`);
      await refreshPlugins();
    } catch (err) {
      showStatus(`删除失败：${err}`, true);
    }
  });

  return item;
}

async function refreshPlugins() {
  const [plugins, binPath] = await Promise.all([
    invoke('list_agent_plugins'),
    invoke('get_hook_bin_path'),
  ]);
  currentPlugins = plugins;
  lblHookBin.textContent = binPath;
  cliSnippet.textContent = `# 任务开始\n"${binPath.replace(/\\/g, '/')}" --agent custom --event start --session s1 --title "构建测试"\n\n# 任务完成\n"${binPath.replace(/\\/g, '/')}" --agent custom --event end --session s1`;

  const installedCount = plugins.filter((p) => p.installed).length;
  tabPluginCount.textContent = String(installedCount);

  const primary = plugins.filter((p) => p.detected || p.installed || p.source === 'custom');
  const others = plugins.filter((p) => !p.detected && !p.installed && p.source !== 'custom');

  pluginList.innerHTML = '';
  if (primary.length === 0) {
    pluginList.innerHTML = '<div class="empty">暂未检测到本地 Agent，可在右上角「⋯」展开全部手动接入</div>';
  } else {
    primary.forEach((p) => pluginList.appendChild(buildPluginRow(p)));
  }

  undetectedList.innerHTML = '';
  others.forEach((p) => undetectedList.appendChild(buildPluginRow(p)));
  undetectedSection.classList.toggle('hidden', !showUndetected || others.length === 0);

  const toggleBtn = document.getElementById('btn-toggle-undetected');
  if (toggleBtn) {
    toggleBtn.textContent = showUndetected
      ? `🙈 隐藏未检测 Agent (${others.length})`
      : `👁 显示未检测 Agent (${others.length})`;
  }
}

// ============================================================================
// 3. 皮肤管理
// ============================================================================
function getEffectiveSkinId() {
  if (!currentSettings) return 'christmas';
  return currentSettings.activeSkin || (currentSettings.christmasDress === false ? 'default' : 'christmas');
}

function renderSkins(skins) {
  currentSkins = Array.isArray(skins) ? skins : [];
  tabSkinCount.textContent = String(currentSkins.length);
  const activeId = getEffectiveSkinId();

  skinGrid.innerHTML = currentSkins
    .map((sk) => {
      const isActive = sk.id === activeId;
      const features = [
        sk.textureUrl ? 'UV 贴图' : '原版模型',
        sk.hatUrl ? '3D 头饰' : null,
        sk.snow ? '飘雪' : null,
      ]
        .filter(Boolean)
        .join(' · ');

      return `
        <div class="skin-card ${isActive ? 'active' : ''}">
          <div class="skin-head">
            <div class="skin-title">${escapeHtml(sk.name)}</div>
            ${sk.source === 'custom' ? '<span class="tag detected">插件</span>' : ''}
          </div>
          <p class="skin-desc">${escapeHtml(sk.description || 'Live2D 皮肤插件')}</p>
          <div class="skin-foot">
            <span class="muted">${escapeHtml(features)}</span>
            <button class="btn btn-xs ${isActive ? '' : 'btn-accent'}" data-equip-skin="${escapeHtml(sk.id)}" ${isActive ? 'disabled' : ''}>
              ${isActive ? '✓ 穿戴中' : '穿戴'}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  skinGrid.querySelectorAll('[data-equip-skin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.equipSkin;
      try {
        const saved = await invoke('set_active_skin', { skinId: id });
        syncSettingsUI(saved);
        showStatus(`✓ 已切换皮肤`);
      } catch (err) {
        showStatus(`切换失败：${err}`, true);
      }
    });
  });
}

async function refreshSkins() {
  try {
    const skins = await invoke('list_skins');
    renderSkins(skins);
  } catch (err) {
    showStatus(`加载皮肤失败：${err}`, true);
  }
}

// ============================================================================
// 4. 设置同步（即改即生效）
// ============================================================================
function syncSettingsUI(s) {
  currentSettings = s;
  lblPort.textContent = String(s.port);
  lblHotkey.textContent = prettyHotkey(s.hotkey);
  inpHotkey.value = s.hotkey;
  hdrQuiet.classList.toggle('hidden', !s.quietMode);

  rngScale.value = String(s.petScale);
  lblScale.textContent = `${Math.round(s.petScale * 100)}%`;

  document.querySelectorAll('#seg-flow-mode .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.flow === (s.taskFlowMode || 'normal'));
  });

  chkAutoLaunch.checked = Boolean(s.autoLaunch);
  chkQuietMode.checked = Boolean(s.quietMode);
  chkClickThrough.checked = Boolean(s.clickThrough);
  chkSfx.checked = Boolean(s.sfxEnabled);
  chkQuips.checked = s.quipsEnabled !== false;

  selPopOrder.value = s.popOrder || 'fifo';
  rngWatermelonMax.value = String(s.watermelonMax ?? 5);
  lblWatermelonMax.textContent = String(s.watermelonMax ?? 5);
  rngOverloadThreshold.value = String(s.overloadThreshold ?? 6);
  lblOverloadThreshold.textContent = String(s.overloadThreshold ?? 6);
  rngOverloadCooldown.value = String(s.overloadCooldownSec ?? 14);
  lblOverloadCooldown.textContent = String(s.overloadCooldownSec ?? 14);
  chkOverloadBlowout.checked = s.overloadBlowout !== false;
  chkBandaidEnabled.checked = s.bandaidEnabled !== false;

  renderSkins(currentSkins);
  renderQueues(currentSnapshot);
}

// 顶栏操作
document.getElementById('btn-pop-now').addEventListener('click', () => invoke('pop_completed_task', { taskId: null }));
document.getElementById('btn-toggle-pet').addEventListener('click', () => invoke('toggle_pet_visibility'));
document.getElementById('btn-reset-pos').addEventListener('click', () => {
  invoke('reset_pet_position');
  showStatus('✓ 已把达里奥重置回主屏右下角');
});
document.getElementById('btn-say-quip').addEventListener('click', () => invoke('trigger_quip', { category: 'idle' }));
document.getElementById('btn-run-tour').addEventListener('click', () => {
  invoke('run_pet_tour');
  showStatus('🎬 互动演示已开始，看桌面上的达里奥！');
});
document.getElementById('btn-show-guide').addEventListener('click', () => invoke('show_pet_guide'));
document.getElementById('btn-quit-app').addEventListener('click', () => invoke('quit_app'));

// 队列与试玩操作
document.getElementById('btn-sim-start').addEventListener('click', () => {
  invoke('simulate_hook_event', {
    agent: null,
    event: 'start',
    title: `试玩任务 #${simSeq++}`,
    sessionId: null,
  });
});
document.getElementById('btn-sim-end').addEventListener('click', () => {
  const first = currentSnapshot.running[0];
  if (!first) {
    showStatus('肚子里当前没有运行中任务');
    return;
  }
  invoke('simulate_hook_event', {
    agent: first.agent,
    event: 'end',
    title: first.title,
    sessionId: first.sessionId,
  });
});
document.getElementById('btn-sim-5').addEventListener('click', () => {
  const count = currentSettings?.watermelonMax || 5;
  for (let i = 0; i < count; i++) {
    setTimeout(() => {
      invoke('simulate_hook_event', {
        agent: null,
        event: 'start',
        title: `西瓜肚测试 #${simSeq++}`,
        sessionId: null,
      });
    }, i * 220);
  }
});
document.getElementById('btn-test-dsh').addEventListener('click', async () => {
  await invoke('trigger_dsh_feed_test').catch(() => {});
  showStatus('🐟 大肥鱼女仆正在跪滑进场硬塞！');
});
document.getElementById('btn-test-overload').addEventListener('click', async () => {
  const n = await invoke('trigger_overload_test').catch(() => 6);
  showStatus(`💥 正在连喂 ${n} 个并发任务触发炸肛演出！`);
});
document.getElementById('btn-clear-q').addEventListener('click', () => {
  invoke('clear_queues');
  showStatus('✓ 已清空队列');
});

// Agent 顶部操作
document.getElementById('btn-install-detected').addEventListener('click', async () => {
  const res = await invoke('install_all_detected_plugins', { includeUndetected: false });
  showStatus(`✓ 已为 ${res.length} 个已检测 Agent 接入 Hook`);
  await refreshPlugins();
});
document.getElementById('btn-toggle-undetected').addEventListener('click', () => {
  showUndetected = !showUndetected;
  void refreshPlugins();
});
document.getElementById('btn-toggle-new-plugin').addEventListener('click', () => {
  newPluginCard.classList.toggle('hidden');
});
document.getElementById('btn-cancel-new-plugin').addEventListener('click', () => {
  newPluginCard.classList.add('hidden');
});
document.getElementById('btn-toggle-cli-box').addEventListener('click', () => {
  cliBoxCard.classList.toggle('hidden');
});
document.getElementById('btn-close-cli-box').addEventListener('click', () => {
  cliBoxCard.classList.add('hidden');
});
document.getElementById('btn-refresh-plugins').addEventListener('click', async () => {
  await refreshPlugins();
  showStatus('✓ 已重新扫描本机 Agent');
});
document.getElementById('btn-uninstall-all').addEventListener('click', async () => {
  const res = await invoke('uninstall_all_plugins');
  showStatus(`✓ 已卸载 ${res.length} 个 Agent Hook`);
  await refreshPlugins();
});
document.getElementById('btn-save-new-plugin').addEventListener('click', async () => {
  const id = document.getElementById('np-id').value.trim();
  const configRelativePath = document.getElementById('np-path').value.trim();
  if (!id || !configRelativePath) {
    showStatus('请填写插件 ID 和配置文件路径', true);
    return;
  }
  const manifest = {
    id,
    name: document.getElementById('np-name').value.trim() || id,
    description: '用户自定义 Agent Hook 插件',
    configRelativePath,
    format: document.getElementById('np-format').value,
    startEvent: document.getElementById('np-start').value.trim() || 'start',
    endEvent: document.getElementById('np-end').value.trim() || 'stop',
    jsonAck: document.getElementById('np-json-ack').checked,
    detectApps: [],
  };
  try {
    const msg = await invoke('create_custom_plugin', { manifest });
    newPluginCard.classList.add('hidden');
    showStatus(`✓ ${msg}`);
    await refreshPlugins();
  } catch (err) {
    showStatus(`创建失败：${err}`, true);
  }
});

// 皮肤顶部操作
document.getElementById('btn-open-skins-dir').addEventListener('click', async () => {
  const dir = await invoke('open_skins_dir').catch(() => '~/.dario-pet/skins');
  showStatus(`📂 已打开皮肤目录：${dir}`);
});
document.getElementById('btn-refresh-skins').addEventListener('click', async () => {
  await refreshSkins();
  showStatus('✓ 已刷新皮肤列表');
});

// 设置页即时保存绑定
rngScale.addEventListener('input', () => {
  const val = parseFloat(rngScale.value);
  lblScale.textContent = `${Math.round(val * 100)}%`;
  schedulePatchSettings({ petScale: val });
});
document.getElementById('btn-scale-default').addEventListener('click', () => {
  void patchSettings({ petScale: 0.68 }, '✓ 已恢复默认小巧尺寸 68%');
});

document.querySelectorAll('#seg-flow-mode .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    void patchSettings({ taskFlowMode: btn.dataset.flow });
  });
});

document.getElementById('btn-apply-hotkey').addEventListener('click', () => {
  const hk = inpHotkey.value.trim() || 'CommandOrControl+Shift+J';
  void patchSettings({ hotkey: hk }, `✓ 快捷键已更新为 ${prettyHotkey(hk)}`);
});
document.querySelectorAll('[data-preset-hk]').forEach((b) => {
  b.addEventListener('click', () => {
    inpHotkey.value = b.dataset.presetHk;
    void patchSettings({ hotkey: b.dataset.presetHk }, `✓ 快捷键已更新为 ${prettyHotkey(b.dataset.presetHk)}`);
  });
});

chkAutoLaunch.addEventListener('change', async () => {
  try {
    const enabled = await invoke('set_auto_launch', { enabled: chkAutoLaunch.checked });
    chkAutoLaunch.checked = Boolean(enabled);
    showStatus(enabled ? '✓ 已开启开机自启动' : '✓ 已关闭开机自启动');
  } catch (err) {
    showStatus(`设置开机自启失败：${err}`, true);
  }
});
chkQuietMode.addEventListener('change', () => {
  void patchSettings({ quietMode: chkQuietMode.checked }, chkQuietMode.checked ? '🔕 已开启静默勿扰模式' : '✓ 已恢复正常提醒');
});
chkClickThrough.addEventListener('change', () => {
  void patchSettings({ clickThrough: chkClickThrough.checked });
});
chkSfx.addEventListener('change', () => {
  void patchSettings({ sfxEnabled: chkSfx.checked });
});
chkQuips.addEventListener('change', () => {
  void patchSettings({ quipsEnabled: chkQuips.checked });
});

selPopOrder.addEventListener('change', () => {
  void patchSettings({ popOrder: selPopOrder.value });
});
rngWatermelonMax.addEventListener('input', () => {
  const wm = parseInt(rngWatermelonMax.value, 10);
  lblWatermelonMax.textContent = String(wm);
  let th = parseInt(rngOverloadThreshold.value, 10);
  if (th < wm) {
    th = wm;
    rngOverloadThreshold.value = String(th);
    lblOverloadThreshold.textContent = String(th);
  }
  schedulePatchSettings({ watermelonMax: wm, overloadThreshold: th });
});
rngOverloadThreshold.addEventListener('input', () => {
  const th = parseInt(rngOverloadThreshold.value, 10);
  lblOverloadThreshold.textContent = String(th);
  schedulePatchSettings({ overloadThreshold: th });
});
rngOverloadCooldown.addEventListener('input', () => {
  const cd = parseInt(rngOverloadCooldown.value, 10);
  lblOverloadCooldown.textContent = String(cd);
  schedulePatchSettings({ overloadCooldownSec: cd });
});
chkOverloadBlowout.addEventListener('change', () => {
  void patchSettings({ overloadBlowout: chkOverloadBlowout.checked });
});
chkBandaidEnabled.addEventListener('change', () => {
  void patchSettings({ bandaidEnabled: chkBandaidEnabled.checked });
});

async function init() {
  const [snap, settings] = await Promise.all([
    invoke('get_state'),
    invoke('get_settings'),
  ]);
  syncSettingsUI(settings);
  renderQueues(snap);
  await Promise.all([refreshPlugins(), refreshSkins()]);

  await listen('pet-queue-event', (ev) => {
    if (ev.payload?.snapshot) renderQueues(ev.payload.snapshot);
  });
  await listen('pet-settings-changed', (ev) => {
    if (ev.payload) syncSettingsUI(ev.payload);
  });
  await listen('pet-plugins-changed', () => {
    void refreshPlugins();
  });
  await listen('pet-skins-changed', () => {
    void refreshSkins();
  });
}

init();
