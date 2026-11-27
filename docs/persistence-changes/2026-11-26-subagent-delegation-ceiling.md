---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-26-subagent-delegation-ceiling

English | [中文](2026-11-26-subagent-delegation-ceiling.zh.md)

## Summary

Adds one log-only Session event, `agent-preset/delegation-ceiling`, which records the delegation ceiling a Session was created under and the ceiling ids the preset roster refuses.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-26-subagent-delegation-ceiling
baseline: false
changes:
  - root: "event:agent-preset/delegation-ceiling"
    previous: null
    after: "79bd5a2fbf8ae4cb95b92474a70b3a60041d01f3070ac555b93b9cab862c4289"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Same-version. The event joins `SessionEventMap` as a required-on-read member, so a reader that predates it refuses the Session rather than skipping the record, because `Session.append` sets no `ignorable` marker on an in-map event. A Session without the record was created under no ceiling, which restricts nothing. Previous versions write no such event, so history stays readable in both directions except for Sessions written by this version.

<a id="verification"></a>
## Verification

`node --import tsx/esm scripts/gen-persistence-catalog.ts --check` reports the catalogue up to date. `node --import tsx/esm scripts/persistence-changes.ts --check` reports every root matched. `./node_modules/.bin/vitest run packages/preset/agent-preset-registry packages/subagent/tool-subagent` covers the declaration, the projection and the refusal payload.

<a id="dev-note"></a>
## Dev Note

None.
