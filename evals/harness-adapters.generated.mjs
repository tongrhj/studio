export const defaultProgressIntervalSeconds = 1800;
export const harnessAdapters = Object.freeze(Object.fromEntries(Object.entries({
  "codex": {
    "binary": "codex",
    "stream": "codex",
    "nativeGoal": true
  },
  "claude-code": {
    "binary": "claude",
    "stream": "claude-code",
    "nativeGoal": false
  }
}).map(([id, adapter]) => [id, Object.freeze({...adapter, progressIntervalSeconds: defaultProgressIntervalSeconds})])));
