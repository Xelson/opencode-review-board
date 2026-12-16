import type { ReviewThread } from "./types"

export interface FileCommentState {
  /** Threads that still need attention (open or stale). */
  unresolved: number
  resolved: number
}

/** Comment counts per file, used by the "With comments" view. */
export function commentStates(threads: ReviewThread[]) {
  const states = new Map<string, FileCommentState>()
  for (const thread of threads) {
    const state = states.get(thread.file) ?? { unresolved: 0, resolved: 0 }
    if (thread.status === "resolved") state.resolved++
    else state.unresolved++
    states.set(thread.file, state)
  }
  return states
}
