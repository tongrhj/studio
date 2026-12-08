---
name: studio-apply-workflow
description: Use when the user asks to run, resume, or adapt a named Studio workflow for a particular task, including verification. Keep reusable definitions separate from the execution's inputs, observations, and completion decision.
---

# Apply a workflow

Read [the primitives](../studio/references/primitives.md) when identifying the task,
workflow revision, or execution. Read the selected workflow and only the references
its Steps require.

## Establish the execution

Resolve the task's intended outcome and the workflow definition to apply. Give this
execution its own identity and capture its definition revision and relevant inputs.
When resuming, inspect existing results and current inputs before deciding what
work remains. Use the user's recovery policy; make any adopted default explicit.

If the user changes the requested Steps or policy, apply that change. Update the
definition when it is meant to be reusable, or record a task-specific variation.
Use [Author a workflow](../studio-author-workflow/SKILL.md) for a substantial reusable
change. Keep earlier observations distinguishable from the revised work.

## Carry out the selected Steps

Follow the workflow's chosen order, dependencies, delegation, and completion policy.
Use available native skills, commands, scripts, and agent judgment. A Step can be
a manual judgment or a script invocation; it does not need a proprietary runner.
For heavy commands or native client capacity, read
[resource tools](../studio/references/resource-tools.md) before requesting execution.

Record observations against the execution and relevant Step. For commands, retain
the actual outcome and useful output references. For judgment, state the observed
basis. For delegated work, inspect the returned artifact or result to the degree
the workflow requests. Record unavailable or unperformed work accurately.

When a Step fails, follow the chosen recovery policy. Keep failure observations
visible even if the user elects to proceed. When the request leaves recovery open,
use the next reversible action that advances the task and explain the resulting
decision in its record.

## Decide what is complete

Apply the selected workflow's completion policy to its observations. Distinguish
the workflow execution's outcome from the task's overall outcome: a task may still
have other workflow executions to complete.

Return the execution identity, relevant artifacts, observed outcomes, and remaining
work. Mark checks as passed only when their actual results support that claim.
A written command or generated skill is not evidence that it ran.
