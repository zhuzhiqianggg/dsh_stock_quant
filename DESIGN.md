# 量化交易团队工作台 · 设计文档 v1

> 目标：把「一个一人公司式的量化团队」装进 DSH 左侧栏，到点自动选股、自动盯盘、有机会自动下单——方案与下单必须走审批链。
> 本文只定架构与边界，不写实现细节。

---

## 0. 一句话定位

**文渊阁是通用软件开发团队，量化台是只干炒股这件事的专业团队。**
文渊阁有 30+ 个 Host 模块、2000+ 行 domain 逻辑，我们只借它的**骨架**（人才目录 + 成员运行时 + 任务账本 + 审批），其余全部收敛到炒股本身。

---

## 1. 现状与差距

| 能力 | 今天（v0.1.0） | 目标 |
|---|---|---|
| 侧栏入口 + 主面板 | 有一个空壳面板 | 四页签工作台 |
| 团队管理 | 无（只有静态 yml 目录） | 完整 CRUD + 成员属性 + 模型绑定 |
| 成员 Agent 实际运行 | **无**（没有真正跑起来的 Agent） | Leader 调度 + 成员真实执行 |
| 任务 / 审批 | 无 | 任务卡 + 三级审批链 |
| 定时运行 | 无 | 交易日历驱动的调度器 |
| 交易客户端 | 无 | 预留 `broker` 接口，等你给 skill |
| 数据 | 只读引用 quant-data | 继续只读引用，不重复造 |

---

## 2. 总体架构

```
┌──────────────────────────────────────────────────────────────┐
│                      Client (浏览器 / 单文件 client.js)        │
│                                                              │
│  侧栏入口「量化台」 ──►  主面板 main[key=quant]                │
│                         ┌────────────────────────────────┐   │
│                         │ ① 今日  ② 团队  ③ 会议  ④ 交易    │   │
│                         │ ⑤ 复盘                         │   │
│                         └────────────────────────────────┘   │
│  底部状态条 shell.bottom：情绪 · 仓位 · 熔断 · 下一个调度点      │
└────────────────────────────┬─────────────────────────────────┘
                             │ HTTP (轮询) + SSE (变更流)
┌────────────────────────────▼─────────────────────────────────┐
│                      Host (index.js + lib/)                   │
│                                                              │
│  ┌────────────┐  ┌────────────┐  ┌──────────────────────┐   │
│  │  TeamStore │  │ Orchestr.  │  │   ApprovalChain      │   │
│  │ 团队/成员   │  │ Leader 调度 │  │ 方案审批 / 下单审批   │   │
│  │ 属性/模型   │  │ 唤醒成员    │  │ 会签规则 + 一票否决   │   │
│  └────────────┘  └─────┬──────┘  └──────────────────────┘   │
│                        │                                     │
│  ┌─────────────────────▼─────────────────────────────────┐  │
│  │  MemberRuntime（借鉴文渊阁：agents.create + subagents） │  │
│  └─────────────────────┬─────────────────────────────────┘  │
│                        │                                     │
│  ┌────────────┐  ┌─────▼──────┐  ┌────────────┐            │
│  │ Scheduler  │  │   Ledger    │  │  Broker    │            │
│  │ 交易日历    │  │ 只追加事件   │  │ 预留接口    │            │
│  └────────────┘  └────────────┘  └────────────┘            │
└──────────────────────────────────────────────────────────────┘
                             │
                    ┌────────▼─────────┐
                    │  真实子 Agent 们   │
                    │  Leader + 7 成员   │
                    └──────────────────┘
```

---

## 3. 数据模型

### 3.1 团队 `Team`

```yaml
id: quant
name: 量化交易团队
leader: mem_pm            # 必须是成员之一
tradingMode: simulated    # simulated | live
approvalPolicy:           # 见 §5
  plan:  require: [mem_risk]                 # 方案审批：风控必须过
  order: require: [mem_risk, human]          # 下单审批：风控 + 人
members: [mem_pm, mem_risk, ...]
```

### 3.2 成员 `Member`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `mem_xxx` |
| `name` | string | 中文称呼，如「守拙」 |
| `role` | string | 岗位名，如「风控官」 |
| `duty` | enum | `lead` / `qa` / `executor` |
| `description` | string | 一句话职责 |
| `personality` | string | 工作风格，进 system prompt |
| `skills` | string[] | 该成员能用的技能名 |
| `model` | object | `{provider, model, reasoningEffort}` |
| `tools` | string[] | 允许调用的工具白名单（如 `order`、`screening`） |
| `permissions` | object | `{canApprove: bool, canTrade: bool, veto: bool}` |
| `status` | enum | `idle` / `running` / `blocked` / `offline` |
| `sessionId` | string | 绑定的子 Agent 会话 |

### 3.3 任务 `Task`

```yaml
id: tsk_xxx
title: 今日盘前定性
owner: mem_intel
status: pending | claimed | running | submitted | approved | rejected | done
resultDefinition: 输出三个数字 + 一句定性 + 不宜出手时段
evidence: [...]
policyVersion: 0.1.0
snapshotId: close-2026-12-11-2227
```

### 3.4 审批 `Approval`

```yaml
id: apr_xxx
kind: plan | order | policy
subject: 关联的 task / order
required: [mem_risk, human]     # 会签
decisions:
  - { by: mem_risk, at: ..., verdict: approve, note: ... }
  - { by: human,    at: ..., verdict: pending }
status: pending | approved | rejected
veto: null | { by: mem_risk, reason: ..., clause: R-03 }
```

### 3.5 事件流 `LedgerEvent`（只追加）

```json
{ "seq": 42, "at": "2026-12-12T08:30:00+08:00", "type": "task/claimed",
  "memberId": "mem_intel", "payload": {...}, "policyVersion": "0.1.0" }
```

事件类型：`team/created` `member/added` `member/updated` `task/created` `task/claimed` `task/submitted` `task/approved` `task/rejected` `approval/requested` `approval/decided` `approval/vetoed` `order/proposed` `order/approved` `order/rejected` `order/filled` `scheduler/fired` `meeting/message` `broker/status`。

---

## 4. 成员运行时（借鉴文渊阁）

### 4.1 启动链

```
插件 index.js
  └─ ensureHostAgent({ agents, sessions, agentDefaultModel, cwd })
       └─ agents.create({ sessionId, meta:{cwd}, agentOptions })
            → handle.agent   （"宿主 Agent"，成员会话的父会话）
  └─ new MemberRuntime({ subagents, sessions, agents, ... })
       └─ activate(member) → subagents.startActivation({
              provider, label: member.name, signal, delivery: 'caller',
              request: { cwd, agentPreset?, prompt, parent: hostAgent,
                         agentOptions: buildAgentOptions(member) } })
            → { childId }  ← 这就是成员的真实会话
  └─ wake(member, text) → subagents.sendMessage(hostAgent, member.sessionId, content)
```

**关键坑（文渊阁已踩过，我们直接抄结论）**

1. `delivery` 必须是 `'caller'`。用 `'parent'` 会让每个成员回合结束时唤醒宿主模型，宿主就会自己派活，变成第二个 Leader。
2. 插件**不能自己 resume 子会话**。resume 句柄就是写租约，会导致 SubagentManager 的下一次冷恢复失败（`NOT_RESUMABLE`）。
3. `activationSpec` 要同时把字段放顶层和 `request` 下，兼容不同 DSH 版本。
4. 成员会话的 `cwd` 创建后**不可变**，必须是项目工作区，否则成员会在插件目录里干活。

### 4.2 成员人格注入

成员的 system prompt = 岗位规程（`teams/quant/skills/quant-*.md`）+ 该成员的 `personality` + `description`。
在 `startActivation` 的 `request.prompt` 里给第一段任务，人格通过 `agentPreset` 或 prompt 头部注入（待 probe-agents 确认哪条路可行）。

### 4.3 状态与产出

- **状态**：`sessions.get(sessionId)` 查会话是否 live + 最近事件是否 running。
- **产出**：读 session 的事件流最后一条 assistant 消息，落到 ledger 的 `task/submitted`。
- **可视化**：Client 轮询 `/quant/api/state`（或 SSE），把每个成员的 `status` + 最近一条动作显示成"谁在干什么"。

---

## 5. 审批链

### 5.1 三类审批

| 类型 | 触发 | 会签（全部通过才放行） | 一票否决 |
|---|---|---|---|
| **方案审批** `plan` | 组合经理提交交易计划 | 风控官 + 回测官 | 风控官 |
| **下单审批** `order` | 执行员准备下单 | 风控官 + **人类** | 风控官 |
| **政策变更** `policy` | 改 `risk-policy.yaml` | 风控官 + **人类** | 人类 |

### 5.2 规则

1. **会签制**：`required` 里每个都必须 `approve`，任一 `reject` 即整体拒绝。
2. **一票否决**：风控官的 `veto` 无视其他票，直接拒绝，必须写明条款 id。
3. **人类闸门**：`order` 和 `policy` 必须有人类的一票。人在 UI 上点「批准」，事件写进 ledger。
4. **Agent 不能代签人**：人类票只能由 UI 的真人点击产生，任何 Agent 调接口都被拒绝（返回 `E_HUMAN_ONLY`）。
5. **超时不等于通过**：审批挂起超过 N 分钟 → 该笔作废，不自动放行。
6. **模拟盘例外**：`tradingMode: simulated` 时，`order` 可以只走风控官（人要能看到，但不阻塞）。

### 5.3 状态机

```
proposed ──► pending ──┬──► approved ──► executing ──► filled
                       ├──► rejected
                       └──► vetoed
```

---

## 6. 调度器

| 时间 | 动作 | 负责成员 |
|---|---|---|
| 08:30 | 盘前定性（情绪 / 消息面 / 今日可出手时段） | 情报员 |
| 08:45 | 出候选池（选股） | 策略 + 因子 |
| 09:15 | 方案会（定今日总仓位与可下单价位） | 组合经理主持，全员 |
| 09:30–11:30 / 13:00–15:00 | 盯盘，触发条件检查 | 情报员轮询 |
| 14:45 | 尾盘决策（是否开新仓） | 组合经理 |
| 15:30 | 收盘快照 + 复盘 | 因子 + 报告官 |
| 盘后 | 归因 + 次日计划 | 回测官 + 组合经理 |

**实现要点**
- 用 `quant-data` 的交易日历判断今天开不开市。
- 调度器是 Host 侧的一个 tick（每分钟检查一次），触发时向 Leader 发任务。
- 每个调度点都写 `scheduler/fired` 事件，可追溯。
- **默认全自动**，但每个调度点可以在 UI 里单独关掉。

---

## 7. 交易客户端接口（预留）

你说之后会给交易 skill。插件这边只定接口，不实现：

```js
/** 插件内部统一的下单接口，由外部 skill 提供实现 */
interface Broker {
  status(): Promise<{connected, account, mode}>     // mode: simulated | live
  positions(): Promise<Position[]>
  balance(): Promise<{cash, total}>
  place(order): Promise<{orderId, status}>          // 必须已通过审批链
  cancel(orderId): Promise<void>
  orders(): Promise<Order[]>
  fills(since): Promise<Fill[]>
}
```

- 插件启动时探测 broker 是否存在；不存在就 `mode: simulated`，下单只写 ledger 不真发。
- **真单前置条件**：`tradingMode: live` + `order` 审批 `approved` + 当前 `policy_version` 匹配 + 有 `client_order_id`。
- 四条齐全才允许真发，少一条就拒绝并记 `order/rejected`。

---

## 8. UI 设计（五个页签）

### ① 今日 — 一眼看完今天
- 时间轴：盘前 / 盘中 / 收盘三段，每段的调度点是否已执行
- 今日任务卡（谁在做、做到哪一步）
- 待办审批（红点计数）
- 情绪读数、仓位、熔断状态

### ② 团队 — 团队与成员管理
- 团队卡片：Leader 是谁、成员数、交易模式、审批策略
- 成员卡片墙：头像 + 名字 + 岗位 + 职责 + 技能标签 + 模型 + 状态灯
- **编辑面板**：改人格 / 改模型 / 改技能 / 改权限 / 增删成员
- 「+ 添加成员」：从人才市场选 or 现场新建

### ③ 会议 — Agent 协作可视化
- 像群聊：每条消息带头像、名字、时间、回合标记
- Leader 的调度动作单独一种样式（"@守拙 请复核这份计划"）
- 成员发言可以折叠/展开
- 右上角：当前有谁在跑

### ④ 交易 — 方案与审批
- 左：今日方案（候选池 + 计划仓位 + 理由 + 失效条件）
- 右：审批链（谁审过、还差谁、一票否决按钮）
- 下：委托记录（含模拟/真实标记）

### ⑤ 复盘 — 收盘与归因
- 当日复盘报告
- 归因四拆
- 历史曲线

---

## 9. 交付节奏

| 阶段 | 内容 | 验收 |
|---|---|---|
| **M1** | 骨架：团队/成员 CRUD + 状态 API + 五页签空壳 | 能增删改成员，能读到真实状态 |
| **M2** | 成员真的跑起来：Leader 派活 → 成员执行 → 产出回流 | 手动点一次"开工"，能看到成员真实回复 |
| **M3** | 审批链：方案审批 + 下单审批 + 人类闸门 | 提交方案 → 风控审 → 人审 → 状态变化 |
| **M4** | 调度器：交易日历 + 定时触发 | 到点自动起任务，ledger 有 `scheduler/fired` |
| **M5** | 会议视图 + 交易视图接真实数据 | 能看到"正在讨论"的实时流 |
| **M6** | 接你的 trade skill | 模拟盘走通一单 |

---

## 10. 与文渊阁的关系（借什么、不借什么）

**借：**
- 人才目录格式（`talents/<id>/talent.yml` + `skills/`）
- 团队成员引用 + 三份岗位规程（lead / qa / executor）
- `MemberRuntime` 的启动与唤醒套路
- HTTP + SSE 的 Host/Client 通信方式
- 侧栏 `sidebar.panellist` + `main[key]` 注册方式

**不借：**
- 项目（Project）多层结构 → 我们只有一个「量化台」
- 通用任务看板 / QA 复验 / 交付质量评分 → 收敛成「方案审批」
- SkillOpt 自进化 / 人才市场同步 / 头像生成 → 全部砍掉
- 2000 行 domain 逻辑 → 我们只留团队、任务、审批、账本四块

---

## 11. 待确认

1. 调度器「默认全自动」到什么程度？第一版是否允许真的自动下模拟单？
2. `order` 审批在模拟盘阶段是否也要人类点一下？
3. Leader 用哪个模型？和组合经理是同一个 Agent 还是分开？
4. 成员真的跑起来（M2）会消耗不少 token，预算上有没有上限？

---

## 12. 实机契约（2026-12-12 实测，写死下来不再猜）

宿主版本决定了一堆东西长什么样，下面每一条都是在本机跑出来的，不是文档抄的。

### 12.1 服务

| 服务 | 名 | 说明 |
| --- | --- | --- |
| 面板与工具 | `webServer` / `tools` | 必需 |
| 成员运行时 | `subagents` / `sessions` / `agents` / `agentDefaultModel` | 开会必需 |
| 定时 | `schedule` | `ScheduleService` 在构造函数里 `super(ctx, "schedule")` |

**`inject` 里不能写不存在的名字**：写 `scheduler` → `cannot get property "scheduler" without inject`；写 `toJSON` → `pending (waiting for service: toJSON)`。插件起不来，不是降级。

### 12.2 活 Agent

- `agents.current()` **没有**。
- `agents.list()` 返回活着的 Agent 数组，`agents.get(sessionId)` 返回单个。
- **不要把活 Agent 交给 `JSON.stringify`**：序列化会读 `toJSON`，Cordis 代理拒绝。

### 12.3 成员一次回合

```
subagents.startActivation(activationSpec({ provider, label, signal,
  delivery: 'caller', request: { cwd, prompt, parent, agentOptions } }))
  → { childId, name, result, dispose, messageId }   ← 没有会话句柄
  → await result → { output: [{type:'text',text}], stopReason }   ← 文本在这里
```

- `result` 不是字符串，也不是 `content`，是 `output` 块数组。`lib/text.js` 专门处理。
- 成员会话在回合结束瞬间变冷，`sessions.get(childId)` 返回空，`snapshotEvents` 读不到。
- `delivery: 'caller'` 不能改。用 `'parent'` 会让父模型被唤醒、自己派活。
- 插件绝不 `agents.resume` 子会话（写租约，会让下次冷恢复 `NOT_RESUMABLE`）。

### 12.4 审批（两次踩坑）

1. **闸门挡住的正是它该放行的那个**：路由把 actor 硬编码成 `'ui'`，于是 UI 自己也被判为「非人类」，谁都签不了。修法：UI 请求带 `x-quant-desk: ui` 头，`lib/actor.js` 从头判定 actor。
2. **一个人签名就通过**：折账本时去团队策略里重读 `required`，拿不到就退回 `[]`，`[].every()` 为真。修法：用审批自己记录的 `required`；为空则 `E_NO_SIGNERS`。

另外两条：否决必须写理由（`E_VETO_NEEDS_REASON`），`verdict` 只认 `approve / reject / veto`（`E_VERDICT`）。

### 12.5 定时

`schedule.create({ title, prompt, timing, target })`，`timing.kind = 'cron'` 时用
`{ cron: { expression: '30 8 * * 1-5', time_zone: 'Asia/Shanghai' } }`。
落盘在 `~/.dsh/storages/schedule.json`，在 DSH 自带的定时任务界面里能看见、能暂停。

**定时任务只出方案，不下单。** 每个点的 prompt 里都写死了这一条。
