import { eq, type SQL, sql } from 'drizzle-orm'
import {
  bigint,
  customType,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { beforeAll, describe, expect, expectTypeOf, it } from 'vitest'

import { json } from '../../src/json/index.ts'
import { plainDate } from '../../src/temporal/polyfill.ts'
import {
  createDatabase,
  dialect,
  executeQuery,
  type TestDatabase,
} from '../utils.ts'

let db: TestDatabase
beforeAll(async () => {
  db = await createDatabase()
})

describe('JSON regression cases', () => {
  it('reads JSON and text through constrained generic paths', async () => {
    function identifiers<T extends { record: { id: number } }>(source: SQL<T>) {
      return {
        value: json(source).record.id.$value,
        text: json(source).record.id.$text,
      }
    }
    const fields = identifiers(json.build({ record: { id: 42 }, other: true }))
    const [row] = await db.select(fields).from(sql`(values (1)) as seed(id)`)
    expect(row).toEqual({ value: 42, text: '42' })
  })

  it('preserves constrained paths through nullable documents and fields', async () => {
    function identifiers<
      T extends { record: { id: number } },
      U extends { id: number },
    >(doc: SQL<T | null>, nested: SQL<{ record?: U | null }>) {
      return {
        id: json(doc).record.id.$value,
        optional: json(nested).record.id.$text,
      }
    }
    const fields = identifiers(
      sql<{ record: { id: number } } | null>`'{"record":{"id":42}}'::jsonb`,
      sql<{ record?: { id: number } | null }>`'{"record":null}'::jsonb`,
    )
    expectTypeOf(fields.id).toEqualTypeOf<SQL<number | null>>()
    expectTypeOf(fields.optional).toEqualTypeOf<SQL<string | null>>()
    const [row] = await db.select(fields).from(sql`(values (1)) as seed(id)`)
    expect(row).toEqual({ id: 42, optional: null })
  })

  it('filters strings as text and distinguishes JSON null from missing keys', async () => {
    const profile = json(
      sql<{
        theme: string
        explicit: null
        missing?: string
      }>`'{"theme":"dark","explicit":null}'::jsonb`,
    )
    const [row] = await db
      .select({
        theme: profile.theme.$value,
        explicit: sql<boolean>`${profile.explicit.$value} is null`,
        asText: sql<boolean>`${profile.explicit.$text} is null`,
        missing: sql<boolean>`${profile.missing.$value} is null`,
      })
      .from(sql`(values (1)) as seed(id)`)
      .where(eq(profile.theme.$text, 'dark'))

    expect(row).toEqual({
      theme: 'dark',
      explicit: false,
      asText: true,
      missing: true,
    })
  })

  it('extracts JSONB and text at the 100th path segment', async () => {
    const keys = Array.from({ length: 100 }, (_, i) => `key,${i}'`)
    const nested = keys.reduceRight<unknown>(
      (value, key) => ({ [key]: value }),
      '42',
    )
    const doc = sql`${JSON.stringify(nested)}::text::jsonb`
    let path = json(doc).$key(keys[0]!)
    for (const key of keys.slice(1)) path = path.$key(key)
    expect(await executeQuery(db, sql`jsonb_typeof(${path.$value})`)).toBe(
      'string',
    )
    expect(await executeQuery(db, path.$text)).toBe('42')
  })

  it('builds wide objects with computed values across multiple batches', async () => {
    const fields = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`key${i}`, i]),
    )
    const built = json.build({
      nested: { ...fields, "last'key": sql<number>`40 + 2` },
    })

    expect(await executeQuery(db, built)).toEqual({
      nested: { ...fields, "last'key": 42 },
    })
  })

  it('builds large arrays with mixed SQL, nulls and nested arrays in order', async () => {
    const values = Array.from({ length: 99 }, (_, i) => i)
    const built = json.build([...values, sql`null::int`, [sql`1 + 2`], '42'])
    expect(await executeQuery(db, built)).toEqual([...values, null, [3], '42'])
  })

  it('appends more than 100 values to an existing array in one update', async () => {
    const doc = sql<{ items: number[] }>`'{"items":[-1]}'::jsonb`
    const values = Array.from({ length: 100 }, (_, i) => i)
    const pushed = json(doc).items.$push(...values, sql<number>`50 * 2`)
    expect(await executeQuery(db, pushed)).toEqual({
      items: [-1, ...values, 100],
    })
  })

  it('merges JSONB expressions without re-encoding serialized documents', async () => {
    const doc = json(sql<{ keep: boolean }>`'{"keep":true}'::jsonb`)
    const serialized = JSON.stringify({ value: 42 })
    const merged = doc.$merge(sql`${serialized}::text::jsonb`)
    expect(await executeQuery(db, merged)).toEqual({ keep: true, value: 42 })
    expect(await executeQuery(db, doc.$merge(sql`'{"value":42}'`))).toEqual({
      keep: true,
      value: 42,
    })
    const nullMerge = doc.$merge(sql`null`)
    expectTypeOf(nullMerge).toEqualTypeOf<SQL<unknown>>()
    expectTypeOf(merged).toEqualTypeOf<SQL<unknown>>()
    expectTypeOf(doc.$merge(sql`null`.as('overlay'))).toEqualTypeOf<
      SQL<unknown>
    >()
    expectTypeOf(doc.$merge(sql<any>`null`)).toEqualTypeOf<SQL<unknown>>()
    expect(await executeQuery(db, nullMerge)).toEqual([{ keep: true }, null])
  })

  it('merges bound strings and computed SQL scalars with json.build', async () => {
    const doc = sql<{ items: (string | number)[] }>`'{"items":[]}'::jsonb`
    const merged = json(doc).$pipe(
      (ref) => ref.items.$merge(json.build(sql<string>`${'42'}`)),
      (ref) => ref.items.$merge(json.build(sql<number>`1 + 2`)),
    )
    expect(await executeQuery(db, merged)).toEqual({ items: ['42', 3] })
    expect(
      await executeQuery(db, json(sql<string[]>`'[]'::jsonb`).$merge('hello')),
    ).toEqual(['hello'])
  })

  it('keeps nullable column results in sync with PostgreSQL', async () => {
    type Doc = { value: string }
    const table = pgTable('nullable_root', { doc: jsonb().$type<Doc>() })
    await db.execute(sql`create table nullable_root (doc jsonb)`)
    await db.insert(table).values({ doc: null })
    const ref = json(table.doc)
    const overlay = json.build({ extra: true })
    const updated = ref.value.$set('new')
    const merged = json.merge(table.doc, overlay)
    const mergedRef = ref.$merge(overlay)
    const hasValue = ref.value.$contains('new')
    const containsDoc = json(json.build({ value: 'new' })).$contains(table.doc)
    expectTypeOf(ref.getSQL()).toEqualTypeOf<SQL<Doc | null>>()
    expectTypeOf(updated).toEqualTypeOf<SQL<Doc | null>>()
    expectTypeOf(merged).toEqualTypeOf<
      SQL<{ value: string; extra: true } | [null, { extra: true }]>
    >()
    expectTypeOf(mergedRef).toEqualTypeOf<typeof merged>()
    expectTypeOf(hasValue).toEqualTypeOf<SQL<boolean | null>>()
    expectTypeOf(containsDoc).toEqualTypeOf<SQL<boolean | null>>()
    const [row] = await db
      .select({ updated, merged, mergedRef, hasValue, containsDoc })
      .from(table)
    expect(row).toEqual({
      updated: null,
      merged: [null, { extra: true }],
      mergedRef: [null, { extra: true }],
      hasValue: null,
      containsDoc: null,
    })
  })

  it('merges generic patches and typed custom JSONB columns', async () => {
    type Doc = { name: string; count: number }
    const patch = customType<{ data: { count: number } }>({
      dataType: () => 'jsonb',
    })
    const overlays = pgTable('overlays', { patch: patch().notNull() })
    const source = sql<Doc>`'{"name":"John","count":1}'::jsonb`
    function update<Value extends Partial<Doc>>(value: Value) {
      return json(source).$merge(value)
    }
    const renamed = update({ name: 'Ada' })
    const updated = json(renamed).$pipe((s) => s.$merge(overlays.patch))
    expectTypeOf(renamed).toEqualTypeOf<SQL<Doc>>()
    expectTypeOf(updated).toEqualTypeOf<SQL<Doc>>()
    const [row] = await db
      .select({ updated })
      .from(sql`(values ('{"count":2}'::jsonb)) as overlays(patch)`)
    expect(row.updated).toEqual({ name: 'Ada', count: 2 })
  })

  it('infers shape-changing root merges and keeps compatible pipe steps', async () => {
    const source = sql<{ id: number }>`'{"id":1}'::jsonb`
    const doc = json(source)
    const replaced = doc.$merge({ id: 'other' })
    const pair = doc.$merge(42)
    const updated = doc.$pipe((ref) => ref.$merge({ id: 2 }))
    expectTypeOf(replaced).toEqualTypeOf<SQL<{ readonly id: 'other' }>>()
    expectTypeOf(pair).toEqualTypeOf<SQL<[{ id: number }, 42]>>()
    expectTypeOf(updated).toEqualTypeOf<SQL<{ id: number }>>()
    expect(await executeQuery(db, replaced)).toEqual({ id: 'other' })
    expect(await executeQuery(db, pair)).toEqual([{ id: 1 }, 42])
    expect(await executeQuery(db, updated)).toEqual({ id: 2 })
  })

  it.each([
    [true, { name: 'Ada', count: 1 }],
    [false, { name: 'John', count: 2 }],
  ] as const)(
    'preserves the document across a conditional merge (rename = %s)',
    async (rename, expected) => {
      type Doc = { name: string; count: number }
      const source = sql<Doc>`'{"name":"John","count":1}'::jsonb`
      const updated = json(source).$pipe((s) =>
        s.$merge(rename ? { name: 'Ada' } : { count: 2 }),
      )
      expectTypeOf(updated).toEqualTypeOf<SQL<Doc>>()
      expect(await executeQuery(db, updated)).toEqual(expected)
    },
  )

  it('preserves literal unions, tuples and SQL fields in compatible merges', async () => {
    type Settings = {
      theme: 'dark' | 'light'
      view: { size: [number, number]; name: string }
      tags: string[]
    }
    const doc = sql<Settings>`'{"theme":"light","view":{"size":[1,2],"name":"old"},"tags":[]}'::jsonb`
    const updated = json(doc).$pipe(
      (s) => s.$merge({ theme: 'dark' }),
      (s) => s.$merge({ view: { size: [3, 4], name: sql`lower('NEW')` } }),
      (s) => s.$merge({ tags: [sql`lower('FIRST')`] }),
      (s) => s.$merge(json(sql<{ extra: number }>`'{"extra":1}'::jsonb`)),
    )
    expectTypeOf(updated).toEqualTypeOf<SQL<Settings>>()
    expect(await executeQuery(db, updated)).toEqual({
      theme: 'dark',
      view: { size: [3, 4], name: 'new' },
      tags: ['first'],
      extra: 1,
    })
  })

  it('keeps null-only paths readable and restricts defaults to nested objects', async () => {
    const doc = sql<{ flag: null } | null>`'{"flag":null}'::jsonb`
    const flag = json(doc).flag.$value
    const predicate = json(doc).flag.$contains(null)
    expectTypeOf(flag).toEqualTypeOf<SQL<null>>()
    expectTypeOf(predicate).toEqualTypeOf<SQL<boolean | null>>()
    expectTypeOf(json(doc)).not.toHaveProperty('$default')
    expectTypeOf(json(doc).flag).not.toHaveProperty('$default')
    expectTypeOf(json(doc).flag).not.toHaveProperty('$push')
    expect(await executeQuery(db, predicate)).toBe(true)
    expect(
      await executeQuery(db, json(sql<null>`'null'::jsonb`).$contains(null)),
    ).toBe(true)
  })

  it.each(['hello', '42', '', 42, true, null])(
    'builds a bare SQL parameter as JSON data: %j',
    async (value) => {
      const built = json.build({ value: sql<typeof value>`${value}` })
      expect(await executeQuery(db, built)).toEqual({ value })
    },
  )

  it('builds an undefined parameter as JSON null', async () => {
    const built = json.build(sql.param(undefined))
    const query = dialect.sqlToQuery(built)
    expect(query.sql).toBe('$1::text::jsonb')
    expect(query.params).toEqual(['null'])
    // jsonb_typeof distinguishes JSON null from SQL NULL.
    expect(await executeQuery(db, sql`jsonb_typeof(${built})`)).toBe('null')
  })

  it('builds sparse arrays with JSON null holes', async () => {
    // A real hole exercises iteration behavior that explicit undefined does not.
    // oxlint-disable-next-line unicorn/no-new-array
    const values: (number | undefined)[] = new Array(3)
    values[0] = 1
    values[2] = 3
    expect(
      await executeQuery(db, json.build(values as (number | null)[])),
    ).toEqual([1, null, 3])
  })

  it('builds explicit Drizzle params and nested single-parameter SQL', async () => {
    expect(
      await executeQuery(
        db,
        json.build({
          explicit: sql<string>`${sql.param('42')}`,
          nested: sql.join([sql<string>`${'hello'}`]),
        }),
      ),
    ).toEqual({ explicit: '42', nested: 'hello' })
  })

  it('encodes bare prepared placeholders when the value is bound', async () => {
    const query = db
      .select({ doc: json.build({ value: sql`${sql.placeholder('value')}` }) })
      .from(sql`(values (1)) as seed(id)`)
      .prepare('json_placeholder')
    expect(await query.execute({ value: '42' })).toEqual([
      { doc: { value: '42' } },
    ])
    expect(await query.execute({ value: { nested: true } })).toEqual([
      { doc: { value: { nested: true } } },
    ])
    expect(await query.execute({ value: null })).toEqual([
      { doc: { value: null } },
    ])
  })

  it('evaluates a volatile source once when chaining $default and $set', async () => {
    await db.execute(sql`create sequence json_default_evaluations`)
    const source = sql<{
      stamp: number
      config?: { count: number }
    }>`jsonb_build_object('stamp', nextval('json_default_evaluations'), 'config', '{"count":1}'::jsonb)`
    expect(
      await executeQuery(
        db,
        json(source).config.$default({ count: 0 }).count.$set(2),
      ),
    ).toEqual({ stamp: 1, config: { count: 2 } })
    expect(
      await executeQuery(
        db,
        sql`(select last_value::int from json_default_evaluations)`,
      ),
    ).toBe(1)
  })

  it('pushes bare SQL params through the standalone and ref helpers', async () => {
    expect(
      await executeQuery(
        db,
        json.arrayPush(sql<string[]>`'[]'::jsonb`, sql<string>`${'42'}`),
      ),
    ).toEqual(['42'])
    const source = sql<{ items: string[] }>`'{"items":[]}'::jsonb`
    expect(
      await executeQuery(db, json(source).items.$push(sql<string>`${'hello'}`)),
    ).toEqual({ items: ['hello'] })
  })

  it('inlines expression aliases while preserving real subquery references', async () => {
    expect(
      await executeQuery(
        db,
        json.build({ value: sql<number>`42::integer`.as('unused') }),
      ),
    ).toEqual({ value: 42 })
    const wrapped = sql<number>`42::integer`.as('unused')
    expect(
      await executeQuery(
        db,
        json.build({
          bare: sql<number>`${wrapped}`,
          joined: sql.join([wrapped]),
        }),
      ),
    ).toEqual({ bare: 42, joined: 42 })
    const aliased = sql<{ value: string }>`'{"value":"kept"}'::jsonb`.as(
      'unused_doc',
    )
    expect(await executeQuery(db, json(aliased).value.$text)).toBe('kept')
    const subquery = db
      .select({ doc: aliased })
      .from(sql`(values (1)) as seed(id)`)
      .as('docs')
    const [row] = await db
      .select({
        value: json(subquery.doc).value.$text,
        copy: json.build({ doc: subquery.doc }),
      })
      .from(subquery)
    expect(row).toEqual({ value: 'kept', copy: { doc: { value: 'kept' } } })
  })

  it('respects explicit parameter encoders without double-encoding JSON', async () => {
    const table = pgTable('json_param_types', {
      doc: jsonb().$type<{ value: number }>(),
    })
    const encoded = sql<string>`${sql.param('hello', { mapToDriverValue: (value: string) => value.toUpperCase() })}`
    const doc = sql<{
      value: number
    }>`${sql.param<{ value: number }, unknown>({ value: 1 }, table.doc)}`
    expect(await executeQuery(db, json.build({ encoded, doc }))).toEqual({
      encoded: 'HELLO',
      doc: { value: 1 },
    })
  })

  it('bypasses column encoders for SQL-valued parameters', async () => {
    const table = pgTable('json_sql_param', { at: timestamp() })
    const expression = sql`${sql.param<Date | string | SQL, string>(sql`timestamp '2026-10-22 12:00:00'`, table.at)}`
    expect(await executeQuery(db, json.build({ at: expression }))).toEqual({
      at: '2026-10-22T12:00:00',
    })
  })

  it('infers JSON representations of decoded database column types', async () => {
    const table = pgTable('json_column_outputs', {
      at: timestamp().notNull(),
      count: bigint({ mode: 'bigint' }).notNull(),
      amount: numeric().notNull(),
      date: plainDate.column().notNull(),
      times: timestamp().array().notNull(),
    })
    await db.execute(
      sql`create table json_column_outputs (at timestamp not null, count bigint not null, amount numeric not null, date date not null, times timestamp[] not null)`,
    )
    await db.insert(table).values({
      at: new Date('2026-10-22T12:00:00Z'),
      count: 42n,
      amount: '12.5',
      date: sql`date '2026-10-22'`,
      times: [new Date('2026-10-22T12:00:00Z')],
    })
    const built = json.build({
      at: table.at,
      count: table.count,
      amount: table.amount,
      date: table.date,
      times: table.times,
    })
    expectTypeOf(built).toEqualTypeOf<
      SQL<{
        at: string
        count: number
        amount: number
        date: unknown
        times: string[]
      }>
    >()
    const [row] = await db.select({ doc: built }).from(table)
    expect(row!.doc).toEqual({
      at: '2026-10-22T12:00:00',
      count: 42,
      amount: 12.5,
      date: '2026-10-22',
      times: ['2026-10-22T12:00:00'],
    })
  })

  it('sets a bare SQL string without parsing it as JSON', async () => {
    const source = sql<{ value: string }>`'{"value":"old"}'::jsonb`
    expect(
      await executeQuery(db, json(source).value.$set(sql<string>`${'42'}`)),
    ).toEqual({ value: '42' })
    expect(
      await executeQuery(
        db,
        json.arraySet(
          sql<string[]>`'["old"]'::jsonb`,
          0,
          sql<string>`${'hello'}`,
        ),
      ),
    ).toEqual(['hello'])
  })

  it('uses an empty string as an exact $set path', async () => {
    const source = sql<{
      '': { value: number }
      keep: boolean
    }>`'{"":{"value":1},"keep":true}'::jsonb`
    expect(await executeQuery(db, json(source)[''].value.$set(2))).toEqual({
      '': { value: 2 },
      keep: true,
    })
  })

  it('groups a computed containment value', async () => {
    const source = sql<{ a: number; b: number }>`'{"a":1,"b":2}'::jsonb`
    const value = sql<{
      a: number
      b: number
    }>`'{"a":1}'::jsonb || '{"b":2}'::jsonb`
    expect(await executeQuery(db, json(source).$contains(value))).toBe(true)
  })

  it('infers nullable columns and SQL wrappers inside builders', () => {
    const table = pgTable('json_type_regressions', {
      doc: jsonb().$type<{ value: string }>(),
      label: text().notNull(),
    })
    const defaultRef = json(
      sql<{ config?: { count: number } }>`'{}'::jsonb`,
    ).config.$default({ count: 1 })
    expectTypeOf(defaultRef.getSQL()).toEqualTypeOf<
      SQL<{ config?: { count: number } }>
    >()
    expectTypeOf(json.build({ label: table.label })).toEqualTypeOf<
      SQL<{ label: string }>
    >()
    expectTypeOf(json.build({ doc: table.doc })).toEqualTypeOf<
      SQL<{ doc: { value: string } | null }>
    >()
    expectTypeOf(json.coalesce(table.doc, { value: 'fallback' })).toExtend<
      SQL<{ value: string }>
    >()
  })
})
