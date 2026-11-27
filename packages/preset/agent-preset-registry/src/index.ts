/** Declarative Agent capability sets, activation and session binding. */
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { bindScopeParent, createScope, scopeOf, scopeParentOf, type Scope, type ScopeKey, type ScopeParentBinding } from '@deepseek-ai/dsh-scope'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { dump } from 'js-yaml'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
// Type-only: the optional `settings` service this registry keeps off the generated pages.
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-tools'
import type { AgentPresetDocument, AgentPresetRoster } from './types.ts'
import { entryListProblem, resolvePresetAudience, type PresetAudience, type PresetDefinition } from './definition.ts'
import type { AgentPreset, Config } from './preset.ts'
import {
  agentPresetDelegationProjectionDefinition, agentPresetProjectionDefinition,
  delegationCeilingOf, delegationCeilingProjectionDefinition, type DelegationCeilingState,
} from './session.ts'
import { auditRows, leakedServices, mountPreset, serviceForMount, type PresetMount } from './mount.ts'
import { activeCompositionModules, definitionComposition, mountedCompositionRows, type AgentPresetComposition, type AgentPresetInspection } from './composition-inventory.ts'

export {
  agentPresetDelegationProjectionDefinition, agentPresetProjectionDefinition,
  DELEGATION_ROSTER_REFUSAL, delegationCeilingOf, delegationCeilingProjectionDefinition,
  type DelegationCeilingRefusal, type DelegationCeilingState,
} from './session.ts'
export {
  DEFAULT_PRESET_AUDIENCE, entryListProblem, resolvePresetAudience,
  type PresetAudience, type PresetDefinition,
} from './definition.ts'
export { auditRows, leakedServices, type PresetMount, type RowAudit } from './mount.ts'
export type { AgentPresetInspection } from './composition-inventory.ts'
export type { AgentPreset, Config } from './preset.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentPresets: AgentPresetRegistry
  }
}

interface Generation {
  scope: Scope
  key: ScopeKey
  mount: PresetMount
  users: number
  retired: boolean
  /** The audience this revision resolved at registration. */
  audience: readonly PresetAudience[]
}
interface Definition {
  config: PresetDefinition & { readonly audience: readonly PresetAudience[] }
  context: Context
  ready: Promise<void>
  generation?: Generation
  /** Mount failure; unset while a tree is mounted, whose rows {@link AgentPresetRegistry.diagnostic} re-audits on read. */
  broken?: string
}
interface Binding {
  parent: ScopeParentBinding
  generation: Generation
}

/** Registry of YAML-declared presets and the revisions live Agents retain. */
export class AgentPresetRegistry extends TypertRemoteService {
  static inject = ['loader', 'sessionProjections', 'agents']
  static Config = z.object({
    default: z.string().required(),
    selectedDefault: z.string().volatile(),
  })
  private agentPresetProjectionHandle!: ProjectionHandle<string | null>
  private agentPresetDelegationProjectionHandle!: ProjectionHandle<readonly string[] | null>
  private agentPresetDelegationCeilingProjectionHandle!: ProjectionHandle<DelegationCeilingState | null>
  private readonly owner: Context
  private readonly definitions = new Map<string, Definition>()
  private readonly generations = new Map<ScopeKey, Generation>()
  private readonly bindings = new WeakMap<ScopeKey, Binding>()
  private readonly switches = new Map<string, Promise<unknown>>()

  constructor(ctx: Context, public config: Config) {
    super(ctx, 'agentPresets')
    this.owner = ctx
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.owner
    this.agentPresetProjectionHandle = await ctx.sessionProjections.register(agentPresetProjectionDefinition)
    this.agentPresetDelegationProjectionHandle = await ctx.sessionProjections.register(agentPresetDelegationProjectionDefinition)
    this.agentPresetDelegationCeilingProjectionHandle = await ctx.sessionProjections.register(delegationCeilingProjectionDefinition)
    ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
    ctx.on('agent/created', ({ agent }) => {
      try {
        const child = agent.session
        const { origin, parentSession } = child.header
        if (origin !== 'subagent' || parentSession === undefined) return
        const parent = ctx.get('sessions')?.get(parentSession)
        if (parent === undefined || this.delegationFor(child) !== null) return
        const inherited = this.delegationFor(parent)
        if (inherited === null) return
        child.append('agent-preset/delegation-selection', { presets: [...inherited], source: 'agent' })
      } catch (error) {
        // A child is created even when its inherited selection cannot be
        // recorded; it then keeps the whole deployment menu.
        ctx.logger.warn(`agent preset delegation inheritance: ${String(error)}`)
      }
    })
    ctx.on('session/event', (session, event) => {
      if (event.type === 'agent-preset/selected') ctx.emit('agent-preset/selected', session.id, event.data.agentPreset)
    })
  }

  /** Default preset for a subsequently created session. */
  get defaultId(): string { return this.config.selectedDefault.get() ?? this.config.default }

  /**
   * Read the preset recorded for a Session, including selections no longer in the roster.
   * @param session - Session whose committed preset selection is read.
   * @returns the recorded preset, or null when none was selected.
   */
  presetForSession(session: Session): string | null {
    return this.agentPresetProjectionHandle.stateOf(session)
  }

  /** Register and eagerly load a definition; activation failure remains visible in the roster.
   * @param definition Parsed configuration supplied by the declaring plugin.
   * @returns Definition disposer after activation or its diagnostic settles; the declaring plugin owns it.
   */
  async register(definition: PresetDefinition): Promise<() => Promise<void>> {
    const context = this.ctx
    if (!definition.id.trim()) throw new Error('Preset id must not be empty')
    if (this.definitions.has(definition.id)) throw new Error(`Duplicate agent preset: ${definition.id}`)
    // Resolve the audience once, so every later read sees the same list and an
    // invalid declaration fails here rather than at its first selection.
    const config: Definition['config'] = { ...definition, audience: resolvePresetAudience(definition.audience) }
    const record: Definition = { config, context, ready: Promise.resolve() }
    this.definitions.set(definition.id, record)
    let disposed = false
    const unregister = async (): Promise<void> => {
      if (disposed) return
      disposed = true
      this.definitions.delete(definition.id)
      await record.ready
      if (record.generation !== undefined) {
        record.generation.retired = true
        await this.collect(record.generation)
      }
    }
    record.ready = this.activate(record)
    await record.ready
    return unregister
  }

  private async activate(record: Definition): Promise<void> {
    const key = {}
    const scope = createScope(this.owner, key)
    try {
      const problem = entryListProblem(record.config.plugins)
      if (problem !== undefined) throw new Error(problem)
      const context = scope.ctx.extend({ baseUrl: record.context.baseUrl })
      const mount = await mountPreset(context, record.config.id, record.config.plugins)
      const generation: Generation = { scope, key, mount, users: 0, retired: false, audience: record.config.audience }
      context.effect(() => {
        this.generations.set(key, generation)
        return () => { this.generations.delete(key) }
      }, 'agent-preset.mount')
      record.generation = generation
    } catch (error) {
      record.broken = (error as Error).message
      this.owner.logger.warn(`agent preset ${record.config.id}: ${record.broken}`)
      await scope.dispose()
    }
  }

  /**
   * Current activation diagnostic of a definition.
   *
   * A mount failure is final. A mounted tree is re-audited on every read: a
   * row waiting for a Host service activates by itself once that provider
   * finishes, so the audit waits for the Host Loader tree to settle before
   * reporting the row as unusable. Callers therefore must not run inside a
   * Host row's own activation, which the settlement would wait on.
   * @param record - the definition to audit.
   * @returns one line per unusable row, or undefined when the definition is usable.
   */
  private async diagnostic(record: Definition): Promise<string | undefined> {
    await record.ready
    if (record.generation === undefined) return record.broken
    const tree = record.generation.mount.tree
    let audit = await auditRows(tree)
    if (audit.pending.length > 0) {
      await this.owner.loader.await()
      audit = await auditRows(tree)
    }
    const lines = [...audit.failed, ...audit.pending]
    return lines.length === 0 ? undefined : lines.join('\n')
  }

  private async collect(generation: Generation): Promise<void> {
    if (!generation.retired || generation.users !== 0) return
    this.generations.delete(generation.key)
    await generation.scope.dispose()
  }

  private generationFor(ctx: Context): Generation | undefined {
    const key = scopeOf(ctx)
    const parent = key === undefined ? undefined : scopeParentOf(key)
    return parent === undefined ? undefined : this.generations.get(parent)
  }

  /** Inspect retained revisions, or the exact revision an Agent joined.
   * @param ctx - optional Agent context; omission includes all retained revisions.
   * @returns detached module references and isolation diagnostics; no match returns an empty list.
   */
  inspectCompositions(ctx?: Context): AgentPresetInspection[] {
    const joined = ctx === undefined ? undefined : this.generationFor(ctx)
    const generations = ctx === undefined ? [...this.generations.values()] : joined === undefined ? [] : [joined]
    return generations.map(({ mount }) => ({
      id: mount.presetId,
      modules: activeCompositionModules(mount.tree),
      leakedServices: leakedServices(this.owner, mount.fiber),
    }))
  }

  /** Read every declared preset, including activation failures.
   * @returns Display metadata and loading diagnostics.
   */
  async list(): Promise<AgentPreset[]> {
    return await Promise.all(this.roster().map(async (record) => {
      const broken = await this.diagnostic(record)
      return {
        id: record.config.id,
        audience: record.config.audience,
        ...(record.config.name === undefined ? {} : { name: record.config.name }),
        ...(record.config.description === undefined ? {} : { description: record.config.description }),
        ...(record.config.order === undefined ? {} : { order: record.config.order }),
        ...(broken === undefined ? {} : { broken }),
      }
    }))
  }

  /** Read the selection roster.
   * @returns Current presets, each marked when it is the default.
   */
  @Remote('list')
  async remoteExportList(): Promise<AgentPresetRoster> {
    const defaultId = this.defaultId
    return { presets: (await this.list()).map(row => ({ ...row, isDefault: row.id === defaultId })) }
  }

  /** Resolve an identity without starting an Agent.
   * @param id Explicit preset or the current default.
   * @returns Current metadata, including failure when activation failed.
   */
  async resolve(id?: string): Promise<AgentPreset> {
    const wanted = id ?? this.defaultId
    const record = this.definitions.get(wanted)
    if (record === undefined) throw new RemoteError('agent-preset/not-found', `Unknown agent preset: ${wanted}`,
      { agentPreset: wanted, available: [...this.definitions.keys()] })
    const broken = await this.diagnostic(record)
    return { id: wanted, audience: record.config.audience, ...(broken === undefined ? {} : { broken }) }
  }

  /** Read one declaration's child plugin list as YAML, for viewing only.
   * @param agentPreset Preset identity.
   * @returns The declared composition beside its published metadata.
   */
  @Remote('read')
  readDocument(agentPreset: string): Promise<AgentPresetDocument> {
    const record = this.definitions.get(agentPreset)
    if (record === undefined) {
      return Promise.reject(new RemoteError('agent-preset/not-found', `Unknown agent preset: ${agentPreset}`,
        { agentPreset, available: [...this.definitions.keys()] }))
    }
    const { id, name, description, plugins } = record.config
    // The Loader's own dialect, so `!!js` conditions read as declared rather than as expression objects.
    const content = dump(plugins, { schema: entryListSchema, noRefs: true, lineWidth: -1 })
    return Promise.resolve({
      agentPreset: id, content, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }),
    })
  }

  private async retain(id?: string): Promise<Generation> {
    const wanted = id ?? this.defaultId
    while (true) {
      const record = this.definitions.get(wanted)
      if (record === undefined) throw new RemoteError('agent-preset/not-found', `Unknown agent preset: ${wanted}`,
        { agentPreset: wanted, available: [...this.definitions.keys()] })
      const broken = await this.diagnostic(record)
      if (this.definitions.get(wanted) !== record) continue
      const generation = record.generation
      if (broken !== undefined || generation === undefined) {
        const reason = broken as string
        throw new RemoteError('agent-preset/invalid', reason, { agentPreset: wanted, reason })
      }
      generation.users++
      return generation
    }
  }

  private async bind(ctx: Context, generation: Generation): Promise<void> {
    const key = scopeOf(ctx)
    if (key === undefined) throw new Error('Agent preset binding requires a scoped context')
    const binding = this.bindings.get(key)
    if (binding?.generation === generation) return
    if (binding !== undefined) {
      binding.parent.rebind(generation.key)
      const old = binding.generation
      generation.users++
      binding.generation = generation
      old.users--
      await this.collect(old)
    } else this.join(ctx, key, generation)
  }

  private join(ctx: Context, key: ScopeKey, generation: Generation): void {
    const binding = { parent: bindScopeParent(key, generation.key), generation }
    generation.users++
    this.bindings.set(key, binding)
    ctx.effect(() => async () => {
      this.bindings.delete(key)
      binding.generation.users--
      await this.collect(binding.generation)
    }, 'agent-preset.binding')
  }

  /** Bind an unpublished Agent to the current preset revision.
   * @param ctx Agent context from its setup callback.
   * @param id Requested preset, or the default.
   * @returns Bound preset identity.
   */
  async mount(ctx: Context, id?: string): Promise<AgentPreset> {
    const generation = await this.retain(id)
    try {
      await this.bind(ctx, generation)
      return { id: generation.mount.presetId, audience: generation.audience }
    } finally {
      generation.users--
      await this.collect(generation)
    }
  }

  /** Join a child to the exact revision retained by its parent.
   * @param ctx Child Agent context.
   * @param parent Parent Agent context.
   * @returns Inherited preset id, or undefined in a preset-free composition.
   */
  composeFrom(ctx: Context, parent: Context): string | undefined {
    const generation = this.generationFor(parent)
    if (generation === undefined) {
      if (parent.get('agentPresets')?.composedPreset(parent) !== undefined) {
        throw new Error('Parent preset revision is unavailable')
      }
      return undefined
    }
    // A child has no existing binding, so this path has no asynchronous cleanup.
    const key = scopeOf(ctx)
    if (key === undefined) throw new Error('Child preset binding requires a scope')
    if (this.bindings.has(key)) throw new Error('Child already joined a preset')
    this.join(ctx, key, generation)
    return generation.mount.presetId
  }

  /** Read the preset a live Agent uses.
   * @param ctx Agent context.
   * @returns Its preset id, if bound.
   */
  composedPreset(ctx: Context): string | undefined { return this.generationFor(ctx)?.mount.presetId }

  /** Read a service supplied inside an Agent's isolated preset group.
   * @param agent Agent whose composition is queried.
   * @param name Cordis service name.
   * @returns The service, or undefined.
   */
  serviceFor<K extends string & keyof Context>(agent: { ctx: Context }, name: K): Context[K] | undefined {
    const mount = this.generationFor(agent.ctx)?.mount
    return mount === undefined ? undefined : serviceForMount(this.owner, mount, name)
  }

  /** Registered definitions in roster order: `order`, then id. */
  private roster(): Definition[] {
    return [...this.definitions.values()].sort((a, b) =>
      (a.config.order ?? Infinity) - (b.config.order ?? Infinity) || a.config.id.localeCompare(b.config.id))
  }

  /**
   * Read the delegation selection a Session committed to its log, without
   * activating an Agent for it. The three answers are different facts: `null`
   * says the Session never committed a selection, which is the one case the
   * deployment menu answers for; an empty list says the Session committed an
   * empty selection, which no deployment menu may override; a list is exactly
   * what the model may name. The registry reports them and leaves the policy to
   * its consumers.
   * @param session - Session whose committed delegation selection is read.
   * @returns a detached copy of the selected preset ids, or null when the Session never committed one.
   */
  delegationFor(session: Session): readonly string[] | null {
    const state = this.agentPresetDelegationProjectionHandle.stateOf(session)
    return state === null ? null : [...state]
  }

  /**
   * Read the delegation ceiling a Session recorded. The record is the one the
   * delegation tool copied into the log at creation, so this package owns no
   * opinion about the current deployment value: absence means the Session was
   * created where no ceiling was configured, which restricts nothing.
   * @param session - Session whose durable ceiling is read.
   * @returns the recorded ceiling, or null when the Session carries no record.
   */
  private delegationCeilingFor(session: Session): DelegationCeilingState | null {
    return delegationCeilingOf(this.agentPresetDelegationCeilingProjectionHandle, session)
  }

  /**
   * Read the presets the model may name for delegation, in roster order.
   * @returns Ids of the registered presets whose audience includes `model`.
   */
  delegationMenu(): readonly string[] {
    return this.roster()
      .filter(record => record.config.audience.includes('model'))
      .map(record => record.config.id)
  }

  /**
   * Read the presets one Session is offered: the roster narrowed by the
   * ceiling its log recorded. This is the offer every other delegation plane
   * intersects, so a Session whose selection is disjoint from it cannot
   * delegate at all.
   * @param session - Session whose offer is read.
   * @returns the offered ids in roster order.
   */
  private delegationOffer(session: Session): readonly string[] {
    const roster = this.delegationMenu()
    const recorded = this.delegationCeilingFor(session)
    if (recorded === null) return roster
    return recorded.ceiling.filter(id => roster.includes(id))
  }

  /**
   * Commit the complete set of presets a Session lets the model delegate to.
   *
   * The list replaces any earlier selection whole. Only ids this registry
   * declares with a `model` audience are accepted; an empty list is the
   * explicit decision to delegate to no preset, which is different from never
   * having chosen. The decision belongs to the Session's blank window, closed
   * by the same predicate {@link select} applies, with one exception: a Session
   * whose recorded selection names no preset it is offered may select again,
   * because that selection leaves it unable to delegate at all and a later
   * selection is the only way out. The offer is the ceiling its log recorded,
   * narrowed by this roster, which is exactly what the delegation tool accepts
   * from; a roster change and a ceiling change therefore strand a Session the
   * same way, and both are repairable here.
   * @param session - Session whose delegation selection is committed.
   * @param presets - complete set of preset ids the model may name.
   * @param source - whether the human surface or the agent made the selection.
   * @throws RemoteError `agent-preset/not-found` for an undeclared id, `agent-preset/invalid` for a
   *   repeated id or one without a `model` audience, and `agent-preset/locked` once the Session
   *   started, unless its recorded selection is stranded.
   */
  selectDelegation(session: Session, presets: readonly string[], source: 'user' | 'agent'): void {
    // The closed window is the primary fact: it does not depend on the payload
    // being valid. The lock reports the preset the Session runs, since no
    // preset selection is being made here and the detail carries the identity
    // the log records.
    if (!this.delegationStranded(session)) this.assertBlank(session, this.presetForSession(session) ?? this.defaultId)
    const menu = this.delegationMenu()
    const seen = new Set<string>()
    for (const id of presets) {
      if (seen.has(id)) {
        const reason = `Delegation selection repeats agent preset "${id}"`
        throw new RemoteError('agent-preset/invalid', reason, { agentPreset: id, reason })
      }
      seen.add(id)
      if (!this.definitions.has(id)) {
        throw new RemoteError('agent-preset/not-found', `Unknown agent preset: ${id}`,
          { agentPreset: id, available: [...this.definitions.keys()] })
      }
      if (!menu.includes(id)) {
        const reason = `Agent preset "${id}" declares no "model" audience; delegable presets: ${menu.length === 0 ? 'none' : menu.join(', ')}`
        throw new RemoteError('agent-preset/invalid', reason, { agentPreset: id, reason })
      }
    }
    session.append('agent-preset/delegation-selection', { presets: [...presets], source })
  }

  /**
   * Reject a preset decision for a Session whose conversation has started.
   * Shared by {@link select} and {@link selectDelegation}: both decide what the
   * first request may see, and the first turn closes that window. Only
   * {@link selectDelegation} relaxes it, and only for a stranded selection.
   * @param session - Session the decision targets.
   * @param agentPreset - preset identity the refusal reports.
   */
  private assertBlank(session: Session, agentPreset: string): void {
    const boundary = this.owner.agents.turnBoundaryOf(session)
    if (boundary.openTurnStartSeq !== null || boundary.lastTurn > 0) {
      throw new RemoteError('agent-preset/locked', 'This session has already started', { sessionId: session.id, agentPreset })
    }
  }

  /**
   * Whether a Session's own recorded delegation selection has gone unusable:
   * it committed one, and no id in it is a preset this Session is offered any
   * more. That is the state {@link selectDelegation} admits a later selection
   * for, since the Session cannot delegate and no payload it could send would
   * change that.
   *
   * The offer read here is the deployment ceiling its log recorded, narrowed by
   * the roster's `model` audience — the same two planes the delegation tool
   * intersects before the Session's own selection. Comparing against the roster
   * alone would keep the lock on a Session whose selection a ceiling change
   * stranded, and it could never delegate again.
   * @param session - Session whose recorded selection is tested.
   * @returns true when the Session committed a selection that names nothing it is offered.
   */
  private delegationStranded(session: Session): boolean {
    const recorded = this.delegationFor(session)
    // An empty list is the Session's own decision to delegate to nothing. It
    // names nothing because nobody asked it to, so it is not a stranded
    // selection and the first turn keeps whatever it decided.
    if (recorded === null || recorded.length === 0) return false
    const offer = this.delegationOffer(session)
    return !recorded.some(id => offer.includes(id))
  }

  /** Rebind a blank Agent; the caller owns the blank-session check.
   * @param ctx Agent context.
   * @param id Requested preset.
   * @returns The bound identity.
   */
  async recompose(ctx: Context, id: string): Promise<AgentPreset> {
    const preset = await this.mount(ctx, id)
    try { this.owner.emit('tools/change') }
    catch (error) { this.owner.logger.warn(`Preset tools observer: ${String(error)}`) }
    return preset
  }

  /** Select a preset before a session starts its first turn. A Session whose
   * log records the preset and whose Agent runs its current revision keeps its
   * composition; nothing is logged or announced. A preset declaring no `user`
   * audience is never selectable here: only the model may name it.
   * @param agent Target Agent.
   * @param agentPreset Requested identity.
   * @returns Committed preset identity.
   */
  @Remote('select')
  async select(agent: Agent, agentPreset: string): Promise<string> {
    return await this.swapPreset(agent, agentPreset, true)
  }

  /**
   * Rebind a blank Agent to a composition this deployment carries rather than a
   * person choosing one. Not a Remote: only a mechanism reproducing a Session's
   * own composition calls it, so the seat's audience rule has no wire bypass.
   * @param agent - Target Agent.
   * @param agentPreset - Requested identity.
   * @returns Committed preset identity.
   */
  async selectCarried(agent: Agent, agentPreset: string): Promise<string> {
    return await this.swapPreset(agent, agentPreset, false)
  }

  /**
   * Swap one blank Agent's composition, serialized per Agent.
   * @param agent - Target Agent.
   * @param agentPreset - Requested identity.
   * @param requireUserAudience - Whether a person is choosing, which subjects the id to the audience rule.
   * @returns Committed preset identity.
   */
  private async swapPreset(agent: Agent, agentPreset: string, requireUserAudience: boolean): Promise<string> {
    const turn = (this.switches.get(agent.id) ?? Promise.resolve()).then(async () => {
      this.assertBlank(agent.session, agentPreset)
      const definition = this.definitions.get(agentPreset)
      if (requireUserAudience && definition !== undefined && !definition.config.audience.includes('user')) {
        const reason = `Agent preset "${agentPreset}" is not selectable by a user (audience: ${definition.config.audience.join(', ')})`
        throw new RemoteError('agent-preset/invalid', reason, { agentPreset, reason })
      }
      const current = definition?.generation
      if (current !== undefined && this.generationFor(agent.ctx) === current
        && this.agentPresetProjectionHandle.stateOf(agent.session) === agentPreset) return agentPreset
      const preset = await this.recompose(agent.ctx, agentPreset)
      agent.session.append('agent-preset/selected', { agentPreset: preset.id })
      return preset.id
    })
    const guard = turn.catch(() => undefined)
    this.switches.set(agent.id, guard)
    try { return await turn } finally {
      if (this.switches.get(agent.id) === guard) this.switches.delete(agent.id)
    }
  }

  /** Read current registrations for cold transcript presentation.
   * @param id Preset identity or the default.
   * @returns A revision lease; dispose it after the scoped read completes.
   */
  async acquireScope(id?: string): Promise<{ key: ScopeKey } & AsyncDisposable> {
    const generation = await this.retain(id)
    let disposed = false
    return { key: generation.key, [Symbol.asyncDispose]: async () => {
      if (disposed) return
      disposed = true
      generation.users--
      await this.collect(generation)
    } }
  }

  /** Read plugin rows without creating an Agent.
   * @returns Current declaration metadata and activation states.
   */
  compositionInventory(): Promise<AgentPresetComposition[]> {
    return Promise.all([...this.definitions.values()].map(async (record) => {
      const { id, name, description } = record.config
      const broken = await this.diagnostic(record)
      const read = definitionComposition(record.config.plugins, () => { throw new Error('Inactive definition') })
      return { id, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }),
        isDefault: id === this.defaultId,
        ...(broken === undefined ? {} : { broken }),
        rows: record.generation === undefined ? ('rows' in read ? read.rows : []) : mountedCompositionRows(record.generation.mount.tree) }
    }))
  }
}
export default AgentPresetRegistry
