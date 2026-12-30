# Drizzle PostgreSQL Utils

A TypeScript library providing type-safe utilities for working with PostgreSQL JSONB data and Temporal types in Drizzle ORM applications.

## Quick Start

### Installation

```bash
npm install @denny-il/drizzle-pg-utils drizzle-orm@1.0.0-rc.6
```

CI covers Node.js 22, 24, and 26 with PostgreSQL 15–19, plus Bun with Drizzle’s Postgres driver.

### Supported drivers

| Driver                                                   | Import                        |
| -------------------------------------------------------- | ----------------------------- |
| node-postgres                                            | `drizzle-orm/node-postgres`   |
| postgres-js                                              | `drizzle-orm/postgres-js`     |
| PGlite                                                   | `drizzle-orm/pglite`          |
| drizzle's own Postgres driver (Node, Bun, Deno, Workers) | `drizzle-orm/postgres`        |
| drizzle's own Postgres driver for Effect                 | `drizzle-orm/postgres/effect` |
| drizzle's own Postgres driver over PGlite                | `drizzle-orm/postgres/pglite` |

**bun-sql, effect-postgres and effect-pglite are not supported.** Since drizzle-orm 1.0.0-rc.6, these drivers decode date and time values themselves and lose precision, so Temporal columns can't read them correctly. Switch to drizzle's own Postgres driver: `drizzle-orm/postgres` instead of `drizzle-orm/bun-sql`, `drizzle-orm/postgres/effect` instead of `drizzle-orm/effect-postgres`, and `drizzle-orm/postgres/effect` with drizzle's PGlite layer instead of `drizzle-orm/effect-pglite`. See [Driver Notes](./docs/temporal.md#driver-notes).

### Query Example (Select + Update)

```typescript
import { json } from '@denny-il/drizzle-pg-utils'
import { eq } from 'drizzle-orm'
import { jsonb, pgTable, serial, text } from 'drizzle-orm/pg-core'

type Profile = {
  user: {
    name: string
    preferences?: { theme: 'light' | 'dark'; tags?: string[] }
  }
}

const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull(),
  profile: jsonb('profile').$type<Profile>().notNull(),
})

const profile = json(users.profile)

const [row] = await db
  .select({
    id: users.id,
    theme: profile.user.preferences.theme.$value,
  })
  .from(users)
  .where(eq(users.email, 'ada@example.com'))
  .limit(1)

if (row) {
  await db
    .update(users)
    .set({
      // Initialize each optional branch before writing inside it.
      profile: profile.$pipe(
        (s) => s.user.preferences.$default({ theme: 'light' }),
        (s) => s.user.preferences.theme.$set('dark'),
        (s) => s.user.preferences.tags.$default([])[0]!.$set('intro'),
      ),
    })
    .where(eq(users.id, row.id))
}
```

## Features

### JSON Utilities

- Read typed JSONB values with `json(source).profile.name.$value` or extract text with `json(source).profile.name.$text`.
- Query JSONB containment with typed path traversal and full-column index-friendly SQL.
- Update deep branches atomically with `.$set(...)`, `.$default(...)`, `.$push(...)`, `.$merge(...)`, and `.$pipe(...)`.
- Build, merge, coalesce, and modify arrays with typed SQL helpers.

```typescript
import { json } from '@denny-il/drizzle-pg-utils'
import { eq } from 'drizzle-orm'

// Access nested properties with type safety
const profile = json(users.profile)
const rows = await db
  .select({
    id: users.id,
    theme: profile.user.preferences.theme.$value,
  })
  .from(users)
  .where(eq(profile.user.preferences.theme.$text, 'dark'))

// Query JSONB containment while keeping the predicate rooted at users.profile
const darkUsers = await db
  .select({ id: users.id })
  .from(users)
  .where(profile.user.preferences.$contains({ theme: 'dark' }))

if (rows[0]) {
  await db
    .update(users)
    .set({ profile: profile.user.name.$set('New Name') })
    .where(eq(users.id, rows[0].id))
}
```

Upgrading from 0.9? The [JSON migration guide](./docs/json.md#migrating-json-helpers) shows how to replace the removed helpers and imports.

### Temporal Utilities

- Map PostgreSQL date and time columns directly to Temporal values.
- Use factories from `/temporal` or preconfigured columns from `/temporal/global` and `/temporal/polyfill`.
- Add optional database constraints for `yearMonth` and `monthDay` text columns.

The example uses the global Temporal API. If your runtime lacks it, install `temporal-polyfill` and import `'temporal-polyfill/global'` before importing the columns.

```typescript
import {
  timestamp,
  timestampz,
} from '@denny-il/drizzle-pg-utils/temporal/global'
import { gte } from 'drizzle-orm'
import { pgTable, serial } from 'drizzle-orm/pg-core'

const events = pgTable('events', {
  id: serial('id').primaryKey(),
  scheduledAt: timestamp.column('scheduled_at'),
  createdAt: timestampz.column('created_at'),
})

await db.insert(events).values({
  scheduledAt: Temporal.PlainDateTime.from('2026-03-15T09:30:00'),
  createdAt: Temporal.Instant.from('2026-03-15T08:30:00Z'),
})

const upcoming = await db
  .select({ scheduledAt: events.scheduledAt })
  .from(events)
  .where(
    gte(events.scheduledAt, Temporal.PlainDateTime.from('2026-03-01T00:00:00')),
  )
```

See `docs/temporal.md` for setup choices, runtime behavior, driver notes, and examples.

## Documentation

- **[JSON Utilities](./docs/json.md)** - Complete guide to JSON operations
- **[Temporal Utilities](./docs/temporal.md)** - Working with PostgreSQL date/time types using Temporal API

## Agent Skills

This repository includes an agent skill for library-consumer usage examples and troubleshooting:

- **[drizzle-pg-utils](./skills/drizzle-pg-utils/SKILL.md)** - JSONB and Temporal helper guidance with query-focused examples

## License

MIT License - see [LICENSE.md](LICENSE.md) for details.
