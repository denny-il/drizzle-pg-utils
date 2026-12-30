# JSON Utilities

Use typed JSONB expressions in Drizzle without runtime schemas.

The JSON helpers work with both JSONB columns and ad hoc SQL expressions typed as `SQL<T>`. The only runtime requirement is support for `Proxy`.

The helpers emit JSONB functions and operators only. Plain `json` columns are not supported; cast them first, for example `json(sql<Profile>\`${users.profile}::jsonb\`)`.

## Highlights

### Typed ref access

```typescript
const profile = json(users.profile)

const rows = await db
  .select({
    theme: profile.user.preferences.theme.$value,
    themeText: profile.user.preferences.theme.$text,
    firstTag: profile.user.preferences.tags['0'].$value,
  })
  .from(users)
```

### Atomic multi-step updates

```typescript
await db.update(users).set({
  profile: json(users.profile).$pipe(
    (s) => s.user.preferences.$default({ theme: 'light' }),
    (s) => s.user.preferences.theme.$set('dark'),
    (s) => s.user.preferences.tags.$default([])[0]!.$set('intro'),
  ),
})
```

### Build and merge JSONB in SQL

```typescript
await db.update(users).set({
  profile: json.merge(
    users.profile,
    json.build({
      source: 'api',
      tags: ['typescript', 'drizzle'],
    }),
  ),
})
```

## Choose an Import Style

| Import style             | Use it when                                                        | Example                                                                |
| ------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Root namespace           | You want one `json.*` namespace alongside the rest of the package. | `import { json } from '@denny-il/drizzle-pg-utils'`                    |
| JSON subpath             | You only want JSON helpers.                                        | `import { pipe, merge, build } from '@denny-il/drizzle-pg-utils/json'` |
| Direct operation subpath | You want a single helper or smaller imports.                       | `import { jsonMerge } from '@denny-il/drizzle-pg-utils/json/merge'`    |

There is no default export from `@denny-il/drizzle-pg-utils/json`.

## Quick Start

Install the package:

```bash
npm install @denny-il/drizzle-pg-utils drizzle-orm@1.0.0-rc.6
```

This example uses the root namespace import for consistency.

```typescript
import { json } from '@denny-il/drizzle-pg-utils'
import { eq } from 'drizzle-orm'
import { jsonb, pgTable, serial, text } from 'drizzle-orm/pg-core'

type Profile = {
  user: {
    name: string
    preferences?: { theme: 'light' | 'dark'; tags?: string[] }
  }
  metadata?: { lastLogin?: string; importedAt?: string; source?: string }
}

const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull(),
  profile: jsonb('profile').$type<Profile>().notNull(),
})

const profile = json(users.profile)

const darkUsers = await db
  .select({
    id: users.id,
    theme: profile.user.preferences.theme.$value,
  })
  .from(users)
  .where(eq(profile.user.preferences.theme.$text, 'dark'))

await db
  .update(users)
  .set({
    profile: json(users.profile).$pipe(
      (s) => s.user.preferences.$default({ theme: 'light' }),
      (s) => s.user.preferences.theme.$set('dark'),
      (s) => s.user.preferences.tags.$default([])[0]!.$set('intro'),
      (s) => s.metadata.$default({}).lastLogin.$set('2026-03-15T09:30:00Z'),
    ),
  })
  .where(eq(users.id, darkUsers[0]!.id))
```

## Query Examples

The helpers are meant to live inside normal Drizzle queries, not as separate object transforms.

### Select and filter by nested JSONB value

```typescript
import { eq } from 'drizzle-orm'

const profile = json(users.profile)

const darkUsers = await db
  .select({
    id: users.id,
    name: profile.user.name.$text,
    theme: profile.user.preferences.theme.$value,
  })
  .from(users)
  .where(eq(profile.user.preferences.theme.$text, 'dark'))
```

Use `.$text` to compare a JSON string with a plain string. For JSONB equality, encode the right side too, as in `eq(profile.user.preferences.theme.$value, json.build('dark'))`.

### Update nested JSONB values atomically

```typescript
await db
  .update(users)
  .set({
    profile: json(users.profile).$pipe(
      (s) => s.user.preferences.$default({ theme: 'light' }),
      (s) => s.user.name.$set('Jane'),
      (s) => s.user.preferences.theme.$set('dark'),
      (s) => s.user.preferences.tags.$default([])[0]!.$set('intro'),
    ),
  })
  .where(eq(users.id, darkUsers[0]!.id))
```

Each `$pipe(...)` step sees the JSONB expression produced by the previous step. `json.pipe(source, ...steps)` is the namespace form of the same API.

### Use SQL values inside JSON updates

```typescript
import { eq, sql } from 'drizzle-orm'

await db
  .update(users)
  .set({
    profile: json(users.profile)
      .metadata.$default({})
      .lastLogin.$set(sql`now()::text`),
  })
  .where(eq(users.id, darkUsers[0]!.id))
```

### Build and merge JSONB in an update

```typescript
import { eq, sql } from 'drizzle-orm'

await db
  .update(users)
  .set({
    profile: json.merge(
      users.profile,
      json.build({
        metadata: {
          importedAt: sql`now()::text`,
          source: 'api',
        },
      }),
    ),
  })
  .where(eq(users.id, darkUsers[0]!.id))
```

For `.$merge(...)`, pass a JavaScript object directly or supply a SQL expression that returns JSONB. Use `json.build(...)` to convert a SQL scalar. If you already have serialized JSON, cast it through text to avoid double encoding with postgres-js.

```typescript
profile.$merge({ metadata: { source: 'api' } })
json(sql<string[]>`'[]'::jsonb`).$merge(json.build(sql<string>`lower('INTRO')`))
profile.$merge(sql`${serializedDocument}::text::jsonb`)
```

Root merges use PostgreSQL’s shallow `||` semantics. Merging an object into a SQL `NULL` document yields `[null, overlay]`. For an object result, supply a valid fallback before merging.

```typescript
const fallback: Profile = { user: { name: 'New User' } }
const initialized = json.coalesce(users.profile, fallback)
const updated = json(initialized).$merge({ metadata: { source: 'api' } })
```

A nested `.$merge(...)` starts missing or null targets as `{}` and keeps the declared document type. Keep nested changes compatible with the schema.

### Updating TypeScript callers

- A write through a nullable column can return `SQL<T | null>`. Handle the null result or initialize the column with `json.coalesce(...)`.
- A containment predicate with a nullable SQL operand can return `SQL<boolean | null>`. A missing path in a non-null document still returns `false`.
- Each `.$pipe(...)` step must produce the original document shape. If a root merge changes that shape, perform it after the pipe. Use `json.merge(...)` to infer added keys and `sql<T>` to declare the shape of a computed JSONB operand.
- `json.build(...)` and root `.$merge(...)` infer `SQL<unknown>` for an input typed as `any`, such as the result of `JSON.parse(...)`. Validate the parsed value and give it a concrete type before using it in a pipe. An untyped SQL expression passed directly to a root `.$merge(...)` also produces `SQL<unknown>`.
- If a helper accepts a generic `V extends SQLJSONRef<SQL<Doc>>`, pass `patch.getSQL()` to `.$merge(...)`. A parameter declared directly as `SQLJSONRef<SQL<Doc>>` can be passed as `.$merge(patch)`.

### Update JSON arrays

```typescript
const tags = json(users.profile).user.preferences.tags.$value

await db
  .update(users)
  .set({
    profile: json(users.profile).user.preferences.tags.$set(
      json.arrayPush(tags, 'drizzle'),
    ),
  })
  .where(eq(users.id, darkUsers[0]!.id))
```

## Migrating JSON helpers

Version 0.10 removes four JSON helpers deprecated in 0.9. Import `json` from `@denny-il/drizzle-pg-utils` or `@denny-il/drizzle-pg-utils/json`. Keep the path and choose the operation at the end.

| In 0.9                                                  | In 0.10                                             |
| ------------------------------------------------------- | --------------------------------------------------- |
| `json.access(source).profile.name.$value`               | `json(source).profile.name.$value`                  |
| `json.access(source).profile.name.$text`                | `json(source).profile.name.$text`                   |
| `json.set(source).profile.name.$set(value)`             | `json(source).profile.name.$set(value)`             |
| `json.set(source).prefs.$default({}).theme.$set(value)` | `json(source).prefs.$default({}).theme.$set(value)` |
| `json.setPipe(source, ...steps)`                        | `json(source).$pipe(...steps)`                      |
| `json.contains(source, value)`                          | `json(source).$contains(value)`                     |
| `json.contains(source).profile.$contains({ name })`     | `json(source).profile.$contains({ name })`          |

`.$value` reads the selected JSONB value. `.$text` reads it as text. `.$set(value)` returns the whole updated document for use in `db.update(...).set(...)`. For JSON keys that match ref methods, use `.$key(name)`, as in `json(source).$key('$set').$value`.

The named exports `access`, `set`, `setPipe` and `contains` from `/json` and the subpaths `/json/access`, `/json/set` and `/json/contains` are gone. Replace direct imports of `jsonAccess`, `jsonSet` and `jsonContains` with `json`. For `jsonSetPipe`, use `json.pipe(source, ...steps)` or import `pipe` from `/json`.

If you used types from the removed subpaths, import `SQLJSONRef` and `SQLJSONRefPipeFn` from `/json`. Use `SQLJSONRef<typeof source>` for a root ref and `SQLJSONRefPipeFn<typeof source>` for a pipe step. Let TypeScript infer nested path types.

## Helper Map

| Helper                                                | What it does                                       | Notes                                                        |
| ----------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| `json(source)`                                        | Callable typed ref API                             | Primary API for path access, updates, containment, and pipes |
| `pipe(source, ...ops)` / `json(source).$pipe(...ops)` | Chain multiple JSON updates                        | Each step sees the previous result                           |
| `build(value)`                                        | Convert JS values and SQL snippets into JSONB SQL  | Handles nested arrays, objects, and SQL expressions          |
| `coalesce(source, fallback)`                          | Replace SQL `NULL` and JSON `null` with a fallback | Useful before updates                                        |
| `merge(left, right)`                                  | Apply PostgreSQL JSONB `\|\|` semantics            | SQL `NULL` is normalized to JSON `null` first                |
| `arrayPush(target, ...values)`                        | Append values to a JSON array                      | Nullish arrays become `[]`; `undefined` becomes JSON `null`  |
| `arraySet(target, index, value)`                      | Replace an element at an index                     | Nullish arrays become `[]`; out-of-bounds indexes are no-ops |
| `arrayDelete(target, index)`                          | Remove an element at an index                      | Nullish arrays become `[]`; out-of-bounds indexes are no-ops |

## Important Behavior

### Callable refs are the primary API

`json(source)` returns a typed ref. Use normal property access for JSON keys, `.$value` for JSONB extraction, and `.$text` for text extraction.

```typescript
const profile = json(users.profile)

profile.user.name.$value
profile.user.name.$text
profile.user.preferences.tags[0].$value
```

Refs also build updates and predicates:

```typescript
await db.update(users).set({
  profile: profile.$pipe(
    (p) => p.metadata.$default({ importedAt: 'fallback' }),
    (p) => p.user.name.$set('Ada'),
    (p) => p.user.preferences.tags.$push('drizzle'),
    (p) => p.metadata.$merge({ source: 'api' }),
  ),
})

profile.metadata.$coalesce({ importedAt: 'unknown' })
profile.user.preferences.$contains({ theme: 'dark' })
profile.user.preferences.tags[0].$delete()
```

Use `.$key(name)` for JSON keys that collide with helper names, including `$value`, `$set`, and `$contains`.

```typescript
json(users.profile).config.$key('$value').$text
```

### Containment keeps queries index-friendly

Use `.$contains(...)` for JSONB `@>` predicates that should use a full-column GIN or `jsonb_path_ops` index.

```typescript
await db
  .select({ id: users.id })
  .from(users)
  .where(json(users.profile).user.preferences.$contains({ theme: 'dark' }))
```

It emits a root containment predicate:

```sql
profile @> '{"user":{"preferences":{"theme":"dark"}}}'::jsonb
```

Call it on the root ref when you already have the full containment shape:

```typescript
json(users.profile).$contains({
  user: { preferences: { theme: 'dark' } },
})
```

Do not use `json(users.profile).user.preferences.$value @> ...` when you expect a full-column JSONB index to be used. That filters on `jsonb_extract_path(...)`, so it needs an expression index on the extracted path instead.

### Access is typed, but schema-free

You do not provide runtime schemas. The path is built through a `Proxy`, and TypeScript keeps the path typed from the column or `SQL<T>` source.

```typescript
const accessor = json(users.profile)

accessor.user.name.$value
accessor.user.name.$text
accessor.user.preferences.tags['0'].$value
```

- `.$value` returns a JSONB expression.
- `.$text` returns a text expression.

### `$default(...)` is for missing intermediate branches

`jsonb_set(..., create_missing := true)` only creates the last missing segment. If an earlier branch is missing, PostgreSQL leaves the target unchanged.

Use `.$default(...)` on optional or nullable branches before deeper updates.

```typescript
const safeUpdate = json(users.profile)
  .user.preferences.$default({ theme: 'light', tags: [] })
  .theme.$set('dark')
```

Without `.$default(...)`, the update can silently do nothing when the intermediate object is missing.

`.$default(...)` is also the explicit way to initialize a SQL `NULL` root before writing nested fields. Without it, SQL `NULL` stays SQL `NULL`.

```typescript
await db.update(users).set({
  profile: json(users.profile).$pipe(
    (s) => s.user.$default({ name: 'New User' }),
    (s) => s.user.name.$set('Ada'),
  ),
})
```

Do not rely on `.$pipe(...)` to turn a SQL `NULL` root into `{}` automatically. Add the default at the branch you want to create.

### Array helpers have distinct write semantics

Use `arrayPush(...)` when you want append behavior.

```typescript
const tags = json(users.profile).user.preferences.tags.$value

await db.update(users).set({
  profile: json(users.profile).user.preferences.tags.$set(
    json.arrayPush(tags, 'drizzle', 'postgres'),
  ),
})
```

Use `arraySet(...)` when you want to replace an existing element.

```typescript
await db.update(users).set({
  profile: json(users.profile).user.preferences.tags.$set(
    json.arraySet(tags, 0, 'intro'),
  ),
})
```

- `arrayPush(...)` appends every value in order.
- `arraySet(...)` uses PostgreSQL `jsonb_set(..., false)`, so out-of-bounds indexes are no-ops.
- `arrayDelete(...)` removes an existing element; out-of-bounds indexes are no-ops.
- All array helpers treat SQL `NULL` and JSON `null` targets as `[]`.
- `arrayPush(...)` and `arraySet(...)` convert JavaScript `undefined` to JSON `null`.
- Use signed 32-bit indexes. The helpers reject non-integers and unsafe JavaScript integers. PostgreSQL rejects indexes outside its `integer` range.
- With the default `createMissing = true`, `tags[index].$set(value)` appends for an out-of-bounds positive index and prepends for an out-of-bounds negative index. PostgreSQL does not pad the array.

### Null handling is deliberate

The helpers do not all treat nullish values the same way.

- Missing paths and SQL `NULL` sources return SQL `NULL` from both terminals.
- For an explicit JSON `null`, `.$value` preserves the JSONB value and `.$text` returns SQL `NULL`. Both decode to JavaScript `null`. To distinguish an explicit null from a missing path in SQL, use `isNull(path.$value)` to check for a missing path.
- `coalesce(...)` treats both SQL `NULL` and JSON `null` as empty and returns the fallback.
- `arrayPush(...)`, `arraySet(...)`, and `arrayDelete(...)` treat nullish array targets as `[]`.
- `merge(...)` normalizes SQL `NULL` to JSON `null` before applying PostgreSQL `||` semantics.
- `.$set(...)`, `.$default(...)`, and `arraySet(...)` write JSON `null` at the path when a SQL value evaluates to SQL `NULL`, instead of letting `jsonb_set` turn the whole document into SQL `NULL`.

That behavior is useful, but it also means `merge(...)` is not a plain wrapper around `left || right` when SQL `NULL` is involved.

### Build once, reuse everywhere

`build(...)` accepts plain JS values, nested objects, arrays, and SQL expressions, then turns them into JSONB SQL.

```typescript
await db.update(users).set({
  profile: json.merge(
    users.profile,
    json.build({
      audit: {
        at: sql`now()::text`,
        actorId: users.id,
        action: 'profile-updated',
      },
    }),
  ),
})
```

That makes it a good companion for `json(source)`, `pipe(...)`, and `merge(...)`.

SQL expressions are a trust boundary. Plain JavaScript values are always bound as query parameters, so user input should normally be passed as plain values:

```typescript
json.build({
  label: userInput,
})
```

Use Drizzle’s `sql` template for computations in PostgreSQL. The helpers convert computed expressions with `to_jsonb(...)`. A bare bound parameter retains its JavaScript type, so the string `'42'` stays a string.

```typescript
json.build({
  metadata: {
    importedAt: sql`now()::text`,
    rowId: users.id,
  },
})
```

This produces JSON with values computed by PostgreSQL, while any interpolated values inside the SQL snippet still use Drizzle parameters. `sql.raw(...)` remains caller-controlled SQL and should not contain untrusted input.

## Common Patterns

### Select nested data

```typescript
const profile = json(users.profile)

const rows = await db
  .select({
    name: profile.user.name.$text,
    theme: profile.user.preferences.theme.$value,
  })
  .from(users)
```

### Update one path

```typescript
await db
  .update(users)
  .set({
    profile: json(users.profile).user.preferences.theme.$set('dark'),
  })
  .where(eq(users.id, userId))
```

### Update several paths in one expression

```typescript
await db.update(users).set({
  profile: json(users.profile).$pipe(
    (s) => s.user.name.$set('Den'),
    (s) => s.user.preferences.$default({ theme: 'light' }),
    (s) => s.user.preferences.tags.$default([])[0]!.$set('postgres'),
  ),
})
```

### Merge overlay data

```typescript
await db.update(users).set({
  profile: json.merge(
    users.profile,
    json.build({
      metadata: { importedAt: '2026-03-15T09:30:00Z' },
    }),
  ),
})
```

### Work with arrays

```typescript
const tags = json(users.profile).user.preferences.tags.$value

await db.update(users).set({
  profile: json(users.profile).user.preferences.tags.$set(
    json.arrayPush(tags, 'drizzle'),
  ),
})
```

## Minimal Reference

### Namespace methods

- `json(source)`
- `json.arrayDelete(source, index)`
- `json.arrayPush(source, ...values)`
- `json.arraySet(source, index, value)`
- `json.build(value)`
- `json.coalesce(source, fallback)`
- `json.merge(left, right)`
- `json.pipe(source, ...operations)`

### Direct operation exports

- `json` from `@denny-il/drizzle-pg-utils/json`
- `arrayDelete`, `arrayPush`, `arraySet` from `@denny-il/drizzle-pg-utils/json`
- `build` from `@denny-il/drizzle-pg-utils/json`
- `coalesce` from `@denny-il/drizzle-pg-utils/json`
- `merge` from `@denny-il/drizzle-pg-utils/json`
- `pipe` from `@denny-il/drizzle-pg-utils/json`

### Per-operation subpaths

- `@denny-il/drizzle-pg-utils/json/array`
- `@denny-il/drizzle-pg-utils/json/build`
- `@denny-il/drizzle-pg-utils/json/coalesce`
- `@denny-il/drizzle-pg-utils/json/merge`
- `@denny-il/drizzle-pg-utils/json/ref` (`jsonRef` and `jsonRefPipe`)
