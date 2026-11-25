/**
 * The preset set one delegation tool instance works from: the deployment's
 * configured ceiling intersected with the registry's model-facing menu, then
 * narrowed by whatever the Session itself selected.
 *
 * Pure: the roster read and the Session read stay in the plugin, so every
 * combination is unit-testable without a Cordis composition.
 *
 * @module @deepseek-ai/dsh-tool-subagent/delegation-policy
 */

/** Presets a delegation tool may spawn with, and the configured ids it cannot. */
export interface DelegationOffer {
  /** Preset ids this tool may spawn with, in the configured order. */
  readonly offered: readonly string[]
  /** Configured ids the roster does not declare with a `model` audience. */
  readonly unusable: readonly string[]
}

/**
 * Intersect a tool's configured preset ceiling with the registry's menu.
 * @param ceiling - configured preset ids, in configuration order.
 * @param menu - ids the registry offers the model, in roster order.
 * @returns the offered ids in ceiling order, and the refused ids in the same order.
 */
export function delegationOffer(ceiling: readonly string[], menu: readonly string[]): DelegationOffer {
  const offered: string[] = []
  const unusable: string[] = []
  for (const id of ceiling) {
    if (menu.includes(id)) offered.push(id)
    else unusable.push(id)
  }
  return { offered, unusable }
}

/**
 * Narrow an offer by the Session's own selection, keeping the offer's order so
 * every refusal names the same list regardless of the order the selection was
 * made in.
 * @param offer - the tool instance's current offer.
 * @param selection - the Session's committed selection, or null when it never chose.
 * @returns the ids the model may name for this Session.
 */
export function effectiveDelegation(
  offer: DelegationOffer,
  selection: readonly string[] | null,
): readonly string[] {
  if (selection === null) return offer.offered
  return offer.offered.filter(id => selection.includes(id))
}
