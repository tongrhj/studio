import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspectSkills } from '../scripts/lint-skills.mjs';

test('source constraints reject oversized prose, broken portability, and orphan references', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'studio-constraints-'));
  const project = resolve(import.meta.dirname, '..');
  try {
    await cp(join(project, 'plugin/skills'), join(fixture, 'plugin/skills'), { recursive: true });
    await cp(join(project, 'quality.json'), join(fixture, 'quality.json'));
    await mkdir(join(fixture, 'evals'));
    await cp(join(project, 'evals/coverage.json'), join(fixture, 'evals/coverage.json'));
    const skill = join(fixture, 'plugin/skills/studio-author-workflow/SKILL.md');
    await writeFile(skill, await readFile(skill, 'utf8') + '\n' + 'unnecessary '.repeat(1000) + '\n[host-only dependency](../../../outside.md)\n');
    await writeFile(join(fixture, 'plugin/skills/studio/references/unindexed.md'), '# Unreachable detail\n');
    const { errors } = await inspectSkills(fixture);
    assert.ok(errors.some(error => error.includes('words exceeds')));
    assert.ok(errors.some(error => error.includes('escapes portable skill tree')));
    assert.ok(errors.some(error => error.includes('orphan reference')));
  } finally { await rm(fixture, { recursive: true, force: true }); }
});
