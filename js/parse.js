// 家計簿の「読み取り・判定」だけをまとめた純粋な関数。
// 画面や保存には触れないので、Node のテストからもそのまま読み込める。

export const DEFAULT_CATEGORIES = [
  { name: '食費', emoji: '🍙' },
  { name: '外食', emoji: '🍜' },
  { name: '日用品', emoji: '🧴' },
  { name: '交通', emoji: '🚃' },
  { name: '趣味・娯楽', emoji: '🎮' },
  { name: '衣服・美容', emoji: '👕' },
  { name: '交際費', emoji: '🎁' },
  { name: '医療', emoji: '🏥' },
  { name: '通信', emoji: '📱' },
  { name: '情報', emoji: '💻' },
  { name: '住まい・光熱', emoji: '🏠' },
  { name: '教育・本', emoji: '📚' },
  { name: '旅行', emoji: '🧳' },
  { name: '投資', emoji: '📈' },
  { name: 'その他', emoji: '📦' },
];

export const DEFAULT_METHODS = ['現金', 'PayPay', 'クレジットカード', 'Apple Pay', 'Suica・交通系IC', 'その他'];

export const FALLBACK_CATEGORY = 'その他';
export const PENDING_LABEL = '未確認';

const pad = (n) => String(n).padStart(2, '0');

export function nfkc(s) {
  return String(s ?? '').normalize('NFKC');
}

// 日時は端末のローカル時刻で 'YYYY-MM-DDTHH:mm' の文字列として持つ。
export function toLocalString(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function monthKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function dayKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}

export function parseLocal(s) {
  const [date, time = '00:00'] = String(s).split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mi] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mi || 0);
}

// 「¥1,200」「1,200円」「JP¥1,200.00」「-500」などから整数の円を取り出す。
export function parseAmount(input) {
  if (input == null) return null;
  const s = nfkc(input).trim();
  if (!s) return null;
  const negative = /^[-−▲△]/.test(s) || /^\(.*\)$/.test(s);
  const m = s.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Math.round(Number(m[0]));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

function build(y, mo, d, hh = 0, mi = 0) {
  const Y = Number(y), M = Number(mo), D = Number(d), H = Number(hh), Mi = Number(mi);
  if (![Y, M, D, H, Mi].every(Number.isFinite)) return null;
  if (Y < 2000 || Y > 2100 || M < 1 || M > 12 || D < 1 || D > 31 || H < 0 || H > 23 || Mi < 0 || Mi > 59) return null;
  const dt = new Date(Y, M - 1, D, H, Mi);
  if (dt.getMonth() !== M - 1 || dt.getDate() !== D) return null;
  return toLocalString(dt);
}

function to24(hour, ampm) {
  let H = Number(hour);
  if (!ampm) return H;
  const pm = /午後|pm/i.test(ampm);
  if (pm && H < 12) H += 12;
  if (!pm && H === 12) H = 0;
  return H;
}

const TIME_PART = String.raw`(?:\s*(午前|午後|AM|PM)?\s*(\d{1,2})[:時](\d{1,2})?(?::\d{2})?分?\s*(AM|PM)?)?`;
const SLASH_DATE = new RegExp(String.raw`^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?:\s*\([^)]*\))?` + TIME_PART, 'i');
const KANJI_DATE = new RegExp(String.raw`^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:\s*\([^)]*\))?` + TIME_PART, 'i');

// ショートカットの日付（ISO 8601 / 2026/12/19 10:30 / 2026年12月19日 10:30）や
// CSV の日付（2026/12/19、20261219 など）を 'YYYY-MM-DDTHH:mm' にそろえる。
export function parseDate(input) {
  if (input == null) return null;
  const s = nfkc(input).trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?/i);
  if (m) {
    if (m[7] && m[4] != null) {
      const zone = m[7].toUpperCase() === 'Z' ? 'Z' : m[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
      const dt = new Date(`${m[1]}-${pad(m[2])}-${pad(m[3])}T${pad(m[4])}:${m[5]}:${m[6] || '00'}${zone}`);
      if (!Number.isNaN(dt.getTime())) return toLocalString(dt);
    }
    return build(m[1], m[2], m[3], m[4] ?? 0, m[5] ?? 0);
  }

  m = s.match(SLASH_DATE) || s.match(KANJI_DATE);
  if (m) {
    const hasTime = m[5] != null;
    const hour = hasTime ? to24(m[5], m[4] || m[7]) : 0;
    return build(m[1], m[2], m[3], hour, hasTime ? (m[6] ?? 0) : 0);
  }

  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return build(m[1], m[2], m[3]);

  const t = Date.parse(s.replace(/\s+at\s+/i, ' '));
  if (Number.isFinite(t)) {
    const dt = new Date(t);
    if (dt.getFullYear() >= 2000 && dt.getFullYear() <= 2100) return toLocalString(dt);
  }
  return null;
}

// ---------- 分類の自動推定 ----------

// カード明細は「ファミリーマート」を「フアミリーマート」、「タリーズ」を「タリ-ズ」のように書くので、
// 小さいカナを大きく、カナの後ろの横線を「ー」にそろえてから比べる。
const SMALL_KANA = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ッ: 'ツ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ', ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };
export function foldKana(s) {
  return nfkc(s)
    .replace(/[ァィゥェォッャュョヮヵヶぁぃぅぇぉっゃゅょゎ]/g, (c) => SMALL_KANA[c])
    .replace(/([ァ-ヺー])[-‐‑–—―−]/g, '$1ー')
    .replace(/([ァ-ヺー])[-‐‑–—―−]/g, '$1ー');
}

// Apple Pay などで明細の店名の前に付く「AP/QP/」「AP/」「ID/」を外す。
const PAY_PREFIX = /^(?:(?:ap|qp|id|gp)\/)+/i;

export function normMerchant(s) {
  return foldKana(s).toLowerCase().replace(PAY_PREFIX, '').replace(/\s+/g, ' ').trim();
}

// 「セブン-イレブン 渋谷店」は「セブン-イレブン」でも覚える。
export function merchantKeys(s) {
  const full = normMerchant(s);
  if (!full) return [];
  const keys = [full];
  const first = full.split(' ')[0];
  if (first && first !== full && first.length >= 2) keys.push(first);
  return keys;
}

export function learnCategory(learned, merchant, category) {
  const next = { ...learned };
  for (const k of merchantKeys(merchant)) next[k] = category;
  return next;
}

// 証券会社への支払い・積立（SBI証券、楽天証券、マネックス証券など）。カナ表記の「ショウケン」も拾う。
const INVEST_RE = /証券|ショウケン|securities|マネックス|monex|投信|投資信託|積立|つみたて|nisa|ideco|イデコ/i;

// カード明細の半角カナは NFKC で全角になるので、全角だけで書けばよい。
const RULES = [
  [INVEST_RE, '投資'],
  [/セブン-?イレブン|seven-?eleven|7-eleven|ローソン|lawson|ファミリーマート|ファミマ|familymart|ミニストップ|ministop|デイリーヤマザキ|ニューデイズ|newdays|セイコーマート|ポプラ|コストコ|costco|スエヒロ/i, '食費'],
  [/イオン|aeon|西友|seiyu|イトーヨーカドー|ヨーカドー|まいばすけっと|業務スーパー|supermarket|supermercato|carrefour|lidl|monoprix|boulangerie|bakery|オーケー|成城石井|マルエツ|サミット|ヤオコー|ベルク|ロピア|ライフ|コープ|生協|スーパー|マーケット|ベーカリー/i, '食費'],
  [/マクドナルド|mcdonald|スターバックス|starbucks|ドトール|doutor|タリーズ|tully|コメダ|すき家|吉野家|松屋|なか卯|サイゼリヤ|ガスト|ジョナサン|デニーズ|くら寿司|スシロー|はま寿司|ケンタッキー|モスバーガー|ミスタードーナツ|丸亀|日高屋|大戸屋|カフェ|cafe|coffee|コーヒー|レストラン|食堂|ショクドウ|居酒屋|ラーメン|らーめん|うどん|焼肉|焼鳥|焼き鳥|ヤキトリ|寿司|もんじゃ|お好み焼|ゴンチャ|gong ?cha|オオトヤ|マルガメ|ダイニング|dining|uber ?eats|出前館|wolt|ristorante|restaurant|brasserie|bistro|trattoria|osteria|pizzeria|ロイヤルホスト|珈琲|麺|モンジャ|やきとり|中華|チュウカ|鍋|ナベドコロ|ダイニー|dinii|meituan/i, '外食'],
  [/suica|pasmo|icoca|manaca|toica|kitaca|sugoca|nimoca|はやかけん|^jr|jr東日本|jr東海|jr西日本|鉄道|電鉄|メトロ|地下鉄|バス|タクシー|taxi|新幹線|駐車|パーキング|eneos|出光|コスモ石油|ガソリン|高速道路|スカイライナー|京成|京急|小田急|オダキユ|東急|阪急電|阪神電|近鉄|名鉄|羽田|成田空港|空港|jal\d|日本航空|全日空|didi|\bflix|s\.ride|go タクシー|uber(?! ?eats)|ubr\*|\brail|railway|trenitalia|italo|sncf|\bmetro/i, '交通'],
  [/ホテル|hotel|旅館|宿|オヤド|東横イン|トウヨコイン|toyoko|booking\.com|ブッキング|楽天トラベル|ラクテントラベル|じゃらん|agoda|airbnb|expedia|リゾート|resort|hostel|ホステル|willer|ウィラー|travel|トラベル/i, '旅行'],
  [/マツモトキヨシ|マツキヨ|ウエルシア|ツルハ|スギ薬局|ココカラ|サンドラッグ|クリエイト|ドラッグ|ダイソー|daiso|qoo10|キューテン|amazon|アマゾン|ららぽーと|ショッピングカン|ヤフーショッピング|yahoo!ショッピング|line ?ec|ラインイーシー|楽天市場|セリア|キャンドゥ|ニトリ|無印|muji|ロフト|loft|ハンズ|ホームセンター|カインズ|コーナン|ビックカメラ|ヨドバシ/i, '日用品'],
  [/ユニクロ|uniqlo|ジーユー|zara|h&m|しまむら|美容|ヘア|サロン|ネイル|コスメ|理容/i, '衣服・美容'],
  [/docomo|ドコモ|kddi|softbank|ソフトバンク|楽天モバイル|ahamo|povo|linemo|ワイモバイル|y!mobile|uqモバイル|nuro|光回線|プロバイダ/i, '通信'],
  [/anthropic|claude\.ai|openai|chatgpt|google ?\*|google (one|cloud|workspace|play)|colab|openrouter|github|gitlab|\baws\b|amazon web services|azure|microsoft|notion|adobe|figma|cursor|dropbox|evernote|zoom\.us|slack|canva|perplexity|deepl|icloud|apple\.com\/jp|xserver|エックスサーバー|さくらインターネット|conoha|お名前\.com|ドメイン/i, '情報'],
  [/電力|でんき|電気料金|ガス料金|東京ガス|大阪ガス|水道|家賃|管理費/i, '住まい・光熱'],
  [/病院|クリニック|医院|歯科|調剤|薬局/i, '医療'],
  [/university|college|試験|シケン|学会|ガッカイ|ucertify|coursera|書店|ブックオフ|紀伊國屋|丸善|ジュンク堂|蔦屋|tsutaya|kindle|udemy/i, '教育・本'],
  [/netflix|spotify|apple\.com\/bill|itunes|nintendo|任天堂|playstation|steam|映画|シネマ|カラオケ|温泉|源泉|湯けむり|銭湯|サウナ|ゲーム|youtube|dazn|hulu|u-next|abema/i, '趣味・娯楽'],
];

const FOLDED_RULES = RULES.map(([re, cat]) => [new RegExp(foldKana(re.source), re.flags), cat]);

// 版ごとに新しく増えた分類。前の版から使っている人の分類一覧にも、「その他」の前に足す。
// 自分で消した分類が戻らないよう、まだ受け取っていない版の分だけを足す。
export const ADDED_CATEGORIES = { 2: ['旅行', '情報'], 3: ['投資'] };
export const CATEGORY_VERSION = 3;
export function withAddedCategories(categories, fromVersion = 1) {
  const names = new Set(categories.map((c) => c.name));
  const wanted = Object.entries(ADDED_CATEGORIES).filter(([v]) => Number(v) > fromVersion).flatMap(([, list]) => list);
  const add = DEFAULT_CATEGORIES.filter((c) => wanted.includes(c.name) && !names.has(c.name));
  if (!add.length) return categories;
  const others = categories.filter((c) => c.name !== FALLBACK_CATEGORY);
  const fallback = categories.filter((c) => c.name === FALLBACK_CATEGORY);
  return [...others, ...add, ...fallback];
}

// 「その他」で確定した記録を、店名の決まり文句や自分で覚えさせた分類で振り分け直す。
// 「その他」として覚えた店の記憶は使わない。戻り値は [記録, 新しい分類] の組。
export function regroupFallback(txs, learned = {}, valid = null) {
  const useful = Object.fromEntries(Object.entries(learned).filter(([, v]) => v !== FALLBACK_CATEGORY));
  const out = [];
  for (const t of txs) {
    if (t.status !== 'confirmed' || t.category !== FALLBACK_CATEGORY) continue;
    const next = suggestCategory(t.merchant, t.method, useful, valid, t.memo);
    if (next && next !== FALLBACK_CATEGORY) out.push([t, next]);
  }
  return out;
}

// 証券会社などの記録で「投資」以外になっているものを「投資」に移す（一度だけ使う）。
// 投資の分類ができる前に取り込んだ記録や、ほかの分類で覚えてしまった店の記憶を直す。
// 戻り値: { moves: [記録, '投資'] の組, learned: 直した記憶 }
const FOLDED_INVEST = new RegExp(foldKana(INVEST_RE.source), INVEST_RE.flags);
export const looksLikeInvestment = (merchant) => FOLDED_INVEST.test(normMerchant(merchant));
export function investmentFixes(txs, learned = {}, valid = null) {
  const target = '投資';
  if (valid && !valid.includes(target)) return { moves: [], learned };
  const moves = txs.filter((t) => t.status === 'confirmed' && t.category !== target && looksLikeInvestment(t.merchant)).map((t) => [t, target]);
  let next = learned;
  for (const [k, v] of Object.entries(learned)) {
    if (v !== target && FOLDED_INVEST.test(k)) {
      if (next === learned) next = { ...learned };
      next[k] = target;
    }
  }
  return { moves, learned: next };
}

// まず自分で確定した店の記憶、なければ店名の決まり文句から分類を推定する。
// hint: CSV の「取引内容」など（PayPay の「送った金額」なら人への送金として交際費をすすめる）。
export function suggestCategory(merchant, method, learned = {}, valid = null, hint = '') {
  const ok = (c) => Boolean(c) && (!valid || valid.includes(c));
  for (const k of merchantKeys(merchant)) if (ok(learned[k])) return learned[k];
  if (hint && isTransfer(hint) && ok('交際費')) return '交際費';
  const text = `${normMerchant(merchant)} ${normMerchant(method)}`.trim();
  if (!text) return null;
  for (const [re, cat] of FOLDED_RULES) if (re.test(text) && ok(cat)) return cat;
  return null;
}

// ---------- ショートカットの記録ファイル（inbox.txt） ----------
// 1 行 = 1 件: 日時|金額|お店|支払い方法 。'#' で始まる行は説明なので読み飛ばす。
export function parseInbox(text, now = new Date()) {
  const items = [];
  const seen = new Map();
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (const original of lines) {
    const line = nfkc(original).trim();
    if (!line || line.startsWith('#')) continue;
    const count = (seen.get(line) || 0) + 1;
    seen.set(line, count);
    const f = line.split('|').map((x) => x.trim());
    let date = parseDate(f[0]);
    let amount = f.length > 1 ? parseAmount(f[1]) : null;
    let merchant = f.length > 4 ? f.slice(2, -1).join('|') : (f[2] || '');
    let method = f.length > 4 ? f[f.length - 1] : (f[3] || '');
    let memo = '';
    if (!date) {
      date = toLocalString(now);
      memo = `読み取れなかった行: ${original.trim()}`;
      if (f.length < 2) {
        amount = parseAmount(line);
        merchant = '';
        method = '';
      }
    }
    if (amount != null && amount <= 0) amount = null;
    items.push({ key: `inbox:${line}#${count}`, date, amount, merchant, method, memo });
  }
  return items;
}

// ---------- CSV（PayPay の取引履歴・カード明細） ----------

export function parseCSV(text) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const head = s.split(/\r?\n/, 5).join('\n');
  const delim = (head.match(/\t/g) || []).length > (head.match(/,/g) || []).length ? '\t' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') { inQuotes = true; continue; }
    if (c === delim) { row.push(field); field = ''; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const headerText = (s) => nfkc(s).replace(/\s+/g, '').toLowerCase();

const COLUMN_SPECS = {
  date: { keys: ['取引日', '利用日', 'ご利用日', '利用年月日', 'ご利用年月日', '取引日時', '日付', '年月日', 'date'], exclude: /支払日|引落|請求|締|予定/ },
  amount: { keys: ['出金金額', '利用金額', 'ご利用金額', 'お支払金額', '支払金額', '支払総額', '金額', 'amount'], exclude: /入金|海外|手数料|残高|ポイント|繰越|請求額|レート|回数/ },
  type: { keys: ['取引内容'], exclude: null },
  method: { keys: ['取引方法', '支払方法', '支払い方法', 'お支払方法'], exclude: /区分/ },
  merchant: { keys: ['取引先', '利用店名・商品名', '利用店名', 'ご利用店名', 'ご利用先', '利用先', '店名', '加盟店', '摘要', '内容', '明細', 'description', 'merchant'], exclude: /方法|区分/ },
};

function pickColumn(header, spec, used) {
  const cells = header.map(headerText);
  const usable = (i) => !used.has(i) && !(spec.exclude && spec.exclude.test(cells[i]));
  const tests = [(c, k) => c === k, (c, k) => c.startsWith(k), (c, k) => c.includes(k)];
  for (const test of tests) {
    for (const key of spec.keys) {
      const k = headerText(key);
      const i = cells.findIndex((c, idx) => usable(idx) && test(c, k));
      if (i >= 0) return i;
    }
  }
  return -1;
}

const looksLikeDate = (v) => /^\d{4}[/\-.年]\d{1,2}/.test(nfkc(v).trim());

// 見出し行を探して、日付・金額・お店などの列を当てる。見出しがなければ中身から推測する。
export function detectColumns(rows) {
  const limit = Math.min(rows.length, 30);
  for (let r = 0; r < limit; r++) {
    const header = rows[r];
    const used = new Set();
    const date = pickColumn(header, COLUMN_SPECS.date, used);
    if (date < 0) continue;
    used.add(date);
    const amount = pickColumn(header, COLUMN_SPECS.amount, used);
    if (amount < 0) continue;
    used.add(amount);
    const type = pickColumn(header, COLUMN_SPECS.type, used);
    if (type >= 0) used.add(type);
    const method = pickColumn(header, COLUMN_SPECS.method, used);
    if (method >= 0) used.add(method);
    const merchant = pickColumn(header, COLUMN_SPECS.merchant, used);
    const cells = header.map(headerText);
    const isPayPay = cells.some((c) => c.startsWith('出金金額')) && cells.includes('取引先');
    return { headerRow: r, date, amount, merchant, type, method, source: isPayPay ? 'PayPay' : '', cardName: findCardName(rows, r) };
  }
  const guess = guessColumns(rows);
  if (guess) guess.cardName = findCardName(rows, guess.headerRow);
  return guess;
}

// 見出しより前の行（「三井住友カードVISA(NL)」など）からカードの名前を探す。カード番号は拾わない。
function findCardName(rows, headerRow) {
  for (let r = 0; r <= Math.min(headerRow, 9); r++) {
    const cells = (rows[r] || []).map((c) => nfkc(c).trim());
    for (let i = cells.length - 1; i >= 0; i--) {
      const c = cells[i];
      if (/\d{4}/.test(c) || /名称|番号|様$/.test(c)) continue;
      if (/カード|visa|master|jcb|amex|american express|diners/i.test(c) && c.length <= 30) return c;
    }
  }
  return '';
}

function guessColumns(rows) {
  const sample = rows.slice(0, 200);
  const width = Math.max(0, ...sample.map((r) => r.length));
  const stats = [];
  for (let c = 0; c < width; c++) {
    let dates = 0, nums = 0, texts = 0, sum = 0;
    for (const r of sample) {
      const v = nfkc(r[c] ?? '').trim();
      if (!v) continue;
      if (looksLikeDate(v) && parseDate(v)) dates++;
      else if (/^[-−]?[¥\\]?[\d,]+(\.\d+)?円?$/.test(v)) { nums++; sum += Math.abs(parseAmount(v) || 0); }
      else texts++;
    }
    stats.push({ c, dates, nums, texts, avg: nums ? sum / nums : 0 });
  }
  const best = [...stats].sort((a, b) => b.dates - a.dates)[0];
  if (!best || best.dates === 0) return null;
  const date = best.c;
  const firstData = rows.findIndex((r) => looksLikeDate(r[date] ?? '') && parseDate(r[date]));
  const amountCol = stats.filter((s) => s.c !== date && s.nums >= best.dates * 0.6 && s.avg >= 10).sort((a, b) => a.c - b.c)[0];
  const merchantCol = stats.filter((s) => s.c !== date && s.texts >= best.dates * 0.6).sort((a, b) => a.c - b.c)[0];
  return {
    headerRow: firstData - 1,
    date,
    amount: amountCol ? amountCol.c : -1,
    merchant: merchantCol ? merchantCol.c : -1,
    type: -1,
    method: -1,
    source: '',
  };
}

// PayPay の「PayPayポイント (1,276円), PayPay残高 (1,184円)」のような併用払いを短くする。
export function tidyMethod(method) {
  const m = String(method ?? '').trim();
  if (/^PayPay/i.test(m) && /,/.test(m) && /ポイント/.test(m) && /残高/.test(m)) return 'PayPay（ポイント＋残高）';
  return m;
}

// 取引の種類から、支出として数えない行の理由を返す（数えるなら ''）。
const NOT_SPENDING = [
  [/期限切れ|失効/, 'ポイントの期限切れ'],
  [/入金|受け取|受取|返金|取消|取り消し|キャッシュバック|付与|獲得|還元/, '入金・返金'],
];
export const isTransfer = (type) => /送った|送金|^送る/.test(type);
// カードで払う投資信託の積立などは、使ったお金ではなく資産の移動。
export const isInvestment = (text) => FOLDED_INVEST.test(normMerchant(text));

// CSV の各行を取り込み候補にする。入金・返金・チャージなどは「対象外」として理由をつける。
// excludeTransfer: PayPay の「送った金額」（人への送金）を除くかどうか。
export function csvCandidates(rows, map, { excludeCharge = true, excludeTransfer = false, excludeInvestment = false, defaultMethod = '' } = {}) {
  const out = [];
  if (!map || map.date < 0 || map.amount < 0) return out;
  const seen = new Map();
  for (let r = Math.max(0, map.headerRow + 1); r < rows.length; r++) {
    const row = rows[r];
    const date = parseDate(row[map.date]);
    if (!date) continue;
    const raw = row.map((x) => nfkc(x).trim()).join('\u001f');
    const count = (seen.get(raw) || 0) + 1;
    seen.set(raw, count);
    const pick = (i) => (i >= 0 ? nfkc(row[i] ?? '').trim() : '');
    const amount = parseAmount(row[map.amount]);
    const merchant = pick(map.merchant);
    const type = pick(map.type);
    const method = tidyMethod(pick(map.method)) || defaultMethod;
    let skip = '';
    const notSpending = type ? NOT_SPENDING.find(([re]) => re.test(type)) : null;
    if (notSpending) skip = notSpending[1];
    else if ((amount == null || amount === 0) && /チャージ/.test(type)) skip = 'チャージ（残高への入金）';
    else if (amount == null || amount === 0) skip = '出金なし（入金など）';
    else if (amount < 0) skip = '返金・マイナス';
    else if (excludeCharge && /チャージ/.test(`${type} ${merchant}`)) skip = 'チャージ（二重に数えないため）';
    else if (excludeTransfer && isTransfer(type)) skip = '人への送金';
    else if (excludeInvestment && isInvestment(`${type} ${merchant}`)) skip = '投資・積立';
    out.push({ key: `csv:${raw}#${count}`, date, amount, merchant: merchant || type, method, type, skip });
  }
  return out;
}

const dayNumber = (s) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

// 取り込み済みの行、対象外の行、すでに記録した支払い（同じ金額で前後 1 日以内）を見分ける。
// 記録済みとの対応は 1 対 1 なので、同じ日に同じ金額を 2 回払っても片方は「新規」になる。
export function classifyCandidates(cands, existing, importedKeys) {
  const used = new Set();
  return cands.map((c) => {
    if (importedKeys.has(c.key)) return { ...c, status: 'imported' };
    if (c.skip) return { ...c, status: 'skip' };
    let best = null;
    let bestDiff = Infinity;
    const cd = dayNumber(c.date);
    for (const t of existing) {
      if (used.has(t.id) || t.amount !== c.amount) continue;
      const diff = Math.abs(dayNumber(t.date) - cd);
      if (diff <= 1 && diff < bestDiff) { best = t; bestDiff = diff; }
    }
    if (best) {
      used.add(best.id);
      return { ...c, status: 'dup', dupOf: best.id };
    }
    return { ...c, status: 'new' };
  });
}

// ---------- 集計 ----------

export function summarize(txs, month) {
  const list = txs.filter((t) => t.date.startsWith(month) && Number.isFinite(t.amount) && t.amount > 0);
  const groups = new Map();
  let total = 0;
  for (const t of list) {
    total += t.amount;
    const name = t.status === 'pending' ? PENDING_LABEL : (t.category || FALLBACK_CATEGORY);
    const g = groups.get(name) || { name, amount: 0, count: 0 };
    g.amount += t.amount;
    g.count += 1;
    groups.set(name, g);
  }
  const byCategory = [...groups.values()].sort((a, b) => b.amount - a.amount);
  return { total, count: list.length, byCategory };
}
