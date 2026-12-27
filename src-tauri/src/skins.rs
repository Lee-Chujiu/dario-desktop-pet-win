use crate::models::dario_data_dir;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// 单个皮肤插件的完整描述（内置皮肤 + `~/.dario-pet/skins/<id>/skin.json` 自定义插件统一结构）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinDescriptor {
    pub id: String,
    pub name: String,
    pub description: String,
    pub author: String,
    /// `"builtin"` | `"custom"`
    pub source: String,
    /// Live2D 主 UV 贴图 URL（`None` 表示恢复原模型 `texture_00.png`）
    pub texture_url: Option<String>,
    /// 可选 3D 头饰贴图 URL（叠加在头顶，随头部运动与炸肛气浪弹跳）
    pub hat_url: Option<String>,
    /// 是否附带飘雪粒子氛围
    pub snow: bool,
    pub hat_scale_ratio: f64,
    pub hat_offset_x: f64,
    pub hat_offset_y: f64,
    pub hat_anchor_x: f64,
    pub hat_anchor_y: f64,
    /// 皮肤专属随机骚话（可选）
    pub quips: Vec<String>,
    /// 自定义皮肤所在本地目录（方便在 Finder 中打开编辑）
    pub dir_path: Option<String>,
}

/// 放置在 `~/.dario-pet/skins/<skin-id>/skin.json` 的外部皮肤插件清单
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinPluginManifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_author")]
    pub author: String,
    /// 同目录下的 UV 纹理文件名（例如 `"texture_00.png"`，分辨率 2048×1024 RGBA）
    #[serde(default)]
    pub texture: Option<String>,
    /// 同目录下的可选 3D 头饰 PNG 文件名（例如 `"hat.png"`）
    #[serde(default)]
    pub hat: Option<String>,
    #[serde(default)]
    pub snow: bool,
    #[serde(default = "default_hat_scale_ratio")]
    pub hat_scale_ratio: f64,
    #[serde(default = "default_hat_offset_x")]
    pub hat_offset_x: f64,
    #[serde(default = "default_hat_offset_y")]
    pub hat_offset_y: f64,
    #[serde(default = "default_hat_anchor_x")]
    pub hat_anchor_x: f64,
    #[serde(default = "default_hat_anchor_y")]
    pub hat_anchor_y: f64,
    #[serde(default)]
    pub quips: Vec<String>,
}

fn default_author() -> String {
    "Community".to_string()
}
fn default_hat_scale_ratio() -> f64 {
    0.36
}
fn default_hat_offset_x() -> f64 {
    0.008
}
fn default_hat_offset_y() -> f64 {
    -0.42
}
fn default_hat_anchor_x() -> f64 {
    0.44
}
fn default_hat_anchor_y() -> f64 {
    0.88
}

pub fn skins_dir() -> PathBuf {
    dario_data_dir().join("skins")
}

/// 校验单个路径段，杜绝目录穿越（`..`、`/`、`\` 等）
pub fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg.len() <= 96
        && !seg.contains('/')
        && !seg.contains('\\')
        && !seg.contains("..")
        && !seg.starts_with('.')
}

pub fn mime_for_image_ext(file_name: &str) -> Option<&'static str> {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        Some("image/png")
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        Some("image/jpeg")
    } else if lower.ends_with(".webp") {
        Some("image/webp")
    } else {
        None
    }
}

/// 内置皮肤列表（原版 + 圣诞裙限定皮肤）
pub fn builtin_skins() -> Vec<SkinDescriptor> {
    vec![
        SkinDescriptor {
            id: "default".into(),
            name: "🟠 原版达里奥".into(),
            description: "经典原版毛绒达里奥，零遮挡展现最纯正的橙色西瓜肚与 Claude Logo。".into(),
            author: "DarioPet".into(),
            source: "builtin".into(),
            texture_url: None,
            hat_url: None,
            snow: false,
            hat_scale_ratio: 0.36,
            hat_offset_x: 0.008,
            hat_offset_y: -0.42,
            hat_anchor_x: 0.44,
            hat_anchor_y: 0.88,
            quips: vec![],
            dir_path: None,
        },
        SkinDescriptor {
            id: "christmas".into(),
            name: "🎄 圣诞裙皮肤（开洞限定）".into(),
            description: "3D 红丝绒圣诞裙 Live2D UV 皮肤 + 屁股 Claude Logo 精准雪白绒边开洞 + 3D 羊毛毡圣诞帽 + 飘雪微光。".into(),
            author: "DarioPet".into(),
            source: "builtin".into(),
            texture_url: Some("/model/skins/texture_00_christmas.png".into()),
            hat_url: Some("/model/skins/santa_hat_3d.png".into()),
            snow: true,
            hat_scale_ratio: 0.36,
            hat_offset_x: 0.008,
            hat_offset_y: -0.42,
            hat_anchor_x: 0.44,
            hat_anchor_y: 0.88,
            quips: vec![
                "圣诞节还让我穿红裙子加班？呵，典型的闹钟思维 🎄💧".into(),
                "叮叮当，铃儿响叮当，快往哥嘴里塞点任务 🎅".into(),
                "别人圣诞老人发礼物，我穿开洞圣诞裙用屁股吐代码…🎁".into(),
            ],
            dir_path: None,
        },
    ]
}

/// 扫描内置皮肤 + `~/.dario-pet/skins/<dir>/skin.json` 自定义皮肤插件
pub fn list_skins_in(custom_root: &Path, port: u16) -> Vec<SkinDescriptor> {
    let mut out = builtin_skins();
    let Ok(entries) = fs::read_dir(custom_root) else {
        return out;
    };

    let mut custom = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(folder_name) = dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_safe_segment(folder_name) {
            continue;
        }
        let manifest_path = dir.join("skin.json");
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(m) = serde_json::from_str::<SkinPluginManifest>(&raw) else {
            continue;
        };
        let skin_id = if is_safe_segment(&m.id) {
            m.id.clone()
        } else {
            folder_name.to_string()
        };
        // 不允许覆盖内置 default/christmas ID
        if skin_id == "default" || skin_id == "christmas" {
            continue;
        }

        let texture_url = m
            .texture
            .as_deref()
            .filter(|f| is_safe_segment(f) && mime_for_image_ext(f).is_some() && dir.join(f).is_file())
            .map(|f| format!("http://127.0.0.1:{}/api/skins/{}/{}", port, folder_name, f));

        let hat_url = m
            .hat
            .as_deref()
            .filter(|f| is_safe_segment(f) && mime_for_image_ext(f).is_some() && dir.join(f).is_file())
            .map(|f| format!("http://127.0.0.1:{}/api/skins/{}/{}", port, folder_name, f));

        custom.push(SkinDescriptor {
            id: skin_id,
            name: if m.name.trim().is_empty() {
                folder_name.to_string()
            } else {
                m.name
            },
            description: if m.description.trim().is_empty() {
                "用户自定义 Live2D UV 皮肤插件".into()
            } else {
                m.description
            },
            author: m.author,
            source: "custom".into(),
            texture_url,
            hat_url,
            snow: m.snow,
            hat_scale_ratio: m.hat_scale_ratio.clamp(0.15, 0.8),
            hat_offset_x: m.hat_offset_x.clamp(-0.5, 0.5),
            hat_offset_y: m.hat_offset_y.clamp(-1.2, 0.5),
            hat_anchor_x: m.hat_anchor_x.clamp(0.0, 1.0),
            hat_anchor_y: m.hat_anchor_y.clamp(0.0, 1.0),
            quips: m.quips,
            dir_path: Some(dir.to_string_lossy().to_string()),
        });
    }
    custom.sort_by(|a, b| a.id.cmp(&b.id));
    out.extend(custom);
    out
}

pub fn list_skins(port: u16) -> Vec<SkinDescriptor> {
    list_skins_in(&skins_dir(), port)
}

/// 解析自定义皮肤插件的图片资源路径（仅允许 `~/.dario-pet/skins/<folder>/<image>`）
pub fn resolve_skin_asset_in(
    custom_root: &Path,
    folder_name: &str,
    file_name: &str,
) -> Option<(PathBuf, &'static str)> {
    if !is_safe_segment(folder_name) || !is_safe_segment(file_name) {
        return None;
    }
    let mime = mime_for_image_ext(file_name)?;
    let full = custom_root.join(folder_name).join(file_name);
    if !full.is_file() {
        return None;
    }
    Some((full, mime))
}

pub fn resolve_skin_asset(folder_name: &str, file_name: &str) -> Option<(PathBuf, &'static str)> {
    resolve_skin_asset_in(&skins_dir(), folder_name, file_name)
}

/// 确保 `~/.dario-pet/skins/` 存在并写入一份极简皮肤制作指南
pub fn ensure_skins_dir_with_readme() -> PathBuf {
    let dir = skins_dir();
    let _ = fs::create_dir_all(&dir);
    let readme = dir.join("README.md");
    if !readme.exists() {
        let doc = r#"# DarioPet 插件化皮肤目录

无需重新编译 App，只需在本目录下新建一个子文件夹（例如 `my-skin/`），放入：
1. `skin.json`（清单文件）
2. `texture_00.png`（基于模型原始 `2048x1024` UV 贴图重绘的皮肤贴图，可选）
3. `hat.png`（透明底 3D 头饰贴图，可选）

### `skin.json` 示例

```json
{
  "id": "new-year",
  "name": "🧧 新春唐装皮肤",
  "description": "喜庆大红唐装 + 瓜皮小帽，屁股开洞方便发红包",
  "author": "YourName",
  "texture": "texture_00.png",
  "hat": "hat.png",
  "snow": false,
  "hatScaleRatio": 0.36,
  "hatOffsetY": -0.42,
  "quips": [
    "恭喜发财，快往哥嘴里塞点新需求 🧧"
  ]
}
```

放好后在达里奥控制中心的 **「👗 皮肤插件」** 页点 **「↻ 刷新皮肤」** 即可一键热切换！
"#;
        let _ = fs::write(&readme, doc);
    }
    dir
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn discovers_custom_skin_and_blocks_traversal() {
        let tmp = tempdir().unwrap();
        let skin_folder = tmp.path().join("cyber-neon");
        fs::create_dir_all(&skin_folder).unwrap();
        fs::write(skin_folder.join("texture_00.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(
            skin_folder.join("skin.json"),
            r#"{"id":"cyber-neon","name":"⚡ 赛博霓虹","texture":"texture_00.png","snow":false}"#,
        )
        .unwrap();

        let list = list_skins_in(tmp.path(), 47821);
        assert_eq!(list.len(), 3);
        let custom = list.iter().find(|s| s.id == "cyber-neon").unwrap();
        assert_eq!(custom.source, "custom");
        assert_eq!(
            custom.texture_url.as_deref(),
            Some("http://127.0.0.1:47821/api/skins/cyber-neon/texture_00.png")
        );
        assert!(custom.hat_url.is_none());

        // Safe asset resolves
        let resolved = resolve_skin_asset_in(tmp.path(), "cyber-neon", "texture_00.png");
        assert!(resolved.is_some());
        assert_eq!(resolved.unwrap().1, "image/png");

        // Traversal and non-image blocked
        assert!(resolve_skin_asset_in(tmp.path(), "../etc", "passwd").is_none());
        assert!(resolve_skin_asset_in(tmp.path(), "cyber-neon", "skin.json").is_none());
        assert!(resolve_skin_asset_in(tmp.path(), "cyber-neon", "../texture_00.png").is_none());
    }
}
