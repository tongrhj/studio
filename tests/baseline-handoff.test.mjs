import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { prepareBaselineHandoff } from '../studio-jared/baseline-repair/handoff.mjs';

const cli=fileURLToPath(new URL('../studio-jared/baseline-repair/handoff.mjs',import.meta.url));
const session='11111111-2222-3333-4444-555555555555';
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'studio-baseline-handoff-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const baseline=join(root,'baseline');
  const candidate=join(root,'candidate');
  mkdirSync(baseline);
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const commit=(cwd,file)=>{
    writeFileSync(join(cwd,file),file);
    git(cwd,'add',file);
    git(cwd,'-c','user.email=test@example.invalid','-c','user.name=Test','commit','-qm',file);
    return git(cwd,'rev-parse','HEAD');
  };
  git(baseline,'init','-q');
  const base=commit(baseline,'base.txt');
  git(baseline,'worktree','add','--detach','-q',candidate,base);
  const proposed=commit(candidate,'feature.txt');
  const input={check:'render',signature:'wrong initial paint',
    base:{sha:base,result:'fail',receipt:'base.log'},
    candidate:{sha:proposed,result:'fail',receipt:'candidate.log'}};
  return {root,baseline,candidate,input,git,commit,output:join(root,'handoff')};
}

test('dispatch requires failing evidence for a separate clean baseline checkout',t=>{
  const f=setup(t);
  const opts={input:f.input,workspace:f.baseline,output:f.output};
  assert.throws(()=>prepareBaselineHandoff({...opts,workspace:f.candidate}),/reproduced base/);
  assert.throws(()=>prepareBaselineHandoff({...opts,output:join(f.baseline,'handoff')}),/outside/);
  assert.throws(()=>prepareBaselineHandoff({...opts,input:{...f.input,base:{...f.input.base,result:'pass'}}}),/separate failing/);
  const arguments1=prepareBaselineHandoff(opts);
  assert.deepEqual(prepareBaselineHandoff(opts),arguments1);
  assert.throws(()=>prepareBaselineHandoff({...opts,input:{...f.input,signature:'different'}}),/different workflow/);
  assert.equal(f.git(f.candidate,'rev-parse','HEAD'),f.input.candidate.sha);
});

test('a separate native session repairs the baseline while the PR team advances',async t=>{
  const f=setup(t);
  const execEnv={...process.env,HOME:f.root,PATH:f.root+':'+process.env.PATH};
  const handoff=join(f.root,'handoff.json');
  const start=join(f.root,'started');
  const release=join(f.root,'release');
  writeFileSync(handoff,JSON.stringify(f.input));
  writeFileSync(join(f.root,'codex'),[
    '#!'+process.execPath,
    "const fs=require('node:fs');const exec=require('node:child_process').execFileSync;",
    "const request=JSON.parse(fs.readFileSync(0,'utf8').split('Handoff evidence:\\n').at(-1));",
    'if(request.evidence.candidate.sha!=='+JSON.stringify(f.input.candidate.sha)+')process.exit(1);',
    'fs.writeFileSync('+JSON.stringify(start)+',process.cwd());',
    'console.log(JSON.stringify({type:"thread.started",thread_id:'+JSON.stringify(session)+'}));',
    'const timer=setInterval(()=>{if(!fs.existsSync('+JSON.stringify(release)+'))return;clearInterval(timer);',
    'fs.writeFileSync("repair.txt","repaired");exec("git",["add","repair.txt"]);',
    'exec("git",["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","repair"]);',
    'console.log(JSON.stringify({type:"turn.completed"}));},15);',
  ].join('\n'),{mode:0o700});
  const args=[cli,handoff,f.baseline,f.output];
  const child=new Promise((resolve,reject)=>execFile(process.execPath,args,
    {env:execEnv,timeout:15000},(error,out)=>error?reject(error):resolve(out)));
  child.catch(()=>{});
  try {
    for(let i=0;i<200&&!existsSync(start);i++) await delay(20);
    assert.equal(readFileSync(start,'utf8'),realpathSync(f.baseline));
    const candidateHead=f.commit(f.candidate,'pr-proof.txt');
    assert.notEqual(candidateHead,f.input.candidate.sha);
    assert.equal(existsSync(join(f.candidate,'repair.txt')),false);
    writeFileSync(release,'go');
    await child;
    assert.ok(existsSync(join(f.baseline,'repair.txt')));
    assert.equal(f.git(f.candidate,'rev-parse','HEAD'),candidateHead);
    const state=()=>JSON.parse(readFileSync(join(f.output,'execution','execution.json'),'utf8'));
    assert.equal(state().status,'complete');
    assert.equal(state().sessionId,session);
    execFileSync(process.execPath,args,{env:execEnv,timeout:10000});
    assert.equal(state().attempts.length,1);
  } finally {
    if(!existsSync(release)) writeFileSync(release,'go');
    await child.catch(()=>{});
  }
});
