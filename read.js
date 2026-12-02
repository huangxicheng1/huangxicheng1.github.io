/* 加密可视化笔记的独立阅读页：不带站点页头，解封后整页就是文章自己的样子。
 * 只认 format === 'html' 的加密笔记；文字笔记仍然走 entry.html 的手册式阅读页。
 * 解密全部在本机浏览器完成，与 vault/secret.js 共用同一份口令与 salt。 */
(function () {
  'use strict';

  const doc = document.getElementById('readDoc');
  const lock = document.getElementById('readLock');
  const note = document.getElementById('readNote');

  const id = new URLSearchParams(location.search).get('id');

  function show(el) {
    for (const node of [doc, lock, note]) node.hidden = node !== el;
    document.body.classList.toggle('is-reading', el === doc);
  }
  function say(text) {
    note.replaceChildren();
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent = text;
    note.append(p);
    show(note);
  }

  function isHtmlDoc(text) { return /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(text); }

  /* srcdoc 里的文档没有真实地址，直接让它跳 #锚点会把这个文档整个换掉（正文消失）。
   * 所以锚点自己处理：拦截点击，用 scrollIntoView 滚动 —— 页面自带的 scroll-margin-top
   * 会照常生效，吸顶导航不会盖住标题。 */
  function jumpTo(hash, updateOuter) {
    const anchor = (hash || '').replace(/^#/, '');
    if (!anchor) return;
    let target = null;
    try { target = doc.contentDocument.getElementById(decodeURIComponent(anchor)); } catch { /* 编码异常就当没找到。 */ }
    if (!target) return;
    target.scrollIntoView({ block: 'start', inline: 'nearest' });
    if (updateOuter) {
      try { history.replaceState(null, '', '#' + anchor); } catch { /* 有些环境不允许改历史，忽略。 */ }
    }
  }

  function wireAnchors() {
    let inner;
    try { inner = doc.contentDocument; } catch { return; }
    if (!inner) return;

    inner.addEventListener('click', event => {
      const link = event.target && event.target.closest ? event.target.closest('a[href^="#"]') : null;
      if (!link) return;
      const hash = link.getAttribute('href');
      if (!hash || hash === '#') return;
      event.preventDefault();
      jumpTo(hash, true);
    });

    if (location.hash) jumpTo(location.hash, false);
  }

  function paint(text) {
    doc.srcdoc = text;
    show(doc);
  }

  function askPassword() {
    lock.replaceChildren();
    const panel = document.createElement('div');
    panel.className = 'lock-panel';

    const eyebrow = document.createElement('p');
    eyebrow.className = 'lock-eyebrow';
    eyebrow.textContent = 'SEALED FILE · 封存档案';
    const title = document.createElement('h1');
    title.className = 'lock-title';
    title.textContent = '这篇的正文是加密的';
    const lede = document.createElement('p');
    lede.className = 'lock-lede';
    lede.textContent = '输入口令解开这一页。解密全部在你本机浏览器完成，密钥不落地也不上传。';

    const form = document.createElement('form');
    form.className = 'lock-form';
    const input = document.createElement('input');
    input.className = 'lock-input';
    input.type = 'password';
    input.placeholder = '输入口令';
    input.autocomplete = 'current-password';
    input.spellcheck = false;
    input.setAttribute('aria-label', '封存档案口令');
    const submit = document.createElement('button');
    submit.className = 'lock-submit';
    submit.type = 'submit';
    submit.textContent = '解封 ↗';
    form.append(input, submit);

    const rememberLabel = document.createElement('label');
    rememberLabel.className = 'lock-remember';
    const rememberBox = document.createElement('input');
    rememberBox.type = 'checkbox';
    rememberLabel.append(rememberBox, document.createTextNode(' 在这台设备记住 30 天（存的是密钥，公用电脑别勾）'));

    const error = document.createElement('p');
    error.className = 'lock-error';
    error.setAttribute('role', 'alert');

    panel.append(eyebrow, title, lede, form, rememberLabel, error);
    lock.append(panel);
    show(lock);
    input.focus();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!input.value) return;
      submit.disabled = true;
      error.textContent = '正在解封…';
      const text = await window.SecretNotes.unlockWith(id, input.value, rememberBox.checked);
      submit.disabled = false;
      if (text === null) {
        error.textContent = '口令不对，这份档案解不开。';
        input.select();
        return;
      }
      error.textContent = '';
      if (!isHtmlDoc(text)) { location.replace('./entry.html?id=' + encodeURIComponent(id)); return; }
      paint(text);
    });
  }

  function start() {
    if (!id) { say('这一页需要一个 id 才能打开。'); return; }
    if (!window.SecretNotes || !window.SecretNotes.ready) { say('密封数据没有加载成功，刷新一下再试。'); return; }

    const meta = window.SecretNotes.meta.find(item => item.id === id);
    if (!meta) { say('找不到这一页。也许编号写错了，或者它还没有发布。'); return; }

    document.title = (meta.title || '阅读') + ' · Isaac’s life';

    window.SecretNotes.content(id).then(text => {
      if (text === null) { askPassword(); return; }
      if (!isHtmlDoc(text)) { location.replace('./entry.html?id=' + encodeURIComponent(id)); return; }
      paint(text);
    });
  }

  doc.addEventListener('load', wireAnchors);
  window.addEventListener('hashchange', () => jumpTo(location.hash, false));

  // 脚本是 defer，DOM 已就绪；SecretNotes 也在前面 deferred 加载，这里已可用。
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
