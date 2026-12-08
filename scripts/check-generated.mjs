import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { normalizeGenerated } from './normalize-generated.mjs';

const project = resolve(import.meta.dirname, '..');
const source = join(project, 'plugin');
const temporary = await mkdtemp(join(tmpdir(), 'studio-generation-'));
const generated = join(temporary, 'plugin');
try {
  await cp(source, generated, { recursive: true });
  const cli = join(project, 'node_modules/everyharness/dist/cli.js');
  execFileSync(process.execPath, [cli, 'validate', '--dir', source], { stdio: 'pipe' });
  execFileSync(process.execPath, [cli, 'generate', '--dir', generated], { stdio: 'pipe' });
  await normalizeGenerated(generated);
  const manifestPath = '.everyharness/manifest.json';
  const oldManifest = JSON.parse(await readFile(join(source, manifestPath), 'utf8'));
  const newManifest = JSON.parse(await readFile(join(generated, manifestPath), 'utf8'));
  const paths = new Set([...Object.keys(oldManifest.files), ...Object.keys(newManifest.files), manifestPath]);
  const changed = [];
  for (const path of paths) {
    try {
      const a = await readFile(join(source, path));
      const b = await readFile(join(generated, path));
      if (!a.equals(b)) changed.push(path);
      else if (process.platform !== 'win32' && ((await stat(join(source, path))).mode & 0o111) !== ((await stat(join(generated, path))).mode & 0o111)) changed.push(path);
    } catch { changed.push(path); }
  }
  if (changed.length) throw new Error(`Generated output is stale: ${changed.join(', ')}. Run npm run generate.`);
  console.log(`EveryHarness output matches fresh generation (${paths.size} files checked).`);
} finally { await rm(temporary, { recursive: true, force: true }); }
