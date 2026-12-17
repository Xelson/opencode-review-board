import {
  DEFAULT_THEMES,
  getFiletypeFromFileName,
  getSharedHighlighter,
  type DiffsHighlighter,
  type ThemedToken,
} from "@pierre/diffs"

/** A syntax-highlighted diff line is a list of `[text, color, style]` runs. Style: 1 italic, 2 bold. */
export type TokenRun = [text: string, color: string, style: number]

export interface PatchRow {
  kind: "context" | "add" | "del"
  oldLine: number
  newLine: number
  text: string
}

export interface PatchHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  rows: PatchRow[]
}

/**
 * Splits a unified git patch into hunks of typed rows. Kept in step with `gui/model.js`'s
 * `parsePatch`: token lines are indexed by the same row order.
 */
export function parsePatchRows(patch: string): PatchHunk[] {
  const hunks: PatchHunk[] = []
  let hunk: PatchHunk | undefined
  let oldLine = 0
  let newLine = 0

  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (line.startsWith("@@ ")) {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (!match) continue
      oldLine = Number(match[1])
      newLine = Number(match[3])
      hunk = {
        oldStart: oldLine,
        oldCount: match[2] === undefined ? 1 : Number(match[2]),
        newStart: newLine,
        newCount: match[4] === undefined ? 1 : Number(match[4]),
        rows: [],
      }
      hunks.push(hunk)
      continue
    }
    if (!hunk) continue
    const mark = line[0]
    if (mark === " ") {
      hunk.rows.push({ kind: "context", oldLine, newLine, text: line.slice(1) })
      oldLine++
      newLine++
    } else if (mark === "-") {
      hunk.rows.push({ kind: "del", oldLine, newLine: 0, text: line.slice(1) })
      oldLine++
    } else if (mark === "+") {
      hunk.rows.push({ kind: "add", oldLine: 0, newLine, text: line.slice(1) })
      newLine++
    }
    // "\ No newline at end of file" and anything else is skipped.
  }

  return hunks
}

let highlighterPromise: Promise<DiffsHighlighter> | undefined

function highlighter() {
  highlighterPromise ??= getSharedHighlighter({
    themes: [DEFAULT_THEMES.dark, DEFAULT_THEMES.light],
    langs: [],
  })
  return highlighterPromise
}

interface CachedTokens {
  lines: (TokenRun[] | null)[]
  fg?: string
}

const CACHE_LIMIT = 64
const tokenCache = new Map<string, CachedTokens>()

function runs(tokens: ThemedToken[], fallback: string): TokenRun[] {
  const result: TokenRun[] = []
  for (const token of tokens) {
    const content = token.content
    if (!content) continue
    const color = token.color ?? fallback
    const style = token.fontStyle ?? 0
    const last = result[result.length - 1]
    if (last && last[1] === color && last[2] === style) last[0] += content
    else result.push([content, color, style])
  }
  return result
}

async function tokenizeLines(hl: DiffsHighlighter, text: string, lang: string, theme: string, fallback: string) {
  if (text === "") return { lines: [[]] as TokenRun[][], fg: fallback }
  const result = hl.codeToTokens(text, { lang, theme })
  return { lines: result.tokens.map((line) => runs(line, fallback)), fg: result.fg ?? fallback }
}

/**
 * Tokens for every diff row of a file, in `parsePatchRows` order. Lines that cannot be
 * highlighted are `null` and render as plain text on the panel.
 */
export async function tokenizePatch(patch: string, path: string, themeName: "dark" | "light") {
  const hunks = parsePatchRows(patch)
  const totalRows = hunks.reduce((sum, hunk) => sum + hunk.rows.length, 0)
  const empty: CachedTokens = { lines: new Array(totalRows).fill(null) }
  if (!totalRows) return empty

  const theme = DEFAULT_THEMES[themeName]
  const cacheKey = `${themeName}\0${path}\0${patch.length}\0${hash(patch)}`
  const cached = tokenCache.get(cacheKey)
  if (cached) return cached

  let lang = "text"
  try {
    lang = getFiletypeFromFileName(path)
  } catch {}
  if (!lang || lang === "text" || lang === "ansi") {
    tokenCache.set(cacheKey, empty)
    return empty
  }

  try {
    const hl = await highlighter()
    try {
      await hl.loadLanguages([lang])
    } catch {}

    const lines: (TokenRun[] | null)[] = new Array(totalRows).fill(null)
    let fg = themeName === "dark" ? "#fafafa" : "#0a0a0a"
    let cursor = 0

    for (const hunk of hunks) {
      const oldIndexes: number[] = []
      const newIndexes: number[] = []
      let oldText = ""
      let newText = ""
      const firstRow = cursor

      for (let index = 0; index < hunk.rows.length; index++) {
        const row = hunk.rows[index]
        if (row.kind !== "add") {
          oldIndexes.push(index)
          oldText += (oldText === "" ? "" : "\n") + row.text
        }
        if (row.kind !== "del") {
          newIndexes.push(index)
          newText += (newText === "" ? "" : "\n") + row.text
        }
      }

      let oldLines: TokenRun[][] | null = null
      let newLines: TokenRun[][] | null = null
      try {
        if (oldIndexes.length) {
          const result = await tokenizeLines(hl, oldText, lang, theme, fg)
          if (result.fg) fg = result.fg
          oldLines = result.lines
        }
      } catch {
        oldLines = null
      }
      try {
        if (newIndexes.length) {
          const result = await tokenizeLines(hl, newText, lang, theme, fg)
          if (result.fg) fg = result.fg
          newLines = result.lines
        }
      } catch {
        newLines = null
      }

      let oldCursor = 0
      let newCursor = 0
      for (let index = 0; index < hunk.rows.length; index++) {
        const row = hunk.rows[index]
        const rowIndex = firstRow + index
        if (row.kind === "del") {
          if (oldLines && oldLines.length === oldIndexes.length) lines[rowIndex] = oldLines[oldCursor] ?? null
          oldCursor++
        } else {
          if (newLines && newLines.length === newIndexes.length) lines[rowIndex] = newLines[newCursor] ?? null
          newCursor++
          if (row.kind === "context") oldCursor++
        }
      }
      cursor += hunk.rows.length
    }

    const value: CachedTokens = { lines, fg }
    tokenCache.set(cacheKey, value)
    while (tokenCache.size > CACHE_LIMIT) {
      const oldest = tokenCache.keys().next().value
      if (oldest === undefined) break
      tokenCache.delete(oldest)
    }
    return value
  } catch {
    return empty
  }
}

function hash(text: string) {
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ (code + index), 0x85ebca6b)
  }
  return `${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`
}
