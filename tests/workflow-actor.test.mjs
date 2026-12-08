import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureProcess} from '../evals/native-process.mjs';
import { actorPrompt, actorArguments, classifyResumeFailure } from '../evals/workflow-actor.mjs';

test('Studio sends only the user instruction by default and templates are explicit', () => {
  const spec={task:'Release notes',outcome:'Verified draft',harness:'fixture',
    steps:['  Render {{context}}\n'],policy:'never publish',execution:{recovery:{kind:'interrupted-step'}}};
  assert.equal(actorPrompt(spec),'  Render {{context}}\n');
  const render=actorPrompt({...spec,promptTemplate:'{{instruction}}\nOWNED CONTEXT\n{{context}}'});
  const [prefix,context]=render.split('\nOWNED CONTEXT\n');
  assert.equal(prefix,'  Render {{context}}\n');
  assert.deepEqual(JSON.parse(context),spec);
  assert.throws(()=>actorPrompt({...spec,steps:[]}),/Invalid/);
});

test('approval review mode and explicit sandbox are mutually exclusive native flags', () => {
  assert.ok(actorArguments(true).includes('--approve-for-me'));
  assert.ok(!actorArguments(true).includes('-s'));
  assert.ok(actorArguments(false).includes('workspace-write'));
});

test('resume targets exactly one native session and preserves approval and workspace policies', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  assert.deepEqual(actorArguments(true,id),
    ['exec','--color','never','--approve-for-me','resume','--json',id,'-']);
  assert.deepEqual(actorArguments(false,id),
    ['exec','--color','never','-s','workspace-write','resume','--json',id,'-']);
  assert.throws(() => actorArguments(true,'--last'),/exact native session UUID/);
});

test('only an exact failed resume with no execution is a writer ownership conflict', () => {
  const sessionId = '11111111-2222-3333-4444-555555555555';
  const events = {threadStarted:false,turnCompleted:false,commands:[]};
  const stderr = 'Error: thread/resume failed: thread '+sessionId+' already has an active writer';
  assert.equal(classifyResumeFailure({sessionId,exitCode:1,events,stderr}),'writer-owned');
  assert.equal(classifyResumeFailure({sessionId,exitCode:1,events:{...events,threadStarted:true},stderr}),null);
  assert.equal(classifyResumeFailure({sessionId,exitCode:1,events,stderr:stderr.replace(sessionId,'another')}),null);
});

test('a real CLI stays alive past report-only intervals even if a progress sink fails',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-observe-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const stdoutPath=join(dir,'stdout'), stderrPath=join(dir,'stderr');
  let observations=0;
  const r=await captureProcess({file:process.execPath,args:['-e','setTimeout(()=>console.log("finished"),250)'],
    cwd:dir,env:process.env,prompt:'',progressIntervalSeconds:0.05,stdoutPath,stderrPath,
    onProgress:()=>{if(++observations===1) throw Error('status sink unavailable');}});
  assert.equal(r.exitCode,0);
  assert.equal(r.timeout,false);
  assert.ok(observations>=2);
  assert.equal(r.progressError,'status sink unavailable');
  assert.match(await readFile(stdoutPath,'utf8'),/finished/);
});

test('every generated execution adapter inherits one non-workflow progress default',async ()=>{
  const {harnessAdapters,defaultProgressIntervalSeconds}=await import('../evals/harness-adapters.generated.mjs');
  assert.deepEqual(Object.keys(harnessAdapters).sort(),['claude-code','codex']);
  assert.equal(defaultProgressIntervalSeconds,1800);
  for (const adapter of Object.values(harnessAdapters))
    assert.equal(adapter.progressIntervalSeconds,defaultProgressIntervalSeconds);
});

test('both native CLI transports emit the same liveness events and finish past the interval',async t=>{
  const {runWorkflowActor,claudeArguments}=await import('../evals/workflow-actor.mjs');
  const {nativeSeatRegistry}=await import('../tools/native-seat-registry.mjs');
  const {mkdir,writeFile}=await import('node:fs/promises');
  const root=await mkdtemp(join(tmpdir(),'studio-native-adapters-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const workspace=join(root,'checkout');
  await mkdir(workspace);
  const id='11111111-2222-3333-4444-555555555555';
  assert.deepEqual(claudeArguments(id).slice(-2),['--resume',id]);
  assert.throws(()=>claudeArguments('--continue'),/exact native session UUID/);
  for (const harness of ['codex','claude-code']) {
    const binary=join(root,harness);
    const isClaude=harness==='claude-code';
    const events=isClaude ? [
      {type:'system',subtype:'init',session_id:id,model:'claude-fixture'},
      {type:'result',subtype:'success',is_error:false,session_id:id,result:'done'},
    ] : [
      {type:'thread.started',thread_id:id},
      {type:'turn.completed'},
      {type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:'done'}},
    ];
    await writeFile(binary,'#!/usr/bin/env node\n' +
      `if (!process.argv.includes(${JSON.stringify(isClaude?'stream-json':'--json')})) process.exit(9);
import('node:fs').then(({readFileSync})=>{
if (readFileSync(0,'utf8') !== 'Print a receipt') process.exit(8);
setTimeout(()=>console.log(${JSON.stringify(events.map(e=>JSON.stringify(e)).join('\n'))}),300);});\n`, {mode:0o700});
    const outputDir=join(root,harness+'-evidence');
    const r=await runWorkflowActor({spec:{task:'Check output',outcome:'Observed',harness,
      steps:['Print a receipt'],options:{progressIntervalSeconds:0.08}},workspace,outputDir,binary,sessionId:id,
      seatRegistry:nativeSeatRegistry({file:join(root,'seats','registry.sqlite')})});
    const progress=(await readFile(join(outputDir,'progress.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(progress.length>=2);
    assert.ok(progress.every(e=>e.type==='native.progress_due' && e.status==='process-running'));
    assert.equal(r.exitCode,0);
    assert.equal(r.timeout,false);
    assert.equal(r.nativeSession,id);
    assert.equal(r.turnCompleted,true);
    assert.equal(await readFile(join(outputDir,'actor-result.md'),'utf8'),'done');
  }
});

test('Claude Code final result fails closed on an error or mismatched session',async ()=>{
  const {parseNativeEvents}=await import('../evals/native-process.mjs');
  const init={type:'system',subtype:'init',session_id:'11111111-2222-3333-4444-555555555555'};
  const stream=(...events)=>events.map(e=>JSON.stringify(e)).join('\n');
  assert.ok(parseNativeEvents(stream(init,{type:'result',subtype:'success',session_id:'other'}),
    'claude-code').errors.length);
  assert.equal(parseNativeEvents(stream(init,{type:'result',subtype:'error_max_turns',is_error:true}),
    'claude-code').turnCompleted,false);
  assert.equal(parseNativeEvents(stream(init,{type:'turn.completed'}),'claude-code').turnCompleted,false);
});

test('shared native seat keeps a still-living process group after actor settlement',async t=>{
  const {nativeSeatRegistry}=await import('../tools/native-seat-registry.mjs');
  const root=await mkdtemp(join(tmpdir(),'studio-seat-orphan-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const live=new Set([-12345]);
  const options={file:join(root,'registry.sqlite'),gone:pid=>!live.has(pid)};
  const registry=nativeSeatRegistry(options);
  const seat=registry.acquire();
  seat.beforeSpawn();
  seat.track(12345);
  seat.settle();
  assert.equal(nativeSeatRegistry(options).acquire(),null);
  live.clear();
  const replacement=nativeSeatRegistry(options).acquire();
  assert.ok(replacement);
  replacement.settle();
});

test('a freed host seat goes to the oldest waiting workflow across connections',async t=>{
  const {nativeSeatRegistry}=await import('../tools/native-seat-registry.mjs');
  const root=await mkdtemp(join(tmpdir(),'studio-seat-fifo-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let clock=10;
  const options={file:join(root,'registry.sqlite'),now:()=>clock,queueSilenceMs:30};
  const acquire=ticket=>nativeSeatRegistry(options).acquire(ticket);
  const first=acquire('A');
  assert.ok(first);
  assert.equal(acquire('B'),null);
  clock=20;
  assert.equal(acquire('C'),null);
  assert.equal(acquire('B'),null);
  first.settle();
  assert.equal(acquire('A'),null);
  assert.equal(acquire('C'),null);
  const second=acquire('B');
  assert.ok(second);
  second.settle();
  clock=51;
  const third=acquire('D');
  assert.ok(third,'inactive waiters expire without affecting a reservation');
  third.settle();
});
