import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/parse.js';

test('parseAmount: 記号・カンマ・全角・マイナス', () => {
  assert.equal(P.parseAmount('¥1,200'), 1200);
  assert.equal(P.parseAmount('JP¥1,200.00'), 1200);
  assert.equal(P.parseAmount('１，２００円'), 1200);
  assert.equal(P.parseAmount('-500'), -500);
  assert.equal(P.parseAmount('－500'), -500);
  assert.equal(P.parseAmount('-'), null);
  assert.equal(P.parseAmount(''), null);
  assert.equal(P.parseAmount(null), null);
});

test('parseDate: ショートカットと CSV のいろいろな書き方', () => {
  assert.equal(P.parseDate('2026/12/19 10:30'), '2026-12-19T10:30');
  assert.equal(P.parseDate('2026/12/19'), '2026-12-19T00:00');
  assert.equal(P.parseDate('2026年12月19日 10:30'), '2026-12-19T10:30');
  assert.equal(P.parseDate('2026年12月19日(土) 午後3:05'), '2026-12-19T15:05');
  assert.equal(P.parseDate('2026/12/19 午前12:10'), '2026-12-19T00:10');
  assert.equal(P.parseDate('2026-12-19T10:30'), '2026-12-19T10:30');
  assert.equal(P.parseDate('20261219'), '2026-12-19T00:00');
  assert.equal(P.parseDate('２０２６/１２/１９ １０:３０'), '2026-12-19T10:30');
  assert.equal(P.parseDate('2026/02/31'), null);
  assert.equal(P.parseDate('セブン'), null);
  assert.equal(P.parseDate(''), null);
});

test('parseDate: 時差つき ISO 8601 は端末の時刻に直す', () => {
  const s = '2026-12-19T10:30:00+09:00';
  const expected = P.toLocalString(new Date(s));
  assert.equal(P.parseDate(s), expected);
  assert.equal(P.parseDate('2026-12-19T01:30:00Z'), P.toLocalString(new Date('2026-12-19T01:30:00Z')));
});

test('parseInbox: 4 項目・金額なし・説明行・読めない行', () => {
  const now = new Date(2026, 11, 19, 21, 0);
  const text = [
    '# 家計簿の記録ファイル',
    '2026/12/19 10:30|¥1,200|セブン-イレブン 渋谷店|楽天カード',
    '2026/12/19 12:00|860||PayPay',
    '2026/12/19 18:00||モバイルSuica|Suica',
    'こわれた行',
    '',
  ].join('\n');
  const items = P.parseInbox(text, now);
  assert.equal(items.length, 4);
  assert.deepEqual(
    { date: items[0].date, amount: items[0].amount, merchant: items[0].merchant, method: items[0].method },
    { date: '2026-12-19T10:30', amount: 1200, merchant: 'セブン-イレブン 渋谷店', method: '楽天カード' },
  );
  assert.equal(items[1].amount, 860);
  assert.equal(items[1].merchant, '');
  assert.equal(items[1].method, 'PayPay');
  assert.equal(items[2].amount, null);
  assert.equal(items[3].date, '2026-12-19T21:00');
  assert.match(items[3].memo, /読み取れなかった行/);
});

test('parseInbox: 同じ行が 2 回あっても別の記録として数える', () => {
  const line = '2026/12/19 10:30|150|自販機|Suica';
  const items = P.parseInbox(`${line}\n${line}\n`);
  assert.equal(items.length, 2);
  assert.notEqual(items[0].key, items[1].key);
  const again = P.parseInbox(`${line}\n${line}\n${line}\n`);
  assert.equal(again[0].key, items[0].key);
  assert.equal(again[1].key, items[1].key);
});

test('suggestCategory: 覚えた店 → 決まり文句 → なし', () => {
  const learned = P.learnCategory({}, 'パン屋さんA 本店', '外食');
  assert.equal(P.suggestCategory('パン屋さんA 本店', '', learned), '外食');
  assert.equal(P.suggestCategory('パン屋さんA 駅前店', '', learned), '外食');
  assert.equal(P.suggestCategory('ｾﾌﾞﾝｲﾚﾌﾞﾝ', ''), '食費');
  assert.equal(P.suggestCategory('スターバックス 渋谷', ''), '外食');
  assert.equal(P.suggestCategory('', 'モバイルSuica'), '交通');
  assert.equal(P.suggestCategory('セブン-イレブン', 'Suica'), '食費');
  assert.equal(P.suggestCategory('よくわからない店', ''), null);
  assert.equal(P.suggestCategory('ローソン', '', {}, ['外食']), null);
});

const PAYPAY_CSV = [
  '取引日,出金金額（円）,入金金額（円）,海外出金金額,通貨,変換レート（円）,利用国,取引内容,取引先,取引方法,支払い区分,利用者,取引番号',
  '2026/12/01 08:12:00,"1,200",-,-,-,-,-,支払い,セブン-イレブン 渋谷店,PayPay残高,-,-,0001',
  '2026/12/02 12:30:00,-,"5,000",-,-,-,-,チャージ,三井住友銀行,銀行口座,-,-,0002',
  '2026/12/03 19:45:00,880,-,-,-,-,-,支払い,すき家,PayPayカード,-,-,0003',
  '2026/12/04 09:00:00,300,-,-,-,-,-,送金,友だち,PayPay残高,-,-,0004',
].join('\r\n');

test('detectColumns: PayPay の取引履歴', () => {
  const rows = P.parseCSV(PAYPAY_CSV);
  const map = P.detectColumns(rows);
  assert.equal(map.headerRow, 0);
  assert.equal(map.date, 0);
  assert.equal(map.amount, 1);
  assert.equal(map.type, 7);
  assert.equal(map.merchant, 8);
  assert.equal(map.method, 9);
  assert.equal(map.source, 'PayPay');
});

test('csvCandidates: 入金は対象外、支払いと送金は候補', () => {
  const rows = P.parseCSV(PAYPAY_CSV);
  const map = P.detectColumns(rows);
  const c = P.csvCandidates(rows, map, { defaultMethod: 'PayPay' });
  assert.equal(c.length, 4);
  assert.deepEqual(c.map((x) => x.amount), [1200, null, 880, 300]);
  assert.equal(c[0].skip, '');
  assert.equal(c[0].merchant, 'セブン-イレブン 渋谷店');
  assert.equal(c[0].method, 'PayPay残高');
  assert.equal(c[0].date, '2026-12-01T08:12');
  assert.notEqual(c[1].skip, '');
  assert.equal(c[2].method, 'PayPayカード');
  assert.equal(c[3].skip, '');
});

test('detectColumns: カード明細（見出し前に前置きの行がある）', () => {
  const csv = [
    'カード名称,楽天カード',
    '',
    '利用日,利用店名・商品名,利用者,支払方法,利用金額,支払手数料,支払総額',
    '2026/12/05,ﾛｰｿﾝ ｼﾌﾞﾔ,本人,1回払い,540,0,540',
    '2026/12/06,ＰａｙＰａｙチャージ,本人,1回払い,3000,0,3000',
    '2026/12/07,ｱﾏｿﾞﾝ,本人,1回払い,-1200,0,-1200',
  ].join('\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.equal(map.headerRow, 1);
  assert.equal(map.date, 0);
  assert.equal(map.merchant, 1);
  assert.equal(map.amount, 4);
  assert.equal(map.method, 3);
  const c = P.csvCandidates(rows, map, { excludeCharge: true });
  assert.equal(c.length, 3);
  assert.equal(c[0].skip, '');
  assert.equal(c[0].merchant, 'ローソン シブヤ');
  assert.match(c[1].skip, /チャージ/);
  assert.match(c[2].skip, /返金/);
  const noExclude = P.csvCandidates(rows, map, { excludeCharge: false });
  assert.equal(noExclude[1].skip, '');
});

test('detectColumns: 見出しのない明細は中身から推測する', () => {
  const csv = [
    '山田 太郎 様,1234-****-****-5678,Visa',
    '2026/12/01,セブン-イレブン,1200,1,1,1200,',
    '2026/12/02,東京メトロ,180,1,1,180,',
    '2026/12/03,ユニクロ,3990,1,1,3990,',
  ].join('\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.equal(map.date, 0);
  assert.equal(map.merchant, 1);
  assert.equal(map.amount, 2);
  assert.equal(map.headerRow, 0);
  const c = P.csvCandidates(rows, map);
  assert.deepEqual(c.map((x) => x.amount), [1200, 180, 3990]);
});

test('parseCSV: 引用符・改行入りの欄・タブ区切り', () => {
  const rows = P.parseCSV('a,"b,c","d ""e"""\r\n1,"2\n3",4\n');
  assert.deepEqual(rows, [['a', 'b,c', 'd "e"'], ['1', '2\n3', '4']]);
  const tsv = P.parseCSV('日付\t金額\n2026/12/01\t100\n');
  assert.deepEqual(tsv, [['日付', '金額'], ['2026/12/01', '100']]);
});

test('classifyCandidates: 取り込み済み・対象外・記録済みと同じ（1 対 1）・新規', () => {
  const existing = [
    { id: 'a', date: '2026-12-01T08:12', amount: 1200 },
    { id: 'b', date: '2026-12-03T23:50', amount: 150 },
  ];
  const cands = [
    { key: 'k1', date: '2026-12-01T00:00', amount: 1200, skip: '' },
    { key: 'k2', date: '2026-12-04T00:00', amount: 150, skip: '' },
    { key: 'k3', date: '2026-12-04T00:00', amount: 150, skip: '' },
    { key: 'k4', date: '2026-12-06T00:00', amount: 999, skip: '' },
    { key: 'k5', date: '2026-12-06T00:00', amount: 0, skip: '出金なし' },
    { key: 'k6', date: '2026-12-07T00:00', amount: 10, skip: '' },
  ];
  const out = P.classifyCandidates(cands, existing, new Set(['k6']));
  assert.deepEqual(out.map((c) => c.status), ['dup', 'dup', 'new', 'new', 'skip', 'imported']);
  assert.equal(out[0].dupOf, 'a');
  assert.equal(out[1].dupOf, 'b');
});

test('summarize: 月の合計、未確認は別の棟', () => {
  const txs = [
    { date: '2026-12-01T10:00', amount: 1000, category: '食費', status: 'confirmed' },
    { date: '2026-12-02T10:00', amount: 500, category: '食費', status: 'confirmed' },
    { date: '2026-12-03T10:00', amount: 2000, category: '交通', status: 'confirmed' },
    { date: '2026-12-04T10:00', amount: 300, category: '', status: 'pending' },
    { date: '2026-12-05T10:00', amount: null, category: '', status: 'pending' },
    { date: '2026-11-30T10:00', amount: 9999, category: '食費', status: 'confirmed' },
  ];
  const s = P.summarize(txs, '2026-12');
  assert.equal(s.total, 3800);
  assert.equal(s.count, 4);
  assert.deepEqual(s.byCategory.map((g) => [g.name, g.amount, g.count]), [['交通', 2000, 1], ['食費', 1500, 2], ['未確認', 300, 1]]);
});

test('shiftMonth: 年をまたぐ', () => {
  assert.equal(P.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(P.shiftMonth('2026-12', 1), '2027-01');
});

test('PayPay の実データの種類: 期限切れ・獲得・受け取り・送金・併用払い', () => {
  const csv = [
    '\uFEFF取引日,出金金額（円）,入金金額（円）,海外出金金額,通貨,変換レート（円）,利用国,取引内容,取引先,取引方法,支払い区分,利用者,取引番号',
    '2026/12/18 13:54:53,650,-,-,-,-,-,支払い,社員食堂 - カフェ,PayPay残高,-,-,1',
    '2026/12/17 10:00:00,"2,460",-,-,-,-,-,支払い,ドラッグストアA,"PayPayポイント (1,276円), PayPay残高 (1,184円)",-,-,2',
    '2026/12/16 10:00:00,"1,000",-,-,-,-,-,送った金額,友だちA,PayPay残高,-,-,3',
    '2026/12/15 10:00:00,-,500,-,-,-,-,受け取った金額,友だちB,PayPay残高,-,-,4',
    '2026/12/14 10:00:00,-,12,-,-,-,-,ポイント、残高の獲得,PayPay,PayPayポイント,-,-,5',
    '2026/12/13 10:00:00,30,-,-,-,-,-,期間限定ポイントの期限切れ,PayPay,PayPayポイント,-,-,6',
    '2026/12/12 10:00:00,-,"5,000",-,-,-,-,チャージ,○○銀行,○○銀行 *****00,-,-,7',
  ].join('\r\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.equal(map.source, 'PayPay');
  const c = P.csvCandidates(rows, map, { defaultMethod: 'PayPay' });
  assert.deepEqual(c.map((x) => x.skip === ''), [true, true, true, false, false, false, false]);
  assert.equal(c[1].method, 'PayPay（ポイント＋残高）');
  assert.equal(c[1].amount, 2460);
  assert.equal(c[5].skip, 'ポイントの期限切れ');
  const noTransfer = P.csvCandidates(rows, map, { excludeTransfer: true });
  assert.equal(noTransfer[2].skip, '人への送金');
  assert.equal(P.suggestCategory(c[0].merchant, c[0].method), '外食');
});

test('カード明細の店名: 小さいカナ・横線・AP/QP の違いをそろえる', () => {
  assert.equal(P.normMerchant('AP/QP/フアミリーマート'), P.normMerchant('ファミリーマート'));
  assert.equal(P.normMerchant('ﾀﾘｰｽﾞｺｰﾋｰ'), P.normMerchant('タリ-ズコ-ヒ-'));
  assert.equal(P.suggestCategory('AP/QP/フアミリーマート', ''), '食費');
  assert.equal(P.suggestCategory('タリ-ズコ-ヒ-', ''), '外食');
  assert.equal(P.suggestCategory('AP/QP/ダイソ-', ''), '日用品');
  assert.equal(P.suggestCategory('ホテルABC 本館', ''), '旅行');
  assert.equal(P.suggestCategory('NETFLIX.COM', ''), '趣味・娯楽');
  const learned = P.learnCategory({}, 'AP/QP/ラーメン太郎 駅前店', '外食');
  assert.equal(P.suggestCategory('ラーメン太郎 本店', '', learned), '外食');
});

test('カード明細: 確定情報つきの見出し形式', () => {
  const csv = [
    '"確定情報","お支払日","ご利用店名（海外ご利用店名／海外都市名）","ご利用日","支払回数","何回目","ご利用金額（円）","現地通貨額・通貨名称・換算レート"',
    '"","","【山田　太郎　様】","","","","",""',
    '"確定","2026年9月10日","ＡＰ／ＱＰ／ローソン","2026年8月5日","　１","","530",""',
    '"確定","2026年9月10日","ﾃｽﾄｼｮｳﾃﾝ","2026年8月14日","　１","","4,950",""',
    '"確定","2026年9月10日","テスト返品","2026年8月15日","　１","","-1,000",""',
  ].join('\r\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.deepEqual([map.date, map.amount, map.merchant], [3, 6, 2]);
  assert.equal(map.cardName, '');
  const c = P.csvCandidates(rows, map, { defaultMethod: 'クレジットカード' });
  assert.deepEqual(c.map((x) => [x.date, x.amount, x.skip]), [
    ['2026-08-05T00:00', 530, ''], ['2026-08-14T00:00', 4950, ''], ['2026-08-15T00:00', -1000, '返金・マイナス'],
  ]);
  assert.equal(P.suggestCategory(c[0].merchant, ''), '食費');
});

test('カード明細: 見出しのない形式とカード名・投資の積立', () => {
  const csv = [
    '山田　太郎　様,1234-56**-****-****,テストカードＶＩＳＡ（ＮＬ）',
    '2026/11/10,テスト電鉄,1300,１,１,1300,',
    '2026/11/12,ＸＹＺ証券投信積立サ－ビス（翌月買付分）,30000,１,１,30000,',
    '2026/11/05,TEST SHOP (CITY ),320,１,１,320,10.00　CNY　20.000　01 01',
    ',,,,,31620,',
  ].join('\r\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.deepEqual([map.date, map.merchant, map.amount], [0, 1, 2]);
  assert.equal(map.cardName, 'テストカードVISA(NL)');
  const c = P.csvCandidates(rows, map, { defaultMethod: map.cardName });
  assert.equal(c.length, 3);
  assert.equal(c[0].method, 'テストカードVISA(NL)');
  assert.equal(c[1].skip, '');
  assert.equal(P.suggestCategory(c[1].merchant, ''), '投資');
  assert.equal(P.csvCandidates(rows, map, { excludeInvestment: true })[1].skip, '投資・積立');
  assert.equal(P.suggestCategory(c[0].merchant, ''), '交通');
});

test('カード明細: 未確定の形式（ご本人・支払月つき）', () => {
  const csv = [
    "2026/12/13,テスト商店,ご本人,1回払い,,'27/01,3000,3000,,,,,",
    "2026/12/1,Ｑｏｏ１０,ご本人,1回払い,,'27/01,4080,4080,,,,,",
  ].join('\n');
  const rows = P.parseCSV(csv);
  const map = P.detectColumns(rows);
  assert.deepEqual([map.date, map.merchant, map.amount], [0, 1, 6]);
  const c = P.csvCandidates(rows, map);
  assert.deepEqual(c.map((x) => [x.date, x.amount, x.merchant]), [['2026-12-13T00:00', 3000, 'テスト商店'], ['2026-12-01T00:00', 4080, 'Qoo10']]);
});

test('情報: ネットのサービス・サブスクを振り分ける', () => {
  for (const m of ['ANTHROPIC* CLAUDE SUB / SAN FRANCISCO', 'OPENAI *CHATGPT SUBSCR / OPENAI.COM', 'GOOGLE*COLAB', 'OPENROUTER INC / OPENROUTER.AI', 'APPLE.COM/JP', 'CLAUDE.AI SUBSCRIPTION']) {
    assert.equal(P.suggestCategory(m, ''), '情報', m);
  }
  assert.equal(P.suggestCategory('ソフトバンク', ''), '通信');
  assert.equal(P.suggestCategory('ローソン', ''), '食費');
});

test('分類の追加: 前の版の一覧に旅行・情報を「その他」の前へ足す', () => {
  const old = [{ name: '食費', emoji: '🍙' }, { name: 'おやつ', emoji: '🍰' }, { name: 'その他', emoji: '📦' }];
  assert.deepEqual(P.withAddedCategories(old).map((c) => c.name), ['食費', 'おやつ', '情報', '旅行', '投資', 'その他']);
  const already = P.withAddedCategories(old);
  assert.equal(P.withAddedCategories(already), already);
  // 版 2 で旅行を自分で消した人には、版 3 の投資だけを足す
  assert.deepEqual(P.withAddedCategories(old, 2).map((c) => c.name), ['食費', 'おやつ', '投資', 'その他']);
  assert.equal(P.withAddedCategories(old, 3), old);
});

test('「その他」の振り分け直し: その他として覚えた店の記憶は使わない', () => {
  const txs = [
    { id: '1', status: 'confirmed', category: 'その他', merchant: 'OPENAI *CHATGPT', method: '' },
    { id: '2', status: 'confirmed', category: 'その他', merchant: 'よくわからない店', method: '' },
    { id: '3', status: 'confirmed', category: '外食', merchant: 'GOOGLE*COLAB', method: '' },
    { id: '4', status: 'pending', category: '', merchant: 'GOOGLE*COLAB', method: '' },
    { id: '5', status: 'confirmed', category: 'その他', merchant: '行きつけの店', method: '' },
  ];
  let learned = P.learnCategory({}, 'OPENAI *CHATGPT', 'その他');
  learned = P.learnCategory(learned, '行きつけの店', '外食');
  const moves = P.regroupFallback(txs, learned);
  assert.deepEqual(moves.map(([t, c]) => [t.id, c]), [['1', '情報'], ['5', '外食']]);
});

test('海外の店・試験・送金などの推定', () => {
  assert.equal(P.suggestCategory('RISTORANTE TEST / MILANO', ''), '外食');
  assert.equal(P.suggestCategory('BRASSERIE ABC / LYON', ''), '外食');
  assert.equal(P.suggestCategory('HOSTEL20 / LYON', ''), '旅行');
  assert.equal(P.suggestCategory('WEIXIN*BEIJING RAIL TR', ''), '交通');
  assert.equal(P.suggestCategory('UBR* PENDING.UBER.COM', ''), '交通');
  assert.equal(P.suggestCategory('UBER EATS', ''), '外食');
  assert.equal(P.suggestCategory('アイテイーパスポートシケン', ''), '教育・本');
  assert.equal(P.suggestCategory('テスト温泉 湯けむりの庄', ''), '趣味・娯楽');
  assert.equal(P.suggestCategory('スパゲッティ屋', ''), null);
  assert.equal(P.suggestCategory('友だちA', 'PayPay残高', {}, null, '送った金額'), '交際費');
  assert.equal(P.suggestCategory('友だちA', 'PayPay残高'), null);
});

test('スエヒロは食費', () => {
  assert.equal(P.suggestCategory('AP/QP/ギンザスエヒロ テストテン', ''), '食費');
  assert.equal(P.suggestCategory('銀座スエヒロ', ''), '食費');
  const moves = P.regroupFallback([{ id: '1', status: 'confirmed', category: 'その他', merchant: 'AP/QP/ギンザスエヒロ テストテン', method: '' }], P.learnCategory({}, 'AP/QP/ギンザスエヒロ テストテン', 'その他'));
  assert.deepEqual(moves.map(([t, c]) => [t.id, c]), [['1', '食費']]);
});

test('証券会社は投資（カナ表記も）', () => {
  assert.equal(P.suggestCategory('ＴＥＳＴ証券投信積立サ－ビス', ''), '投資');
  assert.equal(P.suggestCategory('ﾃｽﾄｼｮｳｹﾝ', ''), '投資');
  assert.equal(P.suggestCategory('TEST SECURITIES CO', ''), '投資');
  assert.equal(P.suggestCategory('テスト銀行', ''), null);
});

test('investmentFixes: 証券会社の記録と記憶を投資に直す（金額は変えない）', () => {
  const txs = [
    { id: '1', status: 'confirmed', category: 'その他', merchant: 'ＴＥＳＴ証券投信積立', method: '', amount: 30000 },
    { id: '2', status: 'confirmed', category: '投資', merchant: 'ＴＥＳＴ証券', method: '', amount: 100 },
    { id: '3', status: 'confirmed', category: '外食', merchant: 'テスト食堂', method: '', amount: 900 },
    { id: '4', status: 'pending', category: '', merchant: 'ＴＥＳＴ証券', method: '', amount: 5 },
  ];
  const learned = P.learnCategory({}, 'ＴＥＳＴ証券投信積立', 'その他');
  const { moves, learned: next } = P.investmentFixes(txs, learned);
  assert.deepEqual(moves.map(([t, c]) => [t.id, c]), [['1', '投資']]);
  assert.equal(P.suggestCategory('ＴＥＳＴ証券投信積立', '', next), '投資');
  assert.equal(learned[Object.keys(learned)[0]], 'その他'); // 元の記憶は書き換えない
  // 投資の分類を消している人には何もしない
  assert.equal(P.investmentFixes(txs, learned, ['食費', 'その他']).moves.length, 0);
});
