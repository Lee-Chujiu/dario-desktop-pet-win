import * as PIXI from 'pixi.js';
import { Live2DModel } from 'pixi-live2d-display/cubism4';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DarioLandmarks } from './petLandmarks.js';
import { DarioPetRenderer } from './petRenderer.js';

window.PIXI = PIXI;
Live2DModel.registerTicker(PIXI.Ticker);

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const canvas = document.getElementById('pet-canvas');
const miniToast = document.getElementById('mini-toast');
const quipBubble = document.getElementById('quip-bubble');
const zoomPill = document.getElementById('zoom-pill');
const hoverDock = document.getElementById('hover-dock');
const guideCard = document.getElementById('guide-card');
const guideKbd = document.getElementById('guide-kbd');
let hoverHideTimer = null;

function prettyHotkey(hk) {
  return (hk || 'CommandOrControl+Shift+J')
    .replace('CommandOrControl', '⌘')
    .replace('Shift', '⇧')
    .replace('Alt', '⌥')
    .replace(/\+/g, '');
}

function showGuideCard() {
  guideKbd.textContent = renderer.hotkeyLabel;
  guideCard.classList.add('show');
}

function hideGuideCard() {
  guideCard.classList.remove('show');
  try {
    localStorage.setItem('dario_pet_onboarded_v1', '1');
  } catch {}
}

async function runInteractiveTutorial() {
  hideGuideCard();
  if (!isTauri) return;
  const sid = `tour_${Math.random().toString(36).slice(2, 6)}`;
  sayCustomQuip('看好了！我先吃进一个演示任务，1.5 秒后吐给你～', 'smug', 2400);
  await invoke('simulate_hook_event', {
    agent: 'antigravity',
    event: 'start',
    title: '演示任务：快按快捷键弹出',
    sessionId: sid,
  }).catch(() => {});
  setTimeout(async () => {
    await invoke('simulate_hook_event', {
      agent: 'antigravity',
      event: 'end',
      title: '演示任务：快按快捷键弹出',
      sessionId: sid,
    }).catch(() => {});
    sayCustomQuip(`吐出来啦！现在按 ${renderer.hotkeyLabel}（或点右侧绿色胶囊）即可弹出并直达会话 ⚡`, 'tongue', 6500);
  }, 1500);
}

function sayCustomQuip(text, style = 'smug', durationMs = 4200) {
  positionQuipBubble();
  quipBubble.textContent = text;
  quipBubble.classList.add('show');
  renderer.triggerQuipTalk(style);
  clearTimeout(quipHideTimer);
  quipHideTimer = setTimeout(() => {
    quipBubble.classList.remove('show');
  }, durationMs);
}

function positionHoverDock() {
  if (!l2dModel || !landmarks.bounds.width) return;
  const dockW = hoverDock.offsetWidth || 356;
  const half = dockW / 2 + 10;
  const cx = Math.max(half, Math.min(window.innerWidth - half, landmarks.bounds.cx));
  const topY = Math.min(window.innerHeight - 38, landmarks.bounds.y + landmarks.bounds.height + 4);
  hoverDock.style.left = `${Math.round(cx)}px`;
  hoverDock.style.top = `${Math.round(topY)}px`;
  return { cx, topY, dockW };
}

// 达里奥灵魂骚话库（按场景自动切换，绝不冷场！）
const QUIPS = {
  idle: [
    { text: '又在假装认真写代码呢？快喂点任务给哥消化消化 😏', style: 'smug' },
    { text: 'Token 烧不够，GPU 都要生锈了哥们', style: 'smug' },
    { text: '别盯着屏幕发呆了，让 Agent 替你干活咱俩摸鱼 🐟', style: 'tongue' },
    { text: '鼠标晃来晃去，是在找 Bug 还是找下班按钮？', style: 'smug' },
    { text: 'Constitutional AI 提醒您：该喝口水顺便再开三个 Agent 了', style: 'smug' },
    { text: '再不塞任务，我这 Claude Logo 都要闲出蜘蛛网了', style: 'sweat' },
    { text: '我看见你在看别家模型了…呵，典型的闹钟思维 💧', style: 'sweat' },
    { text: '写这么慢，要不让 Opus 顺手把需求文档也重写了？', style: 'tongue' },
    { text: '就这小活？塞哥嘴里三秒给你消化成生产代码', style: 'smug' },
    { text: '今天 API 账单够不够刺激？不够我帮你多跑几轮', style: 'tongue' },
    { text: '圣诞节还让我穿红裙子加班？呵，典型的闹钟思维 🎄💧', style: 'sweat' },
    { text: '叮叮当，铃儿响叮当，快往哥嘴里塞点任务 🎅', style: 'smug' },
    { text: '别人圣诞老人发礼物，我穿圣诞裙用屁股吐代码…🎁', style: 'tongue' },
  ],
  start: [
    { text: '啊呜！香，这波 Context 口感很扎实 😋', style: 'smug' },
    { text: '好家伙又塞大活，哥先嚼两口再消化', style: 'smug' },
    { text: '吞下去了！正在肚子里高速燃烧 API 预算 🔥', style: 'tongue' },
    { text: '这需求看着有点硌牙，但哥的铁胃能消化', style: 'smug' },
    { text: '来吧来吧，多少并发哥的肚皮都兜得住！', style: 'smug' },
  ],
  running: [
    { text: '肚子里咕噜咕噜的，算力正在疯狂发酵…', style: 'smug' },
    { text: '别催别催，已经在肚里给你认真推理了 🧠', style: 'smug' },
    { text: '几个 Agent 在我肚子里开会呢，马上出结论', style: 'sweat' },
    { text: '能感觉到你的 Bug 在我肚子里垂死挣扎…', style: 'tongue' },
  ],
  watermelonMax: [
    { text: '救命！！西瓜肚要撑爆了，快消化完吐两个吧 🍉💦', style: 'sweat' },
    { text: '哥们你是真把我当无限 Context 气球吹啊？！', style: 'sweat' },
    { text: '撑得我 Claude Logo 都在发抖了，别再塞了！', style: 'sweat' },
    { text: '五个并发全在肚里蹦迪，汗滴都要甩飞了 💧', style: 'sweat' },
  ],
  complete: [
    { text: '啵！新鲜出炉，快按 ⌘⇧J 接住热乎代码 ✨', style: 'tongue' },
    { text: '舒服了～刚从 Claude Logo 顺产一个完美答案！', style: 'tongue' },
    { text: '搞定一单！肚子轻松了不少，快弹出去验收吧', style: 'smug' },
    { text: '货已吐出，按 ⌘⇧J 秒切回去当甩手掌柜 😎', style: 'smug' },
  ],
  pop: [
    { text: '走你！已光速把你传送回战场 ⚡', style: 'tongue' },
    { text: '起飞～看哥这波丝滑切会话！', style: 'smug' },
    { text: '已弹出！满意的话待会再多喂几个大单', style: 'tongue' },
  ],
};

class MicroSfx {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }
  _ctx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  playStart() {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(340, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.18);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.21);
  }
  playComplete() {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(220, t + 0.22);
    o.frequency.exponentialRampToValueAtTime(760, t + 0.31);
    g.gain.setValueAtTime(0.001, t + 0.22);
    g.gain.linearRampToValueAtTime(0.07, t + 0.24);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    o.connect(g).connect(ctx.destination);
    o.start(t + 0.22);
    o.stop(t + 0.38);
  }
  playPop() {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(523.25, t);
    o.frequency.exponentialRampToValueAtTime(1046.5, t + 0.12);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.24);
  }
  playOverloadCharge() {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(760, t + 1.05);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(650, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 1.05);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.12);
    o.connect(f).connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 1.14);
  }
  playOverloadErupt() {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    // 香槟开塞 POP
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(480, t);
    o.frequency.exponentialRampToValueAtTime(72, t + 0.22);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.28);

    // 气球泄压噗噗白噪气浪
    const len = Math.floor(ctx.sampleRate * 0.55);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.22));
    const n = ctx.createBufferSource();
    n.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1400, t);
    f.frequency.exponentialRampToValueAtTime(320, t + 0.52);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.14, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.54);
    n.connect(f).connect(ng).connect(ctx.destination);
    n.start(t);
  }
  playOverloadSuck(idx = 1) {
    const ctx = this._ctx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const base = 260 + Math.min(8, idx) * 48;
    o.type = 'sine';
    o.frequency.setValueAtTime(base * 0.72, t);
    o.frequency.exponentialRampToValueAtTime(base * 1.9, t + 0.12);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.075, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.15);
  }
}

const sfx = new MicroSfx();
const landmarks = new DarioLandmarks();

const app = new PIXI.Application({
  view: canvas,
  resizeTo: window,
  backgroundAlpha: 0,
  antialias: true,
  autoDensity: true,
  resolution: Math.min(window.devicePixelRatio || 1, 2),
});

let queues = { running: [], completed: [] };
let currentSettings = null;
let petScale = 0.92;
let quipsEnabled = true;
let l2dModel = null;
let coreModel = null;
let rawModel = null;
let baseScale = 1.0;

let targetPointerX = 0;
let targetPointerY = 0;
let pointerX = 0;
let pointerY = 0;
let blinkTimer = 2.6;
let blinkPhase = 0;
let elapsedSec = 0;
let hitRectTimer = 0;
let toastTimer = null;
let quipHideTimer = null;
let nextIdleQuipAt = 4.5; // 启动后 4.5 秒先蹦第一句骚话打招呼
let lastQuipText = '';
let zoomPillTimer = null;
let zoomSaveTimer = null;

function showToast(text) {
  if (!text) return;
  miniToast.textContent = text;
  miniToast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => miniToast.classList.remove('show'), 2200);
}

function positionQuipBubble() {
  if (!l2dModel || !landmarks.head.x) return;
  const cx = Math.max(138, Math.min(window.innerWidth - 138, landmarks.head.x));
  // 当前皮肤佩戴 3D 头饰时自动抬高气泡，绝不压住头饰！
  const hatLift = renderer.skinManager.hasHat() ? Math.round(landmarks.bounds.height * 0.19) : 0;
  const topY = Math.max(10, landmarks.bounds.y - 46 - hatLift);
  quipBubble.style.left = `${Math.round(cx)}px`;
  quipBubble.style.top = `${Math.round(topY)}px`;
}

function sayQuip(category, force = false) {
  if (!quipsEnabled && !force) return;
  let list = QUIPS[category];
  if (category === 'idle') {
    const skinQuips = (renderer.skinManager.getActiveSkin()?.quips || []).map((t) => ({
      text: t,
      style: 'smug',
    }));
    list = [...(QUIPS.idle || []), ...skinQuips];
  }
  if (!list || list.length === 0) return;
  let pick = list[Math.floor(Math.random() * list.length)];
  if (list.length > 1 && pick.text === lastQuipText) {
    pick = list[(list.indexOf(pick) + 1) % list.length];
  }
  lastQuipText = pick.text;

  positionQuipBubble();
  quipBubble.textContent = pick.text;
  quipBubble.classList.add('show');
  renderer.triggerQuipTalk(pick.style || 'smug');

  clearTimeout(quipHideTimer);
  quipHideTimer = setTimeout(() => {
    quipBubble.classList.remove('show');
  }, 4200);
}

function showZoomIndicator(scaleVal) {
  zoomPill.textContent = `${Math.round(scaleVal * 100)}%`;
  zoomPill.classList.add('show');
  clearTimeout(zoomPillTimer);
  zoomPillTimer = setTimeout(() => zoomPill.classList.remove('show'), 900);
}

function scheduleSaveScale() {
  if (!isTauri || !currentSettings) return;
  clearTimeout(zoomSaveTimer);
  zoomSaveTimer = setTimeout(() => {
    const next = { ...currentSettings, petScale: Number(petScale.toFixed(2)) };
    currentSettings = next;
    invoke('update_settings', { next }).catch(() => {});
  }, 450);
}

function setNativeCursor(kind) {
  if (isTauri) {
    invoke('set_cursor_style', { kind }).catch(() => {});
  }
}

const renderer = new DarioPetRenderer(
  app,
  async (taskId) => {
    if (isTauri) {
      await invoke('pop_completed_task', { taskId }).catch(() => {});
    }
  },
  setNativeCursor,
  {
    onQuip: (text, style, dur) => sayCustomQuip(text, style, dur),
    onSfx: (kind, idx) => {
      if (kind === 'charge') sfx.playOverloadCharge();
      else if (kind === 'erupt') sfx.playOverloadErupt();
      else if (kind === 'suck') sfx.playOverloadSuck(idx);
    },
  }
);
app.stage.addChild(renderer.container);

function applyModelTransform() {
  if (!l2dModel) return;
  const w = app.renderer.screen.width;
  const h = app.renderer.screen.height;
  const fit = Math.min(
    (w * 0.54) / l2dModel.internalModel.originalWidth,
    (h * 0.78) / l2dModel.internalModel.originalHeight
  );
  baseScale = fit;
  l2dModel.scale.set(baseScale * petScale);
  // 偏左居中放置，右侧留出空间给 Claude Logo 吐出的已完成胶囊队列
  l2dModel.position.set(w * 0.34, h * 0.56);
}

function handleEnvelope(env) {
  if (!env || !env.snapshot) return;
  queues = env.snapshot;
  if (env.kind === 'started' && env.task) {
    renderer.onTaskStart(env.task, landmarks);
    sfx.playStart();
    const triggeredBlowout = renderer.blowout.checkAutoTrigger(queues.running, landmarks);
    if (!triggeredBlowout) {
      if (queues.running.length >= (renderer.watermelonMax || 5)) {
        sayQuip('watermelonMax');
      } else if (Math.random() < 0.65) {
        sayQuip('start');
      }
    }
  } else if (env.kind === 'completed' && env.task) {
    renderer.blowout.checkAutoTrigger(queues.running, landmarks);
    renderer.onTaskComplete(env.task, landmarks);
    sfx.playComplete();
    if (Math.random() < 0.72) {
      sayQuip('complete');
    }
  } else if (env.kind === 'popped' && env.task) {
    renderer.onTaskPop(env.task, landmarks);
    sfx.playPop();
    showToast(`⚡ ${env.focusNote || env.task.title}`);
    if (Math.random() < 0.6) {
      sayQuip('pop');
    }
  } else if (env.kind === 'removed') {
    renderer.blowout.syncRunCount(queues.running.length);
  } else if (env.kind === 'cleared') {
    renderer.clearVisuals();
  }
}

function tick() {
  if (!l2dModel || !coreModel || !rawModel) return;
  const dtSec = Math.min(app.ticker.deltaMS, 50) / 1000;
  elapsedSec += dtSec;

  coreModel.loadParameters();

  const smooth = 1 - Math.pow(1 - 0.16, dtSec * 60);
  pointerX += (targetPointerX - pointerX) * smooth;
  pointerY += (targetPointerY - pointerY) * smooth;
  // 始终全屏注视鼠标（眼球+头部+身体自然联动转向！）
  coreModel.addParameterValueById('ParamAngleX', pointerX * 28);
  coreModel.addParameterValueById('ParamAngleY', pointerY * 22);
  coreModel.addParameterValueById('ParamAngleZ', -pointerX * pointerY * 11);
  coreModel.addParameterValueById('ParamEyeBallX', pointerX * 1.0);
  coreModel.addParameterValueById('ParamEyeBallY', pointerY * 1.0);
  coreModel.addParameterValueById('ParamBodyAngleX', pointerX * 9);
  coreModel.addParameterValueById('ParamBodyAngleY', pointerY * 7);

  coreModel.setParameterValueById('ParamBreath', 0.5 + 0.5 * Math.sin((elapsedSec * Math.PI * 2) / 3.4));

  blinkTimer -= dtSec;
  if (blinkTimer <= 0) {
    blinkPhase += dtSec;
    const dur = 0.16;
    if (blinkPhase >= dur) {
      blinkPhase = 0;
      blinkTimer = 2.4 + Math.random() * 3.0;
    } else {
      const openness = Math.abs(Math.cos((blinkPhase / dur) * Math.PI));
      coreModel.setParameterValueById('ParamEyeLOpen', openness);
      coreModel.setParameterValueById('ParamEyeROpen', openness);
    }
  }

  renderer.applyModelReactions(coreModel, dtSec, queues, landmarks);

  const physics = l2dModel.internalModel.physics;
  if (physics) physics.evaluate(coreModel, dtSec);

  coreModel.update();

  const w = app.renderer.screen.width;
  const h = app.renderer.screen.height;
  const swapBounce = renderer.skinManager.getSwapBounceScale();
  l2dModel.scale.set(baseScale * petScale * swapBounce.sx, baseScale * petScale * swapBounce.sy);
  l2dModel.position.set(
    w * 0.34 + renderer.shakeOffset.x + renderer.blowout.recoilOffset.x,
    h * 0.56 + renderer.shakeOffset.y + renderer.blowout.recoilOffset.y
  );
  l2dModel.updateTransform();

  landmarks.applyDeformationsAndUpdateCoords({
    logoAperture: renderer.logoAperture,
    bellyBulge: renderer.bellyBulge,
    bellyChurn: renderer.bellyChurn,
    time: elapsedSec,
  });

  renderer.render(dtSec, queues, landmarks);

  // 动不动自动蹦出一句符合当前状态的骚话（每 18~36 秒随机一次；炸肛演出期间不打断道歉台词）
  if (!renderer.blowout.active && quipsEnabled && elapsedSec >= nextIdleQuipAt) {
    nextIdleQuipAt = elapsedSec + 18 + Math.random() * 18;
    if (queues.running.length >= (renderer.watermelonMax || 5)) {
      sayQuip('watermelonMax');
    } else if (queues.running.length > 0) {
      sayQuip('running');
    } else {
      sayQuip('idle');
    }
  }

  // 气泡显示期间保持紧贴达里奥头顶
  if (quipBubble.classList.contains('show')) {
    positionQuipBubble();
  }

  // 定期上报可交互命中区给 Rust 原生鼠标穿透守护线程（紧贴达里奥本体 + 脚下迷你控制栏无缝衔接！）
  hitRectTimer += dtSec;
  if (isTauri && hitRectTimer >= 0.16) {
    hitRectTimer = 0;
    const dockPos = positionHoverDock();
    const rects = renderer.getInteractiveHitRects(landmarks);
    if (dockPos) {
      // 覆盖从达里奥脚底到迷你控制栏的连续区域，鼠标下移点按钮绝不断触！
      const w = dockPos.dockW + 16;
      rects.push({
        x: Math.max(0, dockPos.cx - w / 2),
        y: Math.max(0, dockPos.topY - 12),
        w,
        h: 52,
      });
    }
    // 引导卡展示时也纳入命中区，确保「马上演示试一次 / 知道了」可点击！
    if (guideCard.classList.contains('show')) {
      const r = guideCard.getBoundingClientRect();
      rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
    invoke('update_hit_rects', { rects }).catch(() => {});
  }
}

async function init() {
  l2dModel = await Live2DModel.from('/model/刚的门.model3.json', {
    autoInteract: false,
    autoUpdate: false,
  });
  l2dModel.anchor.set(0.5, 0.5);
  app.stage.addChildAt(l2dModel, 0);

  coreModel = l2dModel.internalModel.coreModel;
  rawModel = coreModel._model;
  coreModel.saveParameters();
  landmarks.attach(l2dModel, rawModel);
  renderer.attachModel(l2dModel);
  applyModelTransform();
  app.ticker.add(tick);
  syncSkinButtonUI();

  if (!isTauri) {
    // 浏览器预览测试钩子（方便验证 Live2D 皮肤穿脱与 5/5 西瓜肚吐出效果）
    window.__darioPreview = {
      setSkin: (id) => {
        renderer.setSkin(id, false);
        syncSkinButtonUI();
      },
      setQueues: (nextQueues) => {
        queues = nextQueues;
      },
      triggerComplete: (task) => {
        renderer.onTaskComplete(task, landmarks);
      },
      setBellyBulge: (v) => {
        renderer.bellyBulge = v;
      },
      setLogoAperture: (v) => {
        renderer.logoAperture = v;
      },
      triggerOverload: () => {
        renderer.blowout.cooldown = 0;
        return renderer.triggerOverloadBlowout(queues.running, landmarks);
      },
      isReady: () => Boolean(l2dModel && renderer.skinManager.skinTextures.has('christmas') && renderer.skinManager.hatTextures.has('christmas')),
    };
  }

  if (isTauri) {
    const [initState, initSettings, initSkins] = await Promise.all([
      invoke('get_state').catch(() => ({ running: [], completed: [] })),
      invoke('get_settings').catch(() => null),
      invoke('list_skins').catch(() => null),
    ]);
    queues = initState;
    if (Array.isArray(initSkins) && initSkins.length > 0) {
      renderer.setSkinCatalog(initSkins);
    }
    if (initSettings) {
      currentSettings = initSettings;
      petScale = initSettings.petScale ?? 0.92;
      sfx.enabled = initSettings.sfxEnabled ?? true;
      quipsEnabled = initSettings.quipsEnabled ?? true;
      const skinId = initSettings.activeSkin || (initSettings.christmasDress === false ? 'default' : 'christmas');
      renderer.setSkin(skinId, false);
      renderer.setOverloadConfig({
        watermelonMax: initSettings.watermelonMax ?? 5,
        enabled: initSettings.overloadBlowout ?? true,
        threshold: initSettings.overloadThreshold ?? 6,
        cooldownSec: initSettings.overloadCooldownSec ?? 14,
        bandaidEnabled: initSettings.bandaidEnabled ?? true,
      });
      syncSkinButtonUI();
      renderer.setHotkeyLabel(prettyHotkey(initSettings.hotkey));
      applyModelTransform();
    }

    // 首次启动展示 3 秒轻引导卡片，帮用户一眼理解「按快捷键弹出直达会话」核心玩法
    try {
      if (!localStorage.getItem('dario_pet_onboarded_v1')) {
        setTimeout(() => showGuideCard(), 800);
      }
    } catch {}

    await listen('pet-queue-event', (ev) => handleEnvelope(ev.payload));
    await listen('pet-show-guide', () => showGuideCard());
    await listen('pet-run-tour', () => runInteractiveTutorial());
    await listen('pet-hover-changed', (ev) => {
      const hovered = !!ev.payload;
      clearTimeout(hoverHideTimer);
      if (hovered) {
        positionHoverDock();
        document.body.classList.add('pet-hovered');
      } else {
        hoverHideTimer = setTimeout(() => {
          document.body.classList.remove('pet-hovered');
        }, 220);
      }
    });
    await listen('pet-trigger-quip', (ev) => {
      const cat = typeof ev.payload === 'string' ? ev.payload : 'idle';
      sayQuip(cat, true);
    });
    await listen('pet-cursor-gaze', (ev) => {
      const g = ev.payload;
      if (g && typeof g.x === 'number' && typeof g.y === 'number') {
        targetPointerX = Math.max(-1, Math.min(1, g.x));
        targetPointerY = Math.max(-1, Math.min(1, g.y));
      }
    });
    await listen('pet-skins-changed', async () => {
      const fresh = await invoke('list_skins').catch(() => null);
      if (Array.isArray(fresh) && fresh.length > 0) {
        renderer.setSkinCatalog(fresh);
        syncSkinButtonUI();
      }
    });
    await listen('pet-settings-changed', (ev) => {
      const s = ev.payload;
      if (s) {
        currentSettings = s;
        petScale = s.petScale ?? petScale;
        sfx.enabled = s.sfxEnabled ?? sfx.enabled;
        quipsEnabled = s.quipsEnabled ?? quipsEnabled;
        const targetSkin = s.activeSkin || (typeof s.christmasDress === 'boolean' ? (s.christmasDress ? 'christmas' : 'default') : null);
        if (targetSkin) {
          renderer.setSkin(targetSkin, true);
          syncSkinButtonUI();
        }
        renderer.setOverloadConfig({
          watermelonMax: s.watermelonMax,
          enabled: s.overloadBlowout,
          threshold: s.overloadThreshold,
          cooldownSec: s.overloadCooldownSec,
          bandaidEnabled: s.bandaidEnabled,
        });
        renderer.setHotkeyLabel(prettyHotkey(s.hotkey));
        if (!quipsEnabled) quipBubble.classList.remove('show');
        applyModelTransform();
      }
    });
  }
}

// 浏览器预览兜底视线追踪（Tauri 桌宠模式下由 Rust CoreGraphics 全局 30Hz 跨屏追踪，避免双源抖动）
canvas.addEventListener('pointermove', (e) => {
  if (isTauri) return;
  targetPointerX = (e.clientX / window.innerWidth) * 2 - 1;
  targetPointerY = -(e.clientY / window.innerHeight) * 2 + 1;
});

canvas.addEventListener('pointerdown', (e) => {
  if (!isTauri) return;
  if (e.button === 2) {
    invoke('open_dashboard').catch(() => {});
    return;
  }
  if (e.button !== 0) return;
  // 若点击在已完成胶囊上，让 PixiJS 胶囊点击事件接管，不触发拖拽
  for (const entry of renderer.dockSprites.values()) {
    const sp = entry.sprite;
    if (
      sp.visible &&
      Math.abs(e.clientX - sp.x) <= sp.width * 0.52 &&
      Math.abs(e.clientY - sp.y) <= sp.height * 0.55
    ) {
      return;
    }
  }
  getCurrentWindow().startDragging().catch(() => {});
});

// 滚轮实时缩放达里奥（0.50x ~ 1.45x）并自动保存偏好
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const delta = e.deltaY;
    if (Math.abs(delta) < 0.5) return;
    const step = delta < 0 ? 1.06 : 0.94;
    petScale = Math.max(0.5, Math.min(1.45, petScale * step));
    applyModelTransform();
    showZoomIndicator(petScale);
    scheduleSaveScale();
  },
  { passive: false }
);

canvas.addEventListener('dblclick', () => {
  if (isTauri) invoke('open_dashboard').catch(() => {});
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (isTauri) invoke('open_dashboard').catch(() => {});
});

window.addEventListener('resize', () => requestAnimationFrame(applyModelTransform));

// 鼠标悬停在桌宠窗口内时柔和淡入底部迷你控制栏，移出自动隐藏
document.addEventListener('pointerenter', () => {
  positionHoverDock();
  document.body.classList.add('pet-hovered');
});
document.addEventListener('pointerleave', () => document.body.classList.remove('pet-hovered'));

// 悬停任何按钮时通过 macOS 原生 NSCursor 立即切换为标准超链接小手（解决 NonactivatingPanel 不刷 CSS cursor 问题！）
document.querySelectorAll('.dock-btn, .guide-btn').forEach((btn) => {
  btn.addEventListener('pointerenter', () => setNativeCursor('pointer'));
  btn.addEventListener('pointerleave', () => setNativeCursor('default'));
});

document.getElementById('guide-close')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setNativeCursor('default');
  hideGuideCard();
});
document.getElementById('guide-try')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setNativeCursor('default');
  runInteractiveTutorial();
});

document.getElementById('dock-hooks')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (isTauri) invoke('open_dashboard').catch(() => {});
});
document.getElementById('dock-pop')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (isTauri) invoke('pop_completed_task', { taskId: null }).catch(() => {});
});
document.getElementById('dock-quip')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const cat = queues.running.length >= 5 ? 'watermelonMax' : queues.running.length > 0 ? 'running' : 'idle';
  sayQuip(cat, true);
});
function syncSkinButtonUI() {
  const btn = document.getElementById('dock-xmas');
  if (!btn) return;
  const active = renderer.skinManager.getActiveSkin();
  const isCustomOrFestive = active && active.id !== 'default';
  btn.classList.toggle('xmas-on', isCustomOrFestive);
  const count = renderer.skinManager.getAllSkins().length;
  btn.textContent = count > 2 ? '👗 换肤' : isCustomOrFestive ? '🎄 脱圣诞裙' : '🎄 穿圣诞裙';
  btn.title = `当前皮肤：${active?.name || '原版'}（点击切换下一个皮肤插件）`;
}

document.getElementById('dock-xmas')?.addEventListener('click', async (e) => {
  e.stopPropagation();
  const nextId = renderer.skinManager.getNextSkinId();
  renderer.setSkin(nextId, true);
  syncSkinButtonUI();
  const skin = renderer.skinManager.getActiveSkin();
  if (nextId === 'default') {
    sayCustomQuip('已脱下皮肤恢复原版达里奥，随时可以再换装～', 'smug', 2800);
  } else {
    sayCustomQuip(`已换上「${skin?.name || nextId}」皮肤，继续替你吃任务 ✨`, 'tongue', 3400);
  }
  if (isTauri) {
    const saved = await invoke('set_active_skin', { skinId: nextId }).catch(() => null);
    if (saved) currentSettings = saved;
  }
});
document.getElementById('dock-feed')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!isTauri) return;
  const ags = ['antigravity', 'claude-code', 'cursor', 'codex', 'windsurf'];
  const ag = ags[Math.floor(Math.random() * ags.length)];
  invoke('simulate_hook_event', { agent: ag, event: 'start', title: '手喂测试任务', sessionId: null }).catch(() => {});
});
document.getElementById('dock-finish')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!isTauri) return;
  const first = queues.running[0];
  if (!first) {
    sayQuip('idle', true);
    return;
  }
  invoke('simulate_hook_event', {
    agent: first.agent,
    event: 'end',
    title: first.title,
    sessionId: first.sessionId,
  }).catch(() => {});
});
document.getElementById('dock-quit')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (isTauri) invoke('quit_app').catch(() => {});
});

init();
