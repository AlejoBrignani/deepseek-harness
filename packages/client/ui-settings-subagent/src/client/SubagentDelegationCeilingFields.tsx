/** User control for the deployment's delegation destinations inside the Subagent settings card. */

import { SettingsValueField, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  SubagentDelegationCeilingCardFace, SubagentDelegationCeilingCardState,
} from './subagent-delegation-ceiling-card-controller.ts'
import css from './SubagentDelegationCeilingFields.module.css'

/** Plain ceiling state and callbacks supplied by the owning Subagent card. */
export type SubagentDelegationCeilingFieldsProps = PropsLocale<'settings.subagent'>
  & Pick<SubagentDelegationCeilingCardFace, 'toggleDelegation' | 'editPresets' | 'resetCeiling'>
  & { state: SubagentDelegationCeilingCardState }

/**
 * Render the deployment ceiling: its switch, the preset ids, and what each state offers.
 * @param props - Locale copy, the staged ceiling, and its edit callbacks.
 * @returns The ceiling controls and the rules that apply to a saved change.
 */
export function SubagentDelegationCeilingFields(props: SubagentDelegationCeilingFieldsProps) {
  const { t, state } = props
  return (
    <div className={css.ceiling}>
      <div className={css.toggleRow}>
        <span className={css.toggleLabel}>{t('subagentDelegationCeilingEnabled')}</span>
        <Switch
          checked={state.delegationEnabled}
          label={t('subagentDelegationCeilingEnabled')}
          disabled={!state.writable || state.saving}
          onChange={props.toggleDelegation}
        />
      </div>
      <p className={css.hint}>{t('subagentDelegationCeilingRestart')}</p>
      {state.delegationEnabled
        ? (
          <>
            <SettingsValueField id="plugin-config-subagent-delegation-ceiling"
              label={t('subagentDelegationCeilingAllowed')} hint={t('subagentDelegationCeilingHint')}
              overriddenLabel={t('overridden')} resetLabel={t('reset')}
              invalidLabel={t('subagentDelegationCeilingInvalid')} text={state.text}
              overridden={state.overridden} invalid={state.invalid}
              disabled={!state.writable || state.saving}
              onEdit={props.editPresets} onReset={props.resetCeiling} />
            {state.text.trim() === ''
              ? <p className={css.hint}>{t('subagentDelegationCeilingUnrestricted')}</p>
              : null}
          </>
        )
        : <p className={css.notice}>{t('subagentDelegationCeilingWithdrawn')}</p>}
    </div>
  )
}
