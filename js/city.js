// 支出を「街」として立体で見せる。分類ごとに 1 棟、ビルの高さ = 使った金額。
// 外部ライブラリは使わず、等角投影の計算を SVG で描くだけ。

const SVGNS = 'http://www.w3.org/2000/svg';
const COS = Math.cos(Math.PI / 6);
const SIN = 0.5;

const PALETTE = {
  食費: '#f59e0b',
  外食: '#ef4444',
  日用品: '#10b981',
  交通: '#3b82f6',
  '趣味・娯楽': '#8b5cf6',
  '衣服・美容': '#ec4899',
  交際費: '#f97316',
  医療: '#14b8a6',
  通信: '#6366f1',
  '住まい・光熱': '#84cc16',
  '教育・本': '#0ea5e9',
  旅行: '#0891b2',
  情報: '#c026d3',
  投資: '#854d0e',
  その他: '#64748b',
  未確認: '#94a3b8',
};

function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

export function categoryColor(name) {
  if (PALETTE[name]) return PALETTE[name];
  let hash = 0;
  for (const ch of String(name)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hslToHex(hash % 360, 62, 52);
}

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// target = 255 で明るく、0 で暗くする。
export function shade(hex, target, t) {
  const f = (c) => Math.round(c + (target - c) * t);
  const [r, g, b] = hexToRgb(hex);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  return e;
}

const fmt = (n) => n.toFixed(1);
const points = (arr) => arr.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
const yen = (n) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

// 直前に描いた高さを覚えておき、次はそこから伸び縮みさせる。
const memory = new Map();

export function renderCity(container, groups, { id = 'city', selected = null, onSelect = null } = {}) {
  container.replaceChildren();
  const items = groups.filter((g) => g.amount > 0);
  const n = Math.max(items.length, 1);
  const cols = n <= 4 ? 2 : n <= 9 ? 3 : 4;
  const rows = Math.max(1, Math.ceil(n / cols));

  // 奥（画面の上）から順に区画を使う。金額の大きいビルほど奥に建つので、手前のラベルが隠れない。
  const cells = [];
  for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) cells.push([gx, gy]);
  cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]) || a[0] - b[0]);

  const S = 44;
  const HMAX = 3.1;
  const PAD = 0.22;
  const SLAB = 0.24;
  const F0 = 0.2;
  const F1 = 0.8;
  const P = (x, y, z) => [(x - y) * COS * S, (x + y) * SIN * S - z * S];
  const max = Math.max(1, ...items.map((g) => g.amount));
  const heightOf = (g) => Math.max(0.14, (HMAX * g.amount) / max);

  const plate = [[-PAD, -PAD], [cols + PAD, -PAD], [cols + PAD, rows + PAD], [-PAD, rows + PAD]];
  const bounds = [];
  for (const [x, y] of plate) bounds.push(P(x, y, 0), P(x, y, -SLAB));
  items.forEach((g, i) => {
    const [gx, gy] = cells[i];
    const top = heightOf(g) + 0.95;
    bounds.push(P(gx + F0, gy + F0, top), P(gx + F1, gy + F0, top), P(gx + F0, gy + F1, top));
  });
  const xs = bounds.map((p) => p[0]);
  const ys = bounds.map((p) => p[1]);
  const minX = Math.min(...xs) - 44;
  const maxX = Math.max(...xs) + 44;
  const minY = Math.min(...ys) - 6;
  const maxY = Math.max(...ys) + 10;

  const label = items.length
    ? `今月の街: ${items.map((g) => `${g.name} ${yen(g.amount)}`).join('、')}`
    : 'まだ記録がありません';
  const root = svg('svg', {
    viewBox: `${fmt(minX)} ${fmt(minY)} ${fmt(maxX - minX)} ${fmt(maxY - minY)}`,
    class: 'city-svg',
    role: 'img',
    'aria-label': label,
  });

  const clipId = `${id}-clip`;
  const defs = svg('defs');
  const clip = svg('clipPath', { id: clipId });
  clip.append(svg('polygon', { points: points(plate.map(([x, y]) => P(x, y, 0))) }));
  defs.append(clip);

  const gPlate = svg('g');
  gPlate.append(
    svg('polygon', { class: 'plate-left', points: points([P(-PAD, rows + PAD, 0), P(cols + PAD, rows + PAD, 0), P(cols + PAD, rows + PAD, -SLAB), P(-PAD, rows + PAD, -SLAB)]) }),
    svg('polygon', { class: 'plate-right', points: points([P(cols + PAD, -PAD, 0), P(cols + PAD, rows + PAD, 0), P(cols + PAD, rows + PAD, -SLAB), P(cols + PAD, -PAD, -SLAB)]) }),
    svg('polygon', { class: 'plate-top', points: points(plate.map(([x, y]) => P(x, y, 0))) }),
  );
  for (const [gx, gy] of cells) {
    gPlate.append(svg('polygon', { class: 'lot', points: points([P(gx + 0.08, gy + 0.08, 0), P(gx + 0.92, gy + 0.08, 0), P(gx + 0.92, gy + 0.92, 0), P(gx + 0.08, gy + 0.92, 0)]) }));
  }

  const gShadows = svg('g', { 'clip-path': `url(#${clipId})` });
  const gBuildings = svg('g');
  const gLabels = svg('g', { class: 'tags' });
  const prev = memory.get(id) || new Map();

  const builds = items.map((g, i) => {
    const [gx, gy] = cells[i];
    const color = g.color || categoryColor(g.name);
    const grp = svg('g', {
      class: `bldg${g.pending ? ' pending' : ''}${selected === g.name ? ' selected' : ''}`,
      tabindex: '0',
      role: 'button',
      'aria-label': `${g.name} ${yen(g.amount)}`,
    });
    const left = svg('polygon', { fill: shade(color, 0, 0.06) });
    const right = svg('polygon', { fill: shade(color, 0, 0.3) });
    const floors = svg('path', { class: 'floors' });
    const top = svg('polygon', { fill: shade(color, 255, 0.3) });
    grp.append(left, right, floors, top);
    if (onSelect) {
      grp.addEventListener('click', () => onSelect(g.name));
      grp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(g.name);
        }
      });
    }
    const shadow = svg('polygon', { class: 'shadow' });
    const tag = svg('g', { class: `tag${selected === g.name ? ' selected' : ''}` });
    const name = svg('text', { class: 'tag-name', 'text-anchor': 'middle' });
    name.textContent = `${g.emoji || ''} ${g.name}`.trim();
    const amount = svg('text', { class: 'tag-amount', 'text-anchor': 'middle' });
    amount.textContent = yen(g.amount);
    tag.append(name, amount);
    gShadows.append(shadow);
    gBuildings.append(grp);
    gLabels.append(tag);
    return {
      name: g.name,
      x0: gx + F0, x1: gx + F1, y0: gy + F0, y1: gy + F1,
      left, right, top, floors, shadow, tag, nameEl: name, amountEl: amount,
      from: prev.get(g.name) ?? 0,
      to: heightOf(g),
      delay: i * 55,
    };
  });

  function setHeight(b, hh) {
    const { x0, x1, y0, y1 } = b;
    b.left.setAttribute('points', points([P(x0, y1, 0), P(x1, y1, 0), P(x1, y1, hh), P(x0, y1, hh)]));
    b.right.setAttribute('points', points([P(x1, y1, 0), P(x1, y0, 0), P(x1, y0, hh), P(x1, y1, hh)]));
    b.top.setAttribute('points', points([P(x0, y0, hh), P(x1, y0, hh), P(x1, y1, hh), P(x0, y1, hh)]));
    let d = '';
    for (let z = 0.28; z < hh - 0.12; z += 0.28) {
      const a = P(x0 + 0.07, y1, z), b2 = P(x1 - 0.03, y1, z), c = P(x1, y1 - 0.03, z), e = P(x1, y0 + 0.07, z);
      d += `M${fmt(a[0])} ${fmt(a[1])}L${fmt(b2[0])} ${fmt(b2[1])}M${fmt(c[0])} ${fmt(c[1])}L${fmt(e[0])} ${fmt(e[1])}`;
    }
    b.floors.setAttribute('d', d || 'M0 0');
    const k = hh * 0.42;
    b.shadow.setAttribute('points', points([P(x0, y1, 0), P(x0, y0, 0), P(x0 + k, y0 - k, 0), P(x1 + k, y0 - k, 0), P(x1 + k, y1 - k, 0), P(x1, y1, 0)]));
    const [tx, ty] = P((x0 + x1) / 2, (y0 + y1) / 2, hh);
    b.nameEl.setAttribute('x', fmt(tx));
    b.nameEl.setAttribute('y', fmt(ty - 25));
    b.amountEl.setAttribute('x', fmt(tx));
    b.amountEl.setAttribute('y', fmt(ty - 10));
  }

  root.append(defs, gPlate, gShadows, gBuildings, gLabels);
  container.append(root);

  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DURATION = 760;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const start = performance.now();
  const step = (now) => {
    let running = false;
    for (const b of builds) {
      const t = reduce ? 1 : Math.min(1, Math.max(0, (now - start - b.delay) / DURATION));
      if (t < 1) running = true;
      setHeight(b, b.from + (b.to - b.from) * ease(t));
    }
    if (running) requestAnimationFrame(step);
  };
  step(start);
  if (!reduce) requestAnimationFrame(step);
  memory.set(id, new Map(builds.map((b) => [b.name, b.to])));
  return root;
}

// 1 年の月ごとの支出を、立体の棒（1 か月 = 1 本）で並べる。棒の上に金額、下に月を書く。
const short = (n) => (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万` : n > 0 ? `${Math.round(n / 1000) || '<1'}千` : '');

export function renderMonthBars(container, months, { selected = null, onSelect = null } = {}) {
  container.replaceChildren();
  const W = 360, H = 210, LEFT = 6, BASE = 176, TOP = 34, D = 7;
  const n = months.length;
  const slot = (W - LEFT * 2 - D) / n;
  const bw = Math.min(20, slot * 0.62);
  const max = Math.max(1, ...months.map((m) => m.amount));
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bars-svg', role: 'img', 'aria-label': '月ごとの支出の棒グラフ' });
  // 床
  root.append(svg('polygon', { class: 'bars-floor', points: points([[LEFT, BASE], [W - LEFT - D, BASE], [W - LEFT, BASE - D], [LEFT + D, BASE - D]]) }));
  months.forEach((m, i) => {
    const x = LEFT + slot * i + (slot - bw) / 2;
    const h = m.amount > 0 ? Math.max(3, ((BASE - TOP) * m.amount) / max) : 0;
    const g = svg('g', { class: `bar${m.key === selected ? ' selected' : ''}${m.future ? ' future' : ''}`, tabindex: onSelect && !m.future ? '0' : null, role: onSelect ? 'button' : null, 'aria-label': `${m.label} ${yen(m.amount)}` });
    const base = m.key === selected ? '#2b5cff' : '#5b7cff';
    if (h > 0) {
      const y = BASE - h;
      g.append(
        svg('polygon', { points: points([[x + bw, y], [x + bw + D, y - D], [x + bw + D, BASE - D], [x + bw, BASE]]), fill: shade(base, 0, 0.35) }),
        svg('polygon', { points: points([[x, y], [x + D, y - D], [x + bw + D, y - D], [x + bw, y]]), fill: shade(base, 255, 0.45) }),
        svg('rect', { x: fmt(x), y: fmt(y), width: fmt(bw), height: fmt(h), fill: base }),
      );
      const t = svg('text', { x: fmt(x + bw / 2 + D / 2), y: fmt(y - D - 4), class: 'bar-amt', 'text-anchor': 'middle' });
      t.textContent = short(m.amount);
      g.append(t);
    }
    const lab = svg('text', { x: fmt(x + bw / 2), y: BASE + 18, class: 'bar-month', 'text-anchor': 'middle' });
    lab.textContent = m.label;
    g.append(lab);
    // 押しやすいように、列全体を押せる透明の板を置く
    g.append(svg('rect', { x: fmt(LEFT + slot * i), y: 0, width: fmt(slot), height: H, fill: 'transparent' }));
    if (onSelect && !m.future) {
      g.addEventListener('click', () => onSelect(m.key));
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(m.key); } });
    }
    root.append(g);
  });
  container.append(root);
}
