'use strict';
/* 合并逻辑单测：node desktop/test/merge.test.js */
const assert = require('assert');
const { mergeDb, openCount } = require('../src/merge.js');

const G = [{ id: 'g-work', name: '工作', color: '#ff7500' }];
const t = (id, over) => ({ id, title: id, groupId: 'g-work', date: '2026-12-09', done: false, createdAt: '2026-12-09', completedAt: null, ...over });

let n = 0;
function it(name, fn) {
  try { fn(); n++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + e.message); process.exitCode = 1; }
}

console.log('merge.js');

it('远端为空：本地删掉的就不出现', () => {
  const out = mergeDb(null, { meta: {}, groups: G, tasks: [t('a'), t('b')] }, new Set(['a']));
  assert.deepStrictEqual(out.tasks.map((x) => x.id), ['b']);
  assert.deepStrictEqual(out.groups, G);
});

it('远端更新：保留远端独有的任务（不被本地视为删除）', () => {
  const out = mergeDb({ meta: { updatedAt: '2026-12-09T01:00:00Z' }, groups: G, tasks: [t('remote1'), t('same')] },
    { meta: { updatedAt: '2026-12-09T00:00:00Z' }, groups: G, tasks: [t('same'), t('local1')] });
  const ids = out.tasks.map((x) => x.id).sort();
  assert.deepStrictEqual(ids, ['local1', 'remote1', 'same']);
});

it('同一 id 冲突：本地优先（本地刚勾上）', () => {
  const out = mergeDb({ meta: {}, groups: G, tasks: [t('x', { done: false })] },
    { meta: {}, groups: G, tasks: [t('x', { done: true, completedAt: '2026-12-09T02:00:00Z' })] });
  assert.strictEqual(out.tasks.length, 1);
  assert.strictEqual(out.tasks[0].done, true);
});

it('同一 id 冲突：远端完成时间更晚 → 取远端', () => {
  const out = mergeDb({ meta: {}, groups: G, tasks: [t('x', { done: true, completedAt: '2026-12-09T05:00:00Z' })] },
    { meta: {}, groups: G, tasks: [t('x', { done: true, completedAt: '2026-12-09T02:00:00Z' })] });
  assert.strictEqual(out.tasks[0].completedAt, '2026-12-09T05:00:00Z');
});

it('本会话删除的 id 从合并结果里去掉（即使远端还在）', () => {
  const out = mergeDb({ meta: {}, groups: G, tasks: [t('gone'), t('keep')] },
    { meta: {}, groups: G, tasks: [t('keep')] }, new Set(['gone']));
  assert.deepStrictEqual(out.tasks.map((x) => x.id), ['keep']);
});

it('分组按 id 去重并集', () => {
  const out = mergeDb({ meta: {}, groups: [{ id: 'g-work', name: '工作', color: '#ff7500' }, { id: 'g-life', name: '生活', color: '#2e9e63' }], tasks: [] },
    { meta: {}, groups: G, tasks: [] });
  assert.deepStrictEqual(out.groups.map((g) => g.id), ['g-work', 'g-life']);
});

it('不修改入参', () => {
  const remote = { meta: {}, groups: G, tasks: [t('a')] };
  const local = { meta: {}, groups: G, tasks: [t('b')] };
  const before = JSON.stringify([remote, local]);
  mergeDb(remote, local);
  assert.strictEqual(JSON.stringify([remote, local]), before);
});

it('空种子不会被当成"删除远端一切"', () => {
  const remote = { meta: { updatedAt: '2026-12-01T00:00:00Z' }, groups: G, tasks: [t('a'), t('b')] };
  const empty = { meta: { updatedAt: '2026-12-09T00:00:00Z' }, groups: G, tasks: [] };
  const out = mergeDb(remote, empty);
  assert.deepStrictEqual(out.tasks.map((x) => x.id).sort(), ['a', 'b']);
});

it('openCount 只数未完成', () => {
  assert.strictEqual(openCount({ tasks: [t('a'), t('b', { done: true })] }), 1);
  assert.strictEqual(openCount(null), 0);
});

console.log(n + ' 项通过' + (process.exitCode ? '（有失败）' : ''));
