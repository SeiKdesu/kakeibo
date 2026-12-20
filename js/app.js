import * as P from './parse.js';
import * as db from './db.js';
import * as A from './agent.js';
import { makeBackup, parseBackupText, openBackup } from './backup.js';
import { renderCity, renderMonthBars, categoryColor } from './city.js';

export const APP_VERSION = '1.0.8';
const BACKUP_INTERVAL_DAYS = 30;
const TAB_TITLES = { home: '家計簿', pending: '未確認', history: '履歴', settings: '設定' };

const state = {
  tab: 'home',
  txs: [],
  categories: P.DEFAULT_CATEGORIES,
  methods: P.DEFAULT_METHODS,
  learned: {},
  meta: {},
  imported: new Set(),
  aiKey: '',
  historyMonth: P.monthKey(new Date()),
  historyMode: 'month',
  historyYear: String(new Date().getFullYear()),
  selectedCategory: null,
  drafts: new Map(),
};

// ---------- 小さな道具 ----------

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'css') for (const [name, val] of Object.entries(v)) el.style.setProperty(name, val);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (typeof v === 'boolean') el[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

const $ = (sel) => document.querySelector(sel);
const yen = (n) => `¥${Math.round(n || 0).toLocaleString('ja-JP')}`;
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const fmtDay = (s) => {
  const d = P.parseLocal(s);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
};
const fmtTime = (s) => s.slice(11, 16);
const fmtMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return m ? `${y}年${m}月` : `${y}年`;
};
const catNames = () => state.categories.map((c) => c.name);
const catInfo = (name) => state.categories.find((c) => c.name === name) || { name: name || P.FALLBACK_CATEGORY, emoji: '📦' };
const pendingList = () => state.txs.filter((t) => t.status === 'pending').sort((a, b) => b.date.localeCompare(a.date));
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

let toastTimer = 0;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- 保存 ----------

async function saveTxs(list) {
  await db.write(list.map((value) => ({ store: 'tx', type: 'put', value })));
  for (const t of list) {
    const i = state.txs.findIndex((x) => x.id === t.id);
    if (i >= 0) state.txs[i] = t;
    else state.txs.push(t);
  }
}

async function deleteTx(id) {
  await db.remove('tx', id);
  state.txs = state.txs.filter((t) => t.id !== id);
}

const saveKV = (k, v) => db.put('kv', { k, v });
const saveMeta = () => saveKV('meta', state.meta);
// 分類の一覧は「何版目の分類か」と一緒に保存する（消した分類が勝手に戻らないように）。
const CAT_VERSION = P.CATEGORY_VERSION;
const saveCategories = () => Promise.all([saveKV('categories', state.categories), saveKV('catVersion', CAT_VERSION)]);

async function learn(merchant, category) {
  if (!merchant || !category) return;
  state.learned = P.learnCategory(state.learned, merchant, category);
  await saveKV('learned', state.learned);
}

function suggestionFor(t) {
  return t.category || P.suggestCategory(t.merchant, t.method, state.learned, catNames(), t.memo);
}

// ---------- 画面の切り替え ----------

function render() {
  const view = $('#view');
  const builders = { home: viewHome, pending: viewPending, history: viewHistory, settings: viewSettings };
  view.replaceChildren(builders[state.tab]());
  $('#title').textContent = TAB_TITLES[state.tab];
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === state.tab);
  const count = pendingList().length;
  const badge = $('#badge');
  badge.hidden = count === 0;
  badge.textContent = count > 99 ? '99+' : String(count);
}

function go(tab) {
  state.tab = tab;
  state.selectedCategory = null;
  render();
  window.scrollTo({ top: 0 });
}

// ---------- ホーム ----------

function viewHome() {
  const now = new Date();
  const month = P.monthKey(now);
  const sum = P.summarize(state.txs, month);
  const today = P.dayKey(now);
  const todayTotal = state.txs.filter((t) => t.date.startsWith(today) && t.amount > 0).reduce((a, t) => a + t.amount, 0);
  const lastMonth = P.summarize(state.txs, P.shiftMonth(month, -1)).total;
  const pending = pendingList();

  const wrap = h('div', { class: 'stack' });
  if (!isStandalone()) {
    wrap.append(h('div', { class: 'banner warn' },
      h('span', { class: 'b-ic' }, '📲'),
      h('div', { class: 'b-body' },
        h('div', { class: 'b-title' }, 'ホーム画面に追加して使ってください'),
        h('div', { class: 'b-text' }, '共有ボタン →「ホーム画面に追加」。Safari で開いたこのページとホーム画面のアプリでは、データが別々に保存されます。'))));
  }

  wrap.append(h('section', { class: 'hero' },
    h('p', { class: 'hero-label' }, `${now.getMonth() + 1}月に使ったお金`),
    h('div', { class: 'hero-total' }, yen(sum.total)),
    h('div', { class: 'hero-meta' },
      h('span', { class: 'hero-chip' }, `今日 ${yen(todayTotal)}`),
      h('span', { class: 'hero-chip' }, `${sum.count} 件`),
      h('span', { class: 'hero-chip' }, `先月 ${yen(lastMonth)}`),
      h('button', { class: 'hero-chip', type: 'button', onclick: () => { state.historyMode = 'year'; state.historyYear = String(new Date().getFullYear()); go('history'); } }, `今年 ${yen(P.summarize(state.txs, String(new Date().getFullYear())).total)} ›`))));

  if (pending.length) {
    wrap.append(h('button', { class: 'banner pending', type: 'button', onclick: () => go('pending') },
      h('span', { class: 'b-ic' }, '📥'),
      h('div', { class: 'b-body' },
        h('div', { class: 'b-title' }, `未確認が ${pending.length} 件あります`),
        h('div', { class: 'b-text' }, '分類をタップすれば確定します')),
      h('span', { class: 'chev' }, '›')));
  }

  wrap.append(h('div', { class: 'keys' },
    h('button', { class: 'key', type: 'button', onclick: () => $('#pick-inbox').click() }, h('span', { class: 'ic' }, '📥'), '取り込み'),
    h('button', { class: 'key light', type: 'button', onclick: () => openEditor() }, h('span', { class: 'ic' }, '✍️'), '手で追加')));

  const last = state.meta.lastBackupAt || 0;
  if (state.txs.length && Date.now() - last > BACKUP_INTERVAL_DAYS * 86400000) {
    wrap.append(h('button', { class: 'banner', type: 'button', onclick: () => openBackupSheet() },
      h('span', { class: 'b-ic' }, '💾'),
      h('div', { class: 'b-body' },
        h('div', { class: 'b-title' }, last ? 'バックアップから 30 日たちました' : 'バックアップをまだ書き出していません'),
        h('div', { class: 'b-text' }, 'アプリを消すとデータも消えます。月に 1 回は書き出しておきましょう。')),
      h('span', { class: 'chev' }, '›')));
  }

  wrap.append(cityCard(sum, month, 'home'));
  wrap.append(recentCard());
  return wrap;
}

function cityGroups(sum) {
  return sum.byCategory.map((g) => {
    const pending = g.name === P.PENDING_LABEL;
    const info = pending ? { emoji: '🚧' } : catInfo(g.name);
    return { ...g, emoji: info.emoji, pending, color: categoryColor(g.name) };
  });
}

function cityCard(sum, month, id) {
  const groups = cityGroups(sum);
  const card = h('section', { class: 'card' });
  card.append(h('div', { class: 'card-head' },
    h('div', null,
      h('h2', { class: 'card-title' }, `${fmtMonth(month)}の街`),
      h('p', { class: 'card-sub' }, 'ビル 1 棟 = 1 つの分類。高さ = 使った金額')),
    h('span', { class: 'small faint' }, `${groups.length} 棟`)));

  const stage = h('div', { class: 'city-wrap' });
  const select = (name) => {
    state.selectedCategory = state.selectedCategory === name ? null : name;
    if (state.selectedCategory) openCategorySheet(name, month);
    render();
  };
  renderCity(stage, groups, { id, selected: state.selectedCategory, onSelect: select });
  card.append(stage);
  if (!groups.length) card.append(h('p', { class: 'city-empty' }, 'まだ記録がありません。支払いを記録すると、ここにビルが建ちます。'));
  if (groups.some((g) => g.pending)) card.append(h('p', { class: 'city-caption' }, '🚧 点線のビルは未確認（分類がまだ決まっていない支払い）'));

  if (groups.length) {
    const max = Math.max(...groups.map((g) => g.amount));
    const legend = h('ul', { class: 'legend' });
    for (const g of groups) {
      const pct = sum.total ? Math.round((g.amount / sum.total) * 100) : 0;
      const bar = h('i');
      bar.style.width = `${Math.max(3, (g.amount / max) * 100)}%`;
      legend.append(h('li', null,
        h('button', { type: 'button', class: state.selectedCategory === g.name ? 'selected' : '', css: { '--c': g.color }, onclick: () => (g.pending ? go('pending') : select(g.name)) },
          h('span', { class: `cube${g.pending ? ' pending' : ''}`, 'aria-hidden': 'true' }),
          h('div', null,
            h('div', { class: 'lg-name' }, `${g.emoji} ${g.name}`, h('span', { class: 'small faint' }, `  ${g.count} 件`)),
            h('div', { class: 'lg-bar' }, bar)),
          h('div', { class: 'lg-amt' }, yen(g.amount), h('small', null, `${pct}%`)))));
    }
    card.append(legend);
  }
  return card;
}

function txRow(t) {
  const pending = t.status === 'pending';
  const info = pending ? { emoji: '🚧', name: P.PENDING_LABEL } : catInfo(t.category);
  const color = categoryColor(pending ? P.PENDING_LABEL : info.name);
  const title = t.merchant || info.name;
  const sub = [fmtTime(t.date), pending ? '未確認' : info.name, t.method].filter(Boolean).join(' · ');
  return h('button', { class: 'row', type: 'button', onclick: () => openEditor(t) },
    h('span', { class: 'row-ic', css: { '--c': color } }, info.emoji),
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, title), h('div', { class: 'row-sub' }, sub)),
    h('div', { class: 'row-amt' }, t.amount ? yen(t.amount) : '¥—'));
}

function recentCard() {
  const recent = [...state.txs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const card = h('section', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, '最近の記録'),
      h('button', { class: 'link', type: 'button', onclick: () => go('history') }, 'すべて見る')));
  if (!recent.length) {
    card.append(h('p', { class: 'muted small' }, '「＋」から手で追加するか、「取り込み」でショートカットの記録を読み込みます。使い方は「設定」→「自動で記録する設定」にあります。'));
    return card;
  }
  const rows = h('div', { class: 'rows' });
  for (const t of recent) rows.append(h('div', null, h('div', { class: 'small faint' }, fmtDay(t.date)), txRow(t)));
  card.append(rows);
  return card;
}

// ---------- 未確認 ----------

function viewPending() {
  const list = pendingList();
  const wrap = h('div', { class: 'stack' });
  if (!list.length) {
    wrap.append(h('div', { class: 'card empty' },
      h('div', { class: 'e-ic' }, '🎉'),
      h('div', { class: 'e-title' }, '未確認はありません'),
      h('div', { class: 'e-text' }, 'ショートカットで記録した支払いは、ホームの「取り込み」でここに並びます。'),
      h('div', { class: 'keys', css: { 'margin-top': '16px' } },
        h('button', { class: 'key', type: 'button', onclick: () => $('#pick-inbox').click() }, '📥 取り込み'),
        h('button', { class: 'key light', type: 'button', onclick: () => go('home') }, 'ホームへ'))));
    return wrap;
  }
  const ready = list.filter((t) => t.amount > 0);
  wrap.append(h('div', { class: 'screen-head' },
    h('p', { class: 'muted small' }, `${list.length} 件。分類をタップすると、その分類で確定します。`),
    h('button', { class: 'key small ok', type: 'button', disabled: ready.length === 0, onclick: () => confirmAll(ready) }, `すべて確定（${ready.length}）`)));
  for (const t of list) wrap.append(pendingCard(t));
  return wrap;
}

function pendingCard(t) {
  const suggested = suggestionFor(t);
  const card = h('section', { class: 'card pcard' });
  let amountBox = null;
  let amountInput = null;
  if (t.amount > 0) {
    card.append(h('div', { class: 'pcard-top' },
      h('div', null,
        h('div', { class: 'pcard-title' }, t.merchant || '（お店の名前なし）'),
        h('div', { class: 'pcard-sub' }, [fmtDay(t.date), fmtTime(t.date), t.method].filter(Boolean).join(' · '))),
      h('div', { class: 'pcard-amt' }, yen(t.amount))));
  } else {
    amountInput = h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', placeholder: '金額を入力', 'aria-label': '金額', value: state.drafts.get(t.id) || '' });
    amountInput.addEventListener('input', () => state.drafts.set(t.id, amountInput.value));
    amountBox = h('label', { class: 'amount-input need' }, h('span', null, '¥'), amountInput);
    card.append(h('div', null,
      h('div', { class: 'pcard-title' }, t.merchant || '（お店の名前なし）'),
      h('div', { class: 'pcard-sub' }, [fmtDay(t.date), fmtTime(t.date), t.method, '金額が記録されていません'].filter(Boolean).join(' · '))));
    card.append(amountBox);
  }
  if (t.memo) card.append(h('div', { class: 'pcard-memo' }, t.memo));

  const chips = h('div', { class: 'chips scroll', role: 'group', 'aria-label': '分類を選んで確定' });
  const ordered = suggested ? [catInfo(suggested), ...state.categories.filter((c) => c.name !== suggested)] : state.categories;
  for (const c of ordered) {
    const isSuggest = c.name === suggested;
    chips.append(h('button', {
      class: `chip${isSuggest ? ' suggest' : ''}`,
      type: 'button',
      css: { '--c': categoryColor(c.name) },
      onclick: () => {
        let amount = t.amount;
        if (!(amount > 0)) {
          amount = P.parseAmount(amountInput?.value);
          if (!(amount > 0)) {
            toast('先に金額を入れてください');
            amountInput?.focus();
            return;
          }
        }
        confirmTx(t, c.name, amount);
      },
    }, `${c.emoji} ${c.name}`, isSuggest ? h('span', { class: 'tiny' }, ' おすすめ') : null));
  }
  card.append(chips);
  card.append(h('div', { class: 'pcard-actions' },
    h('button', { class: 'link', type: 'button', onclick: () => openEditor(t) }, '詳しく編集'),
    h('button', { class: 'link', type: 'button', css: { color: 'var(--danger)' }, onclick: () => removePending(t) }, '削除')));
  return card;
}

async function confirmTx(t, category, amount) {
  const next = { ...t, category, amount, status: 'confirmed', updatedAt: Date.now() };
  await saveTxs([next]);
  state.drafts.delete(t.id);
  await learn(next.merchant, category);
  toast(`${catInfo(category).emoji} ${category} で確定しました`);
  render();
}

async function confirmAll(list) {
  const now = Date.now();
  const next = list.map((t) => ({ ...t, category: suggestionFor(t) || P.FALLBACK_CATEGORY, status: 'confirmed', updatedAt: now }));
  await saveTxs(next);
  toast(`${next.length} 件を確定しました`);
  render();
}

async function removePending(t) {
  if (!window.confirm(`${t.merchant || 'この記録'}（${t.amount ? yen(t.amount) : '金額なし'}）を削除しますか？`)) return;
  await deleteTx(t.id);
  toast('削除しました');
  render();
}

// ---------- 履歴 ----------

function periodSwitch() {
  const pick = (mode) => { state.historyMode = mode; state.selectedCategory = null; render(); };
  return h('div', { class: 'seg', role: 'tablist', 'aria-label': '表示の単位' },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(state.historyMode === 'month'), class: state.historyMode === 'month' ? 'on' : '', onclick: () => pick('month') }, '月ごと'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(state.historyMode === 'year'), class: state.historyMode === 'year' ? 'on' : '', onclick: () => pick('year') }, '1 年'));
}

function viewYear() {
  const year = state.historyYear;
  const sum = P.summarize(state.txs, year);
  const now = new Date();
  const thisYear = String(now.getFullYear());
  const wrap = h('div', { class: 'stack' }, periodSwitch(), agentEntry());
  const elapsed = year === thisYear ? now.getMonth() + 1 : year < thisYear ? 12 : 0;
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    const s = P.summarize(state.txs, key);
    months.push({ key, label: `${m}月`, amount: s.total, count: s.count, future: m > elapsed });
  }
  const used = months.filter((m) => !m.future);
  const avg = used.length ? sum.total / used.length : 0;
  const peak = months.reduce((a, m) => (m.amount > a.amount ? m : a), months[0]);
  const shift = (d) => { state.historyYear = String(Number(year) + d); state.selectedCategory = null; render(); };
  wrap.append(h('div', { class: 'card month-nav' },
    h('button', { class: 'key small light', type: 'button', 'aria-label': '前の年', onclick: () => shift(-1) }, '‹'),
    h('div', { css: { 'text-align': 'center' } },
      h('div', { class: 'm-label' }, `${year}年`),
      h('div', { class: 'small muted' }, `${yen(sum.total)} · ${sum.count} 件`)),
    h('button', { class: 'key small light', type: 'button', 'aria-label': '次の年', disabled: year >= thisYear, onclick: () => shift(1) }, '›')));

  const openMonth = (key) => { state.historyMode = 'month'; state.historyMonth = key; state.selectedCategory = null; render(); };
  const chart = h('div', { class: 'bars-wrap' });
  renderMonthBars(chart, months, { selected: year === thisYear ? P.monthKey(now) : null, onSelect: openMonth });
  const list = h('ul', { class: 'legend month-list' });
  const max = Math.max(1, ...months.map((m) => m.amount));
  for (const m of months.filter((x) => !x.future).reverse()) {
    const bar = h('i');
    bar.style.width = `${Math.max(m.amount ? 3 : 0, (m.amount / max) * 100)}%`;
    list.append(h('li', null, h('button', { type: 'button', css: { '--c': '#5b7cff' }, onclick: () => openMonth(m.key) },
      h('span', { class: 'm-name' }, m.label),
      h('div', null, h('div', { class: 'lg-bar' }, bar)),
      h('div', { class: 'lg-amt' }, yen(m.amount), h('small', null, `${m.count} 件`)))));
  }
  wrap.append(h('section', { class: 'card' },
    h('div', { class: 'card-head' },
      h('div', null,
        h('h2', { class: 'card-title' }, '月ごとの支出'),
        h('p', { class: 'card-sub' }, '棒 1 本 = 1 か月。押すとその月を開きます'))),
    h('div', { class: 'year-stats' },
      h('div', null, h('small', null, '月の平均'), h('b', null, yen(avg))),
      h('div', null, h('small', null, 'いちばん多い月'), h('b', null, peak.amount ? `${peak.label} ${yen(peak.amount)}` : '—'))),
    chart, list));
  wrap.append(cityCard(sum, year, 'history-year'));
  return wrap;
}

function viewHistory() {
  if (state.historyMode === 'year') return viewYear();
  const month = state.historyMonth;
  const sum = P.summarize(state.txs, month);
  const wrap = h('div', { class: 'stack' }, periodSwitch(), agentEntry());
  const thisMonth = P.monthKey(new Date());
  wrap.append(h('div', { class: 'card month-nav' },
    h('button', { class: 'key small light', type: 'button', 'aria-label': '前の月', onclick: () => { state.historyMonth = P.shiftMonth(month, -1); state.selectedCategory = null; render(); } }, '‹'),
    h('div', { css: { 'text-align': 'center' } },
      h('div', { class: 'm-label' }, fmtMonth(month)),
      h('div', { class: 'small muted' }, `${yen(sum.total)} · ${sum.count} 件`)),
    h('button', { class: 'key small light', type: 'button', 'aria-label': '次の月', disabled: month >= thisMonth, onclick: () => { state.historyMonth = P.shiftMonth(month, 1); state.selectedCategory = null; render(); } }, '›')));

  wrap.append(cityCard(sum, month, 'history'));

  const list = state.txs.filter((t) => t.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
  const card = h('section', { class: 'card' }, h('h2', { class: 'card-title' }, '明細'));
  if (!list.length) card.append(h('p', { class: 'muted small' }, 'この月の記録はありません。'));
  let currentDay = '';
  let dayBox = null;
  for (const t of list) {
    const day = t.date.slice(0, 10);
    if (day !== currentDay) {
      currentDay = day;
      const total = list.filter((x) => x.date.startsWith(day)).reduce((a, x) => a + (x.amount || 0), 0);
      card.append(h('div', { class: 'day-head' }, h('span', null, fmtDay(t.date)), h('span', null, yen(total))));
      dayBox = h('div', { class: 'rows' });
      card.append(dayBox);
    }
    dayBox.append(txRow(t));
  }
  wrap.append(card);
  return wrap;
}

function openCategorySheet(name, month) {
  const list = state.txs
    .filter((t) => t.date.startsWith(month) && t.amount > 0 && (name === P.PENDING_LABEL ? t.status === 'pending' : t.status !== 'pending' && (t.category || P.FALLBACK_CATEGORY) === name))
    .sort((a, b) => b.date.localeCompare(a.date));
  const info = catInfo(name);
  const total = list.reduce((a, t) => a + t.amount, 0);
  const body = h('div', null,
    h('h2', { class: 'sheet-title' }, `${info.emoji} ${name}`),
    h('p', { class: 'muted small' }, `${fmtMonth(month)} · ${list.length} 件 · ${yen(total)}`));
  const rows = h('div', { class: 'rows' });
  for (const t of list) rows.append(h('div', null, h('div', { class: 'small faint' }, fmtDay(t.date)), txRow(t)));
  body.append(rows);
  body.append(h('div', { class: 'sheet-actions' },
    h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, '閉じる'),
    h('button', { class: 'key block', type: 'button', onclick: () => { closeSheet(); if (month.length === 4) { state.historyMode = 'year'; state.historyYear = month; } else { state.historyMode = 'month'; state.historyMonth = month; } go('history'); } }, '履歴で見る')));
  openSheet(body, () => {
    if (state.selectedCategory === name) {
      state.selectedCategory = null;
      render();
    }
  });
}

// ---------- 設定 ----------

// iOS 18.4 以降の Safari はフォルダを選べる。選べない環境ではボタンを出さない。
const CAN_PICK_FOLDER = 'webkitdirectory' in HTMLInputElement.prototype;

// フォルダの中（下のフォルダも含む）から CSV だけを拾って取り込む。
async function importCsvFolder(files) {
  const csvs = files.filter((f) => /\.(csv|tsv)$/i.test(f.name) && !f.name.startsWith('.'));
  if (!csvs.length) return toast('このフォルダには CSV がありませんでした');
  csvs.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, 'ja'));
  await importCsv(csvs);
}

function setItem(icon, title, text, onclick, extra = '') {
  return h('button', { class: `set-item ${extra}`, type: 'button', onclick },
    h('span', { class: 's-ic' }, icon),
    h('div', null, h('div', { class: 's-title' }, title), h('div', { class: 's-text' }, text)),
    h('span', { class: 'chev faint' }, '›'));
}

function viewSettings() {
  const wrap = h('div', { class: 'stack' });
  const last = state.meta.lastBackupAt ? fmtDay(P.toLocalString(new Date(state.meta.lastBackupAt))) : 'まだ';
  const lastImport = state.meta.lastImportAt ? `${fmtDay(P.toLocalString(new Date(state.meta.lastImportAt)))} ${fmtTime(P.toLocalString(new Date(state.meta.lastImportAt)))}` : 'まだ';

  wrap.append(h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, '自動で記録する'),
    h('p', { class: 'card-sub' }, `最後の取り込み: ${lastImport}`),
    h('div', { class: 'set-list', css: { 'margin-top': '12px' } },
      setItem('🤖', '自動で記録する設定', 'Apple Pay・PayPay・夜のお知らせの作り方', () => openGuideSheet()),
      setItem('📄', '記録ファイルを作る', 'ショートカットが書き込む inbox.txt を用意する', () => createInboxFile()),
      setItem('📥', '記録ファイルを取り込む', 'inbox.txt を選ぶと未確認に並びます', () => $('#pick-inbox').click()),
      setItem('🧾', 'CSV を取り込む', 'PayPay の取引履歴・カードの明細（まとめて選べます）', () => $('#pick-csv').click()),
      CAN_PICK_FOLDER ? setItem('📁', 'フォルダごと取り込む', '明細を入れたフォルダを選ぶと、中の CSV をすべて読みます', () => $('#pick-csv-dir').click()) : null)));

  wrap.append(h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, 'バックアップ'),
    h('p', { class: 'card-sub' }, `最後のバックアップ: ${last}`),
    h('div', { class: 'set-list', css: { 'margin-top': '12px' } },
      setItem('💾', 'バックアップを書き出す', 'パスワードを付けると暗号化されます', () => openBackupSheet()),
      setItem('♻️', 'バックアップから戻す', '今のデータは置き換わります', () => $('#pick-backup').click()))));

  wrap.append(categoryEditor());
  wrap.append(aiSettingsCard());

  const safety = h('section', { class: 'card' }, h('h2', { class: 'card-title' }, '安全について'));
  safety.append($('#tpl-safety').content.cloneNode(true));
  wrap.append(safety);

  wrap.append(h('section', { class: 'card' },
    h('div', { class: 'set-list' },
      setItem('🗑️', 'データをすべて消す', '記録・分類・覚えたお店を消します', () => wipeAll(), 'danger')),
    h('p', { class: 'note', css: { 'text-align': 'center', 'margin-bottom': '0' } }, `家計簿 v${APP_VERSION} · 記録 ${state.txs.length} 件 · ${isStandalone() ? 'ホーム画面のアプリで動作中' : 'ブラウザで表示中'}`)));
  return wrap;
}

function categoryEditor() {
  const card = h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, '分類'),
    h('p', { class: 'card-sub' }, '分類を消しても、過去の記録の分類名はそのまま残ります。'));
  const list = h('div', { class: 'cat-edit', css: { 'margin-top': '10px' } });
  for (const c of state.categories) {
    list.append(h('div', { class: 'cat-line' },
      h('span', { class: 'ce' }, c.emoji),
      h('span', null, c.name),
      c.name === P.FALLBACK_CATEGORY
        ? h('span', { class: 'small faint' }, '固定')
        : h('button', { class: 'link', type: 'button', css: { color: 'var(--danger)' }, onclick: () => removeCategory(c.name) }, '消す')));
  }
  const emoji = h('input', { type: 'text', placeholder: '🍰', maxlength: '4', 'aria-label': '絵文字' });
  const name = h('input', { type: 'text', placeholder: '新しい分類（例: おやつ）', maxlength: '12', 'aria-label': '分類の名前' });
  const add = h('button', { class: 'key small', type: 'button', onclick: () => addCategory(name.value, emoji.value) }, '追加');
  card.append(list, h('div', { class: 'add-line field' }, emoji, name, add));
  const moves = P.regroupFallback(state.txs, state.learned, catNames());
  if (moves.length) {
    card.append(h('button', { class: 'key light block', type: 'button', css: { 'margin-top': '12px' }, onclick: () => regroupFallback() },
      `📦 「その他」の ${moves.length} 件を振り分け直す`));
  }
  return card;
}

async function addCategory(rawName, rawEmoji) {
  const name = P.nfkc(rawName).trim();
  if (!name) return toast('分類の名前を入れてください');
  if (catNames().includes(name) || name === P.PENDING_LABEL) return toast('同じ名前の分類があります');
  const emoji = rawEmoji.trim() || '🏷️';
  const others = state.categories.filter((c) => c.name !== P.FALLBACK_CATEGORY);
  const fallback = state.categories.find((c) => c.name === P.FALLBACK_CATEGORY) || { name: P.FALLBACK_CATEGORY, emoji: '📦' };
  state.categories = [...others, { name, emoji }, fallback];
  await saveCategories();
  toast(`${emoji} ${name} を追加しました`);
  render();
}

async function regroupFallback() {
  const moves = P.regroupFallback(state.txs, state.learned, catNames());
  if (!moves.length) return toast('振り分け直せる記録はありません');
  const tally = {};
  for (const [, c] of moves) tally[c] = (tally[c] || 0) + 1;
  const lines = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${catInfo(c).emoji} ${c}: ${n} 件`).join('\n');
  if (!window.confirm(`「その他」の記録を次のように振り分け直します。\n\n${lines}\n\nあとから 1 件ずつ直すこともできます。`)) return;
  const now = Date.now();
  let learned = state.learned;
  const updated = moves.map(([t, category]) => {
    learned = P.learnCategory(learned, t.merchant, category);
    return { ...t, category, updatedAt: now };
  });
  await db.write(updated.map((value) => ({ store: 'tx', type: 'put', value })));
  const byId = new Map(updated.map((t) => [t.id, t]));
  state.txs = state.txs.map((t) => byId.get(t.id) || t);
  state.learned = learned;
  await saveKV('learned', learned);
  toast(`${updated.length} 件を振り分け直しました`);
  render();
}

async function removeCategory(name) {
  if (!window.confirm(`分類「${name}」を消しますか？（過去の記録はそのまま残ります）`)) return;
  state.categories = state.categories.filter((c) => c.name !== name);
  await saveCategories();
  render();
}

async function wipeAll() {
  if (!window.confirm('家計簿のデータをすべて消します。元に戻せません。よろしいですか？')) return;
  if (!window.confirm('本当に消しますか？ 先にバックアップを書き出すことをおすすめします。')) return;
  await db.clearAll();
  state.txs = [];
  state.categories = P.DEFAULT_CATEGORIES;
  state.methods = P.DEFAULT_METHODS;
  state.learned = {};
  state.meta = {};
  state.imported = new Set();
  toast('すべて消しました');
  go('home');
}

function openGuideSheet() {
  const body = h('div', null, h('h2', { class: 'sheet-title' }, '自動で記録する設定'));
  body.append($('#tpl-guide').content.cloneNode(true));
  body.append(h('div', { class: 'sheet-actions' },
    h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, '閉じる'),
    h('button', { class: 'key block', type: 'button', onclick: () => createInboxFile() }, '📄 記録ファイルを作る')));
  openSheet(body);
}

// ---------- ファイルを渡す（共有シート → 「ファイルに保存」） ----------

async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return true;
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
      throw e;
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

async function createInboxFile() {
  const text = '# 家計簿の記録ファイル。ショートカットが 1 行ずつ書き足します（この行は読み飛ばされます）。\n';
  const file = new File([text], 'inbox.txt', { type: 'text/plain' });
  try {
    if (await shareFile(file)) toast('「このiPhone内」の「家計簿」フォルダに保存してください');
  } catch (e) {
    toast(`ファイルを渡せませんでした: ${e.message}`);
  }
}

// ---------- 取り込み: ショートカットの記録ファイル ----------

async function importInbox(file) {
  const items = P.parseInbox(await file.text());
  const fresh = items.filter((i) => !state.imported.has(i.key));
  if (!fresh.length) {
    toast(items.length ? '新しい記録はありません（すべて取り込み済み）' : '記録がまだありません');
    return;
  }
  const now = Date.now();
  const txs = fresh.map((i) => ({
    id: newId(),
    date: i.date,
    amount: i.amount,
    merchant: i.merchant,
    method: i.method || 'Apple Pay',
    category: '',
    memo: i.memo,
    status: 'pending',
    source: 'shortcut',
    createdAt: now,
    updatedAt: now,
  }));
  await db.write([
    ...txs.map((value) => ({ store: 'tx', type: 'put', value })),
    ...fresh.map((i) => ({ store: 'imported', type: 'put', value: { key: i.key, at: now } })),
  ]);
  state.txs.push(...txs);
  for (const i of fresh) state.imported.add(i.key);
  state.meta.lastImportAt = now;
  await saveMeta();
  toast(`${txs.length} 件を取り込みました`);
  go('pending');
}

// ---------- 取り込み: CSV ----------

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('shift_jis').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

const EMPTY_MAP = { headerRow: 0, date: -1, amount: -1, merchant: -1, type: -1, method: -1, source: '', cardName: '' };

// 複数の明細ファイルをまとめて選べる。ファイルごとに列を当て、同じ行は 1 回だけ数える。
async function importCsv(files) {
  const sources = [];
  const unreadable = [];
  for (const file of files) {
    const rows = P.parseCSV(decodeText(new Uint8Array(await file.arrayBuffer())));
    const map = rows.length ? P.detectColumns(rows) : null;
    if (map || files.length === 1) sources.push({ name: file.name, rows, map: map || { ...EMPTY_MAP } });
    else unreadable.push(file.name);
  }
  if (!sources.length || (sources.length === 1 && !sources[0].rows.length)) return toast('読み取れる行がありませんでした');
  openCsvSheet(sources, unreadable);
}

function openCsvSheet(sources, unreadable = []) {
  const single = sources.length === 1 ? sources[0] : null;
  const allPayPay = sources.every((src) => src.map.source === 'PayPay');
  const opts = { excludeCharge: true, excludeTransfer: false, excludeInvestment: false, defaultMethod: allPayPay ? 'PayPay' : 'クレジットカード' };
  const methodFor = (src) => src.map.cardName || (src.map.source === 'PayPay' ? 'PayPay' : opts.defaultMethod);
  let checked = new Map();
  let cands = [];
  let merged = 0;

  const totalRows = sources.reduce((n, src) => n + src.rows.length, 0);
  const summary = single
    ? `${single.name} · ${single.rows.length} 行${single.map.source ? ` · ${single.map.source} の取引履歴として読み取りました` : ''}${single.map.cardName ? ` · ${single.map.cardName}` : ''}`
    : `${sources.length} ファイル · ${totalRows} 行`;
  const body = h('div', null,
    h('h2', { class: 'sheet-title' }, '🧾 CSV の取り込み'),
    h('p', { class: 'muted small' }, summary));
  if (unreadable.length) body.append(h('p', { class: 'small warn-text' }, `読み取れなかったファイル: ${unreadable.join('、')}`));

  const selects = {};
  const mapGrid = h('div', { class: 'map-grid' });
  const map = single ? single.map : EMPTY_MAP;
  const rows = single ? single.rows : [];
  const header = single && map.headerRow >= 0 ? rows[map.headerRow] : null;
  const width = single ? Math.max(...rows.slice(0, 50).map((r) => r.length)) : 0;
  const colName = (i) => (header && header[i] ? `${header[i]}` : `${i + 1} 列目`);
  const fields = [['date', '日付の列', true], ['amount', '金額の列', true], ['merchant', 'お店・内容の列', false], ['type', '取引の種類の列', false]];
  for (const [key, label, required] of fields) {
    const sel = h('select', { 'aria-label': label });
    if (!required) sel.append(h('option', { value: '-1' }, '（使わない）'));
    for (let i = 0; i < width; i++) sel.append(h('option', { value: String(i) }, colName(i)));
    sel.value = String(map[key] ?? -1);
    if (required && map[key] < 0) sel.value = '0';
    sel.addEventListener('change', () => { map[key] = Number(sel.value); refresh(); });
    selects[key] = sel;
    mapGrid.append(h('label', { class: 'field' }, h('span', null, label), sel));
  }
  if (single && map.date < 0) map.date = 0;
  if (single && map.amount < 0) map.amount = 0;

  const methodInput = h('input', { type: 'text', value: opts.defaultMethod, 'aria-label': '支払い方法' });
  methodInput.addEventListener('change', () => { opts.defaultMethod = methodInput.value.trim(); refresh(); });
  const charge = h('input', { type: 'checkbox', checked: true });
  charge.addEventListener('change', () => { opts.excludeCharge = charge.checked; refresh(); });
  const transfer = h('input', { type: 'checkbox', checked: false });
  transfer.addEventListener('change', () => { opts.excludeTransfer = transfer.checked; refresh(); });
  const hasTransfer = sources.some((src) => src.map.type >= 0 && src.rows.some((r) => P.isTransfer(r[src.map.type] ?? '')));
  const invest = h('input', { type: 'checkbox', checked: false });
  invest.addEventListener('change', () => { opts.excludeInvestment = invest.checked; refresh(); });
  const hasInvestment = sources.some((src) => src.map.merchant >= 0 && src.rows.some((r) => P.isInvestment(r[src.map.merchant] ?? '')));

  const counts = h('div', { class: 'counts' });
  const listBox = h('div', { class: 'cand-list' });
  const commit = h('button', { class: 'key block', type: 'button', onclick: () => commitCsv() }, '取り込む');

  body.append(
    single ? h('details', null, h('summary', { class: 'small muted' }, '列の対応を確かめる・直す'), mapGrid) : null,
    h('label', { class: 'field' }, h('span', null, '支払い方法（ファイルにカード名がないとき）'), methodInput),
    h('label', { class: 'check' }, charge, 'チャージは除外する（カード明細と PayPay で二重に数えないため）'),
    hasInvestment ? h('label', { class: 'check' }, invest, '投資信託の積立などは取り込まない（「投資」の分類で記録しないとき）') : null,
    hasTransfer ? h('label', { class: 'check' }, transfer, '人への送金（「送った金額」）は除外する（割り勘の立て替えなど、支出でないとき）') : null,
    counts,
    listBox,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, 'やめる'),
      commit));

  const STATUS_TEXT = { new: '新規', dup: '記録済みと同じ', imported: '取り込み済み', skip: '対象外' };

  function refresh() {
    const existing = state.txs.filter((t) => t.amount > 0);
    const seen = new Set();
    const all = [];
    merged = 0;
    for (const src of sources) {
      for (const c of P.csvCandidates(src.rows, src.map, { ...opts, defaultMethod: methodFor(src) })) {
        if (seen.has(c.key)) { merged++; continue; }
        seen.add(c.key);
        all.push(c);
      }
    }
    all.sort((a, b) => (a.date < b.date ? 1 : -1));
    cands = P.classifyCandidates(all, existing, state.imported);
    checked = new Map(cands.map((c) => [c.key, c.status === 'new']));
    const tally = { new: 0, dup: 0, imported: 0, skip: 0 };
    for (const c of cands) tally[c.status]++;
    counts.replaceChildren(
      h('span', { class: 'count new' }, `新規 ${tally.new}`),
      h('span', { class: 'count dup' }, `記録済みと同じ ${tally.dup}`),
      h('span', { class: 'count' }, `取り込み済み ${tally.imported}`),
      h('span', { class: 'count' }, `対象外 ${tally.skip}`),
      merged ? h('span', { class: 'count' }, `重なり ${merged}（同じ行は 1 回だけ）`) : null);
    listBox.replaceChildren();
    if (!cands.length) listBox.append(h('p', { class: 'muted small' }, '支出の行が見つかりません。上の「列の対応」を確かめてください。'));
    if (cands.length > 500) listBox.append(h('p', { class: 'muted small' }, `新しい順に 500 行だけ表示しています（取り込みは全 ${cands.length} 行が対象）。`));
    for (const c of cands.slice(0, 500)) {
      const box = h('input', { type: 'checkbox', checked: checked.get(c.key), disabled: c.status === 'imported', 'aria-label': `${c.merchant} を取り込む` });
      const line = h('label', { class: `cand${checked.get(c.key) ? '' : ' off'}` }, box,
        h('div', { css: { 'min-width': '0' } },
          h('div', { class: 'c-title' }, c.merchant || '（内容なし）'),
          h('div', { class: 'c-sub' }, [fmtDay(c.date), c.method, STATUS_TEXT[c.status], c.skip].filter(Boolean).join(' · '))),
        h('div', { class: 'c-amt' }, c.amount ? yen(Math.abs(c.amount)) : '—'));
      box.addEventListener('change', () => {
        checked.set(c.key, box.checked);
        line.classList.toggle('off', !box.checked);
        updateCommit();
      });
      listBox.append(line);
    }
    updateCommit();
  }

  function updateCommit() {
    const n = cands.filter((c) => checked.get(c.key) && c.status !== 'imported' && c.amount > 0).length;
    commit.textContent = n ? `${n} 件を未確認に追加` : '取り込む行がありません';
    commit.disabled = n === 0;
  }

  async function commitCsv() {
    const now = Date.now();
    const chosen = cands.filter((c) => checked.get(c.key) && c.status !== 'imported' && c.amount > 0);
    const txs = chosen.map((c) => ({
      id: newId(), date: c.date, amount: c.amount, merchant: c.merchant, method: c.method,
      category: '', memo: c.type && c.type !== c.merchant ? c.type : '', status: 'pending', source: 'csv', createdAt: now, updatedAt: now,
    }));
    // 対象外の行は覚えない（あとで「送金も入れる」に変えたとき、取り込めるように）。
    const keys = cands.filter((c) => c.status !== 'imported' && c.status !== 'skip').map((c) => c.key);
    await db.write([
      ...txs.map((value) => ({ store: 'tx', type: 'put', value })),
      ...keys.map((key) => ({ store: 'imported', type: 'put', value: { key, at: now } })),
    ]);
    state.txs.push(...txs);
    for (const k of keys) state.imported.add(k);
    state.meta.lastImportAt = now;
    await saveMeta();
    closeSheet();
    toast(`${txs.length} 件を未確認に追加しました`);
    go('pending');
  }

  refresh();
  openSheet(body);
}

// ---------- AI で分類をまとめて直す ----------
// AI（Sarashina）に送るのは、書いた一文と分類の名前だけ。支払いの記録は送らない。
// AI の答えは条件の欄に入るだけで、変える前に必ず対象の一覧を見せ、押したときだけ分類を変える。

function agentEntry() {
  return h('button', { class: 'key light block agent-entry', type: 'button', onclick: () => openAgentSheet() }, '🤖 分類をまとめて直す');
}

async function askAi(text) {
  if (!state.aiKey) throw new Error('設定で Sarashina の API キーを登録してください');
  if (!navigator.onLine) throw new Error('インターネットにつながっていません');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res;
  try {
    res = await fetch(A.AI_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.aiKey}`,
        'sarashina-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(A.aiRequestBody(text, catNames())),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'AI の返事が遅いので止めました。もう一度試してください' : 'AI につながりませんでした');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new Error('API キーが違うか、無効になっています');
  if (res.status === 403) throw new Error('AI に断られました（日本の外からは使えません）');
  if (res.status === 429) throw new Error(`AI の利用回数の上限です。${res.headers.get('Retry-After') || '少し'} 秒ほど待ってください`);
  if (!res.ok) throw new Error(`AI でエラーが起きました（${res.status}）`);
  return A.readAiReply(await res.json(), catNames(), text);
}

function openAgentSheet() {
  const cats = catNames();
  const input = h('textarea', { rows: '2', maxlength: String(A.AI_MAX_TEXT), placeholder: '例: 11月のセブンは食費にして', 'aria-label': '頼みたいこと' });
  const ask = h('button', { class: 'key block', type: 'button' }, state.aiKey ? '🤖 AI に読ませる' : '🤖 AI に読ませる（キーが未登録）');
  const aiNote = h('p', { class: 'small muted' });

  const from = h('input', { type: 'date', 'aria-label': 'いつから' });
  const to = h('input', { type: 'date', 'aria-label': 'いつまで' });
  const store = h('input', { type: 'text', placeholder: '指定なし', autocomplete: 'off', 'aria-label': 'お店' });
  const method = h('input', { type: 'text', placeholder: '指定なし', autocomplete: 'off', 'aria-label': '支払い方法' });
  const now = h('select', { 'aria-label': 'いまの分類' }, h('option', { value: '' }, '指定なし'), ...cats.map((c) => h('option', { value: c }, `${catInfo(c).emoji} ${c}`)));
  const next = h('select', { 'aria-label': '変えたあとの分類' }, ...cats.map((c) => h('option', { value: c }, `${catInfo(c).emoji} ${c}`)));
  next.value = P.FALLBACK_CATEGORY;
  const learnBox = h('input', { type: 'checkbox', checked: false });
  const learnLine = h('label', { class: 'check' }, learnBox, 'このお店は次からもこの分類にする');

  const counts = h('p', { class: 'small agent-count' });
  const list = h('div', { class: 'cand-list' });
  const apply = h('button', { class: 'key block', type: 'button' }, '変える');
  let targets = [];

  const plan = () => ({ from: from.value, to: to.value, store: store.value.trim(), method: method.value.trim(), categoryNow: now.value, newCategory: next.value });

  function refresh() {
    const p = plan();
    learnLine.hidden = !p.store;
    list.replaceChildren();
    if (!A.hasCondition(p)) {
      targets = [];
      counts.textContent = '期間・お店・支払い方法・いまの分類のどれかを入れてください。';
      apply.disabled = true;
      apply.textContent = '変える';
      return;
    }
    targets = A.findTargets(state.txs, p).sort((a, b) => b.date.localeCompare(a.date));
    const total = targets.reduce((n, t) => n + (t.amount || 0), 0);
    const info = catInfo(p.newCategory);
    counts.textContent = targets.length
      ? `${targets.length} 件（合計 ${yen(total)}）の分類を ${info.emoji} ${p.newCategory} に変えます。金額・日付・お店は変わりません。`
      : '当てはまる記録はありません（すでにその分類のもの・未確認のものは数えません）。';
    for (const t of targets.slice(0, 200)) {
      const before = catInfo(t.category || P.FALLBACK_CATEGORY);
      list.append(h('div', { class: 'cand agent-row' },
        h('span', { class: 'c-ic' }, before.emoji),
        h('div', { css: { 'min-width': '0' } },
          h('div', { class: 'c-title' }, t.merchant || '（お店なし）'),
          h('div', { class: 'c-sub' }, `${fmtDay(t.date)} · ${t.method || ''} · ${before.name} → ${info.name}`)),
        h('span', { class: 'c-amt' }, yen(t.amount))));
    }
    if (targets.length > 200) list.append(h('p', { class: 'small muted' }, `ほか ${targets.length - 200} 件`));
    apply.disabled = !targets.length;
    apply.textContent = targets.length ? `${targets.length} 件を ${info.emoji} ${p.newCategory} に変える` : '変える';
  }

  for (const el of [from, to, store, method]) el.addEventListener('input', refresh);
  for (const el of [now, next]) el.addEventListener('change', refresh);

  ask.addEventListener('click', async () => {
    const text = input.value.trim();
    if (!text) return toast('頼みたいことを書いてください');
    if (!state.aiKey) return toast('設定 → AI で Sarashina の API キーを登録してください');
    ask.disabled = true;
    aiNote.textContent = 'AI が読んでいます…';
    try {
      const r = await askAi(text);
      const period = A.parsePeriod(text);
      from.value = period ? period.from : '';
      to.value = period ? period.to : '';
      store.value = r.store;
      method.value = r.method;
      now.value = r.categoryNow;
      next.value = r.newCategory;
      const parts = [period ? `期間 ${period.label}` : '期間の指定なし', r.store && `お店「${r.store}」`, r.method && `支払い「${r.method}」`, r.categoryNow && `いま ${r.categoryNow}`, `→ ${r.newCategory}`].filter(Boolean);
      aiNote.textContent = `読み取った条件: ${parts.join(' · ')}。違っていたら下の欄を直してください。`;
      refresh();
    } catch (e) {
      aiNote.textContent = e.message;
    } finally {
      ask.disabled = false;
    }
  });

  apply.addEventListener('click', async () => {
    const p = plan();
    const picked = A.findTargets(state.txs, p);
    if (!picked.length || !A.hasCondition(p)) return;
    apply.disabled = true;
    const ts = Date.now();
    let updated;
    try {
      updated = A.withCategory(picked, p.newCategory, ts);
    } catch (e) {
      apply.disabled = false;
      return toast(e.message);
    }
    const prevLearned = state.learned;
    await db.write(updated.map((value) => ({ store: 'tx', type: 'put', value })));
    const byId = new Map(updated.map((t) => [t.id, t]));
    state.txs = state.txs.map((t) => byId.get(t.id) || t);
    if (p.store && learnBox.checked) {
      let learned = state.learned;
      for (const t of updated) learned = P.learnCategory(learned, t.merchant, p.newCategory);
      state.learned = learned;
      await saveKV('learned', learned);
    }
    render();
    showAgentDone(picked, updated, prevLearned);
  });

  const body = h('div', null,
    h('h2', { class: 'sheet-title' }, '🤖 分類をまとめて直す'),
    h('p', { class: 'small muted' }, '「11月のセブンは食費」「その他になっている SBI証券は投資」のように書くと、AI が条件を読み取ります。変えられるのは分類だけです。'),
    h('label', { class: 'field' }, h('span', null, '頼みたいこと'), input),
    ask,
    aiNote,
    h('div', { class: 'map-grid' },
      h('label', { class: 'field' }, h('span', null, 'いつから'), from),
      h('label', { class: 'field' }, h('span', null, 'いつまで'), to),
      h('label', { class: 'field' }, h('span', null, 'お店（名前の一部）'), store),
      h('label', { class: 'field' }, h('span', null, '支払い方法'), method),
      h('label', { class: 'field' }, h('span', null, 'いまの分類'), now),
      h('label', { class: 'field' }, h('span', null, '変えたあとの分類'), next)),
    learnLine,
    counts,
    list,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, 'やめる'),
      apply));
  refresh();
  openSheet(body);
}

function showAgentDone(before, after, prevLearned) {
  const info = catInfo(after[0].category);
  const undo = h('button', { class: 'key light block', type: 'button' }, '元に戻す');
  undo.addEventListener('click', async () => {
    undo.disabled = true;
    const current = new Map(state.txs.map((t) => [t.id, t]));
    const restored = [];
    for (const b of before) {
      const cur = current.get(b.id);
      if (!cur) continue;
      const back = { ...cur, category: b.category, updatedAt: b.updatedAt };
      A.assertOnlyCategoryChanged(cur, back);
      restored.push(back);
    }
    await db.write(restored.map((value) => ({ store: 'tx', type: 'put', value })));
    const byId = new Map(restored.map((t) => [t.id, t]));
    state.txs = state.txs.map((t) => byId.get(t.id) || t);
    if (state.learned !== prevLearned) {
      state.learned = prevLearned;
      await saveKV('learned', prevLearned);
    }
    closeSheet();
    render();
    toast(`${restored.length} 件を元の分類に戻しました`);
  });
  openSheet(h('div', null,
    h('h2', { class: 'sheet-title' }, '✅ 分類を変えました'),
    h('p', null, `${after.length} 件を ${info.emoji} ${info.name} に変えました。金額・日付・お店はそのままです。`),
    h('div', { class: 'sheet-actions' },
      undo,
      h('button', { class: 'key block', type: 'button', onclick: () => closeSheet() }, '閉じる'))));
}

function aiSettingsCard() {
  const card = h('section', { class: 'card' },
    h('h2', { class: 'card-title' }, 'AI（Sarashina）'),
    h('p', { class: 'card-sub' }, '「11月のセブンは食費」のような一文で、分類をまとめて直せます（履歴の「🤖 分類をまとめて直す」）。'));
  const notes = h('ul', { class: 'safety small' },
    h('li', null, 'AI に送るのは、書いた一文と分類の名前だけです。支払いの記録・金額は送りません。'),
    h('li', null, '無料版では、送った文が Sarashina の学習に使われることがあります。人の名前など個人がわかることは書かないでください。'),
    h('li', null, 'API キーはこの iPhone の中だけに保存します。バックアップには入りません。'));
  if (state.aiKey) {
    card.append(
      h('p', { class: 'small' }, `🔑 キー登録済み（…${state.aiKey.slice(-4)}）`),
      notes,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'key light block', type: 'button', onclick: () => removeAiKey() }, 'キーを消す'),
        h('button', { class: 'key block', type: 'button', onclick: () => openAgentSheet() }, '🤖 使ってみる')));
  } else {
    const key = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'hki_v1_…', 'aria-label': 'API キー' });
    card.append(
      notes,
      h('label', { class: 'field' }, h('span', null, 'Sarashina の API キー'), key),
      h('button', { class: 'key block', type: 'button', onclick: () => saveAiKey(key.value) }, 'キーを登録する'));
  }
  return card;
}

async function saveAiKey(raw) {
  const key = String(raw || '').trim();
  if (!/^[\x21-\x7e]{16,200}$/.test(key)) return toast('API キーの形が違います');
  state.aiKey = key;
  await saveKV('aiKey', key);
  toast('API キーを登録しました');
  render();
}

async function removeAiKey() {
  if (!window.confirm('この iPhone から API キーを消しますか？')) return;
  state.aiKey = '';
  await db.remove('kv', 'aiKey');
  toast('API キーを消しました');
  render();
}

// ---------- バックアップ ----------

function backupPayload() {
  return {
    tx: state.txs,
    kv: [
      { k: 'categories', v: state.categories },
      { k: 'catVersion', v: CAT_VERSION },
      { k: 'methods', v: state.methods },
      { k: 'learned', v: state.learned },
      { k: 'meta', v: state.meta },
    ],
    imported: [...state.imported].map((key) => ({ key })),
  };
}

function openBackupSheet() {
  const pass = h('input', { type: 'password', autocomplete: 'new-password', placeholder: '空欄なら暗号化しない', 'aria-label': 'パスワード' });
  const pass2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'もう一度', 'aria-label': 'パスワード（確認）' });
  const status = h('p', { class: 'small muted' });
  const make = h('button', { class: 'key block', type: 'button' }, 'バックアップを作る');
  const save = h('button', { class: 'key ok block', type: 'button', hidden: true }, '💾 ファイルに保存');
  let file = null;

  make.addEventListener('click', async () => {
    if (pass.value !== pass2.value) return toast('パスワードが一致しません');
    make.disabled = true;
    status.textContent = '作っています…';
    try {
      const text = await makeBackup(backupPayload(), pass.value);
      const stamp = P.dayKey(new Date()).replace(/-/g, '');
      file = new File([text], `kakeibo-backup-${stamp}.json`, { type: 'application/json' });
      status.textContent = `準備ができました（${pass.value ? '暗号化あり' : '暗号化なし'}・${state.txs.length} 件）。保存先は「このiPhone内」がおすすめです。`;
      make.hidden = true;
      save.hidden = false;
    } catch (e) {
      status.textContent = `作れませんでした: ${e.message}`;
      make.disabled = false;
    }
  });

  // 共有シートはタップの直後に開く必要があるので、ファイルを先に作ってから別のボタンで渡す。
  save.addEventListener('click', async () => {
    try {
      if (await shareFile(file)) {
        state.meta.lastBackupAt = Date.now();
        await saveMeta();
        closeSheet();
        toast('バックアップを書き出しました');
        render();
      }
    } catch (e) {
      toast(`保存できませんでした: ${e.message}`);
    }
  });

  openSheet(h('div', null,
    h('h2', { class: 'sheet-title' }, '💾 バックアップを書き出す'),
    h('p', { class: 'muted small' }, 'パスワードを付けると、ファイルの中身が暗号化されます。パスワードを忘れると戻せないので注意してください。'),
    h('label', { class: 'field' }, h('span', null, 'パスワード（任意）'), pass),
    h('label', { class: 'field' }, h('span', null, 'パスワード（確認）'), pass2),
    status,
    h('div', { class: 'stack' }, make, save, h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, '閉じる'))));
}

async function restoreBackup(file) {
  let obj;
  try {
    obj = parseBackupText(await file.text());
  } catch (e) {
    return toast(e.message);
  }
  const apply = async (data) => {
    if (!window.confirm(`${data.tx.length} 件の記録で、今のデータを置き換えます。よろしいですか？`)) return;
    const key = state.aiKey;
    await db.replaceAll(data);
    if (key) await saveKV('aiKey', key);
    await loadState();
    toast('バックアップから戻しました');
    go('home');
  };
  if (!obj.encrypted) {
    try {
      await apply(await openBackup(obj, ''));
    } catch (e) {
      toast(e.message);
    }
    return;
  }
  const pass = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'パスワード' });
  const msg = h('p', { class: 'small muted' });
  const ok = h('button', { class: 'key block', type: 'button' }, '戻す');
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    msg.textContent = '確かめています…';
    let data;
    try {
      data = await openBackup(obj, pass.value);
    } catch (e) {
      msg.textContent = e.message;
      ok.disabled = false;
      return;
    }
    closeSheet();
    try {
      await apply(data);
    } catch (e) {
      toast(`戻せませんでした: ${e.message}`);
    }
  });
  openSheet(h('div', null,
    h('h2', { class: 'sheet-title' }, '♻️ バックアップから戻す'),
    h('p', { class: 'muted small' }, 'このバックアップは暗号化されています。書き出したときのパスワードを入れてください。'),
    h('label', { class: 'field' }, h('span', null, 'パスワード'), pass),
    msg,
    h('div', { class: 'sheet-actions' },
      h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, 'やめる'),
      ok)));
}

// ---------- 追加・編集シート ----------

function openEditor(tx = null) {
  const isNew = !tx;
  const draft = tx
    ? { ...tx }
    : { id: newId(), date: P.toLocalString(new Date()), amount: null, merchant: '', method: state.meta.lastMethod || '現金', category: '', memo: '', status: 'confirmed', source: 'manual', createdAt: Date.now() };
  let category = draft.category || suggestionFor(draft) || '';
  let touchedCategory = Boolean(draft.category);

  const amount = h('input', { class: 'big-amount', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', placeholder: '0', value: draft.amount ? String(draft.amount) : (state.drafts.get(draft.id) || ''), 'aria-label': '金額' });
  const date = h('input', { type: 'datetime-local', value: draft.date });
  const merchant = h('input', { type: 'text', value: draft.merchant, placeholder: '例: セブン-イレブン', autocomplete: 'off' });
  const method = h('select');
  const methods = [...state.methods];
  if (draft.method && !methods.includes(draft.method)) methods.unshift(draft.method);
  for (const m of methods) method.append(h('option', { value: m }, m));
  method.value = draft.method || methods[0];
  const memo = h('input', { type: 'text', value: draft.memo || '', placeholder: '任意' });

  const chips = h('div', { class: 'chips' });
  const drawChips = () => {
    chips.replaceChildren();
    for (const c of state.categories) {
      chips.append(h('button', {
        class: `chip${c.name === category ? ' on' : ''}`,
        type: 'button',
        css: { '--c': categoryColor(c.name) },
        onclick: () => { category = c.name; touchedCategory = true; drawChips(); },
      }, `${c.emoji} ${c.name}`));
    }
  };
  drawChips();
  merchant.addEventListener('input', () => {
    if (touchedCategory) return;
    const s = P.suggestCategory(merchant.value, method.value, state.learned, catNames());
    if (s && s !== category) { category = s; drawChips(); }
  });

  const save = async () => {
    const value = P.parseAmount(amount.value);
    if (!(value > 0)) {
      toast('金額を入れてください');
      amount.focus();
      return;
    }
    const when = P.parseDate(date.value) || draft.date;
    const next = {
      ...draft,
      amount: value,
      date: when,
      merchant: merchant.value.trim(),
      method: method.value,
      memo: memo.value.trim(),
      category: category || P.FALLBACK_CATEGORY,
      status: 'confirmed',
      updatedAt: Date.now(),
    };
    await saveTxs([next]);
    state.drafts.delete(next.id);
    await learn(next.merchant, next.category);
    state.meta.lastMethod = next.method;
    await saveMeta();
    closeSheet();
    toast(isNew ? `${yen(value)} を記録しました` : '保存しました');
    render();
  };

  const remove = async () => {
    if (!window.confirm('この記録を削除しますか？')) return;
    await deleteTx(draft.id);
    closeSheet();
    toast('削除しました');
    render();
  };

  const title = isNew ? '✍️ 支出を追加' : draft.status === 'pending' ? '🚧 未確認の記録' : '記録を編集';
  const body = h('div', null,
    h('h2', { class: 'sheet-title' }, title),
    h('label', { class: 'field' }, h('span', null, '金額（円）'), amount),
    h('div', { class: 'field' }, h('span', null, '分類'), chips),
    h('label', { class: 'field' }, h('span', null, 'お店・内容'), merchant),
    h('div', { class: 'map-grid' },
      h('label', { class: 'field' }, h('span', null, '日時'), date),
      h('label', { class: 'field' }, h('span', null, '支払い方法'), method)),
    h('label', { class: 'field' }, h('span', null, 'メモ'), memo),
    h('div', { class: 'sheet-actions' },
      isNew
        ? h('button', { class: 'key light block', type: 'button', onclick: () => closeSheet() }, 'やめる')
        : h('button', { class: 'key danger block', type: 'button', onclick: remove }, '削除'),
      h('button', { class: 'key block', type: 'button', onclick: save }, draft.status === 'pending' ? '確定する' : '保存')));
  openSheet(body);
  if (isNew) setTimeout(() => amount.focus(), 250);
}

// ---------- シート ----------

// 閉じたときの後始末は closeSheet の中で同期的に呼ぶ（dialog の close イベントは遅れて届くため使わない）。
let onSheetClose = null;

function openSheet(content, onClose = null) {
  const sheet = $('#sheet');
  if (sheet.open) closeSheet();
  onSheetClose = onClose;
  sheet.replaceChildren(h('div', { class: 'sheet-body' }, h('div', { class: 'grabber', 'aria-hidden': 'true' }), content));
  sheet.showModal();
}

function closeSheet() {
  const sheet = $('#sheet');
  const cb = onSheetClose;
  onSheetClose = null;
  if (sheet.open) sheet.close();
  if (cb) cb();
}

// ---------- 起動 ----------

async function loadState() {
  const [txs, kv, imported] = await Promise.all([db.getAll('tx'), db.getAll('kv'), db.getAll('imported')]);
  const map = Object.fromEntries(kv.map((r) => [r.k, r.v]));
  state.txs = txs;
  state.categories = Array.isArray(map.categories) && map.categories.length ? map.categories : P.DEFAULT_CATEGORIES;
  // 前の版で分類を編集していた人にも、新しく増えた分類（旅行・情報）を一度だけ足す。
  if (Array.isArray(map.categories) && map.categories.length && (map.catVersion || 1) < CAT_VERSION) {
    state.categories = P.withAddedCategories(state.categories, map.catVersion || 1);
    await saveCategories();
  }
  state.methods = Array.isArray(map.methods) && map.methods.length ? map.methods : P.DEFAULT_METHODS;
  state.learned = map.learned || {};
  state.meta = map.meta || {};
  state.imported = new Set(imported.map((r) => r.key));
  state.aiKey = typeof map.aiKey === 'string' ? map.aiKey : '';
  if (!map.fixInvest1) await fixInvestments();
}

// 「投資」の分類ができる前に取り込んだ証券会社の記録を、一度だけ「投資」に移す。
// 金額や日付は変えず、分類だけを変える。
async function fixInvestments() {
  const { moves, learned } = P.investmentFixes(state.txs, state.learned, catNames());
  if (moves.length) {
    const now = Date.now();
    const updated = moves.map(([t, category]) => ({ ...t, category, updatedAt: now }));
    await db.write(updated.map((value) => ({ store: 'tx', type: 'put', value })));
    const byId = new Map(updated.map((t) => [t.id, t]));
    state.txs = state.txs.map((t) => byId.get(t.id) || t);
    state.startupNote = `証券会社の ${updated.length} 件を「📈 投資」に移しました`;
  }
  if (learned !== state.learned) {
    state.learned = learned;
    await saveKV('learned', learned);
  }
  await saveKV('fixInvest1', true);
}

function bindChrome() {
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => go(b.dataset.tab));
  $('#fab').addEventListener('click', () => openEditor());

  const sheet = $('#sheet');
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  sheet.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeSheet();
  });

  const onPick = (id, handler) => {
    const input = $(id);
    input.addEventListener('change', async () => {
      const files = input.files ? [...input.files] : [];
      const file = files[0];
      input.value = '';
      if (!file) return;
      try {
        await handler(input.multiple ? files : file);
      } catch (e) {
        toast(`読み込めませんでした: ${e.message}`);
      }
    });
  };
  onPick('#pick-inbox', importInbox);
  onPick('#pick-csv', importCsv);
  onPick('#pick-csv-dir', importCsvFolder);
  onPick('#pick-backup', restoreBackup);
}

async function init() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch {
    // 永続化を頼めなくても動作は続ける
  }
  try {
    await loadState();
  } catch (e) {
    $('#view').replaceChildren(h('div', { class: 'card empty' },
      h('div', { class: 'e-ic' }, '⚠️'),
      h('div', { class: 'e-title' }, 'データを開けませんでした'),
      h('div', { class: 'e-text' }, `プライベートブラウズでは保存できません。ホーム画面のアプリから開き直してください。（${e.message}）`)));
    return;
  }
  bindChrome();
  render();
  if (state.startupNote) toast(state.startupNote);
  state.startupNote = '';
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

init();
