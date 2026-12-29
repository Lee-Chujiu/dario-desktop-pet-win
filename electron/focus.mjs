import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { resolveHomeDir } from './models.mjs';

let sqliteModPromise = null;
async function getSqliteModule() {
  if (!sqliteModPromise) {
    sqliteModPromise = import('node:sqlite').catch(() => null);
  }
  return sqliteModPromise;
}

function isRealSessionId(sid) {
  const s = String(sid || '').trim();
  return (
    s.length >= 8 &&
    !s.startsWith('sess_') &&
    !s.startsWith('test_') &&
    !s.startsWith('smoke-') &&
    !s.startsWith('tour_') &&
    !s.startsWith('boom_') &&
    !s.startsWith('dsh_demo_')
  );
}

/**
 * 从 Antigravity 本地只读索引 `~/.gemini/antigravity/conversation_summaries.db` 读取侧边栏真实会话标题
 */
export async function lookupAntigravityTitleFromSqlite(conversationId) {
  const cid = String(conversationId || '').trim();
  if (!cid || !/^[a-zA-Z0-9_-]+$/.test(cid)) return null;
  const dbPath = path.join(resolveHomeDir(), '.gemini', 'antigravity', 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return null;

  try {
    const sq = await getSqliteModule();
    if (sq?.DatabaseSync) {
      const db = new sq.DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = db
          .prepare('SELECT title FROM conversation_summaries WHERE conversation_id = ? LIMIT 1')
          .get(cid);
        const t = String(row?.title || '').trim();
        if (t) return t;
      } finally {
        db.close();
      }
    }
  } catch {
    // Fallback to python sqlite3 if node:sqlite is unavailable or DB is locked
  }

  return new Promise((resolve) => {
    execFile(
      'python',
      [
        '-c',
        'import sqlite3,sys; c=sqlite3.connect(f"file:{sys.argv[1]}?mode=ro",uri=True); r=c.execute("SELECT title FROM conversation_summaries WHERE conversation_id=? LIMIT 1",(sys.argv[2],)).fetchone(); print(r[0] if r and r[0] else "")',
        dbPath,
        cid,
      ],
      { timeout: 1200, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve(null);
        const t = String(stdout || '').trim();
        resolve(t || null);
      }
    );
  });
}

function runFocusHelper(focusBin, args, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!focusBin || !fs.existsSync(focusBin)) return resolve(false);
    execFile(focusBin, args, { timeout: timeoutMs, windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

async function openExternalUrl(shellApi, url) {
  try {
    if (shellApi?.openExternal) {
      await shellApi.openExternal(url);
      return true;
    }
  } catch {}
  return false;
}

export async function focusTaskSession(task, { focusBin, shell } = {}) {
  const target = task.focusTarget || {};
  const workspace = target.workspace || task.cwd || null;
  const projectName = workspace ? path.basename(workspace) : null;
  const agentLow = String(task.agent || '').toLowerCase();

  // 1a. Antigravity: 激活 Antigravity 窗口 + Ctrl+K 粘贴精准标题直达会话
  if (
    agentLow === 'antigravity' ||
    String(target.appName || '').toLowerCase() === 'antigravity'
  ) {
    const query =
      (await lookupAntigravityTitleFromSqlite(task.sessionId)) ||
      (target.windowTitle && String(target.windowTitle).trim()) ||
      String(task.title || '').trim();

    const args = ['--exe', 'Antigravity.exe'];
    if (projectName) args.push('--title', projectName);
    if (query && query !== 'AGY 会话' && isRealSessionId(task.sessionId)) {
      args.push('--agy-search', query);
    }
    const ok = await runFocusHelper(focusBin, args, 5000);
    if (ok) {
      return query && isRealSessionId(task.sessionId)
        ? `已精准切入 Antigravity · ${query}`
        : `已聚焦 Antigravity · ${projectName || task.title}`;
    }
    return `未能找到运行中的 Antigravity 窗口`;
  }

  // 1b. Cursor
  if (agentLow === 'cursor') {
    const sid = String(task.sessionId || '').trim();
    if (isRealSessionId(sid)) {
      const ok = await openExternalUrl(shell, `cursor://anysphere.cursor-deeplink/agent?id=${encodeURIComponent(sid)}`);
      if (ok) return `已精准打开 Cursor 会话 · ${task.title}`;
    }
    const args = ['--exe', 'Cursor.exe'];
    if (projectName) args.push('--title', projectName);
    if (await runFocusHelper(focusBin, args)) {
      return `已聚焦 Cursor · ${projectName || task.title}`;
    }
    return `未能找到 Cursor 窗口`;
  }

  // 1c. Codex Desktop App / CLI
  const isCodexDesktop =
    agentLow === 'codex' &&
    !target.termProgram &&
    !target.wtSession &&
    !target.tmuxPane;
  if (isCodexDesktop) {
    if (isRealSessionId(task.sessionId)) {
      if (await openExternalUrl(shell, `codex://threads/${encodeURIComponent(task.sessionId.trim())}`)) {
        return `已精准打开 Codex 线程 · ${task.title}`;
      }
    }
    const args = ['--exe', 'Codex.exe', '--exe', 'ChatGPT.exe'];
    if (projectName) args.push('--title', projectName);
    if (await runFocusHelper(focusBin, args)) {
      return `已聚焦 Codex · ${projectName || task.title}`;
    }
  }

  // 1d. DeepSeek Harness (dsh web)
  if (agentLow === 'dsh') {
    const url =
      target.url && /^https?:\/\//i.test(String(target.url).trim())
        ? String(target.url).trim()
        : 'http://127.0.0.1:3080/';

    // 先尝试前置已经打开了 DSH / DeepSeek 页面的浏览器窗口，避免反复弹新标签页
    const focusedExisting = await runFocusHelper(focusBin, [
      '--exe', 'msedge.exe',
      '--exe', 'chrome.exe',
      '--exe', 'brave.exe',
      '--exe', 'arc.exe',
      '--exe', 'firefox.exe',
      '--title', 'DeepSeek',
      '--title', '127.0.0.1:3080',
      '--title', 'localhost:3080',
      '--title', 'dsh',
      '--require-title',
    ]);
    if (focusedExisting) {
      return `已切回浏览器中的 DeepSeek Harness · ${task.title}`;
    }
    if (await openExternalUrl(shell, url)) {
      return `已打开 DeepSeek Harness Web UI · ${task.title}`;
    }
    return `无法打开 DSH 地址 ${url}`;
  }

  // 1e. Windsurf
  if (agentLow === 'windsurf') {
    const args = ['--exe', 'Windsurf.exe'];
    if (projectName) args.push('--title', projectName);
    if (await runFocusHelper(focusBin, args)) {
      return `已聚焦 Windsurf · ${projectName || task.title}`;
    }
  }

  // 1f. OpenCode Desktop
  if (agentLow === 'opencode' && !target.termProgram && !target.wtSession && isRealSessionId(task.sessionId)) {
    if (await openExternalUrl(shell, `opencode://session/${encodeURIComponent(task.sessionId.trim())}`)) {
      return `已精准打开 OpenCode 会话 · ${task.title}`;
    }
  }

  // 2. CLI Agent 宿主终端 / IDE 窗口聚焦（VS Code / Windows Terminal / WezTerm / PowerShell / cmd）
  const candidates = [];
  const appLow = String(target.appName || '').toLowerCase();
  const tpLow = String(target.termProgram || '').toLowerCase();

  if (appLow.includes('cursor') || tpLow.includes('cursor')) {
    candidates.push('Cursor.exe');
  } else if (appLow.includes('windsurf') || tpLow.includes('windsurf')) {
    candidates.push('Windsurf.exe');
  } else if (appLow.includes('antigravity')) {
    candidates.push('Antigravity.exe');
  } else if (appLow.includes('code') || tpLow.includes('vscode')) {
    candidates.push('Code.exe');
  } else if (target.weztermPane || tpLow.includes('wezterm')) {
    candidates.push('wezterm-gui.exe');
  } else if (target.wtSession) {
    candidates.push('WindowsTerminal.exe');
  }

  // 通用终端兜底列表
  for (const exe of ['WindowsTerminal.exe', 'Code.exe', 'wezterm-gui.exe', 'pwsh.exe', 'powershell.exe', 'cmd.exe', 'mintty.exe']) {
    if (!candidates.includes(exe)) candidates.push(exe);
  }

  const args = [];
  for (const exe of candidates) args.push('--exe', exe);
  if (projectName) args.push('--title', projectName);

  if (await runFocusHelper(focusBin, args)) {
    return `已聚焦终端 / IDE · ${projectName || task.title}`;
  }

  throw new Error(`未找到可聚焦的窗口 (${target.appName || task.agent})`);
}
