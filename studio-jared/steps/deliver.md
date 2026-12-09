# Delivery context

A reviewer needs a clean local commit and trustworthy evidence that it meets
the task. You own the approach. Judge what matters from the code, the project’s
standards, and the evidence available. A failure present on the pinned base
can explain a result without making it a pass. Repeated failures are useful
only when they teach you something new. The result is not verified until
the required checks have independently passed on the exact commit.

If a failed check is independently reproduced on the pinned base, send its
receipts to the [baseline repair team](../baseline-repair/README.md) in a
separate checkout. Keep doing the PR-specific work you can do safely. Don't
replay unchanged broad checks just because a report came back. Decide whether
the new evidence warrants another run. The baseline team owns the unrelated
repair; you still own the candidate, its exact evidence and its delivery.
