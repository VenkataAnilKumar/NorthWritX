# ADR 0008: Return to the end of Phase 5

Status: proposed December 29, 2026 at Venkata's request. It takes effect when its pull request merges.

## Decision

Restore the application to `604fc453`, the last Phase 5 merge (December 18, 2026). The Agents Workspace and LexHub will come from the NorthWrit agent workspace, kept in the private `VenkataAnilKumar/NorthWritAI` repository, so NorthWritX no longer needs its own versions of those screens.

- Pull requests 28 to 34 are undone by a new commit. Their history stays on `main`.
- Phase 6 code, plans and evidence are kept on the `archive/phase-6` branch at `f9fa32bc`. That includes Google Drive filing, which never reached `main`, and ADR 0007.
- Next.js and its lint rules stay at 16.5.3. The Phase 5 version, 16.4.3, has published security advisories.

## What is removed

Agents, LexHub, Contract Review runs, Research Memo runs, Assistant task suggestions, agent permissions, firm sharing and schedules. Assistant's opening screen also returns to its Phase 5 design.

## Databases

Phase 6 added 20 migrations, `20261219_01` to `20261229_06`. This change removes the files and does not undo them in an existing database. New databases use the Phase 5 schema.

A database that already has these migrations keeps their tables and ledger entries. Back it up before running this version against it. Do not reuse those migration names for different changes.

## Later work

The agent workspace has no knowledge of Matters. Before it can reach Matter documents, access must go through NorthWritX's permission checks. The approval, permission and run-recovery rules on `archive/phase-6` are the starting point.
