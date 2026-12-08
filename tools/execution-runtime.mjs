const dimensions = ['cpuSlots','memoryMiB'];
const amounts = value => {
  if (!value || dimensions.some(key => !Number.isSafeInteger(value[key]) || value[key] < 0))
    throw new Error('Expected nonnegative integer cpuSlots and memoryMiB');
  return Object.fromEntries(dimensions.map(key => [key,value[key]]));
};
const fits = (cost, remaining) => dimensions.every(key => cost[key] <= remaining[key]);


export function createCapacityQueue(budget, {maxPending = 128, passingWindowMs = 300_000, now = () => performance.now()} = {}) {
  const available = amounts(budget);
  if (!Number.isSafeInteger(maxPending) || maxPending < 1) throw new Error('Expected a positive queue limit');
  if (!Number.isSafeInteger(passingWindowMs) || passingWindowMs < 0 || typeof now !== 'function')
    throw new Error('Expected a nonnegative passing window and a monotonic clock');
  const pending = new Map();
  const active = new Map();
  let head = null;
  const refreshHead = () => {
    const next = pending.keys().next();
    if (next.done) head = null;
    else if (!head || head.key !== next.value) head = {key:next.value,since:now()};
  };
  return {
    acquire(key, cost) {
      if (active.has(key)) return {state:'already-running'};
      const charge = amounts(cost);
      if (!fits(charge,available)) return {state:'capacity-impossible'};
      const prior = pending.get(key);
      if (prior && dimensions.some(d => prior[d] !== charge[d])) throw new Error('Queued cost changed');
      if (!prior && pending.size >= maxPending) return {state:'queue-full'};
      if (!prior) pending.set(key,charge);
      refreshHead();
      const remaining = {...available};
      for (const used of active.values()) for (const d of dimensions) remaining[d] -= used[d];
      let eligible = head.key;
      if (!fits(pending.get(head.key),remaining)) {
        if (now()-head.since >= passingWindowMs) return {state:'waiting-capacity'};
        const candidate = [...pending].find(([,units]) => fits(units,remaining));
        if (!candidate) return {state:'waiting-capacity'};
        [eligible] = candidate;
      }
      if (eligible !== key) return {state:'waiting-capacity'};
      pending.delete(key);
      refreshHead();
      active.set(key,charge);
      let released = false;
      return {state:'admitted',release() {
        if (released) return;
        released = true;
        active.delete(key);
      }};
    },
    cancel(key) { const removed = pending.delete(key); refreshHead(); return removed; },
  };
}


export function createSeatPool(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Expected a positive resident client limit');
  const resident = new Map();
  return {
    acquire(key) {
      if (resident.has(key)) return {state:'already-resident',handle:resident.get(key)};
      if (resident.size >= limit) return {state:'waiting-seat'};
      const handle = Object.freeze({key});
      resident.set(key,handle);
      return {state:'admitted',handle};
    },
    release(handle, observedIdle) {
      if (resident.get(handle?.key) !== handle || !handle || observedIdle !== true) return false;
      return resident.delete(handle.key);
    },
  };
}


export function classifyReport(facts) {
  if (!facts || typeof facts.kind !== 'string') return {state:'unverified'};
  if (['capacity-wait','in-progress','duplicate'].includes(facts.kind)) return {state:'record',wake:false};
  if (['step-completed','verification-failed','decision-needed','execution-stalled'].includes(facts.kind))
    return {state:'route',wake:true};
  return {state:'unverified'};
}
