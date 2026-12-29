import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { lookupAntigravityTitleFromSqlite } from './focus.mjs';
import { resolveSkinAsset } from './skins.mjs';

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.moc3': 'application/octet-stream',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function firstStr(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function cleanTitle(raw) {
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim();
  return Array.from(firstLine).slice(0, 28).join('');
}

function inferAppName(agent, env) {
  const agLow = String(agent || '').toLowerCase();
  if (agLow === 'cursor') return 'Cursor';
  if (agLow === 'windsurf') return 'Windsurf';
  if (agLow === 'antigravity') return 'Antigravity';
  if (agLow === 'dsh') return 'DeepSeek Harness';

  const tp = String(env?.TERM_PROGRAM || '').toLowerCase();
  if (env?.CURSOR_TRACE_ID || tp.includes('cursor')) return 'Cursor';
  if (env?.WINDSURF_PID || tp.includes('windsurf')) return 'Windsurf';
  if (env?.ANTIGRAVITY_CONVERSATION_ID) return 'Antigravity';
  if (tp.includes('wezterm') || env?.WEZTERM_PANE) return 'WezTerm';
  if (tp.includes('vscode') || env?.VSCODE_IPC_HOOK_CLI) return 'Visual Studio Code';
  if (env?.WT_SESSION) return 'Windows Terminal';
  return null;
}

async function fetchAntigravityTitleViaLs(conversationId, env) {
  const addrRaw = env?.ANTIGRAVITY_LS_ADDRESS;
  const csrf = env?.ANTIGRAVITY_CSRF_TOKEN;
  if (!addrRaw || !csrf) return null;
  try {
    const base = addrRaw.startsWith('http') ? addrRaw : `http://${addrRaw.replace('localhost:', '127.0.0.1:')}`;
    const res = await fetch(`${base}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ conversationId }),
      signal: AbortSignal.timeout(180),
    });
    if (!res.ok) return null;
    const val = await res.json();
    return val?.annotations?.title?.trim() || val?.state?.summary?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * 兼容两类 POST /api/hook 请求：
 * 1) 标准 HookPayload JSON（外部脚本 / DSH 插件直接 POST）
 * 2) 原生 dario-hook.exe 上报的 { agent, event, rawJson, env, ... } 封包
 */
export async function normalizeHookPayload(body) {
  const agent = String(body?.agent || 'custom').trim() || 'custom';
  let event = String(body?.event || 'start').toLowerCase();
  let sessionId = body?.sessionId || null;
  let title = body?.title || null;
  let cwd = body?.cwd || null;
  const pid = Number.isInteger(body?.pid) ? body.pid : null;
  const env = body?.env && typeof body.env === 'object' ? body.env : {};

  let parsed = null;
  if (typeof body?.rawJson === 'string' && body.rawJson.trim().startsWith('{')) {
    try {
      parsed = JSON.parse(body.rawJson);
    } catch {}
  }

  if (!sessionId && parsed) {
    sessionId = firstStr(parsed, [
      'conversationId',
      'conversation_id',
      'agent_id',
      'agentId',
      'composer_id',
      'composerId',
      'session_id',
      'sessionId',
      'thread-id',
      'thread_id',
      'trajectory_id',
      'execution_id',
    ]);
  }
  if (!sessionId && env.CODEX_THREAD_ID && agent.toLowerCase() === 'codex') {
    sessionId = env.CODEX_THREAD_ID;
  }

  if (parsed) {
    const parsedCwd =
      firstStr(parsed, ['cwd', 'working_directory', 'directory']) ||
      (Array.isArray(parsed.workspacePaths) && typeof parsed.workspacePaths[0] === 'string'
        ? parsed.workspacePaths[0]
        : null) ||
      (Array.isArray(parsed.workspace_roots) && typeof parsed.workspace_roots[0] === 'string'
        ? parsed.workspace_roots[0]
        : null);
    if (parsedCwd) cwd = parsedCwd;
  }

  if (!title && parsed) {
    let rawT = firstStr(parsed, [
      'lastUserInput',
      'prompt',
      'user_prompt',
      'title',
      'summary',
      'last_assistant_message',
      'last-assistant-message',
    ]);
    if (!rawT && Array.isArray(parsed['input-messages']) && parsed['input-messages'].length > 0) {
      const last = parsed['input-messages'][parsed['input-messages'].length - 1];
      if (typeof last === 'string') rawT = last;
    }
    if (rawT) title = cleanTitle(rawT);
  }

  let exactConvTitle = null;
  if (agent.toLowerCase() === 'antigravity') {
    const cid = sessionId || env.ANTIGRAVITY_CONVERSATION_ID || null;
    if (cid) {
      sessionId = cid;
      const resolved =
        (await lookupAntigravityTitleFromSqlite(cid)) ||
        (await fetchAntigravityTitleViaLs(cid, env));
      if (resolved) {
        exactConvTitle = resolved;
        title = cleanTitle(resolved);
      }
    }
  }

  if (event === 'auto' && parsed) {
    const evName = (firstStr(parsed, ['hook_event_name', 'hookEventName', 'event', 'type']) || '').toLowerCase();
    event = /(stop|after|post|complete|idle|end)/.test(evName) ? 'end' : 'start';
  }
  event = event === 'end' ? 'end' : 'start';

  const existingFocus = body?.focusTarget && typeof body.focusTarget === 'object' ? body.focusTarget : {};
  const focusTarget = {
    appName: existingFocus.appName || inferAppName(agent, env),
    bundleId: existingFocus.bundleId || null,
    termProgram: existingFocus.termProgram || env.TERM_PROGRAM || null,
    wtSession: existingFocus.wtSession || env.WT_SESSION || null,
    tty: existingFocus.tty || null,
    itermSessionId: existingFocus.itermSessionId || env.ITERM_SESSION_ID || null,
    tmuxPane: existingFocus.tmuxPane || env.TMUX_PANE || null,
    tmuxSocket: existingFocus.tmuxSocket || (env.TMUX ? String(env.TMUX).split(',')[0] : null),
    kittyWindowId: existingFocus.kittyWindowId || env.KITTY_WINDOW_ID || null,
    weztermPane: existingFocus.weztermPane || env.WEZTERM_PANE || null,
    workspace: existingFocus.workspace || cwd || null,
    windowTitle: existingFocus.windowTitle || exactConvTitle || title || null,
    url: existingFocus.url || null,
  };

  return {
    agent,
    event,
    sessionId,
    title,
    cwd,
    pid,
    focusTarget,
  };
}

function readBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  });
  res.end(payload);
}

export function startLocalServer({ port, distDir, callbacks }) {
  const resolvedDist = path.resolve(distDir);

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: 'dario-desktop-pet',
          platform: process.platform,
          version: '0.3.0-win',
          accessibilityTrusted: true,
        });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, callbacks.getSnapshot());
      }

      if (req.method === 'POST' && pathname === '/api/hook') {
        const raw = await readBody(req);
        const parsed = raw.trim() ? JSON.parse(raw) : {};
        const normalized = await normalizeHookPayload(parsed);
        const env = callbacks.onHook(normalized);
        return sendJson(res, 200, env);
      }

      if (req.method === 'POST' && pathname === '/api/pop') {
        const raw = await readBody(req);
        let taskId = null;
        if (raw.trim()) {
          try {
            taskId = JSON.parse(raw)?.taskId || null;
          } catch {}
        }
        const env = await callbacks.onPop(taskId);
        return sendJson(res, 200, env || { ok: false, empty: true });
      }

      const skinMatch = pathname.match(/^\/api\/skins\/([^/]+)\/([^/]+)$/);
      if (req.method === 'GET' && skinMatch) {
        const asset = resolveSkinAsset(skinMatch[1], skinMatch[2]);
        if (!asset) {
          res.writeHead(404);
          res.end('skin asset not found');
          return;
        }
        const data = fs.readFileSync(asset.fullPath);
        res.writeHead(200, {
          'Content-Type': asset.mime,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        });
        res.end(data);
        return;
      }

      // Serve built frontend static assets (dist/) for Electron BrowserWindows
      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const full = path.resolve(resolvedDist, rel);
        if (!full.startsWith(resolvedDist + path.sep) && full !== resolvedDist) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          const ext = path.extname(full).toLowerCase();
          const mime = MIME_MAP[ext] || 'application/octet-stream';
          res.writeHead(200, {
            'Content-Type': mime,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
          });
          if (req.method === 'HEAD') {
            res.end();
          } else {
            const fileBuf = await fs.promises.readFile(full);
            res.end(fileBuf);
          }
          return;
        }
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
