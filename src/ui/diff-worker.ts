import DiffWorker from "@pierre/diffs/worker/worker.js?worker&inline"
import { getOrCreateWorkerPoolSingleton } from "@pierre/diffs/worker"
import type { WorkerPoolManager } from "@pierre/diffs/worker"

let pool: WorkerPoolManager | undefined

/**
 * One worker pool for every review panel in the window. Keeping syntax
 * highlighting off the main thread is what makes a 600-file review scroll
 * without long tasks.
 */
export function diffWorkerPool() {
  pool ??= getOrCreateWorkerPoolSingleton({
    poolOptions: {
      workerFactory: () => new DiffWorker(),
      mainThreadMaxCharacters: 12_000,
    },
    highlighterOptions: {
      langs: [
        "typescript",
        "tsx",
        "javascript",
        "jsx",
        "json",
        "jsonc",
        "markdown",
        "mdx",
        "css",
        "scss",
        "html",
        "vue",
        "svelte",
        "python",
        "go",
        "rust",
        "java",
        "kotlin",
        "swift",
        "ruby",
        "php",
        "c",
        "cpp",
        "csharp",
        "yaml",
        "toml",
        "bash",
        "sql",
        "graphql",
        "diff",
      ],
    },
  })
  return pool
}
