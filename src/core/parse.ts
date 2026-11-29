import { parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs"
import type { ParsedReviewFile, ReviewFile } from "./types"

export function parseReviewFile(file: ReviewFile): ParsedReviewFile | undefined {
  try {
    const parsed = parsePatchFiles(file.patch).flatMap((patch) => patch.files)
    const diff = parsed.find((item) => item.name === file.path || item.prevName === file.prevPath) ?? parsed[0]
    if (!diff) return
    diff.name = file.path
    diff.cacheKey = file.viewedKey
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
