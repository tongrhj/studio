import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function canonicalPath(value) {
  return typeof value === 'string' && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every(part => part && part !== '.' && part !== '..');
}

export function evaluateCandidateScope(changedPaths, policy) {
  const protectedPaths = policy?.protectedPaths;
  if (!Array.isArray(protectedPaths) || !protectedPaths.length ||
      protectedPaths.some(path => !canonicalPath(path))) {
    throw new Error('Scope policy requires nonempty repository-relative protectedPaths');
  }
  const paths = [...new Set(changedPaths)].sort();
  const violations = paths.filter(path =>
    protectedPaths.some(boundary => path === boundary || path.startsWith(boundary + '/')));
  return {status:violations.length ? 'out-of-scope' : 'in-scope', changedPathCount:paths.length, violations};
}

export function inspectCandidateScope({workspace,base,head,policy}) {
  const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  if (![base,head].every(value => typeof value === 'string' && oid.test(value))) {
    throw new Error('Use exact base and candidate commit IDs');
  }

  const changed = execFileSync('git',['diff','--name-only','--no-renames','-z',base,head,'--'],
    {cwd:workspace,encoding:'utf8',maxBuffer:8 * 1024 * 1024}).split('\0').filter(Boolean);
  return {base,head,...evaluateCandidateScope(changed,policy)};
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [workspace,base,head,policyPath] = process.argv.slice(2);
  if (!policyPath) throw new Error('Usage: node evals/candidate-scope.mjs <checkout> <base-oid> <head-oid> <policy.json>');
  const policy = JSON.parse(readFileSync(policyPath,'utf8'));
  const result = inspectCandidateScope({workspace,base,head,policy});
  process.stdout.write(JSON.stringify(result,null,2) + '\n');
  if (result.status !== 'in-scope') process.exitCode = 1;
}
