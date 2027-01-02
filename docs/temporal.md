# Temporal Utilities

Use PostgreSQL date and time columns with Temporal types instead of raw strings.

## Highlights

### Native PostgreSQL types

```typescript
const events = pgTable('events', {
  scheduledAt: timestamp.column('scheduled_at'),
  createdAt: timestampz.column('created_at'),
  eventDate: plainDate.column('event_date'),
  duration: interval.column('duration'),
})
```

### Text-backed partial dates with optional checks

```typescript
const reports = pgTable(
  'reports',
  {
    reportMonth: yearMonth.column('report_month'),
    holidayDate: monthDay.column('holiday_date'),
  },
  (table) => [
    ...yearMonth.constraints(table.reportMonth),
    ...monthDay.constraints(table.holidayDate),
  ],
)
```

### Explicit binding when you do not want globals

```typescript
import { createTimestampz } from '@denny-il/drizzle-pg-utils/temporal'
import { Temporal } from 'temporal-polyfill'

const timestampz = createTimestampz(Temporal, {
  smallestUnit: 'millisecond',
})
```

## Choose an Entrypoint

There are three ways to import Temporal helpers, depending on your runtime and preferences for global polyfills:

- `@denny-il/drizzle-pg-utils/temporal`
- `@denny-il/drizzle-pg-utils/temporal/global`
- `@denny-il/drizzle-pg-utils/temporal/polyfill`

| Import path                                    | Use it when                                                                                | Exports                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `@denny-il/drizzle-pg-utils/temporal`          | You want to bind helpers yourself.                                                         | `create*` factories, shared types            |
| `@denny-il/drizzle-pg-utils/temporal/global`   | Your runtime already has `globalThis.Temporal`, or you install a global polyfill yourself. | Prebound helpers using `globalThis.Temporal` |
| `@denny-il/drizzle-pg-utils/temporal/polyfill` | You want helpers already bound to `temporal-polyfill` without touching globals.            | Prebound helpers using `temporal-polyfill`   |

All three expose the same helper shapes once bound: `.column(...)` for every type, plus `.constraints(...)` for `yearMonth` and `monthDay`.

## Quick Start

Install the package:

```bash
npm install @denny-il/drizzle-pg-utils drizzle-orm@1.0.0-rc.6
```

If your runtime does not provide `Temporal`, add a polyfill too:

```bash
npm install temporal-polyfill
```

This example uses the global entrypoint. If you prefer `/temporal/polyfill` or the factory entrypoint, only the imports change.

```typescript
import 'temporal-polyfill/global'
import {
  interval,
  plainDate,
  time,
  timestamp,
  timestampz,
} from '@denny-il/drizzle-pg-utils/temporal/global'
import { eq, gte } from 'drizzle-orm'
import { pgTable, serial, text } from 'drizzle-orm/pg-core'

const events = pgTable('events', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  scheduledAt: timestamp.column('scheduled_at'),
  createdAt: timestampz.column('created_at'),
  eventDate: plainDate.column('event_date'),
  startTime: time.column('start_time'),
  duration: interval.column('duration'),
})

await db.insert(events).values({
  name: 'Planning session',
  scheduledAt: Temporal.PlainDateTime.from('2026-03-15T09:30:00'),
  createdAt: Temporal.Instant.from('2026-03-15T08:30:00Z'),
  eventDate: Temporal.PlainDate.from('2026-03-15'),
  startTime: Temporal.PlainTime.from('09:30:00'),
  duration: Temporal.Duration.from('PT45M'),
})

const upcoming = await db
  .select()
  .from(events)
  .where(gte(events.eventDate, Temporal.PlainDate.from('2026-03-01')))

const firstEvent = await db
  .select()
  .from(events)
  .where(eq(events.id, upcoming[0]!.id))
```

If you use `interval`, PostgreSQL must use ISO 8601 interval output:

```sql
SET intervalstyle = 'iso_8601';
```

With a connection pool, set it per connection instead; see [Set `intervalstyle` per connection](#set-intervalstyle-per-connection).

## PostgreSQL Type Map

| Helper       | Temporal value            | PostgreSQL type                         | Notes                                 |
| ------------ | ------------------------- | --------------------------------------- | ------------------------------------- |
| `timestamp`  | `Temporal.PlainDateTime`  | `timestamp[(precision)]`                | No timezone                           |
| `timestampz` | `Temporal.Instant`        | `timestamp[(precision)] with time zone` | Stores an absolute instant            |
| `plainDate`  | `Temporal.PlainDate`      | `date`                                  | Date only                             |
| `time`       | `Temporal.PlainTime`      | `time[(precision)]`                     | Time only                             |
| `interval`   | `Temporal.Duration`       | `interval[fields][(precision)]`         | Requires `intervalstyle = 'iso_8601'` |
| `yearMonth`  | `Temporal.PlainYearMonth` | `text`                                  | Optional regex constraint             |
| `monthDay`   | `Temporal.PlainMonthDay`  | `text`                                  | Optional regex constraint             |

## Important Behavior

### `timestampz` stores an instant

`timestampz` maps directly to `Temporal.Instant`. If you already have a `Temporal.ZonedDateTime`, convert it with `.toInstant()` before writing.

```typescript
const input = Temporal.ZonedDateTime.from('2026-03-15T09:30:00+00:00[UTC]')

await db.insert(events).values({ createdAt: input.toInstant() })

const [row] = await db.select({ createdAt: events.createdAt }).from(events)

row!.createdAt instanceof Temporal.Instant
// true

row!.createdAt.equals(input.toInstant())
// true
```

If you need a user-facing timezone again, convert on the application side with `.toZonedDateTimeISO(...)`.

### Relational query builder results are decoded

Temporal columns decode to Temporal instances in normal `select(...)` queries and in Drizzle relational query builder results, including nested `one` and `many` relations.

```typescript
const usersWithEvents = await db.query.users.findMany({
  with: {
    events: true,
  },
})

const event = usersWithEvents[0]!.events[0]!

event.eventDate instanceof Temporal.PlainDate
event.eventTimestamp instanceof Temporal.PlainDateTime
event.eventTimestampz instanceof Temporal.Instant
```

### `interval` depends on PostgreSQL output format

`interval` columns decode with `Temporal.Duration.from(...)`, so PostgreSQL must emit ISO 8601 intervals. Negative durations round-trip; PostgreSQL's per-field signs are converted to Temporal's single leading sign.

PostgreSQL stores months, days, and time as independently signed fields, so it can hold mixed-sign intervals such as `interval '1 day -3 hours'` (often produced by interval arithmetic). `Temporal.Duration` requires one sign for every field, so reading such a value throws. Normalize it in SQL first if needed, for example with `justify_interval(...)`, keeping in mind that this treats a day as 24 hours and a month as 30 days.

```sql
SET intervalstyle = 'iso_8601';
```

`SET` only affects the current connection, so with a pool set it per connection; see [Set `intervalstyle` per connection](#set-intervalstyle-per-connection). You can also set it in PostgreSQL configuration for a permanent default:

```text
intervalstyle = 'iso_8601'
```

### `yearMonth` and `monthDay` are text columns

These two helpers store strings and decode them back into Temporal values.

- `yearMonth.constraints(...)` validates Temporal-compatible `YYYY-MM` and signed expanded-year strings like `+010000-01`.
- `monthDay.constraints(...)` validates Temporal-compatible `MM-DD` strings, including month-specific day bounds like `02-29` and rejecting `02-30`.
- The checks are designed to match `Temporal.PlainYearMonth.from(...)` and `Temporal.PlainMonthDay.from(...)` string parsing for ISO values.
- `constraints(...)` returns an array of checks. Spread it into the array form of the table's extra config, `(table) => [...]`. Spreading two of them into an object, `(table) => ({ ...a, ...b })`, keeps only the last one, because both arrays use the same index keys.

## Driver Notes

Supported and tested drivers: node-postgres, postgres-js, PGlite, and drizzle's own Postgres driver: `drizzle-orm/postgres` (on Node and Bun), `drizzle-orm/postgres/effect`, and `drizzle-orm/postgres/pglite`.

### Unsupported drivers: bun-sql, effect-postgres, effect-pglite

Since drizzle-orm 1.0.0-rc.6, selected columns are no longer cast to text, and these three drivers decode date and time values themselves: Bun SQL and @effect/sql-pg read `timestamp` and `timestamptz` as millisecond `Date`s, @effect/sql-pg reads `interval` as an object, and @effect/sql-pglite reads `date` and timestamps as `Date`s. drizzle throws `Column type "..." is not supported` for `timestampz` columns on all three and for `timestamp` columns on effect-pglite; other columns silently lose microseconds, BC years, and years past 9999.

Switch to drizzle's own Postgres driver, which returns PostgreSQL's exact text for these types:

| Instead of                                       | Use                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `drizzle-orm/bun-sql`                            | `drizzle-orm/postgres` (runs on Bun)                                                                 |
| `drizzle-orm/effect-postgres` (@effect/sql-pg)   | `drizzle-orm/postgres/effect` (needs `effect` 4.1.3 or later)                                        |
| `drizzle-orm/effect-pglite` (@effect/sql-pglite) | `drizzle-orm/postgres/effect` with the PGlite layer from `drizzle-orm/postgres/client/effect/pglite` |

```typescript
import { PGlite } from '@electric-sql/pglite'
import { DrizzlePostgresClient as PgliteClient } from 'drizzle-orm/postgres/client/effect/pglite'
import * as PostgresDrizzle from 'drizzle-orm/postgres/effect'
import { DrizzlePostgresClient } from 'drizzle-orm/postgres/effect'
import { Effect, Redacted } from 'effect'

const program = Effect.gen(function* () {
  const db = yield* PostgresDrizzle.makeWithDefaults({ relations })
  return yield* db.select().from(events)
})

// server
program.pipe(
  Effect.provide(DrizzlePostgresClient.layer({ url: Redacted.make(url) })),
)

// PGlite: the layer leaves the instance open, so close it yourself
const pglite = await PGlite.create()
program.pipe(Effect.provide(PgliteClient.layer(pglite)))
// later: await pglite.close()
```

Without Effect, PGlite users can use `drizzle-orm/postgres/pglite`.

`sslmode=require` in the URL means something different on drizzle's driver: @effect/sql-pg verifies the server certificate, drizzle's driver only encrypts. Use `sslmode=verify-full` to keep verification.

### Set `intervalstyle` per connection

`SET intervalstyle = 'iso_8601'` only changes the connection it runs on. In a pool, other connections keep the server default, and drivers replace connections on their own: postgres-js reconnects after `idle_timeout`, and node-postgres's `pool.query()` discards its connection when the query fails. Pass it as a startup parameter so every connection gets it:

```typescript
// node-postgres
new Pool({ connectionString, options: '-c intervalstyle=iso_8601' })

// postgres-js
postgres(url, { connection: { intervalstyle: 'iso_8601' } })

// drizzle-orm/postgres (createPool from 'drizzle-orm/postgres/client')
drizzle({ client: createPool({ url, options: '-c intervalstyle=iso_8601' }) })

// drizzle-orm/postgres/effect: `options` in the URL, keeping its other parameters
const withOptions = new URL(url)
withOptions.searchParams.set('options', '-c intervalstyle=iso_8601')
DrizzlePostgresClient.layer({ url: Redacted.make(withOptions.href) })
```

Or make it the default for a database or role:

```sql
ALTER DATABASE app SET intervalstyle = 'iso_8601';
```

PGlite has a single connection, so `SET` is enough there.

### Decode SQL expressions with `.mapWith(...)`

Results of `db.execute(...)` and untyped `sql` selections don't go through the Temporal columns, and drivers return date/time values in them differently: some as strings, others as `Date` objects. To get Temporal values, map the expression with a Temporal column:

```typescript
const [row] = await db
  .select({ now: sql`now()`.mapWith(events.createdAt) })
  .from(events)
  .limit(1)

row!.now instanceof Temporal.Instant
// true
```

### Known driver limitations

- **pg-proxy** isn't tested. What it decodes depends on what your proxy server returns; Temporal columns expect PostgreSQL's text output for date and time types.

## Factories and Serialization Defaults

Use factories when you want explicit binding or shared serialization rules.

```typescript
import {
  createInterval,
  createPlainDate,
  createTime,
  createTimestamp,
  createTimestampz,
} from '@denny-il/drizzle-pg-utils/temporal'
import { Temporal } from 'temporal-polyfill'

const plainDate = createPlainDate(Temporal)
const time = createTime(Temporal, { smallestUnit: 'millisecond' })
const timestamp = createTimestamp(Temporal, { smallestUnit: 'millisecond' })
const timestampz = createTimestampz(Temporal, { smallestUnit: 'millisecond' })
const interval = createInterval(Temporal, { smallestUnit: 'millisecond' })
```

Every `create*` helper returns the same helper shape as the prebound entrypoints.

## Query Examples

### Insert and select Temporal values

```typescript
await db.insert(events).values({
  eventDate: Temporal.PlainDate.from('2023-07-25'),
  startTime: Temporal.PlainTime.from('14:30:45.123'),
  scheduledAt: Temporal.PlainDateTime.from('2023-07-25T14:30:45.123456'),
  createdAt: Temporal.Instant.from('2023-07-25T18:30:45.123Z'),
  duration: Temporal.Duration.from('PT2H30M15S'),
})

const [event] = await db
  .select({
    eventDate: events.eventDate,
    startTime: events.startTime,
    scheduledAt: events.scheduledAt,
    createdAt: events.createdAt,
    duration: events.duration,
  })
  .from(events)
  .limit(1)
```

Selected values decode back to Temporal instances. Year zero, BCE years, and expanded ISO years are converted to and from PostgreSQL year notation.

### Filter with Temporal values

```typescript
import { gte } from 'drizzle-orm'

const upcoming = await db
  .select({ eventDate: events.eventDate })
  .from(events)
  .where(gte(events.eventDate, Temporal.PlainDate.from('2023-06-01')))
```

### Insert SQL expressions into Temporal columns

```typescript
import { sql } from 'drizzle-orm'

await db.insert(events).values({
  eventDate: sql`DATE '2023-07-25'`,
  startTime: sql`TIME '14:30:45.123'`,
  scheduledAt: sql`TIMESTAMP '2023-07-25 14:30:45.123456'`,
  createdAt: sql`TIMESTAMP WITH TIME ZONE '2023-07-25 14:30:45.123-04'`,
  duration: sql`INTERVAL '2 hours 30 minutes 15 seconds'`,
})
```

### Use partial-date constraints in table definitions

```typescript
const reports = pgTable(
  'reports',
  {
    id: serial('id').primaryKey(),
    reportMonth: yearMonth.column('report_month'),
    holidayDate: monthDay.column('holiday_date'),
  },
  (table) => [
    ...yearMonth.constraints(table.reportMonth),
    ...monthDay.constraints(table.holidayDate),
  ],
)
```

## Minimal Reference

### Prebound helpers

- `interval.column(name, config?)`
- `monthDay.column(name)` and `monthDay.constraints(column, name?)`
- `plainDate.column(name)`
- `time.column(name, config?)`
- `timestamp.column(name, config?)`
- `timestampz.column(name, config?)`
- `yearMonth.column(name)` and `yearMonth.constraints(column, name?)`

### Factory exports

- `createInterval(Temporal, options?)`
- `createMonthDay(Temporal, options?)`
- `createPlainDate(Temporal, options?)`
- `createTime(Temporal, options?)`
- `createTimestamp(Temporal, options?)`
- `createTimestampz(Temporal, options?)`
- `createYearMonth(Temporal, options?)`
