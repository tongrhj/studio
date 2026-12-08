import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export async function inspectSkills(projectRoot) {
  const root = resolve(projectRoot, 'plugin/skills');
  const limits = JSON.parse(await readFile(resolve(projectRoot, 'quality.json'), 'utf8'));
  const files = (await readdir(root, { recursive: true })).filter(p => p.endsWith('.md')).sort();
  const errors = [], metrics = [], edges = new Map();
  const entries = files.filter(p => basename(p) === 'SKILL.md');
  for (const file of files) {
    const text = await readFile(resolve(root, file), 'utf8');
    const entry = basename(file) === 'SKILL.md';
    const isRouter = file === `${limits.router.name}/SKILL.md`;
    const budget = entry ? (isRouter ? limits.router : limits.entry) : limits.reference;
    const count = { lines: text.trimEnd().split('\n').length, words: text.trim().split(/\s+/u).length, bytes: Buffer.byteLength(text) };
    metrics.push({ file, ...count });
    for (const key of ['lines', 'words', 'bytes']) {
      if (count[key] > budget[key]) errors.push(`${file}: ${count[key]} ${key} exceeds configured ${budget[key]}`);
    }
    if (entry) {
      const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/u);
      if (!match) errors.push(`${file}: missing YAML frontmatter`);
      else {
        try {
          const data = parse(match[1], { uniqueKeys: true });
          if (data.name !== basename(dirname(file))) errors.push(`${file}: name must match skill directory`);
          if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(data.name ?? '')) errors.push(`${file}: invalid skill name`);
          if (Object.keys(data).some(k => !['name', 'description'].includes(k))) errors.push(`${file}: use portable name/description frontmatter only`);
          if (typeof data.description !== 'string' || !data.description.startsWith(limits.description.prefix)) errors.push(`${file}: description must begin '${limits.description.prefix}'`);
          if ((data.description?.length ?? 0) > limits.description.characters) errors.push(`${file}: description exceeds ${limits.description.characters} characters`);
        } catch (error) { errors.push(`${file}: ${error.message}`); }
      }
    }
    const links = [];

    const prose = text.replace(/```[\s\S]*?```/gu, '');
    for (const match of prose.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/gu)) {
      const href = match[1].split('#')[0];
      if (!href || /^[a-z][a-z\d+.-]*:/iu.test(href)) continue;
      const target = resolve(dirname(resolve(root, file)), href);
      if (!target.startsWith(root + sep)) { errors.push(`${file}: runtime link escapes portable skill tree: ${href}`); continue; }
      try {
        const actual = await realpath(target);
        if (!actual.startsWith(root + sep)) errors.push(`${file}: link resolves outside skill tree: ${href}`);
        if (!(await stat(actual)).isFile()) errors.push(`${file}: expected file link: ${href}`);
        links.push(relative(root, target));
      } catch { errors.push(`${file}: missing relative target: ${href}`); }
    }
    edges.set(file, links);
  }
  const router = `${limits.router.name}/SKILL.md`;
  if (!entries.includes(router)) errors.push(`Missing router: ${router}`);
  for (const entry of entries) {
    if (entry !== router && !edges.get(router)?.includes(entry)) errors.push(`${router}: missing direct index link to ${entry}`);
  }
  const reachable = new Set(entries), queue = [...entries];
  while (queue.length) for (const next of edges.get(queue.shift()) ?? []) {
    if (!reachable.has(next)) { reachable.add(next); queue.push(next); }
  }
  for (const file of files) if (!reachable.has(file)) errors.push(`${file}: orphan reference; link it from an entrypoint`);
  const coverage = JSON.parse(await readFile(resolve(projectRoot, 'evals/coverage.json'), 'utf8'));
  for (const entry of entries) if (!(coverage[basename(dirname(entry))]?.length)) errors.push(`${entry}: no behavioral evaluation mapping`);
  return { errors, metrics };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await inspectSkills(resolve(import.meta.dirname, '..'));
  for (const metric of result.metrics) console.log(`${metric.file}: ${metric.lines} lines, ${metric.words} words, ${metric.bytes} bytes`);
  for (const error of result.errors) console.error(error);
  console.log(`${result.metrics.length} Markdown files; ${result.errors.length} structural errors.`);
  if (result.errors.length) process.exitCode = 1;
}
