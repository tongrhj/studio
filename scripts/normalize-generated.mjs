import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function normalizeGenerated(root) {
  const relative = '.pi/extensions/agent-studio.ts';
  const output = resolve(root, relative);
  const manifestPath = resolve(root, '.everyharness/manifest.json');
  const before = await readFile(output, 'utf8');
  const after = before.replace(/^(?:\/\/[^\n]*\n)+\n?/, '');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!manifest.files?.[relative]) throw new Error('Generated extension is not tracked');
  const sha256 = createHash('sha256').update(after).digest('hex');
  if (after !== before) await writeFile(output, after);
  if (manifest.files[relative].sha256 !== sha256) {
    manifest.files[relative].sha256 = sha256;
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 3) throw new Error('Pass the generated plugin directory');
  await normalizeGenerated(resolve(process.argv[2]));
}
