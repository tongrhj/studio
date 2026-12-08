import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindCodexGoal,openCodexGoalClient } from '../evals/codex-goal-client.mjs';

const spec = {
  threadId:'11111111-2222-3333-4444-555555555555',
  objective:'Finish the assigned work; leave the exact verification outcome to Studio.',
  tokenBudget:2048,
};

test('native goal is read back, starts paused, and is not replaced on resume', async () => {
  let goal;
  const calls=[];
  const client={async call(method,params) {
    calls.push(method);
    if (method.endsWith('/set')) goal={...params};
    return {goal};
  }};
  assert.equal((await bindCodexGoal(client,spec)).status,'paused');
  assert.equal((await bindCodexGoal(client,spec)).tokenBudget,2048);
  await assert.rejects(bindCodexGoal(client,{...spec,objective:'another task'}),/does not match/);
  assert.equal(calls.filter(x=>x.endsWith('/set')).length,1);
});

test('native goal binding survives a real signed-out app-server restart without sending a turn',
  {skip:!process.env.STUDIO_CODEX_BINARY},async t=>{
    const cwd=await mkdtemp(join(tmpdir(),'studio-codex-goal-'));
    t.after(()=>rm(cwd,{recursive:true,force:true}));
    const options={binary:process.env.STUDIO_CODEX_BINARY,cwd,
      env:{HOME:cwd,CODEX_HOME:cwd,PATH:process.env.PATH}};
    let client=openCodexGoalClient(options);
    let threadId;
    try {
      await client.initialize();
      const r=await client.call('thread/start',{cwd,sandbox:'read-only',approvalPolicy:'never',ephemeral:false});
      threadId=r.thread.id;
      assert.equal((await bindCodexGoal(client,{...spec,threadId})).status,'paused');
    } finally { await client.close(); }
    client=openCodexGoalClient(options);
    try {
      await client.initialize();
      assert.equal((await bindCodexGoal(client,{...spec,threadId})).status,'paused');
    } finally { await client.close(); }
  });
