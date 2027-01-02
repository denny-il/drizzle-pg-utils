import 'temporal-polyfill/global'
import { pgTable } from 'drizzle-orm/pg-core'
import { expect, it } from 'vitest'

it('decodes every global column with the installed Temporal implementation', async () => {
  const columns = await import('@denny-il/drizzle-pg-utils/temporal/global')
  const table = pgTable('global_dates', {
    date: columns.plainDate.column(),
    time: columns.time.column(),
    timestamp: columns.timestamp.column(),
    instant: columns.timestampz.column(),
    yearMonth: columns.yearMonth.column(),
    monthDay: columns.monthDay.column(),
    interval: columns.interval.column(),
  })

  expect(table.date.mapFromDriverValue('2024-02-29')).toBeInstanceOf(
    Temporal.PlainDate,
  )
  expect(table.time.mapFromDriverValue('03:04:05')).toBeInstanceOf(
    Temporal.PlainTime,
  )
  expect(
    table.timestamp.mapFromDriverValue('2024-02-29 03:04:05'),
  ).toBeInstanceOf(Temporal.PlainDateTime)
  expect(
    table.instant.mapFromDriverValue('2024-02-29 03:04:05+00'),
  ).toBeInstanceOf(Temporal.Instant)
  expect(table.yearMonth.mapFromDriverValue('2024-02')).toBeInstanceOf(
    Temporal.PlainYearMonth,
  )
  expect(table.monthDay.mapFromDriverValue('02-29')).toBeInstanceOf(
    Temporal.PlainMonthDay,
  )
  expect(table.interval.mapFromDriverValue('P-1D')).toBeInstanceOf(
    Temporal.Duration,
  )
})
