import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflowHost } from '../evals/workflow-host.mjs';

test('the separate host automatically re-enters a crashed workflow runner and waits for a live child',async ()=>{
  const sequence = [{exitCode:null,signal:'SIGKILL'},{exitCode:75,signal:null},{exitCode:0,signal:null}];
  const events = [];
  const result = await runWorkflowHost({execute:async()=>sequence.shift(),wait:async()=>{},onEvent:event=>events.push(event)});
  assert.equal(result.exitCode,0);
  assert.deepEqual(events,['runner-disappeared','previous-client-not-yet-safe']);
  assert.equal(sequence.length,0);
});

test('a normal verification failure or explicit termination does not cause a host retry',async ()=>{
  for (const end of [{exitCode:1,signal:null},{exitCode:null,signal:'SIGTERM'}]) {
    let attempts = 0;
    const result = await runWorkflowHost({execute:async()=>{ attempts += 1; return end; },wait:async()=>{}});
    assert.equal(attempts,1);
    assert.deepEqual(result,end);
  }
});

test('the host re-enters after an actual runner process is killed',async ()=>{
  const {spawn}=await import('node:child_process');
  const {mkdtempSync,existsSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const dir=mkdtempSync(join(tmpdir(),'studio-host-'));
  const marker=join(dir,'started');
  const code=`
    const fs=require('node:fs');
    if (!fs.existsSync(process.argv[1])) {
      fs.writeFileSync(process.argv[1],'first runner reached the step');
      process.kill(process.pid,'SIGKILL');
    }
  `;
  const events=[];
  try {
    const result=await runWorkflowHost({wait:async()=>{},onEvent:event=>events.push(event),
      execute:()=>new Promise((accept,reject)=>{
        const child=spawn(process.execPath,['-e',code,marker],{stdio:'ignore'});
        child.once('error',reject);
        child.once('close',(exitCode,signal)=>accept({exitCode,signal}));
      })});
    assert.equal(result.exitCode,0);
    assert.ok(existsSync(marker));
    assert.deepEqual(events,['runner-disappeared']);
  } finally {
    rmSync(dir,{force:true,recursive:true});
  }
});

test('resilient host waits through crashes and verification capacity without ending the task',async()=>{
  const results=[...Array.from({length:5},()=>({exitCode:null,signal:'SIGHUP'})),
    ...Array.from({length:34},()=>({exitCode:76})),{exitCode:0}];
  const events=[];
  const r=await runWorkflowHost({restarts:null,checks:null,execute:async()=>results.shift(),
    wait:async()=>{},onEvent:event=>events.push(event)});
  assert.equal(r.exitCode,0);
  assert.equal(events.filter(e=>e==='runner-disappeared').length,5);
  assert.equal(events.filter(e=>e==='verification-waiting-capacity').length,34);
});
