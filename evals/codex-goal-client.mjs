import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { nativeEnvironment } from './native-process.mjs';

export function openCodexGoalClient({
  binary = 'codex', cwd, env = nativeEnvironment(), timeoutMs = 8_000, onEvent = () => {},
  onSpawn = () => {},
}) {
  const child = spawn(binary, ['app-server','--stdio','--enable','goals'], {
    cwd,env,detached:true,stdio:['pipe','pipe','ignore'],
  });
  const pending = new Map();
  let nextId = 0;
  let stopped = false;
  const lines = createInterface({input:child.stdout});
  let closed;
  const done = new Promise(resolve => { closed=resolve; });
  const fail = error => {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    fail(new Error('Native goal transport closed'));
    lines.close();
    closed();
  };
  child.once('error',() => fail(new Error('Native goal process failed')));
  child.once('close',stop);
  child.stdin.on('error',() => fail(new Error('Native goal input closed')));
  lines.on('line',line => {
    let msg;
    try { msg=JSON.parse(line); }
    catch { fail(new Error('Native goal transport sent invalid JSON')); return; }

    if (typeof msg.method === 'string') { onEvent(msg); return; }
    const call = pending.get(msg.id);
    if (!call) return;
    if (msg.error) call.reject(new Error('Native goal request failed: '+call.method+' ('+msg.error.code+')'));
    else if (!Object.hasOwn(msg,'result')) call.reject(new Error('Native goal response missing result: '+call.method));
    else call.resolve(msg.result);
  });
  if (child.pid !== undefined) onSpawn(child.pid);
  const send = value => {
    if (stopped) throw new Error('Native goal transport closed');
    child.stdin.write(JSON.stringify(value)+'\n');
  };
  async function call(method,params,{deadlineMs=timeoutMs}={}) {
    const id=++nextId;
    let timer;
    try {
      return await new Promise((resolve,reject) => {
        pending.set(id,{method,resolve,reject});
        timer=setTimeout(()=>reject(new Error('Native goal request timed out: '+method)),deadlineMs);
        send({id,method,params});
      });
    } finally { clearTimeout(timer); pending.delete(id); }
  }
  return {
    call,send,done,
    async initialize() {
      await call('initialize',{clientInfo:{name:'studio',version:'0.1'},capabilities:{experimentalApi:true}});
      send({method:'initialized'});
    },
    async close() {
      if (stopped) return done;
      child.stdin.end();
      const timer=setTimeout(()=>{
        try { if (child.pid !== undefined) process.kill(-child.pid,'SIGKILL'); }
        catch (e) { if (e.code !== 'ESRCH') child.kill('SIGKILL'); }
      },1_000);
      try { await done; } finally { clearTimeout(timer); }
    },
  };
}


export async function bindCodexGoal(client,{threadId,objective,tokenBudget}) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(threadId) ||
      typeof objective !== 'string' || !objective.trim() || objective.length > 3000 ||
      !Number.isSafeInteger(tokenBudget) || tokenBudget < 1)
    throw new Error('A Studio goal needs an exact native thread, objective, and token budget');
  const get = async () => (await client.call('thread/goal/get',{threadId})).goal;
  const current = await get();
  if (!current) {

    await client.call('thread/goal/set',{threadId,objective,tokenBudget,status:'paused'});
  }
  const goal = await get();
  if (goal?.objective !== objective || goal?.tokenBudget !== tokenBudget)
    throw new Error('Native goal does not match the Studio execution');
  return goal;
}
