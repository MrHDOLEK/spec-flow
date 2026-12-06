---
description: Point to the spec run. The flow runs in a terminal with `spec-run start <ID>`, never in this session. With no spec, start brainstorming.
argument-hint: "[ID | brief]"
---

# /spec `[ID | brief]`

This command runs no actor. The run `spec-run` runs a spec from its next actor to close, in a terminal, and asks the
owner there. The skill `spec-flow` holds the flow.

1. **An ID.** Tell the owner to run this in a terminal, as your first line:

   ```bash
   spec-run start <ID>
   ```

   - The owner asked for `auto` or `noauto`: add `--auto` or `--noauto`.
   - A suspended run goes on with `spec-run resume <ID>`.
   - The owner asks where the spec stands: call `spec_status` of the `spec-run` server with the ID.
2. **A brief, or no argument.** Load `superpowers:brainstorming`, then follow the hand-off in the global rules. The
   hand-off opens the spec with `spec_new` of the `spec-run` server and names the `spec-run start <ID>` line.
3. **The `spec-run` server is missing.** Say so, and hand the owner the command `spec-run status <ID>`.

Never run an actor's brief in this session, and never write a note of a spec whose `mode:` is `run`. A write from a
session stops the run at its next check, until the owner accepts the line.
