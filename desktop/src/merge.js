'use strict';
/* 合并远端与本地的事务科数据。
 *
 * 规则（单人、多端，整文件 LWW 的改良版）：
 *   1. 以远端为底：远端独有的任务保留（避免"这台机器没有"被当成删除）。
 *   2. 同一 id：本地优先，但若远端 completedAt 更晚（另一台设备后来勾了），取远端。
 *   3. 本会话里删过的 id 一律从结果里去掉。
 *   4. 分组按 id 取并集。
 *   5. meta.updatedAt 由调用方在写回前刷新。
 *
 * 不修改入参，返回新对象。
 */

function taskKey(t) {
  return String((t && t.completedAt) || '');
}

function byId(list, out) {
  const m = out || new Map();
  for (const t of list || []) {
    if (t && t.id) m.set(t.id, t);
  }
  return m;
}

function mergeGroups(remote, local) {
  const seen = new Set();
  const out = [];
  for (const g of [...(local || []), ...(remote || [])]) {
    if (!g || !g.id || seen.has(g.id)) continue;
    seen.add(g.id);
    out.push(g);
  }
  return out;
}

/**
 * @param {object|null} remote 远端 db
 * @param {object} local 本地 db
 * @param {Set<string>} [deletedIds] 本会话删除过的任务 id
 * @returns {object} 合并后的 db
 */
function mergeDb(remote, local, deletedIds) {
  const del = deletedIds instanceof Set ? deletedIds : new Set(deletedIds || []);
  const localDb = local || {};
  const localTasks = Array.isArray(localDb.tasks) ? localDb.tasks : [];

  if (!remote || !Array.isArray(remote.tasks)) {
    // 没有远端：本地删掉的就真的删掉
    return {
      meta: { ...(localDb.meta || {}), version: 1 },
      groups: Array.isArray(localDb.groups) ? localDb.groups.slice() : [],
      tasks: localTasks.filter((t) => t && t.id && !del.has(t.id)).slice(),
    };
  }

  const merged = byId(remote.tasks);
  for (const t of localTasks) {
    if (!t || !t.id) continue;
    const base = merged.get(t.id);
    if (!base) {
      merged.set(t.id, t);
      continue;
    }
    // 本地优先；只有远端完成时间更晚时才让远端赢
    merged.set(t.id, taskKey(base) > taskKey(t) ? base : t);
  }
  for (const id of del) merged.delete(id);

  return {
    meta: { ...(remote.meta || {}), ...(localDb.meta || {}), version: 1 },
    groups: mergeGroups(remote.groups, localDb.groups),
    tasks: Array.from(merged.values()),
  };
}

/** 供托盘/统计用：未完成条数 */
function openCount(db) {
  return ((db && db.tasks) || []).filter((t) => t && !t.done).length;
}

module.exports = { mergeDb, openCount };
