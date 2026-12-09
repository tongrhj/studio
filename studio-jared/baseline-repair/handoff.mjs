import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runWorkflowHost } from '../../evals/workflow-host.mjs';

const sha = /^[a-f0-9]{40}$/;
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const inside = (root, path) => {
  const local = relative(root, path);
  return !local || (!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep));
};

export function prepareBaselineHandoff({input, workspace, output}) {
  const git = (...args) => execFileSync('git', args, {cwd:workspace, encoding:'utf8'}).trim();
  const base = input?.base;
  const candidate = input?.candidate;
  if (!nonempty(input?.check) || !nonempty(input.signature) ||
      ![base, candidate].every(side => sha.test(side?.sha ?? '') &&
        side.result === 'fail' && nonempty(side.receipt)) || base.sha === candidate.sha) {
    throw Error('Provide the same named failure and separate failing base and candidate receipts.');
  }
  const checkout = realpathSync(git('rev-parse','--show-toplevel'));
  if (inside(checkout,resolve(output))) throw Error('Write handoff evidence outside the baseline checkout.');
  mkdirSync(output,{recursive:true,mode:0o700});
  const root = realpathSync(output);
  if (inside(checkout,root)) throw Error('Write handoff evidence outside the baseline checkout.');
  const execution=resolve(root,'execution');
  const stateFile=resolve(execution,'execution.json');
  const state=existsSync(stateFile) ? JSON.parse(readFileSync(stateFile,'utf8')) : null;
  if (state?.definition?.cwd !== checkout &&
      (state || git('rev-parse','HEAD') !== base.sha || git('status','--porcelain')))
    throw Error('Use a clean separate checkout at the reproduced base.');
  const definition = {
    plan:{resilience:{recoverAfterHostLoss:true},steps:[{
      id:'repair-baseline',
      instruction:readFileSync(new URL('./steps/repair.md',import.meta.url),'utf8'),
    }]},
    spec:{
      task:'Investigate and repair the independently reproduced baseline check',
      outcome:'A verified local repair or a precise remaining limitation',
      harness:'codex',
      promptTemplate:'{{instruction}}\n\nHandoff evidence:\n{{context}}',
      evidence:{check:input.check,signature:input.signature,base:{sha:base.sha,receipt:base.receipt},candidate:{sha:candidate.sha,receipt:candidate.receipt}},
    },
  };
  const plan=resolve(root,'plan.json');
  const body=JSON.stringify(definition,null,2)+'\n';
  try { writeFileSync(plan,body,{flag:'wx',mode:0o600}); }
  catch(error) {
    if (error.code !== 'EEXIST' || readFileSync(plan,'utf8') !== body)
      throw Error('This handoff directory already belongs to a different workflow.',{cause:error});
  }
  return [plan,checkout,execution];
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [file,workspace,output,...extra] = process.argv.slice(2);
  if (!file || !workspace || !output || extra.length) throw Error('Usage: handoff.mjs <receipt.json> <baseline-checkout> <handoff-dir>');
  const argv=prepareBaselineHandoff({input:JSON.parse(readFileSync(file,'utf8')),workspace,output});
  console.log('Baseline team execution: '+argv[2]);
  const result=await runWorkflowHost({args:argv,restarts:null,checks:null,delayMs:15_000,
    onEvent:event=>console.log('Baseline team: '+event)});
  process.exitCode=result.exitCode ?? 1;
}
