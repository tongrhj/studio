# Studio vision

**The domain and mental model are the product.** Studio materializes them as a
plugin and a file structure for defining work in the coding agent you already
use. It gives you a shared vocabulary and editable primitives, not a new UI,
agent runtime, or hidden prompt wrapper. You instantiate the outcome,
workflow, steps, and prompts in plain files you can inspect, change, or replace.

- A **task** owns the outcome and what counts as done. It can use one or more
  workflows.
- A **workflow** defines reusable work as steps. An **execution** pins a revision
  and records what happened; passing, failing, and unobserved are distinct.
- A **team** owns delivery. An **orchestrator** tracks teams and can coordinate
  other orchestrators. Roles are responsibilities, not required job titles.

Use standard formats, existing harness capabilities, and off-the-shelf
generators before adding plumbing. Skills, hooks, prompts, and scripts are
replaceable outputs of the model, not the source of truth. Let an agent
bring in a ticket, a log, or a rough note without requiring a new interface.
A good example is coherent enough to use as-is and composable enough to
discard in pieces.

## Where Studio ends

| Studio provides | Your instance provides |
| --- | --- |
| Plugin packaging, file conventions, and editable building blocks | The task, workflow, steps, prompt text, and evidence to include |
| Native adapters, session identity, and progress observations | When to tell a person, ask a model to reconsider, or resume |
| Optional resource, verification, and authorization mechanisms | Resource policy, exact checks required, and permission to act |

The runner forwards your step text unchanged unless you explicitly choose your
own prompt template. It does not prepend a role, auto-load Studio skill text
into the run, or append recovery instructions. A native harness still follows
its own independently configured instructions and permissions.

**studio-jared is an instance of Studio, not Studio.** Its recipes, prompts,
verification criteria, costs, and notification habits are examples of using
the primitives. Installing Studio does not install those choices as runtime
policy. A new user can replace the entire example without forking the engine,
changing harnesses, or adopting a Studio UI.

### Studio-Jared: context, not control flow

Give the agent the objective, relevant context, constraints, and the evidence
that would make the result trustworthy. The agent decides how to get there.
A prompt is not pseudocode: do not encode a sequence of stages, a decision
tree, or a retry loop in prose. A result is evidence the agent can use to
revise its plan, not an instruction to advance to the next stage.

Keep objective safeguards separate from engineering judgment. A failed check
is still failed, but it does not dictate what the agent must do next. Studio
supports deterministic workflows and gates when their authors explicitly
want them; Studio-Jared does not use them to steer ordinary agent work.

Start with the [file layout](docs/workflow-recovery.md#author-a-workflow-in-files)
or inspect the [Review to Ready example](studio-jared/README.md).
