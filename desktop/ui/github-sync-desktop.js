/* 桌面端的 github-sync 实现：接口与网页版完全一致，内部改走主进程 IPC。
   主进程用 app:// 协议在请求 todo/js/github-sync.js 时替换成本文件，
   所以站点里的网页版代码一行都不用改。 */
import * as store from './store.js?v=6';

const D = window.todoDesktop;

let status = { kind: 'local', message: '', hasToken: false, hint: '', at: null };
const listeners = new Set();
let applyingRemote = false; // 采纳远端时的写回不当作本地修改

function emit() {
  for (const fn of [...listeners]) {
    try { fn(status); } catch (e) { /* 界面回调异常不影响同步 */ }
  }
}

if (D) {
  D.onStatus((s) => { status = s; emit(); });
  D.onReplace((db) => {
    applyingRemote = true;
    try { store.replaceDb(db); } finally { applyingRemote = false; }
  });
  D.onFocusAdd(focusQuickAdd);
}

function focusQuickAdd() {
  const input = document.querySelector('.td-quickadd input[type="text"], .td-quickadd input');
  if (!input) return;
  input.focus();
  if (typeof input.select === 'function') input.select();
}

export function getStatus() { return status; }

export function onStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function hasToken() { return !!status.hasToken; }

export function getTokenHint() { return status.hint || ''; }

export function setToken(value) {
  if (!D) return;
  D.setToken(String(value || '')).then((s) => { status = s; emit(); });
}

export function push() {
  if (!D) return;
  return D.push().then((s) => { status = s; emit(); return s; });
}

export function lastSyncText() {
  if (status.kind === 'local') return '尚未同步';
  if (!status.at) return '尚未同步';
  const diff = Date.now() - new Date(status.at).getTime();
  if (!isFinite(diff) || diff < 0) return '刚刚同步';
  if (diff < 60_000) return '刚刚同步';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前同步';
  const d = new Date(status.at);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 同步`;
}

export function schedulePush() {
  if (!D || applyingRemote) return;
  D.changed(store.getDb());
}

export function pullOnBoot() {
  if (!D) return;
  return D.boot(store.getDb()).then((s) => { status = s; emit(); return s; });
}

export function init() {
  if (!D) return;
  store.onChange(() => {
    if (applyingRemote) return;
    D.changed(store.getDb());
  });
  pullOnBoot();
}
