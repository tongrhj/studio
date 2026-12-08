# Workflow demonstrations

Read this file to see the same primitives express different kinds of work.
Each row is a separately reusable Workflow; the Step lists are replaceable examples.

## Verification

| Workflow | Example Steps | Example completion policy |
| --- | --- | --- |
| Quick verification | Run the repository's lint command; run unit tests for the changed area | Both checks passed |
| Behavior verification | Exercise an end-to-end journey; run affected suites; run relevant eval cases | Required cases meet the user's selected bar |
| Review verification | Run the CI-equivalent commands; check backend behavior; capture review artifacts | User-selected checks pass and artifacts exist |

A task can use any one, several, or a different verification workflow entirely.
The labels do not impose tiers or an escalation order. A request for screenshots
and a manual inspection can replace every check above.

For example, task `checkout-message` can apply `quick-verification` revision `2`
as execution `checkout-message-check-1`. Another task can apply the same definition
with different files and get different results. Rerunning after a fix gets a
distinct execution identity, keeping the changed inputs and observations clear.

## Artifact generation

Workflow `review-artifacts` might contain these Steps:

1. Select the change and audience the artifacts should explain.
2. Produce the requested screenshots, traces, report, or other files.
3. Inspect the produced files against the requested content and format.

Its inputs belong to a particular execution. Its produced files and observations
belong to that execution's results. The user chooses the formats and review bar;
an artifact workflow need not run tests or open a PR.

## Pull requests

Workflow `prepare-pr` might assemble the diff, summarize the reason for the change,
and prepare a PR description. A separate `publish-pr` workflow might create or
update the PR using the user's normal tool and authorization.

The user can combine those into one workflow, add verification, omit it, or ask
only for a local description. The reusable definition captures that decision.
Each task records what it actually did and any resulting PR or artifact reference.

## Composition

Task `checkout-message` could use three workflow executions: behavior verification,
review artifacts, and PR preparation. A team of one or several agents remains
responsible for the task across those executions. Its leader can divide the work
through native delegation; an orchestrator can follow that team alongside others.

Changing this task's arrangement does not require a new kind of workflow or a
new agent role. The definitions, executions, and responsibility relationships
already express the change.
