import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { json } from '../../src/index.ts'
import type { SQLJSONExtractType } from '../../src/json/types.ts'
import { dialect, table } from '../utils.ts'

describe('JSON Accessor', () => {
  type JsonType = {
    user: {
      id: number
      name: string
      profile: {
        avatar: string
        preferences: {
          theme: 'light' | 'dark'
          notifications: boolean
        }
      }
    }
    tags: string[]
    metadata: Record<string, any>
  }

  const jsonObjectSql = `'{"user": {"id": 1, "name": "John", "profile": {"avatar": "url", "preferences": {"theme": "dark", "notifications": true}}}, "tags": ["tag1", "tag2"], "metadata": {"key": "value"}}'::jsonb`
  const jsonObject = sql<JsonType>`${sql.raw(jsonObjectSql)}`

  describe('Basic Property Access', () => {
    it('generates correct SQL for root access', () => {
      const accessor = json(jsonObject)
      const query = dialect.sqlToQuery(accessor.$value)

      // Root access should just return the source directly
      expect(query.params).toEqual([])
      expect(query.sql).toBe(jsonObjectSql)
    })

    it('generates correct SQL for property access', () => {
      const accessor = json(jsonObject)
      const userAccess = accessor.user.$value
      const query = dialect.sqlToQuery(userAccess)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`jsonb_extract_path(${jsonObjectSql}, 'user')`)
    })

    it('extracts root text without adding a path segment', () => {
      const query = dialect.sqlToQuery(json(jsonObject).$text)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`(${jsonObjectSql} #>> '{}')`)
    })
  })

  describe('Nested Property Access', () => {
    it('accesses nested object properties', () => {
      const accessor = json(jsonObject)
      const nameAccess = accessor.user.name.$value
      const query = dialect.sqlToQuery(nameAccess)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path(${jsonObjectSql}, 'user','name')`,
      )
    })

    it('accesses deeply nested properties', () => {
      const accessor = json(jsonObject)
      const themeAccess = accessor.user.profile.preferences.theme.$value
      const query = dialect.sqlToQuery(themeAccess)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path(${jsonObjectSql}, 'user','profile','preferences','theme')`,
      )
    })

    it('handles array access', () => {
      const accessor = json(jsonObject)
      const tagsAccess = accessor.tags.$value
      const query = dialect.sqlToQuery(tagsAccess)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`jsonb_extract_path(${jsonObjectSql}, 'tags')`)
    })
  })

  describe('Type Safety', () => {
    it('has correct types for accessor', () => {
      const accessor = json(jsonObject)

      expectTypeOf(accessor.$value).toEqualTypeOf<SQL<JsonType>>()
    })

    it('preserves type information through chaining', () => {
      const accessor = json(jsonObject)

      // Test nested property access types
      expectTypeOf(accessor.user.$value).toEqualTypeOf<SQL<JsonType['user']>>()

      expectTypeOf(accessor.user.name.$value).toEqualTypeOf<
        SQL<JsonType['user']['name']>
      >()

      expectTypeOf(accessor.tags.$value).toEqualTypeOf<SQL<JsonType['tags']>>()
    })

    it('handles deeply nested property types', () => {
      const accessor = json(jsonObject)

      expectTypeOf(accessor.user.profile.$value).toEqualTypeOf<
        SQL<JsonType['user']['profile']>
      >()

      expectTypeOf(accessor.user.profile.preferences.$value).toEqualTypeOf<
        SQL<JsonType['user']['profile']['preferences']>
      >()

      expectTypeOf(
        accessor.user.profile.preferences.theme.$value,
      ).toEqualTypeOf<
        SQL<JsonType['user']['profile']['preferences']['theme']>
      >()

      expectTypeOf(accessor.metadata.$value).toEqualTypeOf<
        SQL<JsonType['metadata']>
      >()
    })

    it('treats $value as json output and $text as text output', () => {
      const accessor = json(jsonObject)

      expectTypeOf(accessor.user.id.$value).toEqualTypeOf<SQL<number>>()
      expectTypeOf(
        accessor.user.profile.preferences.notifications.$value,
      ).toEqualTypeOf<SQL<boolean>>()
      expectTypeOf(accessor.user.id.$text).toEqualTypeOf<SQL<string>>()
      expectTypeOf(
        accessor.user.profile.preferences.notifications.$text,
      ).toEqualTypeOf<SQL<string>>()
    })

    it('treats readonly array element access as nullable', () => {
      const accessor = json(
        sql<{ items: readonly string[] }>`'{"items": ["a"]}'::jsonb`,
      )
      const itemValue = accessor.items[0].$value

      expectTypeOf<SQLJSONExtractType<typeof itemValue>>().toEqualTypeOf<
        string | null
      >()
      expectTypeOf(itemValue).toEqualTypeOf<SQL<string | null>>()
    })
  })

  describe('Edge Cases', () => {
    it('handles nullable JSON values', () => {
      type JsonType = { prop?: string | null }
      const nullableJson = sql<JsonType>`'{"prop": null}'::jsonb`
      const accessor = json(nullableJson)
      const propAccess = accessor.prop
      const query = dialect.sqlToQuery(propAccess.$value)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path('{"prop": null}'::jsonb, 'prop')`,
      )
      expectTypeOf(propAccess.$value).toEqualTypeOf<SQL<string | null>>()
    })

    it('works with empty object', () => {
      type JsonType = {}
      const emptyJson = sql<JsonType>`'{}'::jsonb`
      const accessor = json(emptyJson)
      const query = dialect.sqlToQuery(accessor.$value)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`'{}'::jsonb`)
      expectTypeOf(accessor.$value).toEqualTypeOf<SQL<JsonType>>()
    })

    it('reads dynamic property names through $key', () => {
      const accessor = json(jsonObject)
      const metadataAccess = accessor.$key('metadata')
      const query = dialect.sqlToQuery(metadataAccess.$value)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`jsonb_extract_path(${jsonObjectSql}, 'metadata')`)

      expectTypeOf(metadataAccess.$value).toEqualTypeOf<SQL<unknown>>()
    })
  })

  describe('SQL Generation', () => {
    it('generates inline parameters correctly', () => {
      const accessor = json(jsonObject)
      const nestedAccess = accessor.user.profile.avatar
      const query = dialect.sqlToQuery(nestedAccess.$value)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path(${jsonObjectSql}, 'user','profile','avatar')`,
      )

      expectTypeOf(nestedAccess.$value).toEqualTypeOf<SQL<string>>()
    })

    it('builds correct path arrays', () => {
      const accessor = json(jsonObject)
      const deepAccess = accessor.user.profile.preferences
      const query = dialect.sqlToQuery(deepAccess.$value)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path(${jsonObjectSql}, 'user','profile','preferences')`,
      )

      expectTypeOf(deepAccess.$value).toEqualTypeOf<
        SQL<JsonType['user']['profile']['preferences']>
      >()
    })

    it('generates correct SQL for $text access', () => {
      const accessor = json(jsonObject)
      const nameText = accessor.user.name.$text
      const query = dialect.sqlToQuery(nameText)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path_text(${jsonObjectSql}, 'user','name')`,
      )
    })

    it('escapes path segments with special characters', () => {
      const accessor = json(jsonObject)
      const key = "weird'key"
      const keyValue = accessor.$key(key).$value
      const query = dialect.sqlToQuery(keyValue)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path(${jsonObjectSql}, 'weird''key')`,
      )
    })
  })

  describe('Table Column Integration', () => {
    it('should handle $value access on table columns', () => {
      const accessor = json(table.jsoncol)
      const someValue = accessor.some.$value
      const query = dialect.sqlToQuery(someValue)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(`jsonb_extract_path("test"."jsoncol", 'some')`)
    })

    it('should handle $text access on table columns', () => {
      const accessor = json(table.jsoncol)
      const someText = accessor.some.$text
      const query = dialect.sqlToQuery(someText)

      expect(query.params).toEqual([])
      expect(query.sql).toBe(
        `jsonb_extract_path_text("test"."jsoncol", 'some')`,
      )
    })
  })
})
