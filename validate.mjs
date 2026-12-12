import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PLUGIN = 'C:/Users/zhuzhiqiang/.dsh/profiles/desktop/node_modules/@suifei/dsh-ai-team/lib/domain/catalog.js';
const { parseTalent, parseTeam } = await import(pathToFileURL(PLUGIN).href);

let n = 0;
for (const id of readdirSync('data/talents')) {
  const src = readFileSync('data/talents/' + id + '/talent.yml', 'utf8');
  const t = parseTalent(src, id);
  n += 1;
  const model = t.model ? `${t.model.provider}/${t.model.model}@${t.model.reasoningEffort || '-'}` : 'default';
  console.log('talent ok', id.padEnd(16), t.name, t.duty.padEnd(8), model);
}
console.log('talents', n);

const team = parseTeam(readFileSync('data/teams/quant/team.yml', 'utf8'), 'quant');
console.log('team ok', team.name, '| members=' + team.members.length, '| lead=' + team.lead);
console.log('procedures', JSON.stringify(team.procedures));
const missing = team.members.filter((m) => m.duty).map((m) => m.id + '=' + m.duty);
console.log('member duty overrides', missing.length ? missing.join(',') : 'none');
