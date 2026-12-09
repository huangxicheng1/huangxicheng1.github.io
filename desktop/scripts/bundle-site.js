'use strict';
/* 把桌面端需要的站点资源复制进 desktop/site/，供打包时随程序携带。
 * 用法：node scripts/bundle-site.js
 * 产物：desktop/site/{todo/,archive.css,favicon.svg,favicon.ico,apple-touch-icon.png,index.html}
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SITE = path.resolve(ROOT, '..');
const OUT = path.join(ROOT, 'site');

const FILES = ['archive.css', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(SITE, 'todo'), path.join(OUT, 'todo'));
for (const f of FILES) {
  const src = path.join(SITE, f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT, f));
}

// 打包后没有整站，「档案室」入口给个只说明用途的页面
fs.writeFileSync(
  path.join(OUT, 'index.html'),
  `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>档案室</title>
<link rel="stylesheet" href="./archive.css">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg,#f4efe6);color:var(--ink,#141412)}
  .box{max-width:34em;padding:32px;font-family:var(--mono,monospace)}
  a{color:var(--accent,#c2410c)}
  .back{display:inline-block;margin-top:18px}
</style>
</head>
<body>
  <div class="box">
    <h1 style="font-size:20px;margin:0 0 10px">档案室在网页上</h1>
    <p style="line-height:1.8;opacity:.8">桌面端只装了「事务科」。完整的档案室（笔记、用量、图库）请在浏览器里看：</p>
    <p><a href="https://huangxicheng1.github.io/" target="_blank" rel="noopener">huangxicheng1.github.io</a></p>
    <a class="back" href="./todo/index.html">← 回事务科</a>
  </div>
</body>
</html>
`,
  'utf8',
);

console.log('bundled ->', OUT);
