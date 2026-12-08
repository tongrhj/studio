# Execution resource tools

A task is an outcome. Its workflow execution owns step results, the team owns
delivery, and the orchestrator owns coordination. The execution host provides
three Studio tools; none of them can select a workflow step or confer approval.

| Tool | Studio contract | Boundary |
| --- | --- | --- |
| Agent seat | Admit or release a resident client without ending its task | Only the host observes idleness and retains the durable session binding |
| Command capacity | Admit an approved operation independently of an agent seat | Exactly one admission owner per operation; capacity is not proof |
| Route report | Decide if a typed execution observation needs a coordinator turn | Record routine waits and duplicates without waking the coordinator |

`npm run studio -- describe` prints the execution model. The CLI and plugin
references use the same names across Codex, Claude Code and Pi. EveryHarness
generates packaging, not a scheduler. Plans never admit a client or run a check.

```bash
npm run studio -- plan command-capacity \
  '{"execution":{"taskId":"PR-1","workflowExecutionId":"verify-2","stepId":"replay","agentId":"runner-1"},"operation":"verify-candidate"}'
```

## Native workflow launcher

The included workflow launcher uses one persistent, per-login-user native
seat registry. It reserves a seat before starting either native transport,
including native goals, and keeps it through inter-turn gaps and transport
reattachment. A shared seat is not a byte limit. This launcher defaults to
one resident client; the host operator can configure the shared
`~/.local/state/agent-studio/native-seats/policy.json` with
`{"seats": 2}` or another measured limit. There is no per-workflow capacity
override.

A busy seat queues the current step without creating an actor attempt.
Queued workflow attempts retain first-come order across supervisor processes.
An abandoned queue ticket expires after 90 seconds without polling; this
does not affect active process reservations.
The process group must be gone before its reservation is reusable. Independent
verification runs without the native seat; failed checks re-admit the same
saved session. If the owner died while starting a process and its group
could not be recorded, retain capacity until a host operator audits it.
Neither an idle turn nor an elapsed-time timer releases a seat. Separate
unmanaged native CLI sessions and repository commands are not counted by
this registry.

## Embedding the tools

`tools/host-tools.mjs` accepts an authenticated execution lookup and a
host-owned registry. Standard operation names are `verify-candidate`,
`test-slice`, `test-suite`, and `build-package`. Projects can register
additional names. The registry, never the caller, supplies operation
implementations, exact revision bindings, required checks, and resource costs.
There is no arbitrary shell command endpoint.

Use Studio admission with the standalone CPU/memory queue, or delegate to
an existing admission owner; do not do both. Map a project verifier's normal,
unaltered results into the Studio check contract. To pass, a verification
adapter must observe a clean, unchanged candidate and positive evidence for
every required check. An unavailable adapter does not weaken the gate.

`tools/execution-runtime.mjs` provides an in-memory seat pool, bounded-passing
capacity primitive, and typed report classifier for one host process. It does
not observe the OS, launch clients, persist queues, control unbrokered process
spawns, or install a scheduler. Hosts own those integrations, native approval,
multi-process sharing, identity persistence and cancellation of queued work.

When the oldest command cannot fit, commands that fit may pass it for at most
the configured window (five minutes by default). After that the queue drains
for the blocked command. Admission never exceeds the CPU or memory budget;
a zero-length window gives strict FIFO. The host owns pressure sensing and
must stop dispatch while its safety policy disallows new work.
