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
 * Reconstruction reads the `agentPreset` Session projection, never the header
 * alone.
 * @module @deepseek-ai/dsh-agent-preset-registry/session
 */

import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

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
