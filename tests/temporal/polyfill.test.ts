import { pgTable } from 'drizzle-orm/pg-core'
import { expect, it } from 'vitest'

it('binds to the imported polyfill without installing or replacing a global', async () => {
  const before = globalThis.Temporal
  const { timestampz } =
    await import('@denny-il/drizzle-pg-utils/temporal/polyfill')
  const { Temporal } = await import('temporal-polyfill')
  const events = pgTable('polyfill_events', { at: timestampz.column() })
  const instant = events.at.mapFromDriverValue('2026-12-30 03:04:05.123456+00')

  expect(globalThis.Temporal).toBe(before)
  expect(instant).toBeInstanceOf(Temporal.Instant)
  expect(instant.toString()).toBe('2026-12-30T03:04:05.123456Z')
})
