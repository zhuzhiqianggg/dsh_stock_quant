/**
 * 系统管家 —— 一个 Agent，负责把整套系统跑起来并保持运行。
 *
 * 用户的问题：「装好插件后，怎么让它自动跑起来？我要去群聊发消息吗？」
 *
 * 答案：**不需要**。插件首次启动时，管家 Agent 自己巡检一遍环境，
 * 缺什么修什么；之后按时间表自己调度，人只在出事时被叫醒。
 *
 * 管家的职责边界（和交易员分开）：
 *   管环境     Python、依赖、数据库、服务进程
 *   管数据     检查数据新鲜度，缺了就催采集
 *   管进程     服务挂了就拉起来
 *   **不管交易** 不产生任何买卖观点
 *
 * 巡检项（对应真实踩过的坑）：
 *   1. Python 在不在、依赖全不全   —— 远程装机最常见的失败
 *   2. feed 服务在不在跑           —— 挂了 K 线就空白
 *   3. 数据库有没有数据、新鲜不新鲜 —— 空库等于没装
 *   4. 通达信目录在不在            —— 导入数据的唯一来源
 *   5. 交易客户端状态              —— 现在是停用状态，要如实报告
 */

/** 巡检项的定义。每一项都是「能自动判断、能给出修复动作」的。 */
export const CHECKS = Object.freeze([
  {
    id: 'python',
    label: 'Python 环境',
    weight: 'blocker',
    fix: '自动安装（pip install --user）',
  },
  {
    id: 'deps',
    label: 'Python 依赖',
    weight: 'blocker',
    fix: '自动安装 duckdb / pyarrow / requests',
  },
  {
    id: 'database',
    label: '本地数据库',
    weight: 'blocker',
    fix: '从通达信目录导入',
    needsUser: '需要先安装通达信客户端',
  },
  {
    id: 'freshness',
    label: '数据新鲜度',
    weight: 'warning',
    fix: '跑一次采集补最新交易日',
  },
  {
    id: 'service',
    label: '数据服务进程',
    weight: 'blocker',
    fix: '自动拉起',
  },
  {
    id: 'client',
    label: '交易客户端',
    weight: 'info',
    fix: '停用中，等你修好并授权',
    needsUser: '同花顺客户端需要你自己装并登录',
  },
]);

/**
 * 巡检结果 → 管家要做的动作。
 *
 * 分出三级：
 *   blocker  必修，否则系统跑不起来
 *   warning  能跑但数据不新鲜
 *   info     只是告知
 */
export function planRepairs(results) {
  const actions = [];
  const needsUser = [];

  for (const check of CHECKS) {
    const result = results[check.id];
    if (result === undefined || result.ok === true) continue;

    if (check.weight === 'blocker') {
      actions.push({
        id: check.id,
        label: check.label,
        action: check.fix,
        detail: result.detail ?? '',
      });
      if (check.needsUser) needsUser.push({ id: check.id, label: check.label, ask: check.needsUser });
    } else if (check.weight === 'warning') {
      actions.push({ id: check.id, label: check.label, action: check.fix, detail: result.detail ?? '' });
    }
  }

  const blocked = actions.some((a) => CHECKS.find((c) => c.id === a.id)?.weight === 'blocker');
  return { actions, needsUser, blocked };
}

/**
 * 生成给管家 Agent 的巡检提示词。
 *
 * 为什么写给 Agent 而不是写死在代码里：
 * 环境问题千奇百怪（路径不对、权限不足、杀毒软件拦截），
 * 让 Agent 看着实际情况判断比写一堆 if-else 靠谱。
 */
export function stewardPrompt({ root, python, results }) {
  const lines = [
    '你是这套量化交易系统的**系统管家**。',
    '',
    '## 你的职责',
    '把系统跑起来并保持运行。**不产生任何交易观点。**',
    '',
    '## 当前环境',
    `- 数据服务目录：${root}`,
    `- Python：${python ?? '未找到'}`,
    '',
    '## 巡检结果',
  ];

  for (const check of CHECKS) {
    const r = results[check.id];
    const status = r === undefined ? '未检查' : r.ok ? '正常' : `异常：${r.detail ?? ''}`;
    lines.push(`- ${check.label}：${status}`);
  }

  lines.push(
    '',
    '## 你要做的',
    '1. 对每个异常项，先判断能不能自己修（装依赖、起服务、跑采集）',
    '2. 能修的直接修，修完再检查一次确认',
    '3. 不能修的（比如需要用户装通达信），列清楚让用户做什么',
    '4. 全部修完后，报告一句话结论：系统是否可用',
    '',
    '## 约束',
    '- 只修环境，不改策略、不下单',
    '- 每步操作都要说明为什么',
    '- 修不好就说修不好，不要假装成功',
  );

  return lines.join('\n');
}

/**
 * 从多个来源汇总环境状态。
 *
 * 这个函数是纯的：给什么返回什么，不自己发请求。
 * 目的是让"判断"和"取数"分开——判断能测，取数会失败。
 */
export function summarize({ pythonOk, depsOk, db, service, clientEnabled, tdxPath }) {
  const results = {};

  results.python = pythonOk
    ? { ok: true }
    : { ok: false, detail: '未找到可用的 Python 3.8+' };

  results.deps = depsOk
    ? { ok: true }
    : { ok: false, detail: '缺少 duckdb 或 pyarrow' };

  if (db === null || db === undefined) {
    results.database = { ok: false, detail: '数据库不存在' };
  } else if ((db.rows ?? 0) === 0) {
    results.database = { ok: false, detail: '数据库是空的' };
  } else {
    results.database = { ok: true };
  }

  // 数据新鲜度：超过 5 个自然日没更新就算陈旧
  if (db?.latest_date) {
    const latest = new Date(db.latest_date);
    const ageDays = Math.floor((Date.now() - latest.getTime()) / 86400000);
    results.freshness = ageDays <= 5
      ? { ok: true }
      : { ok: false, detail: `最新数据是 ${db.latest_date}，已经 ${ageDays} 天` };
  } else {
    results.freshness = { ok: false, detail: '没有数据日期' };
  }

  results.service = service
    ? { ok: true }
    : { ok: false, detail: '数据服务没有响应' };

  results.client = clientEnabled
    ? { ok: true }
    : { ok: false, detail: '交易客户端停用中（等待你授权）' };

  return { results, tdxPath };
}
