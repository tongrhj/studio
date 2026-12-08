import { readFile, writeFile } from 'node:fs/promises';

const source = new URL('../model/harness-adapters.json', import.meta.url);
const target = new URL('../evals/harness-adapters.generated.mjs', import.meta.url);
const {progressIntervalSeconds, adapters} = JSON.parse(await readFile(source, 'utf8'));
if (!Number.isInteger(progressIntervalSeconds) || progressIntervalSeconds <= 0)
  throw new Error('Adapters require a positive default progress interval');
for (const [id, adapter] of Object.entries(adapters)) {
  if (!/^[a-z][a-z0-9-]*$/.test(id) ||
      !['codex','claude-code'].includes(adapter.stream) ||
      typeof adapter.nativeGoal !== 'boolean' || !/^[a-z][a-z0-9-]*$/.test(adapter.binary) ||
      'progressIntervalSeconds' in adapter)
    throw new Error('Invalid harness adapter declaration: ' + id);
}
const output = 'export const defaultProgressIntervalSeconds = ' + progressIntervalSeconds + ';\n' +
  'export const harnessAdapters = Object.freeze(Object.fromEntries(Object.entries(' +
  JSON.stringify(adapters, null, 2) + ').map(([id, adapter]) => [id, Object.freeze({...adapter, progressIntervalSeconds: defaultProgressIntervalSeconds})])));\n';
if (process.argv.includes('--check')) {
  if (output !== await readFile(target,'utf8')) throw Error('Harness adapters are stale. Run npm run generate.');
} else await writeFile(target, output);
