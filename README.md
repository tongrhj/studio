# Studio

Start with the [Studio vision](vision.md).

A shared way to organize work across native coding agents. A **task** owns an
outcome. A **workflow** defines how to work toward it. An **execution** records
what happened while carrying out a revision. **Teams** own delivery;
**orchestrators** follow progress and dependencies across teams.

Studio doesn't replace your agent, terminal, or review policy. Its plugins
project the model into your existing harness. Its optional host tools manage
agent seats, command capacity, and which execution reports need attention.

## Get started

Use Node.js 24 LTS, npm, and Git.

```sh
npm ci
npm run check
npm run studio -- describe
```

Install the plugin in
[Claude Code](plugin/docs/install/claude-code.md),
[Codex](plugin/docs/install/codex.md), or [Pi](plugin/docs/install/pi.md).
Ask your agent to define a verification workflow and apply it to a task while
recording observations separately from the definition.

- [Studio-Jared workflow](studio-jared/README.md)
- [Domain model](model/domain.yaml)
- [Host tools and adapter contracts](docs/resource-tools.md)
- [Workflow recovery and evidence](docs/workflow-recovery.md)

The default check verifies skill structure, native package generation, and
local behavior using fixtures. It does not require an account, run a live
model, check your GitHub credentials, or publish anything. Host integrations
are optional; only a configured host may authorize resource or publication
effects.
