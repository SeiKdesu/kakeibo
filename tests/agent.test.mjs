import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../js/agent.js';

const today = new Date(2026, 11, 20); // 2026-12-20
const CATS = ['食費', '外食', '交通', '趣味・娯楽', '旅行', '投資', 'その他'];
const reply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }] });

test('parsePeriod: 月・日・範囲・言葉', () => {
  const p = (s) => A.parsePeriod(s, today);
  assert.deepEqual([p('11月のテスト').from, p('11月のテスト').to], ['2026-11-01', '2026-11-30']);
  assert.equal(p('2月の分').from, '2026-02-01');
  assert.equal(p('2025年2月の分').to, '2025-02-28');
  assert.deepEqual([p('12月1日から15日').from, p('12月1日から15日').to], ['2026-12-01', '2026-12-15']);
  assert.deepEqual([p('８/１０〜８/２０').from, p('８/１０〜８/２０').to], ['2026-08-10', '2026-08-20']);
  assert.deepEqual([p('12/25~1/5').from, p('12/25~1/5').to], ['2025-12-25', '2026-01-05']);
  assert.deepEqual([p('8月から10月').from, p('8月から10月').to], ['2026-08-01', '2026-10-31']);
  assert.equal(p('11月3日のテスト').to, '2026-11-03');
  assert.deepEqual([p('先月').from, p('先月').to], ['2026-11-01', '2026-11-30']);
  assert.equal(p('今月').from, '2026-12-01');
  assert.equal(p('先々月').from, '2026-10-01');
  assert.equal(p('きのう').from, '2026-12-19');
  assert.deepEqual([p('先週').from, p('先週').to], ['2026-12-07', '2026-12-13']);
  assert.equal(p('今年').from, '2026-01-01');
  assert.equal(p('去年').to, '2025-12-31');
  assert.equal(p('2025年').from, '2025-01-01');
  assert.equal(p('セブン-イレブンは食費'), null);
  assert.equal(p('13月'), null);
});

test('matchText: ひらがな・カタカナ・半角・記号の違いを無視', () => {
  assert.ok(A.matchText('AP/QP/ギンザスエヒロ テストテン').includes(A.matchText('ぎんざすえひろ')));
  assert.ok(A.matchText('ｾﾌﾞﾝ-ｲﾚﾌﾞﾝ').includes(A.matchText('セブンイレブン')));
  assert.ok(A.matchText('ＴＥＳＴ証券').includes(A.matchText('test証券')));
});

test('readAiReply: 形を確かめ、文にない条件は捨てる', () => {
  const r = A.readAiReply(reply({ store: 'テスト証券', method: '', category_now: 'その他', new_category: '投資' }), CATS, '先月のテスト証券は投資');
  assert.deepEqual(r, { store: 'テスト証券', method: '', categoryNow: '', newCategory: '投資' });
  const r2 = A.readAiReply(reply({ store: 'スタバ', method: '', category_now: '食費', new_category: '外食' }), CATS, 'スタバはごはんじゃなくて外食');
  assert.equal(r2.categoryNow, '食費');
  const r3 = A.readAiReply(reply({ store: '', method: 'タクシー', category_now: '', new_category: '交通' }), CATS, 'タクシーは交通');
  assert.deepEqual([r3.store, r3.method], ['タクシー', '']);
  const r4 = A.readAiReply(reply({ store: '架空の店', method: 'PayPay', category_now: '', new_category: '交通' }), CATS, 'PayPayの分は交通');
  assert.deepEqual([r4.store, r4.method], ['', 'PayPay']);
  assert.throws(() => A.readAiReply(reply({ store: '', method: '', category_now: '', new_category: '存在しない' }), CATS, 'x'), /変更先/);
  assert.throws(() => A.readAiReply({ choices: [{ message: { content: 'こんにちは' } }] }, CATS, 'x'), /読めません/);
  assert.throws(() => A.readAiReply({}, CATS, 'x'), /読めません/);
});

test('aiRequestBody: 送るのは一文と分類の名前だけ', () => {
  const body = A.aiRequestBody('11月のセブンは食費', CATS);
  const sent = JSON.stringify(body);
  assert.ok(sent.includes('11月のセブンは食費'));
  assert.equal(body.model, A.AI_MODEL);
  assert.deepEqual(body.response_format.json_schema.schema.properties.new_category.enum, CATS);
  assert.ok(!('max_tokens' in body));
  assert.equal(A.aiMessages('あ'.repeat(500), CATS).at(-1).content.length, A.AI_MAX_TEXT);
});

const txs = [
  { id: '1', status: 'confirmed', date: '2026-11-03 12:00', amount: 500, merchant: 'ｾﾌﾞﾝ-ｲﾚﾌﾞﾝ テスト店', method: 'カードA', category: 'その他' },
  { id: '2', status: 'confirmed', date: '2026-12-01 09:00', amount: 700, merchant: 'セブン-イレブン テスト店', method: 'PayPay', category: 'その他' },
  { id: '3', status: 'confirmed', date: '2026-11-10 09:00', amount: 300, merchant: 'セブン-イレブン テスト店', method: 'PayPay', category: '食費' },
  { id: '4', status: 'pending', date: '2026-11-11 09:00', amount: 900, merchant: 'セブン-イレブン テスト店', method: 'PayPay', category: '' },
  { id: '5', status: 'confirmed', date: '2026-11-12 09:00', amount: 1200, merchant: 'テスト食堂', method: 'PayPay', category: '' },
];

test('findTargets: 期間・お店・支払い方法・いまの分類で選ぶ', () => {
  const ids = (plan) => A.findTargets(txs, { newCategory: '食費', ...plan }).map((t) => t.id);
  assert.deepEqual(ids({ from: '2026-11-01', to: '2026-11-30', store: 'セブン' }), ['1']); // 3 はもう食費、4 は未確認
  assert.deepEqual(ids({ store: 'せぶん' }), ['1', '2']);
  assert.deepEqual(ids({ method: 'paypay' }), ['2', '5']);
  assert.deepEqual(ids({ categoryNow: 'その他', from: '2026-11-01', to: '2026-11-30' }), ['1', '5']); // 分類なしは「その他」
  assert.equal(A.hasCondition({ newCategory: '食費' }), false);
  assert.equal(A.hasCondition({ newCategory: '食費', store: ' ' }), false);
  assert.equal(A.hasCondition({ newCategory: '食費', store: 'セブン' }), true);
});

test('withCategory: 分類だけを変え、金額などは変えない', () => {
  const before = txs.slice(0, 2);
  const after = A.withCategory(before, '食費', 123);
  assert.deepEqual(after.map((t) => [t.category, t.amount, t.date, t.merchant, t.updatedAt]), [['食費', 500, '2026-11-03 12:00', 'ｾﾌﾞﾝ-ｲﾚﾌﾞﾝ テスト店', 123], ['食費', 700, '2026-12-01 09:00', 'セブン-イレブン テスト店', 123]]);
  assert.equal(before[0].category, 'その他'); // 元の記録は書き換えない
  assert.throws(() => A.assertOnlyCategoryChanged(before[0], { ...before[0], amount: 1 }), /amount/);
  assert.throws(() => A.assertOnlyCategoryChanged(before[0], { ...before[0], extra: 1 }), /extra/);
  assert.doesNotThrow(() => A.assertOnlyCategoryChanged(before[0], { ...before[0], category: '外食', updatedAt: 9 }));
});
