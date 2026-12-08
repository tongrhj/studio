import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workflowVerifier } from '../evals/workflow-verifier.mjs';

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'studio-verifier-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const workspace=join(root,'checkout');
  await mkdir(workspace);
  return {file:join(root,'host.mjs'),workspace,evidence:join(root,'evidence'),receipt:{
    head:'0123456789012345678901234567890123456789',step:{id:'verify'},attempt:2
  }};
}

test('reporting leaves a slow verifier alive and binds observations to the attempt',async t=>{
  const {file,workspace,evidence,receipt}=await fixture(t);
  await writeFile(file,`setTimeout(()=>console.log(JSON.stringify({head:process.argv[3],status:'pass'})),240);`);
  const events=[];
  const adapter=await workflowVerifier(file,workspace,evidence,{progressIntervalSeconds:0.05,
    onProgress:event=>{events.push(event); if(events.length===1) throw Error('sink failed');}});
  assert.deepEqual(await adapter.verifyCandidate(receipt),{head:receipt.head,status:'pass'});
  assert.ok(events.length>=3);
  assert.ok(events.every(e=>e.type==='native.progress_due' && e.status==='process-running' &&
    e.head===receipt.head && e.step==='verify' && e.attempt===2));
});

test('oversized verifier output cannot pass and does not kill the verifier',async t=>{
  const {file,workspace,evidence,receipt}=await fixture(t);
  const done=join(evidence,'verifier-finished');
  await mkdir(evidence);
  await writeFile(file,`import {writeFileSync} from 'node:fs';
console.log('x'.repeat(140000));
setTimeout(()=>writeFileSync(${JSON.stringify(done)},'finished'),50);`);
  const adapter=await workflowVerifier(file,workspace,evidence);
  assert.equal((await adapter.verifyCandidate(receipt)).status,'unavailable');
  assert.equal(await readFile(done,'utf8'),'finished');
});
