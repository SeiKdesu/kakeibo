import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBackup, parseBackupText, openBackup } from '../js/backup.js';

const payload = {
  tx: [{ id: '1', date: '2026-12-19T10:30', amount: 1200, merchant: 'セブン-イレブン', category: '食費', status: 'confirmed' }],
  kv: [{ k: 'learned', v: { 'セブン-イレブン': '食費' } }],
  imported: [{ key: 'inbox:x#1' }],
};

test('暗号化なしのバックアップはそのまま戻る', async () => {
  const text = await makeBackup(payload, '');
  const obj = parseBackupText(text);
  assert.equal(obj.encrypted, false);
  assert.deepEqual(await openBackup(obj, ''), payload);
});

test('暗号化ありは中身が読めず、正しいパスワードでだけ戻る', async () => {
  const text = await makeBackup(payload, 'correct horse');
  assert.ok(!text.includes('セブン'), '平文が含まれていない');
  const obj = parseBackupText(text);
  assert.equal(obj.encrypted, true);
  assert.deepEqual(await openBackup(obj, 'correct horse'), payload);
  await assert.rejects(() => openBackup(obj, 'wrong'), /パスワードが違います/);
  await assert.rejects(() => openBackup(obj, ''), /パスワードが必要です/);
});

test('ほかのファイルは受け付けない', () => {
  assert.throws(() => parseBackupText('hello'), /バックアップファイルではありません/);
  assert.throws(() => parseBackupText('{"format":"other"}'), /この家計簿のバックアップファイルではありません/);
});
