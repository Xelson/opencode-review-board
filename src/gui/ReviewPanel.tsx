import { createEffect, createSignal, onCleanup, onMount, untrack } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { MountedSession } from "@opencode/plugin/gui"
import { ReviewBoard } from "../ui/ReviewBoard"
import type { ReviewUi } from "../ui/ui"
import type { CommentDraft } from "../ui/DiffStream"
import { parseReviewFiles } from "../core/parse"
import type {
  DiffMode,
  ParsedReviewFile,
  ReviewSettings,
  ReviewSnapshot,
  ReviewThread,
  ReviewViewed,
} from "../core/types"
import { ReviewRpc } from "../rpc"

interface ReviewPanelProps {
  ctx: Context
  session: MountedSession
  fullscreen?: boolean
  onClose?(): void
}

interface Loaded {
  snapshot: ReviewSnapshot
  threads: ReviewThread[]
  viewed: ReviewViewed
  settings: ReviewSettings
}

const CACHE_LIMIT = 8
const loadedCache = new Map<string, Loaded>()

function rememberLoaded(key: string, value: Loaded) {
  loadedCache.delete(key)
  loadedCache.set(key, value)
  while (loadedCache.size > CACHE_LIMIT) {
    const oldest = loadedCache.keys().next().value
    if (oldest === undefined) break
    loadedCache.delete(oldest)
  }
}

function findLoaded(repos: string[], mode: DiffMode) {
  for (const repo of repos) {
    const value = loadedCache.get(`${repo}:${mode}`)
    if (value) return value
  }
  return undefined
}

export function ReviewPanel(props: ReviewPanelProps) {
  const repoCandidates = () =>
    [
      props.session.directory,
      props.session.listedProject?.worktree,
      props.session.project?.worktree,
    ].filter((value, index, all): value is string => !!value && all.indexOf(value) === index)

  const repo = () => repoCandidates()[0] ?? props.session.directory
  const modeStorageKey = () => `review-board:mode:${repo()}`
  const readMode = (): DiffMode => {
    try {
      return sessionStorage.getItem(modeStorageKey()) === "working" ? "working" : "branch"
    } catch {
      return "branch"
    }
  }

  const [mode, setMode] = createSignal<DiffMode>(readMode())
  const cached = findLoaded(repoCandidates(), mode())
  const initialFiles = cached ? parseReviewFiles(cached.snapshot.files) : []

  const storedSelected = (id: string | undefined, files: ParsedReviewFile[]) => {
    if (!id) return files[0]?.path
    try {
      const path = sessionStorage.getItem(`review-board:selected:${id}`)
      return path && files.some((file) => file.path === path) ? path : files[0]?.path
    } catch {
      return files[0]?.path
    }
  }

  const [snapshot, setSnapshot] = createSignal<ReviewSnapshot | undefined>(cached?.snapshot)
  const [files, setFiles] = createSignal<ParsedReviewFile[]>(initialFiles)
  const [threads, setThreads] = createSignal<ReviewThread[]>(cached?.threads ?? [])
  const [viewed, setViewed] = createSignal<ReviewViewed>(cached?.viewed ?? {})
  const [settings, setSettings] = createSignal<ReviewSettings>(
    cached?.settings ?? {
      treeView: "tree",
      treeDensity: "compact",
      groupViewed: true,
      wrap: false,
    },
  )
  const [selected, setSelected] = createSignal<string | undefined>(
    storedSelected(cached?.snapshot.id, initialFiles),
  )
  const [loading, setLoading] = createSignal(!cached)
  const [error, setError] = createSignal<string>()
  let unsubscribe: (() => void) | undefined

  const reviewID = () => snapshot()?.id
  const scrollKey = () => (reviewID() ? `${reviewID()}${props.fullscreen ? ":fullscreen" : ""}` : undefined)

  const formatError = (cause: unknown) => {
    if (cause instanceof Error) return cause.message
    if (typeof cause === "string") return cause
    if (cause && typeof cause === "object") {
      const value = cause as { message?: unknown; type?: unknown; data?: unknown }
      if (typeof value.message === "string") return value.message
      if (typeof value.type === "string") return value.type
      try {
        return JSON.stringify(cause, null, 2)
      } catch {}
    }
    return String(cause)
  }

  const rpc = () => props.ctx.client.rpc(ReviewRpc)

  const openFullscreen = () => {
    if (props.fullscreen) return
    props.ctx.dialogs.open((dialog) => (
      <div class="rb-fullscreen">
        <ReviewPanel ctx={props.ctx} session={props.session} fullscreen onClose={dialog.close} />
      </div>
    ))
  }

  const apply = (value: Loaded) => {
    setError(undefined)
    setSnapshot(value.snapshot)
    const parsed = parseReviewFiles(value.snapshot.files)
    setFiles(parsed)
    setThreads(value.threads)
    setViewed(value.viewed)
    setSettings(value.settings)
    setSelected((current) => {
      if (current && parsed.some((file) => file.path === current)) return current
      return storedSelected(value.snapshot.id, parsed)
    })
  }

  const selectFile = (path: string) => {
    setSelected(path)
    const id = reviewID()
    if (!id) return
    try {
      sessionStorage.setItem(`review-board:selected:${id}`, path)
    } catch {}
  }

  let loadSeq = 0

  const load = async (options: { silent?: boolean } = {}) => {
    const silent = options.silent === true
    const requestedMode = mode()
    const seq = ++loadSeq
    if (!silent) {
      setLoading(true)
      setError(undefined)
    }
    try {
      let value: Loaded | undefined
      let loadedRepo: string | undefined
      let lastError: unknown
      for (const repo of repoCandidates()) {
        try {
          value = (await rpc().load({ repo, mode: requestedMode })) as Loaded
          loadedRepo = repo
          break
        } catch (cause) {
          lastError = cause
        }
      }
      if (!value) throw lastError
      if (seq === loadSeq) {
        if (loadedRepo) rememberLoaded(`${loadedRepo}:${requestedMode}`, value)
        apply(value)
      }
    } catch (cause) {
      if (!silent && seq === loadSeq) setError(formatError(cause))
    } finally {
      if (!silent) setLoading(false)
    }
  }

  const refreshState = async () => {
    const id = reviewID()
    if (!id) return
    try {
      const value = (await rpc().state({ reviewID: id })) as {
        threads: ReviewThread[]
        viewed: ReviewViewed
        settings: ReviewSettings
      }
      setThreads(value.threads)
      setViewed(value.viewed)
      setSettings(value.settings)
      const key = repoCandidates()
        .map((repo) => `${repo}:${mode()}`)
        .find((candidate) => loadedCache.has(candidate))
      if (key) {
        const cached = loadedCache.get(key)
        if (cached) loadedCache.set(key, { ...cached, threads: value.threads, viewed: value.viewed, settings: value.settings })
      }
    } catch {}
  }

  const subscribe = () => {
    unsubscribe?.()
    try {
      unsubscribe = rpc().events.on("changed", (event) => {
        if (event.data.reviewID !== reviewID()) return
        if (event.data.files) void load({ silent: true })
        else void refreshState()
      })
    } catch {}
  }

  createEffect(() => {
    const directory = repo()
    if (!directory) return
    untrack(() => {
      setSelected(undefined)
      const value = findLoaded(repoCandidates(), mode())
      if (value) {
        apply(value)
        setLoading(false)
        void load({ silent: true })
      } else {
        void load()
      }
    })
  })

  createEffect(() => {
    if (!reviewID()) return
    subscribe()
  })

  onCleanup(() => unsubscribe?.())

  const changeMode = (next: DiffMode) => {
    setMode(next)
    try {
      sessionStorage.setItem(modeStorageKey(), next)
    } catch {}
    setSelected(undefined)
    const value = findLoaded(repoCandidates(), next)
    if (value) {
      apply(value)
      setLoading(false)
      void load({ silent: true })
    } else {
      void load()
    }
  }

  const toggleViewed = (path: string) => {
    const file = files().find((item) => item.path === path)
    const id = reviewID()
    if (!file || !id) return
    const nextViewed = viewed()[path] !== file.viewedKey
    setViewed((current) => {
      const next = { ...current }
      if (nextViewed) next[path] = file.viewedKey
      else delete next[path]
      return next
    })
    void rpc()
      .viewedSet({ reviewID: id, path, key: file.viewedKey, viewed: nextViewed })
      .catch((cause) => setError(formatError(cause)))
  }

  const setViewedMany = (paths: string[], nextViewed: boolean) => {
    const id = reviewID()
    if (!id) return
    const next = { ...viewed() }
    for (const path of paths) {
      const file = files().find((item) => item.path === path)
      if (!file) continue
      if (nextViewed) next[path] = file.viewedKey
      else delete next[path]
    }
    setViewed(next)
    void rpc().viewedSetMany({ reviewID: id, viewed: next }).catch((cause) => setError(formatError(cause)))
  }

  const markAllViewed = () => {
    const id = reviewID()
    if (!id) return
    const next = Object.fromEntries(files().map((file) => [file.path, file.viewedKey]))
    setViewed(next)
    void rpc()
      .viewedSetMany({ reviewID: id, viewed: next })
      .catch((cause) => setError(formatError(cause)))
  }

  const unmarkAllViewed = () => {
    const id = reviewID()
    if (!id) return
    setViewed({})
    void rpc().viewedSetMany({ reviewID: id, viewed: {} }).catch(() => {})
  }

  const updateSettings = (patch: Partial<ReviewSettings>) => {
    const next = { ...settings(), ...patch }
    setSettings(next)
    const id = reviewID()
    if (id) void rpc().settingsSet({ reviewID: id, settings: next }).catch(() => {})
  }

  const createThread = (draft: CommentDraft, text: string) => {
    const id = reviewID()
    const file = files().find((item) => item.path === draft.file)
    if (!id || !file) return
    void rpc()
      .threadCreate({
        reviewID: id,
        file: draft.file,
        side: draft.side,
        line: draft.line,
        text,
        viewedKey: file.viewedKey,
        lineText: file.fileDiff.additionLines[draft.line - 1],
        author: "user",
      })
      .then((value) => {
        const thread = (value as { thread?: ReviewThread }).thread
        if (thread) setThreads((current) => [...current, thread])
      })
      .catch((cause) => setError(formatError(cause)))
  }

  const reply = (threadID: string, text: string) => {
    const id = reviewID()
    if (!id) return
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID
          ? {
              ...thread,
              status: thread.status === "resolved" ? "open" : thread.status,
              messages: [
                ...thread.messages,
                { id: crypto.randomUUID(), author: "user", text, createdAt: Date.now() },
              ],
            }
          : thread,
      ),
    )
    void rpc().threadReply({ reviewID: id, threadID, text, author: "user" }).catch(() => {})
  }

  const resolve = (threadID: string) => {
    const id = reviewID()
    if (!id) return
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID
          ? { ...thread, status: "resolved", resolvedBy: "user", resolvedAt: Date.now() }
          : thread,
      ),
    )
    void rpc().threadResolve({ reviewID: id, threadID, by: "user" }).catch(() => {})
  }

  const deleteThread = (threadID: string) => {
    const id = reviewID()
    if (!id) return
    setThreads((current) => current.filter((thread) => thread.id !== threadID))
    void rpc().threadDelete({ reviewID: id, threadID }).catch(() => {})
  }

  const reopen = (threadID: string) => {
    const id = reviewID()
    if (!id) return
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID ? { ...thread, status: "open", resolvedBy: undefined, resolvedAt: undefined } : thread,
      ),
    )
    void rpc().threadReopen({ reviewID: id, threadID }).catch(() => {})
  }

  return (
    <ReviewBoard
      snapshot={snapshot()}
      files={files()}
      threads={threads()}
      viewed={viewed()}
      settings={settings()}
      selected={selected()}
      loading={loading()}
      error={error()}
      storageKey={scrollKey()}
      stateKey={reviewID()}
      theme={props.ctx.appearance.mode()}
      ui={props.ctx.ui as unknown as ReviewUi}
      onRefresh={() => void load()}
      onModeChange={changeMode}
      onSettingsChange={updateSettings}
      onSelect={selectFile}
      onToggleViewed={toggleViewed}
      onSetViewed={setViewedMany}
      onMarkAllViewed={markAllViewed}
      onUnmarkAllViewed={unmarkAllViewed}
      onCreateThread={createThread}
      onReply={reply}
      onResolve={resolve}
      onReopen={reopen}
      onDeleteThread={deleteThread}
      fullscreen={props.fullscreen}
      onFullscreen={props.fullscreen ? undefined : openFullscreen}
      onClose={props.fullscreen ? props.onClose : undefined}
    />
  )
}
