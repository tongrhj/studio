import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync,mkdtempSync,writeFileSync,symlinkSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWorkflowDefinition } from '../evals/workflow-definition.mjs';
import { actorPrompt } from '../evals/workflow-actor.mjs';

test('the example composes an editable task, workflow, steps and prompt',()=>{
  const {spec,plan}=loadWorkflowDefinition(new URL('../studio-jared/plan.json',import.meta.url));
  assert.equal(spec.harness,'codex');
  assert.equal(spec.options.nativeGoal.completion,'native');
  assert.deepEqual(plan.steps.map(step=>step.id),['deliver']);
  assert.equal(plan.scopeRetries,0);
  assert.equal(plan.verification,undefined,'Studio-Jared does not route agent work through verification');
  assert.match(plan.steps[0].instruction,/You own the approach/);
  assert.match(plan.steps[0].instruction,/independently passed on the exact commit/);
  const prompt=actorPrompt({...spec,steps:[plan.steps[0].instruction],execution:{verificationFeedback:{feedback:'failing evidence'}}});
  assert.match(prompt,/failing evidence/);
  assert.doesNotMatch(prompt,/repair step|hand off|before handing off/i);
});

test('file-backed prompt content is explicit and a manifest cannot read outside its folder',t=>{
  const root=mkdtempSync(join(tmpdir(),'studio-definition-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const files=join(root,'files');
  mkdirSync(files);
  const path=join(files,'plan.json');
  const write=(file,data)=>writeFileSync(file,JSON.stringify(data));
  const spec={task:'T',outcome:'O',harness:'codex'};
  const plan={steps:[{id:'edit',instructionFile:'step.md'}]};
  write(path,{spec,plan});
  writeFileSync(join(files,'step.md'),'  User-led change\n');
  const v=loadWorkflowDefinition(path);
  assert.equal(actorPrompt({...v.spec,steps:[v.plan.steps[0].instruction]}),'  User-led change\n');
  const outside=join(root,'outside.md');
  writeFileSync(outside,'Not part of the workflow');
  symlinkSync(outside,join(files,'link.md'));
  for (const ref of ['../outside.md','link.md',outside]) {
    write(path,{spec:{...spec,promptTemplateFile:ref},plan});
    assert.throws(()=>loadWorkflowDefinition(path),/definition directory|relative workflow file/);
  }
});
