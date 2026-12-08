import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchdWorkflowPlist } from '../evals/macos-workflow-job.mjs';

test('the user job directly runs the portable host exactly once with escaped explicit paths', () => {
  const options={label:'org.agentstudio.workflow.checkpoint',plan:'/tmp/recipe.json',workspace:'/tmp/a & b',
    evidence:'/tmp/execution',logDir:'/tmp/log',node:'/usr/local/bin/node',home:'/Users/me',
    path:'/usr/local/bin:/usr/bin:/bin'};
  const plist=launchdWorkflowPlist(options);
  assert.match(plist,/<key>RunAtLoad<\/key><true\/>/);
  assert.match(plist,/<key>KeepAlive<\/key><false\/>/);
  assert.match(plist,/<key>ProgramArguments<\/key><array><string>\/usr\/local\/bin\/node<\/string>/);
  assert.match(plist,/<string>\/tmp\/a &amp; b<\/string>/);
  assert.match(plist,/<string>\/tmp\/execution<\/string>/);
  assert.doesNotMatch(plist,/\/bin\/(?:bash|sh)|StartInterval/);
  assert.throws(()=>launchdWorkflowPlist({...options,label:'other.service'}),/Invalid/);
  assert.throws(()=>launchdWorkflowPlist({...options,sessionId:'--last'}),/UUID/);
});
