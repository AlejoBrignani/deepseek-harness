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
    /** Selected skill names, complete as of the latest selection event. */
    skillSelection: readonly string[]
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
 * Selection recorded for a Session, empty until it commits a selection event.
 * The fold takes the latest event whole, so replayed, forked, and live logs
 * reach the same state.
 */
export const skillSelectionProjectionDefinition = {
  key: 'skillSelection',
  stateSchema: z.array(z.string()),
  init: () => [],
  apply: (state, event) => event.type === 'skill/selection' ? [...event.data.skills] : state,
  wire: { viewSchema: z.array(z.string()), view: state => state },
  stateVersion: 1,
} satisfies ProjectionDefinition<'skillSelection', string[]>
