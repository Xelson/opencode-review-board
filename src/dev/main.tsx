import { batch, createEffect, createSignal, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import type { CommentDraft } from "../ui/DiffStream"
import { ReviewBoard } from "../ui/ReviewBoard"
import { demoUi } from "./demo-ui"
import { parseReviewFiles } from "../core/parse"
import {
  DEFAULT_SETTINGS,
  type DiffMode,
  type ParsedReviewFile,
  type ReviewSettings,
  type ReviewSnapshot,
  type ReviewThread,
  type ReviewViewed,
  type ThreadMessage,
} from "../core/types"
import "../ui/styles.css"

const repo = new URLSearchParams(location.search).get("repo") || import.meta.env.VITE_REVIEW_REPO || ""
const modeKey = "review-board.mode"
const settingsKey = "review-board.settings"

function readJSON<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

function message(author: ThreadMessage["author"], text: string): ThreadMessage {
  return { id: crypto.randomUUID(), author, text, createdAt: Date.now() }
}

function App() {
  const [snapshot, setSnapshot] = createSignal<ReviewSnapshot>()
  const [files, setFiles] = createSignal<ParsedReviewFile[]>([])
  const [threads, setThreads] = createSignal<ReviewThread[]>([])
  const [threadReview, setThreadReview] = createSignal<Record<string, string>>({})
  const [workingID, setWorkingID] = createSignal<string>()
  const [viewed, setViewed] = createSignal<ReviewViewed>({})
  const [hydrated, setHydrated] = createSignal(false)
  const [settings, setSettings] = createSignal<ReviewSettings>(readJSON(settingsKey, DEFAULT_SETTINGS))
  const [mode, setMode] = createSignal<DiffMode>((localStorage.getItem(modeKey) as DiffMode) || "branch")
  const [base, setBase] = createSignal(localStorage.getItem("review-board.base") || "")
  const [selected, setSelected] = createSignal<string>()
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string>()
  const [theme, setTheme] = createSignal<"light" | "dark">(
    window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark",
  )

  const reviewKey = () => (snapshot() ? `review-board.${snapshot()!.id}` : "review-board.pending")

  interface Loaded {
    snapshot: ReviewSnapshot
    files: ParsedReviewFile[]
    threads: ReviewThread[]
    viewed: ReviewViewed
    threadReview?: Record<string, string>
    workingID?: string
  }

  // Mirrors the panel: switching modes reuses the last snapshot for that mode instead of
  // flashing a loader, then revalidates silently.
  const cache = new Map<string, Loaded>()
  const cacheKey = (value: DiffMode, ref: string) => `${value}:${ref}`
  let loadSeq = 0

  const applyLoaded = (value: Loaded) => {
    const comments = value.snapshot.mode === "comments"
    const withThreads = new Set(value.threads.map((thread) => thread.file))
    const selectable = comments ? value.files.filter((file) => withThreads.has(file.path)) : value.files
    batch(() => {
      setSnapshot(value.snapshot)
      setFiles(value.files)
      setThreads(value.threads)
      setThreadReview(value.threadReview ?? {})
      setWorkingID(value.workingID)
      setViewed(value.viewed)
      setSelected((current) =>
        current && selectable.some((file) => file.path === current) ? current : selectable[0]?.path,
      )
      setHydrated(true)
    })
  }

  const load = async (options: { silent?: boolean } = {}) => {
    const silent = options.silent === true
    const requestedMode = mode()
    const requestedBase = base()
    const seq = ++loadSeq
    if (!silent) {
      setLoading(true)
      setHydrated(false)
      setError(undefined)
    }
    try {
      const comments = requestedMode === "comments"
      const query = new URLSearchParams({ mode: comments ? "branch" : requestedMode })
      if (repo) query.set("repo", repo)
      if (requestedBase) query.set("base", requestedBase)
      const response = await fetch(`/api/review?${query}`)
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? response.statusText)
      const next = body as ReviewSnapshot
      const saved = readJSON<{ threads?: ReviewThread[]; viewed?: ReviewViewed }>(`review-board.data.${next.id}`, {})
      let value: Loaded
      if (comments) {
        // Mirrors the panel: the branch diff, with threads from both review states.
        const working = `${next.repo}:working`
        const workingSaved = readJSON<{ threads?: ReviewThread[] }>(`review-board.data.${working}`, {})
        const owners: Record<string, string> = {}
        for (const thread of saved.threads ?? []) owners[thread.id] = next.id
        for (const thread of workingSaved.threads ?? []) owners[thread.id] = working
        value = {
          snapshot: { ...next, mode: "comments" },
          files: parseReviewFiles(next.files),
          threads: [...(saved.threads ?? []), ...(workingSaved.threads ?? [])],
          viewed: saved.viewed ?? {},
          threadReview: owners,
          workingID: working,
        }
      } else {
        value = {
          snapshot: next,
          files: parseReviewFiles(next.files),
          threads: saved.threads ?? [],
          viewed: saved.viewed ?? {},
        }
      }
      cache.set(cacheKey(requestedMode, requestedBase), value)
      if (seq === loadSeq) applyLoaded(value)
    } catch (cause) {
      if (!silent && seq === loadSeq) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (!silent && seq === loadSeq) setLoading(false)
    }
  }

  const save = () => {
    const snap = snapshot()
    if (!snap) return
    if (snap.mode === "comments") {
      const owners = threadReview()
      const working = workingID()
      const branchThreads = threads().filter((thread) => (owners[thread.id] ?? snap.id) === snap.id)
      const workingThreads = threads().filter((thread) => !!working && owners[thread.id] === working)
      const branchSaved = readJSON<{ threads?: ReviewThread[]; viewed?: ReviewViewed }>(`review-board.data.${snap.id}`, {})
      writeJSON(`review-board.data.${snap.id}`, { ...branchSaved, threads: branchThreads, viewed: viewed() })
      if (working) {
        const workingSaved = readJSON<{ threads?: ReviewThread[]; viewed?: ReviewViewed }>(`review-board.data.${working}`, {})
        writeJSON(`review-board.data.${working}`, { ...workingSaved, threads: workingThreads })
      }
      return
    }
    writeJSON(`review-board.data.${snap.id}`, { threads: threads(), viewed: viewed() })
  }

  createEffect(() => {
    settings()
    writeJSON(settingsKey, settings())
  })

  createEffect(() => {
    document.documentElement.dataset.theme = theme()
    document.documentElement.style.colorScheme = theme()
  })

  createEffect(() => {
    threads()
    viewed()
    if (!hydrated()) return
    save()
  })

  onMount(() => void load())

  const updateSettings = (patch: Partial<ReviewSettings>) => setSettings((current) => ({ ...current, ...patch }))

  const switchTo = (nextMode: DiffMode, nextBase: string) => {
    setSelected(undefined)
    const cached = cache.get(cacheKey(nextMode, nextBase))
    if (cached) {
      applyLoaded(cached)
      setLoading(false)
      void load({ silent: true })
    } else {
      void load()
    }
  }

  const changeMode = (next: DiffMode) => {
    setMode(next)
    localStorage.setItem(modeKey, next)
    switchTo(next, base())
  }

  const changeBase = (next: string) => {
    setBase(next)
    localStorage.setItem("review-board.base", next)
    switchTo(mode(), next)
  }

  const toggleViewed = (path: string) => {
    const file = files().find((item) => item.path === path)
    if (!file) return
    setViewed((current) => {
      const next = { ...current }
      if (next[path] === file.viewedKey) delete next[path]
      else next[path] = file.viewedKey
      return next
    })
  }

  const setViewedMany = (paths: string[], viewed: boolean) => {
    setViewed((current) => {
      const next = { ...current }
      for (const path of paths) {
        const file = files().find((item) => item.path === path)
        if (!file) continue
        if (viewed) next[path] = file.viewedKey
        else delete next[path]
      }
      return next
    })
  }

  const markAllViewed = () => {
    setViewed(() => Object.fromEntries(files().map((file) => [file.path, file.viewedKey])))
  }

  const unmarkAllViewed = () => {
    setViewed({})
  }

  const createThread = (draft: CommentDraft, text: string) => {
    const file = files().find((item) => item.path === draft.file)
    if (!file) return
    const thread: ReviewThread = {
      id: crypto.randomUUID(),
      file: draft.file,
      side: draft.side,
      line: draft.line,
      anchor: { viewedKey: file.viewedKey, lineText: file.fileDiff.additionLines[draft.line - 1] },
      status: "open",
      messages: [message("user", text)],
      createdAt: Date.now(),
    }
    setThreads((current) => [...current, thread])
  }

  const reply = (threadID: string, text: string) => {
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID ? { ...thread, messages: [...thread.messages, message("user", text)] } : thread,
      ),
    )
  }

  const resolve = (threadID: string) => {
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID
          ? { ...thread, status: "resolved", resolvedAt: Date.now(), resolvedBy: "user" }
          : thread,
      ),
    )
  }

  const deleteThread = (threadID: string) => {
    setThreads((current) => current.filter((thread) => thread.id !== threadID))
  }

  const reopen = (threadID: string) => {
    setThreads((current) =>
      current.map((thread) =>
        thread.id === threadID ? { ...thread, status: "open", resolvedAt: undefined, resolvedBy: undefined } : thread,
      ),
    )
  }

  const viewKey = () => {
    const snap = snapshot()
    if (!snap) return undefined
    return snap.mode === "comments" ? `${snap.id}:comments` : snap.id
  }

  return (
    <div class="rb-root rb-standalone">
      <div class="rb-standalone-bar">
        <span>Review board dev</span>
        <code>{repo || "(no repo set)"}</code>
        <Show when={snapshot()}>
          <span>·</span>
          <code>{snapshot()!.mode}</code>
          <span>·</span>
          <code>{snapshot()!.base.slice(0, 8)}..{snapshot()!.head.slice(0, 8)}</code>
        </Show>
        <button
          type="button"
          class="rb-tree-action"
          onClick={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
        >
          {theme() === "dark" ? "Light" : "Dark"}
        </button>
      </div>
      <div class="rb-standalone-body">
        <ReviewBoard
          snapshot={snapshot()}
          files={files()}
          threads={threads()}
          viewed={viewed()}
          settings={settings()}
          selected={selected()}
          base={base()}
          onBaseChange={changeBase}
          loading={loading()}
          error={error()}
          storageKey={viewKey()}
          stateKey={viewKey()}
          theme={theme()}
          ui={demoUi}
          onRefresh={() => void load()}
          onModeChange={changeMode}
          onSettingsChange={updateSettings}
          onSelect={setSelected}
          onToggleViewed={toggleViewed}
          onSetViewed={setViewedMany}
          onMarkAllViewed={markAllViewed}
          onUnmarkAllViewed={unmarkAllViewed}
          onCreateThread={createThread}
          onReply={reply}
          onResolve={resolve}
          onReopen={reopen}
          onDeleteThread={deleteThread}
        />
      </div>
    </div>
  )
}

render(() => <App />, document.getElementById("root")!)
