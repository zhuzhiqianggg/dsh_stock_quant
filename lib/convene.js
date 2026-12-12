/**
 * The Leader: turns "convene the desk" into real member turns.
 *
 * One call convenes the people a round needs, in order, each with the identity
 * block built from their member record. Their replies land in the meeting log as
 * `said` events, so the UI shows the same conversation the Leader reasoned over.
 *
 * Nothing here can trade. A round produces text and, at most, a proposed plan
 * that still has to walk the approval chain.
 */
import { convene, grabText, resolveProvider } from './runtime.js';
import { beginRun } from './runs.js';
import { readSessionReply } from './session-reply.js';
import { chainView } from './roster.js';
import { lastDeliverable } from './day.js';

/** The identity block a member receives before its task. Kept short on purpose. */
export function identityBlock(member, team) {
  const lines = [
    `你是「${member.name}」（${member.role}），在「${team.name}」里担任${member.duty === 'lead' ? '主理人' : member.duty === 'qa' ? '验收与风控' : '执行'}。`,
    `职责：${member.description}`,
  ];
  if (member.personality) lines.push(`工作方式：${member.personality}`);
  if (Array.isArray(member.skills) && member.skills.length > 0) lines.push(`可用技能：${member.skills.join('、')}`);
  const policy = team.approvalPolicy ?? {};
  if (member.canApprove) lines.push('你有审批权：给出 approve / reject / veto，并写明依据与条款。');
  if (member.veto) lines.push('你持一票否决权。否决必须写明理由。');
  if (member.canTrade) lines.push('你可以提出委托，但不能自己放行；下单必须走审批链。');
  lines.push('当前交易模式：' + (team.tradingMode === 'live' ? '实盘' : '模拟盘'));
  return lines.join('\n');
}

/**
 * Who works this round.
 *
 * When a stage is given, ONLY its owning members run — that is the whole point of
 * a chain: the macro stage is the macro analyst's job, not an all-hands meeting.
 * Measured failure 2026-12-12: a stage with no explicit member list fell back to
 * "everyone except the leader", so a single stage turn ran all thirteen members
 * and took 142 seconds to produce thirteen versions of the same brief.
 *
 * The gates (risk, data) are consulted at decision time, not run in every stage.
 */
function pickMembers(team, ids, stageId) {
  let wanted;
  if (Array.isArray(ids) && ids.length > 0) {
    wanted = ids;
  } else if (typeof stageId === 'string' && stageId !== '') {
    wanted = team.members.filter((member) => member.stage === stageId).map((member) => member.id);
  } else {
    // No stage and no list: a deliberate all-hands conversation.
    wanted = team.members.filter((member) => member.duty === 'lead').map((member) => member.id);
  }
  return wanted
    .map((id) => team.members.find((member) => member.id === id))
    .filter((member) => member !== undefined);
}

/**
 * Convene a round. `services` carries the host bits; `store`/`hub` record what
 * happened. Returns one entry per member with the reply text or the failure.
 */
/**
 * A stage's working brief: the stage purpose, the deliverable it owes, and the
 * previous stage's output it must build on. A member that starts without this is
 * guessing, which is how a research chain turns into a chat room.
 */
export function stageBrief(chain, stageId, previousDeliverable) {
  const stage = chain.find((entry) => entry.id === stageId);
  if (stage === undefined) return null;
  const lines = [
    `环节：${stage.name}（第 ${stage.index} 步 / 共 ${chain.length} 步）`,
    `这一步要干什么：${stage.purpose}`,
    `必须交出：${stage.deliverable}`,
  ];
  if (stage.feeds === null) {
    lines.push('上游：这是链路起点，没有上游交付物。');
  } else if (previousDeliverable === null || previousDeliverable === undefined) {
    lines.push(`上游（${stage.feeds}）：尚未交付。没有上游结论就不要开始，直接说明在等待什么。`);
  } else {
    lines.push(`上游（${previousDeliverable.stageId}）交付物：`);
    lines.push(String(previousDeliverable.deliverable).slice(0, 2000));
  }
  return lines.join('\n');
}

export async function conveneRound({ store, hub, services, teamId, agenda, memberIds, timeoutMs, stageId }) {
  const team = store.state.teams.find((entry) => entry.id === teamId);
  if (team === undefined) return { ok: false, code: 'E_NO_TEAM', message: `no team ${teamId}` };

  const parent = services.parent;
  const provider = resolveProvider(services.subagents);
  const members = pickMembers(team, memberIds, stageId);
  if (members.length === 0) {
    return {
      ok: false,
      code: 'E_NO_MEMBERS',
      message: stageId ? `「${stageId}」这一环没有配置负责成员` : '这个议题没有可派的成员',
    };
  }
  if (parent === null || parent === undefined) {
    return { ok: false, code: 'E_NO_PARENT', message: '宿主没有活着的父 Agent，无法召集成员' };
  }
  const results = [];

  for (const member of members) {
    await store.mutate('meeting/said', {
      by: team.leader ?? 'system',
      kind: 'dispatch',
      text: `@${member.name} 接到任务：${agenda.slice(0, 240)}`,
    }, team.leader ?? 'system');
    if (typeof hub?.broadcast === 'function') hub.broadcast({ seq: store.state.seq, type: 'meeting/said' });

    const brief = stageId !== undefined && stageId !== null
      ? stageBrief(chainView(), stageId, lastDeliverable(store.state.day))
      : null;
    const prompt = [
      identityBlock(member, team),
      '',
      brief === null ? '' : brief,
      brief === null ? '' : '',
      `本轮议题：${agenda}`,
      '',
      '要求：用中文回答，直接给结论。不要写代码，不要调用交易接口。',
      brief === null ? '如果这件事不该由你处理，就说明应该交给谁并给出理由。' : '只交出这一步的交付物，不要替后面的环节做决定。',
    ].join('\n');

    // First member of a stage opens it; the chain shows the stage live.
    if (stageId && store.state.day?.stages?.[stageId]?.status !== 'running') {
      await store.mutate('stage/started', { stageId }, team.leader ?? 'system');
    }

    // Open a run before the turn: the graph shows this node live.
    const opened = beginRun(store.state, {
      memberId: member.id,
      stage: member.stage ?? null,
      title: agenda.slice(0, 120),
    });
    await store.mutate('run/begun', { run: opened.run }, team.leader ?? 'system');

    const run = await convene({
      subagents: services.subagents,
      sessions: services.sessions,
      parent,
      provider,
      cwd: services.cwd,
      // A fresh signal per member turn: the host's idle state must not cancel it.
      signal: new AbortController().signal,
      label: `${team.id}:${member.name}`,
      prompt,
      agentOptions: member.model ?? undefined,
      timeoutMs: timeoutMs ?? services.timeoutMs ?? 180_000,
    });

    if (run.ok === false) {
      await store.mutate('run/ended', { runId: opened.run.id, error: `${run.code}: ${run.message}` }, member.id);
      const text = `（未能开工：${run.code} ${run.message}）`;
      await store.mutate('meeting/said', { by: member.id, kind: 'error', text }, member.id);
      results.push({ memberId: member.id, ok: false, code: run.code, message: run.message, text });
      continue;
    }

    // The turn is marked `aborted(parent)` after the model has already answered,
    // so `run.text` is empty even on a good reply. Read it back from the host
    // session, which still holds the transcript.
    let reply = typeof run.text === 'string' ? run.text : '';
    let recoveredFrom = 'activation';
    if (reply === '') {
      const fromSession = readSessionReply(services.sessions, run.childId);
      if (fromSession !== null && fromSession !== '') {
        reply = fromSession;
        recoveredFrom = 'session';
      }
    }
    if (reply === '') {
      const grabbed = grabText(run.childId);
      if (grabbed !== null && grabbed !== '') {
        reply = grabbed;
        recoveredFrom = 'activation-handle';
      }
    }
    if (reply === '') reply = `（${member.name} 跑完了但没留下文本，会话 ${run.childId ?? '未知'}）`;
    await store.mutate('meeting/said', { by: member.id, kind: 'reply', text: reply }, member.id);
    await store.mutate('run/ended', { runId: opened.run.id, output: reply }, member.id);
    // Remember the session so the member shows as live next time and a
    // follow-up can reach it through sendMessage instead of starting over.
    if (typeof run.childId === 'string' && run.childId !== '') {
      await store.mutate('member/updated', { teamId, memberId: member.id, patch: { sessionId: run.childId, lastTurnAt: new Date().toISOString() } }, member.id);
    }
    run.dispose();
    results.push({
      memberId: member.id, ok: true, text: reply, childId: run.childId,
      recoveredFrom,
      shape: run.shape ?? null, resultShape: run.resultShape ?? null,
    });
  }

  // Close the stage with what the members actually produced.
  if (stageId) {
    const produced = results.filter((entry) => entry.ok).map((entry) => `${entry.memberId}: ${entry.text}`).join('\n\n');
    const failed = results.find((entry) => entry.ok === false);
    if (produced !== '') {
      await store.mutate('stage/ended', { stageId, deliverable: produced.slice(0, 8000) }, team.leader ?? 'system');
    } else if (failed !== undefined) {
      await store.mutate('stage/ended', { stageId, error: `${failed.code}: ${failed.message}` }, team.leader ?? 'system');
    }
  }

  return { ok: true, teamId, agenda, stageId: stageId ?? null, results };
}

/**
 * Ask one member a follow-up in their existing session. Waking a member is the
 * `subagents.sendMessage` path only; the plugin never resumes on its own.
 */
export async function askMember({ store, services, memberId, text }) {
  const team = store.state.teams[0];
  const member = team?.members.find((entry) => entry.id === memberId);
  if (member === undefined) return { ok: false, code: 'E_NO_MEMBER' };
  const sessionId = member.sessionId;
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, code: 'E_NO_SESSION', message: '该成员还没有会话，先用 convene 让它开工一次' };
  }
  const { followUp } = await import('./runtime.js');
  const result = await followUp({ subagents: services.subagents, parent: services.parent, sessionId, text });
  if (result.ok) await store.mutate('meeting/said', { by: 'you', kind: 'ask', text, }, 'ui');
  return result;
}
