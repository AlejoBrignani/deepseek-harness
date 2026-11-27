/** The Host delegation ceiling: what a new Session records and what a tool publishes. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentPresets, {
  DELEGATION_ROSTER_REFUSAL,
  delegationCeilingOf,
  delegationCeilingProjectionDefinition,
} from '@deepseek-ai/dsh-agent-preset-registry'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import * as tool from '../src/index.ts'
import SubagentDelegationCeilingConfig from '../src/delegation-ceiling-settings.ts'
import * as mock from './scripted-provider.ts'
import { ownContext } from './harness.ts'

/** Mount the settings owner beside the real Agent, preset, and projection planes. */
async function boot(initial: Record<string, unknown> = {}) {
  const ctx = ownContext(new Context())
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(AgentPresets, { default: 'writer' })
  for (const id of ['writer', 'reviewer']) await ctx.agentPresets.register({ id, plugins: [] })
  const settings = await liveConfig(ctx, SubagentDelegationCeilingConfig, initial)
  const handle = await ctx.sessionProjections.register(delegationCeilingProjectionDefinition)
  return { ctx, settings, handle }
}

/** Event types one Session committed, in log order. */
function eventTypes(session: Session): string[] {
  return session.snapshotEvents().map(event => event.type)
}

describe('SubagentDelegationCeilingConfig', () => {
  it('records the configured ceiling and the ids the roster refuses', async () => {
    const { ctx, handle } = await boot({ allowedAgentPresets: ['writer', 'specialist'] })

    const { agent } = await ctx.agents.create({ sessionId: SessionId('ceiling-root') })

    expect(delegationCeilingOf(handle, agent.session)).toEqual({
      ceiling: ['writer', 'specialist'],
      refused: [{ preset: 'specialist', reason: DELEGATION_ROSTER_REFUSAL }],
    })
    expect(eventTypes(agent.session)).toContain('agent-preset/delegation-ceiling')
  })

  it('records nothing when the deployment configures no ceiling', async () => {
    const { ctx, handle } = await boot()

    const { agent } = await ctx.agents.create({ sessionId: SessionId('unconfigured-root') })

    expect(delegationCeilingOf(handle, agent.session)).toBeNull()
    expect(eventTypes(agent.session)).not.toContain('agent-preset/delegation-ceiling')
  })

  it('records no ceiling for an empty list, which restricts nothing', async () => {
    const { ctx, handle } = await boot({ allowedAgentPresets: [] })

    const { agent } = await ctx.agents.create({ sessionId: SessionId('empty-root') })

    expect(delegationCeilingOf(handle, agent.session)).toBeNull()
    expect(eventTypes(agent.session)).not.toContain('agent-preset/delegation-ceiling')
  })

  it('records no ceiling while the deployment has delegation switched off', async () => {
    const { ctx, handle } = await boot({ delegationEnabled: false, allowedAgentPresets: ['writer'] })

    const { agent } = await ctx.agents.create({ sessionId: SessionId('disabled-root') })

    expect(delegationCeilingOf(handle, agent.session)).toBeNull()
    expect(eventTypes(agent.session)).not.toContain('agent-preset/delegation-ceiling')
  })

  it('narrows a child to its parent record and the value in force', async () => {
    const { ctx, settings, handle } = await boot({ allowedAgentPresets: ['writer', 'reviewer'] })
    const parent = await ctx.agents.create({ sessionId: SessionId('narrowing-parent') })
    await settings.update({ allowedAgentPresets: ['reviewer', 'stranger'] })

    const child = await ctx.agents.create({
      sessionId: SessionId('narrowing-child'),
      meta: { parentSession: parent.agent.id, origin: 'subagent' },
    })

    expect(delegationCeilingOf(handle, child.agent.session)).toEqual({ ceiling: ['reviewer'], refused: [] })
  })

  it('gives a child without a parent record the value in force', async () => {
    const { ctx, settings, handle } = await boot()
    const parent = await ctx.agents.create({ sessionId: SessionId('unrecorded-parent') })
    await settings.update({ allowedAgentPresets: ['writer'] })

    const child = await ctx.agents.create({
      sessionId: SessionId('late-child'),
      meta: { parentSession: parent.agent.id, origin: 'subagent' },
    })
    const orphan = await ctx.agents.create({
      sessionId: SessionId('orphan-child'),
      meta: { parentSession: SessionId('missing-parent'), origin: 'subagent' },
    })

    expect(delegationCeilingOf(handle, child.agent.session)).toEqual({ ceiling: ['writer'], refused: [] })
    expect(delegationCeilingOf(handle, orphan.agent.session)).toEqual({ ceiling: ['writer'], refused: [] })
  })

  it('gives a child its parent record when the deployment configures nothing now', async () => {
    const { ctx, settings, handle } = await boot({ allowedAgentPresets: ['writer', 'reviewer'] })
    const parent = await ctx.agents.create({ sessionId: SessionId('narrowed-parent') })
    await settings.update({ allowedAgentPresets: undefined })

    const child = await ctx.agents.create({
      sessionId: SessionId('narrowed-by-parent-only'),
      meta: { parentSession: parent.agent.id, origin: 'subagent' },
    })

    expect(delegationCeilingOf(handle, child.agent.session)).toEqual({ ceiling: ['writer', 'reviewer'], refused: [] })
  })

  it('records the ceiling where no preset roster answers', async () => {
    const ctx = ownContext(new Context())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(SubagentDelegationCeilingConfig, { allowedAgentPresets: ['writer'] })
    const handle = await ctx.sessionProjections.register(delegationCeilingProjectionDefinition)

    const { agent } = await ctx.agents.create({ sessionId: SessionId('rosterless-ceiling') })

    expect(delegationCeilingOf(handle, agent.session)).toEqual({
      ceiling: ['writer'],
      refused: [{ preset: 'writer', reason: DELEGATION_ROSTER_REFUSAL }],
    })
  })

  it('leaves a Session resumed from a finished log without a record alone', async () => {
    const { ctx, handle } = await boot({ allowedAgentPresets: ['writer'] })
    const seed = Session.create(SessionId('finished-seed'), [])

    const { agent } = await ctx.agents.create({
      sessionId: SessionId('resumed-without-ceiling'),
      seed: seed.snapshotEvents(),
    })

    expect(delegationCeilingOf(handle, agent.session)).toBeNull()
    expect(eventTypes(agent.session)).not.toContain('agent-preset/delegation-ceiling')
  })

  it('keeps the record a resumed Session already carries', async () => {
    const { ctx, handle } = await boot({ allowedAgentPresets: ['writer', 'reviewer'] })
    const seed = Session.create(SessionId('ceiling-seed'))
    seed.append('agent-preset/delegation-ceiling', { ceiling: ['writer'], refused: [] })

    const { agent } = await ctx.agents.create({
      sessionId: SessionId('resumed-ceiling'),
      seed: seed.snapshotEvents(),
    })

    expect(delegationCeilingOf(handle, agent.session)).toEqual({ ceiling: ['writer'], refused: [] })
    expect(eventTypes(agent.session).filter(type => type === 'agent-preset/delegation-ceiling')).toHaveLength(1)
  })

  it('rejects a repeated ceiling id when a Session is created', async () => {
    const { ctx } = await boot({ allowedAgentPresets: ['writer', 'writer'] })

    await expect(ctx.agents.create({ sessionId: SessionId('repeated-ceiling') }))
      .rejects.toThrow('subagent delegation ceiling repeats a preset id')
  })

  it('stops recording once its fiber is disposed', async () => {
    const { ctx, settings, handle } = await boot({ allowedAgentPresets: ['writer'] })
    await settings.fiber.dispose()

    const { agent } = await ctx.agents.create({ sessionId: SessionId('after-disposal') })

    expect(ctx.get('subagentDelegationCeiling')).toBeUndefined()
    expect(delegationCeilingOf(handle, agent.session)).toBeNull()
  })

  it('publishes the ceiling of an owner that activates after the tool', async () => {
    const ctx = ownContext(new Context())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await mock.mountScriptedProvider(ctx, { name: 'mock', capabilities: { agentPreset: true } })
    await ctx.plugin(tool, { provider: 'mock' })
    const schema = () => ctx.tools.schemas().find(candidate => candidate.name === 'subagent')
    expect(schema()).not.toHaveProperty('parameters.properties.agent_preset')

    // Sibling activation follows service availability, not composition order:
    // the tool was already registered when the owner appeared.
    await ctx.plugin(SubagentDelegationCeilingConfig, { allowedAgentPresets: ['writer', 'reviewer'] })

    expect(schema()).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])
  })

  it('keeps the published enum when the ceiling owner reloads', async () => {
    const ctx = ownContext(new Context())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await mock.mountScriptedProvider(ctx, { name: 'mock', capabilities: { agentPreset: true } })
    await ctx.plugin(tool, { provider: 'mock' })
    const schema = () => ctx.tools.schemas().find(candidate => candidate.name === 'subagent')
    const owner = await ctx.plugin(SubagentDelegationCeilingConfig, { allowedAgentPresets: ['writer'] })
    expect(schema()).toHaveProperty('parameters.properties.agent_preset.enum', ['writer'])

    await owner.dispose()
    await ctx.plugin(SubagentDelegationCeilingConfig, { allowedAgentPresets: ['writer', 'reviewer'] })

    // The enum is fixed for the process: an owner reload republishes nothing.
    expect(schema()).toHaveProperty('parameters.properties.agent_preset.enum', ['writer'])
  })

  it('keeps the sampled ceiling for a provider that appears afterwards', async () => {
    const ctx = ownContext(new Context())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await ctx.plugin(tool, { provider: 'late' })
    await ctx.plugin(SubagentDelegationCeilingConfig, { allowedAgentPresets: ['writer'] })

    await mock.mountScriptedProvider(ctx, { name: 'late', capabilities: { agentPreset: true } })

    expect(ctx.tools.schemas().find(candidate => candidate.name === 'subagent'))
      .toHaveProperty('parameters.properties.agent_preset.enum', ['writer'])
  })
})

describe('delegation ceiling real Loader composition', () => {
  let context: Context | undefined
  let root: string | undefined

  afterEach(async () => {
    await context?.fiber.dispose()
    context = undefined
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('publishes the configured ceiling and holds it for the process', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-delegation-ceiling-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings'",
      '  config:',
      '    allowedAgentPresets:',
      '      - writer',
      '      - reviewer',
      "- name: '@deepseek-ai/dsh-tool-subagent'",
      '  config:',
      '    provider: spawn',
      '',
    ].join('\n'))

    const ctx = ownContext(new Context())
    context = ctx
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(AgentPresets, { default: 'writer' })
    for (const id of ['writer', 'reviewer']) await ctx.agentPresets.register({ id, plugins: [] })
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })

    // Real package specifiers, mapped to this source under test; everything else
    // still resolves through the Loader's own module loader.
    const internal = ctx.loader.internal
    if (internal === undefined) throw new Error('the Loader exposed no internal module loader')
    const importModule = internal.import.bind(internal)
    internal.import = async (specifier: string, parentURL: string, attributes: Record<string, string>) => {
      if (specifier === '@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings') return SubagentDelegationCeilingConfig
      if (specifier === '@deepseek-ai/dsh-tool-subagent') return tool
      return await importModule(specifier, parentURL, attributes)
    }
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await ctx.loader.await()

    const ceilingSchema = () => ctx.tools.schemas().find(schema => schema.name === 'subagent')
    expect(ceilingSchema()).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])

    const handle = await ctx.sessionProjections.register(delegationCeilingProjectionDefinition)
    const first = await ctx.agents.create({ sessionId: SessionId('composed-first') })
    expect(delegationCeilingOf(handle, first.agent.session)).toEqual({ ceiling: ['writer', 'reviewer'], refused: [] })

    const settingsEntry = [...ctx.loader.entries()].find(entry =>
      entry.options.name === '@deepseek-ai/dsh-tool-subagent/delegation-ceiling-settings')
    if (settingsEntry === undefined) throw new Error('the composition did not mount the ceiling settings row')
    await settingsEntry.update({ config: { allowedAgentPresets: ['writer'] } })
    await settingsEntry.fiber?.await()

    // The published schema is fixed for this process; a saved change reaches new
    // Sessions at once and the enum only in the next process.
    expect(ceilingSchema()).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])
    const second = await ctx.agents.create({ sessionId: SessionId('composed-second') })
    expect(delegationCeilingOf(handle, second.agent.session)).toEqual({ ceiling: ['writer'], refused: [] })
  })
})
