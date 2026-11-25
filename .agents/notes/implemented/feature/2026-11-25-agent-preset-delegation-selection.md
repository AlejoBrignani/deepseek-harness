# Agent Note: Agent preset delegation selection

Status: implemented

English | [中文](2026-11-25-agent-preset-delegation-selection.zh.md)

## Problem

A preset declares an Agent's composition, and every Session names the one it runs. Two questions had no answer in that vocabulary: which presets a person may start a Session with, and which presets a Session's model may name as a delegation target. The second is narrower than the deployment's roster — a Session may want to offer its children fewer targets than the deployment declares — and nothing durable recorded that narrowing.

## Decision

The selection lives in the preset registry, as the log-only `agent-preset/delegation-selection` event carrying the complete selected id list and whether the human surface or the agent chose it. The ids are preset ids; the registry already owns the roster and one projection per Session, so a second owner in the delegation tool would have to read the same roster and duplicate the same per-Session fold. `delegationMenu()` publishes the deployment ceiling from the roster, `selectDelegation()` commits a Session's set, and `delegationFor()` reads it back as a detached copy for the tool's execution path. `audience` on the declaration states who may select a preset at all: `user` for a person starting a Session, `model` for the model naming a delegation target, both when omitted.

A Session's selection is a narrowing of its tool's ceiling, applied as an intersection, so it can never enable an id the deployment does not offer. A subagent child that has committed no selection of its own records its parent's list with `source: 'agent'`; the intersection keeps the child's own ceiling authoritative, so inheritance narrows and never widens.

## Why the tool schema advertises the deployment ceiling

The `agent_preset` parameter lists ids, and a tool definition's `parameters` is static. One registration serves every Session sharing a preset revision, so a schema built from the calling Session would have to be per-Session — which the tool registry does not provide, and which would also invalidate the shared prefix for every Session on each selection. The schema therefore carries the ceiling, and the Session's selection is applied in the execution path, where the effective set is the ceiling intersected with the registry's model-facing menu and then with the Session's selection.

The assumed cost is a schema that can name an id the Session narrowed away; that call refuses with a message naming the Session's selection. Hiding the tool instead would be worse in two ways: a ceiling that no declaration makes delegable would remove delegation silently instead of reporting the ids, and the system-prompt delegation guidance lists visible tools, so a hidden tool would drop that guidance without stating why.

## Why an empty selection differs from none

An empty selection and no selection are different facts and the projection keeps them apart: `delegationFor` returns `[]` after a Session commits an empty set and `null` while it never committed one. `null` is the only state a deployment menu may answer for, because the Session has expressed nothing and the deployment's default is the honest reading. `[]` is a decision — this Session delegates to nothing — and no deployment menu may override it. Collapsing them would make "delegate to nothing" indistinguishable from "not asked yet", which would either resurrect delegation the Session refused or disable it before anyone chose.

## Why a carried composition is not a choice

The audience rule answers one question: may a person start a Session with this preset. A mechanism reproducing the composition a Session already runs is not answering it. Schedule reserves the Session for a reminder with the scheduling Session's own preset, so enforcing the rule there would refuse the reminder of any Session whose preset no person may select, and the caller cannot say which of the two facts it meant. The two therefore have separate entry points: `create` and `select` apply the rule, while the non-remote `createCarried` and `selectCarried` reproduce a composition under the same blank window, the same per-Agent ordering, and the same log record. Keeping the carried entry points off the remote surface is what leaves the rule without a wire bypass. The webhook stays outside it for the same reason: its preset comes from a deployment-authored rule, not from a person choosing a composition.

## Alternatives considered

Keeping the selection in the delegation tool was rejected: the ids name presets, the roster lives in the registry, and the tool would still need the registry's per-Session state, leaving two owners for one fact. Encoding the selection in the tool's `parameters` was rejected for the reason above. Hiding the tool whenever the effective set is empty was rejected because it cannot distinguish an unusable deployment ceiling from a Session's explicit refusal. Treating an empty selection as "no selection" was rejected because it silently widens a resumed or forked Session back to the deployment menu.

## Consequences

The narrowing is durable and survives resume and fork, and the event is required rather than ignorable, so a reader that cannot interpret it refuses the log instead of reconstructing a Session whose delegation set differs. The schema advertises the ceiling in every Session, and `agent_preset` refusals distinguish "the session narrowed this away" from "the deployment cannot delegate this".

One gap remains: a `selectedDefault` written directly into the `agent-preset-registry` settings namespace decides the deployment default without an audience check. The Settings surface and the Client store refuse a model-only default before writing, and `select` refuses a non-`user` preset for the human surface, but the namespace itself validates none of that.

A second gap is the surface that edits a selection. No shipped Client writes one, so `selectDelegation` has no caller in `packages/` outside its tests and the panel experiment is its only editor. The mechanism works without one — a Session that never chooses follows the deployment menu — and promoting the subagent editor into the Web start block stays pending.

## Testing

`pnpm exec vitest run packages/preset/agent-preset-registry` covers registration audiences, the selection states, refusals, and inheritance, at 100% per-file coverage for `packages/preset/agent-preset-registry/src`. `packages/subagent/tool-subagent/tests/delegation-policy.spec.ts` and `preset-selection.spec.ts` cover the ceiling intersection and the two refusal wordings; `packages/api/session-controller/tests/session-presets.host.spec.ts` covers the creation funnel, and `packages/schedule/schedule/tests/targets.spec.ts` covers a carried preset crossing the creation boundary. Reader admission is covered by `packages/session/session-persistence/tests/storage-contract.spec.ts` and `packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts`.

No recorded-session snapshot exercises the selection: no committed log carries `agent-preset/delegation-selection`, so the replay lanes reproduce unchanged, and recording a case that commits one needs a key.

## Related

- [Declarative Agent presets](../architecture/2026-09-18-declarative-agent-presets.md) — the registry, its declarations, and revision retention.
- [Independent spawn preset selection and restoration](2026-09-20-spawn-agent-preset-selection.md) — which preset a child runs; this note decides which presets a Session offers as delegation targets.
- [Preset-owned subagent composition](../simplification/2026-10-09-preset-owned-subagent-composition.md) — the preset remains the single source of a child's persona and tools.
