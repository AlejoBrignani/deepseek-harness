/**
 * The session's durable record of which skills the model may be offered.
 *
 * The registry catalog comes from watched roots and reports what exists; this
 * event reports what the session selected. It is a complete list, not a delta,
 * so a later event replaces the earlier one and a resumed or forked session
 * rebuilds the same selection instead of starting over. Log-only: the model's
 * input is the catalog `dsh-tool-skill` publishes, never this record.
 *
 * Reconstruction reads the `skillSelection` Session projection, which folds
 * the committed log without activating an Agent.
 * @module @deepseek-ai/dsh-skill/session
 */

import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * Selected skill names, complete as of the latest selection event, or
     * `null` when the Session never committed one and the deployment default
     * answers for it.
     */
    skillSelection: readonly string[] | null
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * The session's model-invocable skill selection, complete and replacing.
     * Log-only: it records which skills later turns may be offered and load,
     * so a resumed or forked session rebuilds the same selection instead of
     * the deployment default. Required, not ignorable: dropping it would
     * change the catalog the model sees.
     */
    'skill/selection': {
      /** Complete selected set; a later event replaces this one. */
      readonly skills: readonly string[]
      /** Who changed the selection: the human surface or the agent. */
      readonly source: 'user' | 'agent'
    }
  }
}

/**
 * Selection recorded for a Session: `null` until it commits a selection event,
 * and the committed list after, empty included. The fold takes the latest event
 * whole, so replayed, forked, and live logs reach the same state.
 *
 * The two absences are deliberately different states. `null` says the Session
 * never chose, which is the one case a deployment default may answer for; `[]`
 * says the Session chose nothing, which no default may override.
 */
export const skillSelectionProjectionDefinition = {
  key: 'skillSelection',
  stateSchema: z.array(z.string()).nullable(),
  init: () => null,
  apply: (state, event) => event.type === 'skill/selection' ? [...event.data.skills] : state,
  wire: { viewSchema: z.array(z.string()).nullable(), view: state => state },
  stateVersion: 2,
} satisfies ProjectionDefinition<'skillSelection', string[] | null>
