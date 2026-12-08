# Studio primitives

Read this reference to distinguish reusable definitions, work performed, and who is
responsible. These relationships supply a common mental model; the user chooses
the policies that govern the work.

## Concepts

| Concept | Meaning | Relationships |
| --- | --- | --- |
| Step | A unit of intent within a workflow; its implementation can be a skill, script, command, or agent judgment | Belongs to a workflow definition; can be reused by reference |
| Workflow | A reusable way to pursue an outcome | Comprises one or more Steps |
| Task | A particular outcome someone wants completed | Uses one or more workflow executions |
| Agent | A coding-agent session or worker able to perform work | Can participate in teams and take coordination responsibility |
| Team | One or more agents responsible for completing a task | Has members; may have a leader |
| Orchestrator | An ordinary agent with coordination responsibility | Tracks one or more teams and zero or more other orchestrators |

A team leader is a member and may also be an orchestrator. Membership and leadership can change
without changing the team's task. Agents are interchangeable participants, without
required job titles or permanent specialties.

## Definition and execution

A workflow definition states the intended outcome and Steps. Give the definition
an identity and revision so several tasks can reuse it without sharing progress.
A Step can be inline or referenced; include its meaning and enough information
to carry it out using the repository's existing capabilities.

A workflow execution is one application of that definition to one task. Identify
the execution separately and record the definition revision, task inputs, and
observed results. Separate Step results from the reusable Step definition.

Revising a definition does not rewrite past results. When changing work already in
progress, make the affected execution's new inputs or revision explicit. Preserve
whatever history the user needs to understand which work the results describe.

## Policy belongs to the user

The user can choose any Step contents, dependencies, order, repetition, delegation,
ownership, evidence, recovery, and completion criteria. A verification workflow
can contain one visual inspection or several different checks. An artifact workflow
or PR workflow uses the same concepts. No particular test suite, review, branch
strategy, or approval ceremony is implied by the model.

Results and completion decisions answer different questions. Record what happened;
then apply the chosen completion policy. Accepting a known failure can be a valid
user decision, but it does not turn the failed check into a passing check.

## Plain-text records

Use the repository's Markdown, YAML, or JSON conventions. Keep enough information
to reconnect the relationships after a new agent joins:

| Record | Information to preserve |
| --- | --- |
| Workflow definition | Identity, revision, outcome, Steps, chosen policy |
| Workflow execution | Identity, task, definition revision, inputs, Step results, completion decision |
| Task | Identity, desired outcome, workflow executions, responsible team |
| Team | Identity, task, agent members, optional leader |
| Orchestrator | Coordinating agent, tracked teams and orchestrators, observed progress and next actions |

These are information requirements, not a prescribed file layout or state machine.
Use existing native tools for execution, delegation, and communication. A written
record describes work; it does not start a worker, schedule polling, or prove a
command ran.
