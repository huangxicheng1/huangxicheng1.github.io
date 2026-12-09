'use strict';
/* 开发用冒烟测试：electron . --smoke=ui|sync|quit
 *
 * 它会真的开窗口、真的跑渲染层代码，把结果打到 stdout 后退出。
 * 正常启动不会走到这里。 */
const MODE = (process.argv.find((a) => a.startsWith('--smoke=')) || '').split('=')[1] || 'ui';

function log(obj) {
  process.stdout.write('SMOKE ' + JSON.stringify(obj) + '\n');
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runJs(win, code) {
  return win.webContents.executeJavaScript(code, true);
}

async function main(ctx) {
  const { app, getWin, getStatus, flush } = ctx;
  const win = getWin();
  await new Promise((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', resolve);
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) log({ phase: 'renderer-console', message: String(message).slice(0, 300) });
  });
  await wait(MODE === 'shot' || MODE === 'state' ? 2800 : 600);

  const boot = await runJs(win, `(async () => {
    const el = (id) => document.getElementById(id);
    let storeInfo = null;
    try {
      const store = await import('./js/store.js?v=6');
      const db = store.getDb();
      storeInfo = { tasks: (db.tasks || []).map(t => t.title), updatedAt: db.meta && db.meta.updatedAt };
    } catch (e) { storeInfo = { error: String(e) }; }
    return {
      desktop: !!(window.todoDesktop && window.todoDesktop.isDesktop),
      hasRoot: !!el('app-root') && el('app-root').children.length > 0,
      title: document.title,
      syncText: (el('td-sync-status') || {}).textContent || '',
      domTasks: document.querySelectorAll('.td-task').length,
      storeInfo,
      bodyText: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
      rootHtmlLen: (el('app-root') || {}).innerHTML ? el('app-root').innerHTML.length : 0,
      emptyText: (document.querySelector('.td-empty') || {}).textContent || '',
      href: location.href
    };
  })()`);
  log({ phase: 'boot', mode: MODE, ...boot, debug: ctx.debug ? ctx.debug() : null });

  if (MODE === 'state') {
    const extra = await runJs(win, `(async () => {
      const store = await import('./js/store.js?v=6');
      const d = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const t = store.addTask({ title: 'DOM-探针', groupId: 'g-work', date: d });
      await new Promise(r => setTimeout(r, 300));
      return {
        added: !!t,
        domTasks: document.querySelectorAll('.td-task').length,
        titles: Array.from(document.querySelectorAll('.td-task-title')).map(e => e.textContent.trim()),
        empty: !!document.querySelector('.td-empty')
      };
    })()`);
    log({ phase: 'dbg-add', ...extra });
  }

  if (MODE === 'ui') {
    app.exit(boot.desktop && boot.hasRoot ? 0 : 1);
    return;
  }

  if (MODE === 'shot') {
    if (process.env.TD_SHOT_SEED) {
      await runJs(win, `(async () => {
        const store = await import('./js/store.js?v=6');
        const d = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
        const add = (title, groupId) => store.addTask({ title, groupId, date: d });
        add('做完组会汇报PPT', 'g-work');
        const done = add('用量科小修上线', 'g-work');
        add('回复审稿意见', 'g-learn');
        add('跑步 5km', 'g-health');
        if (done) store.toggleTask(done.id);
        return store.getDb().tasks.length;
      })()`);
      await wait(420);
    }
    await wait(300);
    const fs = require('fs');
    const out = process.env.TD_SHOT_PATH || require('path').join(__dirname, '..', 'shot.png');
    fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
    log({ phase: 'shot', path: out, tasks: Array.from(await runJs(win, `Array.from(document.querySelectorAll('.td-task-title')).map(e => e.textContent.trim())`)) });
    app.exit(0); // 刻意不走 before-quit：截图用的演示数据不推送
    return;
  }

  if (MODE === 'sync' || MODE === 'quit') {
    const token = process.env.TD_SMOKE_TOKEN || '';
    const marker = 'smoke-' + Date.now();
    if (token) {
      const st = await runJs(win, `window.todoDesktop.setToken(${JSON.stringify(token)}).then(s => s)`);
      log({ phase: 'set-token', status: st && st.kind, message: st && st.message });
    }
    const added = await runJs(win, `(async () => {
      const store = await import('./js/store.js?v=6');
      const d = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const t = store.addTask({ title: ${JSON.stringify(marker)}, groupId: 'g-work', date: d });
      return { id: t && t.id, count: store.getDb().tasks.length };
    })()`);
    log({ phase: 'add', marker, ...added });

    if (MODE === 'quit') {
      // 加完立刻退出：走真实的 app.quit() → before-quit → flush 路径，
      // 此时 1.2s 防抖还没触发，能验证"退出不丢改动"。
      await wait(150);
      log({ phase: 'quit', status: getStatus().kind, dirtyHint: 'debounce 未触发' });
      app.quit();
      return;
    }

    await wait(5000);
    log({ phase: 'after-push', status: getStatus() });
    app.exit(getStatus().kind === 'ok' ? 0 : 1);
    return;
  }

  app.exit(0);
}

module.exports = { attach(ctx) { main(ctx).catch((err) => { log({ phase: 'error', message: String(err && err.stack || err) }); ctx.app.exit(1); }); } };
