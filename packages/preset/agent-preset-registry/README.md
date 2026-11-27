---
description: "Choose an Agent’s tools, prompt sections and skills through declarative presets. One process can run several compositions. Failed definitions remain visible, while existing Agents retain the composition they already use."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-preset-registry

English | [中文](README.zh.md)

## Summary

Choose an Agent’s tools, prompt sections and skills through declarative presets. One process can run several compositions. Failed definitions remain visible, while existing Agents retain the composition they already use.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Minimal configuration

```yaml
- id: agent-preset-registry
  name: '@deepseek-ai/dsh-agent-preset-registry'
  config:
    default: standard
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    plugins: []
```

| Field | Default | Meaning |
|---|---|---|
| `default` | required | Preset ID used when none is requested |

The Web definitions come from the `dsh-web-app` bundle. Definitions are ordinary plugin rows; the registry neither scans directories nor accepts preset paths. The `selectedDefault` volatile field of the `agent-preset-registry` entry retains the user default, which new sessions resolve over the deployment `default`. A profile patch may still carry the retired `modeSelectionEnabled` field; the registry declares no such field and neither reads nor rewrites it.

The registry writes no declarations. The `read` Remote renders one declaration’s child list back as entry-list YAML (`!!js` conditions included) so a client can show what a preset composes; nothing accepts YAML back. A new preset or an override of a shipped one is a bundle patch: an `insert` of a `@deepseek-ai/dsh-agent-preset` row, or a patch keyed by that row’s id, installed into the profile with `plugin_manager`; Creator mode authors such bundles in conversation.

### Delegation selection

The registry owns the roster the model may name and the durable record of which of those presets a Session lets it delegate to. `delegationMenu()` lists the registered ids whose declaration carries the `model` audience, in roster order; the delegation tool intersects that list with the deployment ceiling and the Session’s selection. `delegationFor(session)` reads the Session’s committed selection as a detached copy, or `null` when the Session never committed one.

`selectDelegation(session, presets, source)` commits the complete set, replacing any earlier selection whole, by appending the log-only `agent-preset/delegation-selection` event; `source` records whether the human surface or the agent made the choice. The three answers of `delegationFor` are different facts: `null` says the Session never chose, which is the only case a deployment menu may answer for; `[]` says the Session chose to delegate to nothing, which no deployment menu may override; a list is exactly what the model may name. The decision belongs to the Session’s blank window, and the first turn closes it, with one exception: a Session whose recorded selection names no id it is offered may select again after its first turn. That selection leaves it unable to delegate at all, and a later selection is the only way out. The offer it is judged against is the ceiling its log recorded, narrowed by this roster, so a roster change and a ceiling change strand a Session the same way.

A selection accepts only ids this registry declares with a `model` audience. An undeclared id rejects with `agent-preset/not-found`; a repeated id, or one whose declaration lacks the audience, rejects with `agent-preset/invalid`; any call after the Session started rejects with `agent-preset/locked`, unless the recorded selection is stranded as above. A later selection is appended as a new event carrying its `source`; it never rewrites the earlier records. A subagent child that has committed no selection of its own inherits its parent’s as a narrowing, never as a widening: the child may name fewer presets than its own ceiling allows, never one outside it.

The `agentPresetDelegation` projection is host-only. It gates the delegation tool’s execution for that Session and is not published to clients.

The package also declares the log-only `agent-preset/delegation-ceiling` event and its host-only `agentPresetDelegationCeiling` projection. A Session records there the deployment ceiling it was created under, once, with the ceiling ids the roster refused; absence means the deployment configured none, which restricts nothing, and the first record wins, so a resumed Session keeps the ceiling it started under. `delegationCeilingOf(handle, session)` reads it back, and `dsh-tool-subagent/delegation-ceiling-settings` appends it when the Session is created. The event is required on read, not ignorable: a reader that predates the type refuses the Session instead of skipping the record.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each declaration eagerly creates a registry-owned scope and an in-memory Loader tree. Updating or removing a declaration retires its previous revision. Agents, children and temporary historical reads retain references; releasing the final reference disposes the retired tree. Plugin registrations inherit the preset scope, and the Agent scope’s parent link controls visibility. The Host continues to share the Agent loop.

A preset service provider and its consumers must share one `cordis:group` isolation realm. Entry-local isolation does not propagate through the Agent registration scope: ordinary Context lookup outside the group, including `agent.ctx`, still selects the Host realm. `agentPresets.serviceFor()` explicitly inspects the retained composition; it does not change ordinary service lookup.

Activation auditing checks imports, missing services and globally leaked services. Import failures, activation failures and leaks reject the mount. A row waiting for a Host service stays mounted, and every read and binding re-audits it after the Host Loader tree settles, so startup order does not decide the outcome. Failure prevents new bindings to that definition. `presetForSession(session)` synchronously reads the latest recorded preset ID, or null when none is recorded. Session logs retain the preset ID and blank-session selections; recovery after restart uses the current definition of that ID and rejects a missing definition. `select` leaves a blank Session that records the requested preset and already runs its current revision unchanged, without another selection record or `tools/change`.

`inspectCompositions()` reads all revisions retained by this registry; passing an Agent context selects its exact revision, or returns an empty list when it has no binding here. Each `AgentPresetInspection` contains a preset ID, detached active-module references with their resolution bases, and leaked-service names. Inspectors query the runtime service rather than a module-local mount table; the results contain no Loader trees or fibers. [composition-inventory.ts](src/composition-inventory.ts) defines these records.

| File | Responsibility |
|---|---|
| [index.ts](src/index.ts) | Registration, revisions and Agent bindings |
| [session.ts](src/session.ts) | Preset, delegation-selection and delegation-ceiling events and projections |
| [mount.ts](src/mount.ts) | Scoped plugin trees and activation auditing |

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Scope](../../core/scope/README.md) — Registration isolation.
- [Agent](../../core/agent/README.md) — Session runtime.
- [Cordis](../../../docs/cordis-primer.md) — Plugin configuration and lifecycle.

<a id="model-experience"></a>
## Model Experience

### Preset selection

#### What the model sees

Nothing directly: the selected preset’s `plugins` own the model-visible tools and prompt sections. A delegation selection and the ceiling record are log-only and never enter model history; their only model-visible effect is which `agent_preset` values the delegation tool accepts for that Session.

#### Token effect

None from this package; each mounted `plugins` row declares its own tools and sections.

#### KV Cache effect

Existing Agents retain their plugins and prompts. New Agents build their prefixes from the current definition.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Presets are not security sandboxes: YAML and plugins can execute Host code. A user override replaces the complete child list and does not automatically merge future changes to the builtin list. Old revision implementations are not retained across process restarts.
- The stored default is not audience-checked. A `selectedDefault` written directly into the `agent-preset-registry` settings namespace takes effect without re-reading the preset’s audience; the Settings surface and the Client store refuse a model-only default before they write it.
- No shipped Client writes a delegation selection. `selectDelegation` has no caller in `packages/` outside its tests; promoting the subagent editor from the panel experiment into the Web start block stays pending.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
