import crypto from 'node:crypto';
import path from 'node:path';
import { agentVisualMeta } from './models.mjs';

function shortUuid() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 6);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && err.code === 'EPERM') return true;
    return false;
  }
}

export class QueueManager {
  constructor() {
    this.running = [];
    this.completed = [];
  }

  snapshot() {
    return {
      running: this.running.map((t) => ({ ...t })),
      completed: this.completed.map((t) => ({ ...t })),
    };
  }

  normalizeTitle(payload) {
    const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
    if (rawTitle) {
      return Array.from(rawTitle).slice(0, 28).join('');
    }
    const cwd = payload.cwd || payload.focusTarget?.workspace;
    if (cwd) {
      const base = path.basename(cwd);
      if (base) return base;
    }
    return `${agentVisualMeta(payload.agent).short} 会话`;
  }

  handleStart(payload) {
    const now = Date.now();
    const sessionId =
      payload.sessionId && String(payload.sessionId).trim()
        ? String(payload.sessionId).trim()
        : `sess_${shortUuid()}`;
    const title = this.normalizeTitle(payload);
    const focusTarget = payload.focusTarget || {};

    const existing = this.running.find(
      (t) => t.agent === payload.agent && t.sessionId === sessionId
    );
    if (existing) {
      existing.title = title;
      existing.startedAt = now;
      if (payload.cwd) existing.cwd = payload.cwd;
      if (payload.pid) existing.pid = payload.pid;
      if (focusTarget.workspace || focusTarget.itermSessionId || focusTarget.tmuxPane || focusTarget.windowTitle || focusTarget.url) {
        existing.focusTarget = { ...existing.focusTarget, ...focusTarget };
      }
      return { kind: 'updated', task: { ...existing }, shouldEmit: true };
    }

    const item = {
      id: crypto.randomUUID(),
      agent: payload.agent,
      visual: agentVisualMeta(payload.agent),
      sessionId,
      title,
      cwd: payload.cwd || focusTarget.workspace || null,
      pid: payload.pid ?? null,
      startedAt: now,
      completedAt: null,
      focusTarget,
    };
    this.running.push(item);
    return { kind: 'started', task: { ...item }, shouldEmit: true };
  }

  handleEnd(payload) {
    const now = Date.now();
    const sid = payload.sessionId && String(payload.sessionId).trim() ? String(payload.sessionId).trim() : null;

    let foundIdx = -1;
    if (sid) {
      foundIdx = this.running.findIndex((t) => t.agent === payload.agent && t.sessionId === sid);
    }
    if (foundIdx === -1) {
      foundIdx = this.running.findIndex((t) => t.agent === payload.agent);
    }

    let task;
    if (foundIdx !== -1) {
      task = this.running.splice(foundIdx, 1)[0];
      const newTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
      if (newTitle) {
        task.title = Array.from(newTitle).slice(0, 28).join('');
      }
      if (!task.focusTarget?.workspace && payload.focusTarget?.workspace) {
        task.focusTarget = { ...task.focusTarget, ...payload.focusTarget };
      }
      if (payload.focusTarget?.windowTitle && !task.focusTarget?.windowTitle) {
        task.focusTarget = { ...task.focusTarget, windowTitle: payload.focusTarget.windowTitle };
      }
      if (payload.focusTarget?.url && !task.focusTarget?.url) {
        task.focusTarget = { ...task.focusTarget, url: payload.focusTarget.url };
      }
    } else {
      // 5s dedup for agents firing both hooks.json Stop and notify
      if (sid) {
        const recent = this.completed.find(
          (t) => t.agent === payload.agent && t.sessionId === sid && t.completedAt && Math.abs(now - t.completedAt) <= 5000
        );
        if (recent) {
          return { kind: 'ignored', task: { ...recent }, shouldEmit: false };
        }
      }
      const focusTarget = payload.focusTarget || {};
      task = {
        id: crypto.randomUUID(),
        agent: payload.agent,
        visual: agentVisualMeta(payload.agent),
        sessionId: sid || `sess_${shortUuid()}`,
        title: this.normalizeTitle(payload),
        cwd: payload.cwd || focusTarget.workspace || null,
        pid: payload.pid ?? null,
        startedAt: now,
        completedAt: now,
        focusTarget,
      };
    }

    task.completedAt = now;
    this.completed = this.completed.filter(
      (t) => !(t.agent === task.agent && t.sessionId === task.sessionId)
    );
    this.completed.push(task);
    return { kind: 'completed', task: { ...task }, shouldEmit: true };
  }

  popCompleted(taskId, order = 'fifo') {
    if (this.completed.length === 0) return null;
    if (taskId) {
      const idx = this.completed.findIndex((t) => t.id === taskId);
      if (idx === -1) return null;
      return this.completed.splice(idx, 1)[0];
    }
    return order === 'lifo' ? this.completed.pop() : this.completed.shift();
  }

  removeTask(taskId) {
    let idx = this.running.findIndex((t) => t.id === taskId);
    if (idx !== -1) return this.running.splice(idx, 1)[0];
    idx = this.completed.findIndex((t) => t.id === taskId);
    if (idx !== -1) return this.completed.splice(idx, 1)[0];
    return null;
  }

  removeBySessionPrefix(prefix) {
    const before = this.running.length + this.completed.length;
    this.running = this.running.filter((t) => !String(t.sessionId || '').startsWith(prefix));
    this.completed = this.completed.filter((t) => !String(t.sessionId || '').startsWith(prefix));
    return Math.max(0, before - (this.running.length + this.completed.length));
  }

  clear() {
    this.running = [];
    this.completed = [];
  }

  reapDeadPids() {
    const reaped = [];
    const alive = [];
    for (const item of this.running) {
      if (item.pid && item.pid > 1 && !isPidAlive(item.pid)) {
        reaped.push(item);
      } else {
        alive.push(item);
      }
    }
    this.running = alive;
    return reaped;
  }
}
