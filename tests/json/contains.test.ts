import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { json, type SQLJSONRef } from '../../src/json/index.ts'
import { jsonBuild } from '../../src/json/operations/build.ts'
import { dialect, table } from '../utils.ts'

describe('JSON Contains', () => {
  type JsonType = {
    kind: 'alpha' | 'beta'
    profile: {
      email: string
      status: 'active' | 'inactive'
    }
    tags: Array<{ name: string; weight: number }>
  }

  const jsonObjectSql = `'{"kind":"alpha","profile":{"email":"user@example.com","status":"active"},"tags":[{"name":"tag1","weight":1}]}'::jsonb`
  const jsonObject = sql<JsonType>`${sql.raw(jsonObjectSql)}`

  it('creates typed proxy containment helpers', () => {
    const contains = json(jsonObject)

    expectTypeOf(contains).toEqualTypeOf<SQLJSONRef<SQL<JsonType>>>()
    expectTypeOf(
      contains.profile.email.$contains('user@example.com'),
    ).toEqualTypeOf<SQL<boolean>>()
  })

  it('generates root containment SQL for nested object values', () => {
    const result = json(jsonObject).$contains({
      profile: { email: 'user@example.com' },
    })
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([
      JSON.stringify({ profile: { email: 'user@example.com' } }),
    ])
    expect(query.sql).toBe(`${jsonObjectSql} @> $1::text::jsonb`)
    expectTypeOf(result).toEqualTypeOf<SQL<boolean>>()
  })

  it('generates root containment SQL from nested proxy paths', () => {
    const result = json(jsonObject).profile.$contains({
      email: 'user@example.com',
    })
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([
      JSON.stringify({ profile: { email: 'user@example.com' } }),
    ])
    expect(query.sql).toBe(`${jsonObjectSql} @> $1::text::jsonb`)
  })

  it('generates root containment SQL from scalar proxy paths', () => {
    const result = json(jsonObject).profile.status.$contains('active')
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([
      JSON.stringify({ profile: { status: 'active' } }),
    ])
    expect(query.sql).toBe(`${jsonObjectSql} @> $1::text::jsonb`)
  })

  it('generates root containment SQL for array values', () => {
    const result = json(jsonObject).$contains({
      tags: [{ name: 'tag1' }],
    })
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([JSON.stringify({ tags: [{ name: 'tag1' }] })])
    expect(query.sql).toBe(`${jsonObjectSql} @> $1::text::jsonb`)
  })

  it('generates root containment SQL from array proxy paths', () => {
    const result = json(jsonObject).tags.$contains([{ name: 'tag1' }])
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([JSON.stringify({ tags: [{ name: 'tag1' }] })])
    expect(query.sql).toBe(`${jsonObjectSql} @> $1::text::jsonb`)
  })

  it('accepts SQL containment values', () => {
    const result = json(jsonObject).$contains(
      sql<JsonType>`jsonb_build_object('kind', 'alpha')`,
    )
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([])
    expect(query.sql).toBe(
      `${jsonObjectSql} @> (jsonb_build_object('kind', 'alpha'))`,
    )
  })

  it('accepts jsonBuild output as containment value', () => {
    const result = json(jsonObject).$contains(
      jsonBuild({
        profile: { status: 'active' },
      }),
    )
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([JSON.stringify('active')])
    expect(query.sql).toBe(
      `${jsonObjectSql} @> (jsonb_build_object('profile', jsonb_build_object('status', $1::text::jsonb)))`,
    )
  })

  it('works with table columns', () => {
    const result = json(table.jsoncol).$contains({ some: 'json' })
    const query = dialect.sqlToQuery(result)

    expect(query.params).toEqual([JSON.stringify({ some: 'json' })])
    expect(query.sql).toBe(`"test"."jsoncol" @> $1::text::jsonb`)
  })

  it('does not expose $contains below an array index', () => {
    const contains = json(jsonObject)

    // `@>` cannot match array positions; an index path would build
    // `{"tags":{"0":...}}`, which never matches an array.
    // Never called: `pnpm check:type` verifies the expected errors.
    const _expectTypeErrors = () => {
      // @ts-expect-error array-index containment is not supported.
      contains.tags[0].$contains({ name: 'tag1' })
    }
  })
})
