import { describe, expect, it } from 'vitest'
import { dateKey, parseDateKey } from './date'

describe('date helpers', () => {
  it('serializes and parses a local calendar date', () => {
    expect(dateKey(new Date(2026, 11, 25))).toBe('2026-12-25')
    expect(dateKey(parseDateKey('2026-12-25'))).toBe('2026-12-25')
  })
})
