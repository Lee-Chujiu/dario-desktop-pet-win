# DarioPet Win（达里奥 AI Agent 桌宠 · Windows 精简优化版）

> 一款专为 **Windows 10/11** 深度适配与重构的 **Live2D AI Coding Agent 桌面宠物**：统一监听本机主流 AI Agent 的任务开始与完成，用「吞进西瓜肚 → Claude Logo 吐出胶囊 → `Ctrl+Shift+J` 秒切回会话」的可视化动效管理多任务并发；同时内置分部位戳击、封号梗 5 连暴击彩蛋、30Hz 透明穿透、高刷屏修复与精简紧凑控制台。

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#下载与安装)
[![Local Only](https://img.shields.io/badge/Privacy-127.0.0.1%20Local%20Only-10b981.svg)](#隐私与安全说明)

> 💡 **只想养一只纯桌面宠物、不接任何 AI Agent Hook？**
> 可以移步纯离线娱乐姊妹版 **[DarioPet Fun (Lee-Chujiu/dario-pet-fun)](https://github.com/Lee-Chujiu/dario-pet-fun)**（零 Hook、零端口，带趣味道具投喂、番茄钟、喝水提醒与自定义台词本）。

---

## 相比原版 macOS 的 Windows 专项优化

- **原生 Windows 桌宠引擎**：Electron 透明置顶悬浮 + 30Hz 全局鼠标穿透与跨屏视线注视 + 系统托盘菜单 + 原生 Win32 窗口聚焦（`dario-focus.exe`）+ 极速 C 语言本地 Hook 上报器（`dario-hook.exe`，UTF-8 中文完整支持、离线 200ms 静默 `exit 0`）。
- **体型与控制台全面瘦身**：
  - 桌宠默认缩至小巧不挡代码的 **`68%`** 挂件尺寸（滚轮支持 `35% ~ 125%` 缩放，记忆拖拽位置），脚下悬停栏精简为 **4 枚高频按钮**（`⚡ 弹出` / `🟠 正常` / `⚙ 控制台` / `⏻`）。
  - 控制台重构为 **`620×470`** 紧凑桌面工具窗，采用渐进披露设计：常用开关一屏看完且即改即生效，试玩演示、未检测 Agent、配置查看与过载进阶参数收进下拉菜单与折叠区。
- **高刷屏数值爆炸 Bug 修复**：彻底修复原版在 144Hz / 165Hz / 240Hz 显示器下腹内任务光球周期性膨胀盖住全脸的问题。
- **分部位趣味互动 + 封号梗 5 连暴击彩蛋**：
  - 🍑 **戳屁股 Claude Logo**：Logo 夹紧震颤 + 封号/风控骚话；4 秒内连戳 3~4 下触发警告纸片；**连戳 5 下直接喷出 `403 BAN` / `ToS 违规` / `风控警告` / `DISABLED` 满屏纸片 + 震弹圣诞帽**！
  - 🤓 **戳脑袋 / 圣诞帽**：帽子弹跳 + 安全护栏吐槽；
  - 🍉 **戳西瓜肚**：肚皮果冻抖动 + 气泡；
  - 右键单击右侧绿色待办胶囊可直接忽略关闭单条，不误切窗口。
- **Windows 日常体验补齐**：内置**开机自启动**一键开关、**静默勿扰模式**（暂停随机骚话与音效），以及 Codex `config.toml` 无损保护（绝不覆盖原有的 `codex-computer-use.exe` 配置）。

---

## 支持接入的 AI Coding Agent

所有 Hook 均采用**无损合并 + 自动 `.dario.bak` 备份**，且在控制台支持按需逐个拨动开关安装或卸载：

| Agent | 配置文件 | Windows 跳转策略 |
|---|---|---|
| **Antigravity** | `~/.gemini/config/hooks.json` | 内置只读 SQLite 获取真实侧边栏标题 → 置前窗口并自动 `Ctrl+K` 精准切会话 |
| **DeepSeek Harness (`dsh`)** | `~/.dsh/cordis.patch.yml` | 挂载原生 Cordis 插件触发**大肥鱼女仆硬塞**动画；优先切回已有 DSH 浏览器窗口 |
| **Codex (Desktop & CLI)** | `~/.codex/hooks.json` | `codex://threads/<id>` 深度链接或窗口置前（保留原有 `config.toml` Computer Use 配置） |
| **Claude Code** | `~/.claude/settings.json` | 置前宿主终端 / IDE 窗口（*默认可自由按需勾选，介意动 Claude 配置可保持关闭*） |
| **Gemini CLI** | `~/.gemini/settings.json` | 置前宿主终端 / IDE 窗口 |
| **Cursor** | `~/.cursor/hooks.json` | 官方 `cursor://` 深度链接 + 窗口置前 |
| **Windsurf** | `~/.codeium/windsurf/hooks.json` | 置前对应工作区窗口 |
| **OpenCode** | `~/.config/opencode/plugins/dario-pet-hook.js` | `opencode://session/<id>` 深度链接或终端置前 |

---

## 隐私与安全说明

- **100% 本机回环通信**：所有 Hook 仅将任务状态（开始 / 完成 / 会话标题）发送至本机 `127.0.0.1:47821`，**不发起任何外网请求**。
- **零账号凭证接触**：不读取、不拦截、不修改任何 API Key、OAuth Token、Cookie 或提示词请求，不改动 VS Code 等 IDE 插件本体。
- **可控开关**：控制台「🔌 Agent」页可随时一键开关或卸载任意单个 Agent 的 Hook。

---

## 下载与安装

### 方式一：直接下载成品 `.exe`（推荐，免装任何运行环境）
前往 **[Releases](https://github.com/Lee-Chujiu/dario-desktop-pet-win/releases)** 下载任一版本：
- `DarioPet-Win-Setup-0.3.0.exe`：标准 Windows 安装包（自动创建桌面与开始菜单快捷方式，支持卸载）。
- `DarioPet-Win-Portable-0.3.0.exe`：单文件绿色便携版，双击即用。

### 方式二：从源码运行与打包

前置依赖：Windows 10/11、Node.js >= 20（重新编译原生 C 工具需 MinGW-w64 `gcc`）。

```bash
npm install
npm run build

# 启动桌宠（或附带打开控制台）
npm run start:win
npm run start:win:dash

# 运行 Windows 全链路 Hook 与无损合并测试
npm run test:win-hooks

# 打包 Windows 安装包与便携版 EXE（输出到 release/）
npm run pack:win
```

---

## 开源致谢与许可证

- **上游原始项目**：本项目基于 [WcpDDD/dario-desktop-pet](https://github.com/WcpDDD/dario-desktop-pet)（MIT License）进行 Windows 平台适配与体验重构，特此致谢原作者。
- **Live2D 模型原始来源**：`public/model/` 中的达里奥模型（`刚的门`）来源于 [Xnmk029/L2D_library](https://github.com/Xnmk029/L2D_library)（B 站 UP 主 `小小小名不是小明`，模型制作 `瓜Po`），遵循原仓库 **`GPLv3-NC Custom` 非商业授权协议**（仅限个人、学习与非商业用途，详见 [public/model/ATTRIBUTION.md](public/model/ATTRIBUTION.md)）。
- **项目代码许可证**：本项目由 Lee-Chujiu 新增及二次开发修改的代码采用 [MITNC-1.0（MIT + NO CLAUDE License）](LICENSE)（源码可用协议，明确排除 Anthropic / Claude 及相关主体）；源自上游 [WcpDDD/dario-desktop-pet](https://github.com/WcpDDD/dario-desktop-pet) 的原始代码部分仍保留其原 MIT License（完整声明见 [LICENSE](LICENSE) 底部）。
