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
  theme?: "light" | "dark" | "system"
  onSelectFile(path: string): void
  onToggleViewed(path: string): void
  isCollapsed(path: string): boolean
  onToggleCollapsed(path: string): void
  onStartComment(draft: CommentDraft): void
  onReply(threadID: string, text: string): void
  onResolve(threadID: string): void
  onReopen(threadID: string): void
}

const DIFF_CSS = `
[data-diffs-header] {
  background: var(--rb-bg, var(--color-v2-background-bg-base, #0f0f10));
}
.rb-file-header[data-selected="true"] {
  box-shadow: inset 2px 0 0 var(--rb-accent, #8ab4f8);
}
.rb-file-header {
  background: var(--rb-bg, var(--color-v2-background-bg-base, #0f0f10));
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-family: var(--font-family-sans, ui-sans-serif, system-ui, sans-serif);
  font-size: 12px;
  color: var(--rb-fg, var(--color-v2-text-text-base, #e6e6e6));
}
.rb-file-header .rb-collapse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 18px;
  border: 0;
  background: transparent;
  color: var(--rb-muted, var(--color-v2-text-text-muted, #9a9a9a));
  cursor: pointer;
  padding: 0;
  flex: none;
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
  background: var(--color-v2-background-bg-accent, #2563eb);
  border-color: var(--color-v2-background-bg-accent, #2563eb);
  color: #fff;
}
.rb-file-header .rb-path {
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
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11px;
}
.rb-file-header .rb-add { color: #3fb950; }
.rb-file-header .rb-del { color: #f85149; }
.rb-file-header .rb-thread-count {
  flex: none;
  opacity: .7;
}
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
.rb-thread-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-v2-border-border-muted, #2b2b2b);
  font-weight: 500;
}
.rb-thread-head .rb-thread-status { opacity: .7; font-weight: 400; }
.rb-thread-head .rb-spacer { flex: 1; }
.rb-thread button {
  font: inherit;
  border: 0;
  background: transparent;
  color: var(--color-v2-text-text-accent, #8ab4f8);
  cursor: pointer;
  padding: 2px 4px;
}
.rb-thread button:hover { text-decoration: underline; }
.rb-thread-messages { display: flex; flex-direction: column; }
.rb-message { padding: 7px 10px; border-top: 1px solid var(--color-v2-border-border-muted, #262626); }
.rb-message:first-child { border-top: 0; }
.rb-message-head { display: flex; gap: 6px; align-items: baseline; opacity: .65; font-size: 11px; margin-bottom: 3px; }
.rb-message-author[data-agent="true"] { color: var(--color-v2-text-text-accent, #8ab4f8); opacity: 1; }
.rb-message-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rb-thread-reply { display: flex; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--color-v2-border-border-muted, #262626); }
.rb-thread-reply textarea {
  min-height: 44px;
  flex: 1;
  resize: vertical;
  font: inherit;
  color: inherit;
  background: var(--color-v2-background-bg-base, #111);
  border: 1px solid var(--color-v2-border-border-base, #3a3a3a);
  border-radius: 4px;
  padding: 5px 7px;
}
.rb-thread-reply button {
  align-self: flex-end;
  border: 1px solid var(--color-v2-border-border-base, #3a3a3a);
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
  let view: CodeView<ReviewThread> | undefined

  const byPath = createMemo(() => new Map(props.files.map((file) => [file.path, file])))

  const items = createMemo<CodeViewDiffItem<ReviewThread>[]>(() => {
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
      annotations: props.threads
        .filter((thread) => thread.file === file.path)
        .map<DiffLineAnnotation<ReviewThread>>((thread) => ({
          side: thread.side,
          lineNumber: thread.line,
          metadata: thread,
        })),
    }))
  })

  const options = () => ({
    diffStyle: "unified" as const,
    diffIndicators: "classic" as const,
    themeType: (props.theme ?? "system") as "light" | "dark" | "system",
    stickyHeaders: true,
    overflow: props.wrap ? ("wrap" as const) : ("scroll" as const),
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
      const thread = (annotation as DiffLineAnnotation<ReviewThread>).metadata
      if (!thread) return
      return renderThread(thread, {
        onReply: props.onReply,
        onResolve: props.onResolve,
        onReopen: props.onReopen,
      })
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
      )
    },
    onPostRender() {},
  })

  onMount(() => {
    ensureStyles()
    view = new CodeView<ReviewThread>(options() as any, diffWorkerPool())
    view.setup(host)
    view.setItems(items())
    requestAnimationFrame(() => {
      if (props.selected) view?.scrollTo({ type: "item", id: props.selected, align: "start" })
    })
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

  onCleanup(() => view?.cleanUp())

  return <div class="rb-diff-stream" ref={host} />
}

function renderHeader(
  file: ParsedReviewFile,
  viewed: boolean,
  collapsed: boolean,
  selected: boolean,
  threads: ReviewThread[],
  onToggle: () => void,
  onToggleCollapsed: () => void,
) {
  const root = document.createElement("div")
  root.className = "rb-file-header"
  root.dataset.file = file.path
  root.dataset.selected = String(selected)

  const collapse = document.createElement("button")
  collapse.type = "button"
  collapse.className = "rb-collapse"
  collapse.title = collapsed ? "Expand file" : "Collapse file"
  collapse.textContent = collapsed ? "▸" : "▾"
  collapse.addEventListener("click", (event) => {
    event.stopPropagation()
    onToggleCollapsed()
  })
  root.append(collapse)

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

function renderThread(
  thread: ReviewThread,
  callbacks: {
    onReply(threadID: string, text: string): void
    onResolve(threadID: string): void
    onReopen(threadID: string): void
  },
) {
  const root = document.createElement("div")
  root.className = "rb-thread"
  root.dataset.threadId = thread.id
  root.dataset.status = thread.status

  const head = document.createElement("div")
  head.className = "rb-thread-head"
  const title = document.createElement("span")
  title.textContent = thread.status === "resolved" ? "Resolved" : thread.status === "stale" ? "Needs re-review" : "Comment"
  head.append(title)
  const status = document.createElement("span")
  status.className = "rb-thread-status"
  status.textContent = thread.resolvedBy === "agent" ? "by agent" : thread.resolvedBy === "user" ? "by you" : ""
  head.append(status)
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

function renderMessage(message: ThreadMessage) {
  const root = document.createElement("div")
  root.className = "rb-message"
  const head = document.createElement("div")
  head.className = "rb-message-head"
  const author = document.createElement("span")
  author.className = "rb-message-author"
  author.dataset.agent = String(message.author === "agent")
  author.textContent = message.author === "agent" ? "Agent" : message.author === "user" ? "You" : "System"
  const time = document.createElement("span")
  time.textContent = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  head.append(author, time)
  const text = document.createElement("div")
  text.className = "rb-message-text"
  text.textContent = message.text
  root.append(head, text)
  return root
}
