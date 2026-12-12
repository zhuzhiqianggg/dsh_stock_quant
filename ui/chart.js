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

export function createChart(React) {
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
