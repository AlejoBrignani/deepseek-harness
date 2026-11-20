---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-20-skill-selection-event

English | [中文](2026-11-20-skill-selection-event.zh.md)

## Summary

Adds the required log-only `skill/selection` Session event, carrying a Session's complete selected skill names and whether the human surface or the agent chose them. The format version stays 4.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-skill-selection-event
baseline: false
changes:
  - root: "event:skill/selection"
    previous: null
    after: "d7cfc2c2eeba7def2940be14bf27e7e4aadcd4ccaa8c6ede86ae1a2d93cf7e6f"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing logs stay valid: a Session that never committed the event folds to an empty selection, and no already-written log changes meaning. A harness older than this change refuses to interpret a log containing `skill/selection`, because the type is absent from its known-event set and carries no `ignorable` marker; that refusal is the declared behavior for a new required type. No existing discriminator, schema field, or surface operation changes, so the writer version does not move.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/session/session-persistence/tests/storage-contract.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts: 22 tests passed (both reader directions). pnpm exec vitest run packages/skill/skill: 109 tests passed. Per-file coverage for packages/skill/skill/src: 100% statements, branches, functions, and lines.

<a id="dev-note"></a>
## Dev Note

None.
