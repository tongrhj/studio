# Baseline repair handoff

The PR team owns delivery. If a failed check appears unrelated, compare the
same command, configuration and failure signature on the pinned base and on
the candidate. Send a confirmed baseline failure to a separate team without
changing the original PR or deciding whether it may ship. A mixed or
unexplained failure stays with the PR team until it is understood.

Choose a clean independent checkout at the proved base. Save a JSON handoff:

```json
{
  "check": "email-renderer/recovery",
  "signature": "preview did not repaint after compiler recovery",
  "base": {"sha": "<base SHA>", "result": "fail", "receipt": "<path or reference>"},
  "candidate": {"sha": "<candidate SHA>", "result": "fail", "receipt": "<path or reference>"}
}
```

From the Studio repository, hand it to a new native session:

```sh
node studio-jared/baseline-repair/handoff.mjs handoff.json baseline-checkout handoff-dir
```

Run it in a separate terminal or durable host so the PR team doesn't wait for
the process to return. Studio allocates the native agent seat and writes its
normal execution record in the handoff directory. Use one directory per
failure; relaunching an identical handoff there reuses the execution rather
than dispatching a replacement. Different evidence needs a different
directory. Read the worker's result from `execution/attempt-*/actor-result.md`.

The PR team keeps running its own checks and works from the eventual repair
receipt. This example supplies context and a route to another team; it
does not turn failure into a pass or change the project's publication rules.
