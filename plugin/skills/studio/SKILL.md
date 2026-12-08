---
name: studio
description: Use when the user asks to structure work with Studio workflows, tasks, teams, or orchestrators, or to choose between Studio skills. Route the request using the shared domain model.
---

# Studio

Make the user's work legible through reusable workflows, task-specific executions,
team responsibility, and orchestration. Use the coding agent's existing tools to act.

Read [the primitives](references/primitives.md) when introducing or changing a
relationship, or when definition, execution, and responsibility are being confused.
Read [resource tools](references/resource-tools.md) only for process or command
capacity and host-owned report routing.

## Choose the smallest useful entrypoint

| Request | Read |
| --- | --- |
| Define, replace, or adapt how work is done | [Author a workflow](../studio-author-workflow/SKILL.md) |
| Apply a workflow to a task, including verification | [Apply a workflow](../studio-apply-workflow/SKILL.md) |
| Coordinate the agents responsible for one task | [Lead a team](../studio-lead-team/SKILL.md) |
| Follow progress across teams or other orchestrators | [Orchestrate](../studio-orchestrate/SKILL.md) |

Read only the selected entrypoint and the references it needs. Start from the user's
existing records and conventions. Add concepts only when they help the request;
an ordinary edit does not need a Studio setup.

Treat the user's requested steps, order, ownership, evidence, recovery, and completion
criteria as the workflow's policy. Defaults are starting points the user can replace.
Keep the chosen policy visible in plain text so another agent can continue the work.

Return the concrete changed definition, execution result, or coordination decision,
with paths to the relevant records. Do not substitute an explanation of Studio for
the requested work.
