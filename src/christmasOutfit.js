import * as PIXI from 'pixi.js';

/**
 * 🎭 达里奥 Live2D 可穿脱皮肤系统（真实 UV 贴图热切换 + 3D 毛绒头饰）
 *
 * 与「2D 贴片覆盖」不同，本模块直接热替换 Live2D Cubism 4 的底层网格纹理 (`l2dModel.textures[0]`)：
 * - 皮肤材质与模型网格 100% 物理绑定，随呼吸、摇头、西瓜肚 0→5 鼓凸、屁股 Claude Logo 12 瓣张开实时形变
 * - 零重载、零闪烁切换皮肤，随时「一键穿上 / 一键脱下」
 * - 扩展新皮肤只需在 `public/model/skins/` 放入新 UV 贴图并登记到 `SKINS` 即可
 */

export const SKINS = {
  default: {
    id: 'default',
    name: '原版达里奥',
    textureUrl: null, // 使用模型原始 texture_00.png
    hatUrl: null,
    snow: false,
  },
  christmas: {
    id: 'christmas',
    name: '🎄 圣诞裙皮肤',
    textureUrl: '/model/skins/texture_00_christmas.png',
    hatUrl: '/model/skins/santa_hat_3d.png',
    snow: true,
  },
};

export class DarioSkinManager {
  constructor(parentContainer) {
    this.l2dModel = null;
    this.defaultTexture = null;
    this.activeSkinId = 'christmas';
    this.skinTextures = new Map(); // skinId -> PIXI.Texture
    this.hatTextures = new Map(); // skinId -> PIXI.Texture
    this.loadingPromises = new Map();

    this.time = 0;
    this.hatSway = 0;
    this.hatSwayVel = 0;
    this.lastHeadX = null;
    this.swapPopTimer = 0; // 换装瞬间微弹反馈

    // 1. 圣诞帽与头发接触投影层（压在头发上方、帽子下方，让帽子像真正「戴在头上」而非飘在空中）
    this.hatLayer = new PIXI.Container();
    this.hatLayer.zIndex = 22;
    this.hatLayer.visible = false;
    parentContainer.addChild(this.hatLayer);

    this.hatShadowSprite = new PIXI.Sprite(this._createContactShadowTexture());
    this.hatShadowSprite.anchor.set(0.5, 0.5);
    this.hatLayer.addChild(this.hatShadowSprite);

    this.hatSprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    // 锚定在雪白毛绒帽檐下弧正中，精准扣在达里奥棕色卷毛顶部（完全不遮挡眼镜与眉眼！）
    this.hatSprite.anchor.set(0.44, 0.88);
    this.hatLayer.addChild(this.hatSprite);

    // 2. 节日微雪粒子层（仅圣诞皮肤启用）
    this.snowGfx = new PIXI.Graphics();
    this.snowGfx.zIndex = 29;
    this.snowGfx.visible = false;
    parentContainer.addChild(this.snowGfx);

    this.snowflakes = Array.from({ length: 16 }, (_, i) => ({
      rx: Math.random(),
      ry: Math.random(),
      r: 1.3 + (i % 4) * 0.65,
      vy: 0.13 + Math.random() * 0.16,
      phase: Math.random() * Math.PI * 2,
      sway: 6 + Math.random() * 9,
      alpha: 0.32 + Math.random() * 0.45,
    }));
  }

  get enabled() {
    return this.activeSkinId === 'christmas';
  }

  /** 绑定 Live2D 模型实例并预加载皮肤纹理 */
  attachModel(l2dModel) {
    this.l2dModel = l2dModel;
    if (l2dModel && Array.isArray(l2dModel.textures) && l2dModel.textures.length > 0) {
      this.defaultTexture = l2dModel.textures[0];
      this.skinTextures.set('default', this.defaultTexture);
    }
    // 后台预加载圣诞裙 3D 皮肤贴图与 3D 羊毛毡圣诞帽，实现秒级穿脱零卡顿
    this.preloadSkin('christmas').then(() => {
      this._applyActiveSkinNow(false);
    });
    this._applyActiveSkinNow(false);
  }

  async preloadSkin(skinId) {
    const skin = SKINS[skinId];
    if (!skin) return;
    if (this.loadingPromises.has(skinId)) return this.loadingPromises.get(skinId);

    const job = (async () => {
      const tasks = [];
      if (skin.textureUrl && !this.skinTextures.has(skinId)) {
        tasks.push(
          PIXI.Texture.fromURL(skin.textureUrl)
            .then((tex) => {
              this.skinTextures.set(skinId, tex);
            })
            .catch((err) => {
              console.warn(`[DarioSkin] 皮肤贴图加载失败 (${skinId}):`, err);
            })
        );
      }
      if (skin.hatUrl && !this.hatTextures.has(skinId)) {
        tasks.push(
          PIXI.Texture.fromURL(skin.hatUrl)
            .then((tex) => {
              this.hatTextures.set(skinId, tex);
            })
            .catch((err) => {
              console.warn(`[DarioSkin] 头饰贴图加载失败 (${skinId}):`, err);
            })
        );
      }
      await Promise.all(tasks);
    })();

    this.loadingPromises.set(skinId, job);
    return job;
  }

  /** 切换皮肤（'default' | 'christmas'），带实时热替换与换装微弹效果 */
  setSkin(skinId, withBounce = true) {
    const targetId = SKINS[skinId] ? skinId : 'default';
    const changed = this.activeSkinId !== targetId;
    this.activeSkinId = targetId;
    if (changed && withBounce) {
      this.swapPopTimer = 0.34;
    }

    const skin = SKINS[targetId];
    const needLoad =
      (skin.textureUrl && !this.skinTextures.has(targetId)) ||
      (skin.hatUrl && !this.hatTextures.has(targetId));

    if (needLoad) {
      this.preloadSkin(targetId).then(() => {
        if (this.activeSkinId === targetId) {
          this._applyActiveSkinNow(changed && withBounce);
        }
      });
    }
    this._applyActiveSkinNow(false);
  }

  /** 兼容布尔开关（true → 穿上圣诞裙皮肤，false → 脱下恢复原版皮肤） */
  setEnabled(on, withBounce = true) {
    this.setSkin(on ? 'christmas' : 'default', withBounce);
  }

  _applyActiveSkinNow(triggerBounce) {
    const skin = SKINS[this.activeSkinId] || SKINS.default;

    // 1. 热替换 Live2D 主 UV 纹理（Live2DModel._render 每帧自动绑定 l2dModel.textures[0]）
    if (this.l2dModel && Array.isArray(this.l2dModel.textures) && this.l2dModel.textures.length > 0) {
      const targetTex =
        skin.id === 'default'
          ? this.defaultTexture
          : this.skinTextures.get(skin.id) || this.defaultTexture;
      if (targetTex && targetTex.valid && this.l2dModel.textures[0] !== targetTex) {
        this.l2dModel.textures[0] = targetTex;
      }
    }

    // 2. 更新 3D 毛绒头饰显示状态
    const hatTex = skin.hatUrl ? this.hatTextures.get(skin.id) : null;
    if (hatTex && hatTex.valid) {
      this.hatSprite.texture = hatTex;
      this.hatLayer.visible = true;
    } else {
      this.hatLayer.visible = false;
    }

    // 3. 更新微雪氛围层
    this.snowGfx.visible = !!skin.snow;
    if (!skin.snow) {
      this.snowGfx.clear();
    }

    if (triggerBounce) {
      this.swapPopTimer = 0.34;
    }
  }

  /** 柔和深棕绒毛接触投影：垫在圣诞帽帽檐下方与卷毛交界处，消除「贴图浮空感」 */
  _createContactShadowTexture() {
    const W = 220;
    const H = 80;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const cx = W * 0.5;
    const cy = H * 0.5;
    const g = ctx.createRadialGradient(cx, cy, 14, cx, cy, W * 0.48);
    g.addColorStop(0, 'rgba(38, 16, 8, 0.52)');
    g.addColorStop(0.55, 'rgba(46, 20, 10, 0.28)');
    g.addColorStop(1, 'rgba(46, 20, 10, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, W * 0.48, H * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    return PIXI.Texture.from(c, { resolution: 2 });
  }

  /** 返回换装瞬间的柔和弹性缩放系数（供主循环叠加在 Live2D 上） */
  getSwapBounceScale() {
    if (this.swapPopTimer <= 0) return { sx: 1, sy: 1 };
    const u = 1 - this.swapPopTimer / 0.34;
    const wave = Math.sin(u * Math.PI * 2.2) * Math.exp(-u * 4.2) * 0.06;
    return { sx: 1 + wave, sy: 1 - wave * 0.85 };
  }

  update(dt, landmarks, { bellyJiggle = 0, headAngleX = 0, headAngleY = 0 } = {}) {
    this.time += dt;
    if (this.swapPopTimer > 0) {
      this.swapPopTimer = Math.max(0, this.swapPopTimer - dt);
    }

    const skin = SKINS[this.activeSkinId] || SKINS.default;
    if (!landmarks || !landmarks.bounds.width) return;

    // 确保异步加载完毕的贴图在就绪后第一时间生效
    if (this.l2dModel && skin.id !== 'default') {
      const targetTex = this.skinTextures.get(skin.id);
      if (targetTex && targetTex.valid && this.l2dModel.textures[0] !== targetTex) {
        this.l2dModel.textures[0] = targetTex;
      }
      const hatTex = this.hatTextures.get(skin.id);
      if (hatTex && hatTex.valid && !this.hatLayer.visible) {
        this.hatSprite.texture = hatTex;
        this.hatLayer.visible = true;
      }
    }

    const b = landmarks.bounds;
    const head = landmarks.head;

    // 1. 🎅 3D 羊毛毡圣诞帽：紧扣达里奥卷毛头顶 + 接触投影 + 视线/惯性联动
    if (this.hatLayer.visible) {
      if (this.lastHeadX !== null) {
        const vx = (head.x - this.lastHeadX) / Math.max(0.008, dt);
        this.hatSwayVel += Math.max(-2.4, Math.min(2.4, -vx * 0.0016));
      }
      this.lastHeadX = head.x;
      this.hatSwayVel += (-19 * this.hatSway - 5.2 * this.hatSwayVel) * dt;
      this.hatSway += this.hatSwayVel * dt;

      // 圣诞帽宽度约占达里奥身宽的 0.36，恰如其分紧扣棕色卷毛头顶，完整露出眼镜与眉眼！
      const hatTex = this.hatSprite.texture;
      const desiredHatW = b.width * 0.36;
      const baseHatScale = hatTex.width > 1 ? desiredHatW / hatTex.width : 0.22;
      const bounce = this.getSwapBounceScale();

      // landmarks.head 已经直接追踪 Live2D 实时头部网格顶点，紧贴卷毛上缘（-0.42*r）在低头/抬头/憋劲时都牢牢戴稳
      const hatX = head.x + b.width * 0.008 + headAngleX * 0.14;
      const hatY = head.y - head.radius * 0.42;
      const hatRot =
        -0.05 +
        headAngleX * 0.0085 +
        this.hatSway * 0.11 +
        Math.sin(this.time * 2.0) * 0.013;

      this.hatSprite.position.set(hatX, hatY);
      this.hatSprite.scale.set(
        baseHatScale * (1 + bellyJiggle * 0.032) * bounce.sx,
        baseHatScale * (1 - bellyJiggle * 0.025) * bounce.sy
      );
      this.hatSprite.rotation = hatRot;

      // 头发接触阴影紧贴帽檐下缘与卷毛交界处
      this.hatShadowSprite.position.set(hatX - b.width * 0.005, hatY + b.width * 0.004);
      this.hatShadowSprite.width = desiredHatW * 0.78;
      this.hatShadowSprite.height = desiredHatW * 0.14;
      this.hatShadowSprite.rotation = hatRot;
    }

    // 2. ❄️ 轻柔圣诞雪花微粒
    if (skin.snow) {
      this.snowGfx.clear();
      const padX = b.width * 0.32;
      const padY = b.height * 0.24;
      const minX = b.x - padX;
      const spanW = b.width + padX * 2;
      const minY = b.y - padY;
      const spanH = b.height + padY * 1.35;

      for (const sf of this.snowflakes) {
        sf.ry += sf.vy * dt;
        if (sf.ry > 1.05) {
          sf.ry = -0.05;
          sf.rx = Math.random();
        }
        const x = minX + sf.rx * spanW + Math.sin(this.time * 1.35 + sf.phase) * sf.sway;
        const y = minY + sf.ry * spanH;
        const fade = Math.sin(Math.max(0, Math.min(1, sf.ry)) * Math.PI);
        const a = sf.alpha * fade;
        if (a <= 0.02) continue;

        this.snowGfx.beginFill(0xffffff, a);
        this.snowGfx.drawCircle(x, y, sf.r);
        this.snowGfx.endFill();

        if (sf.r > 2.2) {
          this.snowGfx.lineStyle(0.85, 0xfff7ed, a * 0.65);
          this.snowGfx.moveTo(x - sf.r * 1.6, y);
          this.snowGfx.lineTo(x + sf.r * 1.6, y);
          this.snowGfx.moveTo(x, y - sf.r * 1.6);
          this.snowGfx.lineTo(x, y + sf.r * 1.6);
          this.snowGfx.lineStyle(0);
        }
      }
    }
  }
}

export const ChristmasOutfitOverlay = DarioSkinManager;
