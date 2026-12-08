import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspectCandidateScope, evaluateCandidateScope } from './candidate-scope.mjs';
import { parseNativeEvents } from './native-process.mjs';
import { harnessAdapters } from './harness-adapters.generated.mjs';
import { runWorkflowActor } from './workflow-actor.mjs';
import { loadWorkflowDefinition } from './workflow-definition.mjs';
import { workflowVerifier } from './workflow-verifier.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const git = (cwd, ...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
const json = file => JSON.parse(readFileSync(file,'utf8'));
const atomic = (file, value) => {
  const pending = file + '.pending';
  writeFileSync(pending,JSON.stringify(value,null,2) + '\n',{mode:0o600});
  renameSync(pending,file);
};
const existsInside = (root,path) => {
  const delta = relative(root,path);
  return delta === '' || (!isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep));
};
const idFrom = (transcript,stream) => {
  const ids = new Set(parseNativeEvents(transcript,stream).events
    .filter(event => event.type === 'thread.started' && uuid.test(event.thread_id))
    .map(event => event.thread_id));
  return ids.size === 1 ? [...ids][0] : null;
};
const groupState = pid => {
  try { process.kill(-pid,0); return 'running'; }
  catch (error) { return error.code === 'ESRCH' ? 'stopped' : 'unknown'; }
};

function validatePlan(plan) {
  if (!Array.isArray(plan?.steps) || !plan.steps.length ||
      plan.steps.some(step => !/^[a-z][a-z0-9-]*$/.test(step?.id ?? '') ||
        typeof step.instruction !== 'string' || !step.instruction.trim()) ||
      new Set(plan.steps.map(step => step.id)).size !== plan.steps.length) {
    throw new Error('Use unique named steps with nonempty instructions');
  }
  for (const key of ['interruptions','scopeRetries']) {
    if (key==='interruptions' && plan.resilience?.recoverAfterHostLoss===true && plan[key]===undefined) continue;
    if (key==='scopeRetries' && !plan.scope && plan[key]===undefined) continue;
    if (!Number.isInteger(plan[key]) || plan[key] < 0 || plan[key] > 5)
      throw new Error(key + ' must be an integer from 0 through 5');
  }
  if (plan.checkpoint && (
      !/^[0-9a-f]{40}$/.test(plan.checkpoint.head ?? '') ||
      !uuid.test(plan.checkpoint.priorSession ?? '') ||
      plan.checkpoint.step !== plan.steps[0].id ||
      plan.steps.some(step => step.irreversible === true))) {
    throw new Error('A handoff checkpoint requires an exact commit, prior session, starting step, and local-only plan');
  }
  if (plan.steps.some(step => step.irreversible === true) && !plan.scope)
    throw new Error('An irreversible step requires a prior exact candidate scope gate');
  if (plan.verification) {
    const {afterStep,repairStep,retries,reflectEvery,reflectionInstruction,unchangedFailureLimit} = plan.verification;
    const stepIndex = id => plan.steps.findIndex(step => step.id === id);
    const verify = stepIndex(afterStep);
    const repair = stepIndex(repairStep);
    if (!plan.scope || repair < 0 || repair !== stepIndex(plan.scope.afterStep) || verify < repair ||
        (reflectEvery !== undefined && (!Number.isInteger(reflectEvery) || reflectEvery < 1 || reflectEvery > 10)) ||
        (unchangedFailureLimit !== undefined && (!Number.isInteger(unchangedFailureLimit) || unchangedFailureLimit < 1 || unchangedFailureLimit > 10 || reflectEvery === undefined)) ||
        (reflectionInstruction !== undefined && (typeof reflectionInstruction !== 'string' ||
          !reflectionInstruction.trim() || reflectionInstruction.length > 4000 || reflectEvery === undefined)) ||
        (retries === undefined ? reflectEvery === undefined : (!Number.isInteger(retries) || retries < 0 || retries > 5)) ||
        plan.steps.slice(repair,verify+1).some(step => step.irreversible === true))
      throw new Error('Verification must follow its scoped repair step and define a valid retry or reflection policy');
  }
  if (plan.scope) {
    evaluateCandidateScope([],plan.scope);
    if (!plan.steps.some(step => step.id === plan.scope.afterStep))
      throw new Error('The scope gate must name a real workflow step');
  }
}

export async function superviseWorkflow({
  spec, plan, workspace, outputDir, sessionId = null, binary,
  execute = runWorkflowActor, observeGroup = groupState, authorizeExternalAction, verifyCandidate, verifierIdentity,
}) {
  validatePlan(plan);
  if (sessionId !== null && !uuid.test(sessionId)) throw new Error('Invalid initial native session');
  if (plan.checkpoint && sessionId) throw new Error('A checkpoint handoff starts a new native session');
  const cwd = realpathSync(workspace);
  const output = resolve(outputDir);
  if (existsInside(cwd,output)) throw new Error('Execution evidence cannot live inside the checkout');
  mkdirSync(output,{recursive:true,mode:0o700});
  if (existsInside(cwd,realpathSync(output))) throw new Error('Execution evidence points into the checkout');
  const holder = new DatabaseSync(resolve(output,'lease.sqlite'));
  let locked = false;
  try {

    holder.exec('BEGIN EXCLUSIVE');
    locked = true;
    const stateFile = resolve(output,'execution.json');
    const definition = {cwd,spec,plan,sessionId,...(verifierIdentity ? {verifierIdentity} : {})};
    const state = existsSync(stateFile) ? json(stateFile) :
      {definition,status:'active',step:0,sessionId,attempts:[],observations:plan.checkpoint
        ? [{step:plan.checkpoint.step,event:'external-checkpoint-handoff',priorSession:plan.checkpoint.priorSession,head:plan.checkpoint.head}]
        : []};
    if (JSON.stringify(state.definition) !== JSON.stringify(definition))
      throw new Error('Execution is already bound to a different workflow or checkout');
    const save = () => atomic(stateFile,state);
    const finish = (status, reason) => { state.status=status; state.reason=reason; save(); return state; };
    if (state.status !== 'active') return state;
    if (plan.checkpoint && !state.attempts.length &&
        (git(cwd,'rev-parse','HEAD') !== plan.checkpoint.head || git(cwd,'status','--porcelain')))
      return finish('blocked','handoff-checkpoint-changed');
    save();
    while (state.step < plan.steps.length) {
      if (existsSync(resolve(output,'cancelled'))) return finish('cancelled','host-cancelled');
      const step = plan.steps[state.step];
      let previous = state.attempts.at(-1);
      if (previous?.step !== step.id) previous = null;
      if (previous?.status === 'running') {

        if (!previous.pid || observeGroup(previous.pid) !== 'stopped') return state;
        const transcriptPath = resolve(output,previous.directory,'events.jsonl');
        if (!existsSync(transcriptPath)) return finish('blocked','missing-native-evidence');
        const transcript = readFileSync(transcriptPath,'utf8');
        const stream=harnessAdapters[spec.harness]?.stream;
        const events = parseNativeEvents(transcript,stream);
        if (events.errors.length || events.malformedLines) return finish('blocked','ambiguous-native-evidence');
        previous.status = events.turnCompleted ? 'completed' : 'interrupted';
        if (events.events.some(event => event.type === 'native.time_slice_yield')) previous.yielded = true;
        previous.nativeSession = idFrom(transcript,stream);
        previous.hadActivity = events.events.some(event => !['thread.started','turn.started'].includes(event.type));
        previous.recoveredBy = 'host-reentry';
        save();
      }
      if (state.candidate && git(cwd,'rev-parse','HEAD') !== state.candidate.head)
        return finish('blocked','candidate-changed-after-scope');
      if (previous && !previous.handled) {
        if (previous.nativeSession && state.sessionId && previous.nativeSession !== state.sessionId)
          return finish('blocked','native-session-mismatch');
        state.sessionId ??= previous.nativeSession;
        if (previous.status === 'interrupted') {
          const interrupted = state.attempts.filter(a => a.step === step.id && a.status === 'interrupted').length;
          if (!state.sessionId || (plan.interruptions!==undefined && interrupted > plan.interruptions))
            return finish('blocked','interrupted-without-safe-retry');
          if (step.irreversible === true)
            return finish('blocked','reconcile-external-action');
          state.observations.push({step:step.id,event:'resume-interrupted-step',attempt:previous.number});
          previous.handled = true;
          save();
        } else if (previous.status === 'completed') {
          if (plan.scope?.afterStep === step.id && !state.candidate) {
            if (git(cwd,'status','--porcelain')) return finish('blocked','candidate-not-committed');
            const scope = inspectCandidateScope({workspace:cwd,base:plan.scope.base,head:git(cwd,'rev-parse','HEAD'),policy:plan.scope});
            previous.scope = scope;
            if (scope.status === 'out-of-scope') {
              const rejected = state.attempts.filter(a => a.step === step.id && a.scope?.status === 'out-of-scope').length;
              if (!state.sessionId || rejected > plan.scopeRetries)
                return finish('blocked','scope-gate');
              state.observations.push({step:step.id,event:'return-scope-violation',attempt:previous.number,violations:scope.violations});
              previous.handled = true;
              save(); continue;
            }
            state.candidate = scope;
            save();
          }
          if (plan.verification?.afterStep === step.id) {
            const head = state.candidate?.head;
            if (!head || git(cwd,'status','--porcelain')) return finish('blocked','verification-candidate-not-clean');
            if (!verifyCandidate) return finish('blocked','verification-adapter-unavailable');
            const limit = plan.verification.unchangedFailureLimit;
            const tree = limit === undefined ? undefined : git(cwd,'rev-parse',head + '^{tree}');
            if (limit !== undefined) {
              const failures = state.attempts.filter(a => a.verification?.status === 'fail' &&
                (a.verification.head === head || a.verification.tree === tree)).length;
              if (failures >= limit) {
                state.observations.push({step:step.id,event:'hold-unchanged-verification',attempt:previous.number,head,tree,failures});
                return finish('blocked','unchanged-verification-needs-new-evidence');
              }
            }
            state.reason = 'verifying-candidate';
            save();
            const receipt = await verifyCandidate({workspace:cwd,head,step,attempt:previous.number});
            if (git(cwd,'rev-parse','HEAD') !== head || git(cwd,'status','--porcelain'))
              return finish('blocked','verification-mutated-candidate');
            if (receipt?.head !== head || !['pass','fail','waiting-capacity','unavailable'].includes(receipt?.status))
              return finish('blocked','verification-receipt-invalid');
            previous.verification = {head,...(tree === undefined ? {} : {tree}),status:receipt.status,
              feedback:typeof receipt.feedback === 'string' ? receipt.feedback.slice(0,4000) : ''};
            if (receipt.status === 'waiting-capacity') {
              const prior = state.observations.at(-1);
              if (prior?.event !== 'verification-waiting-capacity' || prior.attempt !== previous.number)
                state.observations.push({step:step.id,event:'verification-waiting-capacity',attempt:previous.number,head});
              state.reason = 'verification-waiting-capacity';
              save(); return state;
            }
            if (receipt.status === 'unavailable') return finish('blocked','verification-unavailable');
            if (receipt.status === 'fail') {
              const failures = state.attempts.filter(a => a.verification?.status === 'fail').length;
              if ((plan.verification.retries !== undefined && failures > plan.verification.retries) || !state.sessionId)
                return finish('blocked','candidate-verification-failed');
              state.observations.push({step:step.id,event:'return-verification-failure',attempt:previous.number,head});
              state.reason = null;
              state.pendingRepair = previous.verification;
              const rejected = state.attempts.filter(a => a.verification?.status === 'fail');
              const previousFailure = rejected.at(-2)?.verification;
              const limitReached = limit !== undefined && rejected.filter(a => a.verification.tree === tree).length >= limit;
              const repeated = previousFailure?.head === head || limitReached;
              const cadence = plan.verification.reflectEvery;
              if (cadence && (failures % cadence === 0 || repeated)) {
                state.observations.push({step:step.id,event:'reconsider-approach',attempt:previous.number,head,failures});
                state.pendingRepair = {...previous.verification,reflection:{
                  trigger:repeated?'same-commit-still-failing':'review-rounds',
                  ...(plan.verification.reflectionInstruction ?
                    {instruction:plan.verification.reflectionInstruction} : {}),
                  recent:rejected.slice(-3).map(a=>({head:a.verification.head,feedback:a.verification.feedback.slice(-700)})),
                }};
              }
              delete state.candidate;
              previous.handled = true;
              state.step = plan.steps.findIndex(candidate => candidate.id === plan.verification.repairStep);
              save(); continue;
            }
            state.verified = previous.verification;
            previous.handled = true; state.step += 1; save(); continue;
          } else {
            previous.handled = true; state.step += 1; save(); continue;
          }
        } else if (previous.resumeFailure === 'writer-owned') {

          return finish('blocked','native-session-writer-owned');
        } else if (previous.noRollout && !previous.hadActivity && !definition.sessionId &&
            !state.candidate && !step.irreversible && !state.observations.some(o => o.event === 'restart-unpersisted-step')) {
          const earlier = state.attempts.at(-2);
          const unchanged = earlier?.step === step.id && earlier.status === 'interrupted' &&
            earlier.hadActivity === false && earlier.cleanStart &&
            earlier.startHead === git(cwd,'rev-parse','HEAD') && !git(cwd,'status','--porcelain');
          if (!unchanged) return finish('blocked','unpersisted-session-possibly-changed');
          state.sessionId = null;
          previous.handled = true;
          state.observations.push({step:step.id,event:'restart-unpersisted-step',attempt:previous.number});
          save();
        } else return finish('blocked','native-step-failed');
      }
      if (step.irreversible === true && (!state.candidate ||
          (plan.verification && state.verified?.head !== state.candidate.head) || git(cwd,'status','--porcelain') ||
          !await authorizeExternalAction?.({step,candidate:state.candidate,workspace:cwd})))
        return finish('blocked','external-action-not-verified');
      const number = state.attempts.length + 1;
      const attempt = {number,step:step.id,directory:'attempt-' + String(number).padStart(3,'0'),status:'running',
        startHead:git(cwd,'rev-parse','HEAD'),cleanStart:!git(cwd,'status','--porcelain')};
      const recovery = previous?.scope?.status === 'out-of-scope'
        ? {kind:'scope-rejected',violations:previous.scope.violations}
        : previous?.yielded ? {kind:'verified-native-yield'}
          : previous?.status === 'interrupted' ? {kind:'interrupted-step'}
            : previous?.noRollout ? {kind:'unpersisted-session'} : null;
      const verificationFeedback = plan.verification?.repairStep === step.id ? state.pendingRepair : undefined;
      const currentSpec = {...spec,steps:[step.instruction],
        ...(step.promptTemplate !== undefined ? {promptTemplate:step.promptTemplate} : {}),
        ...(step.irreversible === true && spec.options?.nativeGoal ? {options:{...spec.options,nativeGoal:undefined}} : {}),
        execution:{stepId:step.id,attempt:number,recovery,verificationFeedback,
          irreversible:step.irreversible === true,scope:plan.scope?.afterStep === step.id ? plan.scope : null}};
      if (state.reason==='agent-seat-waiting') state.reason=null;
      state.attempts.push(attempt);
      save();
      const result = await execute({spec:currentSpec,workspace:cwd,outputDir:resolve(output,attempt.directory),
        binary,autoReview:spec.options?.autoReview === true,sessionId:state.sessionId ?? undefined,
        onSpawn:pid => { attempt.pid=pid; save(); }});
      if (result.waitingSeat) {

        state.attempts.pop();
        state.reason='agent-seat-waiting';
        const prior=state.observations.at(-1);
        if (prior?.event!=='agent-seat-waiting' || prior.step!==step.id || prior.attempt!==number)
          state.observations.push({event:'agent-seat-waiting',step:step.id,attempt:number});
        save(); return state;
      }
      if (result.nativeSession && !uuid.test(result.nativeSession))
        return finish('blocked','invalid-native-session');
      attempt.nativeSession = result.nativeSession ?? null;
      attempt.hadActivity = result.hadActivity ?? null;
      attempt.noRollout = result.noRollout === true;
      if (result.resumeFailure) attempt.resumeFailure = result.resumeFailure;
      if (['paused','blocked','budgetLimited','usageLimited','missing','unknown'].includes(result.nativeGoalStatus))
        attempt.nativeGoalStatus = result.nativeGoalStatus;
      if (result.recoverableYield === true) attempt.yielded = true;
      attempt.status = result.exitCode === 0 && result.turnCompleted && !result.errors?.length && !result.malformedLines
        ? 'completed' : ((attempt.yielded || ['SIGHUP','SIGKILL','SIGTERM','SIGPIPE'].includes(result.signal) && !result.timeout) &&
          !result.error && !result.errors?.length && !result.malformedLines ? 'interrupted' : 'failed');
      save();
    }
    return finish('complete',null);
  } finally {
    if (locked) holder.exec('ROLLBACK');
    holder.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const options = args.filter(arg => arg.startsWith('--verifier='));
  const [file,workspace,outputDir,sessionId,...extra] = args.filter(arg => !arg.startsWith('--verifier='));
  if (!file || !workspace || !outputDir || extra.length || options.length > 1)
    throw new Error('Usage: node evals/workflow-supervisor.mjs <plan-file> <checkout> <evidence-dir> [session] [--verifier=/absolute/host-owned.mjs]');
  const {spec,plan} = loadWorkflowDefinition(file);
  const adapter = options.length ? await workflowVerifier(options[0].slice('--verifier='.length),workspace,outputDir,{
    onProgress:event=>process.stderr.write(JSON.stringify({...event,channel:'verification'})+'\n'),
  }) : {};
  const state = await superviseWorkflow({spec,plan,workspace,outputDir,sessionId:sessionId ?? null,...adapter});
  process.stdout.write(JSON.stringify({status:state.status,step:state.step,reason:state.reason,observations:state.observations},null,2) + '\n');
  process.exitCode = state.status === 'complete' ? 0 : state.status === 'active' ? (state.reason === 'verification-waiting-capacity' ? 76 : state.reason === 'agent-seat-waiting' ? 77 : 75) : 1;
}
