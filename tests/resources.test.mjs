import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { readFile } from 'node:fs/promises';
import { planTool,studioOperations } from '../tools/resource-plans.mjs';
import { createHostTools } from '../tools/host-tools.mjs';
import { createCapacityQueue,createSeatPool } from '../tools/execution-runtime.mjs';

const execution = {taskId:'PR-1', workflowExecutionId:'verify-2', stepId:'replay', agentId:'runner-1'};
const revision = 'a'.repeat(40);
const request = {execution, operation:'verify-candidate'};
const bind = ref => ref.agentId === execution.agentId ? {seatKey:'native-1',revision,operations:[request.operation]} : null;
const clean = {state:'completed',before:revision,after:revision,cleanBefore:true,cleanAfter:true};
const check = (id,status = 'passed') => ({id,status});
const operations = run => new Map([['verify-candidate',{kind:'verification',admission:'adapter',requiredChecks:['tests','review'],run}]]);

test('actual CLI and Studio model expose vendor-neutral plans, not grants', async () => {
  const domain = parse(await readFile(new URL('../model/domain.yaml', import.meta.url), 'utf8'));
  assert.deepEqual(domain.execution_support.identity, Object.keys(execution));
  assert.deepEqual(domain.execution_support.tools['command-capacity'].operations,Object.keys(studioOperations));
  const plan = planTool('command-capacity', request);
  assert.ok(domain.execution_support.tools[plan.tool]);
  assert.equal(plan.kind,'verification');
  assert.equal(plan.admitted,false);
  assert.equal(planTool('agent-seat', {execution}).acquired,false);
  assert.equal(planTool('route-report', {execution}).routed,false);
  const cli = spawnSync(process.execPath,[fileURLToPath(new URL('../tools/studio.mjs',import.meta.url)),
    'plan','command-capacity',JSON.stringify(request)],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout),plan);
  assert.throws(()=>planTool('command-capacity',{...request,shell:'anything'}),/does not accept/);
  assert.throws(()=>planTool('command-capacity',{...request,operation:'constructor'}),/catalog/);
  assert.throws(()=>planTool('route-report',{execution,facts:{kind:'decision-needed'}}),/identity only/);
});

test('a project-owned queue neither borrows a seat nor gets a second capacity lease', async () => {
  const tools = createHostTools({
    loadExecution:bind,
    seats:{acquire(){assert.fail('command borrowed a seat')}},
    capacity:{acquire(){assert.fail('command borrowed capacity twice')}},
    operations:operations(async ({binding,execution:ref})=>{
      assert.equal(binding.revision,revision);
      assert.deepEqual(ref,execution);
      return {state:'waiting-capacity'};
    })
  });
  assert.deepEqual(await tools.runCommand(request), {execution,operation:request.operation,revision,
    state:'waiting-capacity',verification:'not-run'});
});

test('verification fails closed on absent checks, failed checks, stale commits and absent adapters', async () => {
  let result = {...clean,checks:[check('tests'),check('review')]};
  const tools = createHostTools({loadExecution:bind,operations:operations(async ()=>result)});
  assert.equal((await tools.runCommand(request)).verification,'passed');
  result = {...clean,checks:[check('tests')]};
  assert.equal((await tools.runCommand(request)).verification,'unknown');
  result = {...clean,checks:[check('tests'),check('review','failed')]};
  assert.equal((await tools.runCommand(request)).verification,'failed');
  result = {...clean,after:'b'.repeat(40),checks:[check('tests'),check('review')]};
  assert.equal((await tools.runCommand(request)).verification,'unknown');
  assert.equal((await createHostTools({loadExecution:bind}).runCommand(request)).verification,'not-run');
  await assert.rejects(tools.runCommand({...request,execution:{...execution,agentId:'other'}}),/not bound/);
  await assert.rejects(tools.runCommand({...request,operation:'build-package'}),/not bound/);
  assert.throws(()=>createHostTools({loadExecution:bind,operations:new Map([['verify-candidate',
    {kind:'command',admission:'adapter',run:async ()=>({state:'completed'})}]])}),/Invalid/);
  assert.throws(()=>createHostTools({loadExecution:bind,operations:new Map([['verify-candidate',
    {kind:'verification',admission:'adapter',run:async ()=>({state:'completed'}),requiredChecks:[]}]])}),/Invalid/);
});

test('Studio capacity admits fitting commands in FIFO order with idempotent release', () => {
  const pending = createCapacityQueue({cpuSlots:4,memoryMiB:12},{maxPending:2,passingWindowMs:0});
  const a = pending.acquire('a',{cpuSlots:2,memoryMiB:10});
  assert.equal(pending.acquire('b',{cpuSlots:2,memoryMiB:4}).state,'waiting-capacity');
  assert.equal(pending.acquire('c',{cpuSlots:1,memoryMiB:1}).state,'waiting-capacity');
  assert.equal(pending.acquire('d',{cpuSlots:1,memoryMiB:1}).state,'queue-full');
  assert.equal(pending.acquire('impossible',{cpuSlots:1,memoryMiB:13}).state,'capacity-impossible');
  assert.equal(pending.cancel('b'),true);
  assert.equal(pending.acquire('c',{cpuSlots:1,memoryMiB:1}).state,'admitted');
  a.release();
  const next = pending.acquire('a',{cpuSlots:1,memoryMiB:1});
  a.release();
  assert.equal(next.state,'admitted');
  assert.equal(pending.acquire('a',{cpuSlots:1,memoryMiB:1}).state,'already-running');
});

test('host releases Studio-owned capacity when a command throws without granting verification', async () => {
  const key = 'build-package';
  const capacity = createCapacityQueue({cpuSlots:1,memoryMiB:1});
  let fail = true;
  const tools = createHostTools({loadExecution:async ()=>({operations:[key]}),capacity,
    operations:new Map([[key,{kind:'command',admission:'studio',cost:{cpuSlots:1,memoryMiB:1},
      run:async ()=>{
        if (fail) throw new Error('test failure');
        return {state:'completed'};
      }}]])});
  await assert.rejects(tools.runCommand({execution,operation:key}),/test failure/);
  fail = false;
  assert.deepEqual(await tools.runCommand({execution,operation:key}),{execution,operation:key,state:'completed'});
});

test('seat release requires bound handle and observed idle; reports use only host facts', async () => {
  const seats = createSeatPool(1);
  let reportFacts = {kind:'capacity-wait'};
  const tools = createHostTools({loadExecution:async ref=>({...bind(ref),reportFacts}),seats});
  const first = await tools.acquireSeat({execution});
  assert.equal(first.state,'admitted');
  assert.equal(seats.acquire('second').state,'waiting-seat');
  assert.equal(seats.release(first.handle,false),false);
  assert.equal(seats.release({...first.handle},true),false);
  assert.equal(seats.release(first.handle,true),true);
  assert.equal(seats.acquire('second').state,'admitted');
  assert.deepEqual(await tools.routeReport({execution}),{execution,state:'record',wake:false});
  reportFacts = {kind:'verification-failed'};
  assert.deepEqual(await tools.routeReport({execution}),{execution,state:'route',wake:true});
});

test('bounded passing admits short work without resetting the older reservation', () => {
  let time=0;
  const queue=createCapacityQueue({cpuSlots:7,memoryMiB:10},{passingWindowMs:5,now:()=>time});
  const active=queue.acquire('active',{cpuSlots:4,memoryMiB:6});
  assert.equal(queue.acquire('head',{cpuSlots:6,memoryMiB:4}).state,'waiting-capacity');
  time=4;
  const short=queue.acquire('short',{cpuSlots:2,memoryMiB:3});
  assert.equal(short.state,'admitted');
  time=5;
  const tail={cpuSlots:1,memoryMiB:1};
  assert.equal(queue.acquire('tail',tail).state,'waiting-capacity');
  active.release();
  assert.equal(queue.acquire('tail',tail).state,'waiting-capacity');
  short.release();
  assert.equal(queue.acquire('tail',tail).state,'waiting-capacity');
  const head=queue.acquire('head',{cpuSlots:6,memoryMiB:4});
  assert.equal(head.state,'admitted');
  assert.equal(queue.acquire('tail',tail).state,'admitted');
});
