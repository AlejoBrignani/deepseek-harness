/**
 * The `skill/selection` durable event and the `skillSelection` projection it
 * folds into: the latest complete list wins, a resumed or forked Session
 * rebuilds the same selection without an Agent, and the registry exposes the
 * read only while the composition mounts a projection registry.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId, SessionLogOffset, SessionSeq, SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry, { skillSelectionProjectionDefinition } from '@deepseek-ai/dsh-skill'

/** A Session store, the projection registry, and the skill registry on one context. */
async function harness(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SkillRegistry)
  return ctx
}

const selectionEvent = (seq: number, skills: readonly string[], source: 'user' | 'agent' = 'user'): SessionEvent => ({
  type: 'skill/selection',
  seq: SessionSeq(seq),
  time: seq + 1,
  data: { skills, source },
})

describe('skillSelection projection', () => {
  it('starts uncommitted and takes each later selection whole', async () => {
    const ctx = await harness()
    const session = ctx.sessions.create()
    // Never committed is not the same fact as committed-empty: only the first
    // one lets a deployment default answer for the Session.
    expect(ctx.skills.selectionFor(session)).toBeNull()
    expect(ctx.sessionProjections.snapshot(session).values.skillSelection).toBeNull()

    session.append('skill/selection', { skills: ['alpha', 'beta'], source: 'user' })
    expect(ctx.skills.selectionFor(session)).toEqual(['alpha', 'beta'])
    expect(ctx.sessionProjections.snapshot(session).values.skillSelection).toEqual(['alpha', 'beta'])

    session.append('skill/selection', { skills: [], source: 'agent' })
    expect(ctx.skills.selectionFor(session)).toEqual([])
    expect(ctx.sessionProjections.snapshot(session, new Set(['skillSelection'])).values.skillSelection).toEqual([])
  })

  it('reuses the state reference for an event it does not fold', () => {
    const state = ['alpha']
    expect(skillSelectionProjectionDefinition.apply(state, selectionEvent(0, ['beta']))).toEqual(['beta'])
    expect(skillSelectionProjectionDefinition.apply(state, {
      type: 'turn/start',
      seq: SessionSeq(0),
      time: 1,
      data: { turn: 1 },
    })).toBe(state)
  })

  it('publishes no client-visible change for an unrelated event', async () => {
    const ctx = await harness()
    const session = ctx.sessions.create()
    session.append('skill/selection', { skills: ['alpha'], source: 'user' })
    expect(ctx.sessionProjections.snapshot(session).values.skillSelection).toEqual(['alpha'])

    const published: string[] = []
    ctx.sessionProjections.onEventChanged((_session, changes) => {
      published.push(...changes.map(change => change.key))
    })
    session.append('turn/start', { turn: 1 })
    expect(published).toEqual([])
  })

  it('rebuilds the same selection for a resumed Session without an Agent', async () => {
    const ctx = await harness()
    const live = ctx.sessions.create()
    const committed = [
      live.append('skill/selection', { skills: ['alpha'], source: 'user' }),
      live.append('skill/selection', { skills: ['beta', 'gamma'], source: 'agent' }),
    ]

    const resumed = ctx.sessions.create(SessionId('resumed'), { seed: committed })
    expect(ctx.skills.selectionFor(resumed)).toEqual(['beta', 'gamma'])
  })

  it('inherits the selected list into a fork and replaces it independently', async () => {
    const ctx = await harness()
    const parent = ctx.sessions.create()
    const inherited = [parent.append('skill/selection', { skills: ['alpha'], source: 'user' })]
    const fork = ctx.sessions.create(SessionId('fork'), {
      seed: inherited,
      inheritedEventCount: SessionLogOffset(inherited.length),
      meta: { isSeeded: true, parentSession: parent.id },
    })

    expect(ctx.skills.selectionFor(fork)).toEqual(['alpha'])
    fork.append('skill/selection', { skills: ['delta'], source: 'agent' })
    expect(ctx.skills.selectionFor(fork)).toEqual(['delta'])
    expect(ctx.skills.selectionFor(parent)).toEqual(['alpha'])
  })
})

describe('SkillRegistry selection read', () => {
  it('reads nothing until a projection registry mounts, then folds the committed log', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SkillRegistry)
    const session = ctx.sessions.create()
    session.append('skill/selection', { skills: ['alpha'], source: 'user' })

    expect(ctx.skills.selectionFor(session)).toBeUndefined()
    await ctx.plugin(SessionProjectionRegistry)
    // The injected registration lands on its own fiber, so the read appears
    // once that fiber's asynchronous registration is installed.
    await vi.waitFor(() => { expect(ctx.skills.selectionFor(session)).toEqual(['alpha']) })
  })

  it('keeps reading selections committed after the projection registry mounts', async () => {
    const ctx = await harness()
    const session = ctx.sessions.create()
    session.append('skill/selection', { skills: ['alpha'], source: 'user' })
    session.append('skill/selection', { skills: ['beta'], source: 'agent' })
    expect(ctx.skills.selectionFor(session)).toEqual(['beta'])
  })

  it('drops the read when the registry fiber disposes', async () => {
    const ctx = await harness()
    const session = ctx.sessions.create()
    session.append('skill/selection', { skills: ['alpha'], source: 'user' })
    const skills = ctx.skills
    expect(skills.selectionFor(session)).toEqual(['alpha'])

    await ctx.fiber.dispose()
    expect(skills.selectionFor(session)).toBeUndefined()
  })
})
