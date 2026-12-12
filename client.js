/**
 * dsh-quant-team — Client half, v0.5.
 *
 * One board, data-driven. The layout is CSS Grid tracks, so nodes align without
 * hand-placed coordinates, share one height, and breathe with the viewport.
 *
 *   row 1  时间轴        7 columns, one per phase
 *   row 2  数据          ops, news radar, market feed
 *   row 3  盘前研究      ①宏观 → ⑦组合决策（09:15 死线）
 *   row 4  执行          集合竞价 → 开盘执行 → 今日结论
 *   row 5  盘中事件      盯盘 → 触发 → 减仓 / 加仓通道
 *   row 6  收盘         14:45 → 15:00 → 15:30 → 16:00
 *   below  收盘产出      成果复盘 · 资金面 · 消息面 · 明日清单 · 仓位 · 健康度
 *
 * Clicking any node opens a drawer; the board never reflows.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-quant-team',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_ID = 'quant';
    const NS = 'quantTeam';
    const PKG = '@local/dsh-quant-team';
    // ==================== 内联模块：chart ====================
    // 不 require('./ui/chart.js')：ModuleLoader 的 require 只保证有 'react'，
    // 相对路径在打包环境里解析失败会让整个 client 崩掉，插件从界面消失。
/**
 * K 线图 + BS 标记。
 *
 * 不引入图表库：图上的每个元素都是我们自己算的，这样才能保证
 * **画出来的 B/S 点 与 信号函数输出的点 完全一致**。
 *
 * 布局：
 *   主图   K 线 + MA20 + 止损线 + 异动红线
 *   副图   成交量（放量日高亮）
 *   x 轴   日期
 *
 * 标记：
 *   B1/B2  绿色三角，在 K 线下方（买入）
 *   S1/S2  红色/橙色三角，在 K 线上方（卖出）
 *   每个标记带 title，鼠标悬停看理由
 */
/**
 * K 线图 + BS 标记。
 *
 * 不引入图表库：图上的每个元素都是我们自己算的，这样才能保证
 * **画出来的 B/S 点 与 信号函数输出的点 完全一致**。
 *
 * 导出的是工厂函数而不是组件本身，因为 client.js 是给 ModuleLoader 的
 * 工厂，只能用 require 拿 React —— 顶层 import 在那个上下文里不存在。
 *
 * 布局：
 *   主图   K 线 + MA20 + 止损线 + 成本线
 *   副图   成交量（放量日高亮）
 *   x 轴   日期
 *
 * 标记：
 *   B1/B2  绿色三角，在 K 线下方（买入）
 *   S1     红色三角，在 K 线上方（清仓）
 *   S2     橙色三角，在 K 线上方（减仓）
 *   每个标记带 <title>，悬停看完整理由。
 */

function createChart(React) {
const h = React.createElement;

const PAD = { top: 22, right: 54, bottom: 26, left: 8 };
const MAIN_RATIO = 0.72;

/**
 * 配色遵循 A 股惯例：**红涨绿跌，红买绿卖**。
 *
 * 之前 B 用绿色、S 用红色，是国际惯例（绿买红卖），在 A 股屏幕上读起来
 * 完全反了——用户一眼就觉得"标记颜色错了"，这个判断是对的。
 *
 *   买入（B1/B2） 红系：与"涨"同色，与 K 线阳线一致
 *   卖出（S1/S2） 绿系：与"跌"同色，与 K 线阴线一致
 *   止盈减仓既不是止损也不是买点，用橙色提示
 */
const COLOURS = {
  up: '#ff5a5a',      // A 股：红涨
  down: '#22c88a',    // 绿跌
  ma: '#4c8dff',
  grid: '#1a2430',
  text: '#566274',
  stop: '#ff5a5a',
  anomaly: '#f5a524',
  // 信号名在 v0.7 从 B1/B2/S1/S2 改成了 B/B+/S/S+。
  // 配色表没跟着改，导致所有标记都落到默认色（红）——
  // 表现就是"B 和 S 全变红"。这种改名的连带影响，靠肉眼看不出来。
  B: '#ff5a5a',       // 买入 = 红
  'B+': '#ff8a8a',    // 加仓 = 浅红
  S: '#22c88a',       // 卖出 = 绿
  'S+': '#f5a524',    // 减仓 = 橙
  // 兼容旧名，避免历史数据里的 B1/S1 变成默认色
  B1: '#ff5a5a',
  B2: '#ff8a8a',
  S1: '#22c88a',
  S2: '#f5a524',
};

function niceTicks(min, max, count = 5) {
  if (min === max) return [min];
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let value = start; value <= max + step * 0.001; value += step) ticks.push(Number(value.toFixed(4)));
  return ticks;
}

function KLineChart({
  series = [], signals = [], width = 900, height = 340,
  stop = null, cost = null, visible = null,
}) {
  if (series.length === 0) {
    return h('div', {
      style: { padding: 24, textAlign: 'center', color: COLOURS.text, fontSize: 12 },
    }, '没有 K 线数据');
  }

  // 只画最近 N 根：K 线太少看不粗趋势，太多就糊成一团，250 根是个好平衡
  const shown = visible === null ? series : series.slice(-Math.max(20, visible));
  const offset = series.length - shown.length;

  const MA_STYLES = [
    { key: 'ma5', n: 5, colour: '#f0f6fc', width: 1.1, label: 'MA5' },
    { key: 'ma10', n: 10, colour: '#f5a524', width: 1.1, label: 'MA10' },
    { key: 'ma20', n: 20, colour: '#4c8dff', width: 1.4, label: 'MA20' },
    { key: 'ma60', n: 60, colour: '#a78bfa', width: 1.2, label: 'MA60' },
  ];

  const PAD = { top: 26, right: 62, bottom: 24, left: 8 };
  const MAIN_RATIO = 0.74;
  const mainH = Math.round((height - PAD.top - PAD.bottom) * MAIN_RATIO);
  const volH = height - PAD.top - PAD.bottom - mainH - 10;
  const plotW = Math.max(120, width - PAD.left - PAD.right);

  let lo = Math.min(...shown.map((b) => b.low));
  let hi = Math.max(...shown.map((b) => b.high));
  for (const ref of [stop, cost]) {
    if (typeof ref === 'number' && Number.isFinite(ref)) {
      lo = Math.min(lo, ref);
      hi = Math.max(hi, ref);
    }
  }
  const padding = (hi - lo) * 0.08 || 1;
  lo -= padding;
  hi += padding;

  const y = (price) => PAD.top + mainH - ((price - lo) / (hi - lo)) * mainH;
  const slot = plotW / shown.length;
  // K 线宽度：至少 3px，最多占格子的 82%，这样趋势看得出来
  const candleW = Math.max(3, Math.min(slot * 0.82, 22));
  const xOf = (i) => PAD.left + slot * (i + 0.5);

  const maxVol = Math.max(...shown.map((b) => b.volume), 1);
  const volY = (v) => PAD.top + mainH + 10 + volH - (v / maxVol) * volH;

  // ---- 均线计算（用完整序列，避免开头缺口）----
  const closes = series.map((b) => b.close);
  function movingAverage(n) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < closes.length; i += 1) {
      sum += closes[i];
      if (i >= n) sum -= closes[i - n];
      out.push(i >= n - 1 ? sum / n : null);
    }
    return out;
  }
  const maLines = MA_STYLES.map((style) => ({ ...style, values: movingAverage(style.n) }));

  // ---- 涨跌停识别 ----
  // 主板 10%，创业板/科创板 20%，ST 5%。用收盘价与前收比较，留 0.3% 容差。
  const LIMIT_RULES = [
    { pct: 9.8, label: '涨停', colour: '#ff5a5a' },
    { pct: 19.6, label: '涨停', colour: '#ff5a5a' },
    { pct: 29.4, label: '涨停', colour: '#ff5a5a' },
    { pct: 4.9, label: 'ST涨停', colour: '#ff8a8a' },
  ];
  function limitTag(bar, prevClose) {
    if (!(prevClose > 0)) return null;
    const pct = ((bar.close - prevClose) / prevClose) * 100;
    for (const rule of LIMIT_RULES) {
      if (pct >= rule.pct - 0.3 && pct <= rule.pct + 1.5) return { kind: 'up', ...rule };
    }
    for (const rule of LIMIT_RULES) {
      if (pct <= -rule.pct + 0.3 && pct >= -rule.pct - 1.5) return { kind: 'down', ...rule, label: rule.label.replace('涨停', '跌停') };
    }
    return null;
  }

  const indexOfDate = new Map(series.map((bar, i) => [bar.date, i]));
  const priceTicks = niceTicks(lo, hi, 6);
  const dateStep = Math.max(1, Math.floor(shown.length / 8));

  const maPath = (values) => {
    const segments = [];
    let current = [];
    shown.forEach((bar, i) => {
      const globalIndex = offset + i;
      const v = values[globalIndex];
      if (typeof v === 'number' && Number.isFinite(v)) {
        current.push(`${xOf(i).toFixed(1)},${y(v).toFixed(1)}`);
      } else if (current.length > 0) {
        segments.push(current.join(' '));
        current = [];
      }
    });
    if (current.length > 1) segments.push(current.join(' '));
    return segments;
  };

  const children = [];

  // 网格
  priceTicks.forEach((tick) => {
    children.push(h('line', {
      key: 'grid' + tick, x1: PAD.left, x2: PAD.left + plotW, y1: y(tick), y2: y(tick),
      stroke: COLOURS.grid, strokeWidth: 1, strokeDasharray: '2 5',
    }));
    children.push(h('text', {
      key: 'lbl' + tick, x: PAD.left + plotW + 8, y: y(tick) + 3.5,
      fill: COLOURS.text, fontSize: 10, fontFamily: 'ui-monospace,monospace',
    }, tick.toFixed(2)));
  });

  // 止损线
  if (typeof stop === 'number' && Number.isFinite(stop) && y(stop) > PAD.top && y(stop) < PAD.top + mainH) {
    children.push(h('line', {
      key: 'stopline', x1: PAD.left, x2: PAD.left + plotW, y1: y(stop), y2: y(stop),
      stroke: COLOURS.stop, strokeWidth: 1.2, strokeDasharray: '7 4', opacity: 0.85,
    }));
    children.push(h('text', { key: 'stoplbl', x: PAD.left + 4, y: y(stop) - 4, fill: COLOURS.stop, fontSize: 9.5 },
      '止损 ' + stop.toFixed(2)));
  }

  // 成本线
  if (typeof cost === 'number' && Number.isFinite(cost) && y(cost) > PAD.top && y(cost) < PAD.top + mainH) {
    children.push(h('line', {
      key: 'costline', x1: PAD.left, x2: PAD.left + plotW, y1: y(cost), y2: y(cost),
      stroke: '#7b8794', strokeWidth: 1, strokeDasharray: '2 4',
    }));
    children.push(h('text', { key: 'costlbl', x: PAD.left + plotW - 70, y: y(cost) - 4, fill: '#7b8794', fontSize: 9.5 },
      '成本 ' + cost.toFixed(2)));
  }

  // K 线 + 涨跌停标记
  shown.forEach((bar, i) => {
    const rising = bar.close >= bar.open;
    const colour = rising ? COLOURS.up : COLOURS.down;
    const top = y(Math.max(bar.open, bar.close));
    const bottom = y(Math.min(bar.open, bar.close));
    const globalIndex = offset + i;
    const prevClose = globalIndex > 0 ? series[globalIndex - 1].close : null;
    const tag = limitTag(bar, prevClose);

    children.push(h('line', {
      key: 'w' + bar.date, x1: xOf(i), x2: xOf(i), y1: y(bar.high), y2: y(bar.low),
      stroke: colour, strokeWidth: 1,
    }));
    children.push(h('rect', {
      key: 'b' + bar.date, x: xOf(i) - candleW / 2, y: top,
      width: candleW, height: Math.max(1.5, bottom - top),
      fill: rising ? colour : '#060a0f', stroke: colour, strokeWidth: 1,
    }));

    // 涨停：K 线下方画实心菱形；跌停：上方
    if (tag !== null) {
      const markerY = tag.kind === 'up' ? y(bar.low) + 9 : y(bar.high) - 9;
      const r = Math.max(3, Math.min(candleW * 0.55, 5));
      children.push(h('polygon', {
        key: 'lim' + bar.date,
        points: `${xOf(i)},${markerY - r} ${xOf(i) + r},${markerY} ${xOf(i)},${markerY + r} ${xOf(i) - r},${markerY}`,
        fill: tag.colour, stroke: '#060a0f', strokeWidth: 0.5,
      }));
      children.push(h('title', { key: 'limt' + bar.date },
        `${tag.label} ${bar.date}\n${bar.close.toFixed(2)}`));
    }
  });

  // 均线
  maLines.forEach((line) => {
    maPath(line.values).forEach((points, k) => {
      children.push(h('polyline', {
        key: line.key + k, points, fill: 'none', stroke: line.colour,
        strokeWidth: line.width, opacity: 0.92, strokeLinejoin: 'round',
      }));
    });
  });

  // 成交量
  shown.forEach((bar, i) => {
    const rising = bar.close >= bar.open;
    children.push(h('rect', {
      key: 'v' + bar.date, x: xOf(i) - candleW / 2, y: volY(bar.volume),
      width: candleW, height: Math.max(1, PAD.top + mainH + 10 + volH - volY(bar.volume)),
      fill: rising ? COLOURS.up : COLOURS.down, opacity: 0.55,
    }));
  });

  // 日期轴
  shown.forEach((bar, i) => {
    if (i % dateStep !== 0 && i !== shown.length - 1) return;
    children.push(h('text', {
      key: 'd' + bar.date, x: xOf(i), y: height - 6,
      fill: COLOURS.text, fontSize: 9.5, textAnchor: 'middle',
    }, String(bar.date).slice(2).replace(/-/g, '/')));
  });

  // ---- BS 买卖标记 ----
  signals.forEach((signal, k) => {
    const globalIndex = indexOfDate.get(signal.date);
    if (globalIndex === undefined) return;
    const local = globalIndex - offset;
    if (local < 0 || local >= shown.length) return;

    const bar = shown[local];
    const colour = COLOURS[signal.kind] ?? COLOURS.up;
    const isBuy = signal.kind.startsWith('B');
    const anchorY = isBuy ? y(bar.low) + 13 : y(bar.high) - 13;
    const dir = isBuy ? 1 : -1;
    const size = Math.max(5, Math.min(candleW * 0.8, 8));

    // 三角 + 字母，比只有三角更容易认
    children.push(h('polygon', {
      key: 'sig' + k,
      points: `${xOf(local)},${anchorY + dir * size} ${xOf(local) - size},${anchorY - dir * size} ${xOf(local) + size},${anchorY - dir * size}`,
      fill: colour, stroke: '#060a0f', strokeWidth: 0.8,
    }));
    children.push(h('text', {
      key: 'sigt' + k, x: xOf(local), y: anchorY + dir * (size + 9),
      fill: colour, fontSize: 9, textAnchor: 'middle', fontWeight: 700,
    }, signal.kind));
    children.push(h('title', { key: 'sigtt' + k },
      `${signal.kind} ${signal.date}\n${signal.price.toFixed(2)}\n${signal.reason}`));
  });

  // 均线图例（画在左上角，像行情软件那样）
  let legendX = PAD.left + 2;
  maLines.forEach((line) => {
    const lastValue = [...line.values].reverse().find((v) => typeof v === 'number');
    const label = `${line.label} ${lastValue === undefined ? '--' : lastValue.toFixed(2)}`;
    children.push(h('text', {
      key: 'lg' + line.key, x: legendX, y: PAD.top - 9,
      fill: line.colour, fontSize: 9.5, fontFamily: 'ui-monospace,monospace',
    }, label));
    legendX += label.length * 6.2 + 14;
  });

  return h('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width: '100%',
    height,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': 'K线图与买卖标记',
    style: {
      display: 'block', width: '100%', height: `${height}px`, minHeight: `${height}px`,
      background: '#080c11', borderRadius: 8,
    },
  }, children);
}

/** 图例：颜色与信号类型的对应关系，放在图下方。 */
function ChartLegend({ hasSignals = false }) {
  const items = [
    [COLOURS.B1, 'B1 建仓'],
    [COLOURS.B2, 'B2 加仓'],
    [COLOURS.S1, 'S1 清仓'],
    [COLOURS.S2, 'S2 减仓'],
    [COLOURS.ma, 'MA20'],
  ];
  return h('div', {
    style: { display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 10, color: COLOURS.text, padding: '6px 4px 0' },
  }, items.map(([colour, label]) => h('span', { key: label, style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, [
    h('i', {
      key: 'i', style: { width: 8, height: 8, borderRadius: 2, background: colour, display: 'inline-block' },
    }),
    label,
  ])), hasSignals ? null : h('span', { key: 'none', opacity: 0.7 }, '（本区间无信号）'));
}

return { KLineChart, ChartLegend };
}

    // ==================== 内联模块：markdown ====================
/**
 * 极简 Markdown 渲染。
 *
 * 为什么自己写：插件里不能随便引第三方库（打包体积、版本冲突）。
 * 而 agent 输出的 Markdown 不渲染，满屏都是 ## 和 **，根本没法读。
 *
 * 支持：标题、粗体、斜体、行内代码、代码块、列表、引用、链接、分割线、表格。
 * 不支持：HTML 直出（安全考虑，一律转义）。
 */

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 行内元素：粗体、斜体、代码、链接。 */
function inline(text) {
  let out = escapeHtml(text);
  // 行内代码先处理，避免里面的 * 被当粗体
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return out;
}

/**
 * 把 Markdown 转成 HTML 字符串。
 *
 * 逐行扫描，维护"当前在哪个块里"（段落/列表/代码块/表格），
 * 遇到块边界就收口。这是最朴素但足够可靠的做法。
 */
function renderMarkdown(source) {
  if (source === null || source === undefined) return '';
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCode = false;
  let codeBuffer = [];
  let listType = null;   // 'ul' | 'ol'
  let inTable = false;
  let tableHead = true;

  const closeList = () => {
    if (listType !== null) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push('</tbody></table>');
      inTable = false;
      tableHead = true;
    }
  };

  for (const raw of lines) {
    // 代码块
    if (raw.trimStart().startsWith('```')) {
      if (inCode) {
        out.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
        codeBuffer = [];
        inCode = false;
      } else {
        closeList();
        closeTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuffer.push(raw);
      continue;
    }

    const line = raw.trimEnd();

    // 空行：收口所有块
    if (line.trim() === '') {
      closeList();
      closeTable();
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      closeList();
      closeTable();
      out.push('<hr class="md-hr">');
      continue;
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading !== null) {
      closeList();
      closeTable();
      const level = heading[1].length;
      out.push(`<h${level} class="md-h${level}">${inline(heading[2])}</h${level}>`);
      continue;
    }

    // 引用
    if (line.trimStart().startsWith('>')) {
      closeList();
      closeTable();
      out.push(`<blockquote class="md-quote">${inline(line.trimStart().slice(1).trim())}</blockquote>`);
      continue;
    }

    // 表格
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      // 分隔行 |---|---|
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        continue;
      }
      closeList();
      if (!inTable) {
        inTable = true;
        tableHead = true;
        out.push('<table class="md-table"><thead><tr>');
        out.push(cells.map((c) => `<th>${inline(c)}</th>`).join(''));
        out.push('</tr></thead><tbody>');
        tableHead = false;
        continue;
      }
      out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      continue;
    } else {
      closeTable();
    }

    // 无序列表
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet !== null) {
      if (listType !== 'ul') {
        closeList();
        out.push('<ul class="md-ul">');
        listType = 'ul';
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }

    // 有序列表
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ordered !== null) {
      if (listType !== 'ol') {
        closeList();
        out.push('<ol class="md-ol">');
        listType = 'ol';
      }
      out.push(`<li>${inline(ordered[1])}</li>`);
      continue;
    }

    // 普通段落
    closeList();
    out.push(`<p class="md-p">${inline(line)}</p>`);
  }

  if (inCode && codeBuffer.length > 0) {
    out.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
  }
  closeList();
  closeTable();

  return out.join('');
}

const MARKDOWN_CSS = `
.md{font-size:12.5px;line-height:1.72;color:var(--tx2);word-break:break-word}
.md-p{margin:0 0 8px}
.md-p:last-child{margin-bottom:0}
.md-h1,.md-h2,.md-h3,.md-h4,.md-h5,.md-h6{color:var(--tx);font-weight:650;margin:14px 0 7px;line-height:1.4}
.md-h1{font-size:16px;padding-bottom:6px;border-bottom:1px solid var(--line)}
.md-h2{font-size:14.5px}
.md-h3{font-size:13px}
.md-h4,.md-h5,.md-h6{font-size:12.5px;color:var(--tx2)}
.md-h1:first-child,.md-h2:first-child,.md-h3:first-child{margin-top:0}
.md-code{background:#1a2430;padding:1px 5px;border-radius:4px;font-family:ui-monospace,monospace;
         font-size:11.5px;color:#9dc0ff}
.md-pre{background:#0a0f14;border:1px solid #1a2430;border-radius:8px;padding:10px 12px;
        overflow-x:auto;margin:0 0 10px}
.md-pre code{font-family:ui-monospace,monospace;font-size:11px;line-height:1.6;color:#b8c6d9;
             white-space:pre}
.md-ul,.md-ol{margin:0 0 8px;padding-left:20px}
.md-ul li,.md-ol li{margin-bottom:3px}
.md-quote{border-left:3px solid #2b3947;padding:2px 0 2px 12px;margin:0 0 8px;color:var(--tx3)}
.md-hr{border:0;border-top:1px solid var(--line);margin:12px 0}
.md-table{border-collapse:collapse;width:100%;margin:0 0 10px;font-size:11.5px}
.md-table th{text-align:left;color:var(--tx3);font-weight:500;padding:5px 9px;
             border-bottom:1px solid var(--line);white-space:nowrap}
.md-table td{padding:5px 9px;border-bottom:1px solid #151b23;vertical-align:top}
.md a{color:#4c8dff;text-decoration:none}
.md a:hover{text-decoration:underline}
.md strong{color:var(--tx);font-weight:650}
`;

    const { KLineChart, ChartLegend } = createChart(React);
    // ==================== 内联结束 ====================

    const zh = {
      panel: '观澜台',
      refresh: '刷新', retry: '重试', loading: '读取中…', offline: '读不到量化台',
      offlineWhy: '宿主没有响应 /quant/api/state。',
      live: '实盘', simulated: '模拟盘', auto: '全自动', semi: '半自动', manual: '人工',
      equity: '总资产', dayPnl: '今日',
      navFlow: '主流程图', navWatch: '盯盘台', navBook: '持仓与账本', navOrders: '委托与成交',
      navEvents: '事件流', navChat: '群聊', navTeam: '成员与配置', navRules: '规则与阈值',
      quickRun: '跑今日链路', quickSync: '同步账户',
      rData: '数据', rPre: '盘前研究', rExec: '执行', rWatch: '盘中事件', rClose: '收盘',
      rOut: '收盘产出', rPlan: '今日结论', rTomorrow: '明日计划',
      plan: '今日计划', noPlan: '还没有计划', buy: '买入', sell: '卖出',
      code: '代码', name: '名称', shares: '数量', price: '价格', stop: '止损', amount: '金额', reason: '理由',
      detail: '理由明细', wrong: '什么情况下我错了', wrongSell: '不作处置会怎样',
      positions: '持仓', closeReview: '成果复盘', flows: '资金面监控', news: '消息面',
      tomorrow: '明日关注清单', weight: '仓位看板', health: '策略健康度',
      anomaly: '异动风险',
      cfgIdentity: '身份与职责', cfgModel: '模型', cfgPrompt: '提示词 / 性格',
      cfgSkills: '技能', cfgTools: '工具', cfgPerm: '权限', cfgMem: '记忆 / 上下文', cfgTrigger: '触发方式',
      provider: '供应商', model: '模型', effort: '推理强度', maxTokens: '最大输出', fallback: '备用模型',
      sysPrompt: '系统提示', personality: '性格', outFmt: '输出格式',
      canApprove: '可审批', canTrade: '可下单', veto: '一票否决', canRule: '可改规则',
      sessMem: '会话记忆', longMem: '长期备忘', ctxBudget: '上下文预算',
      sched: '定时', eventTrigger: '事件触发', manualTrigger: '手动',
      save: '保存', cancel: '取消', edit: '编辑',
      noData: '暂无数据',
      status: '状态', running: '运行中', done: '已交付', idle: '等待', failed: '失败', deadline: '死线',
      wHolding: '持仓', wPlanned: '今日候选', wTomorrow: '明日关注',
      adviceYes: '可执行', adviceNo: '被风控拦下', noAdvice: '无买卖信号',
      stalePrice: '用日线收盘价', noQuote: '无报价',
      rule: '规则', action: '动作', checks: '风控检查',
    };

    const en = {
      panel: 'Guanlan',
      refresh: 'Refresh', retry: 'Retry', loading: 'Loading…', offline: 'Cannot read the desk',
      offlineWhy: 'The host did not answer /quant/api/state.',
      live: 'Live', simulated: 'Simulated', auto: 'Auto', semi: 'Semi', manual: 'Manual',
      equity: 'Equity', dayPnl: 'Day',
      navFlow: 'Flow chart', navWatch: 'Watch', navBook: 'Book', navOrders: 'Orders',
      navEvents: 'Events', navChat: 'Chat', navTeam: 'Team', navRules: 'Rules',
      quickRun: 'Run the day', quickSync: 'Sync account',
      rData: 'Data', rPre: 'Pre-market', rExec: 'Execution', rWatch: 'Live events', rClose: 'Close',
      rOut: 'Close output', rPlan: "Today’s plan", rTomorrow: 'Tomorrow',
      plan: "Today's plan", noPlan: 'No plan yet', buy: 'Buy', sell: 'Sell',
      code: 'Code', name: 'Name', shares: 'Qty', price: 'Price', stop: 'Stop', amount: 'Amount', reason: 'Why',
      detail: 'Reasoning', wrong: 'What proves me wrong', wrongSell: 'Cost of doing nothing',
      positions: 'Positions', closeReview: 'Review', flows: 'Sector flows', news: 'News',
      tomorrow: 'Tomorrow watchlist', weight: 'Exposure', health: 'Strategy health',
      anomaly: 'Anomaly risk',
      cfgIdentity: 'Identity', cfgModel: 'Model', cfgPrompt: 'Prompt', cfgSkills: 'Skills',
      cfgTools: 'Tools', cfgPerm: 'Permissions', cfgMem: 'Memory', cfgTrigger: 'Triggers',
      provider: 'Provider', model: 'Model', effort: 'Effort', maxTokens: 'Max tokens', fallback: 'Fallback',
      sysPrompt: 'System prompt', personality: 'Personality', outFmt: 'Output',
      canApprove: 'Approves', canTrade: 'Trades', veto: 'Veto', canRule: 'Edits rules',
      sessMem: 'Session memory', longMem: 'Long-term', ctxBudget: 'Context budget',
      sched: 'Schedule', eventTrigger: 'Event', manualTrigger: 'Manual',
      save: 'Save', cancel: 'Cancel', edit: 'Edit',
      noData: 'No data yet',
      status: 'Status', running: 'running', done: 'done', idle: 'waiting', failed: 'failed', deadline: 'deadline',
    };

    // ------------------------------------------------------------------ style
    const CSS = MARKDOWN_CSS + `
.qd{--bg:#060a0f;--panel:#0d1319;--line:#1e2833;--line2:#2b3947;--tx:#e9eef6;--tx2:#98a5b6;--tx3:#566274;
    --acc:#4c8dff;--up:#ff5a5a;--dn:#22c88a;--warn:#f5a524;--cyan:#22d3ee;
    display:flex;flex-direction:column;height:100%;min-height:0;background:var(--bg);color:var(--tx);
    font-family:var(--dsw-font-family,ui-sans-serif,system-ui,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);
    font-size:13px;line-height:1.5;container-type:inline-size;container-name:qd}
.qd *{box-sizing:border-box}
.qd ::-webkit-scrollbar{width:9px;height:9px}
.qd ::-webkit-scrollbar-track{background:transparent}
.qd ::-webkit-scrollbar-thumb{background:#222c38;border-radius:9px;border:2px solid transparent;background-clip:content-box}
.qd ::-webkit-scrollbar-thumb:hover{background:#33414f;background-clip:content-box}
.qd-top{display:flex;align-items:center;gap:13px;padding:10px 18px;border-bottom:1px solid var(--line);
        background:linear-gradient(180deg,#101720,#080c11);flex:none}
.qd-logo{width:27px;height:27px;border-radius:8px;background:linear-gradient(140deg,#1f6feb,#0b3b8c);
         display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;color:#fff;
         flex:none;border:0;cursor:pointer;padding:0;font-family:inherit;transition:filter .12s}
.qd-logo:hover{filter:brightness(1.15)}
.qd-home{border:1px solid var(--line2);background:#121a23;color:var(--tx2);border-radius:6px;
         padding:4px 10px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;flex:none}
.qd-home:hover{background:#18212c;color:var(--tx)}
.qd-ttl{font-size:14px;font-weight:650;white-space:nowrap}
.qd-ttl small{display:block;font-size:10.5px;color:var(--tx3);font-weight:400}
.qd-grow{flex:1}
.qd-kv{display:flex;align-items:baseline;gap:5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.qd-kv b{font-size:14px;font-weight:650}
.qd-kv span{font-size:10px;color:var(--tx3)}
.qd-btn{border:1px solid var(--line2);background:#121a23;color:var(--tx);border-radius:6px;
        padding:4px 11px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
.qd-btn:hover:not([disabled]){background:#18212c}
.qd-btn[disabled]{opacity:.45;cursor:not-allowed}
.qd-seg{display:flex;border:1px solid var(--line2);border-radius:6px;overflow:hidden;flex:none}
.qd-seg button{border:0;background:none;color:var(--tx3);font:inherit;font-size:11px;padding:4px 11px;cursor:pointer}
.qd-seg button[aria-pressed="true"]{background:rgba(34,200,138,.14);color:var(--dn);font-weight:600}
.qd-main{flex:1;display:flex;min-height:0}
.qd-stage{flex:1;min-width:0;min-height:0;position:relative;overflow:auto;
  display:flex;flex-direction:column;background:
  radial-gradient(ellipse 60% 40% at 20% 18%, rgba(76,141,255,.05), transparent 62%),
  radial-gradient(ellipse 55% 40% at 80% 82%, rgba(34,200,138,.04), transparent 62%),#060a0f}
.qd-board{--gutter:clamp(56px,3.6vw,74px);--gap-x:clamp(12px,1.05vw,20px);--gap-y:clamp(12px,1.5vh,24px);
  display:grid;grid-template-columns:var(--gutter) repeat(7,minmax(0,1fr));
  grid-auto-rows:min-content;gap:var(--gap-y) var(--gap-x);
  padding:clamp(10px,1.4vh,18px) clamp(10px,1.2vw,20px) 26px clamp(8px,.8vw,14px);min-width:1180px}
.qd-rl{grid-column:1;align-self:start;text-align:right;padding:18px 10px 0 0;
       font-size:10px;letter-spacing:1.1px;color:#3f4c5d;line-height:1.3}
.qd-tl{display:flex;flex-direction:column;align-items:center;gap:3px;padding:2px 0 10px;
       border-bottom:1px solid var(--line);position:relative;min-width:0}
.qd-tl .t{font-size:11px;font-weight:600;color:var(--tx2);font-variant-numeric:tabular-nums;
          white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.qd-tl .k{font-size:9px;color:#39424f;letter-spacing:.6px;white-space:nowrap;max-width:100%;overflow:hidden}
.qd-tl[data-hl="1"] .t{color:var(--warn)}
.qd-tl[data-hl="2"] .t{color:var(--acc)}
.qd-tl[data-now="1"]::after{content:"";position:absolute;bottom:-4px;left:50%;width:6px;height:6px;
  border-radius:99px;background:var(--cyan);transform:translateX(-50%);box-shadow:0 0 8px var(--cyan)}
.qd-n{position:relative;display:flex;flex-direction:column;justify-content:center;gap:3px;
  min-height:clamp(64px,7.6vh,84px);padding:clamp(9px,1vh,13px) clamp(10px,.85vw,15px);
  border-radius:10px;border:1px solid var(--line2);background:var(--panel);cursor:pointer;
  transition:border-color .14s,background .14s;min-width:0;overflow:hidden;text-align:left}
.qd-n:hover{border-color:#3d4d5f;background:#101821}
.qd-n .hd{display:flex;align-items:center;gap:5px;font-size:10px;font-weight:600;letter-spacing:.2px;
  color:var(--tx3);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:none}
.qd-n .ti{font-size:clamp(11.5px,1vw,13px);font-weight:650;color:var(--tx);line-height:1.35;
  word-break:break-word;overflow-wrap:anywhere}
.qd-n .sb{font-size:clamp(9.5px,.78vw,10.5px);color:var(--tx3);line-height:1.4;
  word-break:break-word;overflow-wrap:anywhere}
.qd-n .dot{width:6px;height:6px;border-radius:99px;flex:none;background:#39424f}
.qd-n[data-s="done"]{border-color:rgba(34,200,138,.45);background:rgba(34,200,138,.06)}
.qd-n[data-s="done"] .hd{color:var(--dn)}.qd-n[data-s="done"] .dot{background:var(--dn)}
.qd-n[data-s="running"]{border-color:var(--acc);background:rgba(76,141,255,.10);box-shadow:0 0 0 1px rgba(76,141,255,.25)}
.qd-n[data-s="running"] .hd{color:#9dc0ff}
.qd-n[data-s="running"] .dot{background:var(--acc);animation:qd-pulse 1.5s infinite}
@keyframes qd-pulse{0%,100%{opacity:1}50%{opacity:.25}}
.qd-n[data-s="deadline"]{border-color:var(--warn);background:rgba(245,165,36,.09);border-width:1.5px}
.qd-n[data-s="deadline"] .hd{color:var(--warn)}
.qd-n[data-s="event"]{border-color:#8a6420;background:rgba(245,165,36,.05)}
.qd-n[data-s="event"] .hd{color:var(--warn)}
.qd-n[data-s="danger"]{border-color:#7a2b3d;background:rgba(225,29,72,.07)}
.qd-n[data-s="danger"] .hd{color:var(--up)}
.qd-n[data-s="muted"]{opacity:.62}
.qd-n[data-s="accent"]{border-color:var(--acc);background:rgba(76,141,255,.08)}
.qd-arw{position:absolute;top:50%;right:calc(-1 * var(--gap-x));width:var(--gap-x);height:1px;
  background:#2b3947;z-index:1;pointer-events:none}
.qd-arw::after{content:"";position:absolute;right:2px;top:-2.5px;border:3px solid transparent;border-left-color:#2b3947}
.qd-n[data-s="done"] .qd-arw{background:rgba(34,200,138,.55)}
.qd-n[data-s="done"] .qd-arw::after{border-left-color:rgba(34,200,138,.55)}
.qd-band{grid-column:2 / -1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));
  gap:var(--gap-x);border-left:2px solid rgba(245,165,36,.4);padding:8px 0 8px 12px;align-items:stretch;
  background:linear-gradient(90deg,rgba(245,165,36,.045),transparent 60%);border-radius:8px}
.qd-band .qd-n{min-height:clamp(60px,7vh,78px)}
.qd-box{grid-column:2 / -1;border:1px solid var(--line);border-radius:11px;background:var(--panel);
  padding:12px 14px;min-width:0;overflow:hidden}
.qd-center{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-bottom:10px;font-size:11.5px}
.qd-tag{font-size:9.5px;padding:1px 8px;border-radius:99px;font-weight:600;white-space:nowrap}
.qd-tag.buy{background:rgba(255,90,90,.16);color:#ff8a8a}
.qd-tag.sell{background:rgba(34,200,138,.16);color:#5fe0b0}
.qd-dim{color:var(--tx3);font-size:11px}
.qd-mono{font-variant-numeric:tabular-nums;font-family:ui-monospace,Menlo,monospace}
.qd-tbl{width:100%;border-collapse:collapse;font-size:11.5px;font-variant-numeric:tabular-nums}
.qd-tbl th{text-align:left;font-weight:500;color:var(--tx3);font-size:9.5px;letter-spacing:.5px;
  padding:5px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
.qd-tbl td{padding:6px 8px;border-bottom:1px solid #151b23;white-space:nowrap}
.qd-tbl td.reason{white-space:normal;color:var(--tx3);font-size:10.5px;max-width:320px}
.qd-tbl tbody tr{cursor:pointer;transition:background .12s}
.qd-tbl tbody tr:hover{background:#101821}
.qd-tbl tbody tr[data-on="1"]{background:rgba(76,141,255,.09);box-shadow:inset 2px 0 0 var(--acc)}
.qd-tbl .chev{color:var(--tx3);text-align:right;width:18px}
.qd-tbl tbody tr[data-on="1"] .chev{color:var(--acc)}
.qd-detail{margin-top:12px;border-top:1px solid var(--line);padding-top:12px}
.qd-dhd{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;margin-bottom:10px;min-width:0}
.qd-dg{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.qd-ds{border:1px solid #1a222c;border-radius:8px;padding:8px 10px;background:#0a0f14;min-width:0;overflow:hidden}
.qd-ds .dk{font-size:9px;letter-spacing:.6px;color:var(--tx3);margin-bottom:3px}
.qd-ds .dv{font-size:10px;color:var(--tx2);line-height:1.5;word-break:break-word;overflow-wrap:anywhere}
.qd-ds[data-t="warn"]{border-color:#3a2f18}.qd-ds[data-t="warn"] .dk{color:var(--warn)}
.qd-ds[data-t="bad"]{border-color:#3a2020}.qd-ds[data-t="bad"] .dk{color:var(--up)}
.qd-bar{height:2px;background:#161d26;border-radius:2px;margin-top:6px;overflow:hidden}
.qd-bar i{display:block;height:100%;border-radius:2px}
.qd-dw{margin-top:10px;font-size:10.5px;color:var(--tx3);line-height:1.6;word-break:break-word}
.qd-cards{grid-column:2 / -1;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));
          gap:clamp(10px,1vw,16px);min-width:0}
.qd-card{position:relative;display:flex;flex-direction:column;gap:8px;min-height:132px;
         padding:14px 16px;border-radius:14px;border:1px solid #1a2532;
         background:linear-gradient(160deg,#0e151d,#0a0f15);cursor:pointer;
         transition:border-color .16s,transform .16s,box-shadow .16s;overflow:hidden;
         font-family:inherit;text-align:left;color:inherit}
.qd-card:hover{border-color:#2f4052;transform:translateY(-2px);box-shadow:0 8px 24px rgba(0,0,0,.35)}
.qd-card[data-state="running"]{border-color:rgba(76,141,255,.55);
  box-shadow:0 0 0 1px rgba(76,141,255,.22),0 6px 26px rgba(76,141,255,.12)}
.qd-card[data-state="done"]{border-color:rgba(34,200,138,.42)}
.qd-card[data-state="waiting"]{border-color:#3a2f18}
.qd-card[data-state="blocked"]{border-color:rgba(255,90,90,.45)}
.qd-card[data-state="idle"]{opacity:.72}
.qd-card .ch{display:flex;align-items:center;gap:8px;min-width:0}
.qd-card .ci{width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;
             font-size:13px;background:#141c25;flex:none}
.qd-card .cn{font-size:12.5px;font-weight:650;color:var(--tx);white-space:nowrap;
             overflow:hidden;text-overflow:ellipsis;min-width:0}
.qd-card .cs{margin-left:auto;font-size:10px;font-weight:600;white-space:nowrap;flex:none}
.qd-card[data-state="running"] .cs{color:#8fb9ff}
.qd-card[data-state="done"] .cs{color:var(--dn)}
.qd-card[data-state="waiting"] .cs{color:var(--warn)}
.qd-card[data-state="blocked"] .cs{color:var(--up)}
.qd-card[data-state="idle"] .cs{color:#4a5563}
.qd-card .ct{font-size:11.5px;color:var(--tx2);line-height:1.55;flex:1;
             display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;
             word-break:break-word}
.qd-card .cf{display:flex;align-items:center;gap:6px;font-size:9.5px;color:#3f4c5d;
             font-variant-numeric:tabular-nums}
.qd-card.add{align-items:center;justify-content:center;border-style:dashed;color:#4a5563;
             font-size:12px;text-align:center}
.qd-card.add:hover{color:var(--tx2);border-color:#3a4a5c}
/* ---------- 盯盘台 ---------- */
/* ---------- 卡片视图布局 ---------- */
.qd-cardsWrap{display:flex;flex-direction:column;gap:clamp(14px,1.6vh,22px);
              padding:clamp(10px,1.4vh,18px) clamp(12px,1.4vw,22px) 26px;min-width:0}
.qd-cgroup{display:flex;flex-direction:column;gap:10px;min-width:0}
.qd-cgroupHead{font-size:10px;letter-spacing:1.4px;color:#3f4c5d;text-transform:uppercase;
               padding-left:2px;border-left:2px solid #2b3947;padding-left:10px;line-height:1.2}
.qd-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));
          gap:clamp(10px,1vw,16px);min-width:0}
/* 卡片本身不再撑满整行 */
.qd-card{width:100%;min-height:128px}

/* ---------- 运行开关 ---------- */
.qd-modalMask{position:fixed;inset:0;background:rgba(2,5,9,.72);backdrop-filter:blur(3px);
              display:flex;align-items:center;justify-content:center;z-index:200;
              animation:qd-fade-in .14s ease-out}
@keyframes qd-fade-in{from{opacity:0}to{opacity:1}}
.qd-modal{width:min(520px,90vw);max-height:82vh;background:#0b1118;border:1px solid var(--line2);
          border-radius:14px;box-shadow:0 24px 70px rgba(0,0,0,.6);display:flex;flex-direction:column;
          overflow:hidden}
.qd-modalHd{display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--line)}
.qd-modalHd b{font-size:14px;font-weight:650}
.qd-modalX{margin-left:auto;background:none;border:0;color:var(--tx3);font-size:15px;cursor:pointer;
           padding:2px 6px;border-radius:5px;line-height:1}
.qd-modalX:hover{background:#18212c;color:var(--tx)}
.qd-modalBody{padding:14px 16px 18px;overflow:auto}

.qd-switchRow{display:flex;align-items:center;gap:14px;padding:11px 0;border-bottom:1px solid #151b23}
.qd-switchRow:last-of-type{border-bottom:0}
.qd-switchText{flex:1;min-width:0}
.qd-switchLabel{font-size:12.5px;font-weight:600;color:var(--tx);margin-bottom:3px}
.qd-switchHint{font-size:10.5px;color:var(--tx3);line-height:1.5}
.qd-switch{flex:none;width:42px;height:23px;border-radius:99px;border:1px solid var(--line2);
           background:#151d27;cursor:pointer;position:relative;transition:background .16s,border-color .16s;
           padding:0}
.qd-switch .knob{position:absolute;top:2px;left:2px;width:17px;height:17px;border-radius:99px;
                 background:#5d6a7b;transition:transform .16s,background .16s}
.qd-switch.on{background:rgba(76,141,255,.25);border-color:rgba(76,141,255,.65)}
.qd-switch.on .knob{transform:translateX(19px);background:#4c8dff}
.qd-switch.on.danger{background:rgba(255,90,90,.22);border-color:rgba(255,90,90,.6)}
.qd-switch.on.danger .knob{background:#ff5a5a}
.qd-switch:disabled{opacity:.5;cursor:not-allowed}

.qd-switchSummary{margin-top:14px;padding:9px 11px;border-radius:8px;font-size:11.5px;
                  background:#0d1419;color:var(--tx2);border-left:3px solid var(--line2)}
.qd-switchSummary.ok{background:rgba(34,200,138,.08);border-left-color:var(--dn);color:var(--dn)}
.qd-switchBlockers{margin-top:8px;font-size:10.5px;color:var(--warn);line-height:1.7}
.qd-switchNote{margin-top:14px;font-size:10px;color:var(--tx3);line-height:1.7;word-break:break-all}
.qd-switchNote code{font-size:9.5px}

/* ---------- 群聊（QQ/微信风格）---------- */
/* 团队页工具栏 */
.qd-teamtool{display:flex;align-items:center;gap:8px;flex-wrap:wrap;
             padding:10px 12px;margin:0 12px 10px;background:#0d1319;
             border:1px solid var(--line);border-radius:10px}
.qd-addform{margin:0 12px 10px;padding:12px;background:#0d1319;
            border:1px solid var(--line2);border-radius:10px}
.qd-addform .qd-field{margin-bottom:7px}
.qd-input{flex:1;min-width:0;background:#0c1117;border:1px solid var(--line2);border-radius:6px;
          padding:5px 9px;font:inherit;font-size:11.5px;color:var(--tx);outline:none}
.qd-input:focus{border-color:rgba(76,141,255,.6)}

.qd-chatWrap{display:flex;flex-direction:column;flex:1;min-height:0;
             background:#0a0f15;border:1px solid var(--line);border-radius:12px;overflow:hidden;
             margin:12px}
.qd-chatHead{display:flex;align-items:center;gap:10px;padding:11px 16px;
             border-bottom:1px solid var(--line);background:#0d1319;flex:none;font-size:13px}
.qd-chatBody{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;
             padding:18px clamp(14px,2vw,28px);display:flex;flex-direction:column;gap:16px;
             scroll-behavior:smooth;align-items:stretch}
.qd-chatTime{align-self:center;font-size:10.5px;color:#3f4c5d;background:#0d1319;
             padding:3px 10px;border-radius:99px}
/* 短消息保持聊天气泡的紧凑感 */
.qd-msg{display:flex;gap:10px;align-items:flex-start;
        max-width:min(68ch, 70%);min-width:0}
/* 长消息（宏观报告、复盘）铺满可用宽度——挤在一条里两侧全白更丑 */
.qd-msg.long{max-width:100%;width:100%}
.qd-msg.long .qd-bubbleWrap{flex:1;min-width:0}
.qd-msg.long .qd-bubble{width:100%}
.qd-msg.self{flex-direction:row-reverse;align-self:flex-end}
.qd-avatar{width:34px;height:34px;border-radius:9px;flex:none;display:flex;align-items:center;
           justify-content:center;font-size:14px;font-weight:700;color:#fff;
           box-shadow:0 2px 8px rgba(0,0,0,.3)}
.qd-bubbleWrap{display:flex;flex-direction:column;gap:4px;min-width:0}
.qd-msg.self .qd-bubbleWrap{align-items:flex-end}
.qd-msg.self.long .qd-bubbleWrap{align-items:stretch}
.qd-msgName{font-size:10.5px;color:#566274;padding:0 4px}
.qd-bubble{background:#141c26;border-radius:10px;padding:10px 14px;position:relative;
           border:1px solid #1e2833;min-width:0;max-width:100%;
           word-break:break-word;overflow-wrap:anywhere}
.qd-msg.self .qd-bubble{background:#1f6f3f;border-color:#2a7a4a}
.qd-msg.self .md{color:#e8f5ee}
.qd-msg.self .md strong{color:#fff}
.qd-bubble .md{font-size:12.5px}
.qd-bubble .md-h1,.qd-bubble .md-h2,.qd-bubble .md-h3{font-size:13px;margin-top:8px}
.qd-bubble .md-h1:first-child,.qd-bubble .md-h2:first-child{margin-top:0}
.qd-bubble .md-pre{background:#0a0f14;margin:6px 0}
.qd-bubble .md-table{font-size:11px}

.qd-watch{grid-column:2 / -1;display:flex;flex-direction:column;gap:clamp(10px,1vw,16px);min-width:0}
.qd-whead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;margin-bottom:2px}
.qd-wtabs{display:flex;gap:6px;flex-wrap:wrap}
.qd-wtab{border:1px solid var(--line2);background:#0f161e;color:var(--tx3);border-radius:8px;
         padding:5px 12px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
.qd-wtab[data-on="1"]{background:rgba(76,141,255,.14);border-color:rgba(76,141,255,.5);color:#9dc0ff;font-weight:600}
.qd-wtab .n{margin-left:6px;font-variant-numeric:tabular-nums;opacity:.8}
.qd-wcard{border:1px solid var(--line);border-radius:12px;background:var(--panel);padding:12px 14px;
          min-width:0;display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr);gap:14px}
.qd-wcard[data-stale="1"]{border-color:#3a2f18}
.qd-wleft{display:flex;flex-direction:column;gap:8px;min-width:0}
.qd-whd{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.qd-whd .code{font-family:ui-monospace,monospace;font-size:12px;color:var(--tx3)}
.qd-whd .nm{font-size:14px;font-weight:650}
.qd-whd .px{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums}
.qd-wmeta{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--tx3)}
.qd-wmeta .row{display:flex;gap:8px}
.qd-wmeta .row b{color:var(--tx2);font-weight:600;font-variant-numeric:tabular-nums}
.qd-wtag{font-size:9px;padding:1px 6px;border-radius:4px;background:#1a222c;color:#5d6a7b;white-space:nowrap}
.qd-wtag.warn{background:rgba(245,165,36,.15);color:var(--warn)}
.qd-wtag.ok{background:rgba(34,200,138,.15);color:var(--dn)}
.qd-wtag.bad{background:rgba(255,90,90,.15);color:var(--up)}
.qd-wadv{border-radius:8px;padding:8px 10px;font-size:11px;line-height:1.6;border-left:3px solid var(--line2);
         background:#0a0f14}
.qd-wadv[data-side="buy"]{border-left-color:var(--up)}
.qd-wadv[data-side="sell"]{border-left-color:var(--dn)}
.qd-wadv[data-blocked="1"]{border-left-color:var(--warn);background:rgba(245,165,36,.05)}
.qd-wadv .top{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:3px}
.qd-wadv .act{font-weight:700}
.qd-wadv .why{color:var(--tx3);font-size:10.5px}
.qd-wright{min-width:0;display:flex;flex-direction:column;gap:6px}
.qd-wempty{border:1px dashed #2b3947;border-radius:10px;padding:22px;text-align:center;
           color:var(--tx3);font-size:12px;line-height:1.7}
.qd-wactions{display:flex;align-items:center;gap:6px;margin-top:7px}
.qd-wchart{min-width:0}
.qd-wchart .hd{display:flex;align-items:center;gap:8px;font-size:10.5px;color:var(--tx3);margin-bottom:4px}

.qd-chart{grid-column:2 / -1;border:1px solid var(--line);border-radius:12px;background:var(--panel);
          padding:12px 14px;min-width:0;overflow:hidden}
.qd-chart .qd-ch{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:12px}
.qd-chart .qd-ch b{font-weight:650}
.qd-chart .qd-quote{font-variant-numeric:tabular-nums;font-weight:650}
.qd-chart .qd-stale{font-size:9.5px;padding:1px 6px;border-radius:4px;
                    background:rgba(245,165,36,.14);color:var(--warn)}
.qd-chart .qd-err{padding:18px;text-align:center;font-size:11.5px;color:var(--warn);
                  border:1px dashed #3a2f18;border-radius:8px;line-height:1.6}
/* 收益统计 */
.qd-pnl{margin-top:12px;border:1px solid var(--line);border-radius:10px;background:#0a0f14;padding:11px 13px}
.qd-pnl-hd{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px;font-size:12px}
.qd-pnl-hd b{font-weight:650}
.qd-pnl-err{color:var(--warn);font-size:11px}
.qd-pnl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px;margin-bottom:10px}
.qd-pnl-cell{background:#0d1419;border-radius:7px;padding:7px 9px;min-width:0}
.qd-pnl-cell .k{font-size:9.5px;color:var(--tx3);letter-spacing:.4px;margin-bottom:3px}
.qd-pnl-cell .v{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums;
                white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qd-pnl-hold{font-size:11px;color:var(--tx2);background:rgba(76,141,255,.08);border-radius:6px;
             padding:6px 9px;margin-bottom:8px}
.qd-pnl-note{font-size:10px;color:var(--tx3);margin-bottom:7px}
.qd-pnl-tbl{font-size:10.5px}
.qd-pnl-tbl th,.qd-pnl-tbl td{padding:4px 7px}
.qd-sigmore{font-size:10px;color:var(--tx3);padding:4px 8px}
.qd-chart .qd-siglist{display:flex;flex-direction:column;gap:4px;margin-top:10px}
.qd-chart .qd-sig{display:flex;gap:8px;font-size:10.5px;padding:5px 8px;border-radius:6px;
                  background:#0a0f14;border-left:2px solid var(--line2)}
.qd-chart .qd-sig[data-k="B1"]{border-left-color:#22c88a}
.qd-chart .qd-sig[data-k="B2"]{border-left-color:#16a34a}
.qd-chart .qd-sig[data-k="S1"]{border-left-color:#ff5a5a}
.qd-chart .qd-sig[data-k="S2"]{border-left-color:#f5a524}
.qd-chart .qd-sig .k{font-weight:700;flex:none;font-family:ui-monospace,monospace}
.qd-chart .qd-sig .d{color:var(--tx3);flex:none;font-family:ui-monospace,monospace}
.qd-chart .qd-sig .p{color:var(--tx);flex:none;font-variant-numeric:tabular-nums}
.qd-chart .qd-sig .r{color:var(--tx3);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qd-dw b{color:var(--tx2)}
.qd-up{color:var(--up)}.qd-dn{color:var(--dn)}.qd-warn{color:var(--warn)}
.qd-menu{width:252px;flex:none;border-left:1px solid var(--line);background:#090d12;display:flex;
  flex-direction:column;overflow:auto}
.qd-mh{padding:11px 15px 7px;font-size:9.5px;letter-spacing:1.3px;text-transform:uppercase;color:#39424f}
.qd-mi{display:flex;align-items:center;gap:9px;padding:9px 15px;cursor:pointer;border-left:2px solid transparent;
  font-size:12.5px;color:var(--tx2);background:none;border-top:0;border-right:0;border-bottom:0;
  font-family:inherit;text-align:left;width:100%}
.qd-mi:hover{background:#10171f;color:var(--tx)}
.qd-mi[data-on="1"]{background:#111a24;border-left-color:var(--acc);color:var(--tx);font-weight:600}
.qd-mi .ic{width:16px;text-align:center;font-size:12px;flex:none;opacity:.75}
.qd-mi .bdg{margin-left:auto;font-size:9px;padding:0 5px;border-radius:99px;background:rgba(255,90,90,.16);color:#ff8a8a}
.qd-drawer{position:absolute;top:0;right:0;bottom:0;width:min(440px,44vw);background:rgba(11,16,22,.985);
  animation:qd-slide-in .18s ease-out;
  border-left:1px solid var(--line2);box-shadow:-20px 0 60px rgba(0,0,0,.6);z-index:30;
  display:flex;flex-direction:column;overflow:hidden}
.qd-dh{display:flex;align-items:center;gap:9px;padding:12px 15px;border-bottom:1px solid var(--line);flex:none}
.qd-dh .x{margin-left:auto;background:none;border:0;color:var(--tx3);font-size:16px;cursor:pointer;line-height:1}
.qd-db{padding:13px 15px;overflow:auto;flex:1;min-height:0}
.qd-row{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid #161d25;font-size:11.5px}
.qd-row span{color:var(--tx3);flex:none}
.qd-row b{font-variant-numeric:tabular-nums;text-align:right;font-weight:600;min-width:0;word-break:break-word}
.qd-pre{white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.65}
.qd-empty{padding:20px 4px;text-align:center;color:var(--tx3);font-size:12.5px}
.qd-cfggrid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px;grid-column:2 / -1}
.qd-cfg2{display:grid;grid-template-columns:2fr 1fr 1fr}
.qd-cfgl{grid-column:2 / -1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.qd-sect{border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-bottom:12px;background:var(--panel)}
.qd-sect>h4{margin:0;padding:8px 12px;background:#0d1319;border-bottom:1px solid var(--line);
  font-size:9.5px;letter-spacing:1.1px;text-transform:uppercase;color:var(--tx3);font-weight:600}
.qd-sect>div{padding:11px 12px}
.qd-field{display:flex;align-items:center;gap:9px;margin-bottom:8px;min-width:0}
.qd-field label{width:74px;flex:none;font-size:11px;color:var(--tx3)}
.qd-field .val{flex:1;min-width:0;background:#0c1117;border:1px solid var(--line2);border-radius:6px;
  padding:4px 8px;font-size:11.5px;color:var(--tx);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qd-chip{font-size:10px;padding:1px 7px;border-radius:4px;border:1px solid var(--line2);color:var(--tx3);
  margin:0 4px 4px 0;display:inline-block}
.qd-chip[data-on="1"]{border-color:rgba(76,141,255,.6);color:#9dc0ff;background:rgba(76,141,255,.12)}
.qd-chip[data-warn="1"]{border-color:rgba(255,90,90,.5);color:#ff8a8a}
.qd-strip{display:flex;align-items:center;gap:14px;height:28px;padding:0 16px;font-size:11px;color:var(--tx3);
  border-top:1px solid var(--line);background:#06090d;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
.qd-strip b{color:var(--tx2)}
.qd-dot{width:7px;height:7px;border-radius:99px;background:#39424f;flex:none}
.qd-dot.ok{background:var(--dn)}.qd-dot.run{background:var(--acc);animation:qd-pulse 1.5s infinite}
.qd-dot.bad{background:var(--up)}
@container qd (max-width:1400px){.qd-dg{grid-template-columns:repeat(3,minmax(0,1fr))}}
@keyframes qd-slide-in{from{transform:translateX(16px);opacity:0}to{transform:translateX(0);opacity:1}}
/* 抽屉打开时，点外面会关闭——给个视觉提示 */
.qd-drawer::before{content:"点击空白处或按 Esc 关闭";position:absolute;left:-9999px}
@container qd (max-width:1100px){.qd-menu{width:200px}.qd-drawer{width:min(380px,52vw)}}
`;

    // ------------------------------------------------------------------ utils
    const UIH = { 'content-type': 'application/json', accept: 'application/json', 'x-quant-desk': 'ui' };
    const jget = (path, opts) => fetch(path, { headers: { accept: 'application/json', 'x-quant-desk': 'ui' }, ...opts })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok) throw Object.assign(new Error(b?.message ?? `HTTP ${r.status}`), { code: b?.code });
        return b;
      });
    const jpost = (path, body) => jget(path, { method: 'POST', headers: UIH, body: JSON.stringify(body ?? {}) });

    const money = (v, d = 2) => {
      const n = Number(v);
      return Number.isFinite(n) ? n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
    };
    const sign = (v, d = 2) => {
      const n = Number(v);
      return Number.isFinite(n) ? (n > 0 ? '+' : '') + money(n, d) : '—';
    };
    const tone = (v) => (Number(v) > 0 ? 'qd-up' : Number(v) < 0 ? 'qd-dn' : 'qd-dim');
    const hhmm = (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    };

    // ------------------------------------------------------------------- hook
    function useDesk() {
      const [st, setSt] = React.useState({ phase: 'loading', data: null, error: null });
      const seq = React.useRef(0);
      const [tick, setTick] = React.useState(0);
      const load = React.useCallback(async (signal) => {
        const data = await jget('/quant/api/state?log=40', { signal });
        seq.current = data.seq;
        setSt({ phase: 'ready', data, error: null });
      }, []);
      React.useEffect(() => {
        const ac = new AbortController();
        let stop = false;
        const loop = async () => {
          while (!stop) {
            try {
              await jget(`/quant/api/events?since=${seq.current}&wait=20000`, { signal: ac.signal });
              if (!stop) await load(ac.signal);
            } catch { if (!stop && !ac.signal.aborted) await new Promise((r) => setTimeout(r, 2500)); }
          }
        };
        load(ac.signal).then(() => { if (!stop) void loop(); })
          .catch((e) => { if (!ac.signal.aborted) setSt((p) => ({ ...p, phase: 'error', error: String(e?.message ?? e) })); });
        return () => { stop = true; ac.abort(); };
      }, [tick, load]);
      return [st, () => setTick((n) => n + 1)];
    }

    // ------------------------------------------------------------------ nodes
    /**
     * Markdown 渲染块。
     *
     * agent 的交付物、复盘、理由都是 Markdown。不渲染的话满屏 `##` 和 `|` 表格，
     * 根本没法读。
     *
     * 做成统一组件的原因：之前只有群聊渲染了，抽屉里还是原始符号——
     * 用户截图指出后才补上。现在所有长文本都走这里。
     */
    function Markdown({ text, className = '' }) {
      const html = React.useMemo(
        () => ({ __html: renderMarkdown(String(text ?? '')) }),
        [text],
      );
      return h('div', {
        className: ('md ' + className).trim(),
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML: html,
      });
    }

    /**
     * 运行开关面板。
     *
     * 为什么做成弹层而不是设置页：这是一个"点一下就好"的开关，
     * 不该让用户翻三层菜单。
     *
     * 三个开关的意义：
     *   autoRun     按时间表跑整条链路（花 token）
     *   autoCollect 只采数据（不花 token）
     *   autoTrade   自动下单（最危险，默认关）
     */
    function RuntimePanel({ t, onClose }) {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: null });
      const [saving, setSaving] = React.useState(false);

      const load = React.useCallback(async () => {
        try {
          const body = await jget('/quant/api/runtime');
          setState({ phase: 'ready', data: body, error: null });
        } catch (error) {
          setState({ phase: 'error', data: null, error: String(error?.message ?? error) });
        }
      }, []);

      React.useEffect(() => { void load(); }, [load]);

      const toggle = async (key) => {
        const current = state.data?.flags ?? {};
        setSaving(true);
        try {
          await jpost('/quant/api/runtime', { [key]: current[key] !== true });
          await load();
        } catch (error) {
          setState((prev) => ({ ...prev, error: String(error?.message ?? error) }));
        } finally {
          setSaving(false);
        }
      };

      const body = () => {
        if (state.phase === 'loading') return h('div', { className: 'qd-dim' }, '读取中…');
        if (state.phase === 'error') {
          return h('div', { className: 'qd-err', style: { fontSize: 11 } }, state.error);
        }

        const d = state.data;
        const flags = d.flags ?? {};

        const row = (key, label, hint, danger) => h('div', { className: 'qd-switchRow' },
          h('div', { className: 'qd-switchText' },
            h('div', { className: 'qd-switchLabel' }, label),
            h('div', { className: 'qd-switchHint' }, hint)),
          h('button', {
            type: 'button',
            className: 'qd-switch' + (flags[key] ? ' on' : '') + (danger ? ' danger' : ''),
            'aria-pressed': flags[key] ? 'true' : 'false',
            disabled: saving,
            onClick: () => toggle(key),
          }, h('span', { className: 'knob' })));

        return h(React.Fragment, null,
          row('autoRun', '定时自动运行',
            '按时间表跑：07:30 采数据 → 08:00 研究 → 09:15 出计划。会消耗额度。', false),
          row('autoCollect', '自动采集数据',
            '只同步行情和新闻，不跑研究、不花额度。建议保持开启。', false),
          row('autoTrade', '自动下单',
            '通过已授权的通道真实下单。默认关闭，开启前请确认你清楚风险。', true),
          h('div', { className: 'qd-switchSummary' + (d.willRun ? ' ok' : '') }, d.summary),
          d.blockers?.length > 0
            ? h('div', { className: 'qd-switchBlockers' },
                d.blockers.map((b, i) => h('div', { key: i }, `· ${b}`)))
            : null,
          h('div', { className: 'qd-switchNote' },
            '开关存在本机，不会同步到别的电脑。配置文件：',
            h('code', { className: 'md-code' }, d.path ?? '')));
      };

      return h('div', { className: 'qd-modalMask', onClick: (e) => {
        if (e.target === e.currentTarget) onClose();
      } },
        h('div', { className: 'qd-modal', role: 'dialog', 'aria-label': '运行开关' },
          h('div', { className: 'qd-modalHd' },
            h('b', null, '运行开关'),
            h('span', { className: 'qd-dim', style: { fontSize: 11 } }, '这台电脑'),
            h('button', { className: 'qd-modalX', type: 'button', onClick: onClose }, '✕')),
          h('div', { className: 'qd-modalBody' }, body())));
    }

    function Node({ n, onClick }) {
      return h('button', {
        className: 'qd-n', type: 'button', 'data-s': n.s ?? '', title: [n.t, n.ti, n.sb].filter(Boolean).join('\n'),
        onClick: () => onClick && onClick(n),
      },
        h('div', { className: 'hd' }, h('span', { className: 'dot' }), n.t ?? ''),
        n.ti ? h('div', { className: 'ti' }, n.ti) : null,
        n.sb ? h('div', { className: 'sb' }, n.sb) : null,
        n.flow ? h('span', { className: 'qd-arw' }) : null);
    }

    const BANDS = [
      { t: '07:30', k: '盘前' }, { t: '08:00', k: '研判' }, { t: '08:35', k: '决策' },
      { t: '09:15', k: '竞价', hl: 1 }, { t: '09:30', k: '开盘', hl: 2, now: true },
      { t: '13:00', k: '下午' }, { t: '15:00', k: '收盘' },
    ];

    // ------------------------------------------------------------------ cards
    /**
     * 卡片式主视图。
     *
     * 参考图的设计思路（不是照搬样式）：
     *   一个环节 = 一张卡，不是一个方格
     *   状态 = 颜色 + 一个词 + 时间（空闲/工作中/已完成/待决定）
     *   三行结构：标题 → 状态 → 一句话说明
     *   留白足，边框淡，只有"工作中"发光
     *   末尾一个 + 卡表示"还能加环节"
     *
     * 状态映射与流程图完全一致，因为都来自 data.day.stages 和 data.graph.running。
     */
    const CARD_GROUPS = [
      {
        title: '盘前数据',
        icon: '▤',
        items: [
          { id: 'sync', name: '同步账户', icon: '↻', stage: null,
            desc: '运维建立时点快照，确认资金与持仓一致',
            state: 'done', at: '07:30' },
          { id: 'news', name: '新闻雷达', icon: '◎', stage: null,
            desc: '扫隔夜消息，标出 P1 以上事件',
            state: 'done', at: '07:45' },
          { id: 'feed', name: '行情推送', icon: '◈', stage: null,
            desc: '运维维护数据管道，出事才叫人',
            state: 'running', at: '持续' },
        ],
      },
      {
        title: '盘前研究 · 09:15 死线',
        icon: '◐',
        items: [
          { id: 'macro', name: '① 宏观研判', icon: '1', stage: 'macro', desc: '定风险预算与可交易时段' },
          { id: 'theme', name: '② 题材挖掘', icon: '2', stage: 'theme', desc: '候选方向 + 反证' },
          { id: 'sector', name: '③ 板块确认', icon: '3', stage: 'sector', desc: '收敛到 1–3 个板块' },
          { id: 'screen', name: '④ 选股', icon: '4', stage: 'screen', desc: '只在确认板块里挑' },
          { id: 'analyze', name: '⑤ 分析', icon: '5', stage: 'analyze', desc: '基本面 ‖ 技术面' },
          { id: 'debate', name: '⑥ 多空辩论', icon: '6', stage: 'debate', desc: '多方 ‖ 空方，找反证' },
          { id: 'decide', name: '⑦ 组合决策', icon: '7', stage: 'decide', desc: '今日计划必须在此交出', deadline: true },
        ],
      },
      {
        title: '盘中',
        icon: '◉',
        items: [
          { id: 'auction', name: '集合竞价', icon: '◫', stage: null, desc: '能开盘成交的先挂' },
          { id: 'open', name: '开盘执行', icon: '▶', stage: null, desc: '交易员执行已批单' },
          { id: 'watch', name: '盯盘 · 交易员', icon: '◉', stage: null, desc: '持仓价格 · 涨跌停 · 异动偏离', live: true },
          { id: 'trim', name: '减仓通道', icon: '↓', stage: null, desc: 'P2 · 15 分钟 · 突发应对官 → 风控' },
          { id: 'add', name: '加仓 / 换仓', icon: '↑', stage: null, desc: 'P3 · 10 分钟 · 强势突破简化审批' },
        ],
      },
      {
        title: '收盘',
        icon: '◼',
        items: [
          { id: 'tail', name: '尾盘决策', icon: '⏱', stage: null, desc: '是否过夜', at: '14:45' },
          { id: 'close', name: '收盘 · 收快照', icon: '◼', stage: null, desc: '运维工程师', at: '15:00' },
          { id: 'review', name: '⑧ 归因复盘', icon: '8', stage: 'review', desc: '复盘归因官', at: '15:30' },
          { id: 'rules', name: '规则调整', icon: '⚙', stage: null, desc: '写进明日参数', at: '16:00' },
        ],
      },
    ];

    const STATE_TEXT = { done: '已完成', running: '工作中', waiting: '待决定', blocked: '被拦截', idle: '空闲' };

    function stageState(data, stageId) {
      if (stageId === null) return null;
      const stage = data.day?.stages?.[stageId];
      if (stage === undefined) return null;
      return stage.status === 'running' ? 'running'
        : stage.status === 'done' ? 'done'
          : stage.status === 'failed' ? 'blocked'
            : null;
    }

    function Cards({ t, data, onNode }) {
      const sections = CARD_GROUPS.map((group) => {
        const cards = group.items.map((item) => {
          let state = item.state ?? 'idle';
          const stageState_ = stageState(data, item.stage);
          if (stageState_ !== null) state = stageState_;

          // 今日计划已出 → 组合决策完成
          if (item.id === 'decide' && data.plan !== null && data.plan !== undefined) state = 'done';
          if (item.deadline && state === 'idle') state = 'waiting';
          if (item.live && data.graph?.running?.length > 0) state = 'running';

          const stage = item.stage === null ? null : data.day?.stages?.[item.stage];
          const at = item.at ?? (stage?.endedAt ? hhmm(stage.endedAt) : stage?.startedAt ? hhmm(stage.startedAt) : '');

          const label = state === 'waiting' && item.deadline ? '死线' : (STATE_TEXT[state] ?? '空闲');

          return h('button', {
            key: item.id,
            type: 'button',
            className: 'qd-card',
            'data-state': state,
            onClick: () => onNode({ ti: item.name, sb: item.desc, kind: item.stage ? 'stage' : null, id: item.stage }),
          },
            h('div', { className: 'ch' },
              h('span', { className: 'ci' }, item.icon),
              h('span', { className: 'cn' }, item.name),
              h('span', { className: 'cs' }, at ? `${label}  ${at}` : label)),
            h('div', { className: 'ct' }, stage?.deliverable ?? item.desc),
            h('div', { className: 'cf' },
              h('span', null, group.title),
              item.deadline ? h('span', { className: 'qd-tag buy', style: { fontSize: 8.5 } }, '死线') : null));
        });
        return h('div', { key: group.title, className: 'qd-cgroup' },
          h('div', { className: 'qd-cgroupHead' }, group.title),
          h('div', { className: 'qd-cards' }, cards));
      });

      // 不用 .qd-board：那是 7 列时间轴网格，卡片会全挤进第一列。
      // 卡片视图用自己的纵向布局，每组内部再自动铺满。
      return h('div', { className: 'qd-cardsWrap' }, sections);
    }

    // ---------------------------------------------------------------- the board

    // ---------------------------------------------------------------- the board
    /**
     * The timeline board. Seven time columns; every row is a list of cells so the
     * CSS grid keeps the tracks aligned without hand-placed coordinates.
     */
    function Board({ t, data, onNode }) {
      const kids = [];
      const stageState = (id) => {
        const s = data.day?.stages?.[id];
        if (s === undefined) return null;
        return s.status === 'running' ? 'running' : s.status === 'done' ? 'done' : s.status === 'failed' ? 'danger' : null;
      };
      const cell = (key, n) => h(Node, { key, n, onClick: () => onNode(n) });
      const pad = (key, count) => {
        const out = [];
        for (let i = 0; i < count; i += 1) out.push(h('div', { key: key + i }));
        return out;
      };

      // header
      kids.push(h('div', { key: 'h0', className: 'qd-rl' }, ''));
      BANDS.forEach((b, i) => kids.push(h('div', {
        key: 'h' + i, className: 'qd-tl',
        'data-hl': b.hl, 'data-now': b.now ? 1 : undefined,
      }, h('span', { className: 't' }, b.t), h('span', { className: 'k' }, b.k))));

      // row 1: data
      kids.push(h('div', { key: 'r1', className: 'qd-rl' }, t('rData')));
      kids.push(cell('d1', { s: 'done', t: '07:30 ✓', ti: '运维 · 同步账户', sb: '建时点快照', flow: true }));
      kids.push(cell('d2', { s: 'done', t: '07:45 ✓', ti: '新闻雷达', sb: '扫隔夜消息', flow: true }));
      kids.push(cell('d3', { s: 'event', t: '持续', ti: '行情推送', sb: '运维维护 · 出事才叫人' }));
      kids.push(...pad('dpad', 4));

      // row 2: pre-market research
      kids.push(h('div', { key: 'r2', className: 'qd-rl' }, t('rPre')));
      [
        ['macro', '08:00', '① 宏观研判', '风险预算 · 时段'],
        ['theme', '08:20', '② 题材挖掘', '候选方向 + 反证'],
        ['sector', '08:35', '③ 板块确认', '1–3 个板块'],
        ['screen', '08:45', '④ 选股', '只在确认板块里挑'],
        ['analyze', '08:55', '⑤ 分析', '基本面 ‖ 技术面'],
        ['debate', '09:05', '⑥ 多空辩论', '多方 ‖ 空方'],
        ['decide', '09:15', '⑦ 组合决策', '今日计划必须在此交出'],
      ].forEach(([id, tm, ti, sb], i) => {
        const st = stageState(id);
        kids.push(cell('r2_' + id, {
          kind: 'stage', id,
          s: st ?? (id === 'decide' ? 'deadline' : 'muted'),
          t: tm + (st === 'done' ? ' ✓' : id === 'decide' ? ' 死线' : ''),
          ti, sb, flow: id !== 'decide',
        }));
      });

      // row 3: execution
      kids.push(h('div', { key: 'r3', className: 'qd-rl' }, t('rExec')));
      kids.push(...pad('epad', 3));
      kids.push(cell('e1', { s: 'event', t: '09:15–09:25', ti: '集合竞价挂单', sb: '能开盘成交的先挂' }));
      kids.push(cell('e2', { s: 'accent', t: '09:30', ti: '开盘 · 执行计划', sb: '交易员执行已批单' }));
      kids.push(h('div', { key: 'epad2' }));
      const plan = data.plan;
      const buys = plan === null || plan === undefined ? 0 : (plan.lines ?? []).filter((l) => l.side === 'buy').length;
      const sells = plan === null || plan === undefined ? 0 : (plan.lines ?? []).filter((l) => l.side === 'sell').length;
      kids.push(cell('e3', {
        kind: 'plan',
        s: plan ? 'done' : 'muted',
        t: t('rPlan'),
        ti: plan ? `${t('buy')} ${buys} · ${t('sell')} ${sells}` : t('noPlan'),
        sb: '点开看六维理由',
      }));

      // row 4: live band
      kids.push(h('div', { key: 'r4', className: 'qd-rl' }, t('rWatch')));
      const bandNodes = [
        { s: 'running', t: '09:30–15:00 · 每 30 秒', ti: '盯盘 · 交易员', sb: '持仓价格 · 涨跌停 · 异动偏离' },
        { s: 'accent', t: '每秒判定', ti: '触发什么？', sb: '止损 / 利空 / 加仓 / 换仓' },
        { s: 'danger', t: 'P2 · 15 分钟', ti: '减仓通道', sb: '突发应对官 → 风控' },
        { s: 'accent', t: 'P3 · 10 分钟', ti: '加仓 / 换仓通道', sb: '强势突破 → 简化审批' },
      ];
      kids.push(h('div', { key: 'band', className: 'qd-band' },
        bandNodes.map((n, i) => h(Node, { key: 'b' + i, n, onClick: () => onNode(n) }))));

      // row 5: close
      kids.push(h('div', { key: 'r5', className: 'qd-rl' }, t('rClose')));
      kids.push(...pad('cpad', 3));
      [
        ['14:45', '尾盘决策', '是否过夜', true],
        ['15:00', '收盘 · 收快照', '运维工程师', true],
        ['15:30', '⑧ 归因复盘', '复盘归因官', true],
        ['16:00', '规则调整', '写进明日参数', false],
      ].forEach(([tm, ti, sb, flow], i) => {
        kids.push(cell('c' + i, { s: 'muted', t: tm, ti, sb, flow }));
      });

      return h('div', { className: 'qd-board' }, kids);
    }

    // ------------------------------------------------------------- plan table
    function PlanTable({ t, plan, positions, onSelect, selected }) {
      if (plan === null || plan === undefined) return h('div', { className: 'qd-empty' }, t('noPlan'));
      const lines = plan.lines ?? [];
      if (lines.length === 0) return h('div', { className: 'qd-empty' }, t('noPlan'));
      const buys = lines.filter((l) => l.side === 'buy');
      const sells = lines.filter((l) => l.side === 'sell');
      const totalBuy = buys.reduce((a, l) => a + Number(l.amount ?? l.shares * l.price ?? 0), 0);
      const totalSell = sells.reduce((a, l) => a + Number(l.amount ?? l.shares * l.price ?? 0), 0);
      return h('div', null,
        h('div', { className: 'qd-center' },
          h('span', { className: 'qd-tag buy' }, `${t('buy')} ${buys.length}`),
          h('span', { className: 'qd-tag sell' }, `${t('sell')} ${sells.length}`),
          h('span', { className: 'qd-dim' },
            `净流入 ${money(totalBuy - totalSell, 0)} 元 · 现金 ${money(positions?.cash)} 元`)),
        h('table', { className: 'qd-tbl' },
          h('thead', null, h('tr', null,
            h('th', null, t('status')), h('th', null, t('code')), h('th', null, t('name')),
            h('th', null, t('shares')), h('th', null, t('price')), h('th', null, t('stop')),
            h('th', null, t('amount')), h('th', null, t('reason')), h('th', null, ''))),
          h('tbody', null, lines.map((l) => h('tr', {
            key: l.code + l.side, 'data-on': selected === l.code ? 1 : undefined,
            onClick: () => onSelect(l.code),
          },
            h('td', null, h('span', { className: 'qd-tag ' + l.side }, l.side === 'buy' ? t('buy') : t('sell'))),
            h('td', { className: 'qd-mono' }, l.code),
            h('td', null, l.name ?? ''),
            h('td', { className: 'qd-mono' }, l.shares),
            h('td', { className: 'qd-mono' }, money(l.price)),
            h('td', { className: 'qd-mono' }, l.stop ? money(l.stop) : '—'),
            h('td', { className: 'qd-mono' }, money(l.amount ?? l.shares * l.price, 0)),
            h('td', { className: 'reason' }, l.reason ?? (l.dims?.theme?.note ?? '')),
            h('td', { className: 'chev' }, '›'))))));
    }

    function PlanDetail({ t, line, rules }) {
      if (line === null || line === undefined) return null;
      const dims = line.dims ?? {};
      const order = (rules?.reasonDims ?? []).map((d) => d.id);
      const entries = order.filter((id) => dims[id] !== undefined).map((id) => {
        const meta = rules.reasonDims.find((d) => d.id === id);
        const v = dims[id];
        const toneName = v.score >= 70 ? 'ok' : v.score >= 50 ? 'warn' : 'bad';
        return { id, label: meta?.label ?? id, note: v.note ?? '', score: v.score, tone: toneName };
      });
      return h('div', { className: 'qd-detail' },
        h('div', { className: 'qd-dhd' },
          h('span', { className: 'qd-tag ' + line.side }, line.side === 'buy' ? t('buy') : t('sell')),
          h('b', null, line.name ?? line.code), h('span', { className: 'qd-mono qd-dim' }, line.code),
          h('span', { className: 'qd-dim' }, `${line.shares} 股 @ ${money(line.price)}${line.stop ? ' · 止损 ' + money(line.stop) : ''}`),
          line.score !== null && line.score !== undefined ? h('span', { className: 'qd-dim' }, `综合 ${line.score}`) : null,
          line.anomaly ? h('span', { className: 'qd-dim', style: { color: line.anomaly.allow ? 'var(--dn)' : 'var(--up)' } }, `${t('anomaly')} ${line.anomaly.label}`) : null),
        entries.length > 0
          ? h('div', { className: 'qd-dg' }, entries.map((e) => h('div', { key: e.id, className: 'qd-ds', 'data-t': e.tone },
            h('div', { className: 'dk' }, e.label),
            h('div', { className: 'dv' }, e.note || `得分 ${e.score}`),
            h('div', { className: 'qd-bar' }, h('i', { style: { width: Math.max(4, e.score) + '%', background: e.tone === 'ok' ? '#22c88a' : e.tone === 'warn' ? '#f5a524' : '#ff5a5a' } })))))
          : h('div', { className: 'qd-empty' }, t('noData')),
        h('div', { className: 'qd-dw' },
          h('b', null, (line.side === 'buy' ? t('wrong') : t('wrongSell')) + '：'),
          line.wrong ?? line.invalidate ?? t('noData')));
    }

    // ------------------------------------------------------------------ views
    /**
     * 几个二级页面：持仓、委托与成交、事件流、群聊、规则。
     *
     * 都不是空壳——每个都从真实的 state 里取数据，
     * 没有数据时说明"为什么没有"，而不是显示一个空 div。
     */

    function Panel({ title, hint, children }) {
      return h('div', { className: 'qd-cardsWrap' },
        h('div', { className: 'qd-cgroup' },
          h('div', { className: 'qd-cgroupHead' }, title),
          hint ? h('div', { className: 'qd-dim', style: { fontSize: 11, marginTop: -4 } }, hint) : null,
          children));
    }

    function Empty({ text, sub }) {
      return h('div', { className: 'qd-wempty' },
        h('div', null, text),
        sub ? h('div', { style: { marginTop: 6, fontSize: 11 } }, sub) : null);
    }

    function BookView({ t, data }) {
      const board = data.positions ?? {};
      const account = data.book?.account ?? {};
      const positions = board.positions ?? [];
      const trades = data.book?.trades ?? [];

      const head = h('div', { className: 'qd-cards', style: { marginBottom: 4 } },
        [
          ['总资产', money(account.totalAssets), ''],
          ['可用资金', money(account.availableCash), ''],
          ['市值', money(account.marketValue), ''],
          ['总仓位', board.totalPct === undefined ? '—' : board.totalPct.toFixed(1) + '%', ''],
          ['持仓数', `${board.count ?? 0} / ${board.maxPositions ?? 5}`, ''],
          ['当日盈亏', sign(account.dailyPnl), tone(account.dailyPnl)],
        ].map(([label, value, cls]) => h('div', { key: label, className: 'qd-card', style: { minHeight: 84 } },
          h('div', { className: 'ch' }, h('span', { className: 'cn' }, label)),
          h('div', { style: { fontSize: 20, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }, className: cls }, value))));

      if (board.corrupt === true) {
        return h(Panel, { title: t('navBook'), hint: '账本数据不一致' },
          h('div', { className: 'qd-wempty', style: { borderColor: '#7a2b3d' } },
            h('div', { style: { color: 'var(--up)' } }, '账本损坏，数值不可信'),
            h('div', { style: { marginTop: 6, fontSize: 11 } }, (board.problems ?? []).join('；'))));
      }

      const rows = positions.length === 0
        ? h(Empty, { text: '还没有持仓', sub: '在盯盘台采纳买入建议后会出现在这里' })
        : h('table', { className: 'qd-tbl' },
          h('thead', null, h('tr', null,
            h('th', null, t('code')), h('th', null, t('name')), h('th', null, t('shares')),
            h('th', null, '成本'), h('th', null, '现价'), h('th', null, '市值'),
            h('th', null, '占比'), h('th', null, '盈亏'))),
          h('tbody', null, positions.map((p) => {
            const pnl = p.costPrice > 0 ? ((p.lastPrice - p.costPrice) / p.costPrice) * 100 : 0;
            return h('tr', { key: p.code },
              h('td', { className: 'qd-mono' }, p.code),
              h('td', null, p.name ?? ''),
              h('td', { className: 'qd-mono' }, p.shares),
              h('td', { className: 'qd-mono' }, money(p.costPrice)),
              h('td', { className: 'qd-mono' }, money(p.lastPrice)),
              h('td', { className: 'qd-mono' }, money(p.marketValue)),
              h('td', { className: 'qd-mono', style: p.overLimit ? { color: 'var(--warn)' } : null },
                (p.weightPct ?? 0).toFixed(1) + '%'),
              h('td', { className: 'qd-mono', style: { color: pnl >= 0 ? 'var(--up)' : 'var(--dn)' } },
                `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%`));
          })));

      const tradeRows = trades.length === 0
        ? h(Empty, { text: '还没有成交记录' })
        : h('table', { className: 'qd-tbl' },
          h('thead', null, h('tr', null,
            h('th', null, '时间'), h('th', null, t('code')), h('th', null, t('name')),
            h('th', null, '方向'), h('th', null, t('shares')), h('th', null, t('price')), h('th', null, '费用'))),
          h('tbody', null, trades.slice(-50).reverse().map((row, i) => h('tr', { key: i },
            h('td', { className: 'qd-dim' }, (row.at ?? '').slice(5, 16).replace('T', ' ')),
            h('td', { className: 'qd-mono' }, row.code),
            h('td', null, row.name ?? ''),
            h('td', { style: { color: row.side === 'buy' ? 'var(--up)' : 'var(--dn)' } },
              row.side === 'buy' ? t('buy') : t('sell')),
            h('td', { className: 'qd-mono' }, row.shares),
            h('td', { className: 'qd-mono' }, money(row.price)),
            h('td', { className: 'qd-mono qd-dim' }, money(row.fee ?? 0))))));

      return h(React.Fragment, null,
        h(Panel, { title: t('navBook'), hint: '账户快照与持仓明细' }, head),
        h(Panel, { title: t('positions'), hint: `上限 ${board.maxPositions ?? 5} 只，单票 ${board.maxSinglePct ?? 25}%` }, rows),
        h(Panel, { title: '成交记录', hint: '最近 50 笔' }, tradeRows));
    }

    function OrdersView({ t, data }) {
      const approvals = data.approvals ?? [];
      if (approvals.length === 0) {
        return h(Panel, { title: t('navOrders'), hint: '审批链上的委托' },
          h(Empty, { text: '没有待审批的委托', sub: '盯盘台采纳建议后会生成待审批单' }));
      }
      return h(Panel, { title: t('navOrders'), hint: `${approvals.length} 单待处理` },
        h('table', { className: 'qd-tbl' },
          h('thead', null, h('tr', null,
            h('th', null, '标的'), h('th', null, '动作'), h('th', null, '数量'),
            h('th', null, '状态'), h('th', null, '请求方'))),
          h('tbody', null, approvals.map((a, i) => h('tr', { key: a.id ?? i },
            h('td', null, `${a.code ?? ''} ${a.name ?? ''}`),
            h('td', null, a.side === 'buy' ? t('buy') : t('sell')),
            h('td', { className: 'qd-mono' }, a.shares ?? '—'),
            h('td', null, a.status ?? '待审批'),
            h('td', { className: 'qd-dim' }, a.by ?? 'agent'))))));
    }

    function EventsView({ t, data }) {
      const events = data.events ?? [];
      if (events.length === 0) {
        return h(Panel, { title: t('navEvents'), hint: '消息与异常' },
          h(Empty, { text: '还没有事件', sub: '新闻雷达和异动监控推送到这里' }));
      }
      const levelClass = (level) => (level === 'P1' || level === 'P2' ? 'bad' : level === 'P3' ? 'warn' : '');
      return h(Panel, { title: t('navEvents'), hint: `共 ${events.length} 条` },
        h('table', { className: 'qd-tbl' },
          h('thead', null, h('tr', null, h('th', null, '级别'), h('th', null, '内容'), h('th', null, '时间'))),
          h('tbody', null, events.map((e, i) => h('tr', { key: e.id ?? i },
            h('td', null, h('span', { className: 'qd-tag ' + levelClass(e.level) }, e.level ?? '—')),
            h('td', { className: 'reason' }, e.text ?? ''),
            h('td', { className: 'qd-dim qd-mono' }, hhmm(e.at)))))));
    }

    /**
     * 群聊：仿 QQ / 微信的对话流。
     *
     * 关键设计：
     *   - 自己的消息靠右（绿色气泡），别人的靠左（深色气泡）
     *   - 头像用名字首字 + 颜色，每个成员颜色固定
     *   - 消息内容走 Markdown 渲染 —— agent 输出有大量 ## ** - ，
     *     不渲染的话满屏原始符号，根本没法读
     *   - 时间分组：超过 5 分钟插一个时间分隔
     */
    const AVATAR_COLOURS = ['#4c8dff', '#22c88a', '#f5a524', '#a78bfa', '#ff5a5a',
                            '#22d3ee', '#fb7185', '#84cc16', '#f97316', '#8b5cf6'];

    function avatarColour(seed) {
      let hash = 0;
      for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) % 997;
      return AVATAR_COLOURS[hash % AVATAR_COLOURS.length];
    }

    function ChatView({ t, data }) {
      const said = data.meeting ?? [];
      const hostRef = React.useRef(null);

      // 新消息进来滚到底部，像真的聊天窗口
      React.useEffect(() => {
        const node = hostRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      }, [said.length]);

      if (said.length === 0) {
        return h('div', { className: 'qd-chatWrap' },
          h('div', { className: 'qd-chatHead' },
            h('b', null, '团队群聊'),
            h('span', { className: 'qd-dim' }, '0 条')),
          h('div', { className: 'qd-chatBody', style: { justifyContent: 'center' } },
            h('div', { className: 'qd-wempty', style: { maxWidth: 320 } },
              h('div', null, '还没有发言'),
              h('div', { style: { marginTop: 6, fontSize: 11 } },
                '成员在会议环节的发言会记录在这里'))));
      }

      const items = [];
      let lastTime = null;

      said.forEach((msg, i) => {
        const at = msg.at ? new Date(msg.at) : null;
        // 时间分隔：间隔超过 5 分钟就插一条
        if (at && (!lastTime || at.getTime() - lastTime > 5 * 60 * 1000)) {
          items.push(h('div', { key: 'time' + i, className: 'qd-chatTime' },
            at.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })));
          lastTime = at.getTime();
        }

        const name = msg.byName ?? msg.by ?? '成员';
        const isSelf = msg.by === 'pm';
        const colour = avatarColour(name);
        const text = String(msg.text ?? '');

        // 长文本改成占满宽度的卡片式，短消息仍是气泡
        const isLong = text.length > 280 || text.includes('\n|');
        items.push(h('div', {
          key: 'msg' + i,
          className: 'qd-msg' + (isSelf ? ' self' : '') + (isLong ? ' long' : ''),
        },
          h('div', {
            className: 'qd-avatar',
            style: { background: colour },
            title: name,
          }, name.slice(0, 1)),
          h('div', { className: 'qd-bubbleWrap' },
            h('div', { className: 'qd-msgName' }, name),
            h('div', { className: 'qd-bubble' },
              h(Markdown, { text })))));
      });

      return h('div', { className: 'qd-chatWrap' },
        h('div', { className: 'qd-chatHead' },
          h('b', null, '团队群聊'),
          h('span', { className: 'qd-dim' }, `${said.length} 条`),
          h('span', { className: 'qd-grow' }),
          h('span', { className: 'qd-wtag ok' }, 'Markdown 已渲染')),
        h('div', { className: 'qd-chatBody', ref: hostRef }, items));
    }

    function RulesView({ t, data }) {
      const rules = data.rules ?? {};
      const dims = rules.reasonDims ?? [];
      const exits = rules.exitRules ?? [];
      const anomaly = rules.anomaly ?? {};

      const dimCards = h('div', { className: 'qd-cards' }, dims.map((d) => h('div', {
        key: d.id, className: 'qd-card', style: { minHeight: 78 },
      },
        h('div', { className: 'ch' },
          h('span', { className: 'cn' }, d.label),
          h('span', { className: 'cs', style: { color: '#566274' } },
            d.weight === undefined ? '' : Math.round(d.weight * 100) + '%')))));

      const anomalyRows = [
        ['安全区', `< ${anomaly.accelerateThreshold ?? 12}%`, ''],
        ['减速', `≥ ${anomaly.accelerateThreshold ?? 12}%`, 'qd-warn'],
        ['禁买', `≥ ${anomaly.dangerThreshold ?? 16}%`, 'qd-up'],
        ['停牌核查', `≥ ${anomaly.hardThreshold ?? 20}%`, 'qd-up'],
      ].map(([label, value, cls]) => h('div', {
        key: label, className: 'qd-card', style: { minHeight: 78 },
      },
        h('div', { className: 'ch' },
          h('span', { className: 'cn' }, label),
          h('span', { className: 'cs ' + cls }, value))));

      const exitRows = exits.map((r) => h('tr', { key: r.id },
        h('td', null, r.label),
        h('td', { className: 'reason' }, r.detail ?? ''),
        h('td', null, r.action === 'trim' ? '减仓' : '清仓')));

      const exitTable = exits.length === 0
        ? h(Empty, { text: '没有配置退出判据' })
        : h('table', { className: 'qd-tbl' },
            h('thead', null, h('tr', null,
              h('th', null, '判据'), h('th', null, '条件'), h('th', null, '动作'))),
            h('tbody', null, exitRows));

      return h(React.Fragment, null,
        h(Panel, { title: t('navRules'), hint: '六维理由，权重决定综合分' }, dimCards),
        h(Panel, { title: '异动红线', hint: 'A 股交易所规则，超过禁买' },
          h('div', { className: 'qd-cards' }, anomalyRows)),
        h(Panel, { title: '退出判据', hint: '任一触发即卖出' }, exitTable));
    }

    // ----------------------------------------------------------------- watch
    /**
     * 盯盘台：只盯该盯的几只。
     *
     * 持仓（要卖）+ 今日候选（要买）+ 明日关注（明天可能买）。
     * 每只一行：左边价格与决策建议，右边该票的 K 线。
     */
    function WatchDesk({ t }) {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: null });
      const [group, setGroup] = React.useState('all');
      const [tick, setTick] = React.useState(0);
      const [adopted, setAdopted] = React.useState({});
      const [approvalMode] = React.useState('auto');

      const adopt = async (code) => {
        setAdopted((prev) => ({ ...prev, [code]: { pending: true } }));
        try {
          const response = await fetch('/quant/api/advice/adopt', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-quant-desk': 'ui' },
            body: JSON.stringify({ code, mode: approvalMode }),
          });
          const body = await response.json().catch(() => null);
          setAdopted((prev) => ({
            ...prev,
            [code]: body?.ok === true
              ? { ok: true, message: body.hint ?? '已提交审批' }
              : { ok: false, message: body?.message ?? `HTTP ${response.status}` },
          }));
          setTick((n) => n + 1);
        } catch (error) {
          setAdopted((prev) => ({ ...prev, [code]: { ok: false, message: String(error?.message ?? error) } }));
        }
      };

      React.useEffect(() => {
        let cancelled = false;
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 8000);
        setState((prev) => ({ ...prev, phase: prev.data === null ? 'loading' : 'refreshing' }));
        fetch('/quant/api/watch', { signal: ac.signal, headers: { accept: 'application/json' } })
          .then(async (response) => {
            const body = await response.json().catch(() => null);
            if (cancelled) return;
            if (!response.ok || body?.ok !== true) {
              setState({ phase: 'error', data: null, error: body?.message ?? `HTTP ${response.status}` });
              return;
            }
            setState({ phase: 'ready', data: body, error: null });
          })
          .catch((error) => {
            if (cancelled) return;
            const reason = error?.name === 'AbortError' ? '请求超时，盘口服务未响应' : String(error?.message ?? error);
            setState({ phase: 'error', data: null, error: reason });
          })
          .finally(() => clearTimeout(timer));
        return () => { cancelled = true; ac.abort(); clearTimeout(timer); };
      }, [tick]);

      React.useEffect(() => {
        const timer = setInterval(() => setTick((n) => n + 1), 30000);
        return () => clearInterval(timer);
      }, []);

      const data = state.data;
      const summary = data?.summary ?? { holding: 0, planned: 0, tomorrow: 0, total: 0 };

      const tabs = [
        { id: 'all', label: '全部', count: summary.total },
        { id: 'holding', label: t('wHolding'), count: summary.holding },
        { id: 'planned', label: t('wPlanned'), count: summary.planned },
        { id: 'tomorrow', label: t('wTomorrow'), count: summary.tomorrow },
      ];

      const head = h('div', { className: 'qd-whead' },
        h('div', { className: 'qd-wtabs' }, tabs.map((tab) => h('button', {
          key: tab.id, type: 'button', className: 'qd-wtab',
          'data-on': group === tab.id ? 1 : undefined,
          onClick: () => setGroup(tab.id),
        }, tab.label, h('span', { className: 'n' }, String(tab.count))))),
        h('span', { className: 'qd-dim' }, state.phase === 'refreshing' ? '刷新中…' : `共 ${summary.total} 只`),
        data === null ? null : h('span', { className: 'qd-wtag ' + (data.feedUp ? 'ok' : 'warn') },
          data.feedUp ? '行情已连' : '行情离线'));

      const frame = (body) => h('div', { className: 'qd-cardsWrap' },
        h('div', { className: 'qd-cgroup' },
          h('div', { className: 'qd-cgroupHead' }, t('navWatch')),
          body));

      if (state.phase === 'error') {
        return frame(h('div', { className: 'qd-wempty' },
          h('div', null, '盯盘数据读取失败'),
          h('div', { style: { marginTop: 6, fontSize: 11 } }, state.error ?? ''),
          h('div', { style: { marginTop: 6, fontSize: 11, opacity: 0.7 } },
            '数据服务 quant-feed 会自动启动；若持续失败请手动运行：cd quant-feed && python -m src.http.server')));
      }
      if (data === null) {
        return frame(h('div', { className: 'qd-wempty' }, '正在读取盯盘列表…'));
      }

      const items = (data.items ?? []).filter((item) => group === 'all' || item.group === group);
      if (items.length === 0) {
        return frame(h(React.Fragment, null, head,
          h('div', { className: 'qd-wempty' },
            h('div', null, '还没有需要盯的票'),
            h('div', { style: { marginTop: 6, fontSize: 11 } },
              '持仓、今日计划、明日清单里的票会自动出现在这里'))));
      }

      const adviceByCode = new Map();
      for (const advice of data.actionable ?? []) adviceByCode.set(advice.code, { ...advice, blocked: false });
      for (const advice of data.blocked ?? []) adviceByCode.set(advice.code, { ...advice, blocked: true });

      const rows = items.map((item) => {
        const advice = adviceByCode.get(item.code) ?? null;
        const pnlTone = item.pnlPct > 0 ? 'var(--up)' : item.pnlPct < 0 ? 'var(--dn)' : 'var(--tx2)';

        const meta = [];
        if (item.group === 'holding') {
          meta.push(h('div', { key: 'm', className: 'qd-wmeta' },
            h('div', { className: 'row' },
              h('span', null, '持仓'), h('b', null, `${item.shares} 股`),
              h('span', null, '成本'), h('b', null, money(item.cost)),
              h('span', null, '盈亏'),
              h('b', { style: { color: pnlTone } },
                `${item.pnlPct >= 0 ? '+' : ''}${(item.pnlPct ?? 0).toFixed(2)}%`))));
        } else if (item.group === 'planned') {
          meta.push(h('div', { key: 'm', className: 'qd-wmeta' },
            h('div', { className: 'row' },
              h('span', null, '计划'), h('b', null, `${item.shares} 股 @ ${money(item.targetPrice)}`),
              item.anomalyPct === null || item.anomalyPct === undefined ? null
                : h('span', { className: 'qd-wtag ' + (Math.abs(item.anomalyPct) >= 16 ? 'bad' : 'ok') },
                    `异动 ${Number(item.anomalyPct).toFixed(1)}%`))));
        } else {
          meta.push(h('div', { key: 'm', className: 'qd-wmeta' },
            h('div', { className: 'row' }, h('span', null, '触发'), h('b', null, item.trigger || '—')),
            item.invalidate
              ? h('div', { className: 'row' }, h('span', null, '失效'),
                  h('b', { style: { color: 'var(--warn)' } }, item.invalidate))
              : null));
        }

        const result = adopted[item.code];
        const actionButton = advice === null || advice.blocked
          ? null
          : h('div', { className: 'qd-wactions' },
              result?.pending
                ? h('span', { className: 'qd-dim' }, '提交中…')
                : result !== undefined
                  ? h('span', { className: 'qd-wtag ' + (result.ok ? 'ok' : 'bad') }, result.message.slice(0, 40))
                  : h('button', {
                      type: 'button', className: 'qd-btn',
                      style: { fontSize: 11, padding: '2px 10px' },
                      onClick: (event) => { event.stopPropagation(); adopt(item.code); },
                    }, '采纳'));

        const adviceBox = advice === null
          ? h('div', { className: 'qd-wadv' }, h('span', { className: 'qd-dim' }, t('noAdvice')))
          : h('div', {
            className: 'qd-wadv',
            'data-side': advice.side,
            'data-blocked': advice.blocked ? 1 : undefined,
          },
            h('div', { className: 'top' },
              h('span', { className: 'qd-wtag ' + (advice.blocked ? 'warn' : advice.side === 'buy' ? 'bad' : 'ok') },
                advice.blocked ? t('adviceNo') : t('adviceYes')),
              h('span', { className: 'act', style: { color: advice.side === 'buy' ? 'var(--up)' : 'var(--dn)' } },
                `${advice.action} ${advice.shares} 股`),
              h('span', { className: 'qd-dim' }, `${advice.rule} @ ${money(advice.price)}`)),
            h(Markdown, {
              text: advice.blocked ? advice.reject : advice.reason,
              className: 'why qd-mdInline',
            }),
            actionButton);

        return h('div', { key: item.code, className: 'qd-wcard', 'data-stale': item.stale ? 1 : undefined },
          h('div', { className: 'qd-wleft' },
            h('div', { className: 'qd-whd' },
              h('span', { className: 'code' }, item.code),
              h('span', { className: 'nm' }, item.name || '—'),
              h('span', { className: 'px', style: { color: item.group === 'holding' ? pnlTone : 'var(--tx)' } },
                item.price > 0 ? money(item.price) : t('noQuote')),
              item.stale ? h('span', { className: 'qd-wtag warn' }, t('stalePrice')) : null),
            meta,
            adviceBox),
          h('div', { className: 'qd-wright' },
            h(ChartPanel, { t, code: item.code, compact: true, cost: item.group === 'holding' ? item.cost : null })));
      });

      return frame(h(React.Fragment, null, head, rows));
    }

    // ------------------------------------------------------------------ chart
    /**
     * K 线 + BS 标记面板。
     *
     * 数据来自 /quant/api/feed/signals，也就是 quant-feed 用同一个 evaluate()
     * 算出来的点。这里只负责画，不重新推导信号。
     *
     * 三种状态：loading / error / ready。
     * error 要明确说原因——空图会被误读成"没有信号"。
     */
    function ChartPanel({ t, code, cost, compact = false }) {
      const chartHeight = compact ? 260 : 380;
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: null });
      const [width, setWidth] = React.useState(900);
      const hostRef = React.useRef(null);

      React.useEffect(() => {
        if (!code) return undefined;
        let cancelled = false;
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 8000);
        setState({ phase: 'loading', data: null, error: null });
        fetch(`/quant/api/feed/signals?code=${encodeURIComponent(code)}&limit=250${cost ? '&cost=' + cost : ''}`, {
          signal: ac.signal, headers: { accept: 'application/json' },
        })
          .then(async (response) => {
            const body = await response.json().catch(() => null);
            if (cancelled) return;
            if (!response.ok || body?.ok !== true) {
              setState({ phase: 'error', data: null, error: body?.message ?? `HTTP ${response.status}` });
              return;
            }
            setState({ phase: 'ready', data: body, error: null });
          })
          .catch((error) => {
            if (cancelled) return;
            const reason = error?.name === 'AbortError'
              ? '请求超时（8 秒）：quant-feed 服务没有响应'
              : String(error?.message ?? error);
            setState({ phase: 'error', data: null, error: reason });
          })
          .finally(() => clearTimeout(timer));
        return () => { cancelled = true; ac.abort(); clearTimeout(timer); };
      }, [code, cost]);

      React.useEffect(() => {
        const node = hostRef.current;
        if (!node || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver((entries) => {
          const next = Math.floor(entries[0]?.contentRect?.width ?? 0);
          if (next > 240) setWidth(next);
        });
        observer.observe(node);
        return () => observer.disconnect();
      }, []);

      if (!code) {
        return h('div', { className: 'qd-chart' }, h('div', { className: 'qd-err' }, t('noData')));
      }
      if (state.phase === 'loading') {
        return h('div', { className: 'qd-chart', ref: hostRef },
          h('div', { className: 'qd-err' },
            h('div', null, `正在读取 ${code} 的 K 线…`),
            h('div', { style: { opacity: 0.65, marginTop: 4, fontSize: 10.5 } },
              '数据来自 quant-feed 服务（127.0.0.1:8090）')));
      }
      if (state.phase === 'error') {
        return h('div', { className: 'qd-chart', ref: hostRef },
          h('div', { className: 'qd-err' },
            h('div', null, `K 线数据不可用：${state.error ?? ''}`),
            h('div', { style: { opacity: 0.7, marginTop: 4, fontSize: 10.5 } },
              '在 quant-feed 目录运行：python -m src.http.server')));
      }

      const data = state.data;
      const series = data.series ?? [];
      const signals = data.signals ?? [];
      const last = series.at(-1) ?? {};
      const prev = series.at(-2) ?? {};
      const change = Number(last.close) - Number(prev.close ?? last.close);
      const changePct = Number(prev.close) > 0 ? (change / Number(prev.close)) * 100 : 0;

      // 只显示最近 3 条：之前一股脑列全部，250 根 K 线能有十几条，太占地方
      const recent = signals.slice().reverse().slice(0, 3);
      const signalRows = recent.map((signal, i) => h('div', {
        key: signal.kind + signal.date + i,
        className: 'qd-sig',
        'data-k': signal.kind,
      },
        h('span', { className: 'k' }, signal.kind),
        h('span', { className: 'd' }, signal.date),
        h('span', { className: 'p' }, money(signal.price)),
        h('span', { className: 'r' }, signal.reason)));

      const more = signals.length > 3
        ? h('div', { className: 'qd-sigmore' }, `另有 ${signals.length - 3} 条较早的记录`)
        : null;

      const signalList = signals.length > 0
        ? h('div', { className: 'qd-siglist' }, signalRows, more)
        : null;

      return h('div', { className: 'qd-chart', ref: hostRef },
        h('div', { className: 'qd-ch' },
          h('b', null, `${data.code} ${data.name ?? ''}`),
          h('span', {
            className: 'qd-quote',
            style: { color: change >= 0 ? 'var(--up)' : 'var(--dn)' },
          }, `${money(last.close)}  ${change >= 0 ? '+' : ''}${change.toFixed(2)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%)`),
          h('span', { className: 'qd-stale' }, '日线 · 收盘价'),
          h('span', { className: 'qd-dim' }, `${series.length} 根 · ${series[0]?.date ?? ''} → ${last.date ?? ''}`)),
        h(KLineChart, { series, signals, width, height: chartHeight, stop: null, cost: cost ? Number(cost) : null }),
        h(ChartLegend, { hasSignals: signals.length > 0 }),
        h(PnlPanel, { pnl: data.pnl }),
        signalList);
    }

    /**
     * 收益统计卡片。
     *
     * 算法（用户定的）：买卖都按当天 (最高价+最低价)/2 成交。
     * 不取极值——事后诸葛，真实做不到。取中间价是更诚实的估计。
     *
     * 为什么单只票会调整资金：茅台一手 14 万，8 万本金买不起，
     * 如果不调整，图上明明有 B 和 S 却统计出 0 笔配对。
     */
    function PnlPanel({ pnl }) {
      if (pnl === null || pnl === undefined) return null;
      if (pnl.error) {
        return h('div', { className: 'qd-pnl qd-pnl-err' }, `收益统计失败：${pnl.error}`);
      }
      if (pnl.pair_count === 0) {
        return h('div', { className: 'qd-pnl' },
          h('div', { className: 'qd-pnl-hd' }, '收益统计'),
          h('div', { className: 'qd-dim', style: { fontSize: 11 } },
            pnl.holding ? '当前持仓中，还没有完成配对' : '这段 K 线上没有完整的买卖配对'));
      }

      const tone = pnl.total_net > 0 ? 'var(--up)' : pnl.total_net < 0 ? 'var(--dn)' : 'var(--tx2)';
      const stats = [
        ['总净收益', `${pnl.total_net >= 0 ? '+' : ''}${money(pnl.total_net, 0)}`, tone],
        ['收益率', `${pnl.return_pct >= 0 ? '+' : ''}${pnl.return_pct}%`, tone],
        ['配对次数', String(pnl.pair_count), ''],
        ['胜率', `${pnl.win_rate}%`, pnl.win_rate >= 50 ? 'var(--up)' : 'var(--dn)'],
        ['平均每笔', `${pnl.avg_net >= 0 ? '+' : ''}${money(pnl.avg_net, 0)}`, pnl.avg_net >= 0 ? 'var(--up)' : 'var(--dn)'],
        ['最大回撤', money(pnl.max_drawdown, 0), 'var(--dn)'],
        ['平均持有', `${pnl.avg_days} 天`, ''],
        ['手续费', money(pnl.total_fee, 0), 'var(--tx3)'],
      ];

      const pairRows = (pnl.pairs ?? []).slice(-5).reverse().map((p, i) => h('tr', { key: i },
        h('td', { className: 'qd-mono qd-dim' }, p.buyDate.slice(5)),
        h('td', { className: 'qd-mono' }, money(p.buyPrice)),
        h('td', { className: 'qd-mono qd-dim' }, p.sellDate.slice(5)),
        h('td', { className: 'qd-mono' }, money(p.sellPrice)),
        h('td', { className: 'qd-mono' }, String(p.shares)),
        h('td', { className: 'qd-mono' }, `${p.days}天`),
        h('td', {
          className: 'qd-mono',
          style: { color: p.net >= 0 ? 'var(--up)' : 'var(--dn)' },
        }, `${p.net >= 0 ? '+' : ''}${money(p.net, 0)}`),
        h('td', {
          className: 'qd-mono',
          style: { color: p.pct >= 0 ? 'var(--up)' : 'var(--dn)' },
        }, `${p.pct >= 0 ? '+' : ''}${p.pct}%`)));

      return h('div', { className: 'qd-pnl' },
        h('div', { className: 'qd-pnl-hd' },
          h('b', null, '收益统计'),
          h('span', { className: 'qd-dim' }, pnl.rule)),
        h('div', { className: 'qd-pnl-grid' }, stats.map(([label, value, colour]) => h('div', {
          key: label, className: 'qd-pnl-cell',
        },
          h('div', { className: 'k' }, label),
          h('div', { className: 'v', style: colour ? { color: colour } : null }, value)))),
        pnl.holding
          ? h('div', { className: 'qd-pnl-hold' },
              `持仓中：${pnl.holding.date} 买入 ${money(pnl.holding.price)} × ${pnl.holding.shares} 股，`
              + `现价 ${money(pnl.holding.last)}，浮盈 `
              + `${pnl.holding.unrealised >= 0 ? '+' : ''}${money(pnl.holding.unrealised, 0)}（${pnl.holding.unrealised_pct}%）`)
          : null,
        h('div', { className: 'qd-pnl-note' },
          `按 ${money(pnl.capital, 0)} 元本金统计（${pnl.capital_note ?? ''}）· 最近 ${Math.min(5, pnl.pair_count)} 笔明细`),
        h('table', { className: 'qd-tbl qd-pnl-tbl' },
          h('thead', null, h('tr', null,
            h('th', null, '买入'), h('th', null, '价格'), h('th', null, '卖出'),
            h('th', null, '价格'), h('th', null, '股数'), h('th', null, '持有'),
            h('th', null, '净收益'), h('th', null, '收益率'))),
          h('tbody', null, pairRows)));
    }

    function ClosePanels({ t, data }) {
      const closing = data.closing;
      if (closing === null || closing === undefined) {
        return h('div', { className: 'qd-box' }, h('div', { className: 'qd-empty' }, t('noData')));
      }
      const flows = closing.flows ?? [];
      const maxFlow = Math.max(1, ...flows.map((f) => Math.abs(Number(f.net) || 0)));
      const news = closing.news ?? [];
      return h(React.Fragment, null,
        h('div', { key: 'rl', className: 'qd-rl' }, t('rOut')),
        h('div', { key: 'grid', className: 'qd-cfggrid' },
          h('section', { className: 'qd-sect' },
            h('h4', null, t('closeReview')),
            h('div', null,
              h('div', { className: 'qd-row' }, h('span', null, t('dayPnl')), h('b', { className: tone(closing.pnl) }, sign(closing.pnl))),
              h('div', { className: 'qd-row' }, h('span', null, '基准'), h('b', { className: 'qd-dim' }, `${closing.benchmarkPct ?? '—'}%`)),
              h('div', { className: 'qd-row' }, h('span', null, '超额'), h('b', { className: tone(closing.excessPct) }, `${sign(closing.excessPct)}%`)),
              (closing.attribution ?? []).map((a) => h('div', { key: a.id, className: 'qd-row' },
                h('span', null, a.label), h('b', { className: tone(a.value) }, sign(a.value, 0)))),
              closing.verdict
                ? h('div', { className: 'qd-dw' }, h('b', null, '结论：'),
                    h(Markdown, { text: closing.verdict, className: 'qd-mdInline' }))
                : null)),
          h('section', { className: 'qd-sect' },
            h('h4', null, t('flows')),
            h('div', null, flows.length === 0 ? h('div', { className: 'qd-empty' }, t('noData'))
              : flows.map((f) => h('div', { key: f.name, className: 'qd-row', style: { alignItems: 'center', gap: 8 } },
                h('span', { style: { width: 60, flex: 'none' } }, f.name),
                h('div', { className: 'qd-bar', style: { flex: 1, height: 5, margin: 0 } },
                  h('i', { style: { width: Math.max(3, (Math.abs(f.net) / maxFlow) * 100) + '%', background: Number(f.net) >= 0 ? '#ff5a5a' : '#22c88a' } })),
                h('b', { className: tone(f.net), style: { width: 54, textAlign: 'right' } }, `${sign(f.net, 1)}亿`))))),
          h('section', { className: 'qd-sect' },
            h('h4', null, t('news')),
            h('div', null, news.length === 0 ? h('div', { className: 'qd-empty' }, t('noData'))
              : news.map((n) => h('div', { key: n.id ?? n.text, className: 'qd-row' },
                h('span', { className: 'qd-dim', style: { width: 24, flex: 'none' } }, n.level ?? ''),
                h('b', { style: { flex: 1, textAlign: 'left', fontWeight: 400, color: 'var(--tx2)' } }, n.text),
                h('span', { className: 'qd-dim' }, hhmm(n.at))))))));
    }

    function TomorrowPanels({ t, data }) {
      const list = data.watchlist ?? [];
      const pos = data.positions;
      const health = data.health ?? [];

      const row = (key, label, value, cls) => h('div', { key, className: 'qd-row' },
        h('span', null, label),
        h('b', { className: cls ?? '' }, value));

      const watchSection = h('section', { key: 'wl', className: 'qd-sect' },
        h('h4', null, t('tomorrow')),
        h('div', null,
          list.length === 0
            ? h('div', { className: 'qd-empty' }, t('noData'))
            : h('table', { className: 'qd-tbl' },
                h('thead', null, h('tr', null,
                  h('th', null, '#'), h('th', null, t('code')), h('th', null, t('name')),
                  h('th', null, '触发'), h('th', null, '失效'))),
                h('tbody', null, list.map((l, i) => h('tr', { key: (l.code ?? '') + i },
                  h('td', { className: 'qd-mono' }, l.priority ?? i + 1),
                  h('td', { className: 'qd-mono' }, l.code ?? ''),
                  h('td', null, l.name ?? ''),
                  h('td', { className: 'reason' }, l.trigger ?? '—'),
                  h('td', { className: 'reason' }, l.invalidate ?? '—')))))));

      const posSection = h('section', { key: 'pos', className: 'qd-sect' },
        h('h4', null, t('weight')),
        h('div', null,
          pos === null || pos === undefined
            ? h('div', { className: 'qd-empty' }, t('noData'))
            : h(React.Fragment, null,
                row('w1', '总仓位', `${pos.totalPct.toFixed(1)}%`),
                row('w2', '现金', `${pos.cashPct.toFixed(1)}%`),
                row('w3', '单票上限', `${pos.maxSinglePct}%`),
                row('w4', '持仓数', `${pos.count}/${pos.maxPositions}`),
                (pos.positions ?? []).map((p) => row('p' + p.code, `${p.code} ${p.name ?? ''}`,
                  `${p.weightPct.toFixed(1)}%`, p.overLimit ? 'qd-warn' : '')))));

      const healthSection = h('section', { key: 'health', className: 'qd-sect' },
        h('h4', null, t('health')),
        h('div', null,
          health.length === 0
            ? h('div', { className: 'qd-empty' }, t('noData'))
            : health.map((s) => row('h' + s.name, s.name,
                `${s.winRate ?? '—'}% · ${s.profitFactor ?? '—'}${s.health === 'ok' ? '' : ' ×' + s.weight}`,
                s.health === 'ok' ? 'qd-dn' : s.health === 'paused' ? 'qd-up' : 'qd-warn'))));

      return h(React.Fragment, null,
        h('div', { key: 'rl', className: 'qd-rl' }, t('rTomorrow')),
        h('div', { key: 'grid', className: 'qd-cfggrid' }, watchSection, posSection, healthSection));
    }

    function TeamConfig({ t, data, models }) {
      const members = data.teams?.[0]?.members ?? [];
      const [sel, setSel] = React.useState(members[0]?.id ?? null);
      const member = members.find((m) => m.id === sel) ?? members[0];
      if (member === undefined) return h('div', { className: 'qd-empty' }, t('noData'));

      const field = (label, value) => h('div', { className: 'qd-field' },
        h('label', null, label), h('div', { className: 'val', title: String(value ?? '') }, String(value ?? '—')));
      const chips = (list, on) => h('div', null, (list ?? []).map((x, i) => h('span', {
        key: x + i, className: 'qd-chip', 'data-on': on === true ? 1 : undefined,
      }, x)));

      const [adding, setAdding] = React.useState(false);
      const [draft, setDraft] = React.useState({ name: '', role: '', description: '' });
      const [busy, setBusy] = React.useState(false);
      const fileRef = React.useRef(null);

      const addMember = async () => {
        if (draft.name.trim() === '') return;
        setBusy(true);
        try {
          const teamId = data.teams?.[0]?.id ?? 'quant';
          await jpost('/quant/api/command', {
            type: 'member/added',
            payload: {
              teamId,
              member: {
                id: `m-${Date.now()}`,
                name: draft.name.trim(),
                role: draft.role.trim() || '未指定',
                description: draft.description.trim(),
                skills: [],
              },
            },
          });
          setAdding(false);
          setDraft({ name: '', role: '', description: '' });
          window.location.reload();
        } catch (error) {
          setBusy(false);
          window.alert(`添加失败：${error?.message ?? error}`);
        }
      };

      // 导入成员配置：选文件后读 JSON，批量提交
      const importMembers = async (event) => {
        const file = event.target?.files?.[0];
        if (file === undefined) return;
        setBusy(true);
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : (parsed.members ?? [parsed]);
          const teamId = data.teams?.[0]?.id ?? 'quant';
          for (const item of list) {
            if (!item?.name) continue;
            await jpost('/quant/api/command', {
              type: 'member/added',
              payload: {
                teamId,
                member: {
                  id: item.id ?? `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  name: String(item.name),
                  role: String(item.role ?? '未指定'),
                  description: String(item.description ?? ''),
                  skills: Array.isArray(item.skills) ? item.skills : [],
                },
              },
            });
          }
          window.location.reload();
        } catch (error) {
          setBusy(false);
          window.alert(`导入失败：${error?.message ?? error}`);
        }
      };

      // 导出当前成员配置
      const exportMembers = () => {
        const payload = { team: data.teams?.[0]?.name ?? '', members };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `quant-team-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      };

      const toolbar = h('div', { className: 'qd-teamtool' },
        h('button', { type: 'button', className: 'qd-btn', disabled: busy, onClick: () => setAdding(true) }, '+ 添加成员'),
        h('button', { type: 'button', className: 'qd-btn', disabled: busy, onClick: () => fileRef.current?.click() }, '导入成员配置'),
        h('button', { type: 'button', className: 'qd-btn', disabled: busy, onClick: exportMembers }, '导出'),
        h('input', {
          ref: fileRef, type: 'file', accept: '.json,application/json',
          style: { display: 'none' }, onChange: importMembers,
        }),
        busy ? h('span', { className: 'qd-dim', style: { fontSize: 11 } }, '处理中…') : null);

      const addForm = adding
        ? h('div', { className: 'qd-addform' },
            h('div', { className: 'qd-field' },
              h('label', null, '姓名'),
              h('input', {
                className: 'qd-input', value: draft.name, placeholder: '如：事件驱动官',
                onChange: (e) => setDraft({ ...draft, name: e.target.value }),
              })),
            h('div', { className: 'qd-field' },
              h('label', null, '职责'),
              h('input', {
                className: 'qd-input', value: draft.role, placeholder: '如：突发事件研判',
                onChange: (e) => setDraft({ ...draft, role: e.target.value }),
              })),
            h('div', { className: 'qd-field' },
              h('label', null, '说明'),
              h('input', {
                className: 'qd-input', value: draft.description, placeholder: '一句话职责',
                onChange: (e) => setDraft({ ...draft, description: e.target.value }),
              })),
            h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
              h('button', { type: 'button', className: 'qd-btn', disabled: busy, onClick: addMember }, '确认添加'),
              h('button', { type: 'button', className: 'qd-btn', onClick: () => setAdding(false) }, '取消')))
        : null;

      return h(React.Fragment, null,
        h('div', { key: 'rl', className: 'qd-rl' }, t('navTeam')),
        toolbar,
        addForm,
        h('div', { key: 'grid', className: 'qd-cfggrid', style: { gridTemplateColumns: '200px 1fr 1fr' } },
          h('section', { className: 'qd-sect' },
            h('h4', null, `${members.length} 人`),
            h('div', null, members.map((m) => h('button', {
              key: m.id, className: 'qd-mi', type: 'button', 'data-on': m.id === member.id ? 1 : undefined,
              onClick: () => setSel(m.id), style: { padding: '7px 9px', fontSize: 12 },
            }, h('span', { className: 'ic' }, (m.name ?? '?').slice(0, 1)), m.name)))),
          h('div', { key: 'cfg', style: { gridColumn: '2 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
            h('div', null,
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgIdentity')),
                h('div', null, field('显示名', member.name), field('角色', member.role), field('环节', member.stage ?? member.gate ?? '—'))),
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgModel')),
                h('div', null,
                  field(t('provider'), member.model?.provider ?? '跟随默认'),
                  field(t('model'), member.model?.model ?? '跟随默认'),
                  field(t('effort'), member.model?.reasoningEffort ?? '—'),
                  field(t('maxTokens'), member.model?.maxTokens ?? '—'),
                  field(t('fallback'), member.model?.fallback ?? '—'))),
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgPrompt')),
                h('div', null, field(t('sysPrompt'), member.description ?? '—'),
                  field(t('personality'), member.personality ?? '—'),
                  field(t('outFmt'), member.outputFormat ?? '简洁结论 + 表格')))),
            h('div', null,
              h('section', { className: 'qd-sect' }, h('h4', null, t('cfgSkills')), h('div', null, chips(member.skills, true))),
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgTools')),
                h('div', null, chips(['读行情', '读新闻', '写交付', '群聊发言'].concat(member.canTrade ? ['下单'] : []), true))),
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgPerm')),
                h('div', null,
                  field(t('canApprove'), member.canApprove ? '是' : '否'),
                  field(t('canTrade'), member.canTrade ? '是' : '否'),
                  field(t('veto'), member.veto ? '是' : '否'),
                  field(t('canRule'), member.canEditRules ? '是' : '否'))),
              h('section', { className: 'qd-sect' },
                h('h4', null, t('cfgTrigger')),
                h('div', null, field(t('sched'), member.trigger?.schedule ?? '按环节'),
                  field(t('eventTrigger'), member.trigger?.event ?? '—')))))));
    }

    function Drawer({ t, node, data, onClose }) {
      if (node === null) return null;
      const isPlan = node.kind === 'plan';
      const stage = node.kind === 'stage' ? data.day?.stages?.[node.id] : null;
      return h('div', { className: 'qd-drawer', role: 'dialog', 'aria-label': node.ti ?? t('panel') },
        h('div', { className: 'qd-dh' },
          h('div', null,
            h('div', { style: { fontSize: 13, fontWeight: 650 } }, node.ti ?? node.t ?? ''),
            h('div', { style: { fontSize: 10, color: 'var(--tx3)' } }, node.sb ?? node.t ?? '')),
          h('button', { className: 'x', type: 'button', onClick: onClose, 'aria-label': 'close' }, '✕')),
        h('div', { className: 'qd-db' },
          isPlan
            ? h(PlanTable, { t, plan: data.plan, positions: data.positions, selected: null, onSelect: () => {} })
            : stage
              ? h('div', null,
                h('div', { className: 'qd-row' }, h('span', null, t('status')), h('b', null, stage.status)),
                h('div', { className: 'qd-row' }, h('span', null, '开始'), h('b', null, hhmm(stage.startedAt))),
                h('div', { className: 'qd-row' }, h('span', null, '结束'), h('b', null, hhmm(stage.endedAt))),
                h('div', { style: { marginTop: 10 } },
                  h('div', { className: 'qd-dim', style: { fontSize: 10, marginBottom: 6 } }, '交付物'),
                  stage.deliverable
                    ? h(Markdown, { text: stage.deliverable, className: 'qd-mdBox' })
                    : h('div', { className: 'qd-pre' }, t('noData'))))
              : h('div', { className: 'qd-empty' }, t('noData'))));
    }

    function Desk({ t }) {
      const [st, reload] = useDesk();
      const [nav, setNav] = React.useState('flow');
      const [node, setNode] = React.useState(null);
      const [picked, setPicked] = React.useState(null);
      const [models, setModels] = React.useState(null);
      const [mode, setMode] = React.useState('simulated');
      const [approval, setApproval] = React.useState('auto');
      // 侧栏菜单默认展开，可以收起。收起后顶栏有个按钮能再打开。
      const [menuOpen, setMenuOpen] = React.useState(true);
      const [showRuntime, setShowRuntime] = React.useState(false);
      const d = st.data;

      React.useEffect(() => {
        jget('/quant/api/models').then(setModels).catch(() => setModels({ routes: [] }));
      }, []);

      // ESC 也能关抽屉，键盘用户不用摸鼠标
      React.useEffect(() => {
        if (node === null) return undefined;
        const onKey = (event) => {
          if (event.key === 'Escape') setNode(null);
        };
        globalThis.addEventListener?.('keydown', onKey);
        return () => globalThis.removeEventListener?.('keydown', onKey);
      }, [node]);
      React.useEffect(() => {
        if (d !== null && d.teams !== undefined && d.teams[0] !== undefined && d.teams[0].tradingMode !== undefined) {
          setMode(d.teams[0].tradingMode);
        }
      }, [d === null ? null : d.teams[0].tradingMode]);

      const lines = d === null || d.plan === null || d.plan === undefined ? [] : (d.plan.lines ?? []);
      const pickedLine = lines.find((l) => l.code === picked) ?? lines[0] ?? null;
      const pickedCode = pickedLine?.code ?? null;
      const acc = d === null ? {} : (d.book?.account ?? {});
      const running = d === null ? 0 : (d.graph?.running?.length ?? 0);
      const progress = d === null ? null : d.chainProgress;
      const eventCount = d === null ? 0 : (d.events ?? []).length;

      const setTradingMode = async (next) => {
        if (next === 'live' && !window.confirm('切到实盘后，所有下单都会动用真实资金。确认切换？')) return;
        setMode(next);
        try {
          await jpost('/quant/api/command', {
            type: 'team/updated',
            payload: { teamId: d.teams[0].id, patch: { tradingMode: next } },
          });
          reload();
        } catch {
          // reload 会显示真实值
        }
      };

      const navItems = [
        { id: 'flow', icon: '◈', label: t('navFlow') },
        { id: 'watch', icon: '◉', label: t('navWatch') },
        { id: 'book', icon: '◫', label: t('navBook') },
        { id: 'orders', icon: '▤', label: t('navOrders') },
        { id: 'events', icon: '!', label: t('navEvents'), badge: eventCount },
        { id: 'chat', icon: '◐', label: t('navChat') },
        { id: 'team', icon: '◎', label: t('navTeam') },
        { id: 'rules', icon: '⚙', label: t('navRules') },
      ];

      const goHome = () => { setNav('flow'); setNode(null); setPicked(null); };

      const topBar = h('div', { className: 'qd-top' },
        // 点 logo 回主页：用户在任何子页面都能一键回来
        h('button', {
          type: 'button',
          className: 'qd-logo',
          title: '回到主页（主流程图）',
          onClick: goHome,
        }, 'Q'),
        h('button', {
          type: 'button',
          className: 'qd-home',
          title: '回到主页',
          onClick: goHome,
        }, '⌂ 主页'),
        h('button', {
          type: 'button',
          className: 'qd-home',
          title: menuOpen ? '收起菜单' : '展开菜单',
          onClick: () => setMenuOpen((v) => !v),
        }, menuOpen ? '◀ 收起' : '▶ 菜单'),
        h('button', {
          type: 'button',
          className: 'qd-home',
          title: '运行开关',
          onClick: () => setShowRuntime(true),
        }, '⚙ 开关'),
        h('div', { className: 'qd-ttl' }, t('panel'), h('small', null, new Date().toLocaleString('zh-CN'))),
        h('div', { className: 'qd-grow' }),
        h('div', { className: 'qd-kv' }, h('span', null, t('equity')), h('b', null, money(acc.totalAssets))),
        h('div', { className: 'qd-kv' }, h('span', null, t('dayPnl')), h('b', { className: tone(acc.dailyPnl) }, sign(acc.dailyPnl))),
        h('div', { className: 'qd-seg' },
          ['simulated', 'live'].map((m) => h('button', {
            key: m, type: 'button', 'aria-pressed': mode === m ? 'true' : 'false',
            onClick: () => setTradingMode(m),
          }, m === 'live' ? t('live') : t('simulated')))),
        h('div', { className: 'qd-seg' },
          ['auto', 'semi', 'manual'].map((a) => h('button', {
            key: a, type: 'button', 'aria-pressed': approval === a ? 'true' : 'false',
            onClick: () => setApproval(a),
          }, t(a)))),
        h('button', { className: 'qd-btn', type: 'button', onClick: reload, disabled: st.phase === 'loading' }, t('refresh')));

      const sideMenu = menuOpen ? h('div', { className: 'qd-menu' },
        h('div', { className: 'qd-mh' }, '视图'),
        navItems.map((item) => h('button', {
          key: item.id, className: 'qd-mi', type: 'button',
          'data-on': nav === item.id ? 1 : undefined,
          onClick: () => { setNav(item.id); setNode(null); },
        },
          h('span', { className: 'ic' }, item.icon),
          item.label,
          item.badge > 0 ? h('span', { className: 'bdg' }, String(item.badge)) : null)),
        h('div', { className: 'qd-mh', style: { marginTop: 10 } }, '快捷'),
        h('button', { className: 'qd-mi', type: 'button' }, h('span', { className: 'ic' }, '▶'), t('quickRun')),
        h('button', { className: 'qd-mi', type: 'button' }, h('span', { className: 'ic' }, '↻'), t('quickSync')))
        : null;

      const flowView = () => h(React.Fragment, null,
        h(Cards, { t, data: d, onNode: setNode, onPick: setPicked }),
        h('div', { className: 'qd-rl' }, t('rPlan')),
        h('div', { className: 'qd-box' },
          h(PlanTable, { t, plan: d.plan, positions: d.positions, selected: picked, onSelect: setPicked }),
          h(PlanDetail, { t, line: pickedLine, rules: d.rules })),
        h('div', { className: 'qd-rl' }, 'K线'),
        h(ChartPanel, { t, code: pickedCode, cost: pickedLine?.side === 'buy' ? null : pickedLine?.price }),
        h(ClosePanels, { t, data: d }),
        h(TomorrowPanels, { t, data: d }));

      const teamView = () => h('div', { className: 'qd-board' }, h(TeamConfig, { t, data: d, models }));
      const watchView = () => h(WatchDesk, { t });

      const stageBody = () => {
        if (nav === 'watch') return watchView();
        if (d === null) return null;
        if (nav === 'flow') return flowView();
        if (nav === 'team') return teamView();
        if (nav === 'book') return h(BookView, { t, data: d });
        if (nav === 'orders') return h(OrdersView, { t, data: d });
        if (nav === 'events') return h(EventsView, { t, data: d });
        if (nav === 'chat') return h(ChatView, { t, data: d });
        if (nav === 'rules') return h(RulesView, { t, data: d });
        return h(Panel, { title: nav }, h(Empty, { text: '这个页面还没做' }));
      };

      // 点抽屉外面任何地方都关闭它。
      // 之前必须点右上角 ✕ —— 用户每看一个节点都要挪鼠标到角落，很烦。
      // 用 onClick 冒泡而不是遮罩层：遮罩层会挡住下面内容的交互（比如再点别的节点）。
      const stage = h('div', {
        className: 'qd-stage',
        onClick: (event) => {
          if (node === null) return;
          const inside = event.target?.closest?.('.qd-drawer');
          if (inside === null || inside === undefined) setNode(null);
        },
      },
        stageBody(),
        node === null || d === null ? null : h(Drawer, { t, node, data: d, onClose: () => setNode(null) }));

      const body = st.phase === 'error'
        ? h('div', { className: 'qd-empty', role: 'alert' },
            h('div', null, t('offline')),
            h('div', { className: 'qd-dim' }, t('offlineWhy')),
            h('button', { className: 'qd-btn', type: 'button', style: { marginTop: 8 }, onClick: reload }, t('retry')))
        : d === null
          ? h('div', { className: 'qd-empty' }, t('loading'))
          : h('div', { className: 'qd-main' }, stage, sideMenu);

      const footer = h('div', { className: 'qd-strip' },
        h('span', { className: 'qd-dot ' + (running > 0 ? 'run' : st.phase === 'error' ? 'bad' : 'ok') }),
        h('b', null, t('panel')),
        progress === null ? null : h('span', null, '链路 ' + progress.done + '/' + progress.total),
        h('span', null, t('running') + ' ' + running),
        h('span', null, t('equity') + ' ' + money(acc.totalAssets)),
        h('span', { className: tone(acc.dailyPnl) }, t('dayPnl') + ' ' + sign(acc.dailyPnl)),
        h('span', null, mode === 'live' ? t('live') : t('simulated')));

      return h('div', { className: 'qd' }, topBar, body, footer,
        showRuntime ? h(RuntimePanel, { t, onClose: () => setShowRuntime(false) }) : null);
    }

    class Boundary extends React.Component {
      constructor(p) {
        super(p);
        this.state = { e: null };
      }
      static getDerivedStateFromError(e) {
        return { e };
      }
      render() {
        if (this.state.e !== null) {
          return h('div', { className: 'qd', role: 'alert' },
            h('div', { className: 'qd-top' }, h('b', null, this.props.t('panel'))),
            h('div', { className: 'qd-empty' }, String(this.state.e?.message ?? this.state.e)));
        }
        return this.props.children;
      }
    }

    function Strip({ t }) {
      const [st] = useDesk();
      const d = st.data;
      const acc = d?.book?.account ?? {};
      const running = d?.graph?.running?.length ?? 0;
      return h('div', { className: 'qd-strip' },
        h('span', { className: 'qd-dot ' + (running > 0 ? 'run' : st.phase === 'error' ? 'bad' : 'ok') }),
        h('b', null, t('panel')),
        d?.chainProgress ? h('span', null, `链路 ${d.chainProgress.done}/${d.chainProgress.total}`) : null,
        h('span', null, `${t('running')} ${running}`),
        h('span', null, `${t('equity')} ${money(acc.totalAssets)}`),
        h('span', { className: tone(acc.dailyPnl) }, `${t('dayPnl')} ${sign(acc.dailyPnl)}`));
    }

    function apply(ctx) {
      ctx.effect(() => {
        const tag = document.createElement('style');
        tag.dataset.plugin = PKG;
        tag.textContent = CSS;
        document.head.append(tag);
        return () => tag.remove();
      }, `${PKG}: styles`);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${PKG}: locale`);
      const t = ctx.locale.bind(NS);

      function Panel() {
        return h(Boundary, { t }, h(Desk, { t }));
      }
      function StatusStrip() {
        return h(Strip, { t });
      }
      function Icon() {
        return h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'inherit' } },
          h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
            h('rect', { x: 1, y: 1, width: 22, height: 22, rx: 6, fill: '#1f6feb' }),
            h('path', { d: 'M6 15l3.5-4 2.6 2.4L18 7', fill: 'none', stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
            h('circle', { cx: 18, cy: 7, r: 1.8, fill: '#ffd166' })));
      }

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => ctx.locale.bind(NS)('panel'),
      }, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Panel)));
      ctx.slots.inject('shell.bottom', () => ctx.slots.register({ name: 'shell.bottom' }, () => h(StatusStrip)));
    }

    return { inject: ['slots', 'locale'], apply };
  },
});

