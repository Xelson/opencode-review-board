import { Plugin } from "@opencode/plugin"
import { randomUUID } from "node:crypto"
import { execFile, execFileSync } from "node:child_process"
import { watch, type FSWatcher } from "node:fs"
import { isAbsolute, join, relative, resolve } from "node:path"
import { ReviewRpc } from "../rpc"
import { loadReview } from "./git"
import { formatThread, loadState, mutateState } from "./store"
import { tokenizePatch } from "./tokens"
import type { ReviewSettings, ReviewThread, ThreadMessage } from "../core/types"

const DEFAULT_MODE = "branch" as const

function normalizePath(value: string) {
  return value.replace(/\\/g, "/").replace(/^\.\//, "")
}

function isGitPath(path: string) {
  return path === ".git" || path.startsWith(".git/") || path.includes("/.git/")
}

/** Paths in the working tree that Git considers changed; this also applies .gitignore. */
function changedPaths(repo: string) {
  return new Promise<Set<string>>((resolve, reject) => {
    execFile(
      "git",
      ["status", "--porcelain", "-z", "--untracked-files=all"],
      { cwd: repo, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error && !stdout) {
          reject(error)
          return
        }

        const changed = new Set<string>()
        const tokens = stdout.split("\0").filter(Boolean)

        for (let index = 0; index < tokens.length; index++) {
          const entry = tokens[index]
          const path = normalizePath(entry.slice(3))
          if (path) changed.add(path)

          if (entry[0] === "R" || entry[0] === "C") {
            index++
            const previous = normalizePath(tokens[index] ?? "")
            if (previous) changed.add(previous)
          }
        }

        resolve(changed)
      },
    )
  })
}

function threadMessage(author: ThreadMessage["author"], text: string): ThreadMessage {
  return { id: randomUUID(), author, text, createdAt: Date.now() }
}

function reviewID(directory: string, mode: string) {
  return `${directory}:${mode}`
}

function textContent(content: string) {
  return { content }
}

export default Plugin.define({
  id: "review-board",
  async setup(ctx) {
    const store = ctx.storage as unknown as {
      get(key: string): Promise<unknown>
      set(key: string, value: unknown): Promise<void>
    }

    // The last snapshot of each review, so token requests find the patch without running
    // `git diff` again on every scroll.
    const snapshotCache = new Map<string, Awaited<ReturnType<typeof loadReview>>>()
    const snapshotKey = (repo: string, mode: string, base: string) => `${repo}\0${mode}\0${base}`
    const rememberSnapshot = (
      repo: string,
      mode: string,
      base: string,
      snapshot: Awaited<ReturnType<typeof loadReview>>,
    ) => {
      snapshotCache.delete(snapshotKey(repo, mode, base))
      snapshotCache.set(snapshotKey(repo, mode, base), snapshot)
      if (mode === "comments") {
        const branchKey = snapshotKey(repo, "branch", base)
        snapshotCache.delete(branchKey)
        snapshotCache.set(branchKey, snapshot)
      }
      while (snapshotCache.size > 12) {
        const oldest = snapshotCache.keys().next().value
        if (oldest === undefined) break
        snapshotCache.delete(oldest)
      }
    }

    const rpc = await ctx.rpc.register(ReviewRpc, {
      async load(input: any, context) {
        const repo = input.repo ?? ctx.location.directory
        const comments = input.mode === "comments"
        const snapshot = await loadReview({
          repo,
          mode: comments ? "branch" : (input.mode as "working" | "branch" | undefined),
          base: input.base as string | undefined,
        })
        rememberSnapshot(repo, (input.mode as string) ?? "branch", (input.base as string) ?? "", snapshot)
        ensureWatch(snapshot.repo)
        const state = await loadState(store, snapshot.id)
        if (!comments) return { snapshot, ...state }

        // "With comments" reads the branch diff but shows the threads from both reviews:
        // comments left while reviewing the working tree belong to the working review state.
        const workingID = reviewID(snapshot.repo, "working")
        const working = await loadState(store, workingID)
        const threadReview: Record<string, string> = {}
        for (const thread of state.threads) threadReview[thread.id] = snapshot.id
        for (const thread of working.threads) threadReview[thread.id] = workingID
        return {
          snapshot: { ...snapshot, mode: "comments" as const },
          threads: [...state.threads, ...working.threads],
          viewed: state.viewed,
          settings: state.settings,
          threadReview,
        }
      },

      async state(input: any) {
        return loadState(store, input.reviewID)
      },

      async tokens(input: any) {
        const repo = input.repo as string
        const mode = input.mode as string
        const base = (input.base as string) ?? ""
        const snapshot =
          snapshotCache.get(snapshotKey(repo, mode, base)) ??
          snapshotCache.get(snapshotKey(repo, mode === "working" ? "working" : "branch", base))
        let current = snapshot
        if (!current) {
          current = await loadReview({
            repo,
            mode: mode === "working" ? "working" : "branch",
            base: base || undefined,
          })
          rememberSnapshot(repo, mode, base, current)
        }
        const file = current.files.find((item) => item.path === input.path)
        if (!file) return { lines: [] }
        const theme = input.theme === "light" ? "light" : "dark"
        const result = await tokenizePatch(file.patch, file.path, theme)
        return { viewedKey: file.viewedKey, theme, lines: result.lines, fg: result.fg }
      },

      async viewedSet(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          if (input.viewed) state.viewed[input.path] = input.key
          else delete state.viewed[input.path]
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async viewedSetMany(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          state.viewed = { ...(input.viewed as Record<string, string>) }
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async threadCreate(input: any) {
        const thread: ReviewThread = {
          id: randomUUID(),
          file: input.file,
          side: input.side as "additions" | "deletions",
          line: input.line,
          anchor: {
            viewedKey: input.viewedKey,
            ...(input.lineText ? { lineText: input.lineText } : {}),
          },
          status: "open",
          messages: [threadMessage((input.author as "user" | "agent") ?? "user", input.text)],
          createdAt: Date.now(),
        }
        await mutateState(store, input.reviewID, (state) => {
          state.threads.push(thread)
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { thread }
      },

      async threadReply(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          const thread = state.threads.find((item) => item.id === input.threadID)
          if (!thread) return
          thread.messages.push(threadMessage((input.author as "user" | "agent") ?? "user", input.text))
          if (thread.status === "resolved") {
            thread.status = "open"
            thread.resolvedAt = undefined
            thread.resolvedBy = undefined
          }
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async threadResolve(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          const thread = state.threads.find((item) => item.id === input.threadID)
          if (!thread) return
          thread.status = "resolved"
          thread.resolvedAt = Date.now()
          thread.resolvedBy = (input.by as "user" | "agent") ?? "user"
          if (input.note) thread.messages.push(threadMessage("system", input.note))
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async threadReopen(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          const thread = state.threads.find((item) => item.id === input.threadID)
          if (!thread) return
          thread.status = "open"
          thread.resolvedAt = undefined
          thread.resolvedBy = undefined
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async threadDelete(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          state.threads = state.threads.filter((thread) => thread.id !== input.threadID)
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },

      async settingsSet(input: any) {
        await mutateState(store, input.reviewID, (state) => {
          state.settings = { ...state.settings, ...(input.settings as Partial<ReviewSettings>) }
        })
        await rpc.events.emit("changed", { reviewID: input.reviewID })
        return { ok: true }
      },
    })

    const watchers = new Map<string, () => void>()

    /**
     * Reload the panel after Git-visible working tree edits. Git status does the .gitignore
     * parsing (including nested and global ignores), so no path patterns live here.
     */
    function ensureWatch(repo: string) {
      if (watchers.has(repo)) return
      const fsWatchers: FSWatcher[] = []
      const pending = new Set<string>()
      let timer: ReturnType<typeof setTimeout> | undefined

      const emit = (mode: "working" | "branch" | "both") => {
        if (mode !== "branch") {
          void rpc.events.emit("changed", { reviewID: reviewID(repo, "working"), files: true })
        }
        if (mode !== "working") {
          void rpc.events.emit("changed", { reviewID: reviewID(repo, "branch"), files: true })
        }
      }

      const flush = async () => {
        timer = undefined
        const paths = [...pending]
        pending.clear()
        if (!paths.length) return
        if (paths.includes(".")) {
          emit("both")
          return
        }

        const candidates = paths.filter((path) => path && !isGitPath(path))
        if (!candidates.length) return

        try {
          const changed = await changedPaths(repo)
          const relevant = candidates.some(
            (path) => changed.has(path) || [...changed].some((item) => item.startsWith(`${path}/`)),
          )
          if (relevant) emit("both")
        } catch {
          emit("both")
        }
      }

      const normalize = (value: string) => {
        const normalized = normalizePath(value)
        return isAbsolute(normalized) ? normalizePath(relative(repo, normalized)) : normalized
      }

      const schedule = (filename?: string | Buffer | null) => {
        const path =
          filename == null || filename === "" ? "." : normalize(String(filename)).replace(/\/+$/, "")
        if (path && !path.startsWith("..")) pending.add(path)
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => void flush(), 250)
      }

      const addRefWatcher = (path: string, recursive = false) => {
        try {
          const watcher = watch(path, recursive ? { recursive: true } : {}, () => {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = undefined
              emit("both")
            }, 250)
          })
          watcher.on("error", () => {})
          fsWatchers.push(watcher)
        } catch {}
      }

      try {
        const watcher = watch(repo, { recursive: true }, (_event, filename) => schedule(filename))
        watcher.on("error", () => {})
        fsWatchers.push(watcher)
      } catch {}

      try {
        const gitDir = resolve(
          repo,
          execFileSync("git", ["rev-parse", "--git-dir"], { cwd: repo, encoding: "utf8" }).trim(),
        )
        const commonDir = resolve(
          repo,
          execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: repo, encoding: "utf8" }).trim(),
        )
        addRefWatcher(join(gitDir, "HEAD"))
        addRefWatcher(join(commonDir, "refs"), true)
        addRefWatcher(join(commonDir, "packed-refs"))
      } catch {}

      watchers.set(repo, () => {
        if (timer) clearTimeout(timer)
        for (const watcher of fsWatchers) watcher.close()
      })
    }

    const toolRegistration = await ctx.tool.transform((editor) => {
      editor.namespace({ name: "review", description: "Review board comments and resolutions" })

      editor.add({
        name: "pending",
        description: "List open review comments for the current repository. Call this before changing code that was reviewed.",
        input: {
          type: "object",
          properties: {
            mode: { type: "string", enum: ["working", "branch"] },
            reviewID: { type: "string" },
          },
          additionalProperties: false,
        },
        options: { namespace: "review", codemode: true },
        async execute(input, context) {
          const mode = (input as { mode?: string }).mode ?? DEFAULT_MODE
          const explicit = (input as { reviewID?: string }).reviewID
          const id = explicit ?? reviewID(ctx.location.directory, mode)
          const state = await loadState(store, id)
          const open = state.threads.filter((thread) => thread.status === "open")
          if (!open.length) return textContent(`reviewID: ${id}\nNo open review comments.`)
          return textContent(`reviewID: ${id}\nOpen review comments:\n\n${open.map(formatThread).join("\n\n")}`)
        },
      })

      editor.add({
        name: "comment",
        description: "Add a review comment to a file line, so the user sees it in the review board.",
        input: {
          type: "object",
          properties: {
            file: { type: "string" },
            line: { type: "number" },
            side: { type: "string", enum: ["additions", "deletions"] },
            text: { type: "string" },
            mode: { type: "string", enum: ["working", "branch"] },
            reviewID: { type: "string" },
          },
          required: ["file", "line", "text"],
          additionalProperties: false,
        },
        options: { namespace: "review", codemode: true },
        async execute(input) {
          const value = input as {
            file: string
            line: number
            side?: "additions" | "deletions"
            text: string
            mode?: string
            reviewID?: string
          }
          const mode = value.mode ?? DEFAULT_MODE
          const repo = value.reviewID?.includes(":")
            ? value.reviewID.slice(0, value.reviewID.lastIndexOf(":"))
            : ctx.location.directory
          const snapshot = await loadReview({ repo, mode: mode as "working" | "branch" })
          const file = snapshot.files.find((item) => item.path === value.file)
          if (!file) return textContent(`File not found in ${mode} changes: ${value.file}`)
          const id = value.reviewID ?? snapshot.id
          const thread: ReviewThread = {
            id: randomUUID(),
            file: value.file,
            side: value.side ?? "additions",
            line: value.line,
            anchor: { viewedKey: file.viewedKey },
            status: "open",
            messages: [threadMessage("agent", value.text)],
            createdAt: Date.now(),
          }
          await mutateState(store, id, (state) => {
            state.threads.push(thread)
          })
          await rpc.events.emit("changed", { reviewID: id })
          return textContent(`Added comment ${thread.id} to ${value.file}:${value.line}.`)
        },
      })

      editor.add({
        name: "reply",
        description: "Reply to an existing review comment as the agent.",
        input: {
          type: "object",
          properties: {
            reviewID: { type: "string" },
            threadID: { type: "string" },
            text: { type: "string" },
          },
          required: ["threadID", "text"],
          additionalProperties: false,
        },
        options: { namespace: "review", codemode: true },
        async execute(input) {
          const value = input as { reviewID?: string; threadID: string; text: string }
          const id = value.reviewID ?? reviewID(ctx.location.directory, DEFAULT_MODE)
          await mutateState(store, id, (state) => {
            const thread = state.threads.find((item) => item.id === value.threadID)
            if (!thread) return
            thread.messages.push(threadMessage("agent", value.text))
            if (thread.status === "resolved") {
              thread.status = "open"
              thread.resolvedAt = undefined
              thread.resolvedBy = undefined
            }
          })
          await rpc.events.emit("changed", { reviewID: id })
          return textContent(`Replied to ${value.threadID}.`)
        },
      })

      editor.add({
        name: "resolve",
        description:
          "Resolve a review comment after fixing it. This prompts the user for explicit approval; never claim the comment is resolved before the user approves.",
        input: {
          type: "object",
          properties: {
            reviewID: { type: "string" },
            threadID: { type: "string" },
            note: { type: "string" },
          },
          required: ["threadID"],
          additionalProperties: false,
        },
        options: { namespace: "review", codemode: true },
        async execute(input, context) {
          const value = input as { reviewID?: string; threadID: string; note?: string }
          const id = value.reviewID ?? reviewID(ctx.location.directory, DEFAULT_MODE)

          await ctx.permission.assert({
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.messageID, id: context.id },
            action: "review.resolve",
            resources: [value.threadID],
          })

          await mutateState(store, id, (state) => {
            const thread = state.threads.find((item) => item.id === value.threadID)
            if (!thread) return
            thread.status = "resolved"
            thread.resolvedAt = Date.now()
            thread.resolvedBy = "agent"
            if (value.note) thread.messages.push(threadMessage("system", value.note))
          })
          await rpc.events.emit("changed", { reviewID: id })
          return textContent(`Resolved ${value.threadID} with the user's approval.`)
        },
      })
    })

    const contextHook = await ctx.session.hook("context", async (event) => {
      const id = reviewID(ctx.location.directory, DEFAULT_MODE)
      const state = await loadState(store, id)
      const open = state.threads.filter((thread) => thread.status === "open")
      if (!open.length) return
      event.system.push({
        type: "text",
        text: `The user left review comments in the Review Board. They are not resolved yet. Read them before editing the affected files, reply with the review_reply tool, and resolve only with the user's explicit approval via review_resolve.\n\nreviewID: ${id}\n\n${open.map(formatThread).join("\n\n")}`,
      })
    })

    return async () => {
      for (const close of watchers.values()) close()
      watchers.clear()
      await contextHook.dispose()
      await toolRegistration.dispose()
      await rpc.dispose()
    }
  },
})
