import type { GetColumnData, SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

export type SQLJSONValue<T = any, NotNull extends boolean = boolean> =
  | SQL<T>
  | SQL.Aliased<T>
  | AnyPgColumn<{ dataType: 'object json'; data: T; notNull: NotNull }>
  | AnyPgColumn<{ dataType: 'custom'; data: T; notNull: NotNull }>

export type SQLJSONNullish = null | undefined

export type SQLJSONIsNullish<Type> = null extends Type
  ? true
  : undefined extends Type
    ? true
    : false

export type SQLJSONNullify<
  IsNullish extends boolean,
  Type,
> = IsNullish extends true ? Exclude<Type, SQLJSONNullish> | null : Type

export type SQLJSONDenullify<Type> = Exclude<Type, SQLJSONNullish>

/**
 * Extract the data type from a SQLJSONValue (Column or SQL)
 */
export type SQLJSONExtractType<Source extends SQLJSONValue> =
  Source extends AnyPgColumn
    ? GetColumnData<Source>
    : Source extends SQL<any> | SQL.Aliased<any>
      ? Source['_']['type']
      : never
