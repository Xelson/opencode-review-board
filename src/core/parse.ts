import { parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs"
import type { ParsedReviewFile, ReviewFile } from "./types"

const FNV_PRIME = 0x01000193
const FNV_OFFSET = 0x811c9dc5

/**
 * Highlighted diffs are cached by `cacheKey` in the diff worker pool. It has to cover both sides
 * of the patch: branch and working diffs end at the same new-side blob, so a new-side id (the
 * viewed key) made them share one cache entry and a mode switch painted the old hunks with the
 * new line numbers.
 */
function patchCacheKey(patch: string) {
  let first = FNV_OFFSET
  let second = 0x9e3779b9
  for (let index = 0; index < patch.length; index++) {
    const code = patch.charCodeAt(index)
    first = Math.imul(first ^ code, FNV_PRIME)
    second = Math.imul(second ^ (code + index), 0x85ebca6b)
  }
  return `p${patch.length.toString(36)}-${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`
}

export function parseReviewFile(file: ReviewFile): ParsedReviewFile | undefined {
  try {
    const parsed = parsePatchFiles(file.patch).flatMap((patch) => patch.files)
    const diff = parsed.find((item) => item.name === file.path || item.prevName === file.prevPath) ?? parsed[0]
    if (!diff) return
    diff.name = file.path
    diff.cacheKey = patchCacheKey(file.patch)
    const plain =
      /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|composer\.lock|Cargo\.lock)$/.test(file.path) ||
      file.patch.length > 24_000
    if (plain) diff.lang = "text"
    return { ...file, fileDiff: diff }
  } catch {
    return
  }
}

export function parseReviewFiles(files: ReviewFile[]) {
  return files
    .map(parseReviewFile)
    .filter((file): file is ParsedReviewFile => !!file)
}

export function diffStats(diff: FileDiffMetadata) {
  let additions = 0
  let deletions = 0
  for (const hunk of diff.hunks) {
    additions += hunk.additionLines
    deletions += hunk.deletionLines
  }
  return { additions, deletions }
}

export function fileStatus(diff: FileDiffMetadata) {
  if (diff.type === "new") return "added" as const
  if (diff.type === "deleted") return "deleted" as const
  if (diff.type === "rename-pure" || diff.type === "rename-changed") return "renamed" as const
  return "modified" as const
}
