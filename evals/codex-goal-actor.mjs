import { setTimeout as delay } from 'node:timers/promises';
import { progressReporter } from './adapter-progress.mjs';
import { bindCodexGoal,openCodexGoalClient } from './codex-goal-client.mjs';

export async function runCodexGoalStep({
  binary,cwd,sessionId,prompt,goal,autoReview,onSpawn,beforeSpawn,record,
  progressIntervalSeconds,wait=delay,now=Date.now,open=openCodexGoalClient,requestYield=()=>false,
}) {
  let threadId, started, latest, idleSince, blockedByRequest=false;
  const incompleteGoal = state => ['paused','blocked','budgetLimited','usageLimited'].includes(state)
    ? state : state == null ? 'missing' : 'unknown';
  let nativeGoalStatus;
  const turns=new Map();
  const receive = msg => {
    const {method,params}=msg;
    if (msg.id !== undefined) {
      blockedByRequest=true;
      client.send({id:msg.id,error:{code:-32601,message:'Studio does not broker interactive requests'}});
      return;
    }
    if (params?.threadId!==threadId) return;
    if (method==='thread/tokenUsage/updated')
      record({type:'native.token_usage',turn_id:params.turnId,usage:params.tokenUsage});
    if (method==='turn/started') { latest=params.turn.id; idleSince=undefined; }
    if (method==='turn/completed') {
      latest=params.turn.id;
      turns.set(latest,params.turn);
    }
    if (method==='thread/status/changed' && params.status.type!=='idle') idleSince=undefined;
    if (method==='item/completed' && params.item?.type==='agentMessage')
      record({type:'item.completed',item:{type:'agent_message',text:params.item.text,phase:params.item.phase}});
  };
  const connect=()=>{
    beforeSpawn?.();
    return open({binary,cwd,onSpawn,onEvent:receive});
  };
  let client=connect();
  try {
    await client.initialize();
    const policy={cwd,sandbox:'workspace-write',approvalPolicy:autoReview?'on-request':'never',
      ...(autoReview ? {approvalsReviewer:'auto_review'} : {})};


    const resume=()=>client.call('thread/resume',{...policy,threadId:sessionId},{deadlineMs:60_000});
    let attachment;
    if (sessionId) {
      try { attachment=await resume(); }
      catch (error) {
        if (blockedByRequest || error.message!=='Native goal request timed out: thread/resume') throw error;
        await client.close();
        record({type:'native.resume_retry',thread_id:sessionId});
        client=connect();
        await client.initialize();
        attachment=await resume();
      }
    } else attachment=await client.call('thread/start',{...policy,ephemeral:false});
    const {thread}=attachment;
    threadId=thread.id;
    if (sessionId && threadId!==sessionId) throw Error('Native goal resumed a different thread');
    record({type:'thread.started',thread_id:threadId});
    const current=await bindCodexGoal(client,{...goal,threadId});
    async function readThread() {
      const {thread}=await client.call('thread/read',{threadId,includeTurns:false});
      return thread.status.type;
    }
    if (current.status==='budgetLimited' || current.status==='usageLimited') {
      nativeGoalStatus=incompleteGoal(current.status);
      throw Error('Native goal budget or usage exhausted');
    }
    if (await readThread()!=='idle' || current.status==='active')
      throw Error('Native goal is already active; do not start a competing turn');
    const {turn}=await client.call('turn/start',{threadId,input:[{type:'text',text:prompt,text_elements:[]}]});
    started=turn.id;
    latest??=started;
    record({type:'turn.started',turn_id:started});

    if (!turns.has(started) && await readThread()==='active')
      await client.call('thread/goal/set',{threadId,status:'active'});
    const progress=progressReporter({intervalSeconds:progressIntervalSeconds,now,
      emit:event=>record({...event,turn_id:latest})});
    while (true) {
      if (blockedByRequest) throw Error('Native turn requested an unsupported interactive action');
      const status=await readThread();
      const turnResult=turns.get(latest);
      if (status==='systemError' || turnResult && turnResult.status!=='completed')
        throw Error('Native goal turn did not complete');
      if (status==='idle' && turns.has(started) && turnResult) {
        idleSince??=now();
        if (now()-idleSince>=500) {
          const {goal:after}=await client.call('thread/goal/get',{threadId});
          if (after?.status==='usageLimited' || after?.status==='budgetLimited') {
            nativeGoalStatus=incompleteGoal(after.status);
            throw Error('Native goal budget or usage exhausted');
          }
          if (goal.completion === 'native' && after?.status !== 'complete') {
            if (after?.status !== 'active') {
              nativeGoalStatus=incompleteGoal(after?.status);
              throw Error('Native goal did not reach completion: '+nativeGoalStatus);
            }

            progress.tick('idle');
            await wait(100);
            continue;
          }
          if (after?.status==='active') await client.call('thread/goal/set',{threadId,status:'paused'});
          if (await readThread()!=='idle') { idleSince=undefined; continue; }
          record({type:'turn.completed',turn_id:latest});
          return {exitCode:0,signal:null,timeout:false,error:null,...(progress.error ? {progressError:progress.error} : {})};
        }
      } else idleSince=undefined;
      if (progress.tick(status)) {
        const {goal:liveGoal}=await client.call('thread/goal/get',{threadId});
        if (liveGoal?.status==='budgetLimited' || liveGoal?.status==='usageLimited') {
          nativeGoalStatus=incompleteGoal(liveGoal.status);
          throw Error('Native goal budget or usage exhausted');
        }
      }
      if (await requestYield({threadId,turnId:latest,status})) break;
      await wait(100);
    }


    const {goal:beforeYield}=await client.call('thread/goal/get',{threadId});
    if (beforeYield?.status==='usageLimited' || beforeYield?.status==='budgetLimited') {
      nativeGoalStatus=incompleteGoal(beforeYield.status);
      throw Error('Native goal budget or usage exhausted');
    }
    if (beforeYield?.status==='active')
      await client.call('thread/goal/set',{threadId,status:'paused'});
    let status=await readThread();
    if (status==='active' && latest && !turns.has(latest)) {
      await client.call('turn/interrupt',{threadId,turnId:latest});
      for (let attempts=0; attempts<30 && status==='active'; attempts++) {
        await wait(200);
        status=await readThread();
      }
    }
    const {goal:afterYield}=await client.call('thread/goal/get',{threadId});
    if (status!=='idle' || afterYield?.status!=='paused')
      throw Error('Native handoff could not verify an idle paused goal');
    if (goal.completion !== 'native' && turns.get(latest)?.status==='completed') {
      record({type:'turn.completed',turn_id:latest});
      return {exitCode:0,signal:null,timeout:false,error:null,...(progress.error ? {progressError:progress.error} : {})};
    }
    record({type:'native.time_slice_yield',turn_id:latest});
    return {exitCode:null,signal:null,timeout:true,recoverableYield:true,error:null};
  } catch (error) {
    const known = error.message?.startsWith('Native ') || error.message?.startsWith('A Studio goal ');
    record({type:'error',message:known ? error.message : 'Native goal step failed'});
    return {exitCode:1,signal:null,timeout:false,error:'Native goal step did not settle',
      ...(nativeGoalStatus ? {nativeGoalStatus} : {})};
  } finally { await client.close(); }
}
