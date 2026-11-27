/**
 * The preset set one delegation tool instance works from: the deployment
 * ceiling resolved against the registry's model-facing menu, then narrowed by
 * whatever the Session itself selected.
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

/** The delegation planes one Session's tool instance reads for a single call. */
export interface DelegationAdmission {
  /** Deployment ceiling; undefined means the deployment configures none and the roster is the whole offer. */
  readonly ceiling: readonly string[] | undefined
  /** Preset ids the roster offers the model, in roster order. */
  readonly roster: readonly string[]
  /** Preset ids the Session committed, or null when it never chose. */
  readonly selection: readonly string[] | null
}

/** Which of the three delegation planes excludes a preset id. */
export type DelegationPlane = 'ceiling' | 'roster' | 'selection'

/**
 * Resolve a configured ceiling against the roster that answers for it. The
 * three states are different facts: an absent ceiling offers the whole roster,
 * an empty one offers nothing, and a list offers exactly that list.
 * @param ceiling - deployment ceiling ids, or undefined when none is configured.
 * @param roster - ids the preset roster offers the model, in roster order.
 * @returns the ids the deployment offers the model.
 */
export function resolveDelegationCeiling(
  ceiling: readonly string[] | undefined,
  roster: readonly string[],
): readonly string[] {
  return ceiling ?? roster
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

/**
 * Name the plane that excludes one preset id, so a refusal attributes the
 * decision instead of reporting an absent menu.
 * @param admission - the ceiling, the roster, and the Session's selection as read for one call.
 * @param id - preset id a request names.
 * @returns the excluding plane, or undefined when every plane admits the id.
 */
export function delegationExclusion(admission: DelegationAdmission, id: string): DelegationPlane | undefined {
  const { ceiling, roster, selection } = admission
  if (ceiling !== undefined && !ceiling.includes(id)) return 'ceiling'
  if (!roster.includes(id)) return 'roster'
  if (selection !== null && !selection.includes(id)) return 'selection'
  return undefined
}
