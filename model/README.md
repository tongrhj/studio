# The source model

Start with the [Studio vision](../vision.md): the model organizes work; users
write the prompts and workflows that use it.

[domain.yaml](domain.yaml) defines the six concepts and their relationships. The
coding agent turns this model and the user's intent into usable skill sources,
workflow definitions, and records. EveryHarness emits native plugin registration
and installation documents from those sources.

| Definition | Occurrence |
| --- | --- |
| Workflow and its steps | A workflow execution for a particular task |
| Intended outcome and completion conditions | A task's current progress and results |
| Team membership and optional leader | Who is doing the work now |
| Orchestration responsibility | Current observations, nudges, and delegated work |

These are semantic relationships, not an execution engine or required storage
schema. The skills offer Markdown conventions that users can replace. Skill and
reference budgets in [quality.json](../quality.json) are equally adjustable.

## Changing the product

Ask your coding agent to change this model, adapt the affected skills and
references, and run the structural and behavioral evaluations. Review the source
diff, then run `npm run generate` to refresh native packaging. The generation step
is deterministic; translating new intent into skill prose is agent work that the
benchmark must evaluate.

Verification, artifact generation, and pull-request workflows demonstrate the
same primitives. Their steps are examples, not privileged workflow types.
