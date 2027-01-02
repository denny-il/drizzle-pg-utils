import { isSQLWrapper, type SQL, type SQLWrapper, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

import { jsonSource } from '../source.ts'
import type {
  SQLJSONDenullify,
  SQLJSONExtractType,
  SQLJSONIsNullish,
  SQLJSONNullify,
  SQLJSONValue,
} from '../types.ts'
import {
  jsonContainsPath,
  jsonDefaultPath,
  jsonExtract,
  jsonExtractText,
  jsonPathArray,
  jsonSetPath,
  jsonWithSourceAlias,
} from '../utils.ts'
import { jsonArrayPush } from './array.ts'
import {
  jsonBuild,
  type SQLJSONBuildMixedType,
  type SQLJSONBuildUnwrapType,
} from './build.ts'
import { jsonCoalesce } from './coalesce.ts'
import { jsonMerge, type SQLJSONMergeResult } from './merge.ts'

const refDefaultSourceSymbol = Symbol('SQLJSONRefDefaultSource')

type SQLJSONArrayElement<Type> =
  SQLJSONDenullify<Type> extends readonly (infer Element)[] ? Element : never

type SQLJSONSetMixedValue<T> =
  | SQL<T>
  | (T extends object ? { [K in keyof T]: T[K] | SQL<T[K]> } : T)

// A missing parent or array element makes reads nullable. Only a field
// declared as nullable accepts JSON null on writes.
type SQLJSONSetNull<Type> = null extends Type ? null : never

type SQLJSONRefSetFn<Type, RootSource extends SQLJSONValue> = (
  value: SQLJSONSetMixedValue<SQLJSONDenullify<Type>> | SQLJSONSetNull<Type>,
  createMissing?: boolean,
) => SQL<SQLJSONExtractType<RootSource>>

type SQLJSONRefDefaultFn<
  Type,
  RootSource extends SQLJSONValue,
  CanContain extends boolean,
> = (
  value: SQLJSONSetMixedValue<SQLJSONDenullify<Type>>,
  createMissing?: boolean,
) => SQLJSONDefaultRef<RootSource, SQL<SQLJSONDenullify<Type>>, CanContain>

type SQLJSONRefPushFn<Type, RootSource extends SQLJSONValue> = (
  ...values: Array<
    SQLJSONArrayElement<Type> | SQLJSONValue<SQLJSONArrayElement<Type>>
  >
) => SQL<SQLJSONExtractType<RootSource>>

// Schema-compatible overlays preserve the document type used by $pipe. A
// root merge can also replace a property's type or produce an array.
type SQLJSONRootMerge<
  Document,
  Value,
  Result = SQLJSONMergeResult<
    Document,
    // Direct JSONB operands bypass to_jsonb, including typed custom columns.
    // Only fields of a plain overlay can inherit the document's schema.
    Value extends SQLJSONValue
      ? SQLJSONExtractType<Value>
      : SQLJSONBuildUnwrapType<Value, Document>
  >,
> = [Result] extends [Document] ? Document : Result

// Only the general SQLWrapper case needs a column check. Keeping plain values
// separate lets TypeScript accept generic patches such as Partial<Doc>.
type SQLJSONRefMergeInput<Value> =
  | Exclude<SQLJSONBuildMixedType, SQLWrapper>
  | SQLJSONValue
  | (Extract<Value, AnyPgColumn> extends SQLJSONValue ? SQLWrapper : never)

type SQLJSONRefMergeFn<Document, Root extends boolean> = <const Value>(
  value: Value & SQLJSONRefMergeInput<Value>,
) => SQL<Root extends true ? SQLJSONRootMerge<Document, Value> : Document>

type SQLJSONRefCoalesceFn<Type> = <Value extends SQLJSONBuildMixedType>(
  value: Value,
) => SQL<SQLJSONDenullify<Type> | SQLJSONBuildUnwrapType<Value>>

type SQLJSONContainmentValue<Type> = Type extends readonly (infer Element)[]
  ? Array<SQLJSONContainmentValue<Element>>
  : Type extends object
    ? { [K in keyof Type]?: SQLJSONContainmentValue<Type[K]> }
    : Type

// A missing nested key makes @> false. Only SQL NULL operands make the
// predicate itself NULL, so use the source column and any SQL right operand.
type SQLJSONContainsResult<Source extends SQLJSONValue> = SQL<
  SQLJSONNullify<SQLJSONIsNullish<SQLJSONExtractType<Source>>, boolean>
>

type SQLJSONContainsInput<Type> =
  | SQLJSONContainmentValue<Type>
  | SQLJSONValue<SQLJSONContainmentValue<NonNullable<Type>>, true>

type SQLJSONNullableContainsInput<Type> =
  | SQLJSONContainmentValue<Type>
  | SQLJSONValue<SQLJSONContainmentValue<Type> | null>

type SQLJSONContainsFn<
  Source extends SQLJSONValue,
  Type,
  Root extends boolean,
> = Root extends true
  ? {
      (value: SQLJSONContainsInput<Type>): SQLJSONContainsResult<Source>
      (value: SQLJSONNullableContainsInput<Type>): SQL<boolean | null>
    }
  : (value: SQLJSONContainmentValue<Type>) => SQLJSONContainsResult<Source>

type SQLJSONRefReservedKey =
  | '$value'
  | '$text'
  | '$coalesce'
  | '$merge'
  | '$contains'
  | '$pipe'
  | '$set'
  | '$default'
  | '$push'
  | '$delete'
  | '$key'
  | 'getSQL'
  | 'shouldOmitSQLParens'
  | 'toString'
  | 'valueOf'

type SQLJSONRefKeyFn<
  RootSource extends SQLJSONValue,
  CanContain extends boolean,
> = (key: string) => SQLJSONRef<RootSource, SQL<unknown>, false, CanContain>

type SQLJSONRefPaths<
  RootSource extends SQLJSONValue,
  Type,
  CanContain extends boolean,
  IsNullish extends boolean,
> = Type extends readonly (infer Element)[]
  ? {
      $push: SQLJSONRefPushFn<Type, RootSource>
      // PostgreSQL @> cannot match array positions. Disable $contains below an index.
      [index: number]: SQLJSONRef<
        RootSource,
        SQL<Element | null>,
        false,
        false,
        null extends Element ? true : false
      >
    }
  : Type extends object
    ? {
        [
          K in keyof Type as K extends SQLJSONRefReservedKey ? never : K
        ]-?: SQLJSONRef<
          RootSource,
          SQL<Type[K]>,
          false,
          CanContain,
          null extends Type[K] ? true : false,
          Type[K],
          SQLJSONDenullify<Type[K]>,
          IsNullish extends true ? true : SQLJSONIsNullish<Type[K]>
        >
      }
    : {}

export type SQLJSONRef<
  RootSource extends SQLJSONValue,
  Value extends SQLJSONValue = RootSource,
  Root extends boolean = true,
  CanContain extends boolean = true,
  DeclaredNullable extends boolean = null extends SQLJSONExtractType<Value>
    ? true
    : false,
  Type extends SQLJSONExtractType<Value> = SQLJSONExtractType<Value>,
  ObjectType extends SQLJSONDenullify<Type> = SQLJSONDenullify<Type>,
  IsNullish extends boolean = SQLJSONIsNullish<Type>,
  IsObject extends boolean = [ObjectType] extends [never]
    ? false
    : ObjectType extends object
      ? true
      : false,
> = {
  getSQL(): SQL<SQLJSONNullify<IsNullish, Type>>
  shouldOmitSQLParens(): boolean
  $value: SQL<SQLJSONNullify<IsNullish, Type>>
  $text: SQL<SQLJSONNullify<IsNullish, string>>
  $key: SQLJSONRefKeyFn<RootSource, CanContain>
  $coalesce: SQLJSONRefCoalesceFn<Type>
  $merge: SQLJSONRefMergeFn<SQLJSONExtractType<RootSource>, Root>
} & (CanContain extends true
  ? {
      $contains: SQLJSONContainsFn<
        RootSource,
        ObjectType | (DeclaredNullable extends true ? null : never),
        Root
      >
    }
  : {}) &
  (Root extends true
    ? {
        $pipe(
          ...args: [
            SQLJSONRefPipeFn<RootSource>,
            ...SQLJSONRefPipeFn<RootSource>[],
          ]
        ): SQL<SQLJSONExtractType<RootSource>>
      }
    : {}) &
  (Root extends false
    ? {
        $set: SQLJSONRefSetFn<
          DeclaredNullable extends true ? Type : SQLJSONDenullify<Type>,
          RootSource
        >
        $delete(): SQL<SQLJSONExtractType<RootSource>>
      }
    : {}) &
  (Root extends false
    ? IsNullish extends true
      ? IsObject extends true
        ? { $default: SQLJSONRefDefaultFn<Type, RootSource, CanContain> }
        : {}
      : {}
    : {}) &
  // Copy only child keys. A null-only path has no children, and intersecting
  // its `never` path type directly would also erase $value and $text.
  {
    [
      K in keyof SQLJSONRefPaths<
        RootSource,
        ObjectType,
        CanContain,
        IsNullish
      > as K
    ]: SQLJSONRefPaths<RootSource, ObjectType, CanContain, IsNullish>[K]
  }

// Omit collapses the named methods of Record<string, T> to the index
// signature. Remap keys so $default can replace getSQL and keep $set callable.
type WithoutGetSQL<Ref> = {
  [K in keyof Ref as K extends 'getSQL' ? never : K]: Ref[K]
}

type SQLJSONDefaultRef<
  RootSource extends SQLJSONValue,
  Value extends SQLJSONValue,
  CanContain extends boolean,
> = WithoutGetSQL<SQLJSONRef<RootSource, Value, false, CanContain>> &
  SQLJSONDefaultResult<RootSource>

type SQLJSONDefaultResult<RootSource extends SQLJSONValue> = {
  // A `$default` continuation renders as the whole updated document.
  getSQL(): SQL<SQLJSONExtractType<RootSource>>
  readonly [refDefaultSourceSymbol]: SQL<SQLJSONExtractType<RootSource>>
}

type SQLJSONRefPipeResult<Source extends SQLJSONValue> =
  | SQL<SQLJSONExtractType<Source>>
  | SQLJSONDefaultResult<Source>

export type SQLJSONRefPipeFn<Source extends SQLJSONValue> = (
  value: SQLJSONRef<Source>,
) => SQLJSONRefPipeResult<Source>

function buildPush(source: SQLJSONValue, path: string[], values: unknown[]) {
  if (path.length === 0)
    return jsonArrayPush(jsonExtract(source, path) as SQL<unknown[]>, ...values)
  return jsonWithSourceAlias(source, (sourceRef) => {
    const pushed = jsonArrayPush(
      jsonExtract(sourceRef, path) as SQL<unknown[]>,
      ...values,
    )
    return sql`jsonb_set(${sourceRef}, ${jsonPathArray(path)}, ${pushed}, true)`
  })
}

function buildDelete(source: SQLJSONValue, path: string[]) {
  if (path.length === 0) throw new Error('Cannot delete root JSON value')
  return sql`${jsonSource(source)} #- ${jsonPathArray(path)}`
}

function buildMerge(
  source: SQLJSONValue,
  path: string[],
  value: SQLJSONBuildMixedType,
) {
  // SQL operands already represent JSONB. Wrapping a serialized document in
  // to_jsonb would turn it into a string and change an object merge to an array.
  const right = isSQLWrapper(value)
    ? sql`${jsonSource(value)}`
    : jsonBuild(value)
  if (path.length === 0) return jsonMerge(source, right)
  return jsonWithSourceAlias(source, (sourceRef) => {
    const current = sql`coalesce(nullif(${jsonExtract(
      sourceRef,
      path,
    )}, 'null'::jsonb), '{}'::jsonb)`
    const merged = jsonMerge(current, right)
    return sql`jsonb_set(${sourceRef}, ${jsonPathArray(path)}, ${merged}, true)`
  })
}

export function jsonRef<Source extends SQLJSONValue>(
  source: Source,
): SQLJSONRef<Source> {
  function createProxy(
    activeSource: SQLJSONValue,
    path: string[] = [],
    pipeResult = false,
  ): SQLJSONRef<Source> {
    return new Proxy(Object.create(null), {
      get(_, property) {
        if (property === refDefaultSourceSymbol)
          return pipeResult ? activeSource : undefined
        if (typeof property === 'symbol') return undefined

        switch (property) {
          case 'getSQL':
          case 'valueOf':
            return () =>
              pipeResult ? activeSource : jsonExtract(activeSource, path)
          case 'shouldOmitSQLParens':
            return () => true
          case 'toString':
            return () => '[object SQLJSONRef]'
          case '$value':
            return jsonExtract(activeSource, path)
          case '$text':
            return jsonExtractText(activeSource, path)
          case '$key':
            return (key: string) => createProxy(activeSource, [...path, key])
          case '$pipe':
            if (path.length > 0)
              throw new Error('JSON pipe is only supported at the root path')
            return (
              ...args: [SQLJSONRefPipeFn<Source>, ...SQLJSONRefPipeFn<Source>[]]
            ) => jsonRefPipe(activeSource as Source, ...args)
          case '$merge':
            return (value: SQLJSONBuildMixedType) =>
              buildMerge(activeSource, path, value)
          case '$coalesce':
            return (value: SQLJSONBuildMixedType) =>
              jsonCoalesce(jsonExtract(activeSource, path), value)
          case '$contains':
            return (value: unknown) =>
              jsonContainsPath(activeSource, path, value)
          case '$set':
            return (value: unknown, createMissing = true) =>
              jsonSetPath(activeSource, path, value, createMissing)
          case '$default':
            return (value: unknown, createMissing = true) =>
              createProxy(
                jsonDefaultPath(activeSource, path, value, createMissing),
                path,
                true,
              )
          case '$push':
            return (...values: unknown[]) =>
              buildPush(activeSource, path, values)
          case '$delete':
            return () => buildDelete(activeSource, path)
          default:
            return createProxy(activeSource, [...path, property])
        }
      },
    }) as SQLJSONRef<Source>
  }

  return createProxy(source)
}

export function jsonRefPipe<Source extends SQLJSONValue>(
  source: Source,
  ...args: [SQLJSONRefPipeFn<Source>, ...SQLJSONRefPipeFn<Source>[]]
): SQL<SQLJSONExtractType<Source>> {
  return args.reduce(
    (acc, fn) => {
      const result = fn(jsonRef(acc) as any)
      if (isSQLWrapper(result))
        return result.getSQL() as SQL<SQLJSONExtractType<Source>>
      throw new Error(
        'JSON pipe steps must return a JSON SQL expression or a $default continuation',
      )
    },
    source as SQL<SQLJSONExtractType<Source>>,
  )
}
