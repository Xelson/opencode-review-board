import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type {
  DiffMode,
  ParsedReviewFile,
  ReviewFile,
  ReviewSettings,
  ReviewSnapshot,
  ReviewThread,
  ReviewViewed,
  ReviewSide,
} from "../core/types"
import { DiffStream, MissingFileThreads, type CommentDraft } from "./DiffStream"
import { orderReviewFiles } from "../core/order"
import { commentStates } from "../core/comments"
import { TreePanel } from "./TreePanel"
import { fallbackUi, type ReviewUi } from "./ui"

export interface ReviewBoardProps {
  snapshot?: ReviewSnapshot
  files: ParsedReviewFile[]
  threads: ReviewThread[]
  viewed: ReviewViewed
  settings: ReviewSettings
  selected?: string
  loading: boolean
  error?: string
  storageKey?: string
  stateKey?: string
  base?: string
  theme?: "light" | "dark" | "system"
  ui?: ReviewUi
  onRefresh(): void
  onModeChange(mode: DiffMode): void
  onBaseChange?(base: string): void
  onSettingsChange(patch: Partial<ReviewSettings>): void
  onSelect(path: string): void
  onToggleViewed(path: string): void
  onSetViewed(paths: string[], viewed: boolean): void
  onMarkAllViewed(): void
  onUnmarkAllViewed(): void
  onCreateThread(draft: CommentDraft, text: string): void
  onReply(threadID: string, text: string): void
  onResolve(threadID: string): void
  onReopen(threadID: string): void
  onDeleteThread(threadID: string): void
  fullscreen?: boolean
  onFullscreen?(): void
  onClose?(): void
}

const SIDEBAR_WIDTH_KEY = "review-board:sidebar-width"
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 520

function readSidebarWidth() {
  try {
    const value = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    if (Number.isFinite(value) && value > 0) return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, value))
  } catch {}
  return 300
}

function saveSidebarWidth(width: number) {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width))
  } catch {}
}

export function ReviewBoard(props: ReviewBoardProps) {
  const UI = {
    get Button() {
      return (props.ui ?? fallbackUi).Button
    },
    get IconButton() {
      return (props.ui ?? fallbackUi).IconButton
    },
    get Select() {
      return (props.ui ?? fallbackUi).Select
    },
    get Switch() {
      return (props.ui ?? fallbackUi).Switch
    },
    get Loader() {
      return (props.ui ?? fallbackUi).Loader
    },
    get Tooltip() {
      return (props.ui ?? fallbackUi).Tooltip
    },
  }
  const [draft, setDraft] = createSignal<CommentDraft>()
  const [draftText, setDraftText] = createSignal("")
  const [showSettings, setShowSettings] = createSignal(false)
  const [baseMenuOpen, setBaseMenuOpen] = createSignal(false)
  let baseMenuRef: HTMLDivElement | undefined
  const [sidebarWidth, setSidebarWidth] = createSignal(readSidebarWidth())
  const [sidebarOpen, setSidebarOpen] = createSignal(true)
  const [collapsed, setCollapsed] = createSignal<Record<string, boolean>>({})

  const commentsView = () => props.snapshot?.mode === "comments"
  const commentsByFile = createMemo(() => commentStates(props.threads))

  // "Commented files" is a view over the branch review: files with threads, including files
  // whose comment outlived the diff (the path is kept so the threads stay reachable).
  const commentedFiles = createMemo<ReviewFile[]>(() => {
    const states = commentsByFile()
    const known = new Set(props.files.map((file) => file.path))
    const files: ReviewFile[] = props.files.filter((file) => states.has(file.path))
    for (const path of states.keys()) {
      if (known.has(path)) continue
      files.push({ id: path, path, status: "modified", additions: 0, deletions: 0, patch: "", viewedKey: "" })
    }
    return files.sort((a, b) => a.path.localeCompare(b.path))
  })

  const displayFiles = createMemo<ReviewFile[]>(() => (commentsView() ? commentedFiles() : props.files))

  const stats = createMemo(() => {
    const files = displayFiles()
    let unresolvedFiles = 0
    let resolvedFiles = 0
    if (commentsView()) {
      const states = commentsByFile()
      for (const file of files) {
        const state = states.get(file.path)
        if (!state) continue
        if (state.unresolved > 0) unresolvedFiles++
        else resolvedFiles++
      }
    }
    return {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      viewed: files.filter((file) => props.viewed[file.path] === file.viewedKey).length,
      open: props.threads.filter((thread) => thread.status === "open").length,
      unresolvedFiles,
      resolvedFiles,
    }
  })

  // The tree groups viewed files at the top, but the diff stream keeps a stable path order.
  // Reordering an item under the reader jumps the viewport and corrupts CodeView's scroll anchor.
  const orderedFiles = createMemo(() => {
    const files = props.files
    if (!commentsView()) return orderReviewFiles(files, props.viewed, props.settings.treeView, false)
    // In the comments view the stream follows the tree: unresolved files first, then resolved.
    const states = commentsByFile()
    const unresolved: ParsedReviewFile[] = []
    const resolved: ParsedReviewFile[] = []
    for (const file of files) {
      const state = states.get(file.path)
      if (!state) continue
      if (state.unresolved > 0) unresolved.push(file)
      else resolved.push(file)
    }
    return [
      ...orderReviewFiles(unresolved, {}, props.settings.treeView, false),
      ...orderReviewFiles(resolved, {}, props.settings.treeView, false),
    ]
  })

  const selectedThreads = createMemo(() =>
    props.threads.filter((thread) => thread.file === props.selected),
  )
  const selectedOrphan = () =>
    commentsView() &&
    !!props.selected &&
    !props.files.some((file) => file.path === props.selected) &&
    selectedThreads().length > 0

  createEffect(() => {
    if (!commentsView()) return
    const files = displayFiles()
    if (!files.length) return
    if (!props.selected || !files.some((file) => file.path === props.selected)) props.onSelect(files[0]!.path)
  })

  createEffect(() => {
    if (!baseMenuOpen()) return
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && baseMenuRef?.contains(event.target)) return
      setBaseMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setBaseMenuOpen(false)
    }
    document.addEventListener("pointerdown", onPointer, true)
    document.addEventListener("keydown", onKey)
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointer, true)
      document.removeEventListener("keydown", onKey)
    })
  })

  const isViewed = (file: ParsedReviewFile) => props.viewed[file.path] === file.viewedKey

  const isCollapsed = (path: string) => {
    const file = props.files.find((item) => item.path === path)
    if (!file) return false
    // Viewed files fold by default; the comments view has no viewed state, so it starts open.
    return collapsed()[path] ?? (commentsView() ? false : isViewed(file))
  }

  const toggleCollapsed = (path: string) => {
    setCollapsed((current) => ({ ...current, [path]: !isCollapsed(path) }))
  }

  const toggleViewed = (path: string) => {
    const file = props.files.find((item) => item.path === path)
    if (!file) return
    const next = !isViewed(file)
    props.onToggleViewed(path)
    setCollapsed((current) => ({ ...current, [path]: next }))
  }

  const firstChangedLine = (file: ParsedReviewFile | undefined) => {
    const hunk = file?.fileDiff.hunks[0]
    return hunk?.additionStart ?? 1
  }

  const startComment = (next: CommentDraft) => {
    setDraft(next)
    setDraftText("")
  }

  const submitDraft = () => {
    const current = draft()
    const text = draftText().trim()
    if (!current || !text) return
    props.onCreateThread(current, text)
    setDraft(undefined)
    setDraftText("")
  }

  const beginResize = (event: PointerEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = sidebarWidth()
    let saveTimer: number | undefined
    const persist = () => {
      if (saveTimer !== undefined) return
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined
        saveSidebarWidth(sidebarWidth())
      }, 200)
    }
    const move = (moveEvent: PointerEvent) => {
      setSidebarWidth(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, startWidth + moveEvent.clientX - startX)))
      persist()
    }
    const stop = () => {
      if (saveTimer !== undefined) clearTimeout(saveTimer)
      saveTimer = undefined
      saveSidebarWidth(sidebarWidth())
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      window.removeEventListener("pointercancel", stop)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    window.addEventListener("pointercancel", stop)
  }

  return (
    <div class="rb-root">
      <header class="rb-toolbar">
        <div class="rb-toolbar-main">
          <UI.Tooltip value={sidebarOpen() ? "Hide file sidebar" : "Show file sidebar"}>
            <UI.IconButton
              icon={sidebarOpen() ? "sidebar" : "sidebar-active"}
              size="small"
              label={sidebarOpen() ? "Hide file sidebar" : "Show file sidebar"}
              pressed={sidebarOpen()}
              onClick={() => setSidebarOpen((value) => !value)}
            />
          </UI.Tooltip>
          <UI.Select
            label="Diff mode"
            value={props.snapshot?.mode ?? "branch"}
            options={[
              { value: "working", label: "Working tree" },
              { value: "branch", label: "Branch changes" },
              { value: "comments", label: "Commented files" },
            ]}
            onChange={(value) => props.onModeChange(value as DiffMode)}
          />
          <Show when={props.snapshot}>
            {(snapshot) => (
              <>
                <Show when={snapshot().mode !== "working" && !!snapshot().baseOptions?.length}>
                  <div class="rb-base" ref={baseMenuRef}>
                    <button
                      type="button"
                      class="rb-base-trigger"
                      aria-haspopup="menu"
                      aria-expanded={baseMenuOpen()}
                      title={`${props.base || snapshot().baseRef || "base"} @ ${snapshot().base.slice(0, 8)}`}
                      onClick={() => setBaseMenuOpen((open) => !open)}
                    >
                      <span class="rb-base-ref">{props.base || snapshot().baseRef || "base"}</span>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                    <Show when={baseMenuOpen()}>
                      <div class="rb-base-menu" role="menu">
                        <For each={snapshot().baseOptions}>
                          {(option, index) => {
                            const previous = () => snapshot().baseOptions?.[index() - 1]
                            const selected = () => (props.base || snapshot().baseRef || "") === option.ref
                            return (
                              <>
                                <Show when={option.group === "other" && previous()?.group !== "other"}>
                                  <div class="rb-base-divider" />
                                </Show>
                                <button
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={selected()}
                                  class="rb-base-item"
                                  data-selected={selected()}
                                  onClick={() => {
                                    props.onBaseChange?.(option.ref)
                                    setBaseMenuOpen(false)
                                  }}
                                >
                                  <span class="rb-base-item-ref">{option.ref}</span>
                                  <Show when={option.group === "default"}>
                                    <span class="rb-base-badge">default</span>
                                  </Show>
                                </button>
                              </>
                            )
                          }}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
                <div class="rb-mode-meta" title={snapshot().mode !== "working" ? `${snapshot().base}..${snapshot().head}` : undefined}>
                  {snapshot().mode !== "working" ? (
                    <>
                      <span class="rb-base-arrow">←</span>
                      <span>{snapshot().head.slice(0, 8)}</span>
                      <Show when={snapshot().dirty}>
                        <span class="rb-dirty-dot" title="Includes uncommitted changes">
                          *
                        </span>
                      </Show>
                    </>
                  ) : (
                    "Uncommitted"
                  )}
                </div>
              </>
            )}
          </Show>
        </div>
        <div class="rb-toolbar-stats">
          <span>{stats().files} files</span>
          <span class="rb-add">+{stats().additions}</span>
          <span class="rb-del">-{stats().deletions}</span>
          <Show when={!commentsView()}>
            <span>{stats().viewed} viewed</span>
            <Show when={stats().open}>
              <span>{stats().open} open</span>
            </Show>
          </Show>
          <Show when={commentsView()}>
            <span>{stats().unresolvedFiles} unresolved</span>
            <span>{stats().resolvedFiles} resolved</span>
          </Show>
        </div>
        <div class="rb-toolbar-actions">
          <UI.Tooltip value="Review settings">
            <UI.IconButton
              icon="settings-gear"
              size="small"
              label="Review settings"
              pressed={showSettings()}
              onClick={() => setShowSettings((value) => !value)}
            />
          </UI.Tooltip>
          <Show when={props.onFullscreen}>
            <UI.Tooltip value="Open fullscreen review">
              <UI.IconButton
                icon="outline-maximize"
                size="small"
                label="Open fullscreen review"
                onClick={() => props.onFullscreen?.()}
              />
            </UI.Tooltip>
          </Show>
          <Show when={props.onClose}>
            <UI.Tooltip value="Close fullscreen review">
              <UI.IconButton
                icon="close"
                size="small"
                label="Close fullscreen review"
                onClick={() => props.onClose?.()}
              />
            </UI.Tooltip>
          </Show>
        </div>
      </header>

      <div class="rb-body">
        <Show when={sidebarOpen()}>
          <aside class="rb-sidebar" style={{ width: `${sidebarWidth()}px` }}>
          <TreePanel
            files={displayFiles()}
            threads={props.threads}
            commentsView={commentsView()}
            viewed={props.viewed}
            selected={props.selected}
            view={props.settings.treeView}
            density={props.settings.treeDensity}
            groupViewed={props.settings.groupViewed}
            storageKey={props.storageKey}
            stateKey={props.stateKey}
            theme={props.theme}
            ui={props.ui ?? fallbackUi}
            onSelect={props.onSelect}
            onToggleViewed={props.onToggleViewed}
            onSetViewed={props.onSetViewed}
            onMarkAllViewed={props.onMarkAllViewed}
            onUnmarkAllViewed={props.onUnmarkAllViewed}
          />
          </aside>
          <div class="rb-resize" onPointerDown={beginResize} />
        </Show>
        <main class="rb-main">
          <Show
            when={!props.error}
            fallback={
              <div class="rb-state rb-state-error">
                <div>Could not load changes</div>
                <pre>{props.error}</pre>
                <UI.Button onClick={props.onRefresh}>Retry</UI.Button>
              </div>
            }
          >
            <Show
              when={!props.loading}
              fallback={
                <div class="rb-state">
                  <UI.Loader size="large" />
                  <div>Loading changes…</div>
                </div>
              }
            >
              <Show
                when={displayFiles().length}
                fallback={
                  <div class="rb-state">
                    {commentsView() ? "No comments in this review yet." : "No changes in this mode."}
                  </div>
                }
              >
                <Show
                  when={!selectedOrphan()}
                  fallback={
                    <MissingFileThreads
                      file={props.selected ?? ""}
                      threads={selectedThreads()}
                      unresolved={(commentsByFile().get(props.selected ?? "")?.unresolved ?? 0) > 0}
                      onReply={props.onReply}
                      onResolve={props.onResolve}
                      onReopen={props.onReopen}
                      onDelete={props.onDeleteThread}
                    />
                  }
                >
                  {/* A different review (mode or base) gets a fresh stream: reusing CodeView
                      across two diffs keeps the old scroll anchor and height, which makes the
                      viewport fight the new layout. */}
                  <Show when={props.storageKey ?? "review"} keyed>
                    {(key) => (
                      <DiffStream
                        files={orderedFiles()}
                        threads={props.threads}
                        viewed={props.viewed}
                        selected={props.files.some((file) => file.path === props.selected) ? props.selected : undefined}
                        wrap={props.settings.wrap}
                        storageKey={key}
                        theme={props.theme}
                        commentsView={commentsView()}
                        onSelectFile={props.onSelect}
                        onToggleViewed={toggleViewed}
                        isCollapsed={isCollapsed}
                        onToggleCollapsed={toggleCollapsed}
                        onStartComment={startComment}
                        onReply={props.onReply}
                        onResolve={props.onResolve}
                        onReopen={props.onReopen}
                        onDeleteThread={props.onDeleteThread}
                      />
                    )}
                  </Show>
                </Show>
              </Show>
            </Show>
          </Show>
        </main>
      </div>

      <Show when={draft()}>
        {(current) => (
          <div class="rb-draft" data-component="review-comment-draft">
            <div class="rb-draft-meta">
              <span class="rb-draft-title">New comment</span>
              <span class="rb-draft-path">
                {current().file}:{current().line}
              </span>
            </div>
            <textarea
              class="rb-draft-input"
              ref={(el) => queueMicrotask(() => el.focus())}
              rows={3}
              placeholder="Leave a comment for the agent…"
              value={draftText()}
              onInput={(event) => setDraftText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setDraft(undefined)
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submitDraft()
              }}
            />
            <div class="rb-draft-actions">
              <UI.Button variant="ghost" size="small" onClick={() => setDraft(undefined)}>
                Cancel
              </UI.Button>
              <UI.Button variant="contrast" size="small" disabled={!draftText().trim()} onClick={submitDraft}>
                Comment
              </UI.Button>
            </div>
          </div>
        )}
      </Show>

      <Show when={showSettings()}>
        <div class="rb-settings-backdrop" onClick={() => setShowSettings(false)} />
        <div class="rb-settings" role="dialog" aria-label="Review settings">
          <div class="rb-settings-head">
            <span>Review settings</span>
            <UI.IconButton icon="close" label="Close settings" onClick={() => setShowSettings(false)} />
          </div>
          <div class="rb-settings-row">
            <div>
              <div>File list</div>
              <div class="rb-settings-hint">Hierarchy or a flat list, like VS Code.</div>
            </div>
            <UI.Select
              label="File list"
              value={props.settings.treeView}
              options={[
                { value: "tree", label: "Tree" },
                { value: "flat", label: "Flat" },
              ]}
              onChange={(value) => props.onSettingsChange({ treeView: value })}
            />
          </div>
          <div class="rb-settings-row">
            <div>
              <div>Tree density</div>
              <div class="rb-settings-hint">Controls row height and indentation.</div>
            </div>
            <UI.Select
              label="Tree density"
              value={props.settings.treeDensity}
              options={[
                { value: "compact", label: "Compact" },
                { value: "default", label: "Default" },
                { value: "relaxed", label: "Relaxed" },
              ]}
              onChange={(value) => props.onSettingsChange({ treeDensity: value })}
            />
          </div>
          <Show when={!commentsView()}>
            <div class="rb-settings-row">
              <div>
                <div>Group viewed files</div>
                <div class="rb-settings-hint">Show viewed and unviewed files as separate sections.</div>
              </div>
              <UI.Switch
                label="Group viewed files"
                hideLabel
                checked={props.settings.groupViewed}
                onChange={(checked) => props.onSettingsChange({ groupViewed: checked })}
              />
            </div>
          </Show>
          <div class="rb-settings-row">
            <div>
              <div>Wrap long lines</div>
              <div class="rb-settings-hint">Useful for narrow panels; off by default.</div>
            </div>
            <UI.Switch
              label="Wrap long lines"
              hideLabel
              checked={props.settings.wrap}
              onChange={(checked) => props.onSettingsChange({ wrap: checked })}
            />
          </div>
        </div>
      </Show>
    </div>
  )
}
