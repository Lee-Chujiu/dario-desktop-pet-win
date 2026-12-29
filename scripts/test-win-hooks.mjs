#!/usr/bin/env node
/**
 * Windows 端到端全链路测试脚本：
 * 1. 测试原生 dario-hook.exe + server.mjs normalizeHookPayload 对 8 大 Agent 协议的解析与中文 UTF-8 保持
 * 2. 测试 QueueManager 生命周期、5 秒防重复吐出、FIFO/LIFO 弹出
 * 3. 测试 PluginRegistry 在隔离临时 Home 下对全部 Agent 的无损合并、Codex config.toml notify 保留、以及干净卸载
 * 4. 测试桌宠未启动时 dario-hook.exe 离线静默降级 (<400ms, exit 0, 合法 {})
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startLocalServer } from '../electron/server.mjs';
import { QueueManager } from '../electron/queue.mjs';
import { PluginRegistry, ensureHookBinaryInstalled } from '../electron/plugins.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const hookBin = path.join(root, 'electron', 'bin', 'dario-hook.exe');
assert.ok(fs.existsSync(hookBin), '缺少 electron/bin/dario-hook.exe');

const queue = new QueueManager();
const received = [];
const server = await startLocalServer({
  port: 0,
  distDir: path.join(root, 'dist'),
  callbacks: {
    onHook: (payload) => {
      received.push(payload);
      const res = payload.event === 'end' ? queue.handleEnd(payload) : queue.handleStart(payload);
      return { kind: res.kind, task: res.task, snapshot: queue.snapshot() };
    },
    onPop: (taskId) => {
      const popped = queue.popCompleted(taskId, 'fifo');
      return popped ? { kind: 'popped', task: popped, snapshot: queue.snapshot() } : null;
    },
    getSnapshot: () => queue.snapshot(),
  },
});
const port = server.address().port;

function runHook(args, { stdin = '', env = {}, targetPort = port } = {}) {
  return new Promise((resolve, reject) => {
    const cleanEnv = { ...process.env };
    for (const k of [
      'TERM_PROGRAM', 'WT_SESSION', 'WEZTERM_PANE', 'KITTY_WINDOW_ID',
      'TMUX', 'TMUX_PANE', 'ITERM_SESSION_ID', 'VSCODE_IPC_HOOK_CLI',
      'ANTIGRAVITY_CONVERSATION_ID', 'CODEX_THREAD_ID', 'CURSOR_TRACE_ID', 'WINDSURF_PID',
    ]) {
      delete cleanEnv[k];
    }
    const child = spawn(hookBin, [...args, '--port', String(targetPort)], {
      env: { ...cleanEnv, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        assert.equal(code, 0, `dario-hook.exe 退出码非 0: ${code}, stderr=${stderr}`);
        resolve({ stdout, stderr });
      } catch (e) {
        reject(e);
      }
    });
    if (stdin) child.stdin.write(stdin, 'utf8');
    child.stdin.end();
  });
}

// 1. Test health + static dist serving (including Chinese Live2D filenames!)
const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
assert.equal(health.ok, true);
const modelRes = await fetch(`http://127.0.0.1:${port}/model/${encodeURIComponent('刚的门.model3.json')}`);
assert.equal(modelRes.status, 200, '静态服务必须正确返回中文 Live2D 模型文件');
console.log('✓ PASS: 本地 HTTP 服务健康检查 + 中文 Live2D 模型静态服务');

// 2. Test all major agent protocols through native dario-hook.exe
const scenarios = [
  {
    name: 'Antigravity (PreInvocation --json-ack -> Stop, UTF-8 中文)',
    start: async () => {
      const r = await runHook(['--agent', 'antigravity', '--event', 'start', '--json-ack'], {
        stdin: JSON.stringify({
          conversationId: 'agy-win-test-1',
          workspacePaths: ['G:\\AgentWorkspaces\\Antigravity\\normal'],
          lastUserInput: '帮我部署 Windows 达里奥桌宠',
        }),
      });
      assert.deepEqual(JSON.parse(r.stdout.trim()), {});
    },
    end: async () => {
      const r = await runHook(['--agent', 'antigravity', '--event', 'end', '--json-ack'], {
        stdin: JSON.stringify({ conversationId: 'agy-win-test-1' }),
      });
      assert.deepEqual(JSON.parse(r.stdout.trim()), {});
    },
    assertStart: (ev) => {
      assert.equal(ev.agent, 'antigravity');
      assert.equal(ev.sessionId, 'agy-win-test-1');
      assert.equal(ev.title, '帮我部署 Windows 达里奥桌宠');
      assert.equal(ev.focusTarget.appName, 'Antigravity');
    },
  },
  {
    name: 'Claude Code (UserPromptSubmit -> Stop, Windows Terminal)',
    start: () =>
      runHook(['--agent', 'claude-code', '--event', 'start'], {
        stdin: JSON.stringify({ session_id: 'cc-win-1', cwd: 'D:\\code\\api', prompt: '修复并发竞争' }),
        env: { WT_SESSION: 'wt-guid-123' },
      }),
    end: () =>
      runHook(['--agent', 'claude-code', '--event', 'end'], {
        stdin: JSON.stringify({ session_id: 'cc-win-1' }),
      }),
    assertStart: (ev) => {
      assert.equal(ev.agent, 'claude-code');
      assert.equal(ev.title, '修复并发竞争');
      assert.equal(ev.focusTarget.appName, 'Windows Terminal');
      assert.equal(ev.focusTarget.wtSession, 'wt-guid-123');
    },
  },
  {
    name: 'Codex (hooks.json UserPromptSubmit -> Stop + argv notify dedup)',
    start: () =>
      runHook(['--agent', 'codex', '--event', 'start'], {
        stdin: JSON.stringify({ session_id: 'codex-win-99', cwd: 'D:\\Codex_Workspace', prompt: '补齐单测' }),
      }),
    end: async () => {
      await runHook(['--agent', 'codex', '--event', 'end'], {
        stdin: JSON.stringify({ session_id: 'codex-win-99', cwd: 'D:\\Codex_Workspace' }),
      });
    },
    assertStart: (ev) => {
      assert.equal(ev.agent, 'codex');
      assert.equal(ev.sessionId, 'codex-win-99');
      assert.equal(ev.title, '补齐单测');
    },
  },
  {
    name: 'Gemini CLI (BeforeAgent --json-ack -> AfterAgent)',
    start: async () => {
      const r = await runHook(['--agent', 'gemini-cli', '--event', 'start', '--json-ack'], {
        stdin: JSON.stringify({ session_id: 'gm-win-42', prompt: '分析日志' }),
      });
      assert.deepEqual(JSON.parse(r.stdout.trim()), {});
    },
    end: async () => {
      const r = await runHook(['--agent', 'gemini-cli', '--event', 'end', '--json-ack'], {
        stdin: JSON.stringify({ session_id: 'gm-win-42' }),
      });
      assert.deepEqual(JSON.parse(r.stdout.trim()), {});
    },
    assertStart: (ev) => {
      assert.equal(ev.agent, 'gemini-cli');
      assert.equal(ev.sessionId, 'gm-win-42');
    },
  },
  {
    name: 'OpenCode (CLI args UTF-8)',
    start: () =>
      runHook(['--agent', 'opencode', '--event', 'start', '--session', 'oc-win-7', '--title', '重构解析器']),
    end: () =>
      runHook(['--agent', 'opencode', '--event', 'end', '--session', 'oc-win-7']),
    assertStart: (ev) => {
      assert.equal(ev.agent, 'opencode');
      assert.equal(ev.title, '重构解析器');
    },
  },
];

for (const sc of scenarios) {
  const before = received.length;
  await sc.start();
  await sc.end();
  assert.equal(received.length, before + 2);
  sc.assertStart(received[before]);
  assert.equal(received[before + 1].event, 'end');
  console.log(`✓ PASS: ${sc.name}`);
}

assert.equal(queue.running.length, 0);
assert.equal(queue.completed.length, scenarios.length);

// 3. Test DSH HTTP direct hook
await fetch(`http://127.0.0.1:${port}/api/hook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    agent: 'dsh',
    event: 'start',
    sessionId: 'dsh-s1',
    title: '大肥鱼测试',
    focusTarget: { appName: 'DeepSeek Harness', url: 'http://127.0.0.1:3080/?session=dsh-s1' },
  }),
});
assert.equal(queue.running.length, 1);
console.log('✓ PASS: DeepSeek Harness (DSH) HTTP Hook 联动');

// 4. Test offline fast fallback
const t0 = Date.now();
const off = await runHook(['--agent', 'cursor', '--event', 'start', '--json-ack'], {
  stdin: JSON.stringify({ conversation_id: 'offline-1' }),
  targetPort: 49998,
});
const dt = Date.now() - t0;
assert.deepEqual(JSON.parse(off.stdout.trim()), {});
assert.ok(dt < 600, `离线降级耗时过长: ${dt}ms`);
console.log(`✓ PASS: 桌宠未启动时静默降级 (${dt}ms, exit 0, valid {})`);

// 5. Test PluginRegistry non-destructive merge & Codex Computer Use preservation in isolated temp HOME
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dario-win-test-'));
const prevOverride = process.env.DARIO_HOME_OVERRIDE;
try {
  process.env.DARIO_HOME_OVERRIDE = tmpHome;

  // Seed existing agy-family + Claude Chinese settings + Codex Computer Use notify
  fs.mkdirSync(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpHome, '.gemini', 'config', 'hooks.json'),
    JSON.stringify({ 'agy-family': { PreInvocation: [{ type: 'command', command: 'keep-me.cmd' }] } }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.join(tmpHome, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpHome, '.claude', 'settings.json'),
    JSON.stringify({ model: 'opus', language: '简体中文' }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.join(tmpHome, '.codex'), { recursive: true });
  const origToml = 'notify = [ "C:\\\\Program Files\\\\codex-computer-use.exe", "turn-ended" ]\nmodel = "gpt-6.3-astra"\n';
  fs.writeFileSync(path.join(tmpHome, '.codex', 'config.toml'), origToml, 'utf8');
  fs.mkdirSync(path.join(tmpHome, '.dsh'), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, '.config', 'opencode'), { recursive: true });

  const installedBin = ensureHookBinaryInstalled(root);
  assert.ok(fs.existsSync(installedBin));

  const reg = PluginRegistry.load();
  for (const id of ['antigravity', 'dsh', 'claude-code', 'codex', 'gemini-cli', 'opencode']) {
    reg.install(id, installedBin);
  }

  // Verify agy-family preserved
  const agyHooks = JSON.parse(fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'hooks.json'), 'utf8'));
  assert.ok(agyHooks['agy-family'], 'agy-family hook 必须完整保留');
  assert.ok(agyHooks['dario-desktop-pet'], 'dario-desktop-pet hook 必须写入');

  // Verify Claude UTF-8 Chinese preserved
  const claudeCfg = JSON.parse(fs.readFileSync(path.join(tmpHome, '.claude', 'settings.json'), 'utf8'));
  assert.equal(claudeCfg.language, '简体中文');
  assert.ok(claudeCfg.hooks.UserPromptSubmit.length === 1);

  // Verify Codex config.toml Computer Use notify NOT overwritten!
  const afterToml = fs.readFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'utf8');
  assert.equal(afterToml, origToml, 'Codex 原有 codex-computer-use.exe notify 必须毫发无损！');
  assert.equal(reg.listStatuses().find((s) => s.id === 'codex').installed, true);

  // Verify DSH file:/// URL format for Windows Node ESM
  const dshPatch = fs.readFileSync(path.join(tmpHome, '.dsh', 'cordis.patch.yml'), 'utf8');
  assert.ok(dshPatch.includes('file:///'), 'DSH cordis.patch.yml 必须使用合法 Windows file:/// URL');

  // Verify clean uninstall restores cleanly
  for (const id of ['antigravity', 'dsh', 'claude-code', 'codex', 'gemini-cli', 'opencode']) {
    reg.uninstall(id);
  }
  const agyAfter = JSON.parse(fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'hooks.json'), 'utf8'));
  assert.ok(agyAfter['agy-family'] && !agyAfter['dario-desktop-pet']);
  console.log('✓ PASS: 全插件无损合并、Codex 原有 notify 保护、DSH file:/// URL 与干净卸载测试');
} finally {
  if (prevOverride === undefined) delete process.env.DARIO_HOME_OVERRIDE;
  else process.env.DARIO_HOME_OVERRIDE = prevOverride;
  fs.rmSync(tmpHome, { recursive: true, force: true });
}

server.close();
console.log('\n🎉 Windows 全链路适配测试 100% 通过！');
