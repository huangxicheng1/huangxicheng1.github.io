'use strict';
/* 令牌存储：优先用 Electron safeStorage（Windows 下走 DPAPI），
   不可用时退回同目录明文并标记，界面上会提示。 */

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

let file = null;

function filePath() {
  if (!file) file = path.join(app.getPath('userData'), 'settings.json');
  return file;
}

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(filePath(), 'utf8')) || {};
  } catch (e) {
    return {};
  }
}

function writeAll(obj) {
  fs.mkdirSync(path.dirname(filePath()), { recursive: true });
  const tmp = filePath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath());
}

function canEncrypt() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch (e) {
    return false;
  }
}

function getToken() {
  const data = readAll();
  if (!data.token) return null;
  try {
    if (data.enc && canEncrypt()) {
      return safeStorage.decryptString(Buffer.from(data.token, 'base64'));
    }
    return Buffer.from(data.token, 'base64').toString('utf8');
  } catch (e) {
    return null;
  }
}

function setToken(token) {
  const data = readAll();
  const clean = String(token || '').trim();
  if (!clean) {
    delete data.token;
    delete data.enc;
    writeAll(data);
    return { saved: false, encrypted: false };
  }
  const enc = canEncrypt();
  const buf = enc ? safeStorage.encryptString(clean) : Buffer.from(clean, 'utf8');
  data.token = buf.toString('base64');
  data.enc = enc;
  writeAll(data);
  return { saved: true, encrypted: enc };
}

function tokenHint(token) {
  const t = token === undefined ? getToken() : token;
  if (!t) return '';
  return t.slice(0, 4) + '····' + t.slice(-4);
}

module.exports = { getToken, setToken, tokenHint, canEncrypt, filePath };
