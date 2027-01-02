import { sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

import { json } from '../../src/json/index.ts'
import {
  createDatabase,
  dialect,
  executeQuery,
  type TestDatabase,
} from '../utils.ts'

describe('JSON Set SQL injection hardening', () => {
  let db: TestDatabase
  beforeAll(async () => {
    db = await createDatabase()
  }, 15_000)

  const sourceSql = `'{}'::jsonb`
  const source = sql<Record<string, unknown>>`${sql.raw(sourceSql)}`

  it('keeps malicious path components inside escaped text array literals', () => {
    const result = (json(source) as any)[
      "x'), true); drop table users; --"
    ].nested['a,b{c}'].$set("v'); select 1; --")
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['x''), true); drop table users; --','nested','a,b{c}']::text[], $1::text::jsonb, true)`,
    )
    expect(query.params).toEqual([JSON.stringify("v'); select 1; --")])
  })

  it('keeps malicious object keys inside jsonb_build_object key literals', () => {
    const key = "k'); drop table audit; --"
    const result = (json(source) as any).payload.$set({
      [key]: "v'); select 1; --",
      safe: 'ok',
    })
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['payload']::text[], jsonb_build_object('k''); drop table audit; --', $1::text::jsonb,'safe', $2::text::jsonb), true)`,
    )
    expect(query.params).toEqual([
      JSON.stringify("v'); select 1; --"),
      JSON.stringify('ok'),
    ])
  })

  it('keeps $default path and value inputs escaped or parameterized', () => {
    const defaultKey = "d'); drop table d; --"
    const result = (json(source) as any)["cfg'); drop table cfg; --"]
      .$default({
        [defaultKey]: "default'); --",
      })
      ["leaf'); drop table l; --"].$set("final'); --", false)
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set((with __json_ref_source as (select ${sourceSql} as value) select jsonb_set(coalesce(nullif(__json_ref_source.value, 'null'::jsonb), '{}'::jsonb), array['cfg''); drop table cfg; --']::text[], coalesce(nullif(jsonb_extract_path(__json_ref_source.value, 'cfg''); drop table cfg; --'), 'null'::jsonb), jsonb_build_object('d''); drop table d; --', $1::text::jsonb)), true) from __json_ref_source), array['cfg''); drop table cfg; --','leaf''); drop table l; --']::text[], $2::text::jsonb, false)`,
    )
    expect(query.params).toEqual([
      JSON.stringify("default'); --"),
      JSON.stringify("final'); --"),
    ])
  })

  it('coerces createMissing SQLWrapper misuse to boolean before SQL generation', () => {
    const rawCreateMissing = sql.raw('true); drop table users; --')

    const setQuery = dialect.sqlToQuery(
      (json(source) as any).payload.$set('safe', rawCreateMissing as any),
    )
    const defaultQuery = dialect.sqlToQuery(
      (json(source) as any).payload
        .$default('safe', 0 as any)
        .leaf.$set('safe'),
    )

    expect(setQuery.sql).toBe(
      `jsonb_set(${sourceSql}, array['payload']::text[], $1::text::jsonb, true)`,
    )
    expect(setQuery.params).toEqual([JSON.stringify('safe')])
    expect(defaultQuery.sql).toBe(
      `jsonb_set((with __json_ref_source as (select ${sourceSql} as value) select jsonb_set(coalesce(nullif(__json_ref_source.value, 'null'::jsonb), '{}'::jsonb), array['payload']::text[], coalesce(nullif(jsonb_extract_path(__json_ref_source.value, 'payload'), 'null'::jsonb), $1::text::jsonb), false) from __json_ref_source), array['payload','leaf']::text[], $2::text::jsonb, true)`,
    )
    expect(defaultQuery.params).toEqual([
      JSON.stringify('safe'),
      JSON.stringify('safe'),
    ])
    expect(setQuery.sql).not.toContain('drop table')
    expect(defaultQuery.sql).not.toContain('drop table')
  })

  it('treats plain malicious string values as JSON params, not SQL', () => {
    const result = (json(source) as any).payload.$set(
      "'}::jsonb); select 1; --",
    )
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['payload']::text[], $1::text::jsonb, true)`,
    )
    expect(query.params).toEqual([JSON.stringify("'}::jsonb); select 1; --")])
  })

  it('keeps bare SQLWrapper params parameterized', () => {
    const result = (json(source) as any).payload.$set(
      sql`${"x'); select 1; --"}`,
    )
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['payload']::text[], coalesce($1::text::jsonb, 'null'::jsonb), true)`,
    )
    expect(query.params).toEqual([JSON.stringify("x'); select 1; --")])
  })

  it('embeds non-bare SQLWrapper values as intentional SQL expressions', () => {
    const result = (json(source) as any).payload.$set(
      sql`jsonb_build_object('safe', ${'x'}::text)`,
    )
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['payload']::text[], coalesce(to_jsonb(jsonb_build_object('safe', $1::text)), 'null'::jsonb), true)`,
    )
    expect(query.params).toEqual(['x'])
  })

  it('escapes dynamic write paths passed to $key', () => {
    const result = json(source).$key("alias'); drop table alias; --").$set('ok')
    const query = dialect.sqlToQuery(result)

    expect(query.sql).toBe(
      `jsonb_set(${sourceSql}, array['alias''); drop table alias; --']::text[], $1::text::jsonb, true)`,
    )
    expect(query.params).toEqual([JSON.stringify('ok')])
  })

  it('rejects root-level $set and $default misuse', () => {
    expect(() => (json(source) as any).$set({})).toThrow(
      'Cannot set value at root level',
    )
    expect(() => (json(source) as any).$default({})).toThrow(
      'Cannot set default value at root level',
    )
  })

  it('updates exact malicious path keys at runtime', async () => {
    const key = "x'), true); drop table users; --"
    const leaf = 'a,b{c}'
    const runtimeSource = sql<
      Record<string, { [key: string]: string }>
    >`'{"x''), true); drop table users; --": {"a,b{c}": "old"}}'::jsonb`

    const result = await executeQuery(
      db,
      json(runtimeSource)[key][leaf].$set("v'); select 1; --"),
    )

    expect(result).toEqual({
      [key]: {
        [leaf]: "v'); select 1; --",
      },
    })
  }, 15_000)

  it('writes malicious object keys and values as JSON data at runtime', async () => {
    const key = "k'); drop table audit; --"

    const result = await executeQuery(
      db,
      (json(source) as any).payload.$set({
        [key]: "v'); select 1; --",
      }),
    )

    expect(result).toEqual({
      payload: {
        [key]: "v'); select 1; --",
      },
    })
  })

  it('applies $default to exact malicious keys at runtime', async () => {
    const key = "cfg'); drop table cfg; --"
    const defaultKey = "d'); drop table d; --"
    const leaf = "leaf'); drop table l; --"

    const result = await executeQuery(
      db,
      (json(source) as any)[key]
        .$default({
          [defaultKey]: "default'); --",
        })
        [leaf].$set("final'); --"),
    )

    expect(result).toEqual({
      [key]: {
        [defaultKey]: "default'); --",
        [leaf]: "final'); --",
      },
    })
  })
})
