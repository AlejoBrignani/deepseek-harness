/** Staged editor for the Host-owned delegation ceiling. */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsFormScope, SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives'

/** Namespace of the Host-owned delegation ceiling. */
export const SUBAGENT_DELEGATION_CEILING_NS = 'subagent-delegation-ceiling-settings'

/** Settings fields stored for the delegation ceiling. */
export interface SubagentDelegationCeilingSettings {
  /** Whether agents delegate at all; false withdraws every delegation tool. */
  delegationEnabled?: boolean
  /** Preset ids delegation tools may offer, in configured order; empty or absent restricts nothing. */
  allowedAgentPresets?: string[]
}

/** State rendered by the staged delegation ceiling section. */
export interface SubagentDelegationCeilingCardState extends SettingsFormShell {
  /** Whether the draft leaves delegation on. */
  delegationEnabled: boolean
  /** Draft preset ids as typed. */
  text: string
  /** Whether the user layer carries the ceiling, so the reset action has something to clear. */
  overridden: boolean
}

/** Registration-side face for the delegation ceiling section. */
export interface SubagentDelegationCeilingCardFace {
  hooks: {
    /** Section snapshot bound by the renderer as useSubagentDelegationCeilingCard. */
    subagentDelegationCeilingCard: SnapshotStore<SubagentDelegationCeilingCardState>
  }
  /** Stage delegation on or off. */
  toggleDelegation: () => void
  /** Stage the preset ids. */
  editPresets: (text: string) => void
  /** Stage a clear, so the deployment value applies again. */
  resetCeiling: () => void
  /** Persist the staged values as one revision-fenced mutation. */
  save: () => void
  /** Drop the staged values. */
  discard: () => void
}

/**
 * Read a draft of comma- or newline-separated preset ids.
 * @param text - draft text as typed.
 * @returns the ids in typed order — empty when the draft is blank — or undefined when a segment is missing an id, carries whitespace inside it, or repeats one.
 */
export function parseCeilingPresets(text: string): string[] | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return []
  const ids = trimmed.split(/[,\n]/u).map(segment => segment.trim())
  if (ids.some(id => id === '' || /\s/u.test(id))) return undefined
  return new Set(ids).size === ids.length ? ids : undefined
}

/**
 * Render stored preset ids into the field's draft text.
 * @param ids - stored ids, or undefined when the section carries none.
 * @returns the ids separated by commas.
 */
export function formatCeilingPresets(ids: readonly string[] | undefined): string {
  return (ids ?? []).join(', ')
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Bridges one configuration form onto a staged delegation ceiling.
 *
 * The section edits the user layer of the deployment setting: a non-empty list
 * is a ceiling, an empty or cleared list restricts nothing, and the enable
 * switch is the only way to withdraw delegation. Nothing here writes until the
 * shared card is saved, and a save is fenced by the revision its draft read.
 */
export class SubagentDelegationCeilingCardController {
  private draftEnabled: boolean | undefined
  private draftText: string | undefined
  private draftRevision: number | undefined
  private saving = false
  private failed = false
  private disposed = false
  private saveGeneration = 0
  private readonly store: SnapshotStore<SubagentDelegationCeilingCardState>
  private readonly unsubscribe: () => void

  /** @param scope - the Host's `subagent-delegation-ceiling-settings` configuration form. */
  constructor(private readonly scope: SettingsFormScope<SubagentDelegationCeilingSettings>) {
    this.store = createSnapshotStore(this.projection())
    this.unsubscribe = scope.subscribe(() => { this.publish() })
  }

  /** Stop observing settings and suppress late write settlements. */
  dispose(): void {
    this.disposed = true
    this.saveGeneration += 1
    this.unsubscribe()
  }

  /**
   * Build the renderer face for this section.
   * @returns The snapshot and staged actions injected into the renderer.
   */
  inject(): SubagentDelegationCeilingCardFace {
    return {
      hooks: { subagentDelegationCeilingCard: this.store },
      toggleDelegation: () => { this.toggleDelegation() },
      editPresets: (text) => { this.editPresets(text) },
      resetCeiling: () => { this.resetCeiling() },
      save: () => { void this.save() },
      discard: () => { this.discard() },
    }
  }

  /** Whether this document itself chose the ceiling, so a reset has something to clear. */
  private userOwned(): boolean {
    const user = this.scope.getSnapshot().user
    return typeof user === 'object' && user !== null
      && Object.hasOwn(user, 'allowedAgentPresets')
  }

  /** The enable value this document chose, or undefined when it chose none. */
  private userEnabled(): boolean | undefined {
    const user = this.scope.getSnapshot().user
    if (typeof user !== 'object' || user === null) return undefined
    const value = (user as { delegationEnabled?: unknown }).delegationEnabled
    return typeof value === 'boolean' ? value : undefined
  }

  private storedEnabled(): boolean | undefined {
    return this.scope.getSnapshot().value?.delegationEnabled
  }

  private storedIds(): string[] | undefined {
    return this.scope.getSnapshot().value?.allowedAgentPresets
  }

  private enabled(): boolean {
    return this.draftEnabled ?? this.storedEnabled() ?? this.userEnabled() ?? true
  }

  private text(): string {
    return this.draftText ?? formatCeilingPresets(this.storedIds())
  }

  /** The list the draft saves: undefined means no restriction, which clears the user layer. */
  private desiredIds(): string[] | undefined {
    const parsed = parseCeilingPresets(this.text())
    return parsed === undefined || parsed.length === 0 ? undefined : parsed
  }

  /** Whether the draft changed either value, including an invalid draft a save must not drop. */
  private dirty(): boolean {
    if (this.enabled() !== (this.userEnabled() ?? true)) return true
    if (parseCeilingPresets(this.text()) === undefined) return true
    const desired = this.desiredIds()
    if (desired === undefined) return this.userOwned()
    const stored = this.storedIds()
    return stored === undefined || !sameIds(stored, desired)
  }

  private beginDraft(): void {
    if (this.draftEnabled !== undefined || this.draftText !== undefined) return
    this.draftEnabled = this.enabled()
    this.draftText = formatCeilingPresets(this.storedIds())
    this.draftRevision = this.scope.getSnapshot().revision
  }

  private editable(): boolean {
    const snapshot = this.scope.getSnapshot()
    return !this.disposed && snapshot.status === 'ready' && snapshot.writable && !this.saving
  }

  private toggleDelegation(): void {
    if (!this.editable()) return
    this.beginDraft()
    this.draftEnabled = !this.enabled()
    this.failed = false
    this.publish()
  }

  private editPresets(text: string): void {
    if (!this.editable()) return
    this.beginDraft()
    this.draftText = text
    this.failed = false
    this.publish()
  }

  private resetCeiling(): void {
    if (!this.editable()) return
    this.beginDraft()
    this.draftText = ''
    this.failed = false
    this.publish()
  }

  private discard(): void {
    if (this.saving) return
    this.clearDraft()
    this.publish()
  }

  private clearDraft(): void {
    this.draftEnabled = undefined
    this.draftText = undefined
    this.draftRevision = undefined
    this.failed = false
  }

  /** The user-layer writes the draft asks for, in one mutation. */
  private operations(): Parameters<SettingsFormScope<SubagentDelegationCeilingSettings>['mutate']>[0] {
    const operations: { op: 'set' | 'unset'; path: string[]; value?: unknown }[] = []
    const enabled = this.enabled()
    if (enabled !== (this.userEnabled() ?? true)) {
      operations.push(enabled
        ? { op: 'unset', path: ['delegationEnabled'] }
        : { op: 'set', path: ['delegationEnabled'], value: false })
    }
    const desired = this.desiredIds()
    const user = this.scope.getSnapshot().user
    const stored = typeof user === 'object' && user !== null
      ? (user as { allowedAgentPresets?: unknown }).allowedAgentPresets
      : undefined
    const userIds = Array.isArray(stored) && stored.every(id => typeof id === 'string')
      ? stored as string[]
      : undefined
    if (desired === undefined) {
      if (userIds !== undefined) operations.push({ op: 'unset', path: ['allowedAgentPresets'] })
    } else if (userIds === undefined || !sameIds(userIds, desired)) {
      operations.push({ op: 'set', path: ['allowedAgentPresets'], value: desired })
    }
    return operations as Parameters<SettingsFormScope<SubagentDelegationCeilingSettings>['mutate']>[0]
  }

  private async save(): Promise<void> {
    if (!this.editable() || this.invalid() || !this.dirty()) return
    const operations = this.operations()
    const generation = this.saveGeneration
    this.saving = true
    this.failed = false
    this.publish()
    const accepted = await this.scope.mutate(operations, this.draftRevision)
    if (generation !== this.saveGeneration) return
    this.saving = false
    const desired = this.desiredIds()
    const ceilingLanded = desired === undefined
      ? !this.userOwned()
      : this.userOwned() && sameIds(this.storedIds() ?? [], desired)
    const enabledLanded = this.enabled() === (this.userEnabled() ?? true)
    const landed = accepted && ceilingLanded && enabledLanded
    this.failed = !landed
    if (landed) this.clearDraft()
    this.publish()
  }

  private invalid(): boolean {
    return parseCeilingPresets(this.text()) === undefined
  }

  private projection(): SubagentDelegationCeilingCardState {
    const snapshot = this.scope.getSnapshot()
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      dirty: this.dirty(),
      invalid: this.invalid(),
      saving: this.saving,
      failed: this.failed,
      delegationEnabled: this.enabled(),
      text: this.text(),
      overridden: this.userOwned(),
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }
}
