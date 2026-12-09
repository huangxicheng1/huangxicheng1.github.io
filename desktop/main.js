'use strict';
/* 事务科 · 桌面端主进程
 *
 * 职责：开窗口加载站点的 todo 页面（app:// 内部协议）、托盘、全局快捷键、
 *       GitHub 同步（拉取优先 + 按任务合并）、退出前落盘。
 * 渲染层不直接碰网络与令牌，全部走 IPC。
 */

const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, protocol, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { mergeDb, openCount } = require('./src/merge.js');
const gh = require('./src/gh.js');
const settings = require('./src/settings.js');

// 打包后站点资源随程序走（desktop/site）；仓库里直接跑时用上一层的整站
const SITE = app.isPackaged
  ? path.join(__dirname, 'site')
  : path.resolve(__dirname, '..');
const ASSETS = path.join(__dirname, 'assets');

/** 优先用 tools/make-icon.js 从 favicon.svg 生成的图标，缺了就退回站点自带的 */
function iconPath(size) {
  const own = path.join(ASSETS, `icon-${size}.png`);
  if (fs.existsSync(own)) return own;
  return path.join(SITE, 'apple-touch-icon.png');
}
const DESKTOP_UI = path.join(__dirname, 'ui');
const INDEX_URL = 'app://local/todo/index.html';
const DEBOUNCE_MS = 1200;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

/* ---------------- 状态 ---------------- */
let win = null;
let tray = null;
let token = null;
let baseSha = null;
let lastDb = null;
let dirty = false;
let pushing = false;
let pendingPush = false;
let quitting = false;
let debounceTimer = null;
let deletedIds = new Set();
let prevIds = new Set();
let status = { kind: 'local', message: '本地模式 · 数据只存本机', hasToken: false, hint: '', at: null };

function logLine(msg) {
  try {
    const f = path.join(app.getPath('userData'), 'sync.log');
    try { if (fs.statSync(f).size > 200 * 1024) fs.unlinkSync(f); } catch (e) { /* 首次写 */ }
    fs.appendFileSync(f, new Date().toISOString() + ' ' + msg + '\n', 'utf8');
  } catch (e) { /* 日志失败不影响主流程 */ }
}

function setStatus(kind, message) {
  status = { kind, message: message || '', hasToken: !!token, hint: settings.tokenHint(token), at: new Date().toISOString() };
  if (win && !win.isDestroyed()) win.webContents.send('td:status', status);
  updateTray();
  return status;
}

function remember(db) {
  if (!db || !Array.isArray(db.tasks)) return;
  lastDb = db;
  prevIds = new Set(db.tasks.map((t) => t.id));
  updateTray();
}

function updateTray() {
  if (!tray) return;
  const n = openCount(lastDb);
  tray.setToolTip('事务科 · ' + (n ? n + ' 条未完成' : '暂无未完成'));
}

function sendReplace(db) {
  if (win && !win.isDestroyed()) win.webContents.send('td:replace', db);
}

/* ---------------- app:// 静态服务 ---------------- */
function fileResponse(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return new Response('not found', { status: 404 });
    const body = fs.readFileSync(file);
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
    };
    if (ext === '.html') {
      // 渲染层只需要加载自身资源；网络请求都在主进程，/todo/index.html 里还有内联主题脚本
      headers['content-security-policy'] =
        "default-src 'self' app:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; font-src 'self' data:; connect-src 'self' app:";
    }
    return new Response(body, { status: 200, headers });
  } catch (e) {
    return new Response('not found: ' + file, { status: 404 });
  }
}

function handleAppRequest(req) {
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return new Response('bad request', { status: 400 });
  }
  if (url.host !== 'local') return new Response('forbidden host', { status: 403 });

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (e) {
    return new Response('bad path', { status: 400 });
  }
  if (pathname === '/' || pathname === '') pathname = '/todo/index.html';

  // 桌面端用自己的同步实现替换网页版（网页版依赖 localStorage 令牌与防抖推送）
  if (pathname === '/todo/js/github-sync.js') {
    return fileResponse(path.join(DESKTOP_UI, 'github-sync-desktop.js'));
  }

  const file = path.resolve(SITE, '.' + pathname);
  if (file !== SITE && !file.startsWith(SITE + path.sep)) {
    return new Response('forbidden', { status: 403 });
  }
  return fileResponse(file);
}

/* ---------------- 同步 ---------------- */
function schedulePush(delay) {
  if (!token) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    push().catch(() => {});
  }, typeof delay === 'number' ? delay : DEBOUNCE_MS);
}

async function pull(atBoot) {
  const { remote, sha } = await gh.fetchRemote(token);
  if (!remote) {
    baseSha = null;
    // 云端还没有文件：不主动创建，等本地真的有改动再推
    return setStatus('ok', '云端还没有数据，首次修改后创建');
  }
  baseSha = sha;

  const remoteAt = String((remote.meta && remote.meta.updatedAt) || '');
  const localAt = String((lastDb && lastDb.meta && lastDb.meta.updatedAt) || '');
  const localEmpty = !((lastDb && lastDb.tasks) || []).length;

  // 本地没有内容（新装/空种子）或云端更新 → 采纳云端，绝不用空数据覆盖
  if (localEmpty || remoteAt > localAt) {
    remember(remote);
    sendReplace(remote);
    return setStatus('ok', '已从云端拉取较新数据');
  }
  if (remoteAt === localAt) return setStatus('ok', '已是最新');
  if (atBoot) return push(); // 本地更新（离线改过）→ 启动时补推
  return setStatus('ok', '本地较新，等待推送');
}

async function push() {
  if (!token) return status;
  if (!lastDb) return status;
  logLine('push start tasks=' + ((lastDb.tasks || []).length) + ' baseSha=' + String(baseSha || 'null').slice(0, 7));
  if (pushing) {
    pendingPush = true;
    return status;
  }
  pushing = true;
  setStatus('syncing', '正在同步到 GitHub…');
  try {
    const { remote, sha } = await gh.fetchRemote(token);
    let out = lastDb;
    if (remote && sha !== baseSha) {
      out = mergeDb(remote, lastDb, deletedIds);
      remember(out);
      sendReplace(out);
    }
    out = out || {};
    out.meta = out.meta || {};
    out.meta.version = 1;
    out.meta.updatedAt = new Date().toISOString();

    let newSha;
    try {
      newSha = await gh.putRemote(out, token, sha, 'todo-data: 桌面端同步');
    } catch (err) {
      if (err.status !== 409 && err.status !== 422) throw err;
      const fresh = await gh.fetchRemote(token);
      const merged = fresh.remote ? mergeDb(fresh.remote, out, deletedIds) : out;
      merged.meta = { ...(merged.meta || {}), version: 1, updatedAt: new Date().toISOString() };
      newSha = await gh.putRemote(merged, token, fresh.sha, 'todo-data: 桌面端同步');
      remember(merged);
    }

    baseSha = newSha;
    deletedIds.clear();
    dirty = false;
    remember(out);
    return setStatus('ok', '已同步到 GitHub');
  } catch (err) {
    logLine('push error ' + (err && err.message));
    return setStatus('error', '同步失败：' + (err && err.message ? err.message : '网络不可用'));
  } finally {
    pushing = false;
    if (pendingPush) {
      pendingPush = false;
      schedulePush(300);
    }
  }
}

async function flush() {
  if (!token || !dirty) return;
  await Promise.race([
    push().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 6000)), // 退出别被网络卡住
  ]);
}

/* ---------------- IPC ---------------- */
function registerIpc() {
  ipcMain.handle('td:boot', async (e, db) => {
    remember(db);
    token = settings.getToken();
    if (!token) return setStatus('local', '本地模式 · 先设置令牌才能同步');
    try {
      return await pull(true);
    } catch (err) {
      return setStatus('error', '拉取失败：' + (err.message || '网络不可用'));
    }
  });

  ipcMain.handle('td:changed', async (e, db) => {
    if (!db || !Array.isArray(db.tasks)) return status;
    logLine('changed tasks=' + db.tasks.length + ' updatedAt=' + ((db.meta && db.meta.updatedAt) || '-'));
    const nextIds = new Set(db.tasks.map((t) => t.id));
    for (const id of prevIds) {
      if (!nextIds.has(id)) deletedIds.add(id);
    }
    lastDb = db;
    prevIds = nextIds;
    dirty = true;
    updateTray();
    schedulePush();
    return status;
  });

  ipcMain.handle('td:push', async () => {
    if (!token) return status;
    return push();
  });

  ipcMain.handle('td:set-token', async (e, value) => {
    const res = settings.setToken(value);
    token = settings.getToken();
    deletedIds.clear();
    if (!token) return setStatus('local', '已清除令牌，回到本地模式');
    try {
      const st = await pull(true);
      return res.encrypted ? st : { ...st, message: st.message + '（令牌未加密：系统密钥库不可用）' };
    } catch (err) {
      return setStatus('error', '连接失败：' + (err.message || '网络不可用'));
    }
  });

  ipcMain.handle('td:get-status', async () => status);
}

/* ---------------- 窗口 / 托盘 ---------------- */
function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  const smokeArg = process.argv.find((a) => a.startsWith('--smoke'));
  const smokeMode = smokeArg ? smokeArg.split('=')[1] || 'ui' : '';
  win = new BrowserWindow({
    width: 1120,
    height: 700,
    minWidth: 900,
    minHeight: 560,
    title: '事务科',
    icon: iconPath(256),
    show: !smokeMode || smokeMode === 'shot',
    backgroundColor: '#141210',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadURL(INDEX_URL);

  win.webContents.on('did-finish-load', () => {
    win.webContents.send('td:status', status);
  });

  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });
  win.on('focus', () => {
    if (token && !pushing) pull(false).catch(() => {});
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 站内只有事务科；点到外链就用系统浏览器打开，别把窗口导航走
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
}

function createTray() {
  let img = nativeImage.createFromPath(iconPath(16));
  if (img.isEmpty()) img = nativeImage.createFromPath(path.join(SITE, 'apple-touch-icon.png'));
  if (!img.isEmpty() && img.getSize().width !== 16) img = img.resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开事务科', click: showWindow },
    { label: '立即同步', click: () => { push().catch(() => {}); } },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
  tray.on('click', showWindow);
  updateTray();
}

/* ---------------- 生命周期 ---------------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    app.setAppUserModelId('huangxicheng1.todo.desktop');
    token = settings.getToken();
    logLine('startup token=' + !!token);
    status = {
      kind: token ? 'ok' : 'local',
      message: token ? '正在连接 GitHub…' : '本地模式 · 数据只存本机',
      hasToken: !!token,
      hint: settings.tokenHint(token),
      at: null,
    };
    protocol.handle('app', handleAppRequest);
    registerIpc();
    createWindow();
    createTray();

    // 开发用冒烟测试入口（正常启动不会命中）
    if (process.argv.some((a) => a.startsWith('--smoke'))) {
      require('./src/smoke.js').attach({ app, getWin: () => win, getStatus: () => status, flush,
        debug: () => ({ token: !!token, enc: settings.canEncrypt(), hint: settings.tokenHint(token), userData: app.getPath('userData'), file: settings.filePath() }) });
    }

    globalShortcut.register('Control+Alt+T', () => {
      showWindow();
      if (win && !win.isDestroyed()) win.webContents.send('td:focus-add');
    });
  });

  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    quitting = true;
    flush().finally(() => app.exit(0));
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { /* 常驻托盘，不退出 */ });
}
