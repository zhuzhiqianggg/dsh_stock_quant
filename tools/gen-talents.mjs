/**
 * Generate the talent catalog from the roster.
 *
 * The catalog and the roster must never drift: the roster is what the desk runs,
 * the catalog is what AI Team can hire. Generating one from the other removes the
 * chance of a member whose talent.yml still carries a retired 花名.
 *
 * Run: node gen-talents.mjs
 */
import { mkdirSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_TEAM } from '../lib/roster.js';

const ROOT = join(import.meta.dirname, 'data', 'talents');

/** role member id → the talent directory id that carries it. */
const DIR = {
  pm: 'quant-pm',
  risk: 'quant-risk',
  macro: 'quant-macro',
  theme: 'quant-theme',
  sector: 'quant-sector',
  screener: 'quant-screener',
  fundamental: 'quant-fundamental',
  technical: 'quant-technical',
  bull: 'quant-bull',
  bear: 'quant-bear',
  reviewer: 'quant-reviewer',
  trader: 'quant-trader',
  ops: 'quant-ops',
};

function yamlTalent(member, dirId) {
  const model = member.model
    ? `model: { provider: ${member.model.provider}, model: ${member.model.model}${member.model.reasoningEffort ? `, reasoningEffort: ${member.model.reasoningEffort}` : ''} }\n`
    : '';
  return [
    'version: 2.0.0',
    `name: ${member.name}`,
    `role: ${member.role}`,
    `duty: ${member.duty}`,
    'avatar: { gender: neutral, age: youth, race: asian }',
    'category: 量化',
    `tags: [${[member.role, member.stage ?? member.gate ?? '管理'].filter(Boolean).join(', ')}]`,
    model.trimEnd(),
    `description: ${member.description}`,
    `personality: ${member.personality}`,
    `skills: [${(member.skills ?? []).join(', ')}]`,
  ].filter((line) => line !== '').join('\n') + '\n';
}

// Clean out directories that no longer map to a member.
const keep = new Set(Object.values(DIR));
if (existsSync(ROOT)) {
  for (const entry of readdirSync(ROOT)) {
    if (!keep.has(entry)) rmSync(join(ROOT, entry), { recursive: true, force: true });
  }
}

let written = 0;
for (const member of DEFAULT_TEAM.members) {
  const dirId = DIR[member.id];
  if (dirId === undefined) throw new Error(`no talent directory for member ${member.id}`);
  const dir = join(ROOT, dirId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'talent.yml'), yamlTalent(member, dirId), 'utf8');
  written += 1;
}
console.log(`wrote ${written} talents to ${ROOT}`);

// The team file references them.
const teamDir = join(ROOT, '..', 'teams', 'quant');
mkdirSync(teamDir, { recursive: true });
const team = [
  '# 量化交易团队：由 lib/roster.js 生成，不要手改。',
  '# 九个环节 + 两个把关，13 位成员，名字就是角色名。',
  '',
  'name: 量化交易团队',
  'description: 宏观研判 → 题材挖掘 → 板块确认 → 选股 → 分析 → 多空辩论 → 组合决策 → 交易执行 → 归因复盘；风控一票否决，数据贯穿全程。',
  'lead: mem_pm',
  'procedures:',
  '  lead: quant-lead',
  '  qa: quant-qa',
  '  executor: quant-executor',
  'members:',
  ...DEFAULT_TEAM.members.map((m) => `  - { talent: ${DIR[m.id]}, id: mem_${m.id} }`),
];
writeFileSync(join(teamDir, 'team.yml'), team.join('\n') + '\n', 'utf8');
console.log('wrote teams/quant/team.yml');