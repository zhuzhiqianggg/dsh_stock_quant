import { createChart } from '/quant-aiteam/ui/chart.js';

const h = (t, p, ...c) => {
  const flat = c.flat(Infinity).filter((x) => x != null && x !== false);
  const merged = Object.assign({}, p || {});
  if (flat.length === 1) merged.children = flat[0];
  else if (flat.length > 1) merged.children = flat;
  return { type: t, props: merged };
};
const { KLineChart } = createChart({ createElement: h, Fragment: 'div' });

const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'textLength']);
const SVG_TAGS = new Set(['svg', 'g', 'line', 'rect', 'text', 'polyline', 'polygon', 'path', 'circle', 'ellipse', 'title', 'defs']);

function render(node) {
  if (node == null || node === false) return document.createTextNode('');
  if (Array.isArray(node)) {
    const frag = document.createDocumentFragment();
    node.forEach((n) => frag.appendChild(render(n)));
    return frag;
  }
  if (typeof node !== 'object') return document.createTextNode(String(node));
  if (typeof node.type === 'function') return render(node.type(node.props));
  const isSvg = SVG_TAGS.has(node.type);
  const el = isSvg
    ? document.createElementNS('http://www.w3.org/2000/svg', node.type)
    : document.createElement(node.type);
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children') continue;
    if (k === 'style' && v && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v != null) {
      const name = SVG_CAMEL.has(k) ? k : k.replace(/([A-Z])/g, '-$1').toLowerCase();
      el.setAttribute(name, v);
    }
  }
  const kids = node.props && node.props.children;
  if (kids != null) el.appendChild(render(kids));
  return el;
}

const watch = window.__WATCH__;
const charts = window.__CHARTS__;
const summary = watch.summary;

const adviceByCode = new Map();
(watch.actionable || []).forEach((a) => adviceByCode.set(a.code, Object.assign({}, a, { blocked: false })));
(watch.blocked || []).forEach((a) => adviceByCode.set(a.code, Object.assign({}, a, { blocked: true })));

const head = document.getElementById('head');
[['all', '全部', summary.total], ['holding', '持仓', summary.holding],
 ['planned', '今日候选', summary.planned], ['tomorrow', '明日关注', summary.tomorrow]]
  .forEach((row, i) => {
    const b = document.createElement('button');
    b.className = 'wtab';
    b.dataset.on = i === 0 ? '1' : '0';
    b.innerHTML = row[1] + '<span class="n">' + row[2] + '</span>';
    head.appendChild(b);
  });
const st = document.createElement('span');
st.className = 'dim';
st.textContent = '共 ' + summary.total + ' 只';
head.appendChild(st);
const ft = document.createElement('span');
ft.className = 'tag ' + (watch.feedUp ? 'ok' : 'warn');
ft.textContent = watch.feedUp ? '行情已连' : '行情离线';
head.appendChild(ft);

const host = document.getElementById('cards');

function metaLine(item) {
  if (item.group === 'holding') {
    const tone = item.pnlPct > 0 ? '#ff5a5a' : item.pnlPct < 0 ? '#22c88a' : '#98a5b6';
    return '<div class="row"><span>持仓</span><b>' + item.shares + ' 股</b>'
      + '<span>成本</span><b>' + item.cost.toFixed(2) + '</b>'
      + '<span>盈亏</span><b style="color:' + tone + '">'
      + (item.pnlPct >= 0 ? '+' : '') + item.pnlPct.toFixed(2) + '%</b></div>';
  }
  if (item.group === 'planned') {
    let out = '<div class="row"><span>计划</span><b>' + item.shares + ' 股 @ '
      + (item.targetPrice || 0).toFixed(2) + '</b>';
    if (item.anomalyPct != null) {
      out += '<span class="tag ' + (Math.abs(item.anomalyPct) >= 16 ? 'bad' : 'ok') + '">异动 '
        + item.anomalyPct.toFixed(1) + '%</span>';
    }
    return out + '</div>';
  }
  let out = '<div class="row"><span>触发</span><b>' + (item.trigger || '—') + '</b></div>';
  if (item.invalidate) {
    out += '<div class="row"><span>失效</span><b style="color:#f5a524">' + item.invalidate + '</b></div>';
  }
  return out;
}

function buildCard(item) {
  const advice = adviceByCode.get(item.code) || null;
  const card = document.createElement('div');
  card.className = 'card';
  if (item.stale) card.dataset.stale = '1';

  const left = document.createElement('div');
  left.className = 'left';

  const pnlTone = item.pnlPct > 0 ? '#ff5a5a' : item.pnlPct < 0 ? '#22c88a' : '#98a5b6';
  const hd = document.createElement('div');
  hd.className = 'whd';
  hd.innerHTML = '<span class="code">' + item.code + '</span>'
    + '<span class="nm">' + (item.name || '—') + '</span>'
    + '<span class="px" style="color:' + (item.group === 'holding' ? pnlTone : '#e9eef6') + '">'
    + (item.price > 0 ? item.price.toFixed(2) : '无报价') + '</span>'
    + (item.stale ? '<span class="tag warn">用日线收盘价</span>' : '');
  left.appendChild(hd);

  const meta = document.createElement('div');
  meta.className = 'wmeta';
  meta.innerHTML = metaLine(item);
  left.appendChild(meta);

  const adv = document.createElement('div');
  adv.className = 'adv';
  if (advice) {
    if (advice.blocked) adv.dataset.blocked = '1';
    else adv.dataset.side = advice.side;
    adv.innerHTML = '<div class="top">'
      + '<span class="tag ' + (advice.blocked ? 'warn' : advice.side === 'buy' ? 'bad' : 'ok') + '">'
      + (advice.blocked ? '被风控拦下' : '可执行') + '</span>'
      + '<span class="act" style="color:' + (advice.side === 'buy' ? '#ff5a5a' : '#22c88a') + '">'
      + advice.action + ' ' + advice.shares + ' 股</span>'
      + '<span class="dim">' + advice.rule + ' @ ' + advice.price.toFixed(2) + '</span></div>'
      + '<div class="why">' + (advice.blocked ? advice.reject : advice.reason) + '</div>';
  } else {
    adv.innerHTML = '<span class="dim">无买卖信号</span>';
  }
  left.appendChild(adv);
  card.appendChild(left);

  const right = document.createElement('div');
  right.className = 'right';
  card.appendChild(right);
  return card;
}

function drawChart(card, item) {
  const right = card.querySelector('.right');
  if (!right) return;
  const chartData = charts[item.code];
  right.innerHTML = '';
  if (!chartData || !chartData.series || !chartData.series.length) {
    right.innerHTML = '<div class="wempty" style="padding:14px">K 线数据不可用</div>';
    return;
  }
  const width = Math.max(360, Math.floor(right.getBoundingClientRect().width) || 620);
  right.appendChild(render(KLineChart({
    series: chartData.series,
    signals: chartData.signals || [],
    width,
    height: 210,
    stop: item.stop || null,
    cost: item.group === 'holding' ? item.cost : null,
  })));
}

if (!watch.items.length) {
  host.innerHTML = '<div class="wempty"><div>还没有需要盯的票</div>'
    + '<div style="margin-top:6px;font-size:11px">持仓、今日计划、明日清单里的票会自动出现在这里</div></div>';
}

const cards = watch.items.map((item) => {
  const card = buildCard(item);
  host.appendChild(card);
  return card;
});

requestAnimationFrame(() => {
  cards.forEach((card, i) => drawChart(card, watch.items[i]));
  window.__ready = true;
});
