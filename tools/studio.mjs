import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { planTool } from './resource-plans.mjs';
const argv = process.argv.slice(2);
try {
  if (argv.length === 1 && argv[0] === 'describe') {
    const domain = parse(await readFile(new URL('../model/domain.yaml', import.meta.url), 'utf8'));
    console.log(JSON.stringify(domain.execution_support, null, 2));
  } else if (argv.length === 3 && argv[0] === 'plan') {
    console.log(JSON.stringify(planTool(argv[1], JSON.parse(argv[2])), null, 2));
  } else throw new Error('Usage: studio describe | studio plan <agent-seat|command-capacity|route-report> <request-json>');
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
