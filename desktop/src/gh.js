'use strict';
/* GitHub Contents API 客户端：只读写 todo-data/todo.json。 */

const OWNER = 'huangxicheng1';
const REPO = 'huangxicheng1.github.io';
const BRANCH = 'main';
const FILE_PATH = 'todo-data/todo.json';
const API_BASE = 'https://api.github.com';
const TIMEOUT_MS = 15000;

function headers(token) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'todo-desktop',
  };
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}

function errorFor(status) {
  if (status === 401) return '令牌无效或已过期';
  if (status === 403) return '令牌权限不足（需要 Contents 读写）';
  if (status === 404) return '仓库或文件不存在';
  return 'GitHub 返回 ' + status;
}

function b64decode(s) {
  return Buffer.from(String(s).replace(/\s/g, ''), 'base64').toString('utf8');
}

async function request(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return res;
}

/** 拉取远端。返回 { remote, sha }；文件不存在时两者都为 null。 */
async function fetchRemote(token) {
  const url = `${API_BASE}/repos/${OWNER}/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}&t=${Date.now()}`;
  const res = await request(url, { headers: headers(token) });
  if (res.status === 404) return { remote: null, sha: null };
  if (!res.ok) throw new Error(errorFor(res.status));
  const data = await res.json();
  let remote;
  try {
    remote = JSON.parse(b64decode(data.content));
  } catch (e) {
    throw new Error('远端文件不是合法 JSON');
  }
  if (!remote || !Array.isArray(remote.tasks)) throw new Error('远端数据缺少 tasks');
  return { remote, sha: data.sha };
}

/** 写回远端。返回新的 sha。 */
async function putRemote(db, token, sha, message) {
  const url = `${API_BASE}/repos/${OWNER}/${REPO}/contents/${FILE_PATH}`;
  const body = {
    message: message || 'todo-data: 桌面端同步',
    content: Buffer.from(JSON.stringify(db, null, 2), 'utf8').toString('base64'),
    branch: BRANCH,
  };
  if (sha) body.sha = sha;
  const res = await request(url, {
    method: 'PUT',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = new Error(errorFor(res.status));
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return (data.content && data.content.sha) || null;
}

module.exports = { fetchRemote, putRemote, FILE_PATH };
