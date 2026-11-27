/**
 * The session-log records of which preset a session actually runs and which
 * presets it lets the model delegate to.
 *
 * The creation header names the preset a session STARTED with, and it is
 * deep-frozen because that is a creation fact. A session may still change
 * preset while it is blank, and the effect of that change outlives the blank
 * window: the first turn — and every turn after it — runs under the newly
 * mounted composition. Recording the change is what keeps the log honest, and
 * it is required outright by the repo's model-visible ⟺ logged rule, since the
 * preset decides the tool schemas and prompt sections the model sees.
 *
 * The deployment ceiling is recorded here too, because this package owns the
 * roster that answers for it: the record and its refusal reasons are read back
 * by the repair predicate below, and by the delegation tool that writes them.
 *
 * Reconstruction reads the `agentPreset` Session projection, never the header
 * alone.
 * @module @deepseek-ai/dsh-agent-preset-registry/session
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

/** One ceiling id the preset roster refuses to offer the model. */
export interface DelegationCeilingRefusal {
  /** Preset id the deployment ceiling names. */
  readonly preset: string
  /** Roster rule that refuses the id, recorded so a reader never re-derives it. */
  readonly reason: string
}

/** Deployment delegation ceiling copied into one Session when it was created. */
export interface DelegationCeilingState {
  /** Preset ids the deployment offers the model, in configured order. */
  readonly ceiling: readonly string[]
  /** Ceiling ids the roster refuses, as read when the Session was created. */
  readonly refused: readonly DelegationCeilingRefusal[]
}

/**
 * Roster rule recorded for a ceiling id the preset registry does not offer the
 * model. The registry exposes only its model-facing menu, so the two causes —
 * an undeclared id and a declared one without a `model` audience — are
 * indistinguishable here and stay one rule.
 */
export const DELEGATION_ROSTER_REFUSAL =
  'the preset roster declares no such preset, or declares it without a "model" audience'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * The session's agent preset was chosen after creation, while the session
     * was still blank. Log-only: it records the composition later turns ran
     * under, so a resumed or forked session rebuilds the same one instead of
     * the header's creation-time value. Subagent restoration reads this saved
     * selection independently of its creator (`dsh-subagent` README,
     * "Restoring child composition").
     */
    'agent-preset/selected': { agentPreset: string }
    /**
     * The complete set of presets the model may name when this session
     * delegates, chosen while the session was still blank. Log-only: it never
     * carries a `surfaceOp` and never enters model history, so it is invisible
     * to the model it constrains. Required and not ignorable: the set decides
     * which `agent_preset` values the tool schema accepts and which child
     * compositions a delegation may mount, so dropping it would silently widen
     * a resumed or forked session to its deployment menu.
     */
    'agent-preset/delegation-selection': {
      /** Complete selected set; a later event replaces this one. */
      readonly presets: readonly string[]
      /** Who changed the selection: the human surface or the agent. */
      readonly source: 'user' | 'agent'
    }
    /**
     * Records the deployment delegation ceiling this Session was created under,
     * with the ceiling ids the preset roster refuses. Appended once, before the
     * first model request; absence means the deployment configured no ceiling,
     * which restricts nothing. A child records the narrower of its parent's
     * record and the value the deployment carries at that moment, so the
     * intersection never widens what the parent offered. Log-only: it carries
     * no `surfaceOp` and never enters model history, so it is invisible to the
     * model it constrains.
     *
     * Required on read, not ignorable: `Session.append` sets no `ignorable`
     * marker on an in-map event, so a reader that predates this type refuses
     * the Session instead of skipping the record.
     */
    'agent-preset/delegation-ceiling': DelegationCeilingState
  }
}

const agentPresetSchema = z.union([z.string(), z.null()])

/** Current Session preset, initialized from its header and advanced by selection events. */
export const agentPresetProjectionDefinition = {
  key: 'agentPreset',
  stateSchema: agentPresetSchema,
  init: header => header.agentPreset ?? null,
  apply: (state, event) => event.type === 'agent-preset/selected'
    ? event.data.agentPreset
    : state,
  wire: { viewSchema: agentPresetSchema, view: state => state },
  stateVersion: 1,
} satisfies ProjectionDefinition<'agentPreset', string | null>

const agentPresetDelegationSchema = z.array(z.string()).nullable()

/**
 * Delegation selection recorded for a Session: `null` until it commits a
 * selection event, and the committed list after, empty included. The fold
 * takes the latest event whole, so replayed, forked, and live logs reach the
 * same state.
 *
 * The two absences are deliberately different states. `null` says the Session
 * never chose, which is the one case a deployment menu may answer for; `[]`
 * says the Session chose nothing, which no menu may override.
 *
 * Host-only: the set gates the delegation tool's schema and execution, so no
 * client view publishes it.
 */
export const agentPresetDelegationProjectionDefinition = {
  key: 'agentPresetDelegation',
  stateSchema: agentPresetDelegationSchema,
  init: () => null,
  apply: (state, event) => event.type === 'agent-preset/delegation-selection'
    ? [...event.data.presets]
    : state,
  stateVersion: 1,
} satisfies ProjectionDefinition<'agentPresetDelegation', string[] | null>

/** Reject a malformed ceiling record at the durable and projection boundaries. */
function assertDelegationCeilingState(value: unknown): asserts value is DelegationCeilingState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('agent-preset/delegation-ceiling requires an object payload')
  }
  const record = value as Record<string, unknown>
  const ceiling = record['ceiling']
  const refused = record['refused']
  if (!Array.isArray(ceiling) || !Array.isArray(refused)) {
    throw new Error('agent-preset/delegation-ceiling requires ceiling and refused lists')
  }
  const ids = new Set<string>()
  for (const id of ceiling as readonly unknown[]) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error('agent-preset/delegation-ceiling requires non-empty preset ids')
    }
    if (ids.has(id)) {
      throw new Error(`agent-preset/delegation-ceiling repeats preset id "${id}"`)
    }
    ids.add(id)
  }
  const refusedIds = new Set<string>()
  for (const entry of refused as readonly unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error('agent-preset/delegation-ceiling requires refused entries with a preset and a reason')
    }
    const preset = (entry as Record<string, unknown>)['preset']
    const reason = (entry as Record<string, unknown>)['reason']
    if (typeof preset !== 'string' || !ids.has(preset)) {
      throw new Error('agent-preset/delegation-ceiling refuses only ids its ceiling names')
    }
    if (refusedIds.has(preset)) {
      throw new Error(`agent-preset/delegation-ceiling refuses preset id "${preset}" twice`)
    }
    if (typeof reason !== 'string' || reason.length === 0) {
      throw new Error(`agent-preset/delegation-ceiling requires a reason for refused preset id "${preset}"`)
    }
    refusedIds.add(preset)
  }
}

const delegationCeilingSchema: z.ZodType<DelegationCeilingState | null> = z.object({
  ceiling: z.array(z.string().min(1)),
  refused: z.array(z.object({
    preset: z.string().min(1),
    reason: z.string().min(1),
  }).strict()),
}).strict().nullable()

/**
 * Host-only projection of the durable delegation ceiling: `null` until the
 * Session records one, and the recorded value after. The first record wins, so
 * a resumed Session keeps the ceiling it started under.
 */
export const delegationCeilingProjectionDefinition = {
  key: 'agentPresetDelegationCeiling',
  stateVersion: 1,
  stateSchema: delegationCeilingSchema,
  init: () => null,
  apply: (state, event) => {
    if (state !== null || event.type !== 'agent-preset/delegation-ceiling') return state
    const data = event.data
    assertDelegationCeilingState(data)
    return { ceiling: [...data.ceiling], refused: data.refused.map(entry => ({ ...entry })) }
  },
} satisfies ProjectionDefinition<'agentPresetDelegationCeiling', DelegationCeilingState | null>

/**
 * Read the delegation ceiling a Session recorded.
 * @param delegationCeilingProjectionHandle - registered ceiling projection reader.
 * @param session - Session whose durable ceiling is read.
 * @returns a detached record, or null when the Session carries no ceiling event.
 */
export function delegationCeilingOf(
  delegationCeilingProjectionHandle: Pick<ProjectionHandle<DelegationCeilingState | null>, 'stateOf'>,
  session: Session,
): DelegationCeilingState | null {
  const state = delegationCeilingProjectionHandle.stateOf(session)
  if (state === null) return null
  return { ceiling: [...state.ceiling], refused: state.refused.map(entry => ({ ...entry })) }
}
