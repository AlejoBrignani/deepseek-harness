---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-25-agent-preset-delegation-selection

English | [中文](2026-11-25-agent-preset-delegation-selection.zh.md)

## Summary

Adds the required log-only `agent-preset/delegation-selection` Session event, carrying the complete set of presets a Session lets the model delegate to and whether the human surface or the agent chose it. The format version stays 4.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-25-agent-preset-delegation-selection
baseline: false
changes:
  - root: "event:agent-preset/delegation-selection"
    previous: null
    after: "e9f986aa4dcf75166540d8c308bca291b4c98c75307525bc36c708e6e3bfc2c3"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing logs stay valid: a Session that never committed the event folds `agentPresetDelegation` to null, the state in which the deployment menu may still answer for it, and no already-written log changes meaning. A harness older than this change refuses to interpret a log containing `agent-preset/delegation-selection`, because the type is absent from its known-event set and carries no `ignorable` marker; that refusal is the declared behavior for a new required type, and it is what prevents a resumed or forked Session from silently widening to a delegation set it never chose. No existing discriminator, schema field, or surface operation changes, so the writer version does not move.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/session/session-persistence/tests/storage-contract.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts: 22 tests passed (both reader directions). pnpm exec vitest run packages/preset/agent-preset-registry --coverage --coverage.include='packages/preset/agent-preset-registry/src/**/*.ts': 68 tests passed, including 18 in tests/delegation.spec.ts. Per-file coverage for packages/preset/agent-preset-registry/src: 100% statements, branches, functions, and lines (preset.ts declares types only).

<a id="dev-note"></a>
## Dev Note

None.
