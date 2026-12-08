import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from "node:url";

const json = path => JSON.parse(readFileSync(path,'utf8'));

export function loadWorkflowDefinition(path) {
  const entry=realpathSync(path instanceof URL ? fileURLToPath(path) : path);
  const root=dirname(entry);
  const ownPath=name=>{
    if (typeof name!=='string' || !name || isAbsolute(name)) throw Error('Expected a relative workflow file');
    const file=realpathSync(resolve(root,name));
    const delta=relative(root,file);
    if (!delta || delta==='..' || delta.startsWith('..'+sep) || isAbsolute(delta))
      throw Error('Workflow files must stay inside their definition directory');
    return file;
  };
  const data=json(entry);
  const select=(inline,name)=> {
    if ((data[inline]===undefined)===(data[name]===undefined))
      throw Error('Choose one of '+inline+' or '+name);
    return data[name]===undefined ? data[inline] : json(ownPath(data[name]));
  };
  const spec=select('spec','taskFile');
  const plan=select('plan','workflowFile');
  if (!Array.isArray(plan?.steps)) throw Error('Workflow requires a steps array');
  const prompt = value => {
    const {promptTemplateFile,...rest}=value;
    if (promptTemplateFile===undefined) return rest;
    if (rest.promptTemplate!==undefined) throw Error('Choose inline or file-backed prompt content');
    return {...rest,promptTemplate:readFileSync(ownPath(promptTemplateFile),'utf8')};
  };
  return {spec:prompt(spec), plan:{...plan,steps:plan.steps.map(step=>{
    const {instructionFile,...rest}=prompt(step);
    if (instructionFile===undefined) return rest;
    if (rest.instruction!==undefined) throw Error('Choose inline or file-backed step instructions');
    return {...rest,instruction:readFileSync(ownPath(instructionFile),'utf8')};
  })}};
}
