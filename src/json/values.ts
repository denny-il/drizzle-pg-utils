import { type SQL, type SQLWrapper, sql } from 'drizzle-orm'

/**
 * Binds a JS value as a jsonb parameter. The param is cast via text so drivers
 * that infer `$n::jsonb` as a jsonb param (postgres-js) don't JSON-encode the
 * already serialized string a second time.
 */
export function jsonbParam(value: unknown): SQL {
  return sql`${JSON.stringify(value === undefined ? null : value)}::text::jsonb`
}

// PostgreSQL's default limit for a single function call.
export const maxFunctionArgs = 100

export function jsonbArray(elements: SQLWrapper[], separator = sql`,`): SQL {
  // Each element is already JSONB, so a SQL array can carry all of them.
  const args = sql.join(elements, separator)
  return elements.length > maxFunctionArgs
    ? sql`to_jsonb(array[${args}])`
    : sql`jsonb_build_array(${args})`
}

export function jsonbObject(entries: SQL[]): SQL {
  // Each entry contributes a text key and a JSONB value. Keep pairs together
  // and group the concatenation so it composes with other JSONB operators.
  const batchSize = maxFunctionArgs / 2
  const build = (pairs: SQL[]) =>
    sql`jsonb_build_object(${sql.join(pairs, sql`,`)})`
  if (entries.length <= batchSize) return build(entries)
  const batches: SQL[] = []
  for (let i = 0; i < entries.length; i += batchSize)
    batches.push(build(entries.slice(i, i + batchSize)))
  return sql`(${sql.join(batches, sql` || `)})`
}
