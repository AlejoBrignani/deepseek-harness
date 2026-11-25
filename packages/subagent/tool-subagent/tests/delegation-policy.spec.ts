/** The preset offer one delegation tool instance computes from its ceiling and the roster. */

import { describe, expect, it } from 'vitest'
import { delegationOffer, effectiveDelegation } from '../src/delegation-policy.ts'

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
