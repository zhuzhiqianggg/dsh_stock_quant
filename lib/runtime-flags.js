/**
 * 运行开关 —— 让"系统自动跑"变成一个能在界面上打开的设置。
 *
 * 为什么需要：不同电脑用同一个插件，但诉求不同。
 *   - 这台机器：不想让它自动跑（token、盯盘干扰）
 *   - 新装的机器：想一键试运行
 *
 * 所以开关必须**按机器**存在，不能写死在代码里，也不能同步到别处。
 *
 * 存在哪：`<deskDir>/runtime.json`，跟账本同级。
 * 为什么不放插件目录：插件目录可能是只读的，而且多台机器共用一个仓库时
 * 会把别人的设置带过来。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 开关的默认值——全部关闭。装上不跑，要跑得自己开。 */
export const DEFAULT_RUNTIME = Object.freeze({
  /** 定时自动跑整条链路（07:30 采集 → 08:00 研究 → 09:15 出计划） */
  autoRun: false,
  /** 自动下单。默认关：先让系统出计划，人看着下单 */
  autoTrade: false,
  /** 自动采集数据（不含研究，不花 token） */
  autoCollect: true,
  /** 更新时间，ISO 字符串 */
  updatedAt: null,
});

function runtimePath(deskDir) {
  return join(deskDir, 'runtime.json');
}

/** 读开关。文件不存在就返回默认值，不创建。 */
export function readRuntime(deskDir) {
  const path = runtimePath(deskDir);
  if (!existsSync(path)) return { ...DEFAULT_RUNTIME };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8'));
    // 只认已知字段，防止配置里塞进奇怪的东西
    const out = { ...DEFAULT_RUNTIME };
    for (const key of Object.keys(DEFAULT_RUNTIME)) {
      if (key === 'updatedAt') continue;
      if (typeof raw[key] === 'boolean') out[key] = raw[key];
    }
    out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
    return out;
  } catch {
    // 文件坏了就当没配置，不要让整个插件起不来
    return { ...DEFAULT_RUNTIME };
  }
}

/** 写开关。会做类型校验，只接受布尔值。 */
export function writeRuntime(deskDir, patch) {
  const current = readRuntime(deskDir);
  const next = { ...current };
  for (const key of Object.keys(DEFAULT_RUNTIME)) {
    if (key === 'updatedAt') continue;
    if (typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  next.updatedAt = new Date().toISOString();

  mkdirSync(dirname(runtimePath(deskDir)), { recursive: true });
  writeFileSync(runtimePath(deskDir), JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

/**
 * 开关 → 实际要启动什么。
 *
 * separate：把"用户以为开了"和"实际能跑"分开。
 * 比如 autoRun 开了但没装数据库，实际上跑不起来——要如实说。
 */
export function describeRuntime(flags, { hasDatabase, hasFeed }) {
  const canRun = flags.autoRun === true;
  const blockers = [];
  if (canRun && hasDatabase !== true) blockers.push('没有本地数据库，研究跑不起来');
  if (canRun && hasFeed !== true) blockers.push('数据服务未就绪');

  return {
    flags,
    willRun: canRun && blockers.length === 0,
    blockers,
    summary: canRun
      ? blockers.length === 0
        ? '按时间表自动运行'
        : `开关已打开，但还缺：${blockers.join('；')}`
      : '手动模式：只在你点击时运行',
  };
}
