import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { progressReporter } from './adapter-progress.mjs';
import { nativeEnvironment } from './native-process.mjs';

const receiptLimit=128*1024;
function runReceipt(args,cwd,{progressIntervalSeconds,onProgress}) {
  return new Promise((accept,reject)=>{
    const child=spawn(process.execPath,args,{cwd,env:nativeEnvironment(),stdio:['ignore','pipe','ignore']});
    const progress=progressReporter({intervalSeconds:progressIntervalSeconds,emit:onProgress});
    let timer, overflow=false, length=0;
    const chunks=[];
    const observe=()=>{
      progress.tick('process-running');
      timer=setTimeout(observe,Math.max(1,Math.ceil(progress.remainingMs)));
    };
    timer=setTimeout(observe,Math.max(1,Math.ceil(progress.remainingMs)));
    child.stdout.on('data',chunk=>{
      length+=chunk.length;
      if (length>receiptLimit) {overflow=true;chunks.length=0;}
      else chunks.push(chunk);
    });
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',(code,signal)=>{
      clearTimeout(timer);
      if (code!==0 || signal || overflow) reject(Error('Host verifier receipt unavailable'));
      else accept(Buffer.concat(chunks).toString());
    });
  });
}
const contained = (root, file) => {
  const path = relative(root, file);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function workflowVerifier(file, workspace, outputDir,{progressIntervalSeconds,onProgress=()=>{}}={}) {
  if (!isAbsolute(file)) throw new Error('Use an absolute host-owned verifier path');
  const path = await realpath(file);
  const checkout = await realpath(workspace);
  const evidence = resolve(outputDir);
  const realEvidence = await realpath(evidence).catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return evidence;
  });
  if (contained(checkout,path) || contained(realEvidence,path))
    throw new Error('Verifier must be outside the actor checkout and evidence');
  const digest = sha256(await readFile(path));
  return {
    verifierIdentity: {path,digest},
    async verifyCandidate({head,step,attempt}) {
      if (sha256(await readFile(path)) !== digest) return {head,status:'unavailable',feedback:'Host verifier changed'};
      try {
        const stdout=await runReceipt([path,checkout,head,step.id,String(attempt)],checkout,{
          progressIntervalSeconds,onProgress:event=>onProgress({...event,head,step:step.id,attempt}),
        });
        return JSON.parse(stdout);
      } catch {
        return {head,status:'unavailable',feedback:'Host verifier did not produce a valid receipt'};
      }
    },
  };
}
