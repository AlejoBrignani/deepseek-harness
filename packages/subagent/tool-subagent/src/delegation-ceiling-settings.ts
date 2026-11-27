/** Host-owned delegation ceiling for every delegation tool in one deployment. */
import type { Volatile } from '@deepseek-ai/cordis'

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-agent'
import {
  DELEGATION_ROSTER_REFUSAL,
  delegationCeilingOf,
  delegationCeilingProjectionDefinition,
  type DelegationCeilingState,
} from '@deepseek-ai/dsh-agent-preset-registry'
import { delegationOffer } from './delegation-policy.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Deployment delegation ceiling, sampled by every delegation tool that mounts. */
    subagentDelegationCeiling: SubagentDelegationCeilingConfig
  }
}

/** Deployment ceiling shared by every delegation tool in the process. */
export interface Config {
  /**
   * Whether this deployment delegates at all. `false` withdraws every
   * delegation tool at mount, which is the only way to withdraw them: an empty
   * or absent id list restricts nothing, so a list can never silence
   * delegation by accident.
   */
  delegationEnabled: Volatile<boolean>
  /**
   * Preset ids delegation tools publish as `agent_preset`. Omission and an
   * empty list both restrict nothing; a non-empty list is the ceiling. A tool
   * whose provider composes no independent child preset publishes nothing
   * either and keeps mounting.
   */
  allowedAgentPresets: Volatile<string[] | undefined>
}

/**
 * Host settings owner of the delegation ceiling. It exposes the value a
 * delegation tool samples when it mounts, and records in each new Session the
 * ceiling that Session runs under, so a later deployment edit cannot change
 * what an existing Session may delegate to.
 *
 * A delegation tool that mounted before this plugin activated samples the
 * ceiling once this one does, so the two may appear in either order in a
 * composition.
 */
export class SubagentDelegationCeilingConfig extends Service {
  static inject = ['sessionProjections', 'sessions']

  static Config = z.object({
    delegationEnabled: z.boolean().default(true).volatile(),
    // `.default(undefined)` displaces Schemastery's implicit `[]` default for
    // array schemas: an omitted field must stay absent. An empty list is read
    // as no restriction, not as a withdrawal, which `delegationEnabled` owns.
    allowedAgentPresets: (z.array(z.string().min(1)) as z<string[] | undefined>).default(undefined).volatile(),
  })

  constructor(ctx: Context, private config: Config) {
    super(ctx, 'subagentDelegationCeiling')
  }

  /**
   * Read the ceiling this deployment configures right now.
   * @returns a detached id list in configured order, or undefined when no ceiling is configured.
   * @throws when the configured list repeats an id.
   */
  current(): readonly string[] | undefined {
    const configured = this.config.allowedAgentPresets.get()
    if (configured === undefined || configured.length === 0) return undefined
    if (new Set(configured).size !== configured.length) {
      throw new Error('subagent delegation ceiling repeats a preset id')
    }
    return [...configured]
  }

  /**
   * Read whether this deployment delegates at all.
   * @returns false when the deployment withdrew every delegation tool.
   */
  enabled(): boolean {
    return this.config.delegationEnabled.get()
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    const ceilingReady = ctx.sessionProjections.register(delegationCeilingProjectionDefinition)
    ctx.on('agent/created', async ({ agent }) => {
      const ceiling = await ceilingReady
      ctx.fiber.assertActive()
      // A deployment that withdrew delegation mounts no tool, so there is no
      // ceiling to record and no refusal a reader could act on.
      if (!this.enabled()) return
      const target = agent.session
      // A Session that already carries the ceiling keeps it, which is what
      // stops a resumed Session from adopting the value this process carries.
      if (delegationCeilingOf(ceiling, target) !== null) return
      const resolved = this.resolvedFor(target, ceiling)
      if (resolved === undefined) return
      const roster = ctx.get('agentPresets')?.delegationMenu() ?? []
      const refused = delegationOffer(resolved, roster).unusable
        .map(preset => ({ preset, reason: DELEGATION_ROSTER_REFUSAL }))
      target.append('agent-preset/delegation-ceiling', { ceiling: [...resolved], refused })
    })
    await ceilingReady
  }

  /**
   * Resolve the ceiling one Session records. A child keeps the narrower of its
   * parent's record and the current value, so the inheritance never widens; a
   * fresh root Session samples the current value.
   * @param target - Session whose ceiling is resolved.
   * @param ceiling - registered ceiling projection reader.
   * @returns the ids to record, or undefined when this Session records none.
   */
  private resolvedFor(
    target: Session,
    ceiling: ProjectionHandle<DelegationCeilingState | null>,
  ): readonly string[] | undefined {
    const ctx = this.ctx
    const current = this.current()
    const parentId = target.header.origin === 'subagent' ? target.header.parentSession : undefined
    if (parentId !== undefined) {
      const parent = ctx.sessions.get(parentId)
      const inherited = parent === undefined ? null : delegationCeilingOf(ceiling, parent)
      if (inherited === null) return current
      return current === undefined
        ? inherited.ceiling
        : inherited.ceiling.filter(id => current.includes(id))
    }
    // A resumed Session keeps what its log decided, including no ceiling at all;
    // delegation then reads the deployment's current value.
    if (target.firstLiveSeq !== 0
      // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
      || target.eventAt(SessionSeq(0))?.type === 'session/end-seed') return undefined
    return current
  }
}

export const name = 'subagent-delegation-ceiling-settings'
export default SubagentDelegationCeilingConfig
