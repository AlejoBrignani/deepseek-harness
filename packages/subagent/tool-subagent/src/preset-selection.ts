/** Model-facing preset selection for one delegation tool instance. */
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'
import {
  delegationExclusion,
  delegationOffer,
  effectiveDelegation,
  resolveDelegationCeiling,
  type DelegationAdmission,
  type DelegationPlane,
} from './delegation-policy.ts'

/** Deployment-owned defaults for one delegation tool's preset selection. */
export interface PresetSelectionConfig {
  /** Default independent preset; omission inherits the parent when the model makes no selection. */
  agentPreset?: string
}

/** Untrusted preset selection from model/tool JSON. */
export interface PresetSelectionRequest {
  readonly agent_preset?: unknown
}

/** How a refusal names the plane that excluded the id. */
const PLANE_NAMES: Record<DelegationPlane, string> = {
  ceiling: 'the deployment delegation ceiling',
  roster: 'the agent preset roster',
  selection: 'this session\'s delegation selection',
}

/** The ids a refusal offers, or the fact that it offers none. */
function available(effective: readonly string[]): string {
  return effective.length === 0
    ? 'this session allows no delegable preset'
    : `name one of: ${effective.join(', ')}`
}

/**
 * Whether a provider composes a child preset independently of the parent's
 * composition. A provider that inherits the parent's conversation already
 * carries the parent's preset, so it can honour neither a ceiling nor a default.
 * @param provider - Registered delegation provider.
 * @returns whether the provider accepts an explicit independent child preset.
 */
function composesIndependentPreset(provider: SubagentProvider): boolean {
  return provider.capabilities.agentPreset && !provider.inheritsParentContext
}

/** Validates model input against the ceiling, the roster, and the Session's selection. */
export class SubagentPresetSelection {
  /**
   * @param config - deployment defaults of this tool instance.
   * @param ceiling - delegation ceiling sampled when this instance mounted; undefined configures none.
   */
  constructor(private readonly config: PresetSelectionConfig, private readonly ceiling?: readonly string[]) {}

  /**
   * Whether this instance publishes `agent_preset` for `provider`: only a
   * non-empty configured ceiling on a provider that composes an independent
   * child preset offers it. A provider that cannot honour the ceiling mounts
   * without the parameter, because the deployment decision applies to the
   * instances able to make it.
   * @param provider - Currently registered delegation provider.
   * @returns whether the tool schema offers `agent_preset`.
   */
  publishesSelection(provider: SubagentProvider): boolean {
    return this.ceiling !== undefined && this.ceiling.length > 0 && composesIndependentPreset(provider)
  }

  /**
   * Whether this deployment configures preset selection at all, so the instance
   * needs the preset service. Whether it can offer one to `provider` is
   * {@link publishesSelection}.
   * @returns whether the deployment configures a ceiling or a default.
   */
  get configured(): boolean {
    return (this.ceiling !== undefined && this.ceiling.length > 0) || this.config.agentPreset !== undefined
  }

  /** Model-visible selection and default guidance. */
  get description(): string {
    const fallback = this.config.agentPreset === undefined
      ? 'Omit to inherit the parent agent\'s current preset.'
      : `Omit to use ${this.config.agentPreset}.`
    return `Agent preset for this child. ${fallback}`
  }

  /**
   * Reject a configured default on a provider that inherits conversation
   * history or lacks support. A deployment ceiling alone never rejects: an
   * instance whose provider composes no independent preset publishes no
   * `agent_preset` instead.
   * @param provider - Currently registered delegation provider.
   */
  assertProvider(provider: SubagentProvider): void {
    if (this.config.agentPreset !== undefined && !composesIndependentPreset(provider)) {
      throw new Error(`tool-subagent: provider "${provider.name}" does not support independent agent preset selection`)
    }
  }

  /**
   * Validate model input against the calling Session's admission and apply the
   * deployment default.
   * @param request - Model-supplied tool arguments.
   * @param admission - The ceiling, roster, and Session selection this call reads.
   * @param provider - Provider the mounted instance delegates to.
   * @returns Selected preset id, or omission to inherit the parent.
   */
  resolve(
    request: PresetSelectionRequest,
    admission: DelegationAdmission,
    provider: SubagentProvider,
  ): string | undefined {
    const offer = delegationOffer(resolveDelegationCeiling(admission.ceiling, admission.roster), admission.roster)
    const effective = effectiveDelegation(offer, admission.selection)
    const id = request.agent_preset
    if (id === undefined) {
      const fallback = this.config.agentPreset
      if (fallback === undefined) return undefined
      const excluded = delegationExclusion(admission, fallback)
      if (excluded === undefined) return fallback
      throw new Error(`configured agent preset "${fallback}" is excluded by ${PLANE_NAMES[excluded]}; ${available(effective)}`)
    }
    if (!this.publishesSelection(provider)) {
      const reason = this.ceiling === undefined || this.ceiling.length === 0
        ? 'the deployment configures no delegation ceiling'
        : `provider "${provider.name}" accepts no independent child preset`
      throw new Error(`agent_preset is not offered by this tool instance: ${reason}`
        + (this.config.agentPreset === undefined ? '' : `; omit it to use "${this.config.agentPreset}"`))
    }
    if (typeof id !== 'string') {
      throw new Error(`agent_preset must be a string; ${available(effective)}`)
    }
    const excluded = delegationExclusion(admission, id)
    if (excluded !== undefined) {
      throw new Error(`agent_preset "${id}" is excluded by ${PLANE_NAMES[excluded]}; ${available(effective)}`)
    }
    return id
  }
}
