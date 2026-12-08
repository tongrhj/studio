import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCodexGoalStep } from '../evals/codex-goal-actor.mjs';

const threadId='11111111-2222-3333-4444-555555555555';
const goal={objective:'Verify the candidate locally.',tokenBudget:4096};

function simulated({peer=false,budget=false,continuation=false,stall=false,interruptStalls=false}={}) {
  const calls=[];
  let bound=peer ? {...goal,status:'active'} : null;
  let inProgress=peer;
  let emit;
  let passiveReads=0;
  let nativeContinued=false;
  let ended=false;
  const complete = id => {
    emit({method:'turn/completed',params:{threadId,turn:{id,status:'completed'}}});
    emit({method:'thread/status/changed',params:{threadId,status:{type:'idle'}}});
    inProgress=false;
  };
  const open=({onEvent})=>{
    emit=onEvent;
    return {async initialize(){},send(){},async close(){ended=true;},async call(method,args){
      calls.push([method,args]);
      if (method==='thread/start'||method==='thread/resume') return {thread:{id:threadId}};
      if (method==='thread/goal/get') return {goal:bound};
      if (method==='thread/goal/set') {
        bound={...bound,...args};
        if(args.status==='active') {
          if (stall) return {goal:bound};
          if (budget) bound.status='budgetLimited';
          complete('first');
          if (continuation) {
            nativeContinued=true;
            inProgress=true;
            onEvent({method:'turn/started',params:{threadId,turn:{id:'second'}}});
          }
        }
        return {goal:bound};
      }
      if (method==='turn/start') {
        inProgress=true;
        onEvent({method:'turn/started',params:{threadId,turn:{id:'first'}}});
        return {turn:{id:'first'}};
      }
      if (method==='turn/interrupt') {
        if (!interruptStalls) {
          inProgress=false;
          emit({method:'turn/completed',params:{threadId,turn:{id:args.turnId,status:'interrupted'}}});
        }
        return {};
      }
      if (method==='thread/read') {
        if (nativeContinued && ++passiveReads===3) complete('second');
        return {thread:{status:{type:inProgress?'active':'idle'}}};
      }
      throw Error('Unexpected method '+method);
    }};
  };
  return {open,calls,ended:()=>ended,finish:()=>complete('first')};
}

test('first turn activates the bound goal without resetting budget; native continuation settles before host advances',async ()=>{
  const f=simulated({continuation:true});
  const events=[];
  const r=await runCodexGoalStep({goal,open:f.open,record:e=>events.push(e),autoReview:true});
  assert.equal(r.exitCode,0);
  assert.equal(f.ended(),true);
  assert.equal(f.calls.filter(([m])=>m==='turn/start').length,1);
  assert.deepEqual(f.calls[0][1],{cwd:undefined,sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'auto_review',ephemeral:false});
  assert.deepEqual(f.calls.filter(([m])=>m==='thread/goal/set').map(([,p])=>p),[
    {threadId,...goal,status:'paused'},{threadId,status:'active'},{threadId,status:'paused'},
  ]);
  assert.equal(events.at(-1).turn_id,'second');
});

test('an active peer or exhausted goal never passes verification',async ()=>{
  for (const options of [{peer:true},{budget:true}]) {
    const f=simulated(options);
    const events=[];
    const r=await runCodexGoalStep({goal,sessionId:threadId,open:f.open,record:e=>events.push(e)});
    assert.equal(r.exitCode,1);
    assert.equal(events.some(e=>e.type==='turn.completed'),false);
    assert.equal(f.calls.filter(([m])=>m==='turn/start').length,options.peer?0:1);
    assert.equal(f.ended(),true);
  }
});

test('explicit handoff yields only after the owned turn is idle and the goal paused',async ()=>{
  for(const interruptStalls of [false,true]){
    const f=simulated({stall:true,interruptStalls});
    const events=[];
    let time=0;
    const result=await runCodexGoalStep({goal,open:f.open,record:e=>events.push(e),
      progressIntervalSeconds:1,now:()=>time,wait:async ms=>{time+=ms;},requestYield:()=>time>=1100});
    assert.equal(result.recoverableYield===true,!interruptStalls);
    assert.equal(events.some(e=>e.type==='native.time_slice_yield'),!interruptStalls);
    assert.equal(events.some(e=>e.type==='turn.completed'),false);
    assert.deepEqual(f.calls.find(([m])=>m==='turn/interrupt')?.[1],{threadId,turnId:'first'});
    assert.equal(f.calls.filter(([m,p])=>m==='thread/goal/set'&&p.status==='paused').length,2);
    assert.equal(f.ended(),true);
  }
});

test('wall-clock checkpoints report a healthy turn without interrupting or duplicating it',async ()=>{
  const f=simulated({stall:true});
  const events=[];
  let time=0;
  const r=await runCodexGoalStep({goal,open:f.open,record:e=>events.push(e),
    progressIntervalSeconds:1,now:()=>time,wait:async ms=>{time+=ms;if(time===3400)f.finish();}});
  assert.equal(r.exitCode,0);
  assert.equal(f.calls.filter(([m])=>m==='turn/start').length,1);
  assert.equal(f.calls.some(([m])=>m==='turn/interrupt'),false);
  assert.deepEqual(events.filter(e=>e.type==='native.progress_due').map(e=>e.elapsedSeconds),[1,2,3]);
  assert.equal(events.at(-1).type,'turn.completed');
});

test('resume timeout closes its transport before retrying the exact session; never repeats a turn',async ()=>{
  for (const failsTwice of [false,true]) {
    const fixture=simulated();
    const events=[];
    const order=[];
    let attempts=0;
    const open=options=>{
      const number=++attempts;
      const connection=fixture.open(options);
      const call=connection.call;
      const close=connection.close;
      return {...connection,async close(){order.push(['close',number]);return close();},
        async call(method,params,options){
          if (method==='thread/resume') {
            order.push(['resume',number,params.threadId,options.deadlineMs]);
            if (number===1 || failsTwice) throw Error('Native goal request timed out: thread/resume');
          }
          return call(method,params);
        }};
    };
    const result=await runCodexGoalStep({goal,sessionId:threadId,open,record:e=>events.push(e)});
    assert.deepEqual(order,[['resume',1,threadId,60000],['close',1],
      ['resume',2,threadId,60000],['close',2]]);
    assert.equal(result.exitCode,failsTwice?1:0);
    assert.equal(fixture.calls.filter(([m])=>m==='turn/start').length,failsTwice?0:1);
    assert.equal(events.filter(e=>e.type==='native.resume_retry').length,1);
  }
});

test('native completion does not pause or nudge Codex during an idle gap between turns',async ()=>{
  const f=simulated();
  const events=[];
  let time=0;
  let deliver;
  const open=opts=>{
    const client=f.open(opts);
    deliver=opts.onEvent;
    return {...client,async call(method,args,options){
      const result=await client.call(method,args,options);
      if(method==='thread/goal/get' && time>=1900)
        return {goal:{...result.goal,status:'complete'}};
      return result;
    }};
  };
  const r=await runCodexGoalStep({goal:{...goal,completion:'native'},open,record:e=>events.push(e),
    progressIntervalSeconds:1,now:()=>time,wait:async ms=>{
      time+=ms;
      if(time===1800) {
        deliver({method:'turn/started',params:{threadId,turn:{id:'second'}}});
        deliver({method:'turn/completed',params:{threadId,turn:{id:'second',status:'completed'}}});
      }
    }});
  assert.equal(r.exitCode,0);
  assert.equal(f.calls.filter(([m])=>m==='turn/start').length,1);
  assert.equal(f.calls.filter(([m,p])=>m==='thread/goal/set'&&p.status==='paused').length,1);
  assert.equal(events.some(e=>e.type==='native.progress_due'),true);
  assert.equal(events.at(-1).turn_id,'second');
});

test('native blocked status does not become a verification-ready turn',async ()=>{
  const f=simulated();
  const events=[];
  let time=0;
  const open=opts=>{
    const client=f.open(opts);
    return {...client,async call(method,args,options){
      const result=await client.call(method,args,options);
      return method==='thread/goal/get' && time>=500
        ? {goal:{...result.goal,status:'blocked'}} : result;
    }};
  };
  const r=await runCodexGoalStep({goal:{...goal,completion:'native'},open,record:e=>events.push(e),
    now:()=>time,wait:async ms=>{time+=ms;}});
  assert.equal(r.exitCode,1);
  assert.match(events.at(-1).message,/blocked/);
  assert.equal(events.some(e=>e.type==='turn.completed'),false);
});

test('a native pause stays incomplete and its reason survives the actor receipt', async ()=>{
  for (const status of ['paused','blocked','budgetLimited','usageLimited','unrecognized']) {
    const f=simulated();
    const events=[];
    let time=0;
    const open=options=>{
      const client=f.open(options);
      return {...client,async call(method,args){
        const result=await client.call(method,args);
        if (method==='thread/goal/get' && time>=500)
          return {goal:{...result.goal,status}};
        return result;
      }};
    };
    const r=await runCodexGoalStep({goal:{...goal,completion:'native'},open,record:e=>events.push(e),
      now:()=>time,wait:async ms=>{time+=ms;}});
    assert.equal(r.exitCode,1);
    assert.equal(r.nativeGoalStatus,status==='unrecognized' ? 'unknown' : status);
    assert.equal(events.some(e=>e.type==='turn.completed'),false);
    assert.equal(f.calls.filter(([m])=>m==='turn/start').length,1);
    assert.equal(f.ended(),true);
  }
});
