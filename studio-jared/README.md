# Review to Ready

A Studio-Jared example that gives Codex a native goal and the context to own
it. The single delivery step is a container for that context, not a sequence
of stages. Codex chooses how to investigate, what to check, and how to respond
to evidence. Studio can record progress, recover the session, and check a
committed candidate's scope without deciding what engineering work comes next.
An out-of-scope candidate isn't accepted or automatically sent for repair.

The example does not automatically launch a verifier or route a failure into
a repair turn. Give the agent the project's independent verification tool and
any existing receipts as context. The user or a trusted integration can
independently validate the exact commit. A completed native goal is not that
validation, and this example does not authorize a push, merge, or deployment.

## Use

Copy this directory outside the candidate checkout. Set the task, exact base
SHA, protected paths, and native goal budget. The prompt and its delivery
context are editable.

```sh
node evals/workflow-host.mjs plan.json checkout evidence-dir
```

Studio still supports [explicit deterministic gates](../../docs/workflow-recovery.md#project-verification-as-a-workflow-gate)
for workflows whose authors want them. They are not part of this example.

For a failed check independently reproduced on the base, see
[Baseline repair handoff](baseline-repair/README.md). The PR team can advance
its own checks while the separate team investigates the baseline.
