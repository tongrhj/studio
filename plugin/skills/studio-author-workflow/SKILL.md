---
name: studio-author-workflow
description: Use when the user asks to create, change, replace, or regenerate a reusable workflow of Steps, including verification, artifact generation, or PR work. Translate their intent into an editable definition and relevant native artifacts.
---

# Author a workflow

Read [the primitives](../studio/references/primitives.md) when creating a definition
or changing its relationship to tasks and executions. Read
[workflow demonstrations](references/workflow-demonstrations.md) when the user wants
an example or needs help expressing a verification, artifact, or PR workflow.

## Turn intent into a definition

1. Read the user's requested outcome and existing workflow, if any. Inspect the
   repository for relevant skills, scripts, and commands before inventing helpers.
2. Name the workflow and its revision. Express it as one or more Steps with the
   purpose and invocation information an agent needs. Reuse existing Steps when
   their meaning matches; keep new ones inline when that is simpler.
3. Encode the user's chosen contents, order, ownership, evidence, recovery, and
   completion policy. Replace defaults when asked. If the user leaves a choice
   open, make a small useful default and keep it editable.
4. Separate reusable instructions from task inputs and execution results. Preserve
   existing execution identities when editing a definition; explicitly identify
   which current executions, if any, should adopt the revision.
5. Materialize only the skills, references, or scripts needed to use the definition.
   Use the repository's generator and native agent conventions where available.
   Keep the underlying definition and generated output connected for regeneration.

## Make the result usable

Follow the repository's authoring constraints and check the actual files you
changed. Resolve references and show real invocations for supplied helpers.
Exercise generated behavior when that is part of the request and the environment
supports it; report execution results separately from structural validation.

If the user asked only to define a workflow, deliver the definition. If they also
asked to run it, continue with [Apply a workflow](../studio-apply-workflow/SKILL.md).
Finish with the definition path, the materialized artifacts, and which behavior
was actually exercised.
