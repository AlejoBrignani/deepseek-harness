/** Deployment configuration and model-facing selection for spawn presets. */
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import SubagentRuntime, { applyChildComposition } from '@deepseek-ai/dsh-subagent'
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as tool from '../src/index.ts'
import { SubagentDelegationCeilingConfig } from '../src/delegation-ceiling-settings.ts'
import { SubagentPresetSelection } from '../src/preset-selection.ts'
import { mountScriptedProvider, type Config as ProviderConfig } from './scripted-provider.ts'
import { callSubagent, testToolSignal, text } from './harness.ts'

const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

async function mountSpawn(ctx: Context, providerName: string): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tool-preset-'))
  roots.push(root)
  await ctx.plugin(JsonlSessionPersistence, { root })
  await ctx.plugin(SubagentSpawn, { providerName })
}

/**
 * Mount the real delegation stack with one deployment ceiling.
 * @param config - deployment configuration of the tool row.
 * @param providerConfig - overrides for the scripted provider under test.
 * @param ceiling - deployment ceiling ids; omission configures none.
 * @returns the booted context, the provider's start spy, and the preset disposers.
 */
async function setup(
  config: Omit<tool.Config, 'provider'>,
  providerConfig: Partial<ProviderConfig> = {},
  ceiling?: readonly string[],
  settings: { delegationEnabled?: boolean } = {},
) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(AgentPresets, { default: 'writer' })
  const presets = new Map<string, () => Promise<void>>()
  for (const id of ['writer', 'reviewer']) {
    presets.set(id, await ctx.agentPresets.register({ id, description: `${id} persona`, plugins: [] }))
  }
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  const onStart = vi.fn()
  const provider = await mountScriptedProvider(ctx, {
    name: 'custom-spawn', capabilities: { agentPreset: true }, onStart, ...providerConfig,
  })
  await ctx.plugin(SubagentDelegationCeilingConfig, {
    ...ceiling === undefined ? {} : { allowedAgentPresets: [...ceiling] },
    ...settings,
  })
  ctx.loader.builtins.subagentTool = tool
  await ctx.loader.root.update([{
    id: 'tool', name: 'cordis:subagentTool', inject: ['agentPresets'],
    config: { provider: 'custom-spawn', ...config },
  }])
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  return { ctx, onStart, provider, presets }
}

const args = { description: 'review task', prompt: 'Review this change.' }

/** The provider facts preset selection reads, without a start implementation. */
function descriptor(overrides: { agentPreset?: boolean; inheritsParentContext?: boolean } = {}): SubagentProvider {
  return {
    name: 'preset-descriptor',
    capabilities: {
      agentOptions: false,
      agentPreset: overrides.agentPreset ?? true,
      outputSchema: false,
      depthLimit: false,
    },
    inheritsParentContext: overrides.inheritsParentContext ?? false,
  }
}

/** Tool names the given Agent's next step would declare, after its registration conditions run. */
async function stepToolNames(ctx: Context, agent: Agent): Promise<string[]> {
  const toolSet = await ctx.tools.resolve({
    agent, modelSelection: { provider: 'test', model: 'test' }, signal: testToolSignal,
  })
  try {
    return ctx.tools.schemas(agent, toolSet).map(schema => schema.name)
  } finally {
    toolSet.dispose()
  }
}

describe('spawn preset selection', () => {
  it.each([false, true])('selects presets with modelSelection=%s and enforces route authorization', async (modelSelection) => {
    const { ctx, onStart } = await setup({ modelSelection }, {}, ['writer', 'reviewer'])
    const schema = ctx.tools.schemas().find(schema => schema.name === 'subagent')
    expect(JSON.stringify(schema)).toContain('agent_preset')
    expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])
    expect(schema?.parameters.properties).toHaveProperty('agent_preset')
    expect(Object.hasOwn(schema!.parameters.properties!, 'model')).toBe(modelSelection)
    expect((await callSubagent(ctx, { ...args, agent_preset: 'reviewer' })).isError).not.toBe(true)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({
      agentPreset: 'reviewer',
    }))
    const rejected = await callSubagent(ctx, {
      ...args, agent_preset: 'reviewer', provider: 'unapproved', model: 'unapproved',
    })
    expect(rejected.isError).toBe(true)
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('uses a default without exposing a model selector', async () => {
    const { ctx, onStart } = await setup({ agentPreset: 'reviewer' })
    expect(JSON.stringify(ctx.tools.schemas())).not.toContain('agent_preset')
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'reviewer' }))
    const forced = await callSubagent(ctx, { ...args, agent_preset: 'writer' })
    expect(forced.isError).toBe(true)
    expect(text(forced)).toContain('agent_preset is not offered by this tool instance')
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it.each([
    { label: 'no ceiling', ceiling: undefined },
    { label: 'a ceiling', ceiling: ['writer', 'reviewer'] },
  ])('preserves inheritance when no default or argument is supplied with $label', async ({ ceiling }) => {
    const { ctx, onStart } = await setup({}, {}, ceiling)
    await callSubagent(ctx, args)
    expect(onStart.mock.calls[0]?.[0]).not.toHaveProperty('agentPreset')
  })

  it('uses the default when a selectable argument is omitted and rejects ids outside the ceiling', async () => {
    const { ctx, onStart } = await setup({ agentPreset: 'reviewer' }, {}, ['writer', 'reviewer'])
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'reviewer' }))
    const outside = await callSubagent(ctx, { ...args, agent_preset: 'absent' })
    expect(outside.isError).toBe(true)
    // The published enum rejects an id outside the ceiling before execution.
    expect(text(outside)).toContain('invalid arguments: "agent_preset" must be one of ["writer","reviewer"]')
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it.each([
    { config: { agentPreset: '' }, ceiling: undefined },
    { config: {}, ceiling: ['writer', 'writer'] },
    { config: {}, ceiling: [''] },
  ])('rejects invalid deployment choices before registration: %j', async ({ config, ceiling }) => {
    await expect(setup(config, {}, ceiling)).rejects.toThrow()
  })

  it('names the settings row that owns the list when the default falls outside the ceiling', async () => {
    await expect(setup({ agentPreset: 'writer' }, {}, ['reviewer'])).rejects.toThrow(
      /agentPreset "writer" is outside the delegation ceiling this deployment configures; add it to allowedAgentPresets on the subagent-delegation-ceiling-settings row, or omit agentPreset/,
    )
  })

  it.each([
    { inheritsParentContext: true },
    { capabilities: { agentPreset: false } },
  ])('rejects a configured default on providers that cannot independently compose a child: %j', async (providerConfig) => {
    // A configured default still needs a provider that selects independently,
    // with or without a deployment ceiling.
    await expect(setup({ agentPreset: 'reviewer' }, providerConfig)).rejects.toThrow(/independent agent preset/)
    await expect(setup({ agentPreset: 'reviewer' }, providerConfig, ['reviewer'])).rejects.toThrow(/independent agent preset/)
  })

  it.each([
    { inheritsParentContext: true },
    { capabilities: { agentPreset: false } },
  ])('mounts a provider that cannot compose a child with a non-empty ceiling and offers no agent_preset: %j', async (providerConfig) => {
    const { ctx, onStart } = await setup({}, providerConfig, ['writer'])
    const parent = await ctx.agents.create({ sessionId: SessionId('ineligible-ceiling') })

    // The deployment ceiling applies only to instances that can honour it: this
    // one mounts and keeps delegating, and the schema offers no selection.
    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    const schema = ctx.tools.schemas(parent.agent).find(candidate => candidate.name === 'subagent')
    expect(schema?.parameters.properties).not.toHaveProperty('agent_preset')
    expect(JSON.stringify(schema)).not.toContain('agent_preset')

    // A model that names the parameter anyway is refused by this instance
    // instead of the call silently inheriting the parent's preset.
    const forced = await callSubagent(ctx, { ...args, agent_preset: 'writer' }, { agent: parent.agent })
    expect(forced.isError).toBe(true)
    expect(text(forced)).toContain('agent_preset is not offered by this tool instance')
    expect(text(forced)).toContain('accepts no independent child preset')
    expect(onStart).not.toHaveBeenCalled()

    expect((await callSubagent(ctx, args, { agent: parent.agent })).isError).not.toBe(true)
    expect(onStart.mock.calls[0]?.[0]).not.toHaveProperty('agentPreset')
  })

  it('offers no independent selection to a provider that cannot compose one', () => {
    const fork = descriptor({ inheritsParentContext: true })
    const unsupported = descriptor({ agentPreset: false })
    const ceilinged = new SubagentPresetSelection({}, ['writer'])

    // The ceiling alone neither publishes the parameter nor rejects the mount;
    // absent and empty ceilings publish nothing either.
    expect(ceilinged.publishesSelection(descriptor())).toBe(true)
    expect(ceilinged.publishesSelection(fork)).toBe(false)
    expect(ceilinged.publishesSelection(unsupported)).toBe(false)
    expect(new SubagentPresetSelection({}).publishesSelection(descriptor())).toBe(false)
    expect(new SubagentPresetSelection({}, []).publishesSelection(descriptor())).toBe(false)
    expect(() => ceilinged.assertProvider(fork)).not.toThrow()
    expect(() => ceilinged.assertProvider(unsupported)).not.toThrow()

    // A configured default still requires a provider that selects independently.
    const defaulted = new SubagentPresetSelection({ agentPreset: 'writer' })
    expect(() => defaulted.assertProvider(fork)).toThrow(/independent agent preset/)
    expect(() => defaulted.assertProvider(unsupported)).toThrow(/independent agent preset/)
    expect(() => defaulted.assertProvider(descriptor())).not.toThrow()
  })

  it('rejects forced selection at the model JSON resolver', () => {
    const spawn = descriptor()
    const fork = descriptor({ inheritsParentContext: true })
    const selection = new SubagentPresetSelection({}, ['writer'])
    const narrowed = { ceiling: ['writer'], roster: ['writer'], selection: ['writer'] }
    const open = { ceiling: ['writer'], roster: ['writer'], selection: null }
    expect(() => selection.resolve({ agent_preset: 'unlisted' }, narrowed, spawn))
      .toThrow(/excluded by the deployment delegation ceiling/)
    expect(() => selection.resolve({ agent_preset: 1 }, narrowed, spawn)).toThrow(/must be a string/)
    expect(() => selection.resolve({ agent_preset: 'writer' }, { ceiling: ['writer'], roster: ['writer'], selection: [] }, spawn))
      .toThrow(/this session allows no delegable preset/)
    expect(() => selection.resolve({ agent_preset: 'writer' }, { ceiling: undefined, roster: [], selection: null }, spawn))
      .toThrow(/excluded by the agent preset roster/)
    expect(selection.resolve({}, open, spawn)).toBeUndefined()
    // The ceiling the provider cannot honour still admits no argument.
    expect(() => selection.resolve({ agent_preset: 'writer' }, open, fork))
      .toThrow(/agent_preset is not offered by this tool instance/)

    const closed = new SubagentPresetSelection({})
    expect(() => closed.resolve({ agent_preset: 'writer' }, open, spawn))
      .toThrow(/agent_preset is not offered by this tool instance/)

    const configured = new SubagentPresetSelection({ agentPreset: 'writer' }, ['writer'])
    expect(() => configured.resolve({}, { ceiling: ['writer'], roster: ['writer'], selection: [] }, spawn))
      .toThrow(/excluded by this session's delegation selection/)
    expect(() => configured.resolve({}, { ceiling: ['writer'], roster: [], selection: null }, spawn))
      .toThrow(/excluded by the agent preset roster/)
    expect(configured.resolve({}, open, spawn)).toBe('writer')
  })

  it('keeps the tool when the deployment configures an empty list, which restricts nothing', async () => {
    const { ctx } = await setup({}, {}, [])
    const parent = await ctx.agents.create({ sessionId: SessionId('empty-ceiling') })

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
  })

  it('withdraws the tool when the deployment switches delegation off', async () => {
    const { ctx, onStart } = await setup({}, {}, undefined, { delegationEnabled: false })
    const parent = await ctx.agents.create({ sessionId: SessionId('delegation-off') })

    // The switch, not the list, withdraws delegation: the tool is not published
    // at all, so there is no menu and no invocation.
    expect(await stepToolNames(ctx, parent.agent)).not.toContain('subagent')
    expect((await callSubagent(ctx, args, { agent: parent.agent })).isError).toBe(true)
    expect(onStart).not.toHaveBeenCalled()
  })

  it('requires the preset service when selection is configured', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await expect(tool.apply(ctx, { provider: 'spawn', agentPreset: 'writer' })).rejects.toThrow(/requires the agent-presets service/)
  })

  it.each([
    { config: { agentPreset: 'absent' }, ceiling: undefined, selection: {}, warned: false, message: 'configured agent preset "absent" is excluded by the agent preset roster' },
    { config: {}, ceiling: ['absent'], selection: { agent_preset: 'absent' }, warned: true, message: 'agent_preset "absent" is excluded by the agent preset roster' },
  ])('keeps delegation visible and reports an unusable preset on invocation: %j', async ({ config, ceiling, selection, warned, message }) => {
    const { ctx, onStart } = await setup(config, {}, ceiling)
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const parent = await ctx.agents.create({ sessionId: SessionId('missing-child-preset') })
    const sessions = ctx.sessions.list()

    // The Session never narrowed its delegation, so the tool stays declared and
    // the refusal names the plane instead of leaving a silent absence.
    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')

    const result = await callSubagent(ctx, { ...args, ...selection }, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain(message)
    // Only a ceiling id the roster refuses is reported once per instance; a
    // default outside the roster is answered at its invocation instead.
    expect(warn).toHaveBeenCalledTimes(warned ? 1 : 0)
    if (warned) expect(String(warn.mock.calls[0]?.[0])).toContain('absent')
    expect(onStart).not.toHaveBeenCalled()
    expect(ctx.agents.list()).toEqual([parent.agent])
    expect(ctx.sessions.list()).toEqual(sessions)
  })

  it('reports an unloadable child preset through the tool result', async () => {
    const { ctx, presets, provider } = await setup({ agentPreset: 'reviewer' })
    await provider.dispose()
    await mountSpawn(ctx, 'custom-spawn')
    await presets.get('reviewer')!()
    await ctx.agentPresets.register({
      id: 'reviewer', plugins: [{ name: 'cordis:missing-plugin' }],
    })
    const parent = await ctx.agents.create({ sessionId: SessionId('broken-child-preset') })
    const sessions = ctx.sessions.list()
    const result = await callSubagent(ctx, args, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('missing-plugin')
    expect(ctx.agents.list()).toEqual([parent.agent])
    expect(ctx.sessions.list()).toEqual(sessions)
  })

  it('creates an Agent from a preset whose delegation tool selects itself', async () => {
    const { ctx } = await setup({}, {}, ['self'])
    await ctx.agentPresets.register({
      id: 'self', description: 'Self-selected composition.',
      plugins: [{
        name: 'cordis:subagentTool',
        config: { provider: 'custom-spawn', toolName: 'self_delegate' },
      }],
    })
    const handle = await ctx.agents.create({
      sessionId: SessionId('self-selecting-preset'),
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'self') },
    })
    const schema = ctx.tools.schemas(handle.agent).find(schema => schema.name === 'self_delegate')
    expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['self'])
  })

  it.each([
    ['alpha', 'beta'], ['beta', 'alpha'],
  ])('publishes one ceiling in presets registered in %s/%s order', async (first, second) => {
    const { ctx } = await setup({}, {}, ['alpha', 'beta'])
    for (const id of [first, second]) {
      await ctx.agentPresets.register({
        id, description: `${id} composition.`,
        plugins: [{
          name: 'cordis:subagentTool',
          config: { provider: 'custom-spawn', toolName: 'peer_delegate' },
        }],
      })
    }
    for (const id of [first, second]) {
      const handle = await ctx.agents.create({
        sessionId: SessionId(`shared-ceiling-${id}`),
        setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, id) },
      })
      const schema = ctx.tools.schemas(handle.agent).find(schema => schema.name === 'peer_delegate')
      expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['alpha', 'beta'])
    }
  })

  it('shares each preset tool across Agents and repeated round trips', async () => {
    const { ctx } = await setup({}, {}, ['reviewer'])
    const declarations = new Map<string, () => Promise<void>>()
    for (const id of ['standard', 'ptc']) {
      declarations.set(id, await ctx.agentPresets.register({
        id,
        plugins: [{ name: 'cordis:subagentTool', config: {
          provider: 'custom-spawn', toolName: 'shared_delegate',
        } }],
      }))
    }
    const create = (id: string, preset: string) => ctx.agents.create({
      sessionId: SessionId(id),
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, preset) },
    })
    const [standard, moving] = await Promise.all([
      create('shared-standard', 'standard'), create('shared-moving', 'standard'),
    ])
    const ptc = await create('shared-ptc', 'ptc')
    const expected = {
      standard: ctx.tools.get('shared_delegate', standard.agent),
      ptc: ctx.tools.get('shared_delegate', ptc.agent),
    }
    expect(expected.standard).toBeDefined()
    expect(expected.ptc).toBeDefined()
    expect(expected.standard).not.toBe(expected.ptc)
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    for (const preset of ['ptc', 'standard', 'ptc', 'standard'] as const) {
      await ctx.agentPresets.select(moving.agent, preset)
      expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected[preset])
    }
    await standard.dispose()
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    const lease = await ctx.agentPresets.acquireScope('standard')
    const key = lease.key
    await lease[Symbol.asyncDispose]()
    await declarations.get('standard')!()
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    await moving.dispose()
    expect(ctx.tools.get('shared_delegate', key)).toBeUndefined()
    expect(ctx.tools.get('shared_delegate', ptc.agent)).toBe(expected.ptc)
  })

  it('exposes delegation schemas as soon as a configured preset switch completes', async () => {
    const { ctx } = await setup({}, {}, ['writer', 'reviewer', 'explorer'])
    await ctx.agentPresets.register({ id: 'explorer', plugins: [] })
    for (const id of ['planning', 'coding']) {
      await ctx.agentPresets.register({ id, plugins: [{
        name: 'cordis:subagentTool', config: {
          provider: 'custom-spawn', toolName: 'switch_delegate',
        },
      }] })
    }
    const adapter = new MockAdapter([textResponse('Ready.')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const { agent } = await ctx.agents.create({
      sessionId: SessionId('switch-ready'),
      agentOptions: { provider: 'mock', model: 'mock' },
      setup: async (owner) => { await ctx.agentPresets.mount(owner, 'planning') },
    })
    const views: Array<{ preset: string; names: string[] }> = []
    for (const preset of ['coding', 'planning', 'coding', 'planning']) {
      await ctx.agentPresets.select(agent, preset)
      views.push({ preset, names: ctx.tools.schemas(agent).map(schema => schema.name) })
    }
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Reply with Ready.' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    for (const { preset, names } of views) expect(names, `tools after selecting ${preset}`).toContain('switch_delegate')
    const request = adapter.requests.find(request => request.purpose === undefined)
    expect(request).toBeDefined()
    expect(request?.tools?.map(tool => tool.name)).toContain('switch_delegate')
    const header = agent.session.snapshotEvents().find(event => event.type === 'request/header')
    expect(header?.data.header.tools).toEqual(request?.tools)
  })

  it.each(['agent restriction', 'inherited historical filter', 'selected historical filter'] as const)(
    'hides preset delegation from schemas, guidance, and execution with %s', async (mode) => {
      const { ctx, onStart } = await setup({})
      await ctx.agentPresets.register({ id: 'delegating', plugins: [{
        name: 'cordis:subagentTool', config: { provider: 'custom-spawn', agentPreset: 'reviewer' },
      }] })
      const create = (id: string) => ctx.agents.create({
        sessionId: SessionId(id),
        setup: async (owner) => { await ctx.agentPresets.mount(owner, 'delegating') },
      })
      const parent = await create('restricted-parent')
      const peer = await create('unrestricted-peer')
      const subject = mode === 'agent restriction' ? parent : await ctx.agents.create({
        sessionId: SessionId('restricted-child'),
        setup: owner => applyChildComposition(owner, parent.agent, {
          ...mode === 'selected historical filter' ? { agentPreset: 'delegating' } : {},
          toolFilter: { deny: ['subagent'] },
        }),
      })
      const removeRestriction = mode === 'agent restriction'
        ? subject.agent.ctx.tools.restrict({ deny: ['subagent'] }) : undefined
      expect(ctx.tools.schemas(subject.agent).map(schema => schema.name)).not.toContain('subagent')
      const assembly = await ctx.systemPrompt.assemble(assembleContextFor(subject.agent))
      expect(assembly.sections.find(section => section.name === 'tool:subagent')?.text).toBe('')
      const denied = await callSubagent(ctx, args, { agent: subject.agent })
      expect(denied.isError).toBe(true)
      expect(denied.error?.info?.code).toBe('UNKNOWN_TOOL')
      expect(onStart).not.toHaveBeenCalled()
      expect(ctx.tools.schemas(peer.agent).map(schema => schema.name)).toContain('subagent')
      expect((await callSubagent(ctx, args, { agent: peer.agent })).isError).not.toBe(true)
      expect(onStart).toHaveBeenCalledTimes(1)
      if (removeRestriction !== undefined) {
        removeRestriction()
        expect(ctx.tools.schemas(subject.agent).map(schema => schema.name)).toContain('subagent')
      }
    },
  )

  it('switches to a preset with a missing child reference and retries delegation after declaration', async () => {
    const { ctx } = await setup({})
    await mountSpawn(ctx, 'spawn')
    await ctx.agentPresets.register({
      id: 'pending-reference',
      plugins: [{ name: 'cordis:subagentTool', config: {
        provider: 'spawn', agentPreset: 'later',
      } }],
    })
    const lease = await ctx.agentPresets.acquireScope('pending-reference')
    const definition = ctx.tools.get('subagent', lease.key)
    expect(definition).toBeDefined()
    await lease[Symbol.asyncDispose]()
    const handle = await ctx.agents.create({
      sessionId: SessionId('retry-preset'),
      agentOptions: { provider: 'mock', model: 'mock' },
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'writer') },
    })
    await ctx.agentPresets.select(handle.agent, 'pending-reference')
    expect(ctx.tools.get('subagent', handle.agent)).toBe(definition)
    expect(ctx.agentPresets.presetForSession(handle.agent.session)).toBe('pending-reference')
    // The configured reference is still outside the roster: the tool stays
    // declared and the invocation names the plane instead of disappearing.
    const failed = await callSubagent(ctx, args, { agent: handle.agent })
    expect(failed.isError).toBe(true)
    expect(text(failed)).toContain('configured agent preset "later" is excluded by the agent preset roster')

    await ctx.agentPresets.register({ id: 'later', plugins: [] })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('reviewed')]))
    // Completion notices must not consume the response scripted for the child.
    ctx.on('agent/pre-step', async ({ agent }, next) => agent === handle.agent ? { kind: 'reject' } : next())
    const retried = await callSubagent(ctx, args, { agent: handle.agent })
    expect(retried.isError).not.toBe(true)
    expect(text(retried)).toContain('started subagent')
    await ctx.subagents.waitForTreeWork(handle.agent)
    expect(ctx.tools.get('subagent', handle.agent)).toBe(definition)
  })
})

describe('session delegation selection', () => {
  it('denies a preset the session dropped and allows the ones it kept', async () => {
    const { ctx, onStart } = await setup({}, {}, ['writer', 'reviewer'])
    const parent = await ctx.agents.create({ sessionId: SessionId('trimmed-selection') })
    ctx.agentPresets.selectDelegation(parent.agent.session, ['writer'], 'user')

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    expect((await callSubagent(ctx, { ...args, agent_preset: 'writer' }, { agent: parent.agent })).isError).not.toBe(true)
    const denied = await callSubagent(ctx, { ...args, agent_preset: 'reviewer' }, { agent: parent.agent })
    expect(denied.isError).toBe(true)
    expect(text(denied)).toContain('agent_preset "reviewer" is excluded by this session\'s delegation selection; name one of: writer')
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('keeps delegation published when the session selected no preset and names the plane', async () => {
    const { ctx, onStart } = await setup({}, {}, ['writer', 'reviewer'])
    const parent = await ctx.agents.create({ sessionId: SessionId('closed-selection') })
    ctx.agentPresets.selectDelegation(parent.agent.session, [], 'user')

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    const result = await callSubagent(ctx, { ...args, agent_preset: 'writer' }, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('agent_preset "writer" is excluded by this session\'s delegation selection')
    expect(text(result)).toContain('this session allows no delegable preset')
    expect(onStart).not.toHaveBeenCalled()
  })

  it('keeps delegation published when the session selection leaves nothing in the ceiling', async () => {
    const { ctx } = await setup({}, {}, ['writer'])
    const parent = await ctx.agents.create({ sessionId: SessionId('empty-effective') })
    ctx.agentPresets.selectDelegation(parent.agent.session, ['reviewer'], 'user')

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    const result = await callSubagent(ctx, { ...args, agent_preset: 'writer' }, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('excluded by this session\'s delegation selection')
  })

  it('offers the ceiling intersected with the menu to a session that never chose', async () => {
    const { ctx, onStart } = await setup({}, {}, ['writer', 'reviewer', 'undeclared'])
    const parent = await ctx.agents.create({ sessionId: SessionId('uncommitted-selection') })

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    expect((await callSubagent(ctx, { ...args, agent_preset: 'reviewer' }, { agent: parent.agent })).isError).not.toBe(true)
    const refused = await callSubagent(ctx, { ...args, agent_preset: 'undeclared' }, { agent: parent.agent })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain('agent_preset "undeclared" is excluded by the agent preset roster; name one of: writer, reviewer')
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('reports a configured preset the roster refuses once per instance', async () => {
    const { ctx } = await setup({}, {}, ['writer', 'specialist'])
    await ctx.agentPresets.register({ id: 'specialist', audience: ['user'], plugins: [] })
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const parent = await ctx.agents.create({ sessionId: SessionId('refused-preset') })

    expect(await stepToolNames(ctx, parent.agent)).toContain('subagent')
    const refused = await callSubagent(ctx, { ...args, agent_preset: 'specialist' }, { agent: parent.agent })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain('agent_preset "specialist" is excluded by the agent preset roster; name one of: writer')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('specialist')
    expect(String(warn.mock.calls[0]?.[0])).toContain('"model" audience')

    await callSubagent(ctx, { ...args, agent_preset: 'writer' }, { agent: parent.agent })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('refuses the configured default the session dropped, naming what it kept', async () => {
    const { ctx, onStart } = await setup({ agentPreset: 'reviewer' }, {}, ['writer', 'reviewer'])
    const parent = await ctx.agents.create({ sessionId: SessionId('dropped-default') })
    ctx.agentPresets.selectDelegation(parent.agent.session, ['writer'], 'user')

    const result = await callSubagent(ctx, args, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('configured agent preset "reviewer" is excluded by this session\'s delegation selection; name one of: writer')
    expect(onStart).not.toHaveBeenCalled()
  })
})
