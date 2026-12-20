<div align="center">

<img src="build/icon.png" width="112" alt="StarScreen Logo" />

# 星幕 StarScreen

**内置影视采集 API 的桌面端沉浸式影视播放器**

[![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![License](https://img.shields.io/badge/License-MIT-3ddc97.svg)](LICENSE)

聚合 MacCMS V10 采集接口 · 低延迟优选内置源 · 无边框影院界面 · HLS 自适应播放 · 本地代理加速

[功能特性](#-功能特性) · [界面预览](#-界面预览) · [下载安装](#-下载安装) · [数据源实测](#-内置数据源实测) · [快速开始](#-快速开始) · [打包安装版](#-打包-windows-安装程序) · [项目结构](#-项目结构) · [扩展数据源](#-扩展数据源)

</div>

---

## ✨ 功能特性

### 🎬 聚合播放
- **内置 8 个实测低延迟 MacCMS V10 采集接口**（非凡 / 虎牙 / 量子 / 速博 / 360 / 豪华 / 金鹰 / 暴风），均通过「接口延迟 + wd 搜索 + 视频分片吞吐」三项实测筛选，开箱即用
- **全局聚合搜索（片名 / 演员 / 导演）**：一次输入并行检索所有启用数据源，按 片名 → 演员 → 导演 顺序匹配与去重，支持按来源切换结果；演员命中的卡片标注「主演 · 刘亦菲」，详情页的导演 / 主演名字可直接点击按人找片
- **过滤解说 / 速看版本**：默认隐藏「电影解说」「影视解说」「速看」等二次剪辑内容，只保留原片（可在「设置 → 播放设置」关闭）
- **多线路解析**：自动区分 `*m3u8` 直连流与网页分享页线路，直连线路优先、网页线路明确标注
- **多级 m3u8**：master → variant → ts 自动选择清晰度，并支持播放中手动切换画质档位
- **六大频道**：电影 / 剧集 / 综艺 / 动漫 / 纪录片 / 短剧，按中文别名与同义词映射各站分类 ID，分类失效自动回退

### ⚡ 播放加速与缓冲优化
- **HLS 深度调优**：提前缓冲 60s（上限 180s）、200MB 缓冲池、`startFragPrefetch` 首片预取；ABR 升档更保守（`abrBandWidthUpFactor 0.5`）、饥饿时更果断降档，慢速抖动网络下明显减少卡顿
- **本地媒体代理**（`127.0.0.1`，优先固定端口 47831–47835，便于浏览器缓存跨启动复用）：
  - **分片并行预取缓存**：免费源 CDN 普遍对单连接限速（实测约 0.2–0.3 MB/s，与片源码率相当），代理在拿到媒体播放列表后即以 4 路并发预取后续 8 个分片（约 30s 内容）并缓存，播放器请求分片时已就绪即刻返回；相邻分片聚合吞吐约 0.65–0.8 MB/s（约 2.5 倍实时），实测慢速源连续播放 100s 中途 0 次缓冲停顿
  - 切换剧集 / 清晰度时自动中止旧列表未完成的预取，坏分片冷却 15s 不再重试，内存缓存上限 96MB（按播放进度回收已播分片）
  - **封面图并发预取 + 磁盘缓存**：`/img` 通道以最多 10 路并发（长连接复用，避免每张图重复 TLS 握手）拉取封面，内存 LRU 32MB + 磁盘缓存 320MB（30 天过期、自动清理）；封面地址带 7 天强缓存，二次打开与切回首页基本秒开
  - 长连接 Agent 复用 TCP + TLS 会话，省去每个分片的握手开销
  - m3u8 短缓存 + 并发请求合并（预热、首帧、重试共用一次上游请求）
  - 支持 `Range / 206`、`HEAD`、禁用 Nagle、流式转发
  - 绕过 CORS 与 Referer 防盗链，m3u8 子列表与 `URI="…"`（KEY / MAP）全部重写为代理地址
- **首页秒开**：
  - 第一页数据到达即渲染热播 / 榜单 / 轮播，第二页与 5 条轮播详情异步补齐，不再互相阻塞
  - 首页快照写入本地存储（按数据源分层，24h 内有效），再次打开先用上次内容秒开，再静默刷新
  - 封面按可见区域懒加载（`IntersectionObserver`，仅提前 260px），首屏只请求真正可见的十几张图，不再一次拉 50+ 张
  - 列表按首屏顺序通知主进程并行预取封面，首屏之外的封面延后 3.2s 再预取，不抢首屏带宽
- **缓冲提示防抖**：起播 / 切集 / 重试 / 出错立即反馈；播放中的瞬时卡顿延迟 600ms 才显示「正在缓冲…」，短抖动不再反复闪现提示
- **详情页起播预热**：打开影片详情即后台预拉首集 m3u8，点击播放无需再等握手与清单下载
- **采集接口长连接复用**：首页、搜索、详情连续请求同一接口时免去重复握手
- **海报裂图自动重试**：代理拉取失败自动 302 回源，仍失败显示占位图
- **数据源一键测速**：设置页实时显示每个接口的连接延迟与分类数，慢源随时停用 / 切换

### 🎞️ 播放器内核（HLS.js + 原生 HTML5）
- 播放 / 暂停、±10 秒快进快退、音量调节与静音、**画面亮度 50% – 200%**、**倍速 0.5x – 2.0x**、**画中画**
- **断点续播**：每 5 秒及暂停 / 退出时自动记录进度，再次打开自动定位到上次观看位置
- **自动连播**：当前集播完自动切换下一集，可开关
- **选集抽屉**：线路切换 + 剧集网格，当前播放集高亮并显示「播放中」
- **进度条**：缓冲进度、拖拽跳转、悬停时间预览
- **全屏**、控制条 3 秒自动隐藏、失败重试 / 一键换线
- **画面亮度**：控制条太阳按钮弹出滑杆 + 6 档快捷百分比，`[` / `]` 每次 ±10%，`\` 一键恢复 100%；设置自动保存，换集 / 重启后保持
- 快捷键：`空格 / K` 播放暂停、`← →` ±10s、`↑ ↓` 音量、`[ ]` 亮度、`\` 亮度恢复、`M` 静音、`F` 全屏、`N` 下一集、`P` 画中画、`Esc` 返回

### 🖥️ 桌面端体验
- 无边框影院风窗口 + 自绘标题栏（最小化 / 最大化 / 关闭），单实例锁，`F12` 开发者工具
- 深色沉浸主题 + 渐变光晕，首页 Hero 轮播（7s 自动切换、悬停暂停）
- **我的片库**：收藏、播放记录（缩略图 + 进度条 + 一键续播）、搜索历史
- **数据源管理**：测速、启停、设为当前、**添加自定义采集接口**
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

| 演员搜索 · 主演命中标注 | 详情页 · 主演 / 导演可点击检索 |
| :---: | :---: |
| ![演员搜索](docs/screenshots/09-actor-search.png) | ![详情-演员](docs/screenshots/10-detail-people.png) |

| 播放器 · HLS 实时播放 | 选集抽屉 · 线路切换 |
| :---: | :---: |
| ![播放器](docs/screenshots/04-player.png) | ![选集抽屉](docs/screenshots/05-player-drawer.png) |

| 播放记录 · 断点续播 | 设置 · 数据源测速与管理 |
| :---: | :---: |
| ![播放记录](docs/screenshots/06-history.png) | ![设置](docs/screenshots/08-settings.png) |

---

## 📥 下载安装

前往 [**Releases · v1.3.3**](https://github.com/h86381565/StarScreen/releases/tag/v1.3.3) 下载 Windows 安装包：

```text
StarScreen-1.3.3-Setup-x64.exe   （Windows 10 / 11 x64）
```

双击运行安装向导，可自选安装目录，自动创建桌面与开始菜单快捷方式「星幕 StarScreen」。

---

## 📊 内置数据源实测

> 测试时间 2026-12-20，测试脚本见 [`scripts/probe_sources.mjs`](scripts/probe_sources.mjs) / [`scripts/verify_sources.mjs`](scripts/verify_sources.mjs)，可随时 `npm run probe:sources` 复测。

从 60+ 个公开 MacCMS V10 候选接口中筛选，仅约 18 个可连通；再经「列表延迟 → wd 搜索（含演员 / 导演）→ 详情 → m3u8 拉流 → 多影片分片吞吐」逐级验证，最终内置 8 个：

| 数据源 | 列表接口延迟（3 次中位数） | 分类数 | `wd` 搜索 | 视频分片吞吐（中位） | 片库标识 |
| --- | ---: | ---: | :--- | ---: | --- |
| 非凡资源 | 681ms（最快 172ms） | 31 | ✅ 仅片名 | 0.20 MB/s | `ffm3u8` |
| 虎牙资源 | 284ms | 44 | ✅ 仅片名 | 0.20 MB/s | `hym3u8` |
| 量子资源 | 655ms | 40 | ✅ **支持演员 / 导演** | 0.15 MB/s | `lzm3u8` |
| 速博资源 | 232ms | 44 | ✅ 仅片名 | 0.12 MB/s | `subm3u8` |
| 360资源 | 287ms | 51 | ✅ 仅片名 | 0.11 MB/s | `360zy` |
| 豪华资源 | 261ms | 48 | ✅ 仅片名 | 0.08 MB/s | `hhm3u8` |
| 金鹰资源 | 527ms（最快 241ms） | 44 | ✅ 仅片名 | 0.08 MB/s | `jinyingm3u8` |
| 暴风资源 | 568ms | 48 | ✅ **支持演员 / 导演** | 0.13–0.21 MB/s | `bfzym3u8` |

**筛选说明**

- 原内置的「无尽资源 / 最大资源」不支持 `wd` 关键词搜索（返回全站列表），已用上述低延迟且可搜索的源替换；如仍需使用，可在设置页手动添加其接口地址。
- 「光速资源」采集接口很快（455ms），但其视频 CDN（`gs.gszyi.com`）分片吞吐仅 0.03 MB/s，持续缓冲，未纳入内置。
- **演员 / 导演检索**：MacCMS 的 `wd` 参数多数站点只检索片名，实测仅「量子资源」「暴风资源」会同时检索 `vod_actor` / `vod_director`（`wd=刘亦菲` 直接返回《梦华录》《去有风的地方》等演员作品）。为让搜索框支持演员名，两个站点均已纳入内置。
- 「优酷 / 百度 / 电影天堂」等或因播放地址 502、或因延迟 > 1s 未纳入默认内置，可在设置页按需自行添加。
- 实测所有内置源的视频 CDN 吞吐均受上游服务器与本地网络波动影响（0.03–1.0 MB/s 不等），播放器已通过加大预缓冲、保守 ABR、代理长连接与预热尽量抹平波动；如遇个别源卡顿，可在首页顶部胶囊或设置页切换其他数据源。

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

# 6. 数据源测速 / 深度验证（可修改脚本内 CANDIDATES 自行扩展候选）
npm run probe:sources
npm run verify:sources
```

> 首次 `npm install` 若 Electron 二进制下载缓慢，可先执行：
> `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`（Windows CMD）或直接使用项目自带的 `.npmrc`。

---

## 📦 打包 Windows 安装程序

```bash
# 生成 NSIS 安装包 → release/StarScreen-1.1.0-Setup-x64.exe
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
│   ├── apiClient.cjs         # Node http/https 拉取采集接口（长连接复用、gzip/br、GBK 解码）
│   ├── mediaProxy.cjs        # 本地媒体代理（长连接 Agent、m3u8 短缓存 + 并发合并、Range/206、m3u8 重写）
│   └── store.cjs             # JSON 文件持久化（settings / favorites / history）
├── src/
│   ├── App.tsx               # 路由栈（后退/前进）、页面调度、播放器覆盖层
│   ├── bridge.ts             # Electron 桥 / 纯浏览器 fallback
│   ├── config/sources.ts     # 内置数据源（按实测吞吐排序）、频道别名与同义词映射
│   ├── services/api.ts       # MacCMS V10 协议封装、线路解析、聚合搜索
│   ├── context/AppContext.tsx# 设置、收藏、历史、Toast 全局状态
│   ├── views/                # Home / Category / Search / Detail / Player / Favorites / History / Settings
│   ├── components/           # 标题栏、侧边栏、Hero 轮播、海报卡、骨架屏等
│   └── styles/global.css     # 深色影院主题（CSS 变量 + 响应式断点）
├── scripts/
│   ├── probe_sources.mjs     # 候选采集接口批量探活：延迟 / 分类 / 搜索支持
│   ├── verify_sources.mjs    # 深度验证：3 次延迟中位数、搜索、详情、m3u8 拉流
│   └── make_icons.py         # Pillow 生成应用图标（build/icon.png、icon.ico）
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
  // …更多数据源（数组顺序即首页胶囊、设置页与搜索来源的展示顺序）
];
```

### 兼容的接口协议（MacCMS V10 JSON）

| 能力 | 参数 | 说明 |
| --- | --- | --- |
| 分类列表 | `ac=list`（或 `ac=videolist`） | 解析 `class[]` |
| 影片列表 / 搜索 | `ac=detail&pg=1&t=分类ID&wd=关键词` | 解析 `list[]`；客户端再按 片名 / 演员 / 导演 二次过滤（`wd` 只搜片名的站点也能识别演员命中项） |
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
| 播放器 | `[` / `]` | 画面亮度 ±10% |
| 播放器 | `\` | 画面亮度恢复 100% |
| 播放器 | `M` | 静音切换 |
| 播放器 | `F` | 进入 / 退出全屏 |
| 播放器 | `N` | 下一集 |
| 播放器 | `P` | 画中画 |
| 播放器 | `Esc` | 退出全屏 / 收起选集 / 关闭播放器 |

---

## ❓ 常见问题

**Q：为什么部分线路提示「网页分享地址，暂不支持直接播放」？**
A：采集接口返回的 `vod_play_url` 中既有直连 `.m3u8` 流，也有第三方网页播放页。星幕会自动优先选择直连线路，网页线路仅作展示并禁用点击。

**Q：播放卡顿 / 缓冲很久怎么办？**
A：先确认「设置 → 播放设置 → 本地媒体代理」为开启状态；其次在首页顶部数据源胶囊或「设置 → 数据源管理」换一个源（各源视频 CDN 速度差异可达 5 倍以上），或在播放器错误面板点击「重试」/ 切换线路。应用已默认开启 60s 预缓冲、首片预取、详情页起播预热，并在本地代理中对后续分片做 4 路并行预取缓存（应对免费 CDN 的单连接限速）；播放中短暂抖动（< 600ms）不会弹出缓冲提示。

**Q：为什么以前放一会儿就提示一次「正在缓冲…」？**
A：免费采集源的视频 CDN 对单个 TCP 连接限速约 0.2–0.3 MB/s，而 1080p 片源码率约 0.23 MB/s（3000k），串行下载刚好追不上播放速度，每个体积较大的分片都会触发等待。新版本在本地代理层改为多连接并行预取分片并缓存，聚合速度达到实时码率的 2.5 倍左右，缓冲可持续增长到 180s；同时「正在缓冲…」提示改为延迟 600ms 显示，短暂停顿不再闪烁。

**Q：可以用演员 / 导演的名字搜索吗？**
A：可以。搜索框直接输入姓名（如「刘亦菲」「张艺谋」），星幕会按 片名 → 演员 → 导演 匹配所有数据源返回的结果，演员命中的卡片下方标注「主演 · 刘亦菲」。注意 `wd` 参数只有部分资源站会同时检索演员 / 导演，内置源中「量子资源」「暴风资源」支持，其余站点仅检索片名，因此演员搜索的结果主要来自这两个源（失败或停用时结果会变少）。此外，影片详情页的导演 / 主演名字也可直接点击，跳转到该演员的搜索结果。

**Q：为什么搜索 / 列表里看不到「电影解说」版？**
A：星幕默认开启「过滤解说 / 速看版本」：片名、分类或备注中出现「解说 / 速看 / 影评 / 拉片 / 讲电影 / 影视剪辑」等字样的条目会被自动隐藏，只保留原片，首页、频道、搜索、相似推荐与播放历史一致生效。如需查看这些内容，到「设置 → 播放设置」关闭该开关即可。

**Q：支持 4K 吗？有没有 4K 采集接口？**
A：实测（Electron 播放器起播读取 `videoWidth × videoHeight`）目前公开可连的免费 MacCMS 采集接口里**没有真 4K 点播源**：「巨量4K专区 / 最大 / 鸭鸭 / 牛牛 / 百度」等的 4K 专区实际都是 1080p（1920×1080、2542×1080 等），内置 8 个综合源最高也是 1080p。真 4K 免费来源只有 4K 直播频道（IPTV m3u8）与磁力下载站（电影港 4K 高清区），均非在线点播接口。完整实测表与可用地址见 [`docs/4k-sources.md`](docs/4k-sources.md)。

**Q：搜索某些数据源没有结果？**
A：部分采集站已关闭 `wd` 关键词搜索（返回全站列表），或仅检索片名。星幕已内置客户端二次过滤：仍会拉取列表并按 片名 / 演员 / 导演 匹配，因此搜索演员时只有支持演员检索的源会返回结果，片名搜索不受影响。

**Q：内置数据源失效了怎么办？**
A：打开「设置 → 数据源管理」，停用失效源，或添加新的 MacCMS V10 接口地址即可，无需改代码；也可运行 `npm run probe:sources` 批量测速新的候选接口。

---

## ⚖️ 免责声明

- 本项目**不存储、不制作、不分发任何影视资源**，仅作为桌面客户端聚合展示第三方 MacCMS 采集接口公开返回的元数据与播放地址。
- 所有视频内容均来自第三方接口，其版权归原权利人所有；如文章来源方认为内容侵权，请联系对应接口提供方处理。
- 本项目仅供学习 Electron / React / HLS 技术研究与个人学习交流使用，请勿用于任何商业或非法用途。

---

## 📄 License

[MIT](LICENSE) © 2026 RadiantMeteor · [github.com/h86381565](https://github.com/h86381565)
