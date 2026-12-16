import type { FileDiffMetadata } from "@pierre/diffs"

/**
 * "comments" is a view of the branch review: the branch diff narrowed to files that have
 * comments, with the threads from both the branch and the working-tree reviews.
 */
export type DiffMode = "working" | "branch" | "comments"

export type FileStatus = "added" | "deleted" | "modified" | "renamed"

export type ReviewSide = "deletions" | "additions"

export interface ReviewFile {
  /** Stable id for the lifetime of the review. The path is enough today. */
  id: string
  path: string
  prevPath?: string
  status: FileStatus
  additions: number
  deletions: number
  /** Raw one-file git patch. */
  patch: string
  /**
   * Content key for the new side. Viewed is invalidated when this changes.
   * Git blob id when the patch carries one, otherwise a hash of the patch.
   */
  viewedKey: string
}

export interface ReviewBaseOption {
  ref: string
  /** "parent" = a branch whose tip is already contained in this branch, nearest first. */
  group: "default" | "parent" | "other"
}

export interface ReviewSnapshot {
  id: string
  mode: DiffMode
  repo: string
  base: string
  head: string
  /** Ref the branch diff was computed against, e.g. origin/supatest. */
  baseRef?: string
  /** True when branch mode also includes uncommitted working-tree changes. */
  dirty?: boolean
  /** Remote branches that can be used as a branch-diff base, grouped for the menu. */
  baseOptions?: ReviewBaseOption[]
  files: ReviewFile[]
}

export interface ParsedReviewFile extends ReviewFile {
  fileDiff: FileDiffMetadata
}

export type ThreadStatus = "open" | "resolved" | "stale"

export interface ThreadMessage {
  id: string
  author: "user" | "agent" | "system"
  text: string
  createdAt: number
}

export interface ThreadAnchor {
  viewedKey: string
  lineText?: string
}

export interface ReviewThread {
  id: string
  file: string
  side: ReviewSide
  line: number
  anchor: ThreadAnchor
  status: ThreadStatus
  messages: ThreadMessage[]
  createdAt: number
  resolvedAt?: number
  resolvedBy?: "user" | "agent"
}

export interface ReviewViewed {
  [path: string]: string
}

export type TreeView = "tree" | "flat"
export type TreeDensity = "compact" | "default" | "relaxed"

export interface ReviewSettings {
  treeView: TreeView
  treeDensity: TreeDensity
  groupViewed: boolean
  wrap: boolean
}

export const DEFAULT_SETTINGS: ReviewSettings = {
  treeView: "tree",
  treeDensity: "compact",
  groupViewed: true,
  wrap: false,
}

export interface ReviewData {
  snapshot: ReviewSnapshot
  threads: ReviewThread[]
  viewed: ReviewViewed
  settings: ReviewSettings
}
