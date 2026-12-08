# Recover a workflow step

The task and workflow stay the same when a coding client disappears. The host
records the named step, exact workspace, native session, attempt, and evidence.
Recovery is execution support, not another task or agent role.

Run a plan with the existing native sandbox:

```sh
node evals/workflow-supervisor.mjs plan.json checkout evidence-dir
```

Use a dedicated Git checkout and an evidence directory outside it. The plan
contains the case (`spec`) and execution policy (`plan`): named steps,
interruption and scope retry limits, and optional protected repository paths
against an exact base. Re-invoking the same plan and evidence directory is
safe: a host lease prevents two launchers from owning the execution.

- A signaled coding process resumes the same named step and native session.
- After host loss, Studio re-enters only after it can verify the previous
  process group is gone. A missing or ambiguous process identity does not
  authorize a duplicate.
- If the native host never saved a session, restarting the current step is
  allowed once only for a Studio-created session with an untouched checkout
  and no recorded tool activity.
- The scope check runs on the exact committed candidate before later steps. It
  returns protected-path changes to the current actor, not to the owner. An
  accepted candidate cannot be silently replaced in a later step.
- An agent turn and a clean scope check do not authorize a push. The CLI runs
  local proof steps only. An integration must independently authorize an
  external action. It must reconcile an interrupted action rather than
  replaying it.
- Creating the `cancelled` marker in the evidence directory prevents further
  dispatch after the current attempt returns.

The supervisor does not install a daemon or start itself after a host restart.
A durable host must invoke the same command and evidence directory again.
Native Codex is the current adapter; the execution contract does not require
Codex, a particular app UI, or the sample project. Use a supported Node
release with `node:sqlite` enabled.

An outside nudge, restart, policy edit, or repair counts as an intervention,
even if a separate assistant performs it. A recovered run is useful evidence
but is not a zero-intervention run. Test the interruption boundary in a fresh
execution before crediting the change.

For a long-lived command host, run the same arguments through
`evals/workflow-host.mjs`. It restarts the workflow runner after a lost
process and waits for the lease owner to settle. It bounds both operations.
It does not retry a normal gate failure or an explicit interruption, and it
does not install or control an operating-system service.

## Project verification as a workflow gate

An embedding host can configure `plan.verification = { afterStep, repairStep, retries }`
and supply its own `verifyCandidate` adapter. The verifier operates outside the
actor, against the scoped clean commit, and returns `{head, status, feedback}`.
Use an independently observed project check, not the actor's final prose or a
receipt it can write. The adapter must be read-only or safely repeatable on
host re-entry. A failed check routes to the scoped repair step in the same native session.
A plan may bound retries, or use `reflectEvery` to ask the model to reconsider
its approach without automatically stopping at a round count. A plan can opt
into `unchangedFailureLimit` alongside `reflectEvery`: after the configured number
of failed receipts for the same Git tree, the actor gets reflection and an
unchanged resubmission is held before the verifier starts. Capacity waits do
not count. This is an optional workflow policy, not a default prompt or a
license to waive checks. Missing, stale and unavailable proof never passes. An irreversible step still requires independent
authorization in addition to a configured verifier's pass. The bare CLI has
no verifier adapter and fails closed if a verification gate is configured.

## macOS user job

The optional `evals/macos-workflow-job.mjs` adapter submits a named, one-shot
job to the current user's launchd session with an explicit non-restarting
configuration. Use it when the initiating shell
or remote executor may disappear. It does not require a system account or
install a recurring service. Keep the existing evidence directory for
re-entry, verify that the prior host and actor are gone, and use a distinct
log directory. The adapter keeps the portable supervisor and Codex policies
unchanged. Unload a completed job with `launchctl bootout gui/UID/LABEL`.

### Project verification in a supervised run

Pass `--verifier=/absolute/path/to/check.mjs` to the host or macOS job
launcher with a plan that binds its verification and repair steps. The launch
operator selects this script from a trusted location outside the actor checkout
and evidence directory. The script receives the checkout, exact commit, step ID,
and attempt number as positional arguments. It emits a JSON receipt with
`head`, `status`, and optional bounded `feedback`. The host checks that the
commit and clean checkout still match. It binds the verifier path and script
digest to the execution; keep the verifier's dependencies trusted and pinned.

A `fail` receipt from an executed check returns to the bounded repair step.
A `waiting-capacity` receipt means the check did not run; the host waits and
rechecks without starting another actor turn. An `unavailable` receipt, a
malformed receipt, or a stale commit cannot authorize completion. The verifier
does not grant publication permission.

### Opt-in Codex goals

A Codex workflow can set `spec.options.nativeGoal` with a plain-language
`objective` and a positive `tokenBudget`. The Codex adapter sets and checks
the native goal on the session it uses for the actual work. It refuses to
overwrite a different goal or submit a second turn to an active thread. An optional project gate still requires its independent receipt. Any
irreversible step requires independent authorization. A native goal's
status is not a verification receipt.

Set `completion: "native"` on the goal to let the harness own continuation.
An idle gap between turns then reports progress without suspending the goal.
The actor waits for native completion; an explicit pause or blocked state is
not completion. A single step can own delivery and have scope and independent
verification run at its boundary, without a separate verifier-request turn.

Codex's native usage updates are retained as observed events. They are not
proof of an API charge or a shared budget across different harnesses. For
paid benchmark runs, verify and meter the authorized inference route
separately; do not copy a personal login or provider secret into the arena.

## Resilient review example

See [Review to Ready](../studio-jared/README.md) for an optional
Studio-Jared workflow that gives the agent a native goal and context. It uses
report-only checkpoints and recovery, without an automatic verification or
repair route. A separate independent check can validate a candidate without
prescribing the agent's next engineering action.

## Native adapter contract

Studio generates execution adapters from `model/harness-adapters.json`.
Each adapter inherits the shared 30-minute progress interval; an execution
can choose a different interval without changing the adapter. Codex (CLI or
native goal) and Claude Code produce the same `native.progress_due` event
in the execution's `progress.jsonl`. An observation describes process liveness
or an observed harness state, not forward progress. Reporting neither sends a
model turn nor stops one. A reporting sink failure is distinct from a failed run.

The adapter normalizes harness execution receipts. It does not authorize a
remote write, determine verification success, select a recovery strategy,
or send a user notification. A workflow can explicitly choose prompts and
routing based on evidence, or leave the route to the agent as Studio-Jared
does. Claude Code uses its usual
permission model and does not claim Codex-native goal or approval features.
Run a given session only from its owning Studio execution; Studio cannot
coordinate separate external clients resuming it outside that execution.

## Author a workflow in files

This is a file format, not installed policy. A definition can embed `spec` and
`plan` or use a manifest with `taskFile` and `workflowFile`. References resolve
within the manifest directory. A workflow step can put its `instruction` inline
or reference an `instructionFile`. A task or a step may name its own
`promptTemplateFile` (or provide `promptTemplate` inline).
See the [example layout](../studio-jared/README.md).

Without a template, Studio forwards the step's text exactly, including on
resume. In a template, `{{instruction}}` inserts step text and `{{context}}`
inserts the structured task and attempt record. No other template evaluation
occurs. The workflow explicitly opts in to sending that data. Editing the
loaded definition pin requires a new execution, not an in-place retry.
Native harness defaults and permission controls still apply independently.

The independent verifier uses the same report-only observation default.
A slow or verbose verifier is not killed by Studio. An oversized or invalid
receipt cannot pass, and the verifier adapter still owns any separately
configured tool-specific limits.
