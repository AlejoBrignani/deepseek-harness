/** Declarative preset configuration and YAML validation. */
import type { EntryOptions, JsExpr } from '@deepseek-ai/cordis-plugin-loader'

/**
 * Who may select one preset: `user` for a person composing a Session,
 * `model` for the model naming it as a delegation target.
 */
export type PresetAudience = 'user' | 'model'

/** The audiences a preset carries when its declaration names none. */
export const DEFAULT_PRESET_AUDIENCE: readonly PresetAudience[] = ['user', 'model']

/** Identity, display fields, audiences and child Cordis plugins of one preset. */
export interface PresetDefinition {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly order?: number
  /**
   * Audiences this preset is offered to. Omission offers it to every audience,
   * so a declaration written before audiences existed keeps its behavior.
   */
  readonly audience?: readonly PresetAudience[]
  readonly plugins: readonly (Omit<EntryOptions, 'id' | 'disabled'> & { id?: string; disabled?: EntryOptions['disabled'] | JsExpr })[]
}

/**
 * Resolve one declared audience list.
 * @param audience - declared audiences, or undefined for every audience.
 * @returns the resolved audiences, defaulting to every audience.
 * @throws when the declared list is empty, repeats an audience, or names an unknown one.
 */
export function resolvePresetAudience(audience: readonly string[] | undefined): readonly PresetAudience[] {
  if (audience === undefined) return [...DEFAULT_PRESET_AUDIENCE]
  if (audience.length === 0) throw new Error('Preset audience must not be empty')
  const resolved: PresetAudience[] = []
  for (const value of audience) {
    if (value !== 'user' && value !== 'model') {
      throw new Error(`Unknown preset audience: ${value} (expected one of: ${DEFAULT_PRESET_AUDIENCE.join(', ')})`)
    }
    if (resolved.includes(value)) throw new Error(`Duplicate preset audience: ${value}`)
    resolved.push(value)
  }
  return resolved
}

/** Validate a parsed Cordis entry list, including nested groups.
 * @param rows Parsed YAML value.
 * @param at Diagnostic prefix.
 * @returns The first invalid row, or undefined.
 */
export function entryListProblem(rows: unknown, at = ''): string | undefined {
  if (!Array.isArray(rows)) {
    return at === ''
      ? 'the composition must be a top-level list of plugin rows'
      : `group ${at} must hold a list of plugin rows`
  }
  for (const [index, row] of rows.entries()) {
    const label = at === '' ? `row ${String(index + 1)}` : `${at} row ${String(index + 1)}`
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      return `${label} is not a plugin row (expected a map with a "name")`
    }
    const { name, group, config } = row as { name?: unknown; group?: unknown; config?: unknown }
    if (typeof name !== 'string' || name === '') {
      return `${label} names no plugin (a "name" string is required)`
    }
    if (group === true) {
      const nested = entryListProblem(config, label)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}
