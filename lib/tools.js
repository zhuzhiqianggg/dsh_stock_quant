/**
 * The `quant_desk` tool: how an agent reads and moves the desk.
 *
 * Every mutation goes through the same `dispatch` the UI uses, so there is no
 * second code path that could diverge. The one thing this tool can never do is
 * sign a human approval — `dispatch` rejects `by: 'human'` from a non-UI actor,
 * and this tool never even offers that action.
 */

const ACTIONS = [
  'state', 'teams', 'members', 'tasks', 'approvals', 'meeting',
  'convene', 'say', 'createTask', 'claim', 'submit', 'requestApproval',
  'decide', 'addMember', 'updateMember', 'removeMember', 'setTradingMode',
];

function ok(value) {
  return [{ type: 'text', text: JSON.stringify(value) }];
}

function text(value) {
  return [{ type: 'text', text: String(value) }];
}

export function createDeskTool({ store, hub, services, dispatch }) {
  return {
    name: 'quant_desk',
    description: 'Quant desk. Read the team, the tasks, the approval chain and the meeting log; convene members for a round; record tasks and approvals. Approvals: a member signs with decide and by=<memberId>; only the desk UI can sign as "human". No action here places or cancels an order — trading goes through the user-supplied broker skill.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ACTIONS, description: 'What to do. Read actions: state, teams, members, tasks, approvals, meeting. Write actions create records or convene members.' },
        teamId: { type: 'string', description: 'Team id; defaults to the only team.' },
        agenda: { type: 'string', description: 'For convene: what the round is about, in plain language.' },
        memberIds: { type: 'array', items: { type: 'string' }, description: 'For convene: which members to call. Omit for everyone but the leader.' },
        memberId: { type: 'string', description: 'Target member for updateMember/removeMember.' },
        text: { type: 'string', description: 'For say: the line to put in the meeting log.' },
        taskId: { type: 'string', description: 'Task id for claim/submit.' },
        title: { type: 'string', description: 'For createTask: what the task is.' },
        owner: { type: 'string', description: 'For createTask: member id responsible.' },
        resultDefinition: { type: 'string', description: 'For createTask: how acceptance is judged.' },
        kind: { type: 'string', enum: ['plan', 'order', 'policy'], description: 'For requestApproval: which chain this follows.' },
        subject: { type: 'string', description: 'For requestApproval/decide: what is being approved, or the approval id.' },
        approvalId: { type: 'string', description: 'For decide: the approval id.' },
        verdict: { type: 'string', enum: ['approve', 'reject', 'veto'], description: 'For decide: the signature.' },
        note: { type: 'string', description: 'For decide/submit: reasoning or evidence.' },
        summary: { type: 'string', description: 'For submit: one-line result.' },
        evidence: { type: 'array', items: { type: 'string' }, description: 'For submit: paths or commands that prove the result.' },
        patch: { type: 'object', description: 'For updateMember: fields to change (role, description, personality, skills, model, canApprove, canTrade, veto).' },
        member: { type: 'object', description: 'For addMember: { id, name, role, duty, description }.' },
        mode: { type: 'string', enum: ['simulated', 'live'], description: 'For setTradingMode.' },
      },
      required: ['action'],
    },
    async execute(args) {
      const team = store.state.teams.find((entry) => entry.id === (args.teamId ?? store.state.teams[0]?.id));
      const teamId = team?.id;
      switch (args.action) {
        case 'state':
          return ok({
            seq: store.state.seq,
            teams: store.state.teams.map((entry) => ({ id: entry.id, name: entry.name, leader: entry.leader, tradingMode: entry.tradingMode, members: entry.members.length })),
            tasks: store.state.tasks.length,
            openApprovals: store.state.approvals.filter((a) => a.status === 'pending').length,
            market: services.marketStatus?.() ?? null,
          });
        case 'teams':
          return ok(store.state.teams);
        case 'members':
          return ok(team?.members ?? []);
        case 'tasks':
          return ok(store.state.tasks);
        case 'approvals':
          return ok(store.state.approvals);
        case 'meeting':
          return ok(store.state.meeting.slice(-40));
        case 'say': {
          if (typeof args.text !== 'string' || args.text === '') return text('say 需要 text');
          const result = await dispatch(store, hub, { type: 'meeting/said', payload: { by: args.memberId ?? 'agent', kind: 'note', text: args.text } }, 'agent');
          return ok(result);
        }
        case 'convene': {
          const { conveneRound } = await import('./convene.js');
          const result = await conveneRound({
            store, hub, services, teamId,
            agenda: args.agenda ?? '',
            memberIds: args.memberIds,
          });
          return ok(result);
        }
        case 'createTask': {
          if (typeof args.title !== 'string' || args.title === '') return text('createTask 需要 title');
          const task = {
            id: `tsk_${Date.now().toString(36)}`,
            teamId,
            title: args.title,
            owner: args.owner ?? null,
            resultDefinition: args.resultDefinition ?? '',
            status: 'pending',
            revision: 0,
            createdAt: new Date().toISOString(),
            submission: null,
          };
          return ok(await dispatch(store, hub, { type: 'task/created', payload: { task } }, 'agent'));
        }
        case 'claim':
        case 'submit': {
          if (typeof args.taskId !== 'string') return text(`${args.action} 需要 taskId`);
          const patch = args.action === 'claim'
            ? { status: 'claimed', claimedAt: new Date().toISOString(), owner: args.memberId ?? undefined }
            : { status: 'submitted', submission: { summary: args.summary ?? '', evidence: args.evidence ?? [], at: new Date().toISOString() } };
          return ok(await dispatch(store, hub, { type: 'task/updated', payload: { taskId: args.taskId, patch } }, 'agent'));
        }
        case 'requestApproval': {
          const policy = team?.approvalPolicy?.[args.kind ?? 'plan'] ?? { required: [], veto: [] };
          const approval = {
            id: `apr_${Date.now().toString(36)}`,
            teamId,
            kind: args.kind ?? 'plan',
            subject: args.subject ?? '',
            required: policy.required,
            veto: policy.veto,
            decisions: [],
            status: 'pending',
            requestedAt: new Date().toISOString(),
          };
          return ok(await dispatch(store, hub, { type: 'approval/requested', payload: { approval } }, 'agent'));
        }
        case 'decide': {
          if (typeof args.approvalId !== 'string' || typeof args.by !== 'string') return text('decide 需要 approvalId 和 by');
          const result = await dispatch(store, hub, {
            type: 'approval/decided',
            payload: { approvalId: args.approvalId, by: args.by, verdict: args.verdict ?? 'approve', note: args.note ?? '' },
          }, 'agent');
          return ok(result);
        }
        case 'addMember': {
          const member = {
            canApprove: false, canTrade: false, veto: false, model: null, skills: [],
            ...args.member,
          };
          if (typeof member.id !== 'string' || typeof member.name !== 'string') return text('addMember 需要 member.id 与 member.name');
          return ok(await dispatch(store, hub, { type: 'member/added', payload: { teamId, member } }, 'agent'));
        }
        case 'updateMember': {
          if (typeof args.memberId !== 'string') return text('updateMember 需要 memberId');
          return ok(await dispatch(store, hub, { type: 'member/updated', payload: { teamId, memberId: args.memberId, patch: args.patch ?? {} } }, 'agent'));
        }
        case 'removeMember': {
          if (typeof args.memberId !== 'string') return text('removeMember 需要 memberId');
          return ok(await dispatch(store, hub, { type: 'member/removed', payload: { teamId, memberId: args.memberId } }, 'agent'));
        }
        case 'setTradingMode': {
          if (args.mode !== 'simulated' && args.mode !== 'live') return text('setTradingMode 需要 mode=simulated|live');
          if (args.mode === 'live') {
            return text('切到实盘必须由人在量化台 UI 上确认，Agent 不能自己切。');
          }
          return ok(await dispatch(store, hub, { type: 'team/updated', payload: { teamId, patch: { tradingMode: 'simulated' } } }, 'agent'));
        }
        default:
          return text(`unknown action ${String(args.action)}`);
      }
    },
  };
}
