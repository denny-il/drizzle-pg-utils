import { type SQL, sql } from 'drizzle-orm'

import type {
  SQLJSONExtractType,
  SQLJSONNullify,
  SQLJSONIsNullish,
  SQLJSONValue,
} from '../types.ts'
import { normalizeNullish } from '../utils.ts'

// SQL NULL operands are converted to JSON null before applying ||.
export type SQLJSONMergeResult<Left, Right> = unknown extends Left | Right
  ? unknown
  : SQLJSONMergeResultInternal<
      SQLJSONNullify<SQLJSONIsNullish<Left>, Left>,
      SQLJSONNullify<SQLJSONIsNullish<Right>, Right>
    >

type SQLJSONOptionalKeys<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? K : never
}[keyof T]

type SQLJSONSimplify<T> = { [K in keyof T]: T[K] }

// `||` merges objects shallowly with right-hand keys winning, which an
// intersection would instead turn into `never` for conflicting keys. An
// optional right-hand key may be absent at runtime, so it keeps the left-hand
// value type and requiredness.
type SQLJSONMergeObjects<Left, Right> = SQLJSONSimplify<
  Omit<Left, keyof Right> &
    Omit<Right, SQLJSONOptionalKeys<Right>> & {
      [K in keyof Pick<Left, SQLJSONOptionalKeys<Right> & keyof Left>]:
        | Left[K]
        | Exclude<Right[K & keyof Right], undefined>
    } & {
      [K in Exclude<SQLJSONOptionalKeys<Right>, keyof Left>]?: Right[K]
    }
>

type SQLJSONMergeResultInternal<Left, Right> = Left extends readonly unknown[]
  ? Right extends readonly unknown[]
    ? [...Left, ...Right]
    : [...Left, Right]
  : Right extends readonly unknown[]
    ? [Left, ...Right]
    : Left extends object
      ? Right extends object
        ? SQLJSONMergeObjects<Left, Right>
        : [Left, Right]
      : [Left, Right]

/**
 * Merge two JSONB values using PostgreSQL's || operator with SQL NULL normalization
 * @param left The left operand (SQL NULL values are converted to JSON null)
 * @param right The right operand (SQL NULL values are converted to JSON null)
 * @returns SQL expression representing the merged JSONB values
 *
 * @see https://www.postgresql.org/docs/current/functions-json.html
 *
 * @example
 * // Merge two objects
 * jsonMerge(sql`'{"a": "b"}'::jsonb`, sql`'{"c": "d"}'::jsonb`)
 * // Results in: {"a": "b", "c": "d"}
 *
 * @example
 * // Merge two arrays
 * jsonMerge(sql`'["a", "b"]'::jsonb`, sql`'["c", "d"]'::jsonb`)
 * // Results in: ["a", "b", "c", "d"]
 *
 * @example
 * // Merge array with non-array
 * jsonMerge(sql`'[1, 2]'::jsonb`, sql`'3'::jsonb`)
 * // Results in: [1, 2, 3]
 *
 * @example
 * // Merge null with array (null is treated as a literal value)
 * jsonMerge(sql`'null'::jsonb`, sql`'[[3, 4]]'::jsonb`)
 * // Results in: [null, [3, 4]]
 *
 * @example
 * // Merge object with JSON null (JSON null is not merged as object property)
 * jsonMerge(sql`'{"a": "a"}'::jsonb`, sql`'null'::jsonb`)
 * // Results in: [{"a": "a"}, null]
 *
 * @example
 * // Merge with SQL NULL (converted to JSON null before merging)
 * jsonMerge(sql`NULL::jsonb`, sql`'{"a": "b"}'::jsonb`)
 * // Results in: [null, {"a": "b"}] (SQL NULL converted to JSON null)
 *
 * @example
 * // Merge JSONB with SQL NULL (converted to JSON null before merging)
 * jsonMerge(sql`'{"a": "b"}'::jsonb`, sql`NULL::jsonb`)
 * // Results in: [{"a": "b"}, null] (SQL NULL converted to JSON null)
 */
export function jsonMerge<
  Left extends SQLJSONValue,
  Right extends SQLJSONValue,
  LeftType extends SQLJSONExtractType<Left> = SQLJSONExtractType<Left>,
  RightType extends SQLJSONExtractType<Right> = SQLJSONExtractType<Right>,
  MergedType extends SQLJSONMergeResult<LeftType, RightType> =
    SQLJSONMergeResult<LeftType, RightType>,
  FinalType = MergedType,
>(left: Left, right: Right): SQL<FinalType> {
  return sql`${normalizeNullish(left)} || ${normalizeNullish(right)}` as SQL<FinalType>
}
