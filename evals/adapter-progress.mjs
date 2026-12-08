import { performance } from 'node:perf_hooks';
import { defaultProgressIntervalSeconds } from './harness-adapters.generated.mjs';


export function progressReporter({intervalSeconds=defaultProgressIntervalSeconds, now=()=>performance.now(), emit}) {
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0)
    throw Error('Expected a positive observation interval');
  const interval=intervalSeconds*1000, start=now();
  let next=start+interval;
  let error=null;
  return {
    tick(status) {
      const current=now();
      if (current<next) return false;
      next=current+interval;
      try { emit({type:'native.progress_due',status,elapsedSeconds:Math.round((current-start)/1000)}); }
      catch (failure) { error ??= failure.message; }
      return true;
    },
    get remainingMs() { return Math.max(0,next-now()); },
    get error() { return error; },
  };
}
