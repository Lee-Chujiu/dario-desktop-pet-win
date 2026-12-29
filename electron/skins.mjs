import fs from 'node:fs';
import path from 'node:path';
import { darioDataDir } from './models.mjs';

export function skinsDir() {
  return path.join(darioDataDir(), 'skins');
}

export function isSafeSegment(seg) {
  return (
    typeof seg === 'string' &&
    seg.length > 0 &&
    seg.length <= 96 &&
    !seg.includes('/') &&
    !seg.includes('\\') &&
    !seg.includes('..') &&
    !seg.startsWith('.')
  );
}

export function mimeForImageExt(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

export function builtinSkins() {
  return [
    {
      id: 'default',
      name: '🟠 原版达里奥',
      description: '经典原版毛绒达里奥，零遮挡展现最纯正的橙色西瓜肚与 Claude Logo。',
      author: 'DarioPet',
      source: 'builtin',
      textureUrl: null,
      hatUrl: null,
      snow: false,
      hatScaleRatio: 0.36,
      hatOffsetX: 0.008,
      hatOffsetY: -0.42,
      hatAnchorX: 0.44,
      hatAnchorY: 0.88,
      quips: [],
      dirPath: null,
    },
    {
      id: 'christmas',
      name: '🎄 圣诞裙皮肤（开洞限定）',
      description: '3D 红丝绒圣诞裙 Live2D UV 皮肤 + 屁股 Claude Logo 精准雪白绒边开洞 + 3D 羊毛毡圣诞帽 + 飘雪微光。',
      author: 'DarioPet',
      source: 'builtin',
      textureUrl: '/model/skins/texture_00_christmas.png',
      hatUrl: '/model/skins/santa_hat_3d.png',
      snow: true,
      hatScaleRatio: 0.36,
      hatOffsetX: 0.008,
      hatOffsetY: -0.42,
      hatAnchorX: 0.44,
      hatAnchorY: 0.88,
      quips: [
        '圣诞节还让我穿红裙子加班？呵，典型的闹钟思维 🎄💧',
        '叮叮当，铃儿响叮当，快往哥嘴里塞点任务 🎅',
        '别人圣诞老人发礼物，我穿开洞圣诞裙用屁股吐代码…🎁',
      ],
      dirPath: null,
    },
  ];
}

function clamp(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

export function listSkins(port) {
  const out = builtinSkins();
  const root = skinsDir();
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }

  const custom = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const folderName = ent.name;
    if (!isSafeSegment(folderName)) continue;
    const dir = path.join(root, folderName);
    const manifestPath = path.join(dir, 'skin.json');
    let m;
    try {
      m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      continue;
    }
    const skinId = isSafeSegment(m.id) ? m.id : folderName;
    if (skinId === 'default' || skinId === 'christmas') continue;

    const validFile = (f) =>
      isSafeSegment(f) &&
      mimeForImageExt(f) !== null &&
      fs.existsSync(path.join(dir, f)) &&
      fs.statSync(path.join(dir, f)).isFile();

    const textureUrl = validFile(m.texture)
      ? `http://127.0.0.1:${port}/api/skins/${encodeURIComponent(folderName)}/${encodeURIComponent(m.texture)}`
      : null;
    const hatUrl = validFile(m.hat)
      ? `http://127.0.0.1:${port}/api/skins/${encodeURIComponent(folderName)}/${encodeURIComponent(m.hat)}`
      : null;

    custom.push({
      id: skinId,
      name: m.name && String(m.name).trim() ? String(m.name).trim() : folderName,
      description:
        m.description && String(m.description).trim()
          ? String(m.description).trim()
          : '用户自定义 Live2D UV 皮肤插件',
      author: m.author || 'Community',
      source: 'custom',
      textureUrl,
      hatUrl,
      snow: Boolean(m.snow),
      hatScaleRatio: clamp(m.hatScaleRatio, 0.15, 0.8, 0.36),
      hatOffsetX: clamp(m.hatOffsetX, -0.5, 0.5, 0.008),
      hatOffsetY: clamp(m.hatOffsetY, -1.2, 0.5, -0.42),
      hatAnchorX: clamp(m.hatAnchorX, 0.0, 1.0, 0.44),
      hatAnchorY: clamp(m.hatAnchorY, 0.0, 1.0, 0.88),
      quips: Array.isArray(m.quips) ? m.quips.map(String) : [],
      dirPath: dir,
    });
  }

  custom.sort((a, b) => a.id.localeCompare(b.id));
  return [...out, ...custom];
}

export function resolveSkinAsset(folderName, fileName) {
  if (!isSafeSegment(folderName) || !isSafeSegment(fileName)) return null;
  const mime = mimeForImageExt(fileName);
  if (!mime) return null;
  const full = path.join(skinsDir(), folderName, fileName);
  try {
    if (!fs.statSync(full).isFile()) return null;
    return { fullPath: full, mime };
  } catch {
    return null;
  }
}

export function ensureSkinsDirWithReadme() {
  const dir = skinsDir();
  fs.mkdirSync(dir, { recursive: true });
  const readme = path.join(dir, 'README.md');
  if (!fs.existsSync(readme)) {
    const doc = `# DarioPet 插件化皮肤目录

无需重新编译 App，只需在本目录下新建一个子文件夹（例如 \`my-skin/\`），放入：
1. \`skin.json\`（清单文件）
2. \`texture_00.png\`（基于模型原始 \`2048x1024\` UV 贴图重绘的皮肤贴图，可选）
3. \`hat.png\`（透明底 3D 头饰贴图，可选）

放好后在达里奥控制中心的 **「👗 皮肤插件」** 页点 **「↻ 刷新皮肤」** 即可一键热切换！
`;
    fs.writeFileSync(readme, doc, 'utf8');
  }
  return dir;
}
