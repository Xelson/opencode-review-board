import { createEffect, createMemo, onCleanup, onMount } from "solid-js"
import {
  CodeView,
  type CodeViewDiffItem,
  type DiffLineAnnotation,
  type SelectedLineRange,
} from "@pierre/diffs"
import type { ParsedReviewFile, ReviewThread, ReviewViewed, ThreadMessage } from "../core/types"
import { diffWorkerPool } from "./diff-worker"

export interface CommentDraft {
  file: string
  line: number
  side: "additions" | "deletions"
}

interface DiffStreamProps {
  files: ParsedReviewFile[]
  threads: ReviewThread[]
  viewed: ReviewViewed
  selected?: string
  wrap: boolean
  storageKey?: string
  theme?: "light" | "dark" | "system"
  /** "Commented files" view: no viewed checkbox, headers carry the unresolved/resolved state. */
  commentsView?: boolean
  onSelectFile(path: string): void
  onToggleViewed(path: string): void
  isCollapsed(path: string): boolean
  onToggleCollapsed(path: string): void
  onStartComment(draft: CommentDraft): void
  onReply(threadID: string, text: string): void
  onResolve(threadID: string): void
  onReopen(threadID: string): void
  onDeleteThread(threadID: string): void
}

const DIFF_CSS = `
[data-diffs-header] {
  background: var(--rb-bg, var(--color-v2-background-bg-base, #0f0f10));
}
[data-separator="line-info"] {
  --rb-skip-pattern: color-mix(in lab, var(--diffs-bg, #0f0f10) 96%, var(--diffs-fg, #e7e7ea) 4%);
  --rb-skip-image:
    linear-gradient(45deg, var(--rb-skip-pattern) 25%, transparent 25%, transparent 75%, var(--rb-skip-pattern) 75%),
    linear-gradient(45deg, var(--rb-skip-pattern) 25%, transparent 25%, transparent 75%, var(--rb-skip-pattern) 75%);
  height: 24px;
  margin-block: 2px;
  background-color: var(--diffs-bg, var(--rb-bg, #0f0f10));
}
[data-separator="line-info"] [data-separator-wrapper] {
  background-color: var(--diffs-bg, var(--rb-bg, #0f0f10));
  background-image: var(--rb-skip-image);
  background-size: 8px 8px;
  background-position: 0 0, 4px 4px;
}
[data-separator="line-info"] [data-separator-content] {
  flex: 1;
  justify-content: center;
  background: transparent;
  color: var(--rb-muted, #9a9a9a);
  border-radius: 0;
  font-size: 11px;
  font-weight: 400;
}
.rb-file-header[data-selected="true"] {
  box-shadow: inset 2px 0 0 var(--rb-accent, #8ab4f8);
}
.rb-file-header {
  background: var(--rb-layer, var(--color-v2-background-bg-layer-02, #18181a));
  border-bottom: 1px solid var(--rb-border-muted, var(--color-v2-border-border-muted, #26262a));
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 28px;
  padding-right: 10px;
  line-height: 1.2;
  font-family: var(--font-family-sans, ui-sans-serif, system-ui, sans-serif);
  font-size: 12px;
  color: var(--rb-fg, var(--color-v2-text-text-base, #e6e6e6));
}
.rb-file-header .rb-collapse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--rb-muted, var(--color-v2-text-text-muted, #9a9a9a));
  cursor: pointer;
  padding: 0;
  flex: none;
  transition: background-color .12s ease, color .12s ease;
}
.rb-file-header .rb-collapse + .rb-viewed {
  margin-left: -2px;
}
.rb-file-header .rb-collapse:hover {
  background: var(--rb-layer, var(--color-v2-background-bg-layer-02, #1b1b1b));
  color: var(--rb-fg, var(--color-v2-text-text-base, #e6e6e6));
}
.rb-file-header .rb-collapse:active {
  background: var(--rb-layer-strong, var(--color-v2-background-bg-layer-03, #242428));
}
.rb-file-header .rb-collapse:focus-visible {
  outline: 2px solid var(--rb-accent, var(--color-v2-text-text-accent, #8ab4f8));
  outline-offset: -2px;
}
.rb-file-header .rb-viewed {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1px solid var(--rb-border, var(--color-v2-border-border-base, #3a3a3a));
  border-radius: 4px;
  background: transparent;
  color: transparent;
  cursor: pointer;
  flex: none;
  padding: 0;
  appearance: none;
  line-height: 1;
  font-size: 11px;
}
.rb-file-header .rb-viewed[data-viewed="true"] {
  background: var(--rb-accent-bg, var(--color-v2-background-bg-accent, #2563eb));
  border-color: var(--rb-accent-bg, var(--color-v2-background-bg-accent, #2563eb));
  color: #fff;
}
.rb-file-header .rb-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.rb-file-header .rb-prev {
  opacity: .55;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rb-file-header .rb-stat {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11px;
}
.rb-file-header .rb-add { color: #3fb950; }
.rb-file-header .rb-del { color: #f85149; }
.rb-file-header .rb-thread-count {
  flex: none;
  opacity: .7;
}
.rb-file-group {
  flex: none;
  padding: 1px 5px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-family: var(--font-family-sans, ui-sans-serif, system-ui, sans-serif);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
  white-space: nowrap;
}
.rb-file-group[data-group="unresolved"] { color: var(--rb-accent, var(--color-v2-text-text-accent, #8ab4f8)); }
.rb-file-group[data-group="resolved"] { color: var(--rb-faint, #6f6f78); }
.rb-missing-file {
  overflow: auto;
  height: 100%;
  padding: 10px 12px 18px;
  background: var(--rb-bg, var(--color-v2-background-bg-base, #0f0f10));
  color: var(--rb-fg, var(--color-v2-text-text-base, #e6e6e6));
  font-family: var(--font-family-sans, ui-sans-serif, system-ui, sans-serif);
}
.rb-missing-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 4px 2px 10px;
  font-size: 12px;
  font-weight: 500;
}
.rb-missing-head .rb-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
.rb-missing-note {
  flex: none;
  color: var(--rb-faint, #6f6f78);
  font-size: 10px;
}
.rb-missing-threads { display: flex; flex-direction: column; gap: 6px; }
.rb-missing-threads .rb-thread { margin: 0; }
.rb-thread {
  margin: 6px 8px 8px 54px;
  border: 1px solid var(--rb-border, var(--color-v2-border-border-base, #343434));
  border-radius: 6px;
  background: var(--rb-layer, var(--color-v2-background-bg-layer-02, #1b1b1b));
  color: var(--rb-fg, var(--color-v2-text-text-base, #ddd));
  font-family: var(--font-family-sans, ui-sans-serif, system-ui, sans-serif);
  font-size: 12px;
  overflow: hidden;
}
.rb-thread[data-status="resolved"] { opacity: .72; }
.rb-thread[data-status="stale"] { border-color: #b7791f; }
.rb-thread[data-detached="true"] { border-style: dashed; }
.rb-detached-threads { margin: 6px 8px 8px 54px; display: flex; flex-direction: column; gap: 6px; }
.rb-detached-threads .rb-thread { margin: 0; }
.rb-detached-label { color: var(--rb-faint, #6f6f78); font-family: var(--font-family-mono, monospace); font-size: 10px; letter-spacing: .04em; }
.rb-thread-line { color: var(--rb-faint, #6f6f78); font-family: var(--font-family-mono, monospace); font-size: 10px; opacity: .8; }
.rb-thread-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--rb-border-muted, var(--color-v2-border-border-muted, #2b2b2b));
  font-weight: 500;
}
.rb-thread-head .rb-thread-status { opacity: .7; font-weight: 400; }
.rb-thread-head .rb-spacer { flex: 1; }
.rb-thread button {
  font: inherit;
  border: 0;
  background: transparent;
  color: var(--rb-accent, var(--color-v2-text-text-accent, #8ab4f8));
  cursor: pointer;
  padding: 2px 4px;
}
.rb-thread button:hover { text-decoration: underline; }
.rb-thread .rb-thread-delete { color: var(--rb-del, #f85149); }
.rb-avatar {
  width: 18px;
  height: 18px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font: 9px/1 var(--font-family-sans, sans-serif);
  font-weight: 600;
}
.rb-avatar.is-user { background: var(--rb-accent-bg, #2563eb); color: #fff; }
.rb-avatar.is-agent { background: transparent; color: var(--rb-accent, #8ab4f8); border: 1px solid var(--rb-accent, #8ab4f8); border-radius: 4px; }
.rb-markdown { display: flex; flex-direction: column; gap: 3px; }
.rb-markdown ul, .rb-markdown ol { margin: 2px 0; padding-left: 18px; }
.rb-markdown pre { margin: 4px 0; padding: 6px 8px; background: var(--rb-bg-deep, #0a0a0b); border: 1px solid var(--rb-border, #333); border-radius: 4px; overflow-x: auto; }
.rb-markdown pre code { border: 0; padding: 0; background: transparent; display: block; white-space: pre; }
.rb-markdown code { font-family: var(--font-family-mono, monospace); background: var(--rb-bg, #111); border: 1px solid var(--rb-border, #333); border-radius: 3px; padding: 0 3px; }
.rb-markdown a { color: var(--rb-accent, #8ab4f8); }
.rb-thread-messages { display: flex; flex-direction: column; }
.rb-message { padding: 7px 10px; border-top: 1px solid var(--rb-border-muted, var(--color-v2-border-border-muted, #262626)); }
.rb-message:first-child { border-top: 0; }
.rb-message-head { display: flex; gap: 6px; align-items: center; opacity: .8; font-size: 11px; margin-bottom: 3px; }
.rb-message-author[data-agent="true"] { color: var(--rb-accent, var(--color-v2-text-text-accent, #8ab4f8)); opacity: 1; }
.rb-message-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rb-thread-reply { display: flex; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--rb-border-muted, var(--color-v2-border-border-muted, #262626)); }
.rb-thread-reply textarea {
  min-height: 44px;
  flex: 1;
  resize: vertical;
  font: inherit;
  color: inherit;
  background: var(--rb-bg, var(--color-v2-background-bg-base, #111));
  border: 1px solid var(--rb-border, var(--color-v2-border-border-base, #3a3a3a));
  border-radius: 4px;
  padding: 5px 7px;
}
.rb-thread-reply button {
  align-self: flex-end;
  border: 1px solid var(--rb-border, var(--color-v2-border-border-base, #3a3a3a));
  border-radius: 4px;
  padding: 4px 8px;
}
`

function hash(value: string) {
  let result = 2166136261
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index)
    result = Math.imul(result, 16777619)
  }
  return result >>> 0
}

function threadVersion(
  file: ParsedReviewFile,
  threads: ReviewThread[],
  viewed: boolean,
  collapsed: boolean,
  selected: boolean,
) {
  return hash(
    [
      file.viewedKey,
      String(viewed),
      String(collapsed),
      String(selected),
      ...threads
        .filter((thread) => thread.file === file.path)
        .map((thread) => `${thread.id}:${thread.status}:${thread.messages.map((message) => message.id).join(",")}`),
    ].join("|"),
  )
}

type ThreadAnnotation =
  | { kind: "thread"; thread: ReviewThread }
  | { kind: "detached"; threads: ReviewThread[] }

type Hunk = ParsedReviewFile["fileDiff"]["hunks"][number]
type AnnotationSide = "additions" | "deletions"

function hunkRange(hunk: Hunk, side: AnnotationSide) {
  const start = side === "additions" ? hunk.additionStart : hunk.deletionStart
  const count = side === "additions" ? hunk.additionCount : hunk.deletionCount
  return count > 0 ? { start, end: start + count - 1 } : undefined
}

function anchorAt(hunk: Hunk, edge: "start" | "end", preferred: AnnotationSide) {
  const sides: AnnotationSide[] = [preferred, preferred === "additions" ? "deletions" : "additions"]
  for (const side of sides) {
    const range = hunkRange(hunk, side)
    if (!range) continue
    return { side, line: edge === "start" ? range.start : range.end }
  }
  return undefined
}

/** A line that is outside every rendered hunk gets a fallback anchor at the nearest edge. */
function detachedAnchor(file: ParsedReviewFile, thread: ReviewThread) {
  const hunks = file.fileDiff.hunks
  if (!hunks.length) return undefined

  const ranges = hunks
    .map((hunk) => {
      const range = hunkRange(hunk, thread.side)
      return range ? { ...range, hunk } : undefined
    })
    .filter((range): range is { start: number; end: number; hunk: Hunk } => !!range)

  if (ranges.some((range) => thread.line >= range.start && thread.line <= range.end)) return undefined

  const fallback = hunks
    .map((hunk) => {
      const range = hunkRange(hunk, "additions") ?? hunkRange(hunk, "deletions")
      return range ? { ...range, hunk } : undefined
    })
    .filter((range): range is { start: number; end: number; hunk: Hunk } => !!range)

  const bounds = ranges.length ? ranges : fallback
  if (!bounds.length) return undefined

  const first = Math.min(...bounds.map((range) => range.start))
  const last = Math.max(...bounds.map((range) => range.end))
  if (thread.line <= first) return anchorAt(hunks[0], "start", thread.side)
  if (thread.line >= last) return anchorAt(hunks[hunks.length - 1], "end", thread.side)

  const previous = ranges.filter((range) => range.end < thread.line).sort((a, b) => b.end - a.end)[0]
  const next = ranges.filter((range) => range.start > thread.line).sort((a, b) => a.start - b.start)[0]

  if (previous && next) {
    return thread.line - previous.end <= next.start - thread.line
      ? anchorAt(previous.hunk, "end", thread.side)
      : anchorAt(next.hunk, "start", thread.side)
  }
  if (previous) return anchorAt(previous.hunk, "end", thread.side)
  if (next) return anchorAt(next.hunk, "start", thread.side)
  return anchorAt(hunks[0], "start", thread.side)
}

function annotationsFor(file: ParsedReviewFile, threads: ReviewThread[]) {
  const annotations: DiffLineAnnotation<ThreadAnnotation>[] = []
  const detached = new Map<string, { side: AnnotationSide; line: number; threads: ReviewThread[] }>()

  for (const thread of threads) {
    const anchor = detachedAnchor(file, thread)
    if (!anchor) {
      annotations.push({
        side: thread.side,
        lineNumber: thread.line,
        metadata: { kind: "thread", thread },
      })
      continue
    }

    const key = `${anchor.side}:${anchor.line}`
    const group = detached.get(key) ?? { ...anchor, threads: [] }
    group.threads.push(thread)
    detached.set(key, group)
  }

  for (const group of detached.values()) {
    annotations.push({
      side: group.side,
      lineNumber: group.line,
      metadata: { kind: "detached", threads: group.threads },
    })
  }

  return annotations
}

let stylesInjected = false

function ensureStyles() {
  if (stylesInjected || typeof document === "undefined") return
  stylesInjected = true
  const style = document.createElement("style")
  style.dataset.reviewBoard = "diff"
  style.textContent = DIFF_CSS
  document.head.append(style)
}

export function DiffStream(props: DiffStreamProps) {
  let host!: HTMLDivElement
  let view: CodeView<ThreadAnnotation> | undefined

  const byPath = createMemo(() => new Map(props.files.map((file) => [file.path, file])))

  const items = createMemo<CodeViewDiffItem<ThreadAnnotation>[]>(() => {
    return props.files.map((file) => ({
      id: file.path,
      type: "diff" as const,
      fileDiff: file.fileDiff,
      version: threadVersion(
        file,
        props.threads,
        props.viewed[file.path] === file.viewedKey,
        props.isCollapsed(file.path),
        props.selected === file.path,
      ),
      collapsed: props.isCollapsed(file.path),
      annotations: annotationsFor(
        file,
        props.threads.filter((thread) => thread.file === file.path),
      ),
    }))
  })

  const options = () => ({
    diffStyle: "unified" as const,
    diffIndicators: "classic" as const,
    themeType: (props.theme ?? "system") as "light" | "dark" | "system",
    stickyHeaders: true,
    overflow: props.wrap ? ("wrap" as const) : ("scroll" as const),
    itemMetrics: {
      diffHeaderHeight: 28,
      hunkSeparatorHeight: 28,
    },
    enableLineSelection: true,
    lineHoverHighlight: "line" as const,
    tokenizeMaxLength: 16_000,
    tokenizeMaxLineLength: 2_000,
    unsafeCSS: DIFF_CSS,
    onLineNumberClick(line: { lineNumber: number; annotationSide?: "additions" | "deletions" }, context: { item: { id: string } }) {
      if (!line.annotationSide) return
      props.onStartComment({ file: context.item.id, line: line.lineNumber, side: line.annotationSide })
    },
    onLineSelectionEnd(range: SelectedLineRange | null, context: { item: { id: string } }) {
      if (!range) return
      props.onStartComment({
        file: context.item.id,
        line: Math.min(range.start, range.end),
        side: range.side ?? "additions",
      })
    },
    renderAnnotation(annotation: unknown) {
      const metadata = (annotation as DiffLineAnnotation<ThreadAnnotation>).metadata
      if (!metadata) return
      const callbacks = {
        onReply: props.onReply,
        onResolve: props.onResolve,
        onReopen: props.onReopen,
        onDelete: props.onDeleteThread,
      }
      if (metadata.kind === "detached") return renderDetachedThreads(metadata.threads, callbacks)
      return renderThread(metadata.thread, callbacks)
    },
    renderCustomHeader(diff: { name: string; prevName?: string }) {
      const file = byPath().get(diff.name)
      if (!file) return diff.name
      return renderHeader(
        file,
        props.viewed[file.path] === file.viewedKey,
        props.isCollapsed(file.path),
        props.selected === file.path,
        props.threads,
        () => props.onToggleViewed(file.path),
        () => props.onToggleCollapsed(file.path),
        props.commentsView === true,
      )
    },
    onPostRender() {},
  })

  onMount(() => {
    ensureStyles()
    view = new CodeView<ThreadAnnotation>(options() as any, diffWorkerPool())
    view.setup(host)
    view.setItems(items())
    const restored = restoreScroll()
    if (restored) {
      lastSelected = props.selected
    } else {
      requestAnimationFrame(() => {
        if (props.selected) view?.scrollTo({ type: "item", id: props.selected, align: "start" })
      })
    }
  })

  createEffect(() => {
    if (!view) return
    view.setOptions(options() as any)
    view.setItems(items())
  })

  let lastSelected: string | undefined

  createEffect(() => {
    const selected = props.selected
    if (!view || !selected || selected === lastSelected) return
    lastSelected = selected
    requestAnimationFrame(() => view?.scrollTo({ type: "item", id: selected, align: "start" }))
  })

  const scrollStorageKey = () => (props.storageKey ? `review-board:diff:${props.storageKey}` : undefined)
  const initialSaved = (() => {
    const key = scrollStorageKey()
    if (!key) return 0
    try {
      return Number(sessionStorage.getItem(key)) || 0
    } catch {
      return 0
    }
  })()

  let interacted = false
  let saveTimer: number | undefined

  const restoreScroll = () => {
    const key = scrollStorageKey()
    if (!key) return false
    let saved = 0
    try {
      saved = Number(sessionStorage.getItem(key)) || 0
    } catch {}
    if (saved <= 0) return false

    let revealed = false
    const reveal = () => {
      if (revealed) return
      revealed = true
      if (host) host.style.visibility = ""
    }
    const apply = () => {
      if (interacted || !host) {
        reveal()
        return true
      }
      host.scrollTop = saved
      if (Math.abs(host.scrollTop - saved) < 1) {
        reveal()
        return true
      }
      return false
    }

    if (apply()) return true
    requestAnimationFrame(() => {
      if (!apply()) requestAnimationFrame(apply)
    })
    setTimeout(() => {
      if (!apply()) reveal()
    }, 350)
    return true
  }

  onMount(() => {
    if (!scrollStorageKey()) return
    const save = () => {
      const key = scrollStorageKey()
      if (key) sessionStorage.setItem(key, String(host.scrollTop))
    }
    const scheduleSave = () => {
      if (saveTimer !== undefined) return
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined
        save()
      }, 150)
    }
    const onScroll = () => {
      interacted = true
      scheduleSave()
    }
    host.addEventListener("scroll", onScroll, { passive: true })
    onCleanup(() => {
      if (saveTimer !== undefined) clearTimeout(saveTimer)
      save()
      host.removeEventListener("scroll", onScroll)
    })
  })

  onCleanup(() => view?.cleanUp())

  return (
    <div
      class="rb-diff-stream"
      ref={host}
      style={initialSaved > 0 ? { visibility: "hidden" } : undefined}
    />
  )
}

/**
 * A comment whose file is not part of the current diff anymore. There is no patch to attach the
 * thread to, so the comments view shows the threads on their own instead of dropping them.
 */
export function MissingFileThreads(props: {
  file: string
  threads: ReviewThread[]
  unresolved: boolean
  onReply(threadID: string, text: string): void
  onResolve(threadID: string): void
  onReopen(threadID: string): void
  onDelete(threadID: string): void
}) {
  let host!: HTMLDivElement
  const callbacks: ThreadCallbacks = {
    onReply: (threadID, text) => props.onReply(threadID, text),
    onResolve: (threadID) => props.onResolve(threadID),
    onReopen: (threadID) => props.onReopen(threadID),
    onDelete: (threadID) => props.onDelete(threadID),
  }

  onMount(() => ensureStyles())
  createEffect(() => {
    host.replaceChildren(...props.threads.map((thread) => renderThread(thread, callbacks)))
  })

  return (
    <div class="rb-missing-file">
      <div class="rb-missing-head">
        <span class="rb-file-group" data-group={props.unresolved ? "unresolved" : "resolved"}>
          {props.unresolved ? "Unresolved" : "Resolved"}
        </span>
        <span class="rb-path" title={props.file}>
          {props.file}
        </span>
        <span class="rb-missing-note">not in the current diff</span>
      </div>
      <div class="rb-missing-threads" ref={host} />
    </div>
  )
}

function renderHeader(
  file: ParsedReviewFile,
  viewed: boolean,
  collapsed: boolean,
  selected: boolean,
  threads: ReviewThread[],
  onToggle: () => void,
  onToggleCollapsed: () => void,
  commentsView = false,
) {
  const root = document.createElement("div")
  root.className = "rb-file-header"
  root.dataset.file = file.path
  root.dataset.selected = String(selected)

  const collapse = document.createElement("button")
  collapse.type = "button"
  collapse.className = "rb-collapse"
  collapse.title = collapsed ? "Expand file" : "Collapse file"
  collapse.innerHTML = collapsed
    ? '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' 
  collapse.addEventListener("click", (event) => {
    event.stopPropagation()
    onToggleCollapsed()
  })
  root.append(collapse)

  if (!commentsView) {
    const check = document.createElement("button")
    check.type = "button"
    check.className = "rb-viewed"
    check.dataset.viewed = String(viewed)
    check.title = viewed ? "Mark unviewed" : "Mark viewed"
    check.textContent = viewed ? "✓" : ""
    check.addEventListener("click", (event) => {
      event.stopPropagation()
      onToggle()
    })
    root.append(check)
  }

  const path = document.createElement("span")
  path.className = "rb-path"
  path.textContent = file.path
  path.title = file.path
  root.append(path)

  if (file.prevPath) {
    const prev = document.createElement("span")
    prev.className = "rb-prev"
    prev.textContent = `← ${file.prevPath}`
    root.append(prev)
  }

  if (commentsView) {
    const fileThreads = threads.filter((thread) => thread.file === file.path)
    const unresolved = fileThreads.some((thread) => thread.status !== "resolved")
    const group = document.createElement("span")
    group.className = "rb-file-group"
    group.dataset.group = unresolved ? "unresolved" : "resolved"
    group.textContent = unresolved ? "Unresolved" : "Resolved"
    root.append(group)
  }

  const stats = document.createElement("span")
  stats.className = "rb-stat"
  const add = document.createElement("span")
  add.className = "rb-add"
  add.textContent = `+${file.additions}`
  const del = document.createElement("span")
  del.className = "rb-del"
  del.textContent = ` -${file.deletions}`
  stats.append(add, del)
  root.append(stats)

  const open = threads.filter((thread) => thread.file === file.path && thread.status === "open").length
  if (open) {
    const count = document.createElement("span")
    count.className = "rb-thread-count"
    count.textContent = `${open} open`
    root.append(count)
  }

  return root
}

type ThreadCallbacks = {
  onReply(threadID: string, text: string): void
  onResolve(threadID: string): void
  onReopen(threadID: string): void
  onDelete(threadID: string): void
}

function renderDetachedThreads(threads: ReviewThread[], callbacks: ThreadCallbacks) {
  const root = document.createElement("div")
  root.className = "rb-detached-threads"

  const label = document.createElement("div")
  label.className = "rb-detached-label"
  label.textContent = "Not in the current diff"
  root.append(label)

  for (const thread of threads) root.append(renderThread(thread, callbacks, true))
  return root
}

function renderThread(thread: ReviewThread, callbacks: ThreadCallbacks, detached = false) {
  const root = document.createElement("div")
  root.className = "rb-thread"
  root.dataset.threadId = thread.id
  root.dataset.status = thread.status
  root.dataset.detached = String(detached)

  const head = document.createElement("div")
  head.className = "rb-thread-head"
  const title = document.createElement("span")
  title.textContent = thread.status === "resolved" ? "Resolved" : thread.status === "stale" ? "Needs re-review" : "Comment"
  head.append(title)
  const status = document.createElement("span")
  status.className = "rb-thread-status"
  status.textContent = thread.resolvedBy === "agent" ? "by agent" : thread.resolvedBy === "user" ? "by you" : ""
  head.append(status)
  if (detached) {
    const line = document.createElement("span")
    line.className = "rb-thread-line"
    line.textContent = `line ${thread.line}`
    head.append(line)
  }
  const spacer = document.createElement("span")
  spacer.className = "rb-spacer"
  head.append(spacer)

  if (thread.status === "open") {
    const resolve = document.createElement("button")
    resolve.type = "button"
    resolve.textContent = "Resolve"
    resolve.addEventListener("click", () => callbacks.onResolve(thread.id))
    head.append(resolve)
  } else {
    const reopen = document.createElement("button")
    reopen.type = "button"
    reopen.textContent = "Reopen"
    reopen.addEventListener("click", () => callbacks.onReopen(thread.id))
    head.append(reopen)
  }

  const remove = document.createElement("button")
  remove.type = "button"
  remove.className = "rb-thread-delete"
  remove.textContent = "Delete"
  remove.title = "Delete this comment"
  remove.addEventListener("click", () => callbacks.onDelete(thread.id))
  head.append(remove)

  root.append(head)

  const messages = document.createElement("div")
  messages.className = "rb-thread-messages"
  for (const message of thread.messages) messages.append(renderMessage(message))
  root.append(messages)

  if (thread.status === "open") {
    const reply = document.createElement("div")
    reply.className = "rb-thread-reply"
    const textarea = document.createElement("textarea")
    textarea.placeholder = "Reply or ask the agent…"
    textarea.rows = 2
    const send = document.createElement("button")
    send.type = "button"
    send.textContent = "Reply"
    send.addEventListener("click", () => {
      const text = textarea.value.trim()
      if (!text) return
      callbacks.onReply(thread.id, text)
      textarea.value = ""
    })
    reply.append(textarea, send)
    root.append(reply)
  }

  return root
}

const inlinePattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g

function appendInline(parent: Element, value: string) {
  const parts = value.split(inlinePattern)
  for (const part of parts) {
    if (!part) continue
    if (part.startsWith("**") && part.endsWith("**")) {
      const strong = document.createElement("strong")
      strong.textContent = part.slice(2, -2)
      parent.append(strong)
    } else if (part.startsWith("`") && part.endsWith("`")) {
      const code = document.createElement("code")
      code.textContent = part.slice(1, -1)
      parent.append(code)
    } else if (part.startsWith("*") && part.endsWith("*")) {
      const em = document.createElement("em")
      em.textContent = part.slice(1, -1)
      parent.append(em)
    } else {
      const match = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
      if (match && /^https?:\/\//i.test(match[2])) {
        const link = document.createElement("a")
        link.textContent = match[1]
        link.href = match[2]
        link.target = "_blank"
        link.rel = "noreferrer"
        parent.append(link)
      } else {
        parent.append(document.createTextNode(part))
      }
    }
  }
}

function renderMarkdown(value: string) {
  const root = document.createElement("div")
  root.className = "rb-markdown"
  const lines = value.split("\n")
  let list: HTMLUListElement | HTMLOListElement | undefined

  const closeList = () => {
    list = undefined
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]

    if (/^\s*```/.test(line)) {
      closeList()
      const language = line.trim().slice(3).trim()
      const code: string[] = []
      for (index++; index < lines.length && !/^\s*```/.test(lines[index]); index++) {
        code.push(lines[index])
      }
      const pre = document.createElement("pre")
      const block = document.createElement("code")
      if (language) block.dataset.language = language
      block.textContent = code.join("\n")
      pre.append(block)
      root.append(pre)
      continue
    }

    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line)
    if (bullet || numbered) {
      const tag = bullet ? "ul" : "ol"
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = document.createElement(tag)
        root.append(list)
      }
      const item = document.createElement("li")
      appendInline(item, (bullet ?? numbered)![1])
      list.append(item)
      continue
    }

    closeList()
    if (!line.trim()) {
      root.append(document.createElement("br"))
      continue
    }
    const paragraph = document.createElement("div")
    appendInline(paragraph, line)
    root.append(paragraph)
  }

  return root
}

function renderMessage(message: ThreadMessage) {
  const root = document.createElement("div")
  root.className = "rb-message"
  const head = document.createElement("div")
  head.className = "rb-message-head"
  const avatar = document.createElement("span")
  avatar.className = `rb-avatar is-${message.author}`
  avatar.setAttribute("aria-hidden", "true")
  avatar.textContent = message.author === "agent" ? "A" : message.author === "user" ? "Y" : "S"

  const author = document.createElement("span")
  author.className = "rb-message-author"
  author.dataset.agent = String(message.author === "agent")
  author.textContent = message.author === "agent" ? "Agent" : message.author === "user" ? "You" : "System"
  const time = document.createElement("span")
  time.textContent = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
  head.append(avatar, author, time)
  const text = document.createElement("div")
  text.className = "rb-message-text"
  text.append(renderMarkdown(message.text))
  root.append(head, text)
  return root
}
