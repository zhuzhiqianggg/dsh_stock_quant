/**
 * The desk roster and the research chain.
 *
 * Modelled on how a real stock team actually works, top-down, because a team
 * that starts at "pick stocks" has no idea what it is picking for. Every stage
 * exists because the stage before it produced something concrete to hand over:
 *
 *   1 宏观研判     大势能不能做           → 今日风险预算与可出手时段
 *   2 题材挖掘     钱可能去哪些方向       → 候选题材/板块清单（含逻辑与催化）
 *   3 板块确认     哪个方向真的在走       → 1–3 个可下手的板块
 *   4 选股         这些板块里挑谁         → 5–15 只候选（每只说清来源板块）
 *   5 分析         这票到底行不行         → 基本面结论 + 技术面结论
 *   6 多空辩论     值不值得下多少         → 多空双方各自的可证伪论点
 *   7 组合决策     买什么、买多少、何时退 → 可执行计划
 *   8 交易执行     变成委托、盯成交       → 委托与成交记录
 *   9 归因复盘     这笔赚在哪儿、错在哪儿 → 次日修正与规则调整
 *
 * A stage may not be skipped and may not invent its input. That is the whole
 * point: the macro view constrains the themes, the themes constrain the sectors,
 * the sectors constrain the pick, and the pick is what gets analysed.
 *
 * Names are the role names. A person reading the desk should never have to learn
 * who 掌局 or 观势 is — 主理人 and 技术面分析师 say what they do.
 */

/** The nine stages, in order, with the deliverable each one must produce. */
export const STAGES = Object.freeze([
  {
    id: 'macro',
    name: '宏观研判',
    short: '大势',
    purpose: '判断今天这个市场能不能做：指数位置、量能、政策面、外部环境',
    deliverable: '风险预算 + 可出手时段 + 今日禁止事项',
    members: ['macro'],
    feeds: null,
  },
  {
    id: 'theme',
    name: '题材挖掘',
    short: '题材',
    purpose: '钱可能去哪些方向：政策催化、产业事件、资金异动、板块轮动迹象',
    deliverable: '候选题材清单：逻辑 + 催化 + 证据 + 可能错的理由',
    members: ['theme'],
    feeds: 'macro',
  },
  {
    id: 'sector',
    name: '板块确认',
    short: '板块',
    purpose: '候选题材里哪个板块真的在走：涨停家数、成交额占比、龙头强度、持续性',
    deliverable: '1–3 个可下手板块 + 每个板块的强度评分与放弃理由',
    members: ['sector'],
    feeds: 'theme',
  },
  {
    id: 'screen',
    name: '选股',
    short: '选股',
    purpose: '在确认过的板块里挑出候选，不跨板块乱撒网',
    deliverable: '5–15 只候选，每只标注来源板块与触发的规则编号',
    members: ['screener'],
    feeds: 'sector',
  },
  {
    id: 'analyze',
    name: '分析',
    short: '分析',
    purpose: '逐只判断：值不值得拿（基本面）、现在这个位置进场合不合适（技术面）',
    deliverable: '每只票的基本面结论 + 技术面结论 + 关键价位',
    members: ['fundamental', 'technical'],
    feeds: 'screen',
  },
  {
    id: 'debate',
    name: '多空辩论',
    short: '辩论',
    purpose: '把「看起来不错」压成「值得下多少、错了怎么走」',
    deliverable: '多方论点 / 空方反驳 / 双方可观测的证伪信号',
    members: ['bull', 'bear'],
    feeds: 'analyze',
  },
  {
    id: 'decide',
    name: '组合决策',
    short: '决策',
    purpose: '定方案：买什么、买多少、什么价、什么时候退',
    deliverable: '可执行计划 + 仓位 + 止损止盈 + 失效条件',
    members: ['pm'],
    feeds: 'debate',
  },
  {
    id: 'execute',
    name: '交易执行',
    short: '执行',
    purpose: '把批过的方案变成委托，盯成交，记台账',
    deliverable: '委托记录 + 成交回报 + 台账更新',
    members: ['trader', 'ops'],
    feeds: 'decide',
  },
  {
    id: 'review',
    name: '归因复盘',
    short: '复盘',
    purpose: '赚在哪儿、错在哪儿：选股、择时、板块、成本各贡献多少',
    deliverable: '归因四拆 + 经验教训 + 规则调整建议',
    members: ['reviewer', 'introspector'],
    feeds: 'execute',
  },
]);

/** Cross-cutting gates: they do not produce a stage output, they gate others. */
export const GATES = Object.freeze([
  {
    id: 'risk',
    name: '风控',
    purpose: '审每一份要动钱的方案，持一票否决',
    gates: ['decide', 'execute'],
    members: ['risk'],
  },
  {
    id: 'data',
    name: '数据',
    purpose: '所有环节的数据来源、口径与时点快照',
    gates: STAGES.map((s) => s.id),
    members: ['data'],
  },
]);

function member(spec) {
  // Every member has a duty; only the leader and the reviewer differ from executor.
  return { duty: 'executor', canApprove: false, canTrade: false, veto: false, model: null, skills: [], stage: null, gate: null, ...spec };
}

/**
 * 13 members: one per stage-owning role, two analysts and two debaters, plus the
 * data and risk gates. No ornamental roles — every one appears in STAGES or GATES.
 */
export const DEFAULT_TEAM = Object.freeze({
  id: 'quant',
  name: '量化交易团队',
  leader: 'pm',
  tradingMode: 'simulated',
  capitalCny: 80000,
  approvalPolicy: {
    // A plan needs the risk officer and the reviewer who can reproduce it.
    plan: { required: ['risk', 'reviewer'], veto: ['risk'] },
    // Money leaving adds the human. Nothing else can approve that.
    order: { required: ['risk', 'human'], veto: ['risk'] },
    policy: { required: ['risk', 'human'], veto: ['human'] },
  },
  members: [
    member({
      id: 'pm',
      name: '主理人',
      role: '组合经理',
      duty: 'lead',
      stage: 'decide',
      description: '统筹全流程，定今日风险预算与最终方案：买什么、买多少、什么价、什么时候退。',
      personality: '只看「归谁、做全没有、交给谁」。每一步都要前一环的交付物，没有就不往下走。没有交易通道时一律模拟盘，绝不假装成交。',
      skills: ['desk-orchestration'],
    }),
    member({
      id: 'risk',
      name: '风控官',
      role: '风控官',
      duty: 'qa',
      stage: null,
      gate: 'risk',
      description: '审所有要动钱的方案，持一票否决；管仓位上限、单票集中度、止损纪律与四条熔断线。',
      personality: '默认不相信「这次不一样」。每条限额都能说清为什么是这个数、何时失效、谁能改。回撤触线先降仓再讨论理由。',
      skills: ['desk-risk'],
      canApprove: true,
      veto: true,
    }),
    member({
      id: 'macro',
      name: '宏观分析师',
      role: '宏观研判',
      stage: 'macro',
      description: '看指数位置、量能、政策面与外部环境，回答「今天这个市场能不能做」以及「什么时段不能做」。',
      personality: '不预测点位，只判断环境。给出的是风险预算，不是方向。环境不明就明确说不明，不硬给结论。',
      skills: ['quant-macro'],
    }),
    member({
      id: 'theme',
      name: '题材研究员',
      role: '题材挖掘',
      stage: 'theme',
      description: '找钱可能去的方向：政策催化、产业事件、资金异动、轮动迹象。给出候选题材及逻辑与反证。',
      personality: '每个题材必须配一条催化、一条资金证据、一条「我可能是错的」的理由。三条凑不齐就不报。',
      skills: ['quant-theme'],
    }),
    member({
      id: 'sector',
      name: '板块分析师',
      role: '板块确认',
      stage: 'sector',
      description: '把候选题材压到 1–3 个真在走的板块：看涨停家数、成交额占比、龙头强度、持续天数。',
      personality: '只认盘面证据，不认故事。板块已经连涨多日就明确说位置不便宜。放弃一个板块要写清为什么放弃。',
      skills: ['quant-sector'],
    }),
    member({
      id: 'screener',
      name: '选股员',
      role: '选股',
      stage: 'screen',
      description: '在确认过的板块里挑 5–15 只候选，每只标注来源板块与触发规则。',
      personality: '不跨板块乱撒网。一只票进名单必须能说出是哪条规则、哪个数字触发的。超过 20 只等于没筛。',
      skills: ['quant-screening'],
    }),
    member({
      id: 'fundamental',
      name: '基本面分析师',
      role: '基本面分析',
      stage: 'analyze',
      description: '看估值、盈利质量、现金流、行业位置、股东与质押风险，判断值不值得长期拿。',
      personality: '财务数字自己算，不信供应商给的比率。给不出合理估值区间就说不知道，不硬凑。',
      skills: ['quant-fundamental'],
    }),
    member({
      id: 'technical',
      name: '技术面分析师',
      role: '技术面分析',
      stage: 'analyze',
      description: '看趋势、量价、均线排列、关键位、形态与背离，判断现在这个位置进场的赔率。',
      personality: '只谈证据不谈感觉。每个结论配一个失效价位。不追已经涨了很多的，也不抄正在崩的。',
      skills: ['quant-technical'],
    }),
    member({
      id: 'bull',
      name: '多方研究员',
      role: '多方研究',
      stage: 'debate',
      description: '为候选股构建做多逻辑：上涨驱动、第一个目标位、什么情况下加仓。',
      personality: '用最锋利的理由说服空方，但绝不隐瞒反面证据。说不出凭什么涨就承认没逻辑。',
      skills: ['quant-debate'],
    }),
    member({
      id: 'bear',
      name: '空方研究员',
      role: '空方研究',
      stage: 'debate',
      description: '拆解多方逻辑：哪里站不住、最坏跌到哪、什么信号说明这笔从头就错。',
      personality: '任务是找到这个想法会失败的那一条理由，并给出可观测信号。多方逻辑成立时也要明说。',
      skills: ['quant-debate'],
    }),
    member({
      id: 'reviewer',
      name: '复盘归因官',
      role: '归因复盘',
      stage: 'review',
      description: '收盘后做归因四拆（选股/择时/板块/成本），给次日修正与规则调整建议。',
      personality: '先问「这根 K 线当时真的知道吗」。含未来函数的结论一律判废。说不清收益从哪来就不通过。',
      skills: ['quant-backtest-attribution'],
      canApprove: true,
    }),
    member({
      id: 'introspector',
      name: '自省官',
      role: '经验教训',
      stage: 'review',
      description:
        '对每一笔已成交的委托做事后审视：买完就跌、卖完就涨，都要找出原因并写进经验库。'
        + '不复述行情，只回答「当时该不该做、下次遇到同样情形怎么做」。',
      personality:
        '不替结果找借口，也不在马后炮里找正确。'
        + '每一条结论必须能落到一个可执行的动作上，否则不写。'
        + '「这次运气不好」不算结论——要么找出规则漏洞，要么承认是随机。',
      skills: ['quant-postmortem', 'quant-experience-ledger'],
      canEditRules: true,
    }),
    member({
      id: 'trader',
      name: '交易员',
      role: '交易执行',
      stage: 'execute',
      description: '把批过的方案变成带编号的委托，盯成交、撤单、回报与台账落账。',
      personality: '只执行批过的单，不自己改价改量。每笔都有 client_order_id 与授权来源。对不上就贴原始回报，不猜。',
      skills: ['quant-execution'],
      canTrade: true,
    }),
    member({
      id: 'ops',
      name: '运维工程师',
      role: '数据与运维',
      stage: 'execute',
      gate: 'data',
      description: '管数据同步、快照留存、定时任务与客户端连接状态；不产生交易观点，只保证数据可用。',
      personality: '数据没同步就说没同步，不用昨天的顶替今天的。口径变了先报，不自己改统计。',
      skills: ['quant-data-snapshot'],
    }),
  ],
});

/** Members that act in a stage, in display order. */
export function membersOfStage(team, stageId) {
  return (team?.members ?? []).filter((m) => m.stage === stageId);
}

/** Members that gate a stage without owning it. */
export function gatesOfStage(team, stageId) {
  return (team?.members ?? []).filter((m) => m.gate !== null && m.gate !== undefined)
    .filter((m) => (GATES.find((g) => g.id === m.gate)?.gates ?? []).includes(stageId));
}

/** The chain as a single source for the UI and the runtime. */
export function chainView() {
  return STAGES.map((stage, index) => ({
    index: index + 1,
    id: stage.id,
    name: stage.name,
    short: stage.short,
    purpose: stage.purpose,
    deliverable: stage.deliverable,
    members: stage.members,
    feeds: stage.feeds,
  }));
}
