import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { superviseWorkflow } from '../evals/workflow-supervisor.mjs';
import { runWorkflowActor } from '../evals/workflow-actor.mjs';
import { nativeSeatRegistry } from '../tools/native-seat-registry.mjs';
import { loadWorkflowDefinition } from '../evals/workflow-definition.mjs';

const session = '11111111-2222-3333-4444-555555555555';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'studio-workflow-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const workspace = join(root,'checkout');
  mkdirSync(workspace);
  const git = (...args) => execFileSync('git',args,{cwd:workspace,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const commit = (file, text) => {
    writeFileSync(join(workspace,file),text);
    git('add','--all');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','Fixture');
    return git('rev-parse','HEAD');
  };
  git('init','-q');
  const base = commit('payments.txt','do not modify\n');
  const spec = {task:'docs',outcome:'verified draft',harness:'codex',promptTemplate:'{{context}}'};
  const plan = {interruptions:1,scopeRetries:1,
    steps:[{id:'build',instruction:'Commit the documentation'},{id:'verify',instruction:'Verify the candidate'}],
    scope:{base,afterStep:'build',protectedPaths:['payments.txt']}};
  return {workspace,outputDir:join(root,'evidence'),git,commit,spec,plan};
}

const completed = {exitCode:0,turnCompleted:true,nativeSession:session};
const interrupted = {exitCode:null,signal:'SIGKILL',turnCompleted:false,nativeSession:session};

test('a killed actor resumes one named step, and scope rejection routes back before verification', async t => {
  const f = fixture(t);
  const calls = [];
  const execute = async ({spec,sessionId}) => {
    calls.push({step:spec.execution.stepId,recovery:spec.execution.recovery,sessionId});
    if (calls.length === 1) return interrupted;
    if (calls.length === 2) f.commit('payments.txt','scope creep\n');
    if (calls.length === 3) {
      f.commit('payments.txt','do not modify\n');
      f.commit('feature.md','verified documentation\n');
    }
    return completed;
  };
  const state = await superviseWorkflow({...f,execute});
  assert.equal(state.status,'complete');
  assert.deepEqual(calls.map(call => call.step),['build','build','build','verify']);
  assert.deepEqual(calls.map(call => call.sessionId),[undefined,session,session,session]);
  assert.deepEqual(calls[1].recovery,{kind:'interrupted-step'});
  assert.equal(calls[2].recovery.kind,'scope-rejected');
  assert.equal(calls[2].recovery.violations.length,1);
  assert.match(calls[2].recovery.violations[0],/payments\.txt/);
  assert.equal(state.candidate.head,f.git('rev-parse','HEAD'));
  assert.deepEqual(state.observations.map(o => o.event),['resume-interrupted-step','return-scope-violation']);
  const persisted = JSON.parse(readFileSync(join(f.outputDir,'execution.json'),'utf8'));
  assert.deepEqual(persisted,state);
  assert.equal((await superviseWorkflow({...f,execute})).status,'complete');
  assert.equal(calls.length,4);
});

test('an unscoped local workflow needs no scope retries', async t => {
  const f = fixture(t);
  delete f.plan.scope;
  delete f.plan.scopeRetries;
  const result = await superviseWorkflow({...f,execute:async () => completed});
  assert.equal(result.status,'complete');
});

test('a scoped workflow requires explicit scope retries', async t => {
  const f = fixture(t);
  delete f.plan.scopeRetries;
  await assert.rejects(superviseWorkflow({...f,execute:async () => assert.fail('must not dispatch')}),/scopeRetries/);
});

test('a restarted host does not duplicate a live or unproven worker', async t => {
  const f = fixture(t);
  const execute = async ({onSpawn,outputDir}) => {
    onSpawn(4242);
    mkdirSync(outputDir);
    writeFileSync(join(outputDir,'events.jsonl'),JSON.stringify({type:'thread.started',thread_id:session}) + '\n');
    throw new Error('fixture host detached');
  };
  await assert.rejects(superviseWorkflow({...f,execute}),/detached/);
  const undesired = () => assert.fail('must not dispatch a second worker');
  for (const state of ['running','unknown']) {
    assert.equal((await superviseWorkflow({...f,execute:undesired,observeGroup:()=>state})).status,'active');
  }
  let recovered = 0;
  const result = await superviseWorkflow({...f,observeGroup:()=> 'stopped',execute:async ({sessionId,spec}) => {
    assert.equal(sessionId,session);
    if (++recovered === 1) {
      assert.equal(spec.execution.stepId,'build');
      f.commit('feature.md','continued\n');
    }
    return completed;
  }});
  assert.equal(result.status,'complete');
  assert.equal(result.attempts[0].recoveredBy,'host-reentry');
  assert.equal(recovered,2);
});

test('an interrupted irreversible step is not retried', async t => {
  const f = fixture(t);
  f.plan.steps[1].irreversible = true;
  let calls = 0;
  const result = await superviseWorkflow({...f,authorizeExternalAction:async ()=>true,execute:async () => {
    if (++calls === 1) { f.commit('feature.md','candidate\n'); return completed; }
    return interrupted;
  }});
  assert.equal(result.reason,'reconcile-external-action');
  assert.equal(calls,2);
});

test('a different native session or moved candidate cannot advance the workflow', async t => {
  const f = fixture(t);
  const r = await superviseWorkflow({...f,execute:async ({spec}) => {
    if (spec.execution.stepId === 'build') { f.commit('feature.md','candidate\n'); return completed; }
    f.commit('feature.md','changed after scope\n');
    return completed;
  }});
  assert.equal(r.reason,'candidate-changed-after-scope');
});

test('native process adapter records and automatically recovers actual signal loss', async t => {
  const f = fixture(t);
  const binary = join(f.outputDir,'..','native-codex.mjs');
  writeFileSync(binary,`#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
const id = '${session}';
const args = process.argv.slice(2);
const request = readFileSync(0,'utf8');
const log = '${f.outputDir}/fixture-invocations';
const stage = JSON.parse(request);
appendFileSync(log,JSON.stringify({args,stage:stage.execution})+'\\n');
process.stdout.write(JSON.stringify({type:'thread.started',thread_id:id})+'\\n',() => {
  if (stage.execution.attempt === 1) { process.kill(process.pid,'SIGKILL'); return; }
  if (stage.execution.stepId === 'build') {
    appendFileSync('feature.md','working notes');
    execFileSync('git',['add','feature.md']);
    execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','Fixture']);
  }
  process.stdout.write(JSON.stringify({type:'turn.completed',usage:{}})+'\\n');
});
`,{mode:0o700});
  const seatRegistry = nativeSeatRegistry({file:join(f.outputDir,'..','fixture-seats.sqlite')});
  const state = await superviseWorkflow({...f,binary,execute:options=>runWorkflowActor({...options,seatRegistry})});
  assert.equal(state.status,'complete');
  assert.equal(state.attempts[0].status,'interrupted');
  const invocations = readFileSync(join(f.outputDir,'fixture-invocations'),'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(invocations.map(x=>x.stage.stepId),['build','build','verify']);
  assert.ok(invocations[1].args.includes('resume'));
  assert.ok(invocations[1].args.includes(session));
  assert.ok(!invocations[1].args.includes('--last'));
});

test('passing scope and completing an agent turn do not authorize publishing', async t => {
  const f = fixture(t);
  f.plan.steps.push({id:'publish',instruction:'Publish the draft',irreversible:true});
  const steps = [];
  const result = await superviseWorkflow({...f,execute:async ({spec})=>{
    steps.push(spec.execution.stepId);
    if (steps.length === 1) f.commit('feature.md','candidate\n');
    return completed;
  }});
  assert.equal(result.reason,'external-action-not-verified');
  assert.deepEqual(steps,['build','verify']);
});

test('a native session lost before persistence is replaced only for one untouched step', async t => {
  const f = fixture(t);
  const calls = [];
  const newSession = '99999999-2222-3333-4444-555555555555';
  const execute = async ({sessionId,spec}) => {
    calls.push({sessionId,step:spec.execution.stepId});
    if (calls.length === 1) return {...interrupted,hadActivity:false};
    if (calls.length === 2) return {exitCode:1,noRollout:true,hadActivity:false};
    if (calls.length === 3) f.commit('feature.md','candidate\n');
    return {...completed,nativeSession:newSession};
  };
  const result = await superviseWorkflow({...f,execute});
  assert.equal(result.status,'complete');
  assert.deepEqual(calls.map(c=>c.sessionId),[undefined,session,undefined,newSession]);
  assert.deepEqual(calls.map(c=>c.step),['build','build','build','verify']);
  assert.equal(result.observations.at(-1).event,'restart-unpersisted-step');
});

test('a missing rollout cannot discard unknown writes or an imported native session', async t => {
  const f = fixture(t);
  let calls = 0;
  const result = await superviseWorkflow({...f,execute:async () => {
    if (++calls === 1) { writeFileSync(join(f.workspace,'side-effect.txt'),'unexpected'); return {...interrupted,hadActivity:false}; }
    if (calls === 2) return {exitCode:1,noRollout:true,hadActivity:false};
    assert.fail('must not replace the native session');
  }});
  assert.equal(result.reason,'unpersisted-session-possibly-changed');
});

test('a native writer conflict never starts a replacement implicitly', async t => {
  const f = fixture(t);
  let calls = 0;
  const state = await superviseWorkflow({...f,sessionId:session,execute:async () => {
    calls++;
    return {exitCode:1,turnCompleted:false,resumeFailure:'writer-owned'};
  }});
  assert.equal(calls,1);
  assert.equal(state.reason,'native-session-writer-owned');
});

test('an explicit local checkpoint binds the commit and attributes the handoff externally', async t => {
  const f = fixture(t);
  f.plan.checkpoint = {head:f.git('rev-parse','HEAD'),step:'build',priorSession:session};
  let firstStart;
  const state = await superviseWorkflow({...f,execute:async ({spec,sessionId}) => {
    if (spec.execution.stepId === 'build') firstStart = sessionId === undefined;
    return completed;
  }});
  assert.equal(firstStart,true);
  assert.equal(state.status,'complete');
  assert.equal(state.observations[0].event,'external-checkpoint-handoff');
  assert.equal(state.observations[0].priorSession,session);
  f.commit('unrelated.md','head changed');
  const stale = await superviseWorkflow({...f,outputDir:f.outputDir+'-stale',execute:()=>assert.fail('stale checkout')});
  assert.equal(stale.reason,'handoff-checkpoint-changed');
});

test('independent exact-head verification returns a rejected candidate to repair before authorizing publication', async t => {
  const f = fixture(t);
  f.plan.verification = {afterStep:'verify',repairStep:'build',retries:1};
  f.plan.steps.push({id:'draft',instruction:'Publish authorized draft',irreversible:true});
  const steps = [];
  let probes = 0;
  const state = await superviseWorkflow({...f,
    verifyCandidate:async ({head}) => ++probes === 1
      ? {head,status:'fail',feedback:'the regression failed'}
      : {head,status:'pass'},
    authorizeExternalAction:async () => { assert.equal(probes,2); return true; },
    execute:async ({spec}) => {
      steps.push(spec.execution.stepId);
      if (steps.length === 1) f.commit('file','first');
      if (steps.length === 3) {
        assert.equal(spec.execution.verificationFeedback.feedback,'the regression failed');
        f.commit('file','corrected');
      }
      return completed;
    }});
  assert.equal(state.status,'complete');
  assert.deepEqual(steps,['build','verify','build','verify','draft']);
  assert.equal(state.verified.head,f.git('rev-parse','HEAD'));
});

test('a successful actor turn is not verification, and missing or stale check proof fails closed', async t => {
  const f = fixture(t);
  f.plan.verification = {afterStep:'verify',repairStep:'build',retries:1};
  const noVerifier = await superviseWorkflow({...f,execute:async () => completed});
  assert.equal(noVerifier.reason,'verification-adapter-unavailable');
  const stale = await superviseWorkflow({...f,outputDir:f.outputDir+'-stale',execute:async () => completed,
    verifyCandidate:async () => ({head:'stale',status:'pass'})});
  assert.equal(stale.reason,'verification-receipt-invalid');
});

test('CLI verifier waits without prompting and repairs a failed exact head in the same session', t => {
  const f = fixture(t);
  const root = join(f.outputDir,'..');
  const fake = join(root,'codex');
  const verifier = join(root,'trusted-verifier.mjs');
  const invocations = join(root,'invocations.jsonl');
  const calls = join(root,'verification.jsonl');
  f.plan.verification = {afterStep:'verify',repairStep:'build',retries:1};
  const plan = join(root,'plan.json');
  writeFileSync(plan,JSON.stringify({spec:f.spec,plan:f.plan}));
  writeFileSync(fake, '#!/bin/sh\nexec '+JSON.stringify(process.execPath)+' '+JSON.stringify(join(root,'actor.mjs'))+' "$@"\n',{mode:0o700});
  writeFileSync(join(root,'actor.mjs'), [
    "import {appendFileSync,readFileSync,writeFileSync} from 'node:fs';",
    "import {execFileSync} from 'node:child_process';",
    "const p=readFileSync(0,'utf8');",
    "const {execution:e}=JSON.parse(p);",
    'appendFileSync('+JSON.stringify(invocations)+',JSON.stringify({e,args:process.argv.slice(2)})+"\\n");',
    "if(e.stepId==='build'){writeFileSync('feature.md',e.verificationFeedback ? 'fixed' : 'broken');execFileSync('git',['add','feature.md']);execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','Fixture']);}",
    'console.log(JSON.stringify({type:"thread.started",thread_id:'+JSON.stringify(session)+'}));',
    'console.log(JSON.stringify({type:"turn.completed"}));',
  ].join('\n'));
  writeFileSync(verifier, [
    "import {appendFileSync,existsSync,readFileSync} from 'node:fs';",
    'const path='+JSON.stringify(calls)+'; const head=process.argv[3]; const previously=existsSync(path);',
    'appendFileSync(path,JSON.stringify(head)+"\\n");',
    "const status=!previously?'waiting-capacity':readFileSync('feature.md','utf8')==='fixed'?'pass':'fail';",
    'console.log(JSON.stringify({head,status,feedback:status==="fail"?"fixture check found broken feature":""}));',
  ].join('\n'));
  const args = [new URL('../evals/workflow-supervisor.mjs',import.meta.url).pathname,plan,f.workspace,f.outputDir,'--verifier='+verifier];
  const invoke = () => execFileSync(process.execPath,args,{encoding:'utf8',env:{...process.env,HOME:root,PATH:root+':'+process.env.PATH},stdio:['ignore','pipe','pipe']});
  assert.throws(invoke,e=>e.status===76 && JSON.parse(e.stdout).reason==='verification-waiting-capacity');
  const log = path => readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(log(invocations).map(x=>x.e.stepId),['build','verify']);
  assert.equal(JSON.parse(invoke()).status,'complete');
  const actors = log(invocations);
  assert.deepEqual(actors.map(x=>x.e.stepId),['build','verify','build','verify']);
  assert.ok(actors.slice(1).every(x=>x.args.includes(session)));
  assert.equal(actors[2].e.verificationFeedback.feedback,'fixture check found broken feature');
  const heads = log(calls);
  assert.equal(heads.length,3);
  assert.equal(heads[0],heads[1]);
  assert.notEqual(heads[1],heads[2]);
  const receipt = JSON.parse(readFileSync(join(f.outputDir,'execution.json'),'utf8'));
  assert.deepEqual(receipt.observations.map(x=>x.event),['verification-waiting-capacity','return-verification-failure']);
  assert.equal(receipt.verified.head,heads[2]);
  assert.equal(receipt.verified.head,f.git('rev-parse','HEAD'));
});

test('a confirmed time-slice yield resumes the same native session and does not advance the gate',async t=>{
  const f=fixture(t);
  const calls=[];
  const result=await superviseWorkflow({...f,execute:async ({spec,sessionId})=>{
    calls.push({step:spec.execution.stepId,recovery:spec.execution.recovery,sessionId});
    if(calls.length===1) return {timeout:true,recoverableYield:true,exitCode:null,nativeSession:session};
    if(calls.length===2) f.commit('feature.md','work after yielding');
    return completed;
  }});
  assert.equal(result.status,'complete');
  assert.deepEqual(calls.map(c=>c.step),['build','build','verify']);
  assert.deepEqual(calls.map(c=>c.sessionId),[undefined,session,session]);
  assert.deepEqual(calls[1].recovery,{kind:'verified-native-yield'});
  assert.equal(result.attempts[0].yielded,true);
});

test('adaptive review asks the same actor to rethink at three failures without declaring success or stopping',async t=>{
  const f=fixture(t), contexts=[];
  f.plan.verification={afterStep:'verify',repairStep:'build',reflectEvery:3,reflectionInstruction:'This recipe chooses a different strategy'};
  let checks=0;
  const state=await superviseWorkflow({...f,execute:async ({spec,sessionId})=>{
    contexts.push({sessionId,...spec.execution});
    if(spec.execution.stepId==='build')f.commit('feature.md','candidate '+contexts.length);
    return completed;
  },verifyCandidate:async ({head})=>({head,status:++checks<5?'fail':'pass',feedback:'Independent finding '+checks})});
  assert.equal(state.status,'complete');
  assert.equal(checks,5);
  assert.equal(contexts.filter(c=>c.verificationFeedback?.reflection).length,1);
  const reflected=contexts.find(c=>c.verificationFeedback?.reflection);
  assert.equal(reflected.sessionId,session);
  assert.equal(reflected.verificationFeedback.reflection.trigger,'review-rounds');
  assert.equal(reflected.verificationFeedback.reflection.instruction,'This recipe chooses a different strategy');
  assert.deepEqual(reflected.verificationFeedback.reflection.recent.map(r=>r.feedback),['Independent finding 1','Independent finding 2','Independent finding 3']);
  assert.equal(state.observations.filter(o=>o.event==='reconsider-approach').length,1);
});

test('resilient workflow recovers multiple signaled processes without racing or clearing the verifier',async t=>{
  const f=fixture(t);
  delete f.plan.interruptions;
  f.plan.resilience={recoverAfterHostLoss:true};
  let attempts=0;
  const state=await superviseWorkflow({...f,execute:async({spec,sessionId})=>{
    if(spec.execution.stepId==='build' && attempts++<3) return interrupted;
    assert.equal(sessionId,session);
    return completed;
  }});
  assert.equal(state.status,'complete');
  assert.equal(state.observations.filter(o=>o.event==='resume-interrupted-step').length,3);
});

test('opt-in unchanged-tree hold reflects before refusing a third full verification',async t=>{
  const f=fixture(t);
  f.plan.verification={afterStep:'verify',repairStep:'build',reflectEvery:3,unchangedFailureLimit:2};
  let checks=0;
  const reflection=[];
  const execute=async ({spec})=>{
    if(spec.execution.stepId==='build'){
      if(!checks) f.commit('feature.md','same candidate');
      else f.git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
        'commit','--allow-empty','--no-gpg-sign','-qm','No material change '+checks);
      if(spec.execution.verificationFeedback?.reflection) reflection.push(spec.execution.verificationFeedback.reflection);
    }
    return completed;
  };
  const verifyCandidate=async ({head})=>({head,status:++checks===3?'pass':'fail',feedback:'Same baseline failure'});
  const r=await superviseWorkflow({...f,execute,verifyCandidate});
  assert.equal(checks,2);
  assert.equal(reflection.length,1);
  assert.equal(r.status,'blocked');
  assert.equal(r.reason,'unchanged-verification-needs-new-evidence');
  assert.equal(r.verified,undefined);
  const failed=r.attempts.filter(a=>a.verification?.status==='fail');
  assert.notEqual(failed[0].verification.head,failed[1].verification.head);
  assert.equal(failed[0].verification.tree,failed[1].verification.tree);
  assert.equal((await superviseWorkflow({...f,execute,verifyCandidate})).reason,r.reason);
  assert.equal(checks,2);
});

test('opt-in unchanged-tree hold allows a substantive revision after reflection',async t=>{
  const f=fixture(t);
  f.plan.verification={afterStep:'verify',repairStep:'build',reflectEvery:3,unchangedFailureLimit:2};
  let checks=0;
  const r=await superviseWorkflow({...f,execute:async ({spec})=>{
    if(spec.execution.stepId==='build'){
      if(!checks) f.commit('feature.md','initial');
      if(checks===2) {
        assert.equal(spec.execution.verificationFeedback.reflection.trigger,'same-commit-still-failing');
        f.commit('feature.md','addressed root cause');
      }
    }
    return completed;
  },verifyCandidate:async ({head})=>({head,status:++checks===3?'pass':'fail'})});
  assert.equal(checks,3);
  assert.equal(r.status,'complete');
  assert.equal(r.verified.head,f.git('rev-parse','HEAD'));
});

test('one delivery step owns the route; same native session gets verifier evidence without a handoff turn',async t=>{
  const f=fixture(t);
  f.plan.steps=[f.plan.steps[0]];
  f.plan.verification={afterStep:'build',repairStep:'build',reflectEvery:3,unchangedFailureLimit:2};
  const checked=[];
  const turns=[];
  const result=await superviseWorkflow({...f,
    execute:async ({spec,sessionId})=>{
      turns.push({sessionId,step:spec.execution.stepId,feedback:spec.execution.verificationFeedback});
      f.commit('feature.md',turns.length===1?'wrong\n':'right\n');
      return completed;
    },
    verifyCandidate:async ({head})=>{
      checked.push(head);
      return {head,status:checked.length===1?'fail':'pass',feedback:'Expected right'};
    }
  });
  assert.equal(result.status,'complete');
  assert.equal(turns.length,2);
  assert.deepEqual(turns.map(x=>x.step),['build','build']);
  assert.equal(turns[1].sessionId,session);
  assert.equal(turns[1].feedback.feedback,'Expected right');
  assert.notEqual(checked[0],checked[1]);
  assert.equal(result.verified.head,f.git('rev-parse','HEAD'));
});

test('Studio-Jared records the returned candidate without steering or verifying it',async t=>{
  for (const protectedEdit of [false,true]) {
    const f=fixture(t);
    const {spec,plan}=loadWorkflowDefinition(new URL('../studio-jared/plan.json',import.meta.url));
    plan.scope.base=f.plan.scope.base;
    plan.scope.protectedPaths=f.plan.scope.protectedPaths;
    let turns=0;
    const result=await superviseWorkflow({...f,spec,plan,
      execute:async ({spec:delivery})=>{
        turns++;
        assert.equal(delivery.execution.stepId,'deliver');
        assert.equal(delivery.execution.verificationFeedback,undefined);
        f.commit(protectedEdit?'payments.txt':'feature.md','actor chose this edit\n');
        return completed;
      },
      verifyCandidate:async ()=>assert.fail('the Studio-Jared recipe must not launch a verifier'),
      authorizeExternalAction:async ()=>assert.fail('the Studio-Jared recipe must not publish'),
    });
    assert.equal(turns,1);
    assert.equal(result.verified,undefined);
    if (protectedEdit) {
      assert.equal(result.reason,'scope-gate');
      assert.equal(result.candidate,undefined);
    } else {
      assert.equal(result.status,'complete');
      assert.equal(result.candidate.head,f.git('rev-parse','HEAD'));
    }
  }
});

test('two workflow processes share one seat, released before independent verification and reacquired for repair',async t=>{
  const a=fixture(t);
  const b=fixture(t);
  const root=join(a.outputDir,'..');
  const marker=join(root,'a-resident');
  const unlock=join(root,'a-may-finish');
  const verified=join(root,'verifier-active');
  const allowVerifier=join(root,'verifier-may-finish');
  const peerRecover=join(root,'resume-argv');
  const actor=join(root,'codex');
  const planFor=(f,primary)=>{
    const file=join(f.outputDir,'..','seat-plan.json');
    f.plan.steps=[f.plan.steps[0]];
    if(primary) f.plan.verification={afterStep:'build',repairStep:'build',retries:1};
    writeFileSync(file,JSON.stringify({plan:f.plan,spec:{...f.spec,task:primary?'A':'B'}}));
    return file;
  };
  writeFileSync(actor,'#!/usr/bin/env node\n'+[
    "const fs=require('node:fs');const exec=require('node:child_process').execFileSync;",
    "const x=JSON.parse(fs.readFileSync(0,'utf8'));const p=x.task==='A';const repair=!!x.execution.verificationFeedback;",
    'if(p&&repair)fs.writeFileSync('+JSON.stringify(peerRecover)+',JSON.stringify(process.argv.slice(2)));',
    'if(p&&!repair)fs.writeFileSync('+JSON.stringify(marker)+',"active");',
    "const finish=()=>{fs.writeFileSync('feature.md',p&&!repair?'bad':'good');exec('git',['add','feature.md']);exec('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','Fixture']);console.log(JSON.stringify({type:'thread.started',thread_id:"+JSON.stringify(session)+"}));console.log(JSON.stringify({type:'turn.completed'}));};",
    'if(p&&!repair){const id=setInterval(()=>{if(fs.existsSync('+JSON.stringify(unlock)+')){clearInterval(id);finish();}},15);}else finish();',
  ].join('\n'),{mode:0o700});
  const verifier=join(root,'seat-verifier.mjs');
  writeFileSync(verifier,[
    "import {existsSync,readFileSync,writeFileSync} from 'node:fs';",
    "const head=process.argv[3];",
    "if (readFileSync('feature.md','utf8')==='good') console.log(JSON.stringify({head,status:'pass'}));",
    "else {",
    'writeFileSync('+JSON.stringify(verified)+',"active");',
    'const id=setInterval(()=>{if(existsSync('+JSON.stringify(allowVerifier)+')){clearInterval(id);console.log(JSON.stringify({head,status:"fail",feedback:"fix the candidate"}));}},15);',
    "}",
  ].join('\n'));
  const supervisor=new URL('../evals/workflow-supervisor.mjs',import.meta.url).pathname;
  const env={...process.env,HOME:root,PATH:root+':'+process.env.PATH};
  const argsA=[supervisor,planFor(a,true),a.workspace,a.outputDir,'--verifier='+verifier];
  const argsB=[supervisor,planFor(b,false),b.workspace,b.outputDir];
  const start=() => new Promise((resolve,reject)=>execFile(process.execPath,argsA,
    {encoding:'utf8',env,timeout:12000},(error,out)=>error?reject(error):resolve(JSON.parse(out))));
  const waitFor=async path=>{
    for(let tries=0;tries<250&&!existsSync(path);tries++) await new Promise(resolve=>setTimeout(resolve,16));
    assert.ok(existsSync(path),path);
  };
  const first=start();
  first.catch(()=>{});
  try {
    await waitFor(marker);
    assert.throws(()=>execFileSync(process.execPath,argsB,{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}),
      e=>e.status===77&&JSON.parse(e.stdout).reason==='agent-seat-waiting');
    assert.equal(JSON.parse(readFileSync(join(b.outputDir,'execution.json'))).attempts.length,0);
    writeFileSync(unlock,'go');
    await waitFor(verified);
    assert.equal(JSON.parse(execFileSync(process.execPath,argsB,{env,encoding:'utf8',stdio:['ignore','pipe','pipe']})).status,'complete');
    writeFileSync(allowVerifier,'go');
    assert.equal((await first).status,'complete');
    assert.ok(JSON.parse(readFileSync(peerRecover)).includes(session));
    const receipt=JSON.parse(readFileSync(join(a.outputDir,'execution.json')));
    assert.deepEqual(receipt.attempts.map(x=>x.verification.status),['fail','pass']);
  } finally {
    writeFileSync(unlock,'go');
    writeFileSync(allowVerifier,'go');
    await first.catch(()=>{});
  }
});

test('a paused native goal remains incomplete in the workflow record without a retry',async t=>{
  const f=fixture(t);
  let calls=0;
  const state=await superviseWorkflow({...f,execute:async ()=>{
    calls++;
    return {exitCode:1,turnCompleted:false,nativeSession:session,nativeGoalStatus:'paused',
      error:'Native goal step did not settle'};
  }});
  const persisted=JSON.parse(readFileSync(join(f.outputDir,'execution.json')));
  assert.equal(calls,1);
  assert.notEqual(state.status,'complete');
  assert.equal(persisted.attempts[0].status,'failed');
  assert.equal(persisted.attempts[0].nativeGoalStatus,'paused');
});
