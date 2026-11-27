/** The preset offer one delegation tool instance computes from its ceiling and the roster. */

import { describe, expect, it } from 'vitest'
import {
  delegationExclusion,
  delegationOffer,
  effectiveDelegation,
  resolveDelegationCeiling,
  type DelegationAdmission,
} from '../src/delegation-policy.ts'

describe('resolveDelegationCeiling', () => {
  const roster = ['writer', 'reviewer']

  it('offers the whole roster when the deployment configures no ceiling', () => {
    expect(resolveDelegationCeiling(undefined, roster)).toEqual(roster)
  })

  it('offers nothing for an empty ceiling, which is not the same as no ceiling', () => {
    expect(resolveDelegationCeiling([], roster)).toEqual([])
  })

  it('offers exactly the configured list', () => {
    expect(resolveDelegationCeiling(['reviewer', 'absent'], roster)).toEqual(['reviewer', 'absent'])
  })
})

describe('delegationOffer', () => {
  it('keeps the ceiling order and separates the ids the roster refuses', () => {
    expect(delegationOffer(['zeta', 'alpha', 'absent'], ['alpha', 'zeta', 'other']))
      .toEqual({ offered: ['zeta', 'alpha'], unusable: ['absent'] })
  })

  it('offers nothing for an empty ceiling', () => {
    expect(delegationOffer([], ['alpha'])).toEqual({ offered: [], unusable: [] })
  })
})

describe('effectiveDelegation', () => {
  const offer = delegationOffer(['writer', 'reviewer', 'explorer'], ['writer', 'reviewer', 'explorer'])

  it('answers a session that never chose with the whole offer', () => {
    expect(effectiveDelegation(offer, null)).toEqual(['writer', 'reviewer', 'explorer'])
  })

  it('answers a session that chose nothing with nothing', () => {
    expect(effectiveDelegation(offer, [])).toEqual([])
  })

  it('keeps the offer order and drops the ids the selection omits', () => {
    expect(effectiveDelegation(offer, ['explorer', 'absent', 'writer'])).toEqual(['writer', 'explorer'])
  })
})

describe('delegationExclusion', () => {
  const admission: DelegationAdmission = {
    ceiling: ['writer', 'specialist'],
    roster: ['writer', 'reviewer'],
    selection: ['writer'],
  }

  it('admits an id all three planes allow', () => {
    expect(delegationExclusion(admission, 'writer')).toBeUndefined()
  })

  it('names the ceiling for an id it does not configure', () => {
    expect(delegationExclusion(admission, 'reviewer')).toBe('ceiling')
  })

  it('names the roster for a configured id it does not offer', () => {
    expect(delegationExclusion(admission, 'specialist')).toBe('roster')
  })

  it('names the session selection for an offered id the session dropped', () => {
    expect(delegationExclusion({ ...admission, ceiling: undefined, selection: ['reviewer'] }, 'writer'))
      .toBe('selection')
  })

  it('names the roster for an id outside it while the deployment configures no ceiling', () => {
    expect(delegationExclusion({ ...admission, ceiling: undefined }, 'stranger')).toBe('roster')
  })
})
