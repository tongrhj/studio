import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { defaultProgressIntervalSeconds } from './harness-adapters.generated.mjs';
import { progressReporter } from './adapter-progress.mjs';
import { finished } from 'node:stream/promises';

const inheritedNames = [
  'HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'NO_COLOR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE',
  'CODEX_PROXY_CERT', 'CODEX_NETWORK_PROXY_ACTIVE', 'CODEX_CI',
];

export function nativeEnvironment(source = process.env, dependencyRoot) {
  const environment = Object.fromEntries(inheritedNames
    .filter(name => source[name] !== undefined).map(name => [name, source[name]]));
  if (dependencyRoot) environment.PATH = `${dependencyRoot}/bin:${environment.PATH ?? '/usr/bin:/bin'}`;
  return environment;
}


function claudeEvents(event) {
  if (event.type === 'system' && event.subtype === 'init')
    return [{type:'thread.started',thread_id:event.session_id,model:event.model}];
  if (event.type === 'assistant' && event.error)
    return [{type:'error',message:'Claude Code assistant reported an error'}];
  if (event.type === 'result') {
    if (event.is_error || event.subtype !== 'success')
      return [{type:'error',message:'Claude Code did not report success'}];
    return [{type:'turn.completed',usage:event.usage,session_id:event.session_id},
      {type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:event.result}}];
  }
  return [{type:'claude.'+event.type}];
}

export function parseNativeEvents(transcript, stream = 'codex') {
  const events = [];
  let malformedLines = 0;
  for (const line of transcript.split(/\r?\n/).filter(line => line.trim())) {
    try {
      const value=JSON.parse(line);
      if (!value || typeof value.type !== 'string') throw Error('Missing event type');
      events.push(...(stream==='claude-code' ? claudeEvents(value) : [value]));
    } catch { malformedLines += 1; }
  }
  if (stream==='claude-code') {
    const starts=events.filter(e=>e.type==='thread.started');
    const finishes=events.filter(e=>e.type==='turn.completed');
    if (finishes.length && (finishes.length!==1 || starts.length!==1 ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(starts[0].thread_id) ||
        starts[0].thread_id!==finishes[0].session_id))
      events.push({type:'error',message:'Claude Code final result is not bound to the initialized session'});
  }
  const commands = new Map();
  const messages = [];
  const errors = [];
  let usage = null;
  let model = null;
  for (const event of events) {
    if (typeof event.model === 'string') model = event.model;
    if (event.type === 'turn.completed' && event.usage) {
      usage ??= {};
      for (const [key, value] of Object.entries(event.usage))
        if (Number.isFinite(value)) usage[key] = (usage[key] ?? 0) + value;
    }
    if (event.type === 'error' || event.type === 'turn.failed')
      errors.push(event.message ?? event.error?.message ?? 'Native turn failed');
    const item = event.item;
    if (item?.type === 'command_execution') {
      const id = item.id ?? `unnamed-${commands.size}`;
      commands.set(id, { id, command: item.command, output: item.aggregated_output ?? '',
        exitCode: Number.isInteger(item.exit_code) ? item.exit_code : null, status: item.status });
    }
    if (event.type === 'item.completed' && item?.type === 'agent_message')
      messages.push({ text: item.text ?? '', phase: item.phase });
  }
  const finalMessages = messages.filter(message => message.phase === 'final_answer');
  return { events, commands: [...commands.values()], usage, model, errors, malformedLines,
    threadStarted: events.some(event => event.type === 'thread.started'),
    turnCompleted: events.some(event => event.type === 'turn.completed'),
    finalMessage: (finalMessages.at(-1) ?? messages.at(-1))?.text ?? '' };
}


export async function recordFinalMessage(parsed, destination) {
  await writeFile(destination, parsed.finalMessage, { flag: 'wx' });
  return parsed.finalMessage;
}


export async function captureProcess({ file, args, cwd, env, prompt, timeoutSeconds,
  stdoutPath, stderrPath, killGraceMs = 2_000, onSpawn, beforeSpawn, onProgress, progressIntervalSeconds }) {
  const stdout = createWriteStream(stdoutPath, { flags: 'wx' });
  const stderr = createWriteStream(stderrPath, { flags: 'wx' });
  await Promise.all([new Promise((resolve, reject) => stdout.once('open', resolve).once('error', reject)),
    new Promise((resolve, reject) => stderr.once('open', resolve).once('error', reject))]);
  let child;
  let timeout = false;
  let error = null;
  let progress;
  let timer;
  let forceTimer;
  const kill = signal => {
    try { process.kill(-child.pid, signal); } catch (failure) {
      if (failure.code !== 'ESRCH') error ??= failure.message;
    }
  };
  try {
    beforeSpawn?.();
    child = spawn(file, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    if (child.pid !== undefined) onSpawn?.(child.pid);
    child.stdout.pipe(stdout, { end: false });
    child.stderr.pipe(stderr, { end: false });
    child.stdin.on('error', failure => { if (failure.code !== 'EPIPE') error ??= failure.message; });
    child.stdin.end(prompt);
    if(onProgress) {
      const intervalSeconds=progressIntervalSeconds ?? defaultProgressIntervalSeconds;
      progress=progressReporter({intervalSeconds,emit:onProgress});
      const interval=intervalSeconds*1000;


      const observe=()=>{
        progress.tick('process-running');
        timer=setTimeout(observe,Math.max(1,Math.ceil(progress.remainingMs)));
      };
      timer=setTimeout(observe,Math.ceil(interval));
    } else timer = setTimeout(() => {
      timeout = true;
      kill('SIGTERM');
      forceTimer = setTimeout(() => kill('SIGKILL'), killGraceMs);
    }, timeoutSeconds * 1_000);
    const exit = await new Promise(resolve => {
      child.once('error', failure => { error = failure.message; });
      child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
    });
    return { ...exit, timeout, error, ...(progress?.error ? {progressError:progress.error} : {}) };
  } finally {
    clearTimeout(timer);
    clearTimeout(forceTimer);
    stdout.end();
    stderr.end();
    await Promise.all([finished(stdout), finished(stderr)]);
  }
}
