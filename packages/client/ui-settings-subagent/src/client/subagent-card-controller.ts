/** Shared presentation and actions for the three Host-owned Subagent settings sections. */

import type { SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  SubagentDelegationCeilingCardFace, SubagentDelegationCeilingCardState,
} from './subagent-delegation-ceiling-card-controller.ts'
import type { SubagentLimitsCardFace, SubagentLimitsCardState } from './subagent-limits-card-controller.ts'
import type {
  SubagentModelSelectionCardFace, SubagentModelSelectionCardState,
} from './subagent-model-selection-card-controller.ts'

/** Every form source and the actions exposed by one Subagent card. */
export interface SubagentCardFace {
  hooks: SubagentLimitsCardFace['hooks'] & SubagentModelSelectionCardFace['hooks']
    & SubagentDelegationCeilingCardFace['hooks']
  editLimit: SubagentLimitsCardFace['edit']
  resetLimit: SubagentLimitsCardFace['resetField']
  toggleEnabled: SubagentModelSelectionCardFace['toggleEnabled']
  toggleModel: SubagentModelSelectionCardFace['toggleModel']
  retryCatalog: SubagentModelSelectionCardFace['retryCatalog']
  toggleDelegation: SubagentDelegationCeilingCardFace['toggleDelegation']
  editPresets: SubagentDelegationCeilingCardFace['editPresets']
  resetCeiling: SubagentDelegationCeilingCardFace['resetCeiling']
  /** Save valid drafts through their owning namespace controllers. */
  save: () => void
  /** Discard every draft without changing persisted settings. */
  discard: () => void
}

/**
 * Derive the shared card state without duplicating any form's subscriptions.
 * @param limits - Current delegation-limit form.
 * @param models - Current model-authorization form.
 * @param ceiling - Current delegation-ceiling form.
 * @returns Availability and settlement across the sections this Host serves.
 */
export function subagentCardShell(
  limits: SubagentLimitsCardState,
  models: SubagentModelSelectionCardState,
  ceiling: SubagentDelegationCeilingCardState,
): SettingsFormShell {
  const sections = [limits, models, ceiling].filter(section => section.available)
  return {
    available: sections.length > 0,
    writable: sections.every(section => section.writable),
    dirty: sections.some(section => section.dirty),
    invalid: sections.some(section => section.invalid)
      || (models.available && models.dirty && models.conflicted),
    saving: sections.some(section => section.saving),
    failed: sections.some(section => section.failed),
  }
}

/**
 * Compose one card from the existing forms; each write retains its namespace revision fence.
 * @param limits - Limit form source and actions.
 * @param models - Model form source and actions.
 * @param ceiling - Ceiling form source and actions.
 * @returns Framework-bound sources and shared save/discard actions.
 */
export function subagentCardFace(
  limits: SubagentLimitsCardFace,
  models: SubagentModelSelectionCardFace,
  ceiling: SubagentDelegationCeilingCardFace,
): SubagentCardFace {
  const ceilingState = (): SubagentDelegationCeilingCardState =>
    ceiling.hooks.subagentDelegationCeilingCard.getSnapshot()
  const shell = (): SettingsFormShell => subagentCardShell(
    limits.hooks.subagentLimitsCard.getSnapshot(),
    models.hooks.subagentModelSelectionCard.getSnapshot(),
    ceilingState(),
  )
  return {
    hooks: { ...limits.hooks, ...models.hooks, ...ceiling.hooks },
    editLimit: limits.edit,
    resetLimit: limits.resetField,
    toggleEnabled: models.toggleEnabled,
    toggleModel: models.toggleModel,
    retryCatalog: models.retryCatalog,
    toggleDelegation: ceiling.toggleDelegation,
    editPresets: ceiling.editPresets,
    resetCeiling: ceiling.resetCeiling,
    save: () => {
      const limitState = limits.hooks.subagentLimitsCard.getSnapshot()
      const modelState = models.hooks.subagentModelSelectionCard.getSnapshot()
      const current = ceilingState()
      const state = subagentCardShell(limitState, modelState, current)
      if (!state.available || !state.writable || !state.dirty || state.invalid || state.saving) return
      if (modelState.available && modelState.dirty) models.save()
      if (limitState.available && limitState.dirty) limits.save()
      if (current.available && current.dirty) ceiling.save()
    },
    discard: () => {
      if (shell().saving) return
      limits.discard()
      models.discard()
      ceiling.discard()
    },
  }
}
