import { spawn } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadWorkflowDefinition } from './workflow-definition.mjs';

async function launch(executable, args) {
  const child = spawn(executable,args,{stdio:'inherit'});
  return new Promise((accept,reject) => {
    child.once('error',reject);
    child.once('close',(exitCode,signal) => accept({exitCode,signal}));
  });
}

export async function runWorkflowHost({args,restarts=2,checks=30,delayMs=2_000,
  execute=()=>launch(process.execPath,[resolve(import.meta.dirname,'workflow-supervisor.mjs'),...args]),
  wait=delay,onEvent=()=>{},cancelled=()=>false}) {
  if (![restarts,checks].every(count=>count===null || (Number.isInteger(count) && count>=0)))
    throw new Error('Host recovery budgets must be nonnegative integers or null for durable retries');
  while (!cancelled()) {
    const result = await execute();
    if (cancelled()) return {exitCode:130,reason:'host-cancelled'};
    if (result.signal === 'SIGKILL' || result.signal === 'SIGHUP') {
      if (restarts !== null && restarts-- === 0) return {...result,reason:'runner-restart-limit'};
      onEvent('runner-disappeared');
      await wait(delayMs);
    } else if (result.exitCode===77) {
      onEvent('agent-seat-waiting');
      await wait(delayMs);
    } else if ([75,76].includes(result.exitCode)) {
      if (checks !== null && checks-- === 0) return {...result,reason:result.exitCode === 76 ? 'verification-capacity-still-unavailable' : 'previous-client-unconfirmed'};
      onEvent(result.exitCode === 76 ? 'verification-waiting-capacity' : 'previous-client-not-yet-safe');
      await wait(delayMs);
    } else return result;
  }
  return {exitCode:130,reason:'host-cancelled'};
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  if (args.length < 3 || args.length > 5) throw new Error('Usage: node evals/workflow-host.mjs <plan-file> <checkout> <evidence-dir> [session] [--verifier=/absolute/host-owned.mjs]');
  const checkout = await realpath(args[1]);
  if (!(await stat(checkout)).isDirectory()) throw new Error('Checkout must be a directory');
  const {plan}=loadWorkflowDefinition(args[0]);
  const resilient=plan?.resilience?.recoverAfterHostLoss===true;
  const result = await runWorkflowHost({args,...(resilient?{restarts:null,checks:null,delayMs:15000}:{}),
    onEvent:event=>process.stderr.write('Studio host: '+event+'\n')});
  process.exitCode = result.exitCode ?? 1;
}
