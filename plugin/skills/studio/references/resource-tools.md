# Resource tools

Identify the task, workflow execution, step, and agent. A task can stay open
with no agent process. See `npm run studio -- describe` for tool contracts.
The `plan` command does not admit or run anything.

- Agent seat: request through the host. Only the host observes a client is idle
  and can release a seat without discarding its task or resume binding.
- Command capacity: request an approved operation, such as `verify-candidate`,
  not arbitrary shell arguments or a resource budget. Use one admission owner.
- Route report: rely on the host's typed observations. Record routine waits
  without waking the orchestrator. Don't infer host facts from agent prose.

Keep capacity waits and unrun checks distinct from failures and user decisions.
If an adapter is missing, say so. Preserve every required project check rather
than claiming success or bypassing a host guard.
