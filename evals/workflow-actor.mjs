import { appendFileSync } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { captureProcess, nativeEnvironment, parseNativeEvents } from './native-process.mjs';
import { harnessAdapters } from './harness-adapters.generated.mjs';
import { nativeSeatRegistry } from '../tools/native-seat-registry.mjs';
import { runCodexGoalStep } from './codex-goal-actor.mjs';



export function actorPrompt(spec) {
  if (!spec || [spec.task, spec.outcome, spec.harness].some(value => typeof value !== 'string' || !value.trim()) ||
      !Array.isArray(spec.steps) || spec.steps.length === 0 ||
      spec.steps.some(step => typeof step !== 'string' || !step.trim())) throw new Error('Invalid workflow actor definition');
  if (spec.harness !== 'fixture' && !Object.hasOwn(harnessAdapters,spec.harness)) throw new Error('No adapter registered for this harness');
  const {promptTemplate,...context}=spec;
  const instruction=spec.steps.join('\n\n');
  if (promptTemplate === undefined) return instruction;
  if (typeof promptTemplate !== 'string' || !promptTemplate.trim())
    throw Error('A workflow prompt template must be nonempty');
  return promptTemplate.replace(/{{(instruction|context)}}/g,
    (_,slot)=>slot==='instruction' ? instruction : JSON.stringify(context,null,2));
}

export function actorArguments(autoReview, sessionId) {

  const options = ['--color','never', ...(autoReview ? ['--approve-for-me'] : ['-s','workspace-write'])];
  if (sessionId === undefined) return ['exec','--json', ...options, '-'];
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)) {
    throw new Error('Resume requires an exact native session UUID');
  }
  return ['exec', ...options, 'resume', '--json', sessionId, '-'];
}

export function claudeArguments(sessionId) {
  if (sessionId !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId))
    throw Error('Resume requires an exact native session UUID');
  return ['--print','--verbose','--output-format','stream-json','--permission-mode','default',
    ...(sessionId === undefined ? [] : ['--resume',sessionId])];
}

export function classifyResumeFailure({sessionId, exitCode, events, stderr}) {
  if (!sessionId || !Number.isInteger(exitCode) || exitCode === 0 ||
      events.threadStarted || events.turnCompleted || events.commands.length)
    return null;
  if (stderr.includes('thread ' + sessionId + ' already has an active writer'))
    return 'writer-owned';
  if (stderr.includes('no rollout found for thread id ' + sessionId))
    return 'no-rollout';
  return null;
}

export async function runWorkflowActor({seatRegistry=nativeSeatRegistry(),...options}) {
  const seat=seatRegistry.acquire(resolve(options.outputDir));
  if (!seat) return {waitingSeat:true};
  try {
    return await runAdmittedActor({...options,beforeSpawn:()=>seat.beforeSpawn(),onSpawn:pid=>{
      seat.track(pid);
      options.onSpawn?.(pid);
    }});
  } finally { seat.settle(); }
}

async function runAdmittedActor({spec, workspace, outputDir, binary, progressIntervalSeconds, autoReview = false, sessionId, onSpawn, beforeSpawn}) {
  if (!Object.hasOwn(harnessAdapters,spec.harness)) throw Error('No native adapter registered for this harness');
  const adapter=harnessAdapters[spec.harness];
  if ((!adapter.nativeGoal && spec.options?.nativeGoal) || (adapter.stream!=='codex' && autoReview))
    throw Error('Requested native capability is not supported by this harness adapter');
  binary ??= adapter.binary;
  const interval=progressIntervalSeconds ?? spec.options?.progressIntervalSeconds ?? adapter.progressIntervalSeconds;
  if (!Number.isFinite(interval) || interval<=0) throw Error('Expected a positive observation interval');
  const cwd = await realpath(workspace);
  const output = resolve(outputDir);
  if (output === cwd || output.startsWith(cwd + '/')) throw new Error('Evidence must be outside the actor checkout');
  const prompt = actorPrompt(spec);
  const argv = adapter.stream==='codex' ? actorArguments(autoReview, sessionId) : claudeArguments(sessionId);
  await mkdir(output, { mode: 0o700 });
  await writeFile(resolve(output,'case.json'), JSON.stringify(spec,null,2), {flag:'wx'});
  if (sessionId !== undefined) {
    await writeFile(resolve(output,'resume.json'), JSON.stringify({sessionId}), {flag:'wx'});
  }
  const streams = {stdoutPath:resolve(output,'events.jsonl'),stderrPath:resolve(output,'stderr.log')};
  let result;
  const recordProgress=event=>appendFileSync(resolve(output,'progress.jsonl'),JSON.stringify(event)+'\n',{mode:0o600});
  if (spec.options?.nativeGoal) {
    await Promise.all(Object.values(streams).map(path=>writeFile(path,'',{flag:'wx',mode:0o600})));
    result = await runCodexGoalStep({binary,cwd,sessionId,prompt,goal:spec.options.nativeGoal,autoReview,progressIntervalSeconds:interval,onSpawn,beforeSpawn,
      record:event=>event.type==='native.progress_due' ? recordProgress(event) : appendFileSync(streams.stdoutPath,JSON.stringify(event)+'\n')});
  } else {
    result = await captureProcess({file:binary,args:argv,cwd,env:nativeEnvironment(),prompt,progressIntervalSeconds:interval,onSpawn,beforeSpawn,...streams,
      onProgress:recordProgress});
  }
  const events = parseNativeEvents(await readFile(streams.stdoutPath,'utf8'),adapter.stream);
  const sessionIds = [...new Set(events.events.filter(event => event.type === 'thread.started').map(event => event.thread_id))];
  const stderr = await readFile(streams.stderrPath,'utf8');
  const resumeFailure = adapter.stream==='codex' ? classifyResumeFailure({sessionId,exitCode:result.exitCode,events,stderr}) : null;
  const receipt = {...result, resumeFailure, noRollout:resumeFailure === 'no-rollout',
    hadActivity:events.events.some(event => !['thread.started','turn.started'].includes(event.type)), threadStarted:events.threadStarted, turnCompleted:events.turnCompleted,
    nativeSession:sessionIds.length === 1 ? sessionIds[0] : null, malformedLines:events.malformedLines,
    errors:events.errors, usage:events.usage, commands:events.commands.length,
    ...(spec.options?.nativeGoal ? {nativeUsageObserved:events.events.some(event=>event.type==='native.token_usage')} : {})};
  await writeFile(resolve(output,'result.json'), JSON.stringify(receipt,null,2), {flag:'wx'});
  if (events.finalMessage) await writeFile(resolve(output,'actor-result.md'),events.finalMessage,{flag:'wx'});
  return receipt;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [specFile, workspace, outputDir, sessionId] = process.argv.slice(2);
  if (!specFile || !workspace || !outputDir) throw new Error('Usage: node evals/workflow-actor.mjs <case> <checkout> <new-evidence-dir> [native-session-uuid]');
  const spec = JSON.parse(await readFile(specFile,'utf8'));
  const result=await runWorkflowActor({spec,workspace,outputDir,sessionId,autoReview:spec.options?.autoReview === true});
  if (result.waitingSeat) {
    process.stderr.write('Studio: waiting for a shared native agent seat\n');
    process.exitCode=77;
  }
}
