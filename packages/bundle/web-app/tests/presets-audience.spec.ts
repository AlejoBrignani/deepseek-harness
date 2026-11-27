/**
 * The session presets this bundle ships compose a session and are never
 * delegation targets: each one declares a user-only audience, because a
 * declaration that omits `audience` is offered to the model as well.
 */

import { fileURLToPath } from 'node:url'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'

/** One shipped session preset: the patch that declares it, its row, and the preset id that row declares. */
interface ShippedPreset {
  /** File stem under `presets/`, named after the preset. */
  readonly file: string
  /** Entry id of the inserted `dsh-agent-preset` row. */
  readonly row: string
  /** Preset id the row's config declares. */
  readonly id: string
}

const SESSION_PRESETS: readonly ShippedPreset[] = [
  { file: 'standard', row: 'preset-standard', id: 'standard' },
  { file: 'ptc', row: 'preset-ptc', id: 'ptc' },
  { file: 'minimal', row: 'preset-minimal', id: 'minimal' },
  { file: 'cordis', row: 'preset-cordis', id: 'cordis' },
]

/**
 * Name and config of the single `dsh-agent-preset` row one preset patch inserts.
 * `config` stays optional because the loader's entry type makes it optional; an
 * inserted preset always carries one, and the assertion below reads it.
 */
function declaredRow({ file, row }: ShippedPreset): { readonly name: string; readonly config?: unknown } {
  const patches = loadOverlayPatches('presets-audience', fileURLToPath(new URL(`../presets/${file}.patch.yml`, import.meta.url)))
  const rows = patches.flatMap(patch => patch.insert ?? []).filter(inserted => inserted.id === row)
  expect(rows).toHaveLength(1)
  return rows[0]!
}

describe('shipped session presets', () => {
  it.each(SESSION_PRESETS)('$id declares a user-only audience', (preset) => {
    const row = declaredRow(preset)
    expect(row.name).toBe('@deepseek-ai/dsh-agent-preset')
    // `toMatchObject` requires the same array length, so this pins the exact
    // list: `['user', 'model']`, or an omitted field resolved to its default,
    // makes the preset a delegation target and puts it back in the panel's
    // Subagentes section.
    expect(row.config).toMatchObject({ id: preset.id, audience: ['user'] })
  })
})
