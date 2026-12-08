const fields = ['taskId', 'workflowExecutionId', 'stepId', 'agentId'];
const id = /^[A-Za-z0-9_.:-]{1,100}$/u;
export const operationId = /^[a-z][a-z0-9-]{0,63}$/u;

export function executionRef(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object' ||
      Object.keys(value).length !== fields.length ||
      fields.some(key => typeof value[key] !== 'string' || !id.test(value[key]))) {
    throw new Error('Expected taskId, workflowExecutionId, stepId, and agentId');
  }
  return Object.fromEntries(fields.map(key => [key, value[key]]));
}

export const studioOperations = Object.freeze({
  'verify-candidate': 'verification',
  'test-slice': 'command',
  'test-suite': 'command',
  'build-package': 'command',
});

export function planTool(tool, request, catalog = new Map(Object.entries(studioOperations))) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Expected request object');
  const execution = executionRef(request.execution);
  if (tool === 'agent-seat' || tool === 'route-report') {
    if (Object.keys(request).some(key => key !== 'execution')) throw new Error(tool + ' accepts an execution identity only');
    return tool === 'agent-seat' ? {tool, execution, state:'planned', acquired:false} : {tool, execution, state:'planned', routed:false};
  }
  if (tool === 'command-capacity') {
    if (Object.keys(request).some(key => key !== 'execution' && key !== 'operation'))
      throw new Error('Command-capacity does not accept commands, arguments, or capacity claims');
    if (typeof request.operation !== 'string' || !operationId.test(request.operation) || !catalog.has(request.operation))
      throw new Error('Operation is not in the Studio catalog');
    return {tool, execution, operation:request.operation, kind:catalog.get(request.operation), state:'planned', admitted:false};
  }
  throw new Error('Unknown planning tool');
}
