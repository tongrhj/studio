import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const repo = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;
const ref = /^(?![./-])(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[a-z0-9._/-]+$/i;
const normalize = input => {
  const target = Object.fromEntries(['repository','headRepository','head','base','sha'].map(key=>[key,input?.[key]]));
  if (Object.values(target).some(value=>typeof value !== 'string') ||
      !repo.test(target.repository) || !repo.test(target.headRepository) ||
      !ref.test(target.head) || !ref.test(target.base) || !oid.test(target.sha))
    throw new Error('An exact repository, head, base and verified SHA are required');
  return target;
};
const matching = (result,target) =>
  ['repository','headRepository','head','base'].every(key=>result[key] === target[key]);
const isExactDraft = (result,target) =>
  result.state === 'open' && result.draft === true && result.sha === target.sha &&
  Number.isSafeInteger(result.number) && result.number > 0 &&
  typeof result.url === 'string' && /^https:\/\//.test(result.url);
const save = (file, value) => {
  writeFileSync(file+'.pending',JSON.stringify(value,null,2)+'\n',{mode:0o600});
  renameSync(file+'.pending',file);
};

export async function publishVerifiedDraft({directory,target:input,authorize,lookup,create}) {
  const target = normalize(input);
  if (!await authorize(target)) return {status:'blocked',reason:'publication-not-authorized'};
  mkdirSync(directory,{mode:0o700,recursive:true});
  const lease = new DatabaseSync(resolve(directory,'draft-lease.sqlite'));
  let locked = false;
  try {
    lease.exec('BEGIN EXCLUSIVE');
    locked = true;
    const file = resolve(directory,'draft-operation.json');
    const prior = existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : null;
    if (prior && JSON.stringify(prior.target) !== JSON.stringify(target))
      throw new Error('Draft operation is bound to a different candidate');
    const reconcile = async () => {
      const found = await lookup(target);
      if (!Array.isArray(found)) throw new Error('Draft lookup did not return a complete result');
      const candidates = found.filter(row=>matching(row,target));
      if (candidates.length === 0) return null;
      if (candidates.length !== 1 || !isExactDraft(candidates[0],target))
        return {status:'blocked',reason:'conflicting-pull-request'};
      const {number,url}=candidates[0];
      const receipt = {status:'complete',target,number,url};
      save(file,receipt);
      return receipt;
    };
    const observed = await reconcile();
    if (observed) return observed;

    if (prior) return {status:'awaiting-readback',reason:'submission-not-yet-confirmed',target};
    save(file,{status:'submitting',target});
    try { await create(target); }
    catch {}
    return await reconcile() ?? {status:'awaiting-readback',reason:'submission-not-yet-confirmed',target};
  } finally {
    if (locked) lease.exec('ROLLBACK');
    lease.close();
  }
}
