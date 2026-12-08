import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const labelPattern = /^org\.agentstudio\.workflow\.[a-z0-9-]{1,64}$/;
const required = name => { if (!name) throw new Error('Missing workflow path'); return resolve(name); };
const xmlText = value => {
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(value)) throw new Error('Invalid launchd configuration text');
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
};
const string = value => '<string>'+xmlText(value)+'</string>';

export function launchdWorkflowPlist({label,plan,workspace,evidence,logDir,
  node=process.execPath,home=process.env.HOME,path=process.env.PATH,sessionId,verifier}) {
  if (typeof label!=='string' || !labelPattern.test(label)) throw new Error('Invalid Studio launchd job label');
  if (!home || !path) throw new Error('Missing user runtime paths');
  if (sessionId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId))
    throw new Error('Resume requires a native session UUID');
  const args = [required(node),resolve(import.meta.dirname,'workflow-host.mjs'),
    required(plan),required(workspace),required(evidence),...(sessionId ? [sessionId] : []),
    ...(verifier ? ['--verifier='+required(verifier)] : [])];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n' +
    '<key>Label</key>'+string(label)+'\n' +
    '<key>ProgramArguments</key><array>'+args.map(string).join('')+'</array>\n' +
    '<key>EnvironmentVariables</key><dict><key>HOME</key>'+string(home)+'<key>PATH</key>'+string(path)+'</dict>\n' +
    '<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><false/>\n' +
    '<key>StandardOutPath</key>'+string(resolve(required(logDir),'host.stdout.log'))+'\n' +
    '<key>StandardErrorPath</key>'+string(resolve(required(logDir),'host.stderr.log'))+'\n' +
    '</dict></plist>\n';
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const options = args.filter(arg => arg.startsWith('--verifier='));
  const [label,plan,workspace,evidence,logDir,sessionId,...extra] = args.filter(arg => !arg.startsWith('--verifier='));
  if (extra.length || options.length > 1) throw new Error('Invalid workflow launcher arguments');
  if (process.platform!=='darwin' || !logDir || typeof process.getuid!=='function' || process.getuid()===0)
    throw new Error('Use a logged-in macOS user: <unique job label> <plan> <checkout> <evidence> <new log dir> [session] [--verifier=/absolute/host-owned.mjs]');
  if (!statSync(realpathSync(plan)).isFile() || !statSync(realpathSync(workspace)).isDirectory())
    throw new Error('Expected a workflow file and checkout directory');
  const configuration=launchdWorkflowPlist({label,plan,workspace,evidence,logDir,sessionId,verifier:options[0]?.slice(11)});
  mkdirSync(logDir,{mode:0o700});
  const configPath=resolve(logDir,'job.plist');
  writeFileSync(configPath,configuration,{mode:0o600,flag:'wx'});
  const domain='gui/'+process.getuid();
  execFileSync('/bin/launchctl',['bootstrap',domain,configPath],{stdio:'inherit'});
  process.stdout.write(JSON.stringify({label,domain,status:'submitted'})+'\n');
}
