import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  agentVisualMeta,
  darioCustomPluginsDir,
  darioHookBinPath,
  resolveHomeDir,
} from './models.mjs';

const HOOK_MARKER = 'dario-hook';
const DSH_BEGIN_MARK = '# BEGIN DARIO-PET-DSH-HOOK';
const DSH_END_MARK = '# END DARIO-PET-DSH-HOOK';

function backupOnce(filePath) {
  if (!fs.existsSync(filePath)) return;
  const bak = `${filePath}.dario.bak`;
  if (!fs.existsSync(bak)) {
    try {
      fs.copyFileSync(filePath, bak);
    } catch {}
  }
}

function readJsonOrEmpty(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const text = fs.readFileSync(filePath, 'utf8');
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function writeJsonPretty(filePath, val) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  backupOnce(filePath);
  fs.writeFileSync(filePath, JSON.stringify(val, null, 2) + '\n', 'utf8');
}

export function formatHookCmdPath(hookBin) {
  const s = String(hookBin);
  if (process.platform === 'win32') {
    // Quoted forward-slash path works reliably in cmd.exe, PowerShell, AND Git Bash!
    return `"${s.replace(/\\/g, '/')}"`;
  }
  return s.includes(' ') ? `"${s}"` : s;
}

function buildHookCmd(hookBin, agentId, event, jsonAck) {
  const bin = formatHookCmdPath(hookBin);
  return jsonAck
    ? `${bin} --agent ${agentId} --event ${event} --json-ack`
    : `${bin} --agent ${agentId} --event ${event}`;
}

function whichExists(cmd) {
  try {
    const exe = process.platform === 'win32' ? 'where.exe' : '/usr/bin/which';
    execFileSync(exe, [cmd], { stdio: 'ignore', windowsHide: true, timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

function hasAppInstalled(names) {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  for (const name of names) {
    if (process.platform === 'win32') {
      const base = name.replace(/\.app$/i, '');
      const low = base.toLowerCase();
      const candidates = [
        path.join(localAppData, 'Programs', low, `${base}.exe`),
        path.join(localAppData, 'Programs', base, `${base}.exe`),
        path.join(programFiles, base, `${base}.exe`),
        path.join(programFilesX86, base, `${base}.exe`),
      ];
      if (candidates.some((p) => fs.existsSync(p))) return true;
    } else {
      if (fs.existsSync(path.join('/Applications', name))) return true;
      if (fs.existsSync(path.join(resolveHomeDir(), 'Applications', name))) return true;
    }
  }
  return false;
}

function installNestedMatcherHooks(filePath, hookBin, agentId, startEvent, endEvent, jsonAck) {
  const root = readJsonOrEmpty(filePath);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('配置文件根节点不是 JSON 对象');
  }
  if (!root.hooks || typeof root.hooks !== 'object' || Array.isArray(root.hooks)) {
    root.hooks = {};
  }
  for (const [evKey, evKind] of [[startEvent, 'start'], [endEvent, 'end']]) {
    const cmd = buildHookCmd(hookBin, agentId, evKind, jsonAck);
    if (!Array.isArray(root.hooks[evKey])) root.hooks[evKey] = [];
    root.hooks[evKey] = root.hooks[evKey].filter((e) => !JSON.stringify(e).includes(HOOK_MARKER));
    root.hooks[evKey].push({
      matcher: '',
      hooks: [{ type: 'command', command: cmd }],
    });
  }
  writeJsonPretty(filePath, root);
  return `已安装 ${agentId} Hook 到 ${filePath}`;
}

function uninstallNestedMatcherHooks(filePath, agentId, startEvent, endEvent) {
  if (!fs.existsSync(filePath)) return `${agentId} 未安装 Hook`;
  const root = readJsonOrEmpty(filePath);
  if (root?.hooks && typeof root.hooks === 'object') {
    for (const evKey of [startEvent, endEvent]) {
      if (Array.isArray(root.hooks[evKey])) {
        root.hooks[evKey] = root.hooks[evKey].filter((e) => !JSON.stringify(e).includes(HOOK_MARKER));
      }
    }
  }
  writeJsonPretty(filePath, root);
  return `已从 ${filePath} 卸载 ${agentId} Hook`;
}

function checkNestedMatcherInstalled(filePath, startEvent, endEvent) {
  try {
    const root = readJsonOrEmpty(filePath);
    if (!root?.hooks || typeof root.hooks !== 'object') return false;
    const hasStart = JSON.stringify(root.hooks[startEvent] || '').includes(HOOK_MARKER);
    const hasEnd = JSON.stringify(root.hooks[endEvent] || '').includes(HOOK_MARKER);
    return hasStart && hasEnd;
  } catch {
    return false;
  }
}

function installFlatCommandHooks(filePath, hookBin, agentId, startEvent, endEvent, jsonAck, withVersion) {
  const root = readJsonOrEmpty(filePath);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('配置文件根节点不是 JSON 对象');
  }
  if (withVersion && root.version === undefined) root.version = 1;
  if (!root.hooks || typeof root.hooks !== 'object' || Array.isArray(root.hooks)) {
    root.hooks = {};
  }
  for (const [evKey, evKind] of [[startEvent, 'start'], [endEvent, 'end']]) {
    const cmd = buildHookCmd(hookBin, agentId, evKind, jsonAck);
    if (!Array.isArray(root.hooks[evKey])) root.hooks[evKey] = [];
    root.hooks[evKey] = root.hooks[evKey].filter((e) => !JSON.stringify(e).includes(HOOK_MARKER));
    root.hooks[evKey].push({ command: cmd });
  }
  writeJsonPretty(filePath, root);
  return `已安装 ${agentId} Hook 到 ${filePath}`;
}

export function ensureHookBinaryInstalled(projectRoot) {
  const target = darioHookBinPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const binName = process.platform === 'win32' ? 'dario-hook.exe' : 'dario-hook';
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', binName),
    path.join(projectRoot, 'electron', 'bin', binName),
  ];
  for (const src of candidates) {
    if (src && fs.existsSync(src) && fs.statSync(src).isFile()) {
      try {
        const srcStat = fs.statSync(src);
        let needCopy = true;
        if (fs.existsSync(target)) {
          const dstStat = fs.statSync(target);
          if (dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) {
            needCopy = false;
          }
        }
        if (needCopy) {
          fs.copyFileSync(src, target);
        }
      } catch {
        // Ignore EBUSY if an agent hook is actively running the binary
      }
      break;
    }
  }
  return target;
}

function dshScriptPath() {
  return path.join(resolveHomeDir(), '.dario-pet', 'hooks', 'dsh-dario-hook.mjs');
}

function stripDshMarkedBlock(raw) {
  const out = [];
  let inBlock = false;
  let skipLegacyInsert = false;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === DSH_BEGIN_MARK) {
      inBlock = true;
      continue;
    }
    if (trimmed === DSH_END_MARK) {
      inBlock = false;
      continue;
    }
    if (inBlock) continue;
    if (
      trimmed === '# DarioPet global hook layer for DeepSeek Harness (dsh)' ||
      trimmed.startsWith('# Automatically applied across dsh web')
    ) {
      continue;
    }
    if (trimmed === '- insert:') {
      skipLegacyInsert = true;
      out.push(line);
      continue;
    }
    if (
      skipLegacyInsert &&
      (trimmed.includes('id: dario-pet-hook') || trimmed.includes('dsh-dario-hook.mjs'))
    ) {
      if (out.length > 0 && out[out.length - 1].trim() === '- insert:') {
        out.pop();
      }
      continue;
    }
    skipLegacyInsert = false;
    out.push(line);
  }
  return out.join('\n').trim();
}

function createBuiltinPlugins() {
  const home = resolveHomeDir;

  const antigravity = {
    id: 'antigravity',
    name: 'Antigravity',
    description: '原生全局 hooks.json 监听 PreInvocation（开始）与 Stop（完成），保留原有全部 Hook',
    source: 'builtin',
    configPath: () => path.join(home(), '.gemini', 'config', 'hooks.json'),
    hookEvents: () => ['PreInvocation', 'Stop'],
    detect: () =>
      fs.existsSync(path.join(home(), '.gemini', 'config')) ||
      hasAppInstalled(['Antigravity.app']),
    isInstalled() {
      try {
        const root = readJsonOrEmpty(this.configPath());
        const entry = root['dario-desktop-pet'];
        if (!entry) return false;
        const enabled = entry.enabled !== false;
        const txt = JSON.stringify(entry);
        return enabled && txt.includes('PreInvocation') && txt.includes('Stop') && txt.includes(HOOK_MARKER);
      } catch {
        return false;
      }
    },
    install(hookBin) {
      const p = this.configPath();
      const root = readJsonOrEmpty(p);
      root['dario-desktop-pet'] = {
        enabled: true,
        PreInvocation: [
          { type: 'command', command: buildHookCmd(hookBin, this.id, 'start', true), timeout: 5 },
        ],
        Stop: [
          { type: 'command', command: buildHookCmd(hookBin, this.id, 'end', true), timeout: 5 },
        ],
      };
      writeJsonPretty(p, root);
      return `已安装 Antigravity 全局 Hook 到 ${p}`;
    },
    uninstall() {
      const p = this.configPath();
      if (!fs.existsSync(p)) return 'antigravity 未安装 Hook';
      const root = readJsonOrEmpty(p);
      delete root['dario-desktop-pet'];
      writeJsonPretty(p, root);
      return `已从 ${p} 卸载 Antigravity Hook`;
    },
  };

  const dsh = {
    id: 'dsh',
    name: 'DeepSeek Harness (DSH)',
    description: '全局 ~/.dsh/cordis.patch.yml 挂载轻量 Cordis 插件（覆盖 dsh web / headless），触发专属大肥鱼女仆跪滑硬塞动画',
    source: 'builtin',
    configPath: () => path.join(home(), '.dsh', 'cordis.patch.yml'),
    hookEvents: () => ['agent/status (running → idle)', 'agent/inbox/inserted'],
    detect: () => fs.existsSync(path.join(home(), '.dsh')) || whichExists('dsh'),
    isInstalled() {
      try {
        if (!fs.existsSync(dshScriptPath())) return false;
        const txt = fs.readFileSync(this.configPath(), 'utf8');
        return txt.includes('dario-pet-hook') && txt.includes('dsh-dario-hook.mjs');
      } catch {
        return false;
      }
    },
    install() {
      const sp = dshScriptPath();
      fs.mkdirSync(path.dirname(sp), { recursive: true });
      const js = `/**
 * DarioPet ↔ DeepSeek Harness (dsh) 原生 Cordis 监听插件
 * 通过 ~/.dsh/cordis.patch.yml 挂载，一次配置同时覆盖 dsh web / dsh headless。
 */

export const name = 'dario-pet-hook';

const HOOK_URL = process.env.DARIO_PET_HOOK_URL || 'http://127.0.0.1:47821/api/hook';
const DEBUG_LOG = process.env.DARIO_PET_DSH_DEBUG === '1';

function extractText(message) {
  if (!message) return '';
  if (typeof message === 'string') return message;
  if (typeof message.text === 'string') return message.text;
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    const part = message.content.find((p) => p && typeof p.text === 'string' && p.text.trim());
    if (part) return part.text;
  }
  return '';
}

function trimTitle(raw, fallback = 'DSH 任务') {
  const clean = String(raw || '').replace(/\\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > 42 ? clean.slice(0, 42) + '…' : clean;
}

async function postHook(payload) {
  try {
    await fetch(HOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1500),
    });
  } catch (err) {
    if (DEBUG_LOG) console.error('[dario-pet-hook] post failed:', err?.message || err);
  }
}

export function apply(ctx) {
  const sessionTitles = new Map();
  const activeSessions = new Set();

  function getSessionUrl(sessionId) {
    try {
      const root = ctx.get?.('webApp')?.getAdvertisedUrl?.() || ctx.webApp?.getAdvertisedUrl?.();
      if (!root) return 'http://127.0.0.1:3080/';
      const u = new URL(root);
      if (sessionId) u.searchParams.set('session', String(sessionId));
      return u.toString();
    } catch {
      return 'http://127.0.0.1:3080/';
    }
  }

  function getSessionCwd(agent) {
    try {
      const s = ctx.get?.('sessions')?.get?.(agent.id) || ctx.sessions?.get?.(agent.id);
      return s?.meta?.cwd || s?.cwd || process.cwd();
    } catch {
      return process.cwd();
    }
  }

  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    const sid = String(agent?.id || '');
    if (!sid) return;
    const text = extractText(message);
    if (text) sessionTitles.set(sid, trimTitle(text));
  });

  ctx.on('session/title', (payload) => {
    const sid = String(payload?.sessionId || payload?.id || '');
    const title = payload?.title;
    if (sid && typeof title === 'string' && title.trim()) {
      sessionTitles.set(sid, trimTitle(title));
    }
  });

  ctx.on('agent/status', ({ agent, status }) => {
    const sid = String(agent?.id || '');
    if (!sid) return;
    const title = sessionTitles.get(sid) || \`DSH 会话 \${sid.slice(0, 6)}\`;
    const cwd = getSessionCwd(agent);
    const webUrl = getSessionUrl(sid);

    if (status === 'running') {
      if (activeSessions.has(sid)) return;
      activeSessions.add(sid);
      void postHook({
        agent: 'dsh',
        event: 'start',
        sessionId: sid,
        title,
        cwd,
        focusTarget: { appName: 'DeepSeek Harness', url: webUrl },
      });
    } else if (status === 'idle') {
      if (!activeSessions.has(sid)) return;
      activeSessions.delete(sid);
      void postHook({
        agent: 'dsh',
        event: 'end',
        sessionId: sid,
        title,
        cwd,
        focusTarget: { appName: 'DeepSeek Harness', url: webUrl },
      });
    }
  });

  ctx.on('agent/disposed', ({ agent }) => {
    const sid = String(agent?.id || '');
    if (!sid || !activeSessions.has(sid)) return;
    activeSessions.delete(sid);
    void postHook({
      agent: 'dsh',
      event: 'end',
      sessionId: sid,
      title: sessionTitles.get(sid) || \`DSH 会话 \${sid.slice(0, 6)}\`,
      cwd: process.cwd(),
      focusTarget: { appName: 'DeepSeek Harness', url: getSessionUrl(sid) },
    });
  });
}
`;
      fs.writeFileSync(sp, js, 'utf8');

      const patchPath = this.configPath();
      fs.mkdirSync(path.dirname(patchPath), { recursive: true });
      backupOnce(patchPath);
      const existing = fs.existsSync(patchPath) ? fs.readFileSync(patchPath, 'utf8') : '';
      const cleaned = stripDshMarkedBlock(existing);
      const fileUrl = pathToFileURL(sp).href;
      const block = `${DSH_BEGIN_MARK}\n- insert:\n    - id: dario-pet-hook\n      name: '${fileUrl}'\n${DSH_END_MARK}`;
      const next = !cleaned || cleaned === '[]' ? `${block}\n` : `${cleaned}\n\n${block}\n`;
      fs.writeFileSync(patchPath, next, 'utf8');
      return `已挂载 DeepSeek Harness 全局插件到 ${patchPath}（重启 dsh web 立即生效）`;
    },
    uninstall() {
      const patchPath = this.configPath();
      if (fs.existsSync(patchPath)) {
        const cleaned = stripDshMarkedBlock(fs.readFileSync(patchPath, 'utf8'));
        fs.writeFileSync(patchPath, cleaned ? `${cleaned}\n` : '[]\n', 'utf8');
      }
      const sp = dshScriptPath();
      if (fs.existsSync(sp)) fs.unlinkSync(sp);
      return `已从 ${patchPath} 移除 DeepSeek Harness 监听插件`;
    },
  };

  const claudeCode = {
    id: 'claude-code',
    name: 'Claude Code',
    description: '监听 UserPromptSubmit（开始）与 Stop（完成），自动捕获终端会话',
    source: 'builtin',
    configPath: () => path.join(home(), '.claude', 'settings.json'),
    hookEvents: () => ['UserPromptSubmit', 'Stop'],
    detect: () => fs.existsSync(path.join(home(), '.claude')) || whichExists('claude'),
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), 'UserPromptSubmit', 'Stop');
    },
    install(hookBin) {
      return installNestedMatcherHooks(this.configPath(), hookBin, this.id, 'UserPromptSubmit', 'Stop', false);
    },
    uninstall() {
      return uninstallNestedMatcherHooks(this.configPath(), this.id, 'UserPromptSubmit', 'Stop');
    },
  };

  const cursor = {
    id: 'cursor',
    name: 'Cursor',
    description: '监听 beforeSubmitPrompt（开始）与 stop（完成），支持多项目窗口精准聚焦',
    source: 'builtin',
    configPath: () => path.join(home(), '.cursor', 'hooks.json'),
    hookEvents: () => ['beforeSubmitPrompt', 'stop'],
    detect: () => fs.existsSync(path.join(home(), '.cursor')) || hasAppInstalled(['Cursor.app']),
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), 'beforeSubmitPrompt', 'stop');
    },
    install(hookBin) {
      return installFlatCommandHooks(this.configPath(), hookBin, this.id, 'beforeSubmitPrompt', 'stop', true, true);
    },
    uninstall() {
      return uninstallNestedMatcherHooks(this.configPath(), this.id, 'beforeSubmitPrompt', 'stop');
    },
  };

  const codex = {
    id: 'codex',
    name: 'Codex (Desktop & CLI)',
    description: '写入 ~/.codex/hooks.json（UserPromptSubmit/Stop），并在无冲突时补充 config.toml notify（保留原有 Computer Use notify）',
    source: 'builtin',
    configPath: () => path.join(home(), '.codex', 'hooks.json'),
    tomlPath: () => path.join(home(), '.codex', 'config.toml'),
    hookEvents: () => ['UserPromptSubmit', 'Stop', 'notify'],
    detect: () =>
      fs.existsSync(path.join(home(), '.codex')) ||
      whichExists('codex') ||
      hasAppInstalled(['Codex.app', 'ChatGPT.app']),
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), 'UserPromptSubmit', 'Stop');
    },
    install(hookBin) {
      const hooksPath = this.configPath();
      const root = readJsonOrEmpty(hooksPath);
      if (!root.hooks || typeof root.hooks !== 'object') root.hooks = {};
      for (const [evKey, evKind] of [['UserPromptSubmit', 'start'], ['Stop', 'end']]) {
        const cmd = buildHookCmd(hookBin, this.id, evKind, false);
        if (!Array.isArray(root.hooks[evKey])) root.hooks[evKey] = [];
        root.hooks[evKey] = root.hooks[evKey].filter((e) => !JSON.stringify(e).includes(HOOK_MARKER));
        root.hooks[evKey].push({
          hooks: [{ type: 'command', command: cmd, timeout: 5 }],
        });
      }
      writeJsonPretty(hooksPath, root);

      // Safe config.toml notify merge: NEVER overwrite existing third-party notify (e.g. codex-computer-use.exe)!
      const tp = this.tomlPath();
      let tomlNote = '';
      if (fs.existsSync(tp)) {
        const raw = fs.readFileSync(tp, 'utf8');
        const notifyMatch = raw.match(/^\s*notify\s*=\s*.*$/m);
        if (notifyMatch && !notifyMatch[0].includes(HOOK_MARKER)) {
          tomlNote = '（已保留 config.toml 原有 notify 配置）';
        } else {
          const escaped = String(hookBin).replace(/\\/g, '\\\\');
          const line = `notify = ["${escaped}", "--agent", "codex", "--event", "end"]`;
          backupOnce(tp);
          const next = notifyMatch ? raw.replace(/^\s*notify\s*=\s*.*$/m, line) : `${line}\n${raw}`;
          fs.writeFileSync(tp, next, 'utf8');
          tomlNote = ` 及 ${tp}`;
        }
      }
      return `已安装 Codex Hook 到 ${hooksPath}${tomlNote}`;
    },
    uninstall() {
      uninstallNestedMatcherHooks(this.configPath(), this.id, 'UserPromptSubmit', 'Stop');
      const tp = this.tomlPath();
      if (fs.existsSync(tp)) {
        const raw = fs.readFileSync(tp, 'utf8');
        const m = raw.match(/^\s*notify\s*=\s*.*$/m);
        if (m && m[0].includes(HOOK_MARKER)) {
          const next = raw.replace(/^\s*notify\s*=\s*.*(?:\r?\n)?/m, '');
          fs.writeFileSync(tp, next, 'utf8');
        }
      }
      return '已卸载 Codex Hook（未改动第三方 notify 配置）';
    },
  };

  const geminiCli = {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    description: '监听 BeforeAgent（开始）与 AfterAgent（完成）官方 Hook',
    source: 'builtin',
    configPath: () => path.join(home(), '.gemini', 'settings.json'),
    hookEvents: () => ['BeforeAgent', 'AfterAgent'],
    detect: () => fs.existsSync(path.join(home(), '.gemini', 'settings.json')) || whichExists('gemini'),
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), 'BeforeAgent', 'AfterAgent');
    },
    install(hookBin) {
      return installNestedMatcherHooks(this.configPath(), hookBin, this.id, 'BeforeAgent', 'AfterAgent', true);
    },
    uninstall() {
      return uninstallNestedMatcherHooks(this.configPath(), this.id, 'BeforeAgent', 'AfterAgent');
    },
  };

  const windsurf = {
    id: 'windsurf',
    name: 'Windsurf',
    description: '监听 pre_user_prompt（开始）与 post_cascade_response（完成）',
    source: 'builtin',
    configPath: () => path.join(home(), '.codeium', 'windsurf', 'hooks.json'),
    hookEvents: () => ['pre_user_prompt', 'post_cascade_response'],
    detect: () =>
      fs.existsSync(path.join(home(), '.codeium', 'windsurf')) ||
      hasAppInstalled(['Windsurf.app']),
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), 'pre_user_prompt', 'post_cascade_response');
    },
    install(hookBin) {
      return installFlatCommandHooks(
        this.configPath(),
        hookBin,
        this.id,
        'pre_user_prompt',
        'post_cascade_response',
        false,
        false
      );
    },
    uninstall() {
      return uninstallNestedMatcherHooks(this.configPath(), this.id, 'pre_user_prompt', 'post_cascade_response');
    },
  };

  const opencode = {
    id: 'opencode',
    name: 'OpenCode',
    description: '以独立插件文件接入 session.status 与 session.idle，零改动原配置',
    source: 'builtin',
    configPath: () => path.join(home(), '.config', 'opencode', 'plugins', 'dario-pet-hook.js'),
    hookEvents: () => ['session.status', 'session.idle'],
    detect: () => fs.existsSync(path.join(home(), '.config', 'opencode')) || whichExists('opencode'),
    isInstalled() {
      return fs.existsSync(this.configPath());
    },
    install(hookBin) {
      const p = this.configPath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const binEsc = String(hookBin).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const js = `// Auto-generated by Dario Desktop Pet (dario-hook)
import { spawn } from "node:child_process";

const HOOK_BIN = "${binEsc}";

function notify(event, sessionId, cwd, title) {
  try {
    const args = ["--agent", "opencode", "--event", event];
    if (sessionId) args.push("--session", String(sessionId));
    if (cwd) args.push("--cwd", String(cwd));
    if (title) args.push("--title", String(title));
    const child = spawn(HOOK_BIN, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.unref();
  } catch {}
}

export const DarioPetHookPlugin = async ({ directory }) => ({
  event: async ({ event }) => {
    if (event.type === "session.status" && event.properties?.status?.type === "busy") {
      notify("start", event.properties?.sessionID, directory, "");
    } else if (event.type === "session.idle") {
      notify("end", event.properties?.sessionID, directory, "");
    }
  },
});
`;
      fs.writeFileSync(p, js, 'utf8');
      return `已安装 OpenCode 插件到 ${p}`;
    },
    uninstall() {
      const p = this.configPath();
      if (fs.existsSync(p)) fs.unlinkSync(p);
      return `已移除 OpenCode 插件 ${p}`;
    },
  };

  return [antigravity, dsh, claudeCode, cursor, codex, geminiCli, windsurf, opencode];
}

function createDynamicCustomPlugin(manifest) {
  const home = resolveHomeDir;
  return {
    id: manifest.id,
    name: manifest.name || manifest.id,
    description: manifest.description || '用户自定义声明式 Agent Hook 插件',
    source: 'custom',
    configPath: () => path.join(home(), manifest.configRelativePath),
    hookEvents: () => [manifest.startEvent, manifest.endEvent],
    detect() {
      const parentExists = fs.existsSync(path.dirname(this.configPath()));
      const appExists =
        Array.isArray(manifest.detectApps) && manifest.detectApps.length > 0
          ? hasAppInstalled(manifest.detectApps)
          : false;
      return parentExists || appExists;
    },
    isInstalled() {
      return checkNestedMatcherInstalled(this.configPath(), manifest.startEvent, manifest.endEvent);
    },
    install(hookBin) {
      if (manifest.format === 'flat_commands') {
        return installFlatCommandHooks(
          this.configPath(),
          hookBin,
          this.id,
          manifest.startEvent,
          manifest.endEvent,
          Boolean(manifest.jsonAck),
          true
        );
      }
      return installNestedMatcherHooks(
        this.configPath(),
        hookBin,
        this.id,
        manifest.startEvent,
        manifest.endEvent,
        Boolean(manifest.jsonAck)
      );
    },
    uninstall() {
      return uninstallNestedMatcherHooks(this.configPath(), this.id, manifest.startEvent, manifest.endEvent);
    },
  };
}

export class PluginRegistry {
  constructor() {
    this.plugins = createBuiltinPlugins();
    const customDir = darioCustomPluginsDir();
    if (fs.existsSync(customDir)) {
      for (const file of fs.readdirSync(customDir)) {
        if (!file.endsWith('.json')) continue;
        try {
          const m = JSON.parse(fs.readFileSync(path.join(customDir, file), 'utf8'));
          if (m?.id && !this.plugins.some((p) => p.id === m.id)) {
            this.plugins.push(createDynamicCustomPlugin(m));
          }
        } catch {}
      }
    }
  }

  static load() {
    return new PluginRegistry();
  }

  find(pluginId) {
    const p = this.plugins.find((x) => x.id === pluginId);
    if (!p) throw new Error(`未找到 Agent 插件: ${pluginId}`);
    return p;
  }

  listStatuses() {
    return this.plugins.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      configPath: p.configPath(),
      detected: p.detect(),
      installed: p.isInstalled(),
      source: p.source,
      visual: agentVisualMeta(p.id),
      hookEvents: p.hookEvents(),
    }));
  }

  install(pluginId, hookBin) {
    return this.find(pluginId).install(hookBin);
  }

  uninstall(pluginId) {
    return this.find(pluginId).uninstall();
  }

  configPathOf(pluginId) {
    return this.find(pluginId).configPath();
  }

  readConfigPreview(pluginId) {
    const p = this.configPathOf(pluginId);
    if (!fs.existsSync(p)) {
      return `# 配置文件尚不存在：${p}\n# 点击「手动安装 Hook」会自动创建并写入。`;
    }
    return fs.readFileSync(p, 'utf8');
  }

  manualSnippet(pluginId, hookBin) {
    const bin = formatHookCmdPath(hookBin);
    switch (pluginId) {
      case 'antigravity':
        return JSON.stringify(
          {
            'dario-desktop-pet': {
              enabled: true,
              PreInvocation: [{ type: 'command', command: `${bin} --agent antigravity --event start --json-ack`, timeout: 5 }],
              Stop: [{ type: 'command', command: `${bin} --agent antigravity --event end --json-ack`, timeout: 5 }],
            },
          },
          null,
          2
        );
      case 'claude-code':
        return JSON.stringify(
          {
            hooks: {
              UserPromptSubmit: [{ matcher: '', hooks: [{ type: 'command', command: `${bin} --agent claude-code --event start` }] }],
              Stop: [{ matcher: '', hooks: [{ type: 'command', command: `${bin} --agent claude-code --event end` }] }],
            },
          },
          null,
          2
        );
      case 'cursor':
        return JSON.stringify(
          {
            version: 1,
            hooks: {
              beforeSubmitPrompt: [{ command: `${bin} --agent cursor --event start --json-ack` }],
              stop: [{ command: `${bin} --agent cursor --event end --json-ack` }],
            },
          },
          null,
          2
        );
      case 'codex':
        return JSON.stringify(
          {
            hooks: {
              UserPromptSubmit: [{ hooks: [{ type: 'command', command: `${bin} --agent codex --event start`, timeout: 5 }] }],
              Stop: [{ hooks: [{ type: 'command', command: `${bin} --agent codex --event end`, timeout: 5 }] }],
            },
          },
          null,
          2
        );
      case 'gemini-cli':
        return JSON.stringify(
          {
            hooks: {
              BeforeAgent: [{ matcher: '', hooks: [{ type: 'command', command: `${bin} --agent gemini-cli --event start --json-ack` }] }],
              AfterAgent: [{ matcher: '', hooks: [{ type: 'command', command: `${bin} --agent gemini-cli --event end --json-ack` }] }],
            },
          },
          null,
          2
        );
      case 'windsurf':
        return JSON.stringify(
          {
            hooks: {
              pre_user_prompt: [{ command: `${bin} --agent windsurf --event start` }],
              post_cascade_response: [{ command: `${bin} --agent windsurf --event end` }],
            },
          },
          null,
          2
        );
      case 'opencode':
        return `// 放置于 ~/.config/opencode/plugins/dario-pet-hook.js\n// 监听 session.status (busy) 与 session.idle 并调用：\n// ${bin} --agent opencode --event start|end --session <id>`;
      case 'dsh':
        return `# 写入 ~/.dsh/cordis.patch.yml（全局覆盖 dsh web / headless）\n- insert:\n    - id: dario-pet-hook\n      name: '${pathToFileURL(dshScriptPath()).href}'`;
      default:
        return `# 通用手动接入：\n${bin} --agent ${pluginId} --event start --session <id> --title "任务标题"\n${bin} --agent ${pluginId} --event end --session <id>`;
    }
  }

  static saveCustomManifest(manifest) {
    const id = String(manifest?.id || '').trim();
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
      throw new Error('插件 ID 只能包含字母、数字、- 和 _');
    }
    const dir = darioCustomPluginsDir();
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `${id}.json`);
    fs.writeFileSync(p, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    return `已创建自定义插件 ${p}`;
  }

  static deleteCustomManifest(pluginId) {
    const p = path.join(darioCustomPluginsDir(), `${pluginId}.json`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return `已删除自定义插件 ${pluginId}`;
  }
}
