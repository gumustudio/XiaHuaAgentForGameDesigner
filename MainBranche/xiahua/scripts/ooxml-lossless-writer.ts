import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cjs = require('./ooxml-lossless-writer.cjs')

export interface OoxmlCellUpdate {
  readonly row: number // 1-based Excel row
  readonly col: number // 1-based Excel column
  readonly value: string | number | boolean | Date | { readonly formula: string; readonly result?: string | number | boolean } | null
}

export interface OoxmlAppendRow {
  readonly row: number // 1-based Excel row
  readonly totalCols?: number
  readonly fields: readonly { readonly col: number; readonly value: OoxmlCellUpdate['value'] }[]
}

export interface OoxmlCloneRow {
  readonly row: number // 1-based target Excel row
  readonly templateRow: number // 1-based template Excel row
  readonly totalCols?: number
  readonly overrides: readonly { readonly col: number; readonly value: OoxmlCellUpdate['value'] }[]
}

export interface OoxmlSheetPatchPlan {
  readonly sheetName: string
  readonly cellUpdates?: readonly OoxmlCellUpdate[]
  readonly appendRows?: readonly OoxmlAppendRow[]
  readonly cloneRows?: readonly OoxmlCloneRow[]
  readonly rowHeights?: readonly { readonly row: number; readonly heightPt: number | null; readonly hidden?: boolean }[]
  readonly styleTemplateRow?: number
}

export const applyLosslessOoxmlPatch: (
  sourcePath: string,
  outputPath: string,
  sheetPlans: readonly OoxmlSheetPatchPlan[],
) => { changed: boolean; byteLength: number } = cjs.applyLosslessOoxmlPatch

export const inspectOoxmlParts: (filePath: string) => {
  parts: string[]
  entries: Array<{ name: string; crc: number; compressedSize: number; uncompressedSize: number; method: number }>
  readText: (part: string) => string | null
  readBuffer: (part: string) => Buffer | null
} = cjs.inspectOoxmlParts

export const translateFormulaReferences: (formula: string, deltaRow: number, deltaCol: number) => string =
  cjs.translateFormulaReferences
