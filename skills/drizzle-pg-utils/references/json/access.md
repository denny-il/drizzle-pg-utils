# JSON Access Helpers

Use `json(source).profile.name.$value` for JSONB and `json(source).profile.name.$text` for text. See [ref.md](ref.md) for writes.

## Imports

```typescript
import { json } from '@denny-il/drizzle-pg-utils'
```

## Select and Filter

```typescript
import { eq } from 'drizzle-orm'

const profile = json(users.profile)

const rows = await db
  .select({
    id: users.id,
    name: profile.user.name.$text,
    theme: profile.user.preferences.theme.$value,
    firstTag: profile.user.preferences.tags[0].$value,
  })
  .from(users)
  .where(eq(profile.user.preferences.theme.$text, 'dark'))
```

## Path Terminals

- `.$value` returns a typed JSONB SQL expression using `jsonb_extract_path(...)`.
- `.$text` returns a typed text SQL expression using `jsonb_extract_path_text(...)`.

Use `.$text` for equality with a plain string. For JSONB equality, use `eq(path.$value, json.build('dark'))`.

Missing properties and SQL `NULL` sources return SQL `NULL`. For an explicit JSON `null`, `.$value` preserves JSONB null while `.$text` returns SQL `NULL`. Both decode to JavaScript `null`.

## Index Note

Path predicates operate on extracted expressions. If you filter on an extracted value and need an index, create an expression index matching the emitted expression.

```typescript
const email = json(users.profile).user.email.$text

await db
  .select({ id: users.id })
  .from(users)
  .where(eq(email, 'ada@example.com'))
```

Do not compare extracted subdocuments for full-column JSONB containment. For GIN / `jsonb_path_ops` indexes on the source column, use `.$contains(...)`; see [contains.md](contains.md).
