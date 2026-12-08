import { executionRef, operationId, planTool, studioOperations } from './resource-plans.mjs';
import { classifyReport } from './execution-runtime.mjs';

const gitId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const notRun = (execution, operation, state) => ({execution, operation, state, verification:'not-run'});

function verifyResult(result, revision, required) {
  if (result?.state === 'waiting-capacity' || result?.state === 'unavailable')
    return {state:result.state, verification:'not-run'};
  if (result?.before !== revision || result.after !== revision ||
      result.cleanBefore !== true || result.cleanAfter !== true)
    return {state:'unverified', verification:'unknown', reason:'candidate identity changed or unavailable'};
  if (result.state !== 'completed' || !Array.isArray(result.checks) ||
      result.checks.some(check => !check || typeof check.id !== 'string' ||
        !['passed','failed','not-run'].includes(check.status)) ||
      new Set(result.checks.map(check => check.id)).size !== result.checks.length)
    return {state:'unverified', verification:'unknown', reason:'invalid check evidence'};
  const observed = new Map(result.checks.map(({id,status})=>[id,status]));
  if ([...observed.values()].includes('failed')) return {state:'checked', verification:'failed'};
  if (required.some(id => observed.get(id) !== 'passed') ||
      [...observed.values()].includes('not-run'))
    return {state:'unverified', verification:'unknown', reason:'required check evidence missing'};
  return {state:'checked', verification:'passed'};
}





export function createHostTools({loadExecution, seats, capacity, operations = new Map()}) {
  const catalog = new Map(Object.entries(studioOperations));
  const registry = new Map();
  for (const [name, op] of operations) {
    if (!operationId.test(name) || !['command','verification'].includes(op?.kind) ||
        (catalog.has(name) && catalog.get(name) !== op.kind) ||
        !['studio','adapter'].includes(op.admission) || typeof op.run !== 'function' ||
        (op.kind === 'verification' && (!Array.isArray(op.requiredChecks) || !op.requiredChecks.length ||
          op.requiredChecks.some(check => typeof check !== 'string' || !check.trim()) ||
          new Set(op.requiredChecks).size !== op.requiredChecks.length)))
      throw new Error('Invalid Studio operation configuration: ' + name);
    const definition = {...op, cost:op.cost ? {...op.cost} : undefined,
      requiredChecks:op.requiredChecks ? [...op.requiredChecks] : []};
    catalog.set(name,definition.kind);
    registry.set(name,definition);
  }

  async function load(ref) {
    const execution = executionRef(ref);
    const binding = await loadExecution(execution);
    if (!binding) throw new Error('Execution is not bound to this caller');
    return {execution,binding};
  }

  return {
    async acquireSeat(request) {
      const plan = planTool('agent-seat', request, catalog);
      const {binding} = await load(plan.execution);
      if (!binding.seatKey || !seats) return {execution:plan.execution,state:'unavailable'};
      return {execution:plan.execution,...await seats.acquire(binding.seatKey)};
    },
    async runCommand(request) {
      const plan = planTool('command-capacity', request, catalog);
      const {execution,binding} = await load(plan.execution);
      if (!binding.operations?.includes(plan.operation)) throw new Error('Operation not bound to this step');
      const operation = registry.get(plan.operation);
      if (!operation) return notRun(execution,plan.operation,'unavailable');
      const revision = binding.revision;
      const verification = operation.kind === 'verification';
      if (verification && !gitId.test(revision ?? '')) throw new Error('Exact commit binding required');
      let lease;
      if (operation.admission === 'studio') {
        if (!capacity) return notRun(execution,plan.operation,'unavailable');
        lease = await capacity.acquire(JSON.stringify([...Object.values(execution),plan.operation]),operation.cost);
        if (lease.state !== 'admitted') return notRun(execution,plan.operation,lease.state);
      }

      try {
        const result = await operation.run({execution,binding});
        if (!verification)
          return {execution, operation:plan.operation, state:
            ['completed','failed','waiting-capacity','unavailable'].includes(result?.state) ? result.state : 'unverified'};
        return {execution, operation:plan.operation, revision,...verifyResult(result,revision,operation.requiredChecks)};
      } finally { await lease?.release(); }
    },
    async routeReport(request) {
      const plan = planTool('route-report',request,catalog);
      const {execution,binding} = await load(plan.execution);
      return {execution,...classifyReport(binding.reportFacts)};
    },
  };
}
