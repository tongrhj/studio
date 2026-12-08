import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishVerifiedDraft } from '../evals/draft-publication.mjs';

const target={repository:'org/repo',headRepository:'org/repo',head:'agent/example',base:'main',sha:'a'.repeat(40)};
const draft={...target,state:'open',draft:true,number:7,url:'https://example.invalid/org/repo/pull/7'};
function directory(t) {
  const path=mkdtempSync(join(tmpdir(),'studio-pr-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}

test('accepted draft with lost receipt is adopted on restart, never submitted twice',async t=>{
  const dir=directory(t);
  let created=0, visible=false, remote=[];
  const environment={directory:dir,target,authorize:async intent=>intent.sha===target.sha,
    lookup:async()=>visible ? [...remote] : [],create:async()=>{
      assert.equal(JSON.parse(readFileSync(join(dir,'draft-operation.json'),'utf8')).status,'submitting');
      created += 1; remote.push(draft);
      throw new Error('fixture drops create response');
    }};
  assert.equal((await publishVerifiedDraft(environment)).status,'awaiting-readback');
  assert.equal((await publishVerifiedDraft(environment)).status,'awaiting-readback');
  visible=true;
  const receipt=await publishVerifiedDraft(environment);
  assert.equal(receipt.status,'complete');
  assert.equal(receipt.number,7);
  assert.equal((await publishVerifiedDraft(environment)).url,draft.url);
  assert.equal(created,1);
  assert.equal(remote.length,1);
});

test('wrong SHA, non-draft, and multiple exact matches cannot become a receipt',async t=>{
  for (const entries of [[{...draft,sha:'b'.repeat(40)}],[{...draft,draft:false}],[draft,{...draft,number:8}]]) {
    const result=await publishVerifiedDraft({directory:directory(t),target,authorize:async()=>true,
      lookup:async()=>entries,create:async()=>assert.fail('cannot blindly create')});
    assert.equal(result.reason,'conflicting-pull-request');
  }
});

test('no independent authorization means no reads or writes to the publisher',async t=>{
  const result=await publishVerifiedDraft({directory:directory(t),target,authorize:async()=>false,
    lookup:async()=>assert.fail('not authorized'),create:async()=>assert.fail('not authorized')});
  assert.equal(result.status,'blocked');
});

test('a missing ref or mutable SHA is refused before remote lookup',async t=>{
  for (const input of [{...target,head:undefined},{...target,sha:'HEAD'}]) {
    await assert.rejects(publishVerifiedDraft({directory:directory(t),target:input,
      authorize:async()=>assert.fail('invalid identity')}),/exact repository/);
  }
});
