<div align="center">

<img src="build/icon.png" width="112" alt="StarScreen Logo" />

# 星幕 StarScreen

**内置影视采集 API 的桌面端沉浸式影视播放器**

[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![License](https://img.shields.io/badge/License-MIT-3ddc97.svg)](LICENSE)

聚合 MacCMS V10 采集接口 · 无边框影院界面 · HLS 自适应播放 · 本地代理破防盗链 · 断点续播

[功能特性](#-功能特性) · [界面预览](#-界面预览) · [下载安装](#-下载安装) · [快速开始](#-快速开始) · [打包安装版](#-打包-windows-安装程序) · [项目结构](#-项目结构) · [扩展数据源](#-扩展数据源)

</div>

---

## ✨ 功能特性

### 🎬 聚合播放
- **内置 3 个可用 MacCMS V10 采集接口**（非凡资源 / 无尽资源 / 最大资源），开箱即用，无需配置
- **全局聚合搜索**：一次输入并行检索所有启用数据源，按片名智能过滤与去重，支持按来源切换结果
- **多线路解析**：自动区分 `ffm3u8` 直连流与网页分享页线路，直连线路优先、网页线路明确标注
- **多级 m3u8**：master → variant → ts 自动选择最高清晰度，并支持播放中手动切换画质档位

### 🎞️ 播放器内核（HLS.js + 原生 HTML5）
- 播放 / 暂停、±10 秒快进快退、音量调节与静音、**倍速 0.5x – 2.0x**、**画中画**
- **断点续播**：每 5 秒及暂停 / 退出时自动记录进度，再次打开自动定位到上次观看位置
- **自动连播**：当前集播完自动切换下一集，可开关
- **选集抽屉**：线路切换 + 剧集网格，当前播放集高亮并显示「播放中」
- **进度条**：缓冲进度、拖拽跳转、悬停时间预览
- **全屏**、控制条 3 秒自动隐藏、失败重试 / 一键换线
- 快捷键：`空格 / K` 播放暂停、`← →` ±10s、`↑ ↓` 音量、`M` 静音、`F` 全屏、`N` 下一集、`P` 画中画、`Esc` 返回

### 🛡️ 本地媒体代理
- 主进程内置 `127.0.0.1` 随机端口媒体代理，**绕过 CORS 与 Referer 防盗链**
- 支持 `Range / 206` 分片请求，m3u8 子列表与 `URI="…"`（KEY / MAP）全部重写为代理地址
- 海报图片加载失败时自动走本地代理重试，减少裂图

### 🖥️ 桌面端体验
- 无边框影院风窗口 + 自绘标题栏（最小化 / 最大化 / 关闭），单实例锁，`F12` 开发者工具
- 深色沉浸主题 + 渐变光晕，首页 Hero 轮播（7s 自动切换、悬停暂停）
- **五大频道**：电影 / 剧集 / 综艺 / 动漫 / 纪录片 / 短剧，按中文别名映射各站分类 ID，分类失效自动回退
- **我的片库**：收藏、播放记录（缩略图 + 进度条 + 一键续播）、搜索历史
- **数据源管理**：一键测速（延迟 + 分类数）、启停、设为当前、**添加自定义采集接口**
- 全局快捷键：`Ctrl K` 聚焦搜索、`Alt ← / →` 前进后退
- 数据落盘到 `userData/starscreen-data.json`，卸载不丢配置

---

## 📸 界面预览

| 首页 · Hero 轮播与热播推荐 | 分类频道 · 多子分类聚合 |
| :---: | :---: |
| ![首页](docs/screenshots/01-home.png) | ![电影频道](docs/screenshots/07-category.png) |

| 聚合搜索 · 多源结果 | 影片详情 · 线路与选集 |
| :---: | :---: |
| ![搜索](docs/screenshots/02-search.png) | ![详情](docs/screenshots/03-detail.png) |

| 播放器 · HLS 实时播放 | 选集抽屉 · 线路切换 |
| :---: | :---: |
| ![播放器](docs/screenshots/04-player.png) | ![选集抽屉](docs/screenshots/05-player-drawer.png) |

| 播放记录 · 断点续播 | 设置 · 数据源测速与管理 |
| :---: | :---: |
| ![播放记录](docs/screenshots/06-history.png) | ![设置](docs/screenshots/08-settings.png) |

---

## 📥 下载安装

前往 [**Releases · v1.0.0**](https://github.com/h86381565/StarScreen/releases/tag/v1.0.0) 下载 Windows 安装包：

```text
StarScreen-1.0.0-Setup-x64.exe   （Windows 10 / 11 x64，约 122 MB）
```

双击运行安装向导，可自选安装目录，自动创建桌面与开始菜单快捷方式「星幕 StarScreen」。

---

## 🚀 快速开始

### 环境要求

- **Node.js ≥ 20**（开发使用 v22）
- Windows 10 / 11 x64（macOS / Linux 可自行调整 `electron-builder.yml` 目标平台）

### 安装与运行

```bash
# 1. 安装依赖（Electron 二进制走 npmmirror 镜像，见 .npmrc）
npm install

# 2. 开发模式（Vite HMR + Electron 热加载）
npm run dev

# 3. 仅浏览器调试界面（无 Electron 桥，用 localStorage 代替）
npm run dev:web

# 4. 生产构建并启动桌面端
npm run build
npm start

# 5. 类型检查
npm run typecheck
```

> 首次 `npm install` 若 Electron 二进制下载缓慢，可先执行：
> `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`（Windows CMD）或直接使用项目自带的 `.npmrc`。

---

## 📦 打包 Windows 安装程序

```bash
# 生成 NSIS 安装包 → release/StarScreen-1.0.0-Setup-x64.exe
npm run dist

# 仅生成免安装目录 → release/win-unpacked/
npm run pack

# 便携版单文件 exe
npm run dist:portable
```

打包配置见 [`electron-builder.yml`](electron-builder.yml)：NSIS 向导式安装、可选安装目录、创建桌面与开始菜单快捷方式「星幕 StarScreen」、不删除用户数据。

---

## 🗂 项目结构

```text
StarScreen/
├── electron/                 # 主进程（CommonJS）
│   ├── main.cjs              # 窗口创建、单实例锁、IPC 注册、F12 开发者工具
│   ├── preload.cjs           # contextBridge 暴露 window.starscreen
│   ├── apiClient.cjs         # Node http/https 拉取采集接口（防 CORS、gzip/br、GBK 解码）
│   ├── mediaProxy.cjs        # 本地媒体代理（Range/206、m3u8 重写）
│   └── store.cjs             # JSON 文件持久化（settings / favorites / history）
├── src/
│   ├── App.tsx               # 路由栈（后退/前进）、页面调度、播放器覆盖层
│   ├── bridge.ts             # Electron 桥 / 纯浏览器 fallback
│   ├── config/sources.ts     # 内置数据源、频道别名与分类映射
│   ├── services/api.ts       # MacCMS V10 协议封装、线路解析、聚合搜索
│   ├── context/AppContext.tsx# 设置、收藏、历史、Toast 全局状态
│   ├── views/                # Home / Category / Search / Detail / Player / Favorites / History / Settings
│   ├── components/           # 标题栏、侧边栏、Hero 轮播、海报卡、骨架屏等
│   └── styles/global.css     # 深色影院主题（CSS 变量 + 响应式断点）
├── scripts/make_icons.py     # Pillow 生成应用图标（build/icon.png、icon.ico）
├── build/                    # 图标资源
├── docs/screenshots/         # README 截图
├── electron-builder.yml      # 打包配置
└── package.json
```

---

## 🔌 扩展数据源

### 方式一：应用内添加（推荐）

「设置 → 数据源管理 → 添加自定义采集接口」，填写名称与接口地址即可，例如：

```text
https://example.com/api.php/provide/vod/
```

应用会自动拼接标准 MacCMS V10 参数并持久化到本地配置。

### 方式二：直接修改内置源

编辑 [`src/config/sources.ts`](src/config/sources.ts) 的 `BUILTIN_SOURCES`：

```ts
export const BUILTIN_SOURCES: SourceSeed[] = [
  {
    id: 'ffzy',
    name: '非凡资源',
    api: 'https://api.ffzyapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '高速',
    color: '#ff7a45',
  },
  // …更多数据源
];
```

### 兼容的接口协议（MacCMS V10 JSON）

| 能力 | 参数 | 说明 |
| --- | --- | --- |
| 分类列表 | `ac=list`（或 `ac=videolist`） | 解析 `class[]` |
| 影片列表 / 搜索 | `ac=detail&pg=1&t=分类ID&wd=关键词` | 解析 `list[]`；搜索失效的源会在客户端二次按片名过滤 |
| 字段 | `vod_id / vod_name / vod_pic / vod_remarks / vod_play_from / vod_play_url` | 线路以 `$$$` 分隔、剧集以 `#` 分隔、`名称$地址` 以 `$` 分隔 |

可直接播放的地址类型：`*.m3u8`、`*.mp4`、`*.flv`；其余（如网页分享页）会标记为「网页」线路并默认跳过。

---

## 🧭 快捷键一览

| 作用域 | 快捷键 | 功能 |
| --- | --- | --- |
| 全局 | `Ctrl K` / `Ctrl F` | 聚焦全局搜索 |
| 全局 | `Alt ←` / `Alt →` | 后退 / 前进 |
| 全局 | `F12` | 开发者工具（仅开发模式 / 桌面端） |
| 播放器 | `空格` / `K` | 播放 / 暂停 |
| 播放器 | `←` / `→` | 快退 / 快进 10 秒 |
| 播放器 | `↑` / `↓` | 音量 ±5% |
| 播放器 | `M` | 静音切换 |
| 播放器 | `F` | 进入 / 退出全屏 |
| 播放器 | `N` | 下一集 |
| 播放器 | `P` | 画中画 |
| 播放器 | `Esc` | 退出全屏 / 收起选集 / 关闭播放器 |

---

## ❓ 常见问题

**Q：为什么部分线路提示「网页分享地址，暂不支持直接播放」？**
A：采集接口返回的 `vod_play_url` 中既有直连 `.m3u8` 流，也有第三方网页播放页。星幕会自动优先选择直连线路，网页线路仅作展示并禁用点击。

**Q：搜索某些数据源没有结果？**
A：部分采集站已关闭 `wd` 关键词搜索（返回全站列表）。星幕已内置客户端二次过滤：仍会拉取列表并按片名匹配，因此结果可能少于网页端。

**Q：内置数据源失效了怎么办？**
A：打开「设置 → 数据源管理」，停用失效源，或添加新的 MacCMS V10 接口地址即可，无需改代码。

**Q：播放卡顿 / 无法加载？**
A：优先确认「设置 → 播放设置 → 本地媒体代理」为开启状态（用于绕过 CORS 与 Referer 限制）；也可在播放器错误面板点击「重试」或切换其他线路 / 其他数据源。

---

## ⚖️ 免责声明

- 本项目**不存储、不制作、不分发任何影视资源**，仅作为桌面客户端聚合展示第三方 MacCMS 采集接口公开返回的元数据与播放地址。
- 所有视频内容均来自第三方接口，其版权归原权利人所有；如文章来源方认为内容侵权，请联系对应接口提供方处理。
- 本项目仅供学习 Electron / React / HLS 技术研究与个人学习交流使用，请勿用于任何商业或非法用途。

---

## 📄 License

[MIT](LICENSE) © 2026 RadiantMeteor · [github.com/h86381565](https://github.com/h86381565)
