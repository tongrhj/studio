# Working on Agent Studio

Read `vision.md` first. The conceptual source is `model/domain.yaml`. Read it
before changing the shared relationships. The installed skills are projections of that model into native
agent instructions; users can reshape or discard their workflow policies.

When the model or user intent changes, adapt the relevant skill sources and
references under `plugin/skills/`. Preserve concise entrypoints and explicit
conditions for loading references. The repository's authoring constraints live
in `quality.json`; they can change when the task warrants it.

## Authoring workflows and steps

As a strong default, write toward the outcome behind the request and make the
work deeper before making it broader. Name the primary evidence, the specific
method a capable practitioner would use, and an independent check with a clear
pass condition. Use a technique from an adjacent field only when it improves
the result. Prefer the shortest path that produces credible evidence.

This is a preference, not a required template or runtime instruction. Preserve
the user's explicit method, scope, constraints, and intended deliverable. For
small tasks, one clear instruction and one proportionate check can be enough.

Run `npm run generate` to emit native registration through EveryHarness. Its
outputs belong to the generator; it does not write or judge semantic skill prose.
Run `npm run check` for structural, generation, and evaluation-infrastructure
validation. A behavior change needs appropriate behavioral evidence too.

Keep task outcomes and user policy distinct from the observations used to judge
them. Preserve failed, incomplete, and unavailable results accurately. Evaluate
real work against the original benchmark verifiers and keep semantic scores
separate from official correctness outcomes.

The product executes through existing native agent capabilities. Evaluation
scripts under `evals/` are development tools, not a new agent runtime or a workflow
state machine. Do not add mandatory job titles, test suites, ownership rules, or
approval ceremonies to the model.
