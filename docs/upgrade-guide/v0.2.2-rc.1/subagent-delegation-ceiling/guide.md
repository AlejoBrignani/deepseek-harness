---
kind: upgrade-guide
description: "Session presets stop being delegation destinations, the delegation tool loses `allowedAgentPresets`, and a stranded selection can be reselected."
---

# Delegation ceiling moves to a deployment setting

English | [中文](guide.zh.md)

## Change

`standard`, `ptc`, `minimal`, and `cordis` now declare `audience: [user]`. The preset registry no longer offers them to a model, so they leave the Subagents section of the session-start panel, and a ceiling or recorded selection that names one no longer admits it.

`@deepseek-ai/dsh-tool-subagent` no longer accepts `allowedAgentPresets` in its `Config`. One deployment setting replaces it: `@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings`, whose `allowedAgentPresets` list is the ceiling and is editable from Settings. The plugin samples the list when it mounts, so a saved change applies to new sessions at once and to the published `agent_preset` parameter in the next process. An absent or empty list leaves the roster unrestricted. The same setting carries `delegationEnabled`, which is the only way to withdraw delegation: switched off, the delegation tools are not published at all. Withdrawal is not the empty list, so clearing a form cannot take delegation away without a refusal to explain it.

A session keeps its delegation tool when its recorded `agent-preset/delegation-selection` leaves nothing to delegate to: the call is refused with the excluding plane (ceiling, roster, or selection) and the ids in force, instead of the tool disappearing. A session whose recorded selection named ids and none of them is still offered — the recorded ceiling narrowed by the roster — may select again after its first turn, whether the ceiling or the roster removed the last id. A session that recorded an empty selection chose to delegate to nothing: that decision stands and stays locked. Every other decision after the first turn still rejects with `agent-preset/locked`.

## Migration

1. Remove `allowedAgentPresets` from every `tool-subagent` row in your profile patches, overlays, and preset definitions. A profile that keeps the key fails to load instead: the tool refuses the removed field, because an ignored ceiling would widen delegation to the whole roster with nothing reporting it. The `v0.2.1-alpha.1` [`subagent-preset-composition`](../../v0.2.1-alpha.1/subagent-preset-composition/guide.md) guide still presents the field as supported, and is stale on this point.
2. Write the list as the initial value of the new setting, in a composition that mounts the delegation tools:

   ```yaml
   - id: subagent-delegation-ceiling-settings
     name: '@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings'
     config:
       allowedAgentPresets: [code-reviewer, architect]
   ```

3. Delete `standard`, `ptc`, `minimal`, and `cordis` from every ceiling and recorded selection, and name real subagent presets instead.
4. To stop delegating entirely, set `delegationEnabled: false` on that row. Do not write `allowedAgentPresets: []`: an empty list restricts nothing, and the deployment keeps delegating to the whole roster.
5. Confirm it: open a new session and check that the `agent_preset` parameter lists the ids the ceiling names. Name an id the roster refuses and confirm the refusal reports the excluding plane; then confirm that a session whose selection names nothing the roster offers accepts a new selection.
