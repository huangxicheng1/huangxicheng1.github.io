'use strict';
/* 把 site/favicon.svg 渲染成桌面端图标。
 * 用法：node_modules\electron\dist\electron.exe tools/make-icon.js
 * 产物：assets/icon-256.png / icon-64.png / icon-32.png / icon-16.png
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'favicon.svg');
const OUT = path.resolve(__dirname, '..', 'assets');
const BASE = 256;

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  if (!fs.existsSync(SRC)) throw new Error('找不到 favicon.svg: ' + SRC);
  fs.mkdirSync(OUT, { recursive: true });

  const win = new BrowserWindow({
    width: BASE,
    height: BASE,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });

  // 直接把 SVG 内联进页面：data: 页面里引用 file:// 子资源会被挡掉
  const svg = fs.readFileSync(SRC, 'utf8').replace(/<\?xml[^>]*\?>/g, '').trim();
  const html = `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;background:transparent;width:${BASE}px;height:${BASE}px;overflow:hidden}
    svg{display:block;width:${BASE}px;height:${BASE}px}
  </style>${svg}`;

  const png = await new Promise((resolve, reject) => {
    let done = false;
    const finish = (buf) => { if (!done) { done = true; resolve(buf); } };
    win.webContents.on('paint', (_e, _dirty, image) => {
      try {
        const buf = image.toPNG();
        if (buf && buf.length > 1000) finish(buf);
      } catch (e) { /* 继续等下一帧 */ }
    });
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    setTimeout(() => reject(new Error('渲染超时')), 15000);
    win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error('加载失败 ' + code + ' ' + desc)));
  });

  const base = nativeImage.createFromBuffer(png);
  if (base.isEmpty()) throw new Error('渲染结果为空');

  const written = [];
  for (const size of [256, 64, 32, 16]) {
    const img = size === 256 ? base : base.resize({ width: size, height: size, quality: 'best' });
    const file = path.join(OUT, `icon-${size}.png`);
    fs.writeFileSync(file, img.toPNG());
    written.push(`${path.basename(file)} ${img.getSize().width}x${img.getSize().height} ${fs.statSync(file).size}B`);
  }

  // 顺便打包一个 .ico：Windows 快捷方式/任务栏固定认 ico，不认 png
  const parts = [16, 32, 64, 256].map((size) => ({
    size,
    buf: fs.readFileSync(path.join(OUT, `icon-${size}.png`)),
  }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(parts.length, 4);
  const entries = Buffer.alloc(16 * parts.length);
  let offset = 6 + entries.length;
  parts.forEach((part, i) => {
    const e = 16 * i;
    entries.writeUInt8(part.size >= 256 ? 0 : part.size, e); // 宽度 0 表示 256
    entries.writeUInt8(part.size >= 256 ? 0 : part.size, e + 1);
    entries.writeUInt8(0, e + 2); // 调色板
    entries.writeUInt8(0, e + 3); // 保留
    entries.writeUInt16LE(1, e + 4); // planes
    entries.writeUInt16LE(32, e + 6); // 位深
    entries.writeUInt32LE(part.buf.length, e + 8);
    entries.writeUInt32LE(offset, e + 12);
    offset += part.buf.length;
  });
  const icoFile = path.join(OUT, 'icon.ico');
  fs.writeFileSync(icoFile, Buffer.concat([header, entries, ...parts.map((p) => p.buf)]));
  written.push(`icon.ico ${parts.length} sizes ${fs.statSync(icoFile).size}B`);

  process.stdout.write('ICONS ' + JSON.stringify(written) + '\n');
  app.exit(0);
}).catch((err) => {
  process.stdout.write('ICONS_ERROR ' + (err && err.message) + '\n');
  app.exit(1);
});
