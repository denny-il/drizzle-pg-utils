import {
  jsonArrayDelete,
  jsonArrayPush,
  jsonArraySet,
} from './operations/array.ts'
import { jsonBuild } from './operations/build.ts'
import { jsonCoalesce } from './operations/coalesce.ts'
import { jsonMerge } from './operations/merge.ts'
import { jsonRef, jsonRefPipe } from './operations/ref.ts'

export {
  jsonArrayDelete as arrayDelete,
  jsonArrayPush as arrayPush,
  jsonArraySet as arraySet,
} from './operations/array.ts'
export { jsonBuild as build } from './operations/build.ts'
export { jsonCoalesce as coalesce } from './operations/coalesce.ts'
export { jsonMerge as merge } from './operations/merge.ts'
export { jsonRefPipe as pipe } from './operations/ref.ts'

const jsonRoot: typeof jsonRef = (source) => jsonRef(source)

export const json = Object.assign(jsonRoot, {
  arrayDelete: jsonArrayDelete,
  arrayPush: jsonArrayPush,
  arraySet: jsonArraySet,
  build: jsonBuild,
  coalesce: jsonCoalesce,
  merge: jsonMerge,
  pipe: jsonRefPipe,
})

export type { SQLJSONRef, SQLJSONRefPipeFn } from './operations/ref.ts'
export type SQLJSONRefAPI = typeof json
