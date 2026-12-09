# 事务科 · 桌面端

Electron 壳，把站点上的 `todo/` 页面原样装进一个桌面窗口，并与 GitHub 上的
`todo-data/todo.json` 同步。**网页版代码一行没改**，桌面端只是用自己的同步实现
顶替了 `todo/js/github-sync.js` 的加载。

## 下载（预编译版）

[`todo-desktop-v0.1.0-win32-x64.zip`](https://github.com/huangxicheng1/huangxicheng1.github.io/releases/tag/todo-desktop-v0.1.0)
（约 151MB）

解压后**保留整个文件夹**（exe 不能单独拿走），双击 `事务科.exe`。
首次打开在侧栏「云同步 → 令牌设置」粘贴 PAT 即可。

> 为什么走 Release 而不是提交进仓库：打包后的 `事务科.exe` 有 246MB，GitHub 单文件上限 100MB，
> 直接提交会被拒并永久膨胀历史；Release 附件上限 2GB，适合放分发产物。

## 启动

```bat
cd desktop
npm install        :: 首次；会下载 Electron 二进制（约 150MB）
npm start          :: 或者双击 start.cmd（不弹控制台）
npm run dist       :: 打成独立 exe（见下）
```

**已打包的独立版**：`dist\事务科-win32-x64\事务科.exe`，双击即用，不依赖 `node_modules`，
整个 `dist\事务科-win32-x64\` 目录可以拷到别的机器直接跑。它和源码版共用同一份
`%APPDATA%\事务科\` 数据与令牌。

首次启动 → 侧栏「云同步」→「令牌设置」粘贴细粒度 PAT（仅本仓库 Contents: Read and write）。
令牌用 Electron `safeStorage`（Windows DPAPI）加密存在 `%APPDATA%\事务科\settings.json`，
不进代码、不进仓库、不写 localStorage。

## 数据在哪

| 内容 | 位置 |
| --- | --- |
| 待办数据 | `%APPDATA%\事务科\Local Storage`（Chromium 的 localStorage，键 `todo-db-v1`） |
| 令牌 | `%APPDATA%\事务科\settings.json`（DPAPI 加密） |
| 程序自身 | 本目录（不打包、不发布到 Pages） |

## 同步模型

远端 `todo-data/todo.json` 是唯一的跨设备通道，策略是「拉取优先 + 按任务合并」：

1. 启动拉取远端；**本地为空或只有种子 → 直接采纳远端**，绝不推送空数据把远端覆盖。
2. 本地改动后防抖 1.2s 推送；推送前重新拉一次，若远端有变化就按 `task.id` 合并：
   远端独有任务保留，同 id 本地优先（远端完成时间更晚时取远端），本会话删过的 id 一定删掉。
3. 关闭窗口 = 收进托盘；真正退出前会把没推上去的改动 flush 掉（最多等 6s）。
4. 单实例锁，避免两个窗口互相覆盖。
5. 主进程用 Node 的 `fetch` 直连 `api.github.com`，**不走系统代理**——所以 Clash 开没开都不影响；
   如果你的网络必须过代理才能访问 GitHub，改 `src/gh.js`。

## 快捷键

| 操作 | 说明 |
| --- | --- |
| `Ctrl+Alt+T` | 唤起窗口并聚焦快速添加输入框 |
| 托盘左键 | 显示窗口 |
| 托盘右键 | 打开 / 立即同步 / 退出 |
| 窗口 ✕ | 收到托盘（不退出） |

## 图标

窗口和托盘图标用的是站点那个 hxc 文件夹（`site/favicon.svg`）。改了 SVG 之后重新生成：

```bat
node_modules\electron\dist\electron.exe tools/make-icon.js
```

产物在 `assets/icon-{256,64,32,16}.png` 和 `assets/icon.ico`，已入库（合计十几 KB）。生成方式是离屏窗口内联 SVG 再 `paint` 取帧，不依赖任何图形库。

## 固定到任务栏

**别固定 `node_modules\electron\dist\electron.exe`** —— 那只是 Electron 运行时，没有应用目录参数，双击/固定后打开的是 Electron 欢迎页，标题也显示成 `Electron`。

正确做法是先建一个带参数的快捷方式：

```bat
powershell -NoProfile -ExecutionPolicy Bypass -File tools\make-shortcut.ps1
```

它会在桌面生成 `事务科.lnk`（目标 = electron.exe，参数 = 本目录，图标 = `assets\icon.ico`）。
然后右键这个快捷方式 →「固定到任务栏」。快捷方式里的路径是绝对路径，所以不随仓库分发，需要时重新生成。

> `tools\make-shortcut.ps1` 必须保存为 **UTF-8 with BOM**：Windows PowerShell 5.1 会按 GBK 读取无 BOM 文件，中文会乱码并导致快捷方式创建失败。

## 打包成独立 exe

```bat
npm run dist
```

- 先跑 `scripts/bundle-site.js`：把桌面端要用的站点资源（`todo/`、`archive.css`、favicon、
  apple-touch-icon）复制到 `desktop/site/`，并生成一个「档案室在网页上」的占位 `index.html`。
  该目录已 gitignore，产物因此不依赖仓库其余部分。
- 再用 `@electron/packager` 打包，图标通过 `resedit`（纯 JS）写进 exe，不需要外部工具。
- 产物：`dist\事务科-win32-x64\事务科.exe`（约 250MB；整个目录约 370MB，含 Chromium）。
- 主进程按 `app.isPackaged` 切换站点根目录：打包版读 `site/`，源码版读仓库里的 `todo/`。
- 外链（如占位页里的站点地址）用系统浏览器打开，不会把窗口导航走。

`dist/` 不进仓库（GitHub 单文件上限 100MB，这个 exe 有 250MB）；要分发就压缩整个目录另发。

## 结构

```
desktop/
├── main.js                    主进程：窗口、app:// 协议、托盘、快捷键、同步、退出 flush
├── preload.js                 contextBridge，只暴露 7 个 IPC 方法
├── ui/github-sync-desktop.js  顶替 todo/js/github-sync.js 的渲染层实现
├── src/gh.js                  GitHub Contents API
├── src/merge.js               合并逻辑（纯函数，可单测）
├── src/settings.js            DPAPI 令牌存储
├── src/smoke.js               开发用冒烟入口（--smoke=ui|state|sync|quit|shot）
├── tools/make-icon.js         从 site/favicon.svg 生成 assets/icon-*.png + icon.ico
├── tools/make-shortcut.ps1    在桌面生成带参数与图标的「事务科.lnk」（UTF-8 BOM）
├── assets/icon-*.png|ico      窗口/托盘/快捷方式图标（已入库）
├── test/merge.test.js         合并单测
└── start.cmd
```

`main.js` 里的 `app://` 协议把 `<site>/todo/index.html` 映射进来：
`app://local/todo/js/app.js?v=6` → `<repo>/todo/js/app.js`，`../archive.css` → `<repo>/archive.css`。
之所以不直接 `file://`：Chromium 在 `file://` 下拒绝加载 ES module。

## 测试

```bat
npm test                                   :: 合并逻辑 9 项
node_modules\electron\dist\electron.exe . --smoke=ui       :: 启动/渲染/协议
node_modules\electron\dist\electron.exe . --smoke=sync     :: 拉取 + 推送（需 TD_SMOKE_TOKEN）
node_modules\electron\dist\electron.exe . --smoke=quit     :: 退出前 flush（需 TD_SMOKE_TOKEN）
```

## 已知限制

- 没有做安装包与自动更新，目前是源码目录直接跑；输出体积约 150MB（含 Chromium）。
- 网页端与桌面端**同时**编辑同一任务时，靠 `completedAt` 判定胜者，极端情况下可能有一端的
  标题/分组修改被另一端的勾选覆盖。
- `desktop/` 不在 `pages.yml` 的发布白名单里，不会被发布到 GitHub Pages。
- 应用名是 `事务科`，所以 `%APPDATA%` 下是中文目录名（Electron 按 productName 取）。
