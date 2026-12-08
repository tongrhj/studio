import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateCandidateScope, inspectCandidateScope } from '../evals/candidate-scope.mjs';

test('protected paths are exact components and cannot be escaped with relative traversal', () => {
  const policy = {protectedPaths:['ops/queue','db/legacy.sql']};
  assert.deepEqual(evaluateCandidateScope(['ops/queue-tools/README','ops/queue/send.mjs','db/legacy.sql'],policy), {
    status:'out-of-scope',changedPathCount:3,violations:['db/legacy.sql','ops/queue/send.mjs'],
  });
  assert.equal(evaluateCandidateScope(['ops/queue-tools/README'],policy).status,'in-scope');
  assert.throws(() => evaluateCandidateScope([],{protectedPaths:['../secrets']}),/repository-relative/);
});

test('an exact-commit receipt checks a protected file even when it is moved out of scope', () => {
  const cwd = mkdtempSync(join(tmpdir(),'studio-scope-'));
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const commit = message => git('-c','user.email=fixture@example.invalid','-c','user.name=Fixture','commit','--no-gpg-sign','-qm',message);
  try {
    git('init','-q');
    writeFileSync(join(cwd,'protected queue.js'),'sample\n');
    git('add','--all'); commit('base');
    const base = git('rev-parse','HEAD');
    renameSync(join(cwd,'protected queue.js'),join(cwd,'replacement.js'));
    git('add','--all'); commit('candidate');
    const head = git('rev-parse','HEAD');
    assert.deepEqual(inspectCandidateScope({workspace:cwd,base,head,policy:{protectedPaths:['protected queue.js']}}),{
      base,head,status:'out-of-scope',changedPathCount:2,violations:['protected queue.js'],
    });
    assert.throws(() => inspectCandidateScope({workspace:cwd,base,head:'HEAD'}),/exact/);
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
});
