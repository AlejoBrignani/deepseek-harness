/**
 * The durable delegation ceiling record and its Session projection, now that
 * the event lives beside the roster that answers for it.
 */

import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import {
  DELEGATION_ROSTER_REFUSAL,
  delegationCeilingOf,
  delegationCeilingProjectionDefinition,
} from '../src/session.ts'
import { harness } from './harness.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })

/** Read the ceiling of one Session over a projection this test registered. */
async function boot() {
  const ctx = await harness()
  contexts.push(ctx)
  const handle = await ctx.sessionProjections.register(delegationCeilingProjectionDefinition)
  return { ctx, handle }
}

describe('delegationCeilingProjectionDefinition', () => {
  it('declares a host-only projection at the first state version', () => {
    expect(delegationCeilingProjectionDefinition.key).toBe('agentPresetDelegationCeiling')
    expect(delegationCeilingProjectionDefinition.stateVersion).toBe(1)
    expect('wire' in delegationCeilingProjectionDefinition).toBe(false)
  })

  it('answers a Session with no record with null', async () => {
    const { ctx, handle } = await boot()
    const session = ctx.sessions.create()
    expect(delegationCeilingOf(handle, session)).toBeNull()
  })

  it('projects the recorded ceiling and its refusals', async () => {
    const { ctx, handle } = await boot()
    const session = ctx.sessions.create()
    session.append('turn/start', { turn: 1 })
    session.append('agent-preset/delegation-ceiling', {
      ceiling: ['writer', 'specialist'],
      refused: [{ preset: 'specialist', reason: DELEGATION_ROSTER_REFUSAL }],
    })

    expect(delegationCeilingOf(handle, session)).toEqual({
      ceiling: ['writer', 'specialist'],
      refused: [{ preset: 'specialist', reason: DELEGATION_ROSTER_REFUSAL }],
    })
  })

  it('keeps the first record when the log carries another', async () => {
    const { ctx, handle } = await boot()
    const session = ctx.sessions.create()
    session.append('agent-preset/delegation-ceiling', { ceiling: ['writer'], refused: [] })
    expect(delegationCeilingOf(handle, session)?.ceiling).toEqual(['writer'])
    session.append('agent-preset/delegation-ceiling', { ceiling: ['reviewer'], refused: [] })

    expect(delegationCeilingOf(handle, session)?.ceiling).toEqual(['writer'])
  })

  it('rejects malformed records at the fold', async () => {
    const { ctx, handle } = await boot()
    const malformed = (data: unknown): Session => {
      const session = ctx.sessions.create()
      session.append('agent-preset/delegation-ceiling', data as never)
      return session
    }

    expect(() => delegationCeilingOf(handle, malformed([])))
      .toThrow('requires an object payload')
    expect(() => delegationCeilingOf(handle, malformed({ ceiling: [] })))
      .toThrow('requires ceiling and refused lists')
    expect(() => delegationCeilingOf(handle, malformed({ ceiling: [''], refused: [] })))
      .toThrow('requires non-empty preset ids')
    expect(() => delegationCeilingOf(handle, malformed({ ceiling: ['writer', 'writer'], refused: [] })))
      .toThrow('repeats preset id "writer"')
    expect(() => delegationCeilingOf(handle, malformed({ ceiling: ['writer'], refused: ['writer'] })))
      .toThrow('requires refused entries with a preset and a reason')
    expect(() => delegationCeilingOf(handle, malformed({
      ceiling: ['writer'], refused: [{ preset: 'stranger', reason: DELEGATION_ROSTER_REFUSAL }],
    }))).toThrow('refuses only ids its ceiling names')
    expect(() => delegationCeilingOf(handle, malformed({
      ceiling: ['writer'],
      refused: [
        { preset: 'writer', reason: DELEGATION_ROSTER_REFUSAL },
        { preset: 'writer', reason: DELEGATION_ROSTER_REFUSAL },
      ],
    }))).toThrow('refuses preset id "writer" twice')
    expect(() => delegationCeilingOf(handle, malformed({
      ceiling: ['writer'], refused: [{ preset: 'writer', reason: '' }],
    }))).toThrow('requires a reason for refused preset id "writer"')
  })

  it('validates a persisted state before it seeds a fold', () => {
    const { stateSchema } = delegationCeilingProjectionDefinition
    expect(stateSchema.safeParse(null).success).toBe(true)
    expect(stateSchema.safeParse({ ceiling: ['writer'], refused: [] }).success).toBe(true)
    expect(stateSchema.safeParse({ ceiling: [''], refused: [] }).success).toBe(false)
    expect(stateSchema.safeParse({ ceiling: [], refused: [{ preset: 'writer', reason: '' }] }).success).toBe(false)
    expect(stateSchema.safeParse({ ceiling: [], refused: [], extra: true }).success).toBe(false)
    expect(stateSchema.safeParse([]).success).toBe(false)
  })
})
