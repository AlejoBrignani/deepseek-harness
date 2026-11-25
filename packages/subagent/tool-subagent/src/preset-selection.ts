/** Deployment-owned preset choices for one delegation tool. */
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'

/** Optional default and model-selectable preset ids for a spawn tool. */
export interface PresetSelectionConfig {
  /** Default independent preset; omission inherits the parent when the model makes no selection. */
  agentPreset?: string
  /** Non-empty allowlist exposing agent_preset to the model; omission disables model selection. */
  allowedAgentPresets?: string[] | undefined
}

/** One Session's delegation admission for a tool instance. */
export interface DelegationAdmission {
  /** Preset ids the model may name for this Session. */
  readonly effective: readonly string[]
  /** Whether the Session committed its own narrowing selection. */
  readonly narrowed: boolean
}

/** Untrusted preset selection from model/tool JSON. */
export interface PresetSelectionRequest {
  readonly agent_preset?: unknown
}

/** Validates configured choices and resolves model input against the allowlist. */
export class SubagentPresetSelection {
  constructor(private readonly config: PresetSelectionConfig) {
    const { agentPreset, allowedAgentPresets } = config
    if (allowedAgentPresets === undefined) return
    if (new Set(allowedAgentPresets).size !== allowedAgentPresets.length) {
      throw new Error('tool-subagent: allowedAgentPresets contains duplicate preset ids')
    }
    if (agentPreset !== undefined && !allowedAgentPresets.includes(agentPreset)) {
      throw new Error('tool-subagent: agentPreset must be included in allowedAgentPresets')
    }
  }

  /** Whether this tool requires the preset service and an independently composing provider. */
  get configured(): boolean {
    return this.config.agentPreset !== undefined || this.config.allowedAgentPresets !== undefined
  }

  /** Preset ids advertised in the model parameter. */
  get choices(): readonly string[] | undefined {
    return this.config.allowedAgentPresets
  }

  /** Model-visible selection and default guidance. */
  get description(): string {
    const fallback = this.config.agentPreset === undefined
      ? 'Omit to inherit the parent agent\'s current preset.'
      : `Omit to use ${this.config.agentPreset}.`
    return `Agent preset for this child. ${fallback}`
  }

  /**
   * Reject independent selection for providers that inherit conversation history or lack support.
   * @param provider - Currently registered delegation provider.
   */
  assertProvider(provider: SubagentProvider): void {
    if (this.configured && (!provider.capabilities.agentPreset || provider.inheritsParentContext)) {
      throw new Error(`tool-subagent: provider "${provider.name}" does not support independent agent preset selection`)
    }
  }

  /**
   * Validate model input against the calling Session's admission and apply the
   * deployment default.
   * @param request - Model-supplied tool arguments.
   * @param admission - Preset ids this Session may name, and whether the Session narrowed them itself.
   * @returns Selected preset id, or omission to inherit the parent.
   */
  resolve(request: PresetSelectionRequest, admission: DelegationAdmission): string | undefined {
    const { effective, narrowed } = admission
    const id = request.agent_preset
    if (id === undefined) {
      const fallback = this.config.agentPreset
      if (fallback === undefined) return undefined
      if (effective.includes(fallback)) return fallback
      const available = effective.length === 0
        ? 'this session allows no delegable preset'
        : `name one of: ${effective.join(', ')}`
      throw new Error(narrowed
        ? `configured agent preset "${fallback}" is not in this session's delegation selection; ${available}`
        : `configured agent preset "${fallback}" is not delegable in this deployment; check the preset's audience and allowedAgentPresets`)
    }
    if (this.choices === undefined) throw new Error('agent_preset selection is disabled for this tool instance')
    if (typeof id !== 'string' || !effective.includes(id)) {
      if (effective.length > 0) throw new Error(`agent_preset must be one of: ${effective.join(', ')}`)
      throw new Error(narrowed
        ? 'agent_preset is unavailable: this session allows no delegable preset'
        : 'agent_preset is unavailable: none of the configured agent presets is delegable in this deployment')
    }
    return id
  }
}
