/**
 * Preset audiences and the durable per-Session delegation selection: the menu
 * a deployment offers the model, the three states a Session's own selection can
 * be in, the blank-window lock both selections share, and the one exception
 * that lets a stranded Session select again.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createScope } from '@deepseek-ai/dsh-scope'
import { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_PRESET_AUDIENCE, resolvePresetAudience } from '../src/definition.ts'
import { agentPresetDelegationProjectionDefinition } from '../src/session.ts'
import { agentOn, contribution, declare, harness } from './harness.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })
async function setup() { const ctx = await harness(); contexts.push(ctx); return ctx }

/** One logged delegation selection, as `selectDelegation` appends it. */
function delegated(presets: readonly string[], seq: number): SessionEvent {
  return { type: 'agent-preset/delegation-selection', seq: SessionSeq(seq), time: seq, data: { presets, source: 'user' } }
}

describe('preset audience', () => {
  it('resolves a declaration naming no audience to every audience', () => {
    expect(DEFAULT_PRESET_AUDIENCE).toEqual(['user', 'model'])
    expect(resolvePresetAudience(undefined)).toEqual(['user', 'model'])
    expect(resolvePresetAudience(['model'])).toEqual(['model'])
  })

  it('rejects an empty, repeated, or unknown audience', () => {
    expect(() => resolvePresetAudience([])).toThrow('Preset audience must not be empty')
    expect(() => resolvePresetAudience(['user', 'user'])).toThrow('Duplicate preset audience: user')
    expect(() => resolvePresetAudience(['nope'])).toThrow('Unknown preset audience: nope (expected one of: user, model)')
  })

  it('refuses to register a declaration whose audience is empty or repeated', async () => {
    const ctx = await setup()
    await expect(ctx.agentPresets.register({ id: 'specialist', audience: [], plugins: [] }))
      .rejects.toThrow('Preset audience must not be empty')
    await expect(ctx.agentPresets.register({ id: 'specialist', audience: ['model', 'model'], plugins: [] }))
      .rejects.toThrow('Duplicate preset audience: model')
    expect(await ctx.agentPresets.list()).toEqual([])
  })

  it('publishes the resolved audience on every read', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('orchestrator'), order: 1, audience: ['user', 'model'] })
    await declare(ctx, { ...contribution('specialist'), order: 2, audience: ['model'] })
    await declare(ctx, { ...contribution('inherited'), order: 3 })
    expect((await ctx.agentPresets.list()).map(row => [row.id, row.audience])).toEqual([
      ['orchestrator', ['user', 'model']],
      ['specialist', ['model']],
      ['inherited', ['user', 'model']],
    ])
    const roster = await ctx.agentPresets.remoteExportList()
    expect(roster.presets.map(row => row.audience)).toEqual([['user', 'model'], ['model'], ['user', 'model']])
    expect(await ctx.agentPresets.resolve('specialist')).toEqual({ id: 'specialist', audience: ['model'] })
    const scope = createScope(ctx, {})
    expect(await ctx.agentPresets.mount(scope.ctx, 'specialist')).toEqual({ id: 'specialist', audience: ['model'] })
  })
})

describe('delegation menu', () => {
  it('lists only the model audience, in roster order', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('zeta'), order: 3, audience: ['model'] })
    await declare(ctx, { ...contribution('human'), order: 1, audience: ['user'] })
    await declare(ctx, { ...contribution('alpha'), order: 3, audience: ['model'] })
    await declare(ctx, { ...contribution('every'), order: 2 })
    expect(ctx.agentPresets.delegationMenu()).toEqual(['every', 'alpha', 'zeta'])
  })
})

describe('delegation selection', () => {
  it('reads the three states and takes each later selection whole', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const session = ctx.sessions.create()
    // Never committed is not the same fact as committed-empty: only the first
    // one lets the deployment menu answer for the Session.
    expect(ctx.agentPresets.delegationFor(session)).toBeNull()
    expect(ctx.sessionProjections.checkpoint(session).agentPresetDelegation?.val).toBeNull()

    ctx.agentPresets.selectDelegation(session, ['specialist'], 'user')
    expect(ctx.agentPresets.delegationFor(session)).toEqual(['specialist'])
    // Each read hands back its own copy of the committed state.
    expect(ctx.agentPresets.delegationFor(session)).not.toBe(ctx.agentPresets.delegationFor(session))
    expect(ctx.sessionProjections.checkpoint(session).agentPresetDelegation?.val).toEqual(['specialist'])

    ctx.agentPresets.selectDelegation(session, [], 'agent')
    expect(ctx.agentPresets.delegationFor(session)).toEqual([])
    expect(session.snapshotEvents().map(event => event.data)).toEqual([
      { presets: ['specialist'], source: 'user' },
      { presets: [], source: 'agent' },
    ])
  })

  it('reuses the state reference for an event it does not fold', () => {
    const state = ['specialist']
    expect(agentPresetDelegationProjectionDefinition.apply(state, delegated(['other'], 0))).toEqual(['other'])
    expect(agentPresetDelegationProjectionDefinition.apply(state, {
      type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 },
    })).toBe(state)
    expect(agentPresetDelegationProjectionDefinition.stateSchema.parse(null)).toBeNull()
  })

  it('rejects an unknown id, a preset with no model audience, and a repeated id', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    await declare(ctx, { ...contribution('human'), audience: ['user'] })
    const session = ctx.sessions.create()
    expect(() => { ctx.agentPresets.selectDelegation(session, ['absent'], 'user') }).toThrow('Unknown agent preset: absent')
    expect(() => { ctx.agentPresets.selectDelegation(session, ['human'], 'user') })
      .toThrow('Agent preset "human" declares no "model" audience; delegable presets: specialist')
    expect(() => { ctx.agentPresets.selectDelegation(session, ['specialist', 'specialist'], 'user') })
      .toThrow('Delegation selection repeats agent preset "specialist"')
    expect(session.snapshotEvents()).toEqual([])
  })

  it('names no delegable preset when the deployment declares no model audience', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('human'), audience: ['user'] })
    const session = ctx.sessions.create()
    expect(() => { ctx.agentPresets.selectDelegation(session, ['human'], 'user') })
      .toThrow('delegable presets: none')
  })

  it('refuses a selection after the first turn, by the lock select applies', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard') })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const open = await agentOn(ctx, 'delegation-open')
    open.session.append('turn/start', { turn: 1 })
    expect(() => { ctx.agentPresets.selectDelegation(open.session, ['specialist'], 'user') }).toThrow('already started')
    // The closed window is the primary fact: an invalid payload cannot change it.
    expect(() => { ctx.agentPresets.selectDelegation(open.session, ['absent'], 'user') }).toThrow('already started')
    expect(ctx.agentPresets.delegationFor(open.session)).toBeNull()

    const closed = await agentOn(ctx, 'delegation-closed')
    closed.session.append('turn/start', { turn: 1 })
    closed.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(() => { ctx.agentPresets.selectDelegation(closed.session, ['specialist'], 'user') }).toThrow('already started')

    // The lock reports the preset the Session already runs when it has one.
    const recorded = await agentOn(ctx, 'delegation-recorded')
    expect(await ctx.agentPresets.select(recorded, 'standard')).toBe('standard')
    recorded.session.append('turn/start', { turn: 1 })
    expect(() => { ctx.agentPresets.selectDelegation(recorded.session, ['specialist'], 'user') }).toThrow('already started')
    expect(ctx.agentPresets.delegationFor(recorded.session)).toBeNull()
  })
})

describe('stranded delegation repair', () => {
  /** The thrown refusal, so a test can assert its stable code and not only its message. */
  function refusal(run: () => void): unknown {
    try { run() } catch (error) { return error }
    return undefined
  }

  it('admits a reselection after the first turn when the recorded selection names nothing offered', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('reviewer'), order: 1, audience: ['model'] })
    const retired = await declare(ctx, { ...contribution('retired'), order: 2, audience: ['model'] })
    const agent = await agentOn(ctx, 'stranded-retired')
    ctx.agentPresets.selectDelegation(agent.session, ['retired'], 'user')
    agent.session.append('turn/start', { turn: 1 })
    // The preset leaves the roster, so the Session's own selection names nothing it offers.
    await retired.dispose()
    expect(ctx.agentPresets.delegationMenu()).toEqual(['reviewer'])

    // The repair admits only ids the roster offers the model: a refused payload
    // writes no event, and the recorded selection stands.
    expect(() => { ctx.agentPresets.selectDelegation(agent.session, ['standard'], 'user') })
      .toThrow('Agent preset "standard" declares no "model" audience')
    expect(() => { ctx.agentPresets.selectDelegation(agent.session, ['absent'], 'user') })
      .toThrow('Unknown agent preset: absent')
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['retired'])

    // The repair is a new event with its own source; the earlier record stands.
    ctx.agentPresets.selectDelegation(agent.session, ['reviewer'], 'agent')
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['reviewer'])
    expect(agent.session.snapshotEvents()
      .filter(event => event.type === 'agent-preset/delegation-selection')
      .map(event => event.data)).toEqual([
      { presets: ['retired'], source: 'user' },
      { presets: ['reviewer'], source: 'agent' },
    ])

    // The exception is spent once the selection names something the roster
    // offers: the window closes again behind the repair.
    expect(refusal(() => { ctx.agentPresets.selectDelegation(agent.session, [], 'user') }))
      .toMatchObject({ code: 'agent-preset/locked' })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['reviewer'])
  })

  it('admits the repair when the recorded ceiling leaves the selection outside the offer', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('reviewer'), order: 1, audience: ['model'] })
    await declare(ctx, { ...contribution('writer'), order: 2, audience: ['model'] })
    const agent = await agentOn(ctx, 'stranded-by-ceiling')
    // The deployment ceiling offers one id; this Session selected the other one
    // while it was still blank.
    agent.session.append('agent-preset/delegation-ceiling', { ceiling: ['writer'], refused: [] })
    ctx.agentPresets.selectDelegation(agent.session, ['reviewer'], 'user')
    agent.session.append('turn/start', { turn: 1 })
    // The roster still declares `reviewer`, so the roster alone would keep the
    // lock; the ceiling this Session recorded leaves it outside the offer.
    expect(ctx.agentPresets.delegationMenu()).toEqual(['reviewer', 'writer'])

    ctx.agentPresets.selectDelegation(agent.session, ['writer'], 'agent')
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['writer'])
  })

  it('keeps the lock while the selection still intersects the recorded ceiling', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('reviewer'), order: 1, audience: ['model'] })
    await declare(ctx, { ...contribution('writer'), order: 2, audience: ['model'] })
    const agent = await agentOn(ctx, 'ceiling-intersects')
    agent.session.append('agent-preset/delegation-ceiling', {
      ceiling: ['reviewer', 'writer'],
      refused: [],
    })
    ctx.agentPresets.selectDelegation(agent.session, ['reviewer'], 'user')
    agent.session.append('turn/start', { turn: 1 })

    expect(refusal(() => { ctx.agentPresets.selectDelegation(agent.session, ['writer'], 'user') }))
      .toMatchObject({ code: 'agent-preset/locked', message: 'This session has already started' })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['reviewer'])
  })

  it('treats a Session that recorded no ceiling as unrestricted', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('reviewer'), order: 1, audience: ['model'] })
    await declare(ctx, { ...contribution('writer'), order: 2, audience: ['model'] })
    const agent = await agentOn(ctx, 'ceiling-absent')
    ctx.agentPresets.selectDelegation(agent.session, ['reviewer'], 'user')
    agent.session.append('turn/start', { turn: 1 })
    expect(agent.session.snapshotEvents().some(event => event.type === 'agent-preset/delegation-ceiling'))
      .toBe(false)

    // No ceiling restricts this Session, so the roster is the whole offer and
    // one recorded id still names something it may delegate to.
    expect(refusal(() => { ctx.agentPresets.selectDelegation(agent.session, ['writer'], 'user') }))
      .toMatchObject({ code: 'agent-preset/locked' })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['reviewer'])
  })

  it('keeps the lock on an empty selection, which is a decision and not a stranded state', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const agent = await agentOn(ctx, 'stranded-empty')
    ctx.agentPresets.selectDelegation(agent.session, [], 'user')
    agent.session.append('turn/start', { turn: 1 })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual([])

    expect(refusal(() => { ctx.agentPresets.selectDelegation(agent.session, ['specialist'], 'user') }))
      .toMatchObject({ code: 'agent-preset/locked' })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual([])
  })

  it('keeps the lock while any recorded id is still offered', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const retired = await declare(ctx, { ...contribution('retired'), order: 1, audience: ['model'] })
    const agent = await agentOn(ctx, 'stranded-partial')
    ctx.agentPresets.selectDelegation(agent.session, ['specialist', 'retired'], 'user')
    agent.session.append('turn/start', { turn: 1 })
    // One recorded id leaves the roster; the other still names something offered.
    await retired.dispose()

    expect(refusal(() => { ctx.agentPresets.selectDelegation(agent.session, ['specialist'], 'user') }))
      .toMatchObject({ code: 'agent-preset/locked', message: 'This session has already started' })
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['specialist', 'retired'])
  })

  it('leaves the preset identity locked on a stranded session', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard'), audience: ['user'] })
    await declare(ctx, { ...contribution('reviewer'), audience: ['model'] })
    const retired = await declare(ctx, { ...contribution('retired'), order: 1, audience: ['model'] })
    const agent = await agentOn(ctx, 'stranded-preset')
    ctx.agentPresets.selectDelegation(agent.session, ['retired'], 'user')
    agent.session.append('turn/start', { turn: 1 })
    await retired.dispose()

    // The repair relaxes the delegation selection alone: which composition the
    // Session runs stays closed to it.
    await expect(ctx.agentPresets.select(agent, 'standard')).rejects.toThrow('already started')
    expect(ctx.agentPresets.presetForSession(agent.session)).toBeNull()
    ctx.agentPresets.selectDelegation(agent.session, ['reviewer'], 'user')
    expect(ctx.agentPresets.delegationFor(agent.session)).toEqual(['reviewer'])
  })
})

describe('preset selection audience', () => {
  it('refuses a preset with no user audience and still accepts one with both', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard') })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    await declare(ctx, { ...contribution('orchestrator'), audience: ['user', 'model'] })
    const agent = await agentOn(ctx, 'audience')

    await expect(ctx.agentPresets.select(agent, 'specialist'))
      .rejects.toThrow('Agent preset "specialist" is not selectable by a user (audience: model)')
    expect(ctx.agentPresets.presetForSession(agent.session)).toBeNull()

    expect(await ctx.agentPresets.select(agent, 'orchestrator')).toBe('orchestrator')
    expect(ctx.agentPresets.presetForSession(agent.session)).toBe('orchestrator')
  })
})

describe('delegation inheritance', () => {
  it('gives a subagent child the selection its creator committed', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const parent = ctx.sessions.create()
    ctx.agentPresets.selectDelegation(parent, ['specialist'], 'user')

    const child = await ctx.agents.create({
      sessionId: SessionId('inherited-child'),
      meta: { origin: 'subagent', parentSession: parent.id },
    })
    expect(ctx.agentPresets.delegationFor(child.agent.session)).toEqual(['specialist'])
    expect(child.agent.session.snapshotEvents().map(event => event.data))
      .toEqual([{ presets: ['specialist'], source: 'agent' }])
  })

  it('leaves a child uncommitted when its creator never chose', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const parent = ctx.sessions.create()

    const child = await ctx.agents.create({
      sessionId: SessionId('uncommitted-child'),
      meta: { origin: 'subagent', parentSession: parent.id },
    })
    expect(ctx.agentPresets.delegationFor(child.agent.session)).toBeNull()
    expect(child.agent.session.snapshotEvents()).toEqual([])
  })

  it('keeps a selection the child already carried', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const parent = ctx.sessions.create()
    ctx.agentPresets.selectDelegation(parent, ['specialist'], 'user')

    const child = await ctx.agents.create({
      sessionId: SessionId('seeded-child'),
      meta: { origin: 'subagent', parentSession: parent.id, isSeeded: true },
      seed: [delegated([], 0)],
      inheritedEventCount: SessionLogOffset(1),
    })
    expect(ctx.agentPresets.delegationFor(child.agent.session)).toEqual([])
    // The seeded selection stands alone: creation adds no second one.
    expect(child.agent.session.snapshotEvents()
      .filter(event => event.type === 'agent-preset/delegation-selection')).toHaveLength(1)
  })

  it.each([
    ['a top-level session', {}],
    ['a child without a creator', { origin: 'subagent' as const }],
    ['a child whose creator is offline', { origin: 'subagent' as const, parentSession: SessionId('offline-parent') }],
  ])('leaves %s alone', async (_name, meta) => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const child = await ctx.agents.create({ sessionId: SessionId('unrelated-child'), meta })
    expect(ctx.agentPresets.delegationFor(child.agent.session)).toBeNull()
    expect(child.agent.session.snapshotEvents()).toEqual([])
  })

  it('creates the child even when the inherited selection cannot be read', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const parent = ctx.sessions.create()
    ctx.agentPresets.selectDelegation(parent, ['specialist'], 'user')
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const refused = vi.spyOn(ctx.agentPresets, 'delegationFor').mockImplementation(() => {
      throw new Error('selection read refused')
    })

    const child = await ctx.agents.create({
      sessionId: SessionId('refused-child'),
      meta: { origin: 'subagent', parentSession: parent.id },
    })
    refused.mockRestore()

    expect(String(warn.mock.calls[0]?.[0])).toContain('selection read refused')
    expect(child.agent.session.snapshotEvents()).toEqual([])
  })
})

describe('carried preset selection', () => {
  it('rebinds a blank agent to a preset no person may select', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard') })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const agent = await agentOn(ctx, 'carried')

    await expect(ctx.agentPresets.select(agent, 'specialist')).rejects.toThrow('not selectable by a user')
    expect(await ctx.agentPresets.selectCarried(agent, 'specialist')).toBe('specialist')
    expect(ctx.agentPresets.presetForSession(agent.session)).toBe('specialist')
  })

  it('refuses a carried selection once the session started', async () => {
    const ctx = await setup()
    await declare(ctx, { ...contribution('standard') })
    await declare(ctx, { ...contribution('specialist'), audience: ['model'] })
    const agent = await agentOn(ctx, 'carried-locked')
    agent.session.append('turn/start', { turn: 1 })

    await expect(ctx.agentPresets.selectCarried(agent, 'specialist')).rejects.toThrow('already started')
    expect(ctx.agentPresets.presetForSession(agent.session)).toBeNull()
  })
})
