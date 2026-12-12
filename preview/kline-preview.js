
import { createChart } from '/quant-aiteam/ui/chart.js';
const data = window.__DATA__;
const h = (t, p, ...c) => {
  const flat = c.flat(Infinity).filter((x) => x != null && x !== false);
  const m = Object.assign({}, p || {});
  if (flat.length === 1) m.children = flat[0];
  else if (flat.length > 1) m.children = flat;
  return { type: t, props: m };
};
const { KLineChart } = createChart({ createElement: h, Fragment: 'div' });

const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio']);
const SVG_TAGS = new Set(['svg', 'g', 'line', 'rect', 'text', 'polyline', 'polygon', 'path', 'circle', 'title']);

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
  const el = isSvg ? document.createElementNS('http://www.w3.org/2000/svg', node.type)
                   : document.createElement(node.type);
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children') continue;
    if (k === 'style' && v && typeof v === 'object') Object.assign(el.style, v);
    else if (v != null) {
      const name = SVG_CAMEL.has(k) ? k : k.replace(/([A-Z])/g, '-$1').toLowerCase();
      el.setAttribute(name, v);
    }
  }
  if (node.props && node.props.children != null) el.appendChild(render(node.props.children));
  return el;
}

const series = data.series;
const last = series[series.length - 1];
const prev = series[series.length - 2] || last;
const chg = last.close - prev.close;
const pct = prev.close ? (chg / prev.close) * 100 : 0;

document.getElementById('nm').textContent = data.code + ' ' + (data.name || '');
const q = document.getElementById('q');
q.textContent = last.close.toFixed(2) + '  ' + (chg >= 0 ? '+' : '') + chg.toFixed(2)
  + ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%)';
q.style.color = chg >= 0 ? '#ff5a5a' : '#22c88a';
document.getElementById('span').textContent =
  series.length + ' 根 · ' + series[0].date + ' → ' + last.date + ' · 信号 ' + data.signals.length + ' 个';

const host = document.getElementById('chart');
const width = Math.max(900, Math.floor(host.getBoundingClientRect().width));
host.appendChild(render(KLineChart({ series, signals: data.signals, width, height: 460 })));

const sigs = document.getElementById('sigs');
data.signals.slice().reverse().forEach((s) => {
  const div = document.createElement('div');
  div.className = 'sig';
  div.dataset.k = s.kind;
  div.innerHTML = '<span class="k">' + s.kind + '</span>'
    + '<span class="d">' + s.date + '</span>'
    + '<span class="p">' + s.price.toFixed(2) + '</span>'
    + '<span class="r">' + s.reason + '</span>';
  sigs.appendChild(div);
});
window.__ready = true;
