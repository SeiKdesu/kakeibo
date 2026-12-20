// 「11月のセブンは食費にして」のような一文から、分類をまとめて直すための道具。
//
// 安全のための約束:
// - AI（Sarashina）に送るのは、ユーザーが書いた一文と分類の名前だけ。支払いの記録は送らない。
// - AI が決めるのは「お店・支払い方法・いまの分類・変更先の分類」だけ。期間はこのファイルの決まりで読む。
// - 変えるのは分類だけ。金額・日付・お店などは変えない（withCategory と assertOnlyCategoryChanged で守る）。
import { nfkc, foldKana, FALLBACK_CATEGORY } from './parse.js';

export const AI_ENDPOINT = 'https://api.sarashina.ai/v1/chat/completions';
export const AI_MODEL = 'sarashina3-nano';
export const AI_MAX_TEXT = 200;

// ---------- AI への問い合わせ ----------

export function aiSchema(categories) {
  return {
    type: 'object',
    properties: {
      store: { type: 'string' },
      method: { type: 'string' },
      category_now: { type: 'string', enum: [...categories, ''] },
      new_category: { type: 'string', enum: categories },
    },
    required: ['store', 'method', 'category_now', 'new_category'],
    additionalProperties: false,
  };
}

const EXAMPLES = [
  ['11月のローソンは食費にして', { store: 'ローソン', method: '', category_now: '', new_category: '食費' }],
  ['その他になっている楽天証券は投資', { store: '楽天証券', method: '', category_now: 'その他', new_category: '投資' }],
  ['先月PayPayで払った分はぜんぶ交際費', { store: '', method: 'PayPay', category_now: '', new_category: '交際費' }],
  ['8月の外食は旅行中だったので旅行にする', { store: '', method: '', category_now: '外食', new_category: '旅行' }],
  ['先週のタクシーは交通', { store: 'タクシー', method: '', category_now: '', new_category: '交通' }],
  ['電気代の支払いは住まい・光熱', { store: '電気', method: '', category_now: '', new_category: '住まい・光熱' }],
];
function systemPrompt(categories) {
  return [
    'あなたは家計簿アプリの手伝いです。ユーザーの文から「どの支払いの分類を、どの分類に変えたいか」を読み取り、JSON だけを返します。',
    '- store: お店の名前、またはお店の名前に入っていそうな言葉（タクシー、積立、保険など）。文に書かれたとおりに。「で払った」「の支払い」などは含めない。なければ ""。',
    '- method: 支払いの手段（PayPay、Suica、カードの名前など）だけ。お店やサービスの種類は入れない。指定がなければ ""。',
    '- category_now: 文に「〜になっている」「〜じゃなくて」「〜は全部」と、いまの分類がはっきり書かれているときだけ。書かれていなければ必ず ""。',
    `- new_category: 変えたあとの分類。次の中から 1 つ: ${categories.join('、')}`,
    '- 期間（何月、先月など）と金額は書かない。分類以外は変えられない。',
  ].join('\n');
}

export function aiMessages(text, categories) {
  const valid = EXAMPLES.filter(([, a]) => categories.includes(a.new_category) && (!a.category_now || categories.includes(a.category_now)));
  const msgs = [{ role: 'system', content: systemPrompt(categories) }];
  for (const [q, a] of valid) {
    msgs.push({ role: 'user', content: q });
    msgs.push({ role: 'assistant', content: JSON.stringify(a) });
  }
  msgs.push({ role: 'user', content: String(text).slice(0, AI_MAX_TEXT) });
  return msgs;
}

export function aiRequestBody(text, categories) {
  return {
    model: AI_MODEL,
    temperature: 0,
    max_completion_tokens: 200,
    messages: aiMessages(text, categories),
    response_format: { type: 'json_schema', json_schema: { name: 'recategorize', strict: true, schema: aiSchema(categories) } },
  };
}

// AI の返事を読む。形が合わないものは使わない（AI の出力はそのまま信じない）。
export function readAiReply(body, categories, text = '') {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('AI の返事を読めませんでした');
  let obj;
  try {
    obj = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new Error('AI の返事を読めませんでした');
  }
  const str = (v) => (typeof v === 'string' ? nfkc(v).trim().slice(0, 40) : '');
  const newCategory = str(obj?.new_category);
  if (!categories.includes(newCategory)) throw new Error('変更先の分類を読み取れませんでした');
  // 文に書かれていない条件は、AI が付け足したものとして捨てる。
  const said = matchText(text);
  const inText = (v) => (v && said.includes(matchText(v)) ? v : '');
  const now = str(obj?.category_now);
  const categoryNow = categories.includes(now) && mentionsCategory(said, now) ? now : '';
  let store = inText(cleanStore(str(obj?.store)));
  let method = inText(str(obj?.method));
  // 「タクシー」のようにお店の種類が支払い方法に入ったときは、お店として扱う。
  if (method && !looksLikeMethod(method)) {
    if (!store) store = cleanStore(method);
    method = '';
  }
  return { store, method, categoryNow, newCategory };
}

const looksLikeMethod = (s) => /pay|suica|pasmo|icoca|カード|card|visa|master|jcb|amex|ダイナース|現金|クレジット|クレカ|残高|ポイント|^id$|quicpay|交通系|デビット|nanaco|waon|edy|口座|振込|引き落とし/i.test(nfkc(s));

// 分類の名前（またはよくある言いかえ）が文に出てくるか。said は matchText 済みの文。
const CATEGORY_WORDS = { 食費: ['ごはん', 'ご飯', '食べ物', '食料'], その他: ['そのた'], 日用品: ['日用'], 交際費: ['交際'] };
function mentionsCategory(said, cat) {
  const words = [cat, ...cat.split('・'), ...(CATEGORY_WORDS[cat] || [])].map(matchText).filter((w) => w.length >= 2);
  return words.some((w) => said.includes(w));
}

// 「セブンで払った分」→「セブン」のように、お店の名前の後ろについた言葉を外す。
export function cleanStore(s) {
  return s.replace(/(?:で|の)?(?:払った|支払った|買った|使った)?(?:分|もの|やつ|支払い|お金)?(?:は|を)?$/u, '').trim();
}

// ---------- 期間を読む ----------

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const fromDate = (d) => ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
const ok = (y, m, d = 1) => m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m);

// 年が書かれていない「11月」は、今日から見て直近の 11 月（未来の月なら去年）とする。
function guessYear(m, today, d = 1) {
  const y = today.getFullYear();
  return ymd(y, m, d) > fromDate(today) ? y - 1 : y;
}

// 文から期間を読む。読めなければ null（期間の指定なし = すべての期間）。
// 戻り値: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', label }
export function parsePeriod(rawText, today = new Date()) {
  const text = nfkc(rawText).replace(/[〜～~―‐−–]/g, '〜').replace(/\s+/g, '');
  const span = (y1, m1, d1, y2, m2, d2) => {
    if (!ok(y1, m1, d1) || !ok(y2, m2, d2)) return null;
    let from = ymd(y1, m1, d1);
    let to = ymd(y2, m2, d2);
    if (to < from) to = ymd(y2 + 1, m2, d2); // 12/25〜1/5 のように年をまたぐ
    return { from, to, label: `${from.replaceAll('-', '/')}〜${to.replaceAll('-', '/')}` };
  };
  const SEP = '(?:から|〜|-|ー)';
  const DAY = '(?:(\\d{4})年)?(\\d{1,2})[月/](\\d{1,2})日?';
  let m = text.match(new RegExp(`${DAY}${SEP}(?:(?:(\\d{4})年)?(\\d{1,2})[月/])?(\\d{1,2})日?`));
  if (m) {
    const m1 = Number(m[2]);
    const d1 = Number(m[3]);
    const y1 = m[1] ? Number(m[1]) : guessYear(m1, today, d1);
    const m2 = m[5] ? Number(m[5]) : m1;
    const y2 = m[4] ? Number(m[4]) : y1;
    const r = span(y1, m1, d1, y2, m2, Number(m[6]));
    if (r) return r;
  }
  m = text.match(/(?:(\d{4})年)?(\d{1,2})月(?:から|〜)(?:(\d{4})年)?(\d{1,2})月/);
  if (m) {
    const m1 = Number(m[2]);
    const m2 = Number(m[4]);
    const y1 = m[1] ? Number(m[1]) : guessYear(m1, today);
    const y2 = m[3] ? Number(m[3]) : (m2 < m1 ? y1 + 1 : y1);
    if (ok(y1, m1) && ok(y2, m2)) return { from: ymd(y1, m1, 1), to: ymd(y2, m2, lastDay(y2, m2)), label: `${y1}年${m1}月〜${y2}年${m2}月` };
  }
  m = text.match(new RegExp(DAY));
  if (m && (m[0].includes('日') || m[0].includes('/'))) {
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const y = m[1] ? Number(m[1]) : guessYear(mo, today, d);
    if (ok(y, mo, d)) return { from: ymd(y, mo, d), to: ymd(y, mo, d), label: `${y}年${mo}月${d}日` };
  }
  m = text.match(/(?:(\d{4})年)?(\d{1,2})月/);
  if (m) {
    const mo = Number(m[2]);
    const y = m[1] ? Number(m[1]) : guessYear(mo, today);
    if (ok(y, mo)) return { from: ymd(y, mo, 1), to: ymd(y, mo, lastDay(y, mo)), label: `${y}年${mo}月` };
  }
  const y0 = today.getFullYear();
  const m0 = today.getMonth() + 1;
  const monthBack = (n) => {
    const d = new Date(y0, m0 - 1 - n, 1);
    const yy = d.getFullYear();
    const mm = d.getMonth() + 1;
    return { from: ymd(yy, mm, 1), to: ymd(yy, mm, lastDay(yy, mm)), label: `${yy}年${mm}月` };
  };
  if (/先々月/.test(text)) return monthBack(2);
  if (/先月|前月/.test(text)) return monthBack(1);
  if (/今月/.test(text)) return monthBack(0);
  const dayBack = (n, label) => {
    const d = new Date(y0, m0 - 1, today.getDate() - n);
    return { from: fromDate(d), to: fromDate(d), label };
  };
  if (/一昨日|おととい/.test(text)) return dayBack(2, 'おととい');
  if (/昨日|きのう/.test(text)) return dayBack(1, 'きのう');
  if (/今日|きょう/.test(text)) return dayBack(0, 'きょう');
  const week = (n, label) => {
    const mon = new Date(y0, m0 - 1, today.getDate() - ((today.getDay() + 6) % 7) - 7 * n);
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
    return { from: fromDate(mon), to: fromDate(sun), label };
  };
  if (/先週/.test(text)) return week(1, '先週');
  if (/今週/.test(text)) return week(0, '今週');
  m = text.match(/(\d{4})年/);
  if (m) return { from: `${m[1]}-01-01`, to: `${m[1]}-12-31`, label: `${m[1]}年` };
  if (/去年|昨年/.test(text)) return { from: `${y0 - 1}-01-01`, to: `${y0 - 1}-12-31`, label: `${y0 - 1}年` };
  if (/今年/.test(text)) return { from: `${y0}-01-01`, to: `${y0}-12-31`, label: `${y0}年` };
  return null;
}

// ---------- 対象を選ぶ・分類を変える ----------

// ひらがな・カタカナ、全角・半角、大文字・小文字、空白や記号の違いを無視して比べるための形。
export function matchText(s) {
  const k = foldKana(nfkc(s ?? '')).replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  return k.toLowerCase().replace(/[\s・\-ー_.,'’*/]/g, '');
}

// plan: { from, to, store, method, categoryNow, newCategory }
// 確定済みの記録のうち、条件に合い、まだ変更先の分類になっていないものを返す。
export function findTargets(txs, plan) {
  const store = matchText(plan.store);
  const method = matchText(plan.method);
  return txs.filter((t) => {
    if (t.status !== 'confirmed') return false;
    const day = String(t.date).slice(0, 10);
    if (plan.from && day < plan.from) return false;
    if (plan.to && day > plan.to) return false;
    const cat = t.category || FALLBACK_CATEGORY;
    if (cat === plan.newCategory) return false;
    if (plan.categoryNow && cat !== plan.categoryNow) return false;
    if (store && !matchText(t.merchant).includes(store)) return false;
    if (method && !matchText(t.method).includes(method)) return false;
    return true;
  });
}

// 条件が何もないと全件が対象になるので、少なくとも 1 つは条件を求める。
export const hasCondition = (plan) => Boolean(plan.from || plan.to || matchText(plan.store) || matchText(plan.method) || plan.categoryNow);

// 分類だけを変えた新しい記録を返す。
export function withCategory(txs, category, now = Date.now()) {
  const out = txs.map((t) => ({ ...t, category, updatedAt: now }));
  txs.forEach((t, i) => assertOnlyCategoryChanged(t, out[i]));
  return out;
}

// 分類と更新時刻のほかに変わったところがあれば止める（金額などは絶対に変えない）。
export function assertOnlyCategoryChanged(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    if (k === 'category' || k === 'updatedAt') continue;
    if (!Object.is(before[k], after[k])) throw new Error(`分類以外（${k}）が変わろうとしたので止めました`);
  }
}
